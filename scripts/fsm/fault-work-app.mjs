import assert from 'node:assert/strict';
import {exerciseFault} from './fault-condition.mjs';

const taskId='original-workflow-recovery',runId='original-local-index-record';
const originalSsh={id:'original-workflow-ssh',version:5,kind:'ssh',name:'Original workflow service',host:'fixture.invalid',username:'fixture',port:22,ssh_client:'ssh.exe',mode:'interactive'};
const controls={task:'c-52e693692b371399ee',deployment:'c-ce6f6c507368e8468b'};
const snapshot=page=>page.evaluate(()=>window.workApp.calls);
async function app(page,view){
 await page.setDefaultTimeout(14000);
 await page.evaluate(({view,taskId,runId,originalSsh})=>{
  const f=window.__test,original=window.studio.invoke;
  const offline=['task','deployment'].includes(view),binding={kind:'ssh',version:2,profileId:originalSsh.id,profileVersion:originalSsh.version,hostIdentity:{hostname:'original',uid:1001,machineId:'fixture-machine'},root:'/fixture/original-worker',runtime:'/fixture/original-worker/runtime',runtimeId:'fixture-runtime'};
  const connected={status:'connected',sourceId:'d'.repeat(64),checkedAt:1,serviceVersion:'current'},disconnected={status:'disconnected',checkedAt:1,reason:'ssh_reconnect_required'};
  const watchReconnect=['worker.connect','compute.connection.plan','compute.connection.connect','compute.sshConnection.open','compute.sshService.connect','task.execute'];
  f.workerStatus=offline?disconnected:connected;
  f.task={id:taskId,provider:'codex',threadId:'audit-work-thread',projectId:'project',name:'Workflow of original disconnected worker',workflowVersion:2,parameters:{engine:'pydyn.md'},steps:[],artifacts:[],parameterRevision:1,review:{status:'not_run'},updatedAt:1,authoring:{workerBinding:offline?binding:{distribution:'OriginalFixture',root:binding.root,port:8767}},workspaceChoice:'draft'};
  const chat={id:'codex:'+f.task.threadId,provider:'codex',threadId:f.task.threadId,name:'Original workflow chat',projectId:'project',taskId};
  const audit=window.workApp={calls:[],assets:[],showRun:false};
  const run={...f.run,id:runId,name:'Original read-back local run',status:'succeeded'};
  const viewId={task:'agent-task:'+taskId,deployment:'agent-task:'+taskId,assets:'assets',record:'task:'+runId}[view];
  if(offline||view==='assets')f.conversation=chat;
  localStorage.setItem('studio.section',viewId);
  if(offline||view==='assets')localStorage.setItem('studio.conversation',chat.id);
  window.studio.invoke=async(method,request)=>{
   if(method==='worker.restore'||method==='worker.status')return f.workerStatus;
   if(method==='conversation.list')return offline||view==='assets'?[chat]:[];
   if(method==='conversation.select')return offline||view==='assets'?chat:{fresh:true};
   if(method==='task.list')return [f.task];
   if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(request.method))return {thread:{id:chat.threadId,turns:[]},model:'audit-model'};
   if(offline){
    if(watchReconnect.includes(method)){audit.calls.push({method,request});throw Error('Unexpected action during SSH settings review: '+method);}
    if(method==='compute.resource.status')return {schemaVersion:2,selectionId:null,kind:null,status:'none'};
    if(method==='compute.profiles.list')return {profiles:[originalSsh,{...originalSsh,id:'unrelated-ssh',version:9,name:'Unrelated SSH'}]};
    if(method==='compute.sshConnection.list')return {connections:[]};
    if(method==='compute.sshService.registration'){
     audit.calls.push({method,request});
     return {profileId:originalSsh.id,profileVersion:originalSsh.version,status:'configured',registration:{root:binding.root,runtime:binding.runtime,workerJobFormat:'sqlite-v1'}};
    }
   }
   if(method==='materials.search'){audit.calls.push({method,request});return {documents:[{material_id:'mp-149',formula:'Si',n_atoms:2}]};}
   if(method==='materials.import'){
    audit.calls.push({method,request});audit.assets.push({id:'saved-2',project_id:'project',name:'Observed imported structure',path:'/fixture/project/mp-149.xyz',kind:'structure',sha256:'c'.repeat(64)});
    throw Error('Original import acknowledgment unavailable');
   }
   if(method==='worker.request'&&request.target==='/api/assets'){
    audit.calls.push({method,request});
    if(request.method==='GET')return structuredClone(audit.assets);
    audit.assets.push({id:'saved-1',project_id:'project',name:'Observed registered trajectory',path:'/fixture/project/original.xyz',kind:'dataset',sha256:'a'.repeat(64)});
    throw Error('Original registration acknowledgment unavailable');
   }
   if(method==='worker.request'&&request.target==='/api/runs'){audit.calls.push({method,request});return audit.showRun?[run]:[];}
   return original(method,request);
  };
  return window.renderTest('App');
 },{view,taskId,runId,originalSsh});
 await page.locator('.shell').waitFor();
 const workspace=page.getByTestId('show-workspace');
 if(await workspace.isVisible()&&await workspace.getAttribute('aria-pressed')!=='true')await workspace.click();
}

export async function workAppFaults({check}){
 for(const view of ['task','deployment'])await check('fault-work-app-'+view+'-reconnects-original',async page=>{
  await app(page,view);
  if(view==='deployment'){
   await page.getByTestId('workflow-run-entry').locator(':scope > summary').press('Enter');
   await page.getByTestId('open-deployment').press('Enter');
  }
  const label=view==='task'?'重新连接':'恢复此流程的连接';
  const owner=page.getByTestId(view==='task'?'workflow-offline':'deployment-context-state');
  const button=owner.getByRole('button',{name:label,exact:true});
  await button.waitFor();
  const service=page.getByTestId('ssh-service-settings');
  await exerciseFault(page,controls[view],async()=>{
   await button.press('Enter');await service.getByText(`${originalSsh.name} · 作业服务设置`,{exact:true}).waitFor();
   const locations=service.getByTestId('ssh-service-locations');
   await locations.locator('summary').press('Enter');
   await locations.getByText('/fixture/original-worker',{exact:true}).waitFor();
   assert.equal(await service.getByTestId('ssh-service-connection').inputValue(),'');
   assert.equal(await service.getByTestId('ssh-service-reuse').isDisabled(),true);
  },'实际工作台打开原流程绑定的 SSH 档案版本及已登记服务目录；只核对设置，未选择登录或接入服务。');
  await page.getByRole('dialog',{name:'连接计算资源',exact:true}).getByRole('button',{name:'关闭',exact:true}).press('Enter');await service.waitFor({state:'detached'});
  await owner.waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.section')),`${view==='task'?'agent-task':'deployment'}:${taskId}`);
  assert.deepEqual(await snapshot(page),[{method:'compute.sshService.registration',request:{profileId:originalSsh.id,profileVersion:originalSsh.version}}]);
 });

 await check('fault-work-app-missing-local-record-syncs-original-index',async page=>{
  await app(page,'record');
  const unavailable=page.getByTestId('run-record-unavailable'),sync=unavailable.getByRole('button',{name:'同步记录',exact:true});
  await sync.waitFor();await unavailable.getByText('当前连接未返回此记录',{exact:true}).waitFor();
  const before=(await snapshot(page)).filter(c=>c.request?.target==='/api/runs').length;
  await exerciseFault(page,'c-754aebee68159e2722',async()=>{
   await page.evaluate(()=>window.workApp.showRun=true);
   await sync.press('Enter');await page.locator('.run-detail').getByText('Original read-back local run',{exact:true}).waitFor();
   assert.equal(await unavailable.count(),0);
  },'工作台保留原本地运行路由，显式同步原服务索引后显示相同作业。');
  assert((await snapshot(page)).filter(c=>c.request?.target==='/api/runs').length>before);
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.section')),'task:'+runId);
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='task.execute'||c.data?.target?.endsWith('/submit')).length),0);
 });

 await check('fault-work-app-asset-inventory-reconciles-uncertain-writes',async page=>{
  await page.clock.install();await app(page,'assets');
  const inspector=page.getByTestId('asset-inspector'),assets=page.getByTestId('registered-project-assets');
  await inspector.waitFor();
  await inspector.getByTestId('asset-environment').selectOption('env');
  await inspector.getByTestId('asset-path').fill('/fixture/project/original.xyz');
  await inspector.getByTestId('asset-register').press('Enter');await inspector.getByText('未能确认资产登记',{exact:true}).waitFor();
  await exerciseFault(page,'c-568fffcafbc08edf55',async()=>{
   assert.equal(await assets.getByText('Observed registered trajectory',{exact:true}).count(),0);
   await inspector.getByRole('button',{name:'查看项目登记列表',exact:true}).press('Enter');
   await assets.getByText('Observed registered trajectory',{exact:true}).waitFor();
   assert.equal(await assets.evaluate(node=>node===document.activeElement),true);
  },'第一次写入响应未知，直接走原项目清单入口重新读到原路径的登记，未重新发出写入。');
  const materials=page.locator('.materials-project');
  await materials.getByLabel('化学式或 MP-ID',{exact:true}).fill('mp-149');
  await materials.getByRole('button',{name:'搜索结构',exact:true}).press('Enter');
  await materials.getByLabel('检查环境',{exact:true}).selectOption('env');
  await materials.getByRole('button',{name:'导入并校验',exact:true}).press('Enter');
  await materials.getByText('未能确认结构导入',{exact:true}).waitFor();
  await exerciseFault(page,'c-855cd5146962561d40',async()=>{
   assert.equal(await assets.getByText('Observed imported structure',{exact:true}).count(),0);
   await materials.getByRole('button',{name:'查看项目资产清单',exact:true}).press('Enter');
   await assets.getByText('Observed imported structure',{exact:true}).waitFor();
   await assets.getByText('Observed registered trajectory',{exact:true}).waitFor();
  },'导入回复未知时重新读实际已登记列表，原数据和已导入结构并列；材料导入只发送一次。');
  const captured=await snapshot(page);
  assert.deepEqual(captured.filter(c=>c.method==='worker.request'&&c.request.target==='/api/assets'&&c.request.method==='POST').map(c=>c.request.data),[{project_id:'project',environment_id:'env',path:'/fixture/project/original.xyz',kind:'dataset'}]);
  assert.deepEqual(captured.filter(c=>c.method==='materials.import'),[{method:'materials.import',request:{project_id:'project',environment_id:'env',material_id:'mp-149'}}]);
 });
}
