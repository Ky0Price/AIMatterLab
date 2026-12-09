import assert from 'node:assert/strict';
import path from 'node:path';
import {captureTransition} from './fsm/capture.mjs';
import {exerciseFault} from './fsm/fault-condition.mjs';

async function selectedServiceApp(page,{unavailable=false,linked=false,deferManagedSnapshot=false,clusterInput}={}){
 await page.evaluate(async ({unavailable,linked,deferManagedSnapshot,clusterInput})=>{
  const f=window.__test,original=window.studio.invoke;f.recordSource='A';f.recordAvailable=!unavailable;f.recordIdentityOverride=null;f.recordHolds={};f.recordErrors=[];
  f.recordChat={id:'codex:record-observer',provider:'codex',threadId:'record-observer',name:'Read existing history',projectId:null,taskId:null};localStorage.setItem('studio.conversation',f.recordChat.id);localStorage.setItem('studio.section','runs');
  f.recordResource=id=>({schemaVersion:2,selectionId:'selection-'+id,kind:'ssh-connection',connectionId:'connection-'+id,profileId:'profile-'+id,profileVersion:1,sessionId:null,status:'selected',connectionStatus:'authenticated',authentication:'verified',operator:'agent',alive:true,workflowReady:true,agentReady:true,capabilities:{terminal:{status:'ready'},service:{status:'connected',workflowReady:true,agentReady:true}}});
  f.recordStatus=id=>({status:'connected',checkedAt:1,sourceKind:'ssh',connectionId:'connection-'+id,profileId:'profile-'+id,profileVersion:1,sourceId:f.recordIdentityOverride||(id==='A'?'a':'b').repeat(64),serviceVersion:'different'});
  f.history=id=>({...f.run,id:'history-'+id,name:'History '+id,status:'draft',project_id:'saved-project',environment_id:'saved-env',directory:'/saved/'+id,inputs:{'run.py':'/saved/run.py'},...(linked?{studio_workflow_binding:{schema_version:2,workflow_id:'original-task',step_id:'first'}}:{})});
  f.clusterHistory=id=>({...f.history(id),studio_workflow_binding:undefined,id:'cluster-history-'+id,name:'Cluster history '+id,kind:'cluster-run',cluster:{scheduler:'slurm'},cluster_id:'cluster',resources:{cpus:1},snapshots:clusterInput?[clusterInput]:[],...clusterInput&&{inputs:{[clusterInput.name]:clusterInput.source}},script:'# Saved script only',validation:{status:'not_run'},scientific_validation:{status:'not_run'},job_id:null});
  const origin={...f.recordChat,id:'codex:original',threadId:'original',taskId:'original-task',name:'Original workflow'};
  const task={id:origin.taskId,provider:origin.provider,threadId:origin.threadId,name:'Saved workflow',workflowVersion:2,workerSourceId:'a'.repeat(64),parameters:{},artifacts:[{id:'history-A',kind:'run'},{id:'cluster-history-A',kind:'cluster-run'}]};
  window.studio.invoke=async(method,data)=>{
   if(method==='conversation.list')return linked?[f.recordChat,origin]:[f.recordChat];
   if(method==='conversation.select'){
    f.calls.push({method,data});
    if(data.id!==origin.id)return f.recordChat;
    if(f.holdOriginSelection)await new Promise(resolve=>f.releaseOriginSelection=resolve);
    return origin;
   }
   if(method==='conversation.remember')return data?.threadId===origin.threadId?origin:f.recordChat;
   if(method==='task.list')return linked?[task]:[];
   if(method==='worker.restore'){f.calls.push({method,data});return {status:'disconnected',reason:'project_missing',conversationId:f.recordChat.id,checkedAt:1};}
   if(method==='compute.managed.snapshot'&&f.hostedVersion)return {resources:[{...f.recordResource('A'),kind:'ssh',name:'Newer service',serviceReady:true}],conversations:[],sources:[]};
   if(method==='compute.managed.runRecords'&&f.hostedVersion){
    if(data.connectionId!=='connection-A'||data.profileId!=='profile-A'||data.profileVersion!==1)throw Error('Wrong hosted service');
    if(f.holdRecordStatus)await new Promise(resolve=>{f.finishStatus=resolve;});
    return {sourceId:'a'.repeat(64),generation:'original',serviceVersion:'different',release:{order:'remote_newer',remoteVersion:'0.2.19',bundledVersion:'0.2.18'},local:[f.history('A')],cluster:[f.clusterHistory('A')]};
   }
   if(method==='worker.status'){f.calls.push({method,data});if(f.holdRecordStatus)await new Promise(resolve=>{f.finishStatus=resolve;});return f.recordAvailable?f.recordStatus(f.recordSource):{status:'unknown',checkedAt:1};}
   if(method==='compute.resource.status')return f.recordResource(f.recordSource);
   if(method==='compute.managed.snapshot'&&deferManagedSnapshot){
    if(!f.managedReadReleased)await new Promise(resolve=>{f.releaseManagedRead=()=>{f.managedReadReleased=true;resolve();};});
    return {resources:[],conversations:[],sources:[]};
   }
   if(method==='compute.managed.refresh'&&f.scheduleRefresh){
    f.scheduleRefresh.calls++;
    if(f.scheduleRefresh.fails)throw Error('Controlled managed schedule refresh failure');
    return {resources:[],conversations:[],sources:[]};
   }
   if(method==='compute.sshConnection.list')return {connections:[]};
   if(method==='sharedTerminal.list')return {sessions:[]};
   if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:data.params.threadId,turns:[{items:[{id:'saved-history',type:'agentMessage',text:'Preserved Agent history'}]}]}};
   if(method==='worker.request'&&['/api/runs','/api/cluster-runs','/api/run/status','/api/cluster/status','/api/cluster/observation'].includes(data.target)){
    f.calls.push({method,data});const id=f.recordSource,hold=f.recordHolds[id];if(hold&&['/api/runs','/api/cluster-runs'].includes(data.target))await new Promise(resolve=>hold.push(resolve));
    if(data.target==='/api/runs'){if(f.recordIndexUnavailable)throw Error('Synthetic index read unavailable');return [f.history(id)];}if(data.target==='/api/cluster-runs')return [f.clusterHistory(id)];if(data.target==='/api/run/status')return f.history(id);return f.clusterHistory(id);
   }
   return original(method,data);
  };return window.renderTest('App');
 },{unavailable,linked,deferManagedSnapshot,clusterInput});
 await page.getByText('Preserved Agent history',{exact:true}).waitFor();await page.locator('.composer textarea').fill('Keep my unsent history question');await page.locator('nav [data-testid="navigate-runs"]:visible').click();await page.getByTestId('jobs-page').waitFor();
}
const assertNoExecutionMutations=async page=>assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>['worker.connect','compute.sshConnection.open','compute.resource.activate','compute.profiles.save','task.execute','task.authoring.bindWorker'].includes(c.method)||c.method==='agent.rpc'&&c.data?.method==='turn/start'||c.method==='worker.request'&&/\/(submit|cancel|resume|revise|validate|prepare|collect)$/.test(c.data?.target||'')).length),0);

export async function frontendSelectedServiceRecordCases({check,out}){
 await check('ssh-registration-identity-experience-select-unready-record-source',async page=>{
  await selectedServiceApp(page);
  const target={connectionId:'identity-original',profileId:'identity-profile',profileVersion:4};
  await page.evaluate(target=>{
   const f=window.__test,original=window.studio.invoke;
   f.identityRecordCalls=[];f.identityRecordReady=false;
   window.studio.invoke=async(method,data)=>{
    f.identityRecordCalls.push({method,data});
    if(method==='compute.managed.snapshot')return {resources:[{...target,kind:'ssh',name:'Original SSH',
     resourceId:'ssh:'+target.profileId,serviceReady:f.identityRecordReady,serviceStatus:f.identityRecordReady?'ready':'configuration_required'}],conversations:[],sources:[]};
    if(method==='compute.managed.runRecords')return {sourceId:'d'.repeat(64),generation:'original',serviceVersion:'current',local:[],cluster:[]};
    return original(method,data);
   };
   f.events.forEach(fn=>fn({method:'studio/managedActivity'}));
  },target);
  const jobs=page.getByTestId('jobs-page');
  await jobs.getByRole('combobox',{name:'作业服务',exact:true}).selectOption(target.connectionId);
  const notice=jobs.getByTestId('jobs-source-diagnostic');
  await notice.waitFor();
  assert.match(await notice.innerText(),/所选作业服务需要核对配置。请在原 SSH 连接中核对作业服务，再同步记录。.*@run\.select-record-source\]/);
  assert.equal(await jobs.locator('[data-job-key="local:history-A"]').count(),0);
  assert.equal(await page.evaluate(()=>window.__test.identityRecordCalls.filter(c=>c.method==='compute.managed.runRecords').length),0);
  await page.screenshot({path:path.join(out,'ssh-registration-record-source.png')});
  await page.evaluate(()=>{const f=window.__test;f.identityRecordReady=true;f.events.forEach(fn=>fn({method:'studio/managedActivity'}));});
  await notice.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>window.__test.identityRecordCalls.filter(c=>c.method==='compute.managed.runRecords').map(c=>c.data)),[target]);
  await assertNoExecutionMutations(page);
 });
 for(const [source,id] of [['ready','c-b8f37410c8ce82fb8d'],['offline','c-1a0d1140a306cfbcae'],['stale','c-b7783eff7180d93502'],['changed','c-b384db2f583d32062c'],['newer','c-5ae16a938650fbc5c2']])await check('fault-app-record-source-'+source,async page=>{
  await selectedServiceApp(page);const jobs=page.getByTestId('jobs-page'),row=jobs.locator('[data-job-key="local:history-A"]');
  await row.waitFor();const sync=jobs.getByRole('button',{name:'同步记录',exact:true});
  if(source==='newer'){
   await page.evaluate(()=>{const f=window.__test;f.hostedVersion=true;f.events.forEach(fn=>fn({method:'studio/managedActivity'}));});
   await jobs.getByRole('combobox').locator('option[value="connection-A"]').first().waitFor({state:'attached'});await sync.click();
   await page.getByRole('button',{name:'检查本地桌面更新',exact:true}).filter({visible:true}).first().waitFor();
  }
  if(source==='changed'){
   await page.evaluate(()=>{const f=window.__test;const status=f.recordStatus;f.recordStatus=id=>({...status(id),connectionId:'foreign-master'});f.resetIdentity=()=>f.recordStatus=status;});
   await sync.click();await row.waitFor({state:'detached'});await jobs.getByTestId('jobs-source-diagnostic').waitFor();
   await page.evaluate(()=>window.__test.resetIdentity());
  }
  if(source==='offline'||source==='stale'){
   await page.evaluate(source=>{const f=window.__test;if(source==='offline')f.recordAvailable=false;else f.recordIndexUnavailable=true;},source);
   await sync.click();
   if(source==='offline')await jobs.getByText('当前作业服务尚未核对或不可用；可同步记录重新检查。',{exact:true}).waitFor();
   else await page.waitForFunction(()=>document.querySelector('[data-testid="jobs-observation-local"]')?.textContent.includes('保留上次记录')||document.querySelector('[data-testid="jobs-source-diagnostic"]')?.textContent.includes('run.refresh-records'));
  }
  await page.evaluate(()=>{const f=window.__test;f.holdRecordStatus=true;f.finishStatus=null;});
  await exerciseFault(page,id,async()=>{await sync.click();await page.waitForFunction(()=>typeof window.__test.finishStatus==='function');});
  const release=()=>page.evaluate(()=>{const f=window.__test;f.holdRecordStatus=false;f.finishStatus();});
  if(source==='offline')await exerciseFault(page,'c-9572e8850f5cf72ecb',async()=>{await release();await jobs.getByText('当前作业服务尚未核对或不可用；可同步记录重新检查。',{exact:true}).waitFor();assert(await row.locator('.job-record-open').isDisabled());});
  else if(source==='stale')await exerciseFault(page,'c-c680e74248e2cceeae',async()=>{await release();await jobs.getByText('记录读取失败 · 保留上次记录',{exact:true}).waitFor({state:'attached'});assert(await row.locator('.job-record-open').isEnabled());});
  else {await release();await row.waitFor();}
  await assertNoExecutionMutations(page);
 });
 await check('selected-service-run-refresh-distinguishes-managed-schedule-failure',async page=>{
  await selectedServiceApp(page,{deferManagedSnapshot:true});
  const jobs=page.getByTestId('jobs-page'),row=jobs.locator('[data-job-key="local:history-A"]');
  await row.getByText('History A',{exact:true}).waitFor();
  await page.evaluate(()=>{
   const f=window.__test,original=f.history;
   f.scheduleRefresh={calls:0,fails:true};
   f.history=id=>({...original(id),name:'Refreshed job index '+id});
  });
  const sync=jobs.getByRole('button',{name:'同步记录',exact:true});
  const schedule=jobs.getByTestId('managed-schedules-refresh-warning');
  await sync.waitFor();assert.equal(await sync.count(),1);
  await captureTransition(page,{from:'app.runs',to:'app.runs',button:'同步记录 / 重试读取记录',
   when:'原作业索引已返回，但托管计划的独立刷新失败。',description:'正常同步入口返回新作业索引；待核对提示仅位于托管计划区域。',action:async()=>{
    await sync.click();
    await row.getByText('Refreshed job index A',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__test.scheduleRefresh.calls),0,'Do not overlap the in-flight managed read');
    await page.evaluate(()=>window.__test.releaseManagedRead());
    await schedule.waitFor();
    await page.getByTestId('managed-resources-pending').waitFor({state:'hidden'});
    assert.equal(await schedule.count(),1);
   }});
  assert.match(await schedule.innerText(),/暂时无法刷新托管计划，保留上次读取的计划。/);
  assert.equal(await page.getByTestId('global-diagnostic-toast').count(),0);
  await page.evaluate(()=>{
   const f=window.__test;f.scheduleRefresh.fails=false;f.recordIndexUnavailable=true;
  });
  await sync.click();
  await schedule.waitFor({state:'hidden'});
  await jobs.getByText(/@run\.refresh-records\]/).waitFor();
  assert.equal(await row.isVisible(),true);
  assert.equal(await page.evaluate(()=>window.__test.scheduleRefresh.calls),2);
  await assertNoExecutionMutations(page);
 });
 for(const location of ['local','cluster'])await check('experience-job-details-return-to-origin-'+location,async page=>{
  await selectedServiceApp(page,{linked:true});
  const key=location==='cluster'?'cluster:cluster-history-A':'local:history-A';
  await page.locator('[data-job-key="'+key+'"] .job-record-open').click();
  const link=page.getByTestId('detail-origin-conversation');
  const heading=page.locator(location==='local'?'.detail-heading':'.cluster-review .page-heading');
  assert.equal(await heading.getByTestId('run-origin').innerText(),location==='local'?'计算流程图作业':'独立作业');
  assert.match(await link.innerText(),/Original workflow/);
  await page.evaluate(()=>window.__test.holdOriginSelection=true);
  await link.scrollIntoViewIfNeeded();
  await captureTransition(page,{from:location==='local'?'work.run':'ops.clusterRun',to:'chat.select.existing',button:'返回会话',
   when:'原作业来源已读取且仍匹配，当前详情已核对到唯一可访问的关联会话。',action:async()=>{
    assert.equal(await link.count(),1);
    await link.click();
    await page.waitForFunction(()=>typeof window.__test.releaseOriginSelection==='function');
    const calls=await page.evaluate(()=>window.__test.calls.filter(call=>call.method==='conversation.select'&&call.data.id==='codex:original'));
    assert.equal(calls.length,1);
    assert.equal(await page.locator('.composer textarea').inputValue(),'Keep my unsent history question');
    assert.equal(await link.isVisible(),true);
   }});
  await page.evaluate(()=>{window.__test.holdOriginSelection=false;window.__test.releaseOriginSelection();});
  await page.getByTestId('agent-task-page').getByText('Saved workflow',{exact:true}).first().waitFor();
  await assertNoExecutionMutations(page);
 });
 for(const width of [1024,1366])await check('selected-service-records-experience-workbench-'+width,async page=>{
  await page.setViewportSize({width,height:768});await selectedServiceApp(page);
  await page.waitForFunction(()=>document.querySelector('.job-record-open')?.disabled===false);
  const detail=page.locator('.jobs-more-filters');assert.equal(await detail.evaluate(node=>node.open),false);
  await page.mouse.move(0,0);await page.keyboard.press('Escape');
  const sources=page.locator('.jobs-sources');assert.equal(await sources.evaluate(node=>node.open),false);
  const first=await page.locator('.job-record-open').first().boundingBox(),content=await page.locator('.workspace-content').boundingBox();
  assert(first&&content&&first.y+first.height<=content.y+content.height+1,'The first record can be opened in the initial viewport');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:path.join(out,'workbench-jobs-'+width+'.png')});await assertNoExecutionMutations(page);
 });
 await check('selected-service-records-experience-open-cluster-switch-with-reused-id',async page=>{
  await selectedServiceApp(page);
  await page.evaluate(()=>{const f=window.__test,original=f.clusterHistory;f.clusterHistory=id=>({...original(id),id:'shared-cluster-run'});});
  await page.getByRole('button',{name:'同步记录',exact:true}).click();
  await page.locator('[data-job-key="cluster:shared-cluster-run"] .job-record-open').click();
  await page.getByRole('heading',{name:'Cluster history A',exact:true}).waitFor();
  await page.evaluate(()=>{const f=window.__test;f.recordSource='B';f.events.forEach(fn=>fn({method:'studio/computeResourceChanged'}));});
  await page.getByTestId('jobs-page').waitFor();
  await page.locator('[data-job-key="cluster:shared-cluster-run"]').getByText('Cluster history B',{exact:true}).waitFor();
  assert.equal(await page.getByTestId('cluster-review').count(),0);assert.equal(await page.locator('.composer textarea').inputValue(),'Keep my unsent history question');await assertNoExecutionMutations(page);
 });
 await check('selected-service-records-experience-uncertain-cancel-receipt',async page=>{
  await selectedServiceApp(page);
  await page.evaluate(()=>{const f=window.__test,original=f.clusterHistory;f.clusterHistory=id=>({...original(id),status:'unknown',cancellation:{status:'unconfirmed',signal_sent:null}});});
  await page.locator('[data-job-key="cluster:cluster-history-A"] .job-record-open').click();
  await page.getByTestId('cluster-cancellation-receipt').getByText('撤销命令的送达情况未知，请核对原作业。',{exact:true}).waitFor();
  await assertNoExecutionMutations(page);
 });
 await check('selected-service-records-experience-recent-records-and-command-open-readonly-history',async page=>{
  await selectedServiceApp(page);
  await page.evaluate(()=>{const f=window.__test,original=f.history;f.history=id=>({...original(id),status:'queued'});});
  await page.getByRole('button',{name:'同步记录',exact:true}).click();
  await page.locator('nav [data-testid="navigate-home"]:visible').click();
  const recent=page.locator('.recent-runs').getByRole('button',{name:/^History A/});
  await recent.click();
  await page.getByTestId('run-readonly-observation').waitFor();
  await page.locator('nav [data-testid="navigate-runs"]:visible').click();
  assert.equal(await page.locator('.queue-strip').count(),0);
  await page.locator('.job-record-open').filter({has:page.getByText('History A',{exact:true})}).click();
  await page.getByTestId('run-readonly-observation').waitFor();
  await page.keyboard.press('Control+k');await page.getByRole('textbox',{name:'搜索页面、引擎或任务…',exact:true}).fill('Cluster history A');
  await page.locator('.command-list button').filter({hasText:'Cluster history A'}).click();
  await page.getByRole('heading',{name:'Cluster history A',exact:true}).waitFor();
  await page.getByTestId('run-readonly-observation').waitFor();await assertNoExecutionMutations(page);
  assert.equal(await page.locator('.composer textarea').inputValue(),'Keep my unsent history question');
 });
 await check('selected-service-records-experience-unbound-history-and-readonly-details',async page=>{
  const clusterInput={name:'run.py',source:'/saved/A/original/run.py',source_kind:'local',sha256:'a'.repeat(64),size:12};
  await selectedServiceApp(page,{clusterInput});const local=page.locator('.job-record-open').filter({has:page.getByText('History A',{exact:true})});await page.waitForFunction(()=>!document.querySelector('.job-record-open')?.disabled);await page.getByText('运行记录可查看；提交、续算等操作需匹配原服务与权限。',{exact:true}).waitFor();
  const version=page.getByTestId('worker-service-version');assert.equal(await version.getAttribute('data-version'),'different');assert.equal(await version.evaluate(node=>node.open),false);
  const label=version.getByText('作业服务与当前软件版本不同',{exact:true});assert.equal(await label.count(),1);await label.click();
  await version.getByText(/选择“更新作业服务”可核对原连接/).waitFor();assert.match(await version.innerText(),/兼容更新会接管已有作业，格式不兼容时请等任务完成后再更新/);assert.doesNotMatch(await version.innerText(),/本地 WSL/);await label.click();
  assert.equal(await page.getByText('作业服务未连接；请先恢复原服务，再打开运行记录。',{exact:true}).isVisible().catch(()=>false),false);
  const before=await page.evaluate(()=>({restores:window.__test.calls.filter(c=>c.method==='worker.restore').length,reads:window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/runs').length}));await page.getByRole('button',{name:'同步记录',exact:true}).click();await page.waitForFunction(count=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/runs').length>count,before.reads);await page.waitForFunction(()=>!document.querySelector('.job-record-open')?.disabled);assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.restore').length),before.restores);
  await local.click();await page.getByTestId('run-readonly-observation').waitFor();assert.equal(await page.getByRole('button',{name:'提交计算',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'验证',exact:true}).isDisabled(),true);await page.getByRole('tab',{name:'输入',exact:true}).click();assert.match(await page.locator('.input-record').innerText(),/run.py/);assert.equal(await page.locator('.composer textarea').inputValue(),'Keep my unsent history question');await page.screenshot({path:path.join(out,'selected-service-local-readonly.png')});
  await page.locator('nav [data-testid="navigate-runs"]:visible').click();
  await page.locator('.job-record-open').filter({has:page.getByText('Cluster history A',{exact:true})}).click();
  const cluster=page.getByTestId('cluster-review');
  await cluster.getByTestId('run-readonly-observation').waitFor();
  const name=cluster.getByRole('textbox',{name:'作业名称',exact:true});
  assert.equal(await name.inputValue(),'Cluster history A');assert.equal(await name.isDisabled(),true);
  assert.equal(await cluster.getByRole('spinbutton',{name:'时长上限（秒）',exact:true}).isDisabled(),true);
  assert.equal(await cluster.getByRole('button',{name:'审阅完成，提交到集群',exact:true}).isDisabled(),true);
  assert.equal(await cluster.getByRole('button',{name:'保存修订并预览脚本',exact:true}).isDisabled(),true);
  assert.equal(await cluster.getByRole('button',{name:'放弃未保存修订',exact:true}).count(),0);
  assert.equal(await cluster.getByRole('button',{name:'取消已核实作业',exact:true}).count(),0);
  assert.equal(await cluster.getByRole('button',{name:'让 Agent 分析',exact:true}).count(),0);
  assert.equal(await cluster.getByRole('button',{name:'打开修订后的作业',exact:true}).count(),0);
  assert.equal(await cluster.getByTestId('collect-cluster-results').isDisabled(),true);
  await cluster.locator('details.advanced-field-group > summary').press('Enter');
  const source=cluster.getByRole('region',{name:'输入快照',exact:true}).locator('[data-cluster-input="run.py"]');
  await source.getByText(clusterInput.source,{exact:true}).waitFor();
  await source.getByText(clusterInput.sha256,{exact:true}).waitFor();
  assert.equal(await source.getByRole('textbox',{name:'文件路径 · run.py',exact:true}).isDisabled(),true);
  assert.equal(await cluster.locator('input:enabled:not([readonly]), select:enabled, textarea:enabled:not([readonly])').count(),0);
  assert.equal(await cluster.locator('.batch-script').innerText(),'# Saved script only');
  const businessCalls=await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data?.target.startsWith('/api/cluster/')&&
   !['/api/cluster/observation','/api/cluster/status','/api/cluster/log','/api/cluster/input'].includes(c.data.target)));
  assert.deepEqual(businessCalls,[]);await assertNoExecutionMutations(page);
  assert.equal(await page.locator('.composer textarea').inputValue(),'Keep my unsent history question');
  await page.screenshot({path:path.join(out,'selected-service-cluster-readonly.png')});
 });
 await check('selected-service-records-experience-switch-race-and-wrong-source-click',async page=>{
  await selectedServiceApp(page);await page.waitForFunction(()=>!document.querySelector('.job-record-open')?.disabled);await page.evaluate(()=>window.__test.recordHolds.A=[]);await page.getByRole('button',{name:'同步记录',exact:true}).click();await page.waitForFunction(()=>window.__test.recordHolds.A.length===2);
  await page.evaluate(()=>{const f=window.__test;f.recordSource='B';f.recordHolds.B=[];f.events.forEach(fn=>fn({method:'studio/computeResourceChanged'}));});await page.getByText('History A',{exact:true}).waitFor({state:'hidden'});assert.equal(await page.locator('.job-record-open').count(),0);await page.waitForFunction(()=>window.__test.recordHolds.B.length===2);await page.evaluate(()=>{const f=window.__test,held=f.recordHolds.B;delete f.recordHolds.B;held.forEach(done=>done());});await page.getByText('History B',{exact:true}).waitFor();await page.waitForFunction(()=>!document.querySelector('.job-record-open')?.disabled);await page.evaluate(()=>{const f=window.__test,held=f.recordHolds.A;delete f.recordHolds.A;held.forEach(done=>done());});await page.waitForTimeout(100);assert.equal(await page.getByText('History A',{exact:true}).count(),0);
  await page.evaluate(()=>window.__test.recordIdentityOverride='c'.repeat(64));const before=await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/run/status').length);await page.locator('.job-record-open').filter({has:page.getByText('History B',{exact:true})}).click();await page.getByText('当前作业服务尚未核对或不可用；可同步记录重新检查。',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.request'&&c.data.target==='/api/run/status').length),before);assert.equal(await page.getByTestId('run-readonly-observation').count(),0);await assertNoExecutionMutations(page);await page.screenshot({path:path.join(out,'selected-service-source-mismatch.png')});
 });
 await check('selected-service-records-experience-unavailable-is-truthful-and-readonly-recheck',async page=>{
  await selectedServiceApp(page,{unavailable:true});
  const failure=page.getByTestId('jobs-empty');
  await failure.getByRole('heading',{name:'记录尚未读取完整'}).waitFor();
  await failure.getByText('所选来源尚未读取成功，可同步原记录后再查看。',{exact:true}).waitFor();
  assert.equal(await page.locator('.job-record-open').count(),0);
  assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.request'&&['/api/runs','/api/cluster-runs'].includes(c.data.target)).length),0);
  const reads=await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.status').length);
  await failure.getByRole('button',{name:'重试读取记录',exact:true}).click();
  await page.waitForFunction(n=>window.__test.calls.filter(c=>c.method==='worker.status').length>n,reads);
  await failure.getByRole('heading',{name:'记录尚未读取完整'}).waitFor();
  await assertNoExecutionMutations(page);assert.equal(await page.locator('.composer textarea').inputValue(),'Keep my unsent history question');await page.screenshot({path:path.join(out,'selected-service-unavailable.png')});
 });
 await check('selected-service-records-experience-event-storm-and-stale-same-source-open',async page=>{
  await selectedServiceApp(page);await page.waitForFunction(()=>!document.querySelector('.job-record-open')?.disabled);const calls=await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.status'||c.method==='worker.request'&&['/api/runs','/api/cluster-runs'].includes(c.data.target)).length);
  await page.evaluate(()=>{const f=window.__test;for(let i=0;i<40;i++)for(const method of ['studio/toolsStatus','studio/sshServiceChanged'])f.events.forEach(fn=>fn({method,params:method==='studio/toolsStatus'?{status:'ready',count:26}:{status:'connected',workflowReady:true,connectionId:'connection-A'}}));});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.__test.calls.filter(c=>c.method==='worker.status'||c.method==='worker.request'&&['/api/runs','/api/cluster-runs'].includes(c.data.target)).length),calls);
  await page.evaluate(()=>window.__test.recordIndexUnavailable=true);await page.getByRole('button',{name:'同步记录',exact:true}).click();await page.getByText('记录读取失败 · 保留上次记录',{exact:true}).waitFor();const row=page.locator('.job-record-open').filter({has:page.getByText('History A',{exact:true})});assert.equal(await row.isEnabled(),true);await row.click();await page.getByTestId('run-readonly-observation').waitFor();assert.equal(await page.getByRole('button',{name:'提交计算',exact:true}).isDisabled(),true);await assertNoExecutionMutations(page);await page.screenshot({path:path.join(out,'selected-service-stale-index-fresh-detail.png')});
 });
}
