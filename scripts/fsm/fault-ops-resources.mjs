import assert from 'node:assert/strict';
import {button,calls,expand,finish,gate} from './fault-ops-support.mjs';

async function mountConsole(page,{readErrors=false,app=false}={}){
 await page.evaluate(async ({readErrors,app})=>{
  const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
  const online={status:'online',checkedAt:1700000000000};
  const shared={current:true,mode:'interactive',capacity:null,terminals:[],channels:[],projectPolicies:[],managedId:null};
  const ssh={...shared,kind:'ssh',key:'master-owned',connectionId:'master-owned',name:'Selected institution',profileId:'ssh-owned',profileVersion:7,
   target:'fixture.invalid:22',master:app?{...online,status:'lost'}:online,canDisconnect:true,service:{kind:'private',...online}};
  const wsl={...shared,kind:'wsl',key:'wsl-owned',connectionId:null,name:'Selected local service',profileId:'wsl-owned',profileVersion:4,
   target:'Original Ubuntu · :8890',master:null,localGeneration:'owned-generation',foregroundEpoch:null,service:{kind:'wsl',...online}};
  const foregroundLocal={distribution:'Original foreground Ubuntu',port:8860,foregroundEpoch:9,service:{kind:'wsl',...online}};
  const profile={id:ssh.profileId,version:ssh.profileVersion,kind:'ssh',name:ssh.name,host:'fixture.invalid',username:'demo',ssh_client:'ssh.exe',port:22,mode:'interactive'};
  const fixture=installResourceFixture({snapshot:{checkedAt:online.checkedAt,observation:'complete',resources:[ssh,wsl],standalone:[],projects:[],foregroundLocal},
   readErrors,connects:[],opened:[],nextRefresh:undefined},({method,data,fixture,hold,previous})=>{
   const snapshot=()=>structuredClone(fixture.snapshot);
   if(method==='compute.console.snapshot')return fixture.readErrors?hold('initial',()=>{throw Error('original console snapshot unavailable');}):snapshot();
   if(method==='compute.console.refresh'){
    if(fixture.readErrors)return hold('refresh',value=>{if(value==='fail')throw Error('original console refresh unavailable');fixture.readErrors=false;return snapshot();});
    if(fixture.nextRefresh){fixture.nextRefresh=undefined;return hold('refresh',()=>{throw Error('original stale refresh unavailable');});}
    return snapshot();
   }
   if(method==='compute.console.detachLocal'||method==='compute.console.disconnectSsh')return hold('operation',status=>({status}));
   if(method==='compute.profiles.list')return {profiles:[profile],defaults:{distribution:'Ubuntu',root:'/fixture',port:8767,ssh_client:'ssh.exe'}};
   if(method==='compute.profiles.read')return profile;
   if(method==='compute.sshConnection.list')return {connections:[]};
   if(method==='compute.sshConnection.open')return hold('connect',()=>({connectionId:'new-auth-master',loginRequestId:data.requestId,profileId:profile.id,profileVersion:profile.version,
    schemaVersion:2,status:'authenticating',authentication:'pending',capabilities:{multiplex:false,manualHandoff:true},terminalSessionIds:[],serviceIds:[],revision:1}));
   if(method==='compute.sshConnection.authRead')return {connectionId:'new-auth-master',cursor:0,output:'',dropped:false};
   if(method==='sharedTerminal.list')return {sessions:[]};
   return previous(method,data);
  });
  if(app){
   localStorage.setItem('studio.section','compute-resources');localStorage.setItem('studio.agent','false');
   await window.renderTest('App');
  }else{
   const {default:Console}=await import('/frontend/features/compute/ComputeResourceConsole.tsx');
   window.renderWithProviders(window.React.createElement(Console,{onConnections(){},onConnectSsh:row=>fixture.connects.push(row),onOpenTerminal:(...row)=>fixture.opened.push(row),onOpenConversation(){},onConfigure(){}}));
  }
 },{readErrors,app});
}

export async function faultOpsResources({check,edge}){
 await check('fault-ops-resource-console-first-read-recovery',async page=>{
  await mountConsole(page,{readErrors:true});await gate(page,'initial');
  const panel=page.getByTestId('compute-resource-console'),error=panel.getByTestId('compute-console-read-error'),refresh=panel.getByTestId('compute-console-refresh');
  await panel.getByText('正在读取计算资源…',{exact:true}).waitFor();
  await edge(page,'c-7217b51336a9d0aa11',async()=>{await finish(page,'initial');await error.getByText(/无法读取计算资源状态/).waitFor();await gate(page,'refresh');});
  await edge(page,'c-9baaadb224ef74c001',async()=>{await finish(page,'refresh','fail');await button(error,'重试读取状态').waitFor();assert.equal(await panel.getByTestId('compute-console-detail').count(),0);});
  await edge(page,'c-f8d385d3c3cf6206a3',async()=>{await button(error,'重试读取状态').click();await gate(page,'refresh');assert.equal(await refresh.getAttribute('aria-busy'),'true');});
  await finish(page,'refresh','ok');await panel.getByRole('heading',{name:'Selected institution',exact:true}).waitFor();
  await panel.locator('[data-resource-key="wsl-owned"]').click();
  const detail=panel.getByTestId('compute-console-detail');
  await detail.getByRole('heading',{name:'Selected local service',exact:true}).waitFor();
  const timestamp=await panel.locator('.compute-console-heading time').getAttribute('datetime');
  await refresh.evaluate(element=>element.addEventListener('click',()=>{window.__test.ops.nextRefresh='fail';},{capture:true,once:true}));
  await refresh.and(page.locator(':enabled')).press('Enter');await gate(page,'refresh');assert.equal(await refresh.getAttribute('aria-busy'),'true');
  await edge(page,'c-4d9a0aeead4067f158',async()=>{await finish(page,'refresh');await error.getByText(/保留最近观测/).waitFor();assert.equal(await panel.getAttribute('data-observation'),'stale');});
  assert.equal(await panel.locator('[data-resource-key="wsl-owned"]').getAttribute('aria-current'),'true');
  assert.equal(await panel.locator('.compute-console-heading time').getAttribute('datetime'),timestamp);
  assert.deepEqual((await calls(page,'compute.console.snapshot')).map(row=>row.data),[{}]);
  assert.deepEqual((await calls(page,'compute.console.refresh')).map(row=>row.data),[{},{},{}]);
  assert.equal((await calls(page,'compute.console.detachLocal')).length,0);
 });

 await check('fault-ops-resource-console-original-disconnect',async page=>{
  await mountConsole(page);
  const panel=page.getByTestId('compute-resource-console'),detail=panel.getByTestId('compute-console-detail'),confirm=page.getByTestId('compute-console-confirm');
  const dialog=page.getByRole('alertdialog').or(page.getByRole('dialog'));
  const foreground=panel.locator('.compute-console-foreground');
  await foreground.getByText('Original foreground Ubuntu · :8860',{exact:true}).waitFor();
  await edge(page,'c-b4815c878cb9eb57aa',async()=>{
   await button(foreground,'断开服务连接').click();await dialog.getByText('Original foreground Ubuntu · :8860',{exact:true}).waitFor();
   await dialog.getByText('断开当前工作台连接。服务进程及已提交作业继续运行。',{exact:true}).waitFor();
  });
  await edge(page,'c-fd07060d7d3f935d00',async()=>{await button(dialog,'取消').click();await dialog.waitFor({state:'detached'});await button(foreground,'断开服务连接').waitFor();});
  assert.equal((await calls(page,'compute.console.detachLocal')).length,0);
  await edge(page,'c-0d2a33b73eeed6ffdf',async()=>{
   await button(detail,'断开主连接').click();await dialog.getByText('Selected institution · master-owned',{exact:true}).waitFor();
   await dialog.getByText(/远端已提交作业继续运行/).waitFor();
  });
  await page.evaluate(()=>{
   const f=window.__test.ops;
   f.snapshot.resources[0]={...f.snapshot.resources[0],key:'newer-master',connectionId:'newer-master',profileVersion:8};
   window.__test.events.forEach(listener=>listener({method:'studio/sshConnectionChanged'}));
  });
  await panel.locator('[data-resource-key="newer-master"]').waitFor({state:'attached'});
  await edge(page,'c-e2b8333b285c2a282c',async()=>{
   await confirm.click();await panel.getByText(/资源或会话已变化，请刷新后重试/).waitFor();
   assert.equal((await calls(page,'compute.console.disconnectSsh')).length,0);
  });
  await panel.locator('[data-resource-key="wsl-owned"]').click();
  await edge(page,'c-92f2c8b87434e3dcea',async()=>{await button(detail,'断开服务连接').click();await dialog.getByText(/Selected local service/).waitFor();});
  await confirm.click();await gate(page,'operation');
  await edge(page,'c-df078cfc5e6df91c56',async()=>{await finish(page,'operation','unconfirmed');await panel.getByText('操作结果待核对，请刷新原连接。',{exact:true}).waitFor();});
  assert.deepEqual((await calls(page,'compute.console.detachLocal')).map(row=>row.data),
   [{profileId:'wsl-owned',profileVersion:4,generation:'owned-generation',foregroundEpoch:null}]);
  assert.equal(await panel.locator('[data-resource-key="wsl-owned"]').getAttribute('aria-current'),'true');
 });

 await check('fault-ops-resource-console-reconnect-opens-original-terminal',async page=>{
  await mountConsole(page,{app:true});
  const panel=page.getByTestId('compute-resource-console'),detail=panel.getByTestId('compute-console-detail');
  await panel.locator('[data-resource-key="master-owned"]').click();
  await detail.getByRole('heading',{name:'Selected institution',exact:true}).waitFor();
  await edge(page,'c-67a5cb4e56694dbda9',async()=>{
   await button(detail,'恢复 SSH 连接').click();
   const terminal=page.getByTestId('ssh-connection-panel');
   await terminal.waitFor();await terminal.getByText('Selected institution',{exact:true}).waitFor();await gate(page,'connect');
  });
  const requests=await calls(page,'compute.sshConnection.open');
  assert.equal(requests.length,1);
  assert.equal(requests[0].data.profileId,'ssh-owned');
  assert.equal(requests[0].data.profileVersion,7);
  assert.equal((await calls(page,'compute.console.disconnectSsh')).length,0);
  await finish(page,'connect');
 });

 await check('fault-ops-environment-registration-and-receipt-errors',async page=>{
  await page.evaluate(async()=>{
   const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
   const env={id:'saved-environment',name:'Original Python',executables:{python:'/fixture/python'},repositories:{},variables:{}};
   installResourceFixture({},({method,data,hold,previous})=>{
    if(method==='worker.status'||method==='worker.restore')return {...data,status:'connected',checkedAt:1,sourceId:'b'.repeat(64),serviceVersion:'current'};
    if(method!=='worker.request')return previous(method,data);
    if(data.target==='/api/environments'&&data.method==='GET')return [env];
    if(data.target==='/api/compute/readiness')return {environments:[],clusters:[]};
    if(data.target==='/api/environments/drafts')return [];
    if(data.target==='/api/runtime-guide')return hold('receipt',()=>({status:'not_run',environment_id:'unrelated',engine:data.data.engine}));
    if(data.target==='/api/environments'&&data.method==='POST')return hold('save',()=>{throw Error('Original registration refused');});
    return previous(method,data);
   });
   localStorage.setItem('studio.section','environments');localStorage.setItem('studio.agent','false');
   await window.renderTest('App');
  });
  const panel=page.getByTestId('compute-environments');
  await gate(page,'receipt');await panel.getByText('正在读取保存的检查…',{exact:true}).waitFor();
  await edge(page,'c-d82a75c107aca6eb8c',async()=>{await finish(page,'receipt');await panel.getByText('检查回执读取失败',{exact:true}).waitFor();});
  await expand(panel,'手动登记与诊断');await button(panel,'手动登记已有环境').click();
  const form=panel.getByTestId('environment-setup-form');
  await form.getByLabel('环境名称').fill('Preserved environment');
  const interpreter=form.getByLabel('Python',{exact:true});
  await interpreter.fill('/fixture/preserved/bin/python');await button(form,'保存环境').click();await gate(page,'save');
  await edge(page,'c-b6484d38b5d9fa5322',async()=>{
   await finish(page,'save');
   const diagnostic=page.getByTestId('global-diagnostic-toast').filter({has:page.locator('.diagnostic-raw').filter({hasText:'Original registration refused'})});
   await diagnostic.getByTestId('diagnostic-summary').waitFor();
   assert.equal(await interpreter.inputValue(),'/fixture/preserved/bin/python');
   await button(form,'保存环境').and(page.locator(':enabled')).waitFor();
  });
  const requests=await calls(page,'worker.request');
  assert.equal(requests.find(row=>row.data.target==='/api/runtime-guide').data.data.environment_id,'saved-environment');
  const registration=requests.filter(row=>row.data.target==='/api/environments'&&row.data.method==='POST');
  assert.equal(registration.length,1);
  assert.equal(registration[0].data.data.name,'Preserved environment');
  assert.equal(registration[0].data.data.executables.python,'/fixture/preserved/bin/python');
 });

 await check('fault-ops-environment-json-failure-retains-draft',async page=>{
  await page.evaluate(async()=>{
   const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
   installResourceFixture({},({method,data,hold,previous})=>{
    if(method==='worker.request'&&data.target==='/api/environments'&&data.method==='POST')return hold('save',()=>{throw Error('Original JSON registration rejected');});
    return previous(method,data);
   });
   localStorage.setItem('studio.section','environments');localStorage.setItem('studio.agent','false');
   await window.renderTest('App');
  });
  const panel=page.getByTestId('compute-environments');
  await expand(panel,'手动登记与诊断');await button(panel,'高级 JSON 配置').click();
  const dialog=page.getByRole('dialog',{name:'注册独立科学环境',exact:true}),input=dialog.getByRole('textbox');
  const draft=JSON.stringify({name:'Preserved JSON',executables:{python:'/fixture/python'}},null,2);
  await input.fill(draft);await button(dialog,'保存环境').click();await gate(page,'save');
  await edge(page,'c-ea29677ca3f213439a',async()=>{
   await finish(page,'save');
   const diagnostic=page.getByTestId('global-diagnostic-toast');
   await diagnostic.getByTestId('diagnostic-operation-reference').getByText(/@environment\.save-json/).waitFor();
   assert.equal(await diagnostic.locator('.diagnostic-raw').first().textContent(),'Original JSON registration rejected');
   assert.equal(await input.inputValue(),draft);await button(dialog,'保存环境').and(page.locator(':enabled')).waitFor();
  });
  assert.deepEqual((await calls(page,'worker.request')).filter(row=>row.data.target==='/api/environments'&&row.data.method==='POST').map(row=>row.data.data),[JSON.parse(draft)]);
 });
}
