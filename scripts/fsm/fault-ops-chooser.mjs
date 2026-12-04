import assert from 'node:assert/strict';
import {button,calls,expand,finish,gate} from './fault-ops-support.mjs';

async function mountChooser(page,{initialEdit,service=false}={}){
 await page.evaluate(async ({initialEdit,service})=>{
  const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
  const ssh={id:'selected-ssh',version:3,kind:'ssh',name:'Selected saved SSH',host:'fixture.invalid',username:'demo',port:22,ssh_client:'/usr/bin/ssh',distribution:'Original Ubuntu',mode:'interactive'};
  const wsl={id:'selected-wsl',version:6,kind:'wsl',name:'Selected saved WSL',distribution:'Original Ubuntu',port:8890,root:'/fixture/existing',intent:'existing'};
  const ref={connectionId:'service-original-master',profileId:ssh.id,profileVersion:ssh.version};
  const connection={...ref,schemaVersion:2,authentication:'verified',status:'authenticated',revision:1,capabilities:{multiplex:true},terminalSessionIds:[],serviceIds:['service-original']};
  const config={...ref,kind:'ssh-connection',status:'selected',authentication:'verified',selectionId:'selected-resource',workflowReady:true,capabilities:{service:{workflowReady:true}}};
  const serviceState={...ref,schemaVersion:2,status:'connected',workflowReady:true,serviceActive:true,serviceId:'service-original',attemptId:'owned-attempt',operator:'human'};
  const defaults={ssh_client:'ssh.exe',distribution:'',root:'/fixture/default',port:8750};
  const listing={profiles:[ssh,wsl],defaults};
  installResourceFixture({mode:service?'ready':'ordinary'},({method,data,fixture,hold,previous})=>{
   if(method==='compute.profiles.list')return hold('list',value=>{if(value==='fail')throw Error('Fixture original connection list refused');return listing;});
   if(method==='compute.profiles.inventory')return hold('inventory',value=>{if(value==='fail')throw Error('Fixture original inventory refused');return {distributions:value??[]};});
   if(method==='compute.profiles.read')return hold('profile',value=>{
    if(value==='fail')throw Error('compute_profile_changed');
    return data.id===ssh.id?ssh:wsl;
   });
   if(method==='compute.profiles.save')return hold('save',()=>{throw Error('Original fixture save rejected');});
   if(method==='compute.profiles.remove')return hold('remove',()=>({id:data.id,version:data.expectedVersion+1,removed:true}));
   if(method==='ssh.existing')return [{ref:'owned-reference',label:'Original import reference'}];
   if(method==='ssh.import')return hold('import',value=>value==='cancel'?{cancelled:true}:{import_review:{requires_review:true}});
   if(method==='compute.connection.plan')return hold('wslPlan',()=>({planId:'known-wsl',scope:'saved-profile',profileName:wsl.name,status:'review',phase:'review',locked:true,
    distributions:[wsl.distribution],target:{distribution:wsl.distribution,port:wsl.port,root:wsl.root},connection:'disconnected',intent:'existing'}));
   if(method==='compute.connection.cancel')return {connection:'disconnected'};
   if(method==='compute.resource.status')return {schemaVersion:2,selectionId:null,kind:null,status:'none'};
   if(method==='worker.status'||method==='worker.restore')return {...data,status:'disconnected',checkedAt:1};
   if(method==='compute.sshService.registration')return hold('registration',()=>({profileId:ssh.id,profileVersion:ssh.version,status:'configured',registration:{root:'/fixture/worker',runtime:'/fixture/runtime',workerJobFormat:'sqlite-v1'}}));
   if(method==='compute.sshConnection.list')return {connections:[connection]};
   if(method==='compute.sshConnection.state')return connection;
   if(method==='compute.resource.activate')return config;
   if(method==='compute.sshService.status')return fixture.mode==='desktop-update'?{...serviceState,status:'failed',workflowReady:false,error:{code:'ssh_service_desktop_update_available'}}:serviceState;
   if(method==='compute.sshService.reviewUpdate')return {level:'ready',unfinishedCount:0,totalCount:1,lossCount:0,approvalId:'fixture-review'};
   if(method==='compute.sshService.disconnect')return hold('serviceWork',()=>({...serviceState,status:'unknown',workflowReady:false,error:{code:'stop_timeout'}}));
   if(method==='compute.sshService.connect')return hold('serviceUpdate',()=>{throw Error('ssh_service_discovery_unconfirmed');});
   if(method==='diagnostics.frontendError')return {recorded:true};
   if(method==='updates.check'&&fixture.mode==='desktop-update')return hold('updates',()=>({phase:'current'}));
   if(method==='compute.workspace.setup')return hold('base',value=>({status:'ready',workspace:{id:'owned-workspace',name:'Current base',root:value,directories:[],asset_mode:'copy'}}));
   if(method==='worker.request'&&data.target==='/api/clusters')return fixture.holdSchedulers?hold('schedulers',()=>[]):[];
   if(method==='compute.sshService.scheduler')return hold('schedulerSave',()=>({status:'unknown'}));
   return previous(method,data);
  });
  if(initialEdit){
   const {default:Chooser}=await import('/frontend/features/compute/ComputeConnectionChooser.tsx');
   window.renderWithProviders(window.React.createElement(Chooser,{initialEdit:{profileId:ssh.id,profileVersion:initialEdit==='older'?2:3,nonce:'selected-resource',...initialEdit==='service'?{section:'service'}:{}},
    activeResource:config,onLocal(){},onSsh(){},onClose(){window.testRoot.render(null);}}));
  }else{
   localStorage.setItem('studio.section','home');localStorage.setItem('studio.agent','false');
   await window.renderTest('App');
  }
 },{initialEdit,service});
}

export async function faultOpsChooser({check,edge}){
 for(const sshOnly of [false,true])await check(sshOnly?'fault-ops-saved-list-ssh-only':'fault-ops-saved-list-general',async page=>{
  await mountChooser(page);
  const opener=page.getByTestId(sshOnly?'home-connect-ssh':'unified-compute-entry');
  const chooser=page.getByTestId('compute-resource-manager'),current=chooser.locator('[data-profile-id="selected-ssh"][data-profile-version="3"]');
  const connect=current.locator('button[data-guide-target="saved-ssh"]');
  await opener.waitFor();await opener.click();await gate(page,'list');await chooser.getByText('正在读取连接…',{exact:true}).waitFor();
  if(!sshOnly){
   await edge(page,'c-5baee0bbba628d9bc6',async()=>{await finish(page,'list','fail');await chooser.getByText('暂时无法读取连接列表。',{exact:true}).waitFor();});
   await edge(page,'c-9cb0169d77f97fb2ec',async()=>{await button(chooser,'重试').click();await gate(page,'list');await chooser.getByText('正在读取连接…',{exact:true}).waitFor();});
  }
  await finish(page,'list');await current.waitFor();
  assert.equal(await chooser.getByTestId('saved-compute-profile').and(chooser.locator('[data-profile-id="selected-wsl"]')).count(),sshOnly?0:1);
  await edge(page,sshOnly?'c-28b85b61f2a08546c8':'c-4e3dce662a7662b2ad',async()=>{
   await button(chooser,'刷新连接列表').click();await gate(page,'list');await chooser.getByText('正在读取连接…',{exact:true}).waitFor();
   assert.equal(await current.getAttribute('data-profile-version'),'3');
  });
  if(sshOnly){
   await edge(page,'c-9728f5c546056ab738',async()=>{await finish(page,'list','fail');await chooser.getByTestId('compute-profile-refresh-warning').waitFor();await current.waitFor();});
  }else{
   await finish(page,'list');await current.waitFor();
  }
  await edge(page,sshOnly?'c-20068c8656edb1b952':'c-d3593c1ea602b65b6a',async()=>{
   await connect.click();await gate(page,'profile');assert.equal(await connect.isDisabled(),true);
  });
  const refusal=async()=>{await finish(page,'profile','fail');await chooser.locator('.compute-resource-error').getByText(/@compute\.profile-connect\]/).waitFor();await current.waitFor();};
  if(sshOnly)await refusal();
  else await edge(page,'c-26b279f22c0c8f9f81',refusal);
  assert.deepEqual((await calls(page,'compute.profiles.read')).map(row=>row.data),[{id:'selected-ssh',version:3}]);
  assert.equal((await calls(page,'compute.sshConnection.open')).length,0);
  await edge(page,sshOnly?'c-b162dbff274a9a2553':'c-57ea774b0a491b3bec',async()=>{
   await page.getByRole('dialog',{name:'连接计算资源',exact:true}).getByRole('button',{name:'关闭',exact:true}).click();
   await chooser.waitFor({state:'detached'});await opener.waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('studio.section')),'home');
  });
 });

 await check('fault-ops-chooser-wsl-reads-exact-saved-profile',async page=>{
  await mountChooser(page);
  await page.getByTestId('unified-compute-entry').click();await gate(page,'list');await finish(page,'list');
  const row=page.locator('[data-profile-id="selected-wsl"][data-profile-version="6"]');
  await button(row,'连接').click();await gate(page,'profile');
  await edge(page,'c-723a7caef8dd27849e',async()=>{
   await finish(page,'profile');await gate(page,'wslPlan');
   await page.getByTestId('compute-connection-guide').getByText('正在读取连接配置…',{exact:true}).waitFor();
  });
  assert.deepEqual((await calls(page,'compute.profiles.read')).map(row=>row.data),[{id:'selected-wsl',version:6}]);
  assert.deepEqual((await calls(page,'compute.connection.plan')).map(row=>row.data),[{profileId:'selected-wsl',profileVersion:6}]);
  await finish(page,'wslPlan');await page.getByTestId('compute-connection-guide').getByText(/Selected saved WSL.*Original Ubuntu/).waitFor();
  assert.equal((await calls(page,'compute.connection.connect')).length,0);
 });

 await check('fault-ops-chooser-import-wsl-edit-save-and-delete',async page=>{
  page.setDefaultTimeout(12_000);
  await mountChooser(page);
  await page.getByTestId('unified-compute-entry').click();await gate(page,'list');await finish(page,'list');
  const chooser=page.getByTestId('compute-resource-manager'),form=chooser.getByTestId('compute-profile-editor');
  await chooser.getByTestId('compute-import-ssh').and(page.locator(':enabled')).press('Enter');
  const select=chooser.getByLabel('选择连接来源');
  await select.waitFor();
  await edge(page,'c-dac867ebc974b16918',async()=>{
   await select.selectOption('owned-reference');await gate(page,'import');await finish(page,'import','unsupported');
   await chooser.getByText(/导入来源包含尚未支持的路由或认证引用/).waitFor();await select.waitFor();assert.equal(await form.count(),0);
  });
  assert.deepEqual((await calls(page,'ssh.import')).map(row=>row.data),[{ref:'owned-reference'}]);
  await chooser.getByTestId('compute-choice-local').click();await gate(page,'inventory');await finish(page,'inventory','fail');
  const distro=form.getByTestId('compute-profile-distribution'),name=form.getByTestId('compute-profile-name');
  await distro.fill('My explicit distribution');
  await edge(page,'c-3929a511d066eba9a3',async()=>{
   await button(form,'重新检测').click();await gate(page,'inventory');await finish(page,'inventory',['Only discovered distribution']);
   await form.locator('datalist option[value="Only discovered distribution"]').waitFor({state:'attached'});
   assert.equal(await distro.inputValue(),'My explicit distribution');
  });
  await name.fill('Draft local name');await button(form,'取消').click();
  const discard=page.getByRole('alertdialog').or(page.getByRole('dialog',{name:'放弃连接修改',exact:true}));
  await discard.waitFor();
  await edge(page,'c-1458f88f4291abc143',async()=>{await button(discard,'取消').click();await discard.waitFor({state:'detached'});assert.equal(await distro.inputValue(),'My explicit distribution');});
  await button(form,'保存连接').click();await gate(page,'save');
  await edge(page,'c-e2104b00deefb749a2',async()=>{
   await finish(page,'save');await chooser.getByText(/无法保存或读取连接.*@compute\.profile-save-wsl/).waitFor();
   assert.equal(await name.inputValue(),'Draft local name');assert.equal(await distro.inputValue(),'My explicit distribution');
  });
  await button(form,'取消').click();await button(discard,'放弃修改').click();await form.waitFor({state:'detached'});
  const owned=chooser.locator('[data-profile-id="selected-ssh"][data-profile-version="3"]');
  await button(owned,'编辑连接 Selected saved SSH').click();await gate(page,'inventory');await finish(page,'inventory',[]);
  await expand(form,'登录客户端设置');
  const sshDistro=form.getByTestId('compute-profile-ssh-distribution');
  await edge(page,'c-c018e6f5a85023b26d',async()=>{
   await button(form,'重新检测').click();await gate(page,'inventory');await finish(page,'inventory',['Only discovered distribution']);
   await form.locator('datalist option[value="Only discovered distribution"]').waitFor({state:'attached'});
   assert.equal(await sshDistro.inputValue(),'Original Ubuntu');
  });
  await name.fill('Draft SSH name');await button(form,'保存连接').click();await gate(page,'save');
  await edge(page,'c-eb3c1ef62e9ec1305b',async()=>{
   await finish(page,'save');await chooser.getByText(/无法保存或读取连接.*@compute\.profile-save-ssh/).waitFor();
   assert.equal(await name.inputValue(),'Draft SSH name');assert.equal(await form.getByTestId('compute-profile-host').inputValue(),'fixture.invalid');
  });
  await button(form,'取消').click();await button(discard,'放弃修改').click();await form.waitFor({state:'detached'});
  await owned.getByTestId('compute-profile-delete').click();
  const remove=page.getByTestId('compute-profile-delete-confirm'),confirmation=page.getByTestId('compute-profile-delete-confirmation');
  await confirmation.getByText('Selected saved SSH',{exact:true}).waitFor();
  await edge(page,'c-26f72ace9be23ddf02',async()=>{await remove.click();await gate(page,'remove');assert.equal(await remove.isDisabled(),true);await confirmation.getByText('删除中…',{exact:true}).waitFor();});
  await edge(page,'c-c4ab85151a413ad1f8',async()=>{await finish(page,'remove');await confirmation.getByText(/@compute\.profile-remove\]/).waitFor();assert.equal(await remove.isDisabled(),true);});
  await button(confirmation,'取消').click();await owned.waitFor();
  assert.deepEqual((await calls(page,'compute.profiles.remove')).map(row=>row.data),[{id:'selected-ssh',expectedVersion:3}]);
  const saves=(await calls(page,'compute.profiles.save')).map(row=>row.data);
  assert.deepEqual(saves.map(data=>[data.kind,data.name,data.id,data.expectedVersion,data.distribution]),[
   ['wsl','Draft local name',undefined,0,'My explicit distribution'],
   ['ssh','Draft SSH name','selected-ssh',3,'Original Ubuntu'],
  ]);
  assert.deepEqual((await calls(page,'diagnostics.frontendError')).filter(row=>['compute.profile-save-wsl','compute.profile-save-ssh'].includes(row.data.edgeId)).map(row=>row.data),[
   {edgeId:'compute.profile-save-wsl',message:'Original fixture save rejected'},
   {edgeId:'compute.profile-save-ssh',message:'Original fixture save rejected'},
  ]);
 });

 await check('fault-ops-chooser-resource-editor-and-base-reread',async page=>{
  await mountChooser(page,{initialEdit:'older'});
  const chooser=page.getByTestId('compute-resource-manager'),editor=chooser.getByTestId('compute-profile-editor');
  await gate(page,'list');await chooser.getByText('正在读取连接…',{exact:true}).waitFor();
  await edge(page,'c-34cd112226cd51a0ab',async()=>{
   await finish(page,'list');await editor.waitFor();await gate(page,'inventory');
   assert.equal(await editor.getByTestId('compute-profile-name').inputValue(),'Selected saved SSH');
   await chooser.getByText('正在编辑此连接的最新保存版本；已打开的原版本连接保留。',{exact:true}).waitFor();
  });
  await finish(page,'inventory',['Original Ubuntu']);
  await editor.getByTestId('compute-base-workspace-advanced').locator('summary').click();
  await gate(page,'base');await finish(page,'base','/fixture/first/workfile');
  const base=editor.getByTestId('base-workspace-settings');
  await base.getByTestId('base-workspace-ready').getByText('/fixture/first/workfile',{exact:true}).waitFor();
  await edge(page,'c-482ae023f0906a2e04',async()=>{
   await button(base,'重新读取').click();await gate(page,'base');await finish(page,'base','/fixture/second/workfile');
   await base.getByTestId('base-workspace-ready').getByText('/fixture/second/workfile',{exact:true}).waitFor();
  });
  assert.deepEqual((await calls(page,'compute.workspace.setup')).map(row=>row.data),Array.from({length:2},()=>({connectionId:'service-original-master',profileId:'selected-ssh',profileVersion:3,action:'inspect'})));
  assert.equal((await calls(page,'compute.profiles.save')).length,0);
 });

 await check('fault-ops-chooser-service-and-scheduler-recovery',async page=>{
  await mountChooser(page,{initialEdit:'service',service:true});
  const chooser=page.getByTestId('compute-resource-manager'),service=chooser.getByTestId('ssh-service-settings');
  await gate(page,'list');await chooser.getByText('正在读取连接…',{exact:true}).waitFor();
  await edge(page,'c-107cb0211af1dcc371',async()=>{await finish(page,'list');await service.getByText('Selected saved SSH · 作业服务设置',{exact:true}).waitFor();await gate(page,'registration');});
  await edge(page,'c-00e108f4646652d212',async()=>{
   await finish(page,'registration');await service.getByTestId('ssh-service-registration').getByText('已登记',{exact:true}).waitFor();
   assert.equal(await service.getByTestId('ssh-service-connection').inputValue(),'service-original-master');
  });
  await service.getByTestId('ssh-scheduler-open').click();
  const scheduler=page.getByTestId('ssh-scheduler-setup'),save=scheduler.getByTestId('ssh-scheduler-save');
  await scheduler.getByTestId('ssh-scheduler-name').fill('Retained scheduler');
  await scheduler.getByTestId('ssh-scheduler-kind').selectOption('slurm');
  await scheduler.getByTestId('ssh-scheduler-python').fill('/fixture/bin/python');
  await scheduler.getByTestId('ssh-scheduler-root').fill('/fixture/original-jobs');
  await save.click();await gate(page,'schedulerSave');
  await edge(page,'c-dc397901c3ed851888',async()=>{await finish(page,'schedulerSave');await scheduler.getByText(/保存结果尚未确认，请刷新已有配置/).waitFor();assert.equal(await save.isDisabled(),true);});
  await page.evaluate(()=>{window.__test.ops.holdSchedulers=true;});
  await edge(page,'c-8351a8400b9294d9ba',async()=>{
   await button(scheduler,'刷新').click();await gate(page,'schedulers');await finish(page,'schedulers');await save.and(page.locator(':enabled')).waitFor();
   assert.equal(await scheduler.getByTestId('ssh-scheduler-root').inputValue(),'/fixture/original-jobs');
  });
  await page.getByRole('dialog',{name:'当前作业服务的调度器与科学环境',exact:true}).getByRole('button',{name:'关闭',exact:true}).click();
  await service.getByTestId('ssh-service-stop').click();await gate(page,'serviceWork');
  await edge(page,'c-0063429756e8bdbb7d',async()=>{await finish(page,'serviceWork');await service.getByText(/服务停止尚未确认，请核对原连接.*@compute\.ssh-service-disconnect/).waitFor();});
  assert.deepEqual((await calls(page,'diagnostics.frontendError')).map(row=>row.data),[{edgeId:'compute.ssh-service-disconnect',message:'stop_timeout'}]);
  await gate(page,'registration');await finish(page,'registration');
  await service.getByTestId('ssh-service-update').click();await gate(page,'serviceUpdate');await finish(page,'serviceUpdate');
  await service.getByText(/尚无法从此工作区唯一确定原作业服务.*@compute\.ssh-service-update/).waitFor();
  await service.getByTestId('ssh-service-review-workspace').waitFor();
  const updateRequests=(await calls(page,'compute.sshService.connect')).map(row=>row.data);
  assert.equal(updateRequests.length,1);assert.equal(updateRequests[0].connectionId,'service-original-master');
  assert.equal(updateRequests[0].mode,'update');assert.equal(updateRequests[0].expectedAttemptId,'owned-attempt');
  await page.evaluate(()=>{window.__test.ops.mode='desktop-update';});
  await button(service,'刷新作业服务设置').click();await gate(page,'registration');await finish(page,'registration');
  const desktop=service.getByTestId('ssh-service-check-desktop');
  await desktop.click();await gate(page,'updates');
  await edge(page,'c-3c64160d8588374960',async()=>{await finish(page,'updates');await service.getByText('当前已是最新版本。',{exact:true}).waitFor();assert.equal(await service.getByTestId('ssh-service-connection').inputValue(),'service-original-master');});
  const wrote=(await calls(page,'compute.sshService.scheduler')).map(row=>row.data);
  assert.equal(wrote.length,1);assert.equal(wrote[0].connectionId,'service-original-master');assert.equal(wrote[0].attemptId,'owned-attempt');
  assert.deepEqual((await calls(page,'compute.sshService.disconnect')).map(row=>row.data),[{connectionId:'service-original-master',attemptId:'owned-attempt'}]);
  assert.equal((await calls(page,'compute.sshConnection.open')).length,0);
 });

 await check('fault-ops-wsl-original-plan-retry-and-connect-failure',async page=>{
  await page.evaluate(async()=>{
   const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
   const plan={planId:'original-workflow-plan',scope:'task',ownerName:'Preserved original flow',phase:'review',status:'review',intent:'existing',
    distributions:['Original Ubuntu'],locked:true,target:{distribution:'Original Ubuntu',root:'/fixture/original',port:8897},connection:'disconnected'};
   installResourceFixture({},({method,data,hold,previous})=>{
    if(method==='compute.connection.plan')return hold('plan',()=>plan);
    if(method==='compute.connection.status')return {...plan,phase:'checking_existing',status:'connecting',connection:'checking'};
    if(method==='compute.connection.connect')return hold('connect',()=>{throw Error('fixture original connection timed out');});
    if(method==='compute.connection.cancel')return {};
    return previous(method,data);
   });
   await window.renderTest('ComputeConnectionGuide',{taskId:'preserved-task',onClose(){}});
  });
  const guide=page.getByTestId('compute-connection-guide'),summary=guide.getByRole('region',{name:'连接摘要'});
  await gate(page,'plan');await finish(page,'plan');await summary.waitFor();
  await edge(page,'c-db63f55d85e4fb250a',async()=>{
   const retry=button(guide,'重新读取');
   await retry.click();await gate(page,'plan');
   await guide.getByTestId('loading-feedback').filter({hasText:/正在读取连接配置.*核对连接范围/}).waitFor();
   assert.equal(await retry.isDisabled(),true);await summary.getByText('Original Ubuntu',{exact:true}).waitFor();
  });
  await finish(page,'plan');await button(guide,'确认并连接').click();await gate(page,'connect');
  await edge(page,'c-5460c1160add3c3f4e',async()=>{await finish(page,'connect');await guide.getByText(/连接请求未确认.*@compute\.connect-wsl/).waitFor();await summary.getByText('Original Ubuntu',{exact:true}).waitFor();});
  assert.deepEqual((await calls(page,'compute.connection.plan')).map(row=>row.data),[{taskId:'preserved-task'},{taskId:'preserved-task'}]);
  const request=(await calls(page,'compute.connection.connect')).map(row=>row.data);
  assert.equal(request.length,1);assert.equal(request[0].planId,'original-workflow-plan');assert.match(request[0].requestId,/^[a-f0-9-]{36}$/);
 });
}
