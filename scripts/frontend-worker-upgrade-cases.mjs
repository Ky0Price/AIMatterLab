import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {exerciseFault} from './fsm/fault-condition.mjs';

async function mountUpgradeApp(page,{identity=false,unconfirmed=false,hostedHistory=false,risk='ready',holdReview=false,changeReview=false,failReview=false}={}){
 await page.evaluate(async({identity,unconfirmed,hostedHistory,risk,holdReview,changeReview,failReview})=>{
  const f=window.__test,original=window.studio.invoke;f.upgradeTarget='A';f.upgradeVersion=unconfirmed?'unconfirmed':'different';f.upgradeIdentity=identity;f.upgradeCalls=[];f.upgradeFinishes=0;
  f.profileFor=id=>({id:'upgrade-profile-'+(hostedHistory?'shared':id),version:1,kind:'ssh',name:'Upgrade fixture '+id,host:'fixture.invalid',username:'fixture',port:22,ssh_client:'/usr/bin/ssh',mode:'interactive'});
  f.connectionFor=id=>({schemaVersion:2,connectionId:'connection-'+id,profileId:f.profileFor(id).id,profileVersion:1,loginRequestId:'original-'+id,status:'authenticated',authentication:'verified',capabilities:{multiplex:true},terminalSessionIds:['shell-'+id],serviceIds:['service-'+id],revision:1});
  f.shellFor=id=>({connectionId:'connection-'+id,sessionId:'shell-'+id,name:'Existing shell '+id,kind:'ssh',mode:'interactive',owner:'human',ownerEpoch:2,alive:true,status:'running',resource:{kind:'ssh-connection',connectionId:'connection-'+id,profileId:f.profileFor(id).id,profileVersion:1}});
  f.serviceFor=id=>({schemaVersion:2,connectionId:'connection-'+id,profileId:f.profileFor(id).id,profileVersion:1,serviceId:'service-'+id,attemptId:'attempt-'+id,status:f.upgradeIdentity?'unknown':'connected',workflowReady:!f.upgradeIdentity,serviceActive:true,operator:f.upgradeIdentity?'human':'agent',phase:f.upgradeIdentity?'checking_health':'ready',revision:1,...f.upgradeIdentity?{error:{code:'worker_health_invalid',privateDetails:'PRIVATE_FIXTURE_IDENTITY'}}:{}});
  f.upgradeService=f.serviceFor('A');f.upgradeChat={id:'codex:upgrade-view',provider:'codex',threadId:'upgrade-view',name:'Existing service chat',projectId:'project',taskId:null};localStorage.setItem('studio.conversation',f.upgradeChat.id);
  f.upgradeResource=()=>({schemaVersion:2,selectionId:'selection-'+f.upgradeTarget,kind:'ssh-connection',connectionId:'connection-'+f.upgradeTarget,profileId:f.profileFor(f.upgradeTarget).id,profileVersion:1,status:'selected',connectionStatus:'authenticated',authentication:'verified',alive:true,operator:'agent',workflowReady:f.upgradeService.workflowReady,agentReady:f.upgradeService.workflowReady,capabilities:{terminal:{status:'ready'},service:{status:f.upgradeService.status,workflowReady:f.upgradeService.workflowReady,agentReady:f.upgradeService.workflowReady}}});
  f.upgradeStatus=()=>f.upgradeIdentity?{status:'unknown',checkedAt:1}:{status:'connected',sourceKind:'ssh',connectionId:'connection-'+f.upgradeTarget,profileId:f.profileFor(f.upgradeTarget).id,profileVersion:1,sourceId:(f.upgradeVersion==='current'?'c':f.upgradeTarget==='A'?'a':'b').repeat(64),serviceVersion:f.upgradeVersion,checkedAt:1};
  const originalRef={connectionId:'connection-A',profileId:f.profileFor('A').id,profileVersion:1};
  const hosted={...originalRef,kind:'ssh',resourceId:'ssh:'+originalRef.profileId,name:'Original hosted service',mode:'interactive',serviceReady:true,serviceStatus:'ready'};
  const oldRuntime='a'.repeat(20),bundledRuntime='c'.repeat(20);
  f.remoteRuntime=oldRuntime;
  f.upgradeIpc=[];f.upgradeDispatches=0;f.reviewSequence=0;
  f.changeService=()=>{
   f.remoteRuntime='d'.repeat(20);
   f.upgradeService={...f.upgradeService,attemptId:'replacement-A',operator:'human',revision:41};
   f.events.forEach(fn=>fn({method:hostedHistory?'studio/managedActivity':'studio/sshServiceChanged'}));
  };
  f.upgradeRunStatus='running';
  const readyRun={...f.run,id:'retained-original-run',name:'Retained original job',status:'running'};
  const retained=()=>f.upgradeRunStatus==='tracking_interrupted'?{...readyRun,status:f.upgradeRunStatus,
   identity:{pid:179,start:'230499',boot:'synthetic-boot'},observed_at:1700000000,
   tracking:{status:'interrupted',lastStatus:'running',sourceRuntimeId:oldRuntime,sourceSchema:1,reason:'unsupported_tracking_contract'}}:readyRun;
  const recordIpc=async(method,data)=>{
   if(window.__nativeUpgradeFixture)await window.__nativeUpgradeFixture.invoke(method,data);
   f.upgradeIpc.push({method,data});
  };
  function requireTarget(method,data){
   const managed=method.startsWith('compute.managed.');
   const id=managed?'A':f.upgradeTarget;
   const target={connectionId:'connection-'+id,profileId:f.profileFor(id).id,profileVersion:1,
    ...managed?{expectedRuntimeId:f.remoteRuntime,bundledRuntimeId:bundledRuntime}:{expectedAttemptId:f.upgradeService.attemptId}};
   if(Object.entries(target).some(([key,v])=>data?.[key]!==v))throw Error('Wrong upgrade target');
  }
  async function reviewService(method,data){
   await recordIpc(method,data);requireTarget(method,data);
   if(failReview){failReview=false;throw Error('service_update_inventory_unavailable');}
   const approvalId='review-'+(++f.reviewSequence);
   const summary=risk==='ready'?{level:'ready',totalCount:5,unfinishedCount:0,lossCount:0}:
    risk==='warning'?{level:'warning',totalCount:5,unfinishedCount:3,lossCount:0,tasksTruncated:true,tasks:[{id:'job-visible',name:'Visible running task'}]}:
    {level:'danger',totalCount:5,unfinishedCount:0,lossCount:risk==='all'?5:1,tasks:[{id:'lost-legacy-job',name:'Legacy task visible',trackingLost:true}]};
   f.approval={...summary,approvalId};
   if(holdReview){holdReview=false;await new Promise(resolve=>f.releaseReview=resolve);}
   return {...summary,approvalId};
  }
  async function permitUpdate(method,data){
   await recordIpc(method,data);requireTarget(method,data);
   if(f.approval?.approvalId!==data.approvalId||f.upgradeDispatches)throw Error('Missing approval or duplicate update');
   if(changeReview){changeReview=false;risk='partial';f.approval=null;return false;}
   if(f.approval.level==='danger')f.upgradeRunStatus='tracking_interrupted';
   f.upgradeDispatches++;f.approval=null;return true;
  }
  if(hostedHistory){f.upgradeTarget='B';f.upgradeService=f.serviceFor('B');}
  window.studio.invoke=async(method,data)=>{
   if(['compute.managed.reviewServiceUpdate','compute.sshService.reviewUpdate'].includes(method))return reviewService(method,data);
   if(hostedHistory){
    const requireOrigin=()=>{if(Object.entries(originalRef).some(([k,v])=>data?.[k]!==v))throw Error('Wrong source for hosted service');};
    if(method==='compute.managed.snapshot'||method==='compute.managed.refresh')return {resources:[hosted],conversations:[],sources:[]};
    if(method==='compute.managed.runRecords'){
     requireOrigin();return {generation:f.upgradeFinishes?'updated':'original',serviceVersion:f.upgradeFinishes?'current':'different',sourceId:'a'.repeat(64),
      local:[retained()],cluster:[]};
    }
    if(method==='compute.managed.readRun'){
     requireOrigin();
     if(data.operation==='log')return data.offset?{text:'',offset:data.offset}:{text:'Retained original log',offset:21};
     return retained();
    }
    if(method==='compute.sshConnection.list')return {connections:['B','A'].map(f.connectionFor)};
    if(method==='sharedTerminal.list')return {sessions:['B','A'].map(f.shellFor)};
    if(method==='sharedTerminal.read')return {...f.shellFor(data.sessionId==='shell-A'?'A':'B'),output:'',cursor:0,dropped:false};
    if(method==='compute.managed.serviceStatus'){requireOrigin();return {...f.serviceFor('A'),revision:f.remoteRuntime===oldRuntime?1+f.upgradeFinishes:41,
     runtimeComparison:{status:f.upgradeFinishes?'current':'different',remoteRuntimeId:f.upgradeFinishes?bundledRuntime:f.remoteRuntime,bundledRuntimeId:bundledRuntime,
      release:{order:f.upgradeFinishes?'same':'bundled_newer',remoteVersion:f.remoteRuntime===oldRuntime?'0.12.0':'0.12.1',bundledVersion:'0.13.0'}}};}
    if(method==='compute.managed.updateService'){
     if(!await permitUpdate(method,data))throw Error('service_update_review_changed');
     f.upgradeCalls.push({method,data});f.upgradeFinishes++;f.events.forEach(fn=>fn({method:'studio/managedActivity'}));return hosted;}
   }
   if(method==='conversation.list')return [f.upgradeChat];if(method==='conversation.select'||method==='conversation.remember')return f.upgradeChat;
   if(method==='worker.restore')return {...f.upgradeStatus(),conversationId:f.upgradeChat.id};if(method==='worker.status')return f.upgradeStatus();
   if(method==='compute.profiles.list')return {profiles:[f.profileFor(f.upgradeTarget)],defaults:{distribution:'Ubuntu',root:'~/fixture',port:8767,ssh_client:'/usr/bin/ssh'}};if(method==='compute.profiles.read')return f.profileFor(f.upgradeTarget);
   if(method==='compute.sshConnection.list')return {connections:[f.connectionFor(f.upgradeTarget)]};if(method==='compute.sshConnection.state')return f.connectionFor(f.upgradeTarget);
   if(method==='compute.resource.status')return f.upgradeResource();if(method==='compute.resource.activate'){await recordIpc(method,data);f.upgradeCalls.push({method,data});return f.upgradeResource();}
   if(method==='compute.sshService.registration')return {status:'configured',profileId:data.profileId,profileVersion:data.profileVersion,registration:{checkedAt:1}};
   if(method==='compute.sshService.status')return f.upgradeService;
   if(method==='compute.sshService.connect'){
    if(data.mode!=='update')throw Error('Unexpected update mode');
    if(!await permitUpdate(method,data))return {...f.upgradeService,error:{code:'service_update_review_changed'}};
    f.upgradeCalls.push({method,data});
    f.upgradeService={...f.upgradeService,status:'connecting',workflowReady:false,phase:'transferring_worker',progress:{kind:'transfer',completedBytes:25,totalBytes:100},revision:2};f.events.forEach(fn=>fn({method:'studio/sshServiceChanged',params:f.upgradeService}));
    return new Promise(resolve=>f.finishUpgrade=()=>{f.upgradeVersion='current';f.upgradeFinishes++;f.upgradeService={...f.serviceFor(f.upgradeTarget),status:'connected',workflowReady:true,attemptId:'updated-'+f.upgradeTarget,revision:3};f.events.forEach(fn=>fn({method:'studio/workerConnected',params:{sourceKind:'ssh'}}));f.events.forEach(fn=>fn({method:'studio/sshServiceChanged',params:f.upgradeService}));resolve(f.upgradeService);});
   }
   if(method==='sharedTerminal.list')return {sessions:[f.shellFor(f.upgradeTarget)]};if(method==='sharedTerminal.read')return {...f.shellFor(f.upgradeTarget),output:'',cursor:0};if(method==='sharedTerminal.resize')return {accepted:true};
   if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:f.upgradeChat.threadId,turns:[{items:[{id:'preserved-upgrade-message',type:'agentMessage',text:'Existing service history remains'}]}]}};
   return original(method,data);
  };return window.renderTest('App');
 },{identity,unconfirmed,hostedHistory,risk,holdReview,changeReview,failReview});
 await page.getByText('Existing service history remains',{exact:true}).waitFor();await page.locator('.composer textarea').fill('Keep these unsent upgrade instructions');
}
const updates=page=>page.evaluate(()=>window.__test.upgradeCalls.filter(call=>call.method==='compute.sshService.connect'));
const noUnrelatedWrites=async page=>assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>['worker.connect','compute.sshConnection.open','compute.profiles.save','sharedTerminal.owner','sharedTerminal.close','compute.sshConnection.close','compute.sshService.disconnect','compute.managed.configureService','task.execute'].includes(call.method)||call.method==='worker.request'&&/\/(submit|cancel|prepare)$/.test(call.data?.target||'')).length),0);

async function openUpgradeEntry(page,managed){
 if(managed){
  await page.locator('nav [data-testid="navigate-runs"]:visible').click();
  const jobs=page.getByTestId('jobs-page');
  await jobs.getByRole('combobox').filter({has:page.locator('option[value="connection-A"]')}).selectOption('connection-A');
  await jobs.getByText('Retained original job',{exact:true}).waitFor();
 }else {
  await page.getByTestId('unified-compute-entry').click();
  await page.getByTestId('compute-profile-service').click();
  await page.getByTestId('ssh-service-settings').waitFor();
 }
 if(managed)await page.getByTestId('worker-service-upgrade').click();
 const button=page.getByTestId(managed?'ssh-managed-service-update':'ssh-service-update');
 await button.waitFor();
 return button;
}

async function upgradeEvidence(page,context,out,name,expectedMethods,dispatches){
 const receipt=await page.evaluate(()=>({rendererRequests:window.__test.upgradeIpc,serviceSwitches:window.__test.upgradeDispatches}));
 assert.deepEqual(receipt.rendererRequests.map(value=>value.method),expectedMethods);
 assert.equal(receipt.serviceSwitches,dispatches);
 if(context.application&&process.env.STUDIO_FRONTEND_NATIVE_UPGRADE_IPC==='1'){
  receipt.mainRequests=await context.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].upgradeIpcRequests);
  assert.deepEqual(receipt.mainRequests,receipt.rendererRequests);
 }
 for(const row of receipt.rendererRequests)assert.equal(row.data.connectionId,'connection-A');
 await noUnrelatedWrites(page);
 await writeFile(path.join(out,name+'.json'),JSON.stringify(receipt,null,2)+'\n');
 return receipt;
}

async function finishUpgrade(page,managed){
 if(!managed){
  await page.waitForFunction(()=>typeof window.__test.finishUpgrade==='function');
  await page.evaluate(()=>window.__test.finishUpgrade());
 }
 await page.waitForFunction(()=>window.__test.upgradeFinishes===1);
}

async function verifyRisk(page,risk){
 const review=page.getByTestId('service-update-review');
 const notice=review.getByTestId('service-update-risk');
 const expected={warning:['warning','3 项任务未完成，升级可能导致任务追踪失效','Visible running task'],
  partial:['error','此次升级会导致 1 项任务追踪失效','Legacy task visible'],
  all:['error','此次升级会导致所有任务追踪失效','Legacy task visible']}[risk];
 await notice.getByText(expected[1],{exact:true}).waitFor();
 assert.equal(await notice.getAttribute('data-severity'),expected[0]);
 assert.match(await notice.locator('li').innerText(),new RegExp(expected[2]));
 assert.equal(await notice.locator('li').count(),1,'Only the authorized fixture task is shown');
 assert.equal(await notice.getByText('这里仅列出部分可查看任务，警示数量按全部任务统计。',{exact:true}).count(),risk==='warning'?1:0);
 if(risk==='partial')await notice.getByText('追踪将失效',{exact:true}).waitFor();
 return review;
}

async function upgradeRiskCases({check,out}){
 for(const [route,managed] of [['hosted',true],['independent',false]]){
  const reviewMethod=managed?'compute.managed.reviewServiceUpdate':'compute.sshService.reviewUpdate';
  const updateMethod=managed?'compute.managed.updateService':'compute.sshService.connect';
  const prefix=managed?[]:['compute.resource.activate'];
  for(const risk of ['ready','warning','partial','all']){
   const name=`worker-upgrade-confirmation-${route}-${risk}`;
   await check(name,async(page,context)=>{
    await mountUpgradeApp(page,{hostedHistory:managed,risk});
    const button=await openUpgradeEntry(page,managed);
    assert.equal(await page.evaluate(()=>window.__test.upgradeIpc.length),0,'Opening maintenance is read only');
    await button.dblclick();
    if(risk!=='ready'){
     const dialog=await verifyRisk(page,risk);
     assert.equal(await page.evaluate(()=>window.__test.upgradeDispatches),0);
     await page.screenshot({path:path.join(out,name+'-warning.png')});
     await dialog.getByRole('button',{name:'取消',exact:true}).click();
     await dialog.waitFor({state:'hidden'});
     await upgradeEvidence(page,context,out,name+'-cancelled',[...prefix,reviewMethod],0);
     await button.dblclick();
     await verifyRisk(page,risk);
     await page.getByTestId('service-update-force').click();
    }
    await finishUpgrade(page,managed);
    assert.equal(await page.getByTestId('service-update-review').count(),0);
    const receipt=await upgradeEvidence(page,context,out,name,[...risk==='ready'?[]:[...prefix,reviewMethod],...prefix,reviewMethod,updateMethod],1);
    assert.equal(receipt.rendererRequests.at(-1).data.approvalId,risk==='ready'?'review-1':'review-2');
    if(managed&&risk!=='ready'){
     const jobs=page.getByTestId('jobs-page');
     if(!await jobs.isVisible())await page.locator('nav [data-testid="navigate-runs"]:visible').click();
     await jobs.getByRole('button',{name:/同步记录/}).click();
     const row=jobs.getByRole('button',{name:/Retained original job/});
     await row.getByText(risk==='warning'?'运行中':'追踪已中断',{exact:true}).waitFor();
     if(risk!=='warning'){
      await jobs.getByRole('combobox',{name:'任务状态筛选'}).selectOption('tracking_interrupted');
      await row.click();
      const notice=page.getByTestId('run-tracking-interrupted');
      await notice.getByText('retained-original-run',{exact:true}).waitFor();
      await notice.getByText('PID 179',{exact:true}).waitFor();
      await notice.getByText('230499',{exact:true}).waitFor();
      await notice.getByText('synthetic-boot',{exact:true}).waitFor();
      assert.match(await notice.innerText(),/最后记录状态.*运行中/s);
      await page.getByText('Retained original log',{exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'续算',exact:true}).isDisabled(),true);
      assert.equal(await page.getByRole('button',{name:'提交计算',exact:true}).count(),0);
     }
    }
    await page.screenshot({path:path.join(out,name+'-result.png')});
   });
  }
  for(const event of ['inventory-failure','new-tasks','late-review']){
   const name=`worker-upgrade-confirmation-${route}-${event}`;
   await check(name,async(page,context)=>{
    await mountUpgradeApp(page,{hostedHistory:managed,risk:'warning',holdReview:event==='late-review',changeReview:event==='new-tasks',failReview:event==='inventory-failure'});
    const button=await openUpgradeEntry(page,managed);
    await button.click();
    if(event==='inventory-failure'){
     const issue=page.getByTestId('service-update-review-failed');
     await issue.getByText(/未能核对托管任务。原服务继续托管。/).waitFor();
     await page.screenshot({path:path.join(out,name+'.png')});
     assert.equal(await button.innerText(),'重新核对托管任务');
     await upgradeEvidence(page,context,out,name,[...prefix,reviewMethod],0);
     await button.click();
     const dialog=await verifyRisk(page,'warning');
     await dialog.getByRole('button',{name:'取消',exact:true}).click();
     await upgradeEvidence(page,context,out,name+'-rechecked',[...prefix,reviewMethod,...prefix,reviewMethod],0);
    }else if(event==='new-tasks'){
     await verifyRisk(page,'warning');
     await page.getByTestId('service-update-force').click();
     await verifyRisk(page,'partial');
     assert.equal(await page.evaluate(()=>window.__test.upgradeDispatches),0);
     await page.screenshot({path:path.join(out,name+'-reconfirmed.png')});
     await page.getByTestId('service-update-force').click();
     await finishUpgrade(page,managed);
     const receipt=await upgradeEvidence(page,context,out,name,[...prefix,reviewMethod,updateMethod,reviewMethod,updateMethod],1);
     assert.deepEqual(receipt.rendererRequests.filter(row=>row.method===updateMethod).map(row=>row.data.approvalId),['review-1','review-2']);
    }else {
     await page.waitForFunction(()=>typeof window.__test.releaseReview==='function');
     await page.evaluate(()=>window.__test.changeService());
     if(managed)await page.getByTestId('ssh-service-version-difference').getByText('0.12.1',{exact:true}).waitFor();
     else await page.getByTestId('ssh-service-settings').getByText('作业服务：已连接 · 服务未交给 Agent',{exact:true}).waitFor();
     await page.evaluate(()=>window.__test.releaseReview());
     await page.waitForFunction(managed=>!document.querySelector('[data-testid='+ (managed?'ssh-managed-service-update':'ssh-service-update')+']')?.disabled,managed);
     assert.equal(await page.getByTestId('service-update-review').count(),0);
     await upgradeEvidence(page,context,out,name,[...prefix,reviewMethod],0);
     await page.screenshot({path:path.join(out,name+'.png')});
    }
   });
  }
 }
}

async function desktopCompatibilityCase({check,out}){
 await check('worker-upgrade-confirmation-desktop-compatibility-before-install',async page=>{
  const note='集群离线时按版本判断：若原服务版本低于 0.3.2，连接后先更新该作业服务。';
  await page.evaluate(async compatibility=>{
   const f=window.__test,original=window.studio.invoke;
   const state={currentVersion:'0.3.1',version:'0.3.2',workerCompatibility:compatibility};
   f.desktopUpdateCalls=[];f.desktopUpdateState={...state,phase:'available',sequence:1};
   f.publishUpdatePhase=phase=>{f.desktopUpdateState={...state,phase,sequence:f.desktopUpdateState.sequence+1};
    f.events.forEach(fn=>fn({method:'studio/update',params:f.desktopUpdateState}));return f.desktopUpdateState;};
   window.studio.invoke=async(method,data)=>{
    if(method==='worker.restore'||method==='worker.status')return {...data,status:'disconnected',checkedAt:1};
    if(method==='updates.status')return f.desktopUpdateState;
    if(method==='updates.run'){
     f.desktopUpdateCalls.push(f.desktopUpdateState.phase);
     return f.publishUpdatePhase(f.desktopUpdateState.phase==='available'?'downloading':'preparing');
    }
    return original(method,data);
   };
   await window.renderTest('App');
  },note);
  const trigger=page.locator('.update-trigger:visible'),modal=page.getByRole('dialog',{name:'软件更新',exact:true});
  const warning=modal.getByTestId('update-worker-compatibility');
  const actions=()=>page.evaluate(()=>window.__test.desktopUpdateCalls);
  await trigger.and(page.getByRole('button',{name:'更新',exact:true})).click();
  await warning.getByText(note,{exact:true}).waitFor();
  assert.deepEqual(await actions(),[]);
  await page.screenshot({path:path.join(out,'desktop-update-worker-compatibility-available.png')});
  await modal.getByRole('button',{name:'下载并重启安装',exact:true}).click();
  await modal.getByText('正在下载更新…',{exact:true}).waitFor();
  await warning.getByText(note,{exact:true}).waitFor();
  assert.deepEqual(await actions(),['available']);
  await page.screenshot({path:path.join(out,'desktop-update-worker-compatibility-downloading.png')});
  await page.evaluate(()=>window.__test.publishUpdatePhase('ready'));
  await modal.getByRole('button',{name:'重启更新',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await modal.waitFor({state:'hidden'});
  await trigger.click();
  await warning.getByText(note,{exact:true}).waitFor();
  assert.deepEqual(await actions(),['available']);
  await page.screenshot({path:path.join(out,'desktop-update-worker-compatibility-ready.png')});
  await modal.getByRole('button',{name:'重启更新',exact:true}).click();
  await modal.getByText('正在准备重启…',{exact:true}).waitFor();
  assert.deepEqual(await actions(),['available','ready']);
  await writeFile(path.join(out,'desktop-update-worker-compatibility.json'),JSON.stringify({phasesConfirmed:await actions()},null,2)+'\n');
 });
}

async function interruptedRecordsCases({check,out}){
 await check('worker-upgrade-confirmation-evidence-cluster-run',async page=>{
  await page.evaluate(async()=>{
   const f=window.__test,run={...f.run,id:'retained-cluster-run',name:'Saved cluster run',kind:'cluster-run',
    cluster_id:'fixture',cluster:{scheduler:'slurm'},resources:{cpus:1},job_id:'40901',snapshots:[],
    script:'# saved script',scientific_validation:{status:'not_run'},status:'tracking_interrupted',observed_at:1700000000,
    tracking:{status:'interrupted',lastStatus:'running',sourceRuntimeId:'a'.repeat(20),sourceSchema:1,reason:'unsupported_tracking_contract'}};
   f.responses={'/api/cluster/observation':()=>run,'/api/cluster/log':()=>({text:'Saved cluster log'})};
   return window.renderTest('ClusterRunPage',{id:run.id,onAgent(){throw Error('No live control expected');},onError(error){throw error;}});
  });
  const receipt=page.getByTestId('run-tracking-interrupted');
  await receipt.getByText('40901',{exact:true}).waitFor();
  assert.match(await receipt.innerText(),/最后记录状态.*运行中/s);
  assert.equal(await page.getByRole('button',{name:'取消已核实作业',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'审阅完成，提交到集群',exact:true}).count(),0);
  assert.equal(await page.getByTestId('collect-cluster-results').isDisabled(),true);
  await page.getByRole('button',{name:'读取原作业与日志',exact:true}).click();
  await page.getByText('Saved cluster log',{exact:true}).waitFor();
  const calls=await page.evaluate(()=>window.__test.calls.filter(row=>row.data?.target?.startsWith('/api/cluster/')).map(row=>row.data.target));
  assert.deepEqual(calls,['/api/cluster/observation','/api/cluster/observation','/api/cluster/log']);
  await writeFile(path.join(out,'interrupted-cluster-run.json'),JSON.stringify(calls,null,2)+'\n');
  await page.screenshot({path:path.join(out,'interrupted-cluster-run.png')});
 });
 await check('worker-upgrade-confirmation-evidence-managed-schedule',async page=>{
  await page.evaluate(async()=>{
   const {default:ScheduleRecords}=await import('/frontend/features/runs/ManagedScheduleRecords.tsx');
   const f=window.__test,plan={id:'retained-schedule',sourceId:'original-service',kind:'poll',status:'tracking_interrupted',name:'Saved patrol',
    scope:{threadId:'fixture-thread',provider:'codex',projectId:'fixture-project',runId:'retained-cluster-run'},
    tracking:{status:'interrupted',lastStatus:'scheduled',sourceRuntimeId:'a'.repeat(20),sourceSchema:1,reason:'unsupported_tracking_contract'},
    count:1,maxRuns:4,expiresAt:1800000000,nextAt:1700000100,stopNeedsConfirmation:true};
   f.scheduleRequests=[];
   window.studio.invoke=async(method,data)=>{
    f.scheduleRequests.push({method,data});
    if(method!=='compute.managed.scheduleDetails'||data.scheduleId!==plan.id)throw Error('Unexpected schedule operation');
    return {...plan,history:[{kind:'observation',detail:'Saved original observation'}]};
   };
   window.renderWithProviders(window.React.createElement(ScheduleRecords,{sources:[{id:plan.sourceId,profileId:'fixture-profile',name:'Old service',connected:true,runs:[],schedules:[plan]}],resources:[],notices:[]}));
  });
  const plan=page.getByTestId('managed-schedule-record');
  await plan.getByTestId('schedule-tracking-interrupted').getByText('retained-schedule',{exact:true}).waitFor();
  assert.equal(await plan.getByRole('button',{name:'终止计划',exact:true}).count(),0);
  assert.equal(await plan.getByRole('button',{name:'手动核对一次',exact:true}).count(),0);
  assert.equal(await plan.getByText(/下次执行/).count(),0);
  await plan.getByText('执行记录',{exact:true}).click();
  await plan.getByText(/Saved original observation/).waitFor();
  const calls=await page.evaluate(()=>window.__test.scheduleRequests);
  assert.deepEqual(calls,[{method:'compute.managed.scheduleDetails',data:{sourceId:'original-service',scheduleId:'retained-schedule'}}]);
  await writeFile(path.join(out,'interrupted-managed-schedule.json'),JSON.stringify(calls,null,2)+'\n');
  await page.screenshot({path:path.join(out,'interrupted-managed-schedule.png')});
 });
 await check('worker-upgrade-confirmation-evidence-legacy-workspace-conflict',async page=>{
  await page.evaluate(async()=>{
   const {default:Recovery}=await import('/frontend/features/compute/SshServiceWorkspaceRecovery.tsx');
   const f=window.__test,root='/fixture/data',target={connectionId:'legacy-connection',profileId:'legacy-ssh',profileVersion:1};
   const sources=[{hostname:'node-a',root:'/fixture/old-a'},{hostname:'node-b',root:'/fixture/old-b'}];
   f.legacyRequests=[];window.studio.invoke=async(method,data)=>{
    f.legacyRequests.push({method,data});
    if(method==='compute.resourceWorkspace.reviewMigration')return {root,sources,level:'blocked',targetRoot:'',totalCount:0,unfinishedCount:0,lossCount:0};
    if(method!=='compute.resourceWorkspace.preview')throw Error('An unresolved workspace remains read only');
    return {...target,root,account:'fixture',hostname:'node-a',resourceName:'Legacy service fixture',source:'confirmed',
     directories:[root+'/workfile',root+'/software'],checkedAt:1700000000,status:'confirmation_required',
     serviceDiscovery:'ambiguous',serviceDiscoveryReason:'competing_service_bindings',
     serviceMigration:{sourceCount:2,sources}};
   };
   window.renderWithProviders(window.React.createElement(Recovery,{target,resourceName:'Legacy service fixture',entry:'settings'}));
  });
  await page.getByTestId('ssh-service-review-workspace').click();
  const dialog=page.getByRole('dialog',{name:'核对原工作区与作业服务',exact:true});
  const discovery=dialog.getByTestId('ssh-service-workspace-discovery');
  await discovery.getByText('有 2 个旧作业服务登记在此工作区。本桌面已暂停派发，旧服务写入权限待核对。',{exact:true}).waitFor();
  await discovery.getByText('node-a · /fixture/old-a',{exact:true}).waitFor();
  await discovery.getByText('node-b · /fixture/old-b',{exact:true}).waitFor();
  assert.equal(await dialog.getByTestId('resource-workspace-confirm').count(),0);
  await dialog.getByRole('button',{name:'重新核对',exact:true}).click();
  await dialog.getByTestId('workspace-migration-blocked').waitFor();
  await discovery.getByText('node-b · /fixture/old-b',{exact:true}).waitFor();
  await page.screenshot({path:path.join(out,'legacy-workspace-service-conflict.png')});
  await dialog.getByRole('button',{name:'返回作业服务',exact:true}).click();
  const calls=await page.evaluate(()=>window.__test.legacyRequests);
  assert.deepEqual(calls.map(row=>row.method),['compute.resourceWorkspace.preview','compute.resourceWorkspace.reviewMigration','compute.resourceWorkspace.preview','compute.resourceWorkspace.reviewMigration']);
  assert.equal(calls[2].data.directory,'/fixture/data');
  await writeFile(path.join(out,'legacy-workspace-service-conflict.json'),JSON.stringify(calls,null,2)+'\n');
 });
}

async function mountLocalAttempt(page,{preview=false}={}){
 await page.evaluate(async({preview})=>{
  const f=window.__test,original=window.studio.invoke;f.localReady=false;f.localCommits=0;f.localReads=[];localStorage.removeItem('studio.conversation');localStorage.setItem('studio.section','task:run');
  const profile={id:'local-attempt-fixture',version:1,kind:'wsl',name:'Saved local fixture',distribution:f.settings.distribution,root:f.settings.workerRoot,port:f.settings.workerPort};
  const plan=()=>({planId:'local-attempt-plan',status:'review',phase:'review',scope:'global',taskId:null,locked:false,distributions:[profile.distribution],target:{distribution:profile.distribution,root:profile.root,port:profile.port},connection:f.localReady?'connected':'not_run',discovery:'not_run',finished:false,serviceVersion:'current'});
  window.studio.invoke=async(method,data)=>{
   if(method==='worker.restore')return new Promise(resolve=>f.finishOldRestore=()=>{if(preview)f.localReady=true;resolve({status:'connected',scope:'global',checkedAt:1,serviceVersion:'different'});});
   if(method==='worker.status')return {status:f.localReady?'connected':'disconnected',serviceVersion:'current',checkedAt:2};
   if(method==='compute.resource.status')return {schemaVersion:2,selectionId:null,kind:null,status:'none'};
   if(method==='compute.profiles.list')return {profiles:[profile],defaults:{distribution:profile.distribution,root:profile.root,port:profile.port,ssh_client:'/usr/bin/ssh'}};
   if(method==='compute.profiles.read')return profile;
   if(method==='compute.connection.plan'||method==='compute.connection.status')return plan();
   if(method==='compute.connection.cancel')return {...plan(),status:'cancelled',finished:true};
   if(method==='compute.connection.connect'){f.localCommits++;return {...plan(),status:'failed',connection:'unknown',phase:'finished',finished:true,error:{code:'connection_failed',message:'Explicit local attempt failed'}};}
   if(method==='worker.request')f.localReads.push(data.target);
   return original(method,data);
  };return window.renderTest('App');
 },{preview});
 await page.waitForFunction(()=>typeof window.__test.finishOldRestore==='function');await page.getByTestId('unified-compute-entry').click();await page.getByTestId('saved-compute-profile').getByRole('button',{name:'连接',exact:true}).click();await page.getByTestId('compute-connection-guide').waitFor();await page.getByTestId('compute-connection-guide').getByRole('button',{name:'确认并连接',exact:true}).waitFor();
}

export async function frontendWorkerUpgradeCases({check,out}){
 await upgradeRiskCases({check,out});
 await desktopCompatibilityCase({check,out});
 await interruptedRecordsCases({check,out});
 await check('worker-upgrade-experience-original-chat-opens-frozen-graph',async page=>{
  await page.evaluate(async()=>{
   const f=window.__test,invoke=window.studio.invoke,roadmap=(await import('/tests/fixtures/workflow-roadmap.json')).default;
   const workerBinding={kind:'ssh',version:2,profileId:'saved-ssh',profileVersion:1,root:'/fixture/jobs',hostIdentity:{hostname:'fixture',uid:1000,machineId:'fixture-machine'},runtime:'/fixture/jobs/old-worker',runtimeId:'old-worker'};
   const task=f.task={id:'historical-graph',name:'Saved cluster workflow',provider:'codex',threadId:'historical-graph-chat',workflowVersion:2,projectId:'project',parameters:{},parameterRevision:1,steps:[],artifacts:[],roadmap,deployment:{revision:1,workerBinding,config:{target:'cluster',projectId:'project',targetId:'slurm',maxSeconds:60,resources:{}}}};
   const chat={id:'codex:'+task.threadId,name:task.name,provider:task.provider,threadId:task.threadId,projectId:task.projectId,taskId:task.id};
   const state={id:'a'.repeat(64),snapshot_sha256:'b'.repeat(64),task_id:task.id,status:'passed',confirmed_at:1,nodes:{},goals:[]};
   f.graphCalls=[];f.historyOnline=false;
   localStorage.setItem('studio.section','agent-task:'+task.id);localStorage.setItem('studio.conversation',chat.id);
   window.studio.invoke=async(method,data)=>{
    if(method==='task.list')return [task];
    if(['conversation.list','conversation.select','conversation.remember'].includes(method))return method==='conversation.list'?[chat]:chat;
    if(method==='worker.restore')return {...data,status:'disconnected',reason:'ssh_reconnect_required',sourceKind:'ssh',checkedAt:1};
    if(method.startsWith('task.roadmap.')){
     f.graphCalls.push({method,data});
     if(data.taskId!==task.id)throw Error('Wrong graph owner');
     if(method==='task.roadmap.list'){
      if(!f.historyOnline)throw Error('Fixture SSH service is starting');
      return [state];
     }
     if(method==='task.roadmap.snapshot'&&data.executionId===state.id)return {snapshot_sha256:state.snapshot_sha256,snapshot:{task_id:task.id,original_request:'Original frozen calculation request',target:{project_id:'project',cluster_id:'slurm',max_seconds:60},steps:[],initial:{},goals:[]}};
     throw Error('Unexpected execution request');
    }
    return invoke(method,data);
   };
   return window.renderTest('App');
  });
  const panel=page.getByTestId('roadmap-execution');
  await page.getByTestId('workflow-offline').waitFor();await panel.locator(':scope > summary').click();
  const historyError=panel.locator('.aml-error-state');
  await historyError.getByRole('alert').filter({hasText:'暂时无法读取执行回执'}).waitFor();
  await historyError.locator('summary').click();
  await historyError.getByText('Fixture SSH service is starting',{exact:true}).waitFor();
  assert.equal(await panel.getByText('这张流程图暂无执行回执。',{exact:true}).count(),0);
  await page.evaluate(()=>{window.__test.historyOnline=true;});
  await panel.getByRole('button',{name:'重试读取回执',exact:true}).click();
  const receipt=panel.getByRole('region',{name:'执行回执',exact:true});
  await receipt.getByText('通过 · aaaaaaaaaaaa',{exact:true}).waitFor();
  await receipt.getByText('查看已冻结快照',{exact:true}).click();
  await receipt.getByText('Original frozen calculation request',{exact:true}).waitFor();
  assert.equal(await panel.getByTestId('roadmap-preview').isDisabled(),true);
  assert.equal(await panel.getByTestId('roadmap-confirm').count(),0);
  assert.deepEqual(await page.evaluate(()=>window.__test.graphCalls.map(call=>call.method)),['task.roadmap.list','task.roadmap.list','task.roadmap.snapshot']);
 });
 await check('worker-upgrade-experience-healthy-old-warning-explicit-update-progress-result',async page=>{
  await page.setViewportSize({width:1024,height:768});await mountUpgradeApp(page);const notice=page.getByTestId('worker-service-version'),upgrade=page.getByTestId('worker-service-upgrade');await upgrade.waitFor();assert.equal(await notice.getAttribute('open'),null);await page.getByTestId('worker-service-version-summary').focus();await page.keyboard.press('Enter');assert.match(await notice.locator('p').innerText(),/当前服务可继续使用已有工具和提交获准的任务/);await page.screenshot({path:path.join(out,'worker-version-warning-details.png')});await page.keyboard.press('Enter');assert.equal(await notice.getAttribute('open'),null);assert((await notice.boundingBox()).height<90);assert.equal((await updates(page)).length,0);await page.screenshot({path:path.join(out,'worker-version-warning-upgrade-entry.png')});
  await page.locator('nav [data-testid="navigate-runs"]:visible').click();await page.waitForFunction(()=>!document.querySelector('.job-record-open')?.disabled);await page.locator('.job-record-open').first().click();await page.getByTestId('execute-reviewed').waitFor();assert.equal(await page.getByTestId('execute-reviewed').isEnabled(),true,'version warning must not disable an authorized task');await page.screenshot({path:path.join(out,'worker-old-version-authorized-task.png')});
  await page.getByTestId('worker-service-version-summary').focus();await page.keyboard.press('Tab');assert.equal(await upgrade.evaluate(node=>document.activeElement===node),true,'upgrade button participates in keyboard focus');await exerciseFault(page,'c-7244acf96385a2765a',async()=>{await page.keyboard.press('Enter');await page.getByTestId('ssh-service-settings').waitFor();});assert.equal(await notice.getAttribute('open'),null,'upgrade Enter must not toggle the summary');assert.equal((await updates(page)).length,0);await page.waitForFunction(()=>!document.querySelector('[data-testid="ssh-service-update"]')?.disabled);await page.getByTestId('ssh-service-update').click();await page.getByText('正在申请更新作业服务…',{exact:true}).waitFor();await page.getByTestId('ssh-service-observation').getByText('传输作业服务文件',{exact:true}).waitFor();assert.equal((await updates(page)).length,1);assert.equal((await updates(page))[0].data.expectedAttemptId,'attempt-A');await page.getByTestId('ssh-service-settings').getByText('作业服务：连接中',{exact:true}).waitFor();assert.doesNotMatch(await page.getByTestId('ssh-service-settings').innerText(),/Agent 使用服务/);await page.screenshot({path:path.join(out,'worker-explicit-upgrade-progress.png')});
  await page.evaluate(()=>window.__test.finishUpgrade());await page.getByText('作业服务已连接，终端仍可使用。',{exact:true}).waitFor();await page.waitForFunction(()=>window.__test.upgradeFinishes===1);assert.equal((await updates(page)).length,1);assert.equal(await page.locator('.composer textarea').inputValue(),'Keep these unsent upgrade instructions');await noUnrelatedWrites(page);await page.screenshot({path:path.join(out,'worker-explicit-upgrade-result.png')});
 });
 await check('worker-upgrade-experience-managed-records-original-connection-among-two-logins',async page=>{
  await mountUpgradeApp(page,{hostedHistory:true});
  await page.locator('nav [data-testid="navigate-runs"]:visible').click();
  const jobs=page.getByTestId('jobs-page'),source=jobs.getByRole('combobox').filter({has:page.locator('option[value="connection-A"]')});
  await source.selectOption('connection-A');await jobs.getByText('Retained original job',{exact:true}).waitFor();
  const action=page.getByTestId('ssh-managed-service-update');
  await exerciseFault(page,'c-16920de61265eeaba9',async()=>{await page.getByTestId('worker-service-upgrade').click();await action.waitFor();});
  assert.equal(await page.getByTestId('ssh-service-version-difference').getAttribute('open'),'');
  assert.equal(await page.evaluate(()=>window.__test.upgradeCalls.length),0);
  await action.click();await page.waitForFunction(()=>window.__test.upgradeFinishes===1);
  await jobs.getByRole('button',{name:/同步记录/}).click();await jobs.getByText('Retained original job',{exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('[data-testid="worker-service-upgrade"]'));
  assert.deepEqual(await page.evaluate(()=>window.__test.upgradeCalls),[{method:'compute.managed.updateService',data:{connectionId:'connection-A',profileId:'upgrade-profile-shared',profileVersion:1,expectedRuntimeId:'a'.repeat(20),bundledRuntimeId:'c'.repeat(20),approvalId:'review-1'}}]);
  await noUnrelatedWrites(page);
 });
 await check('worker-upgrade-experience-current-target-switch-and-normal-service-entry',async page=>{
  await mountUpgradeApp(page);await page.getByTestId('worker-service-upgrade').waitFor();await page.evaluate(()=>{const f=window.__test;f.upgradeTarget='B';f.upgradeService=f.serviceFor('B');f.events.forEach(fn=>fn({method:'studio/computeResourceChanged'}));});await page.waitForFunction(()=>document.querySelector('[data-testid="active-ssh-resource"]')?.textContent.includes('SSH'));await page.getByTestId('worker-service-upgrade').waitFor();await page.getByTestId('unified-compute-entry').click();await page.getByTestId('compute-profile-service').click();await page.getByTestId('ssh-service-settings').waitFor();assert.equal(await page.getByTestId('ssh-service-connection').inputValue(),'connection-B');assert.equal((await updates(page)).length,0);await page.waitForFunction(()=>!document.querySelector('[data-testid="ssh-service-update"]')?.disabled);await page.getByTestId('ssh-service-update').click();await page.waitForFunction(()=>window.__test.upgradeCalls.some(call=>call.method==='compute.sshService.connect'));assert.equal((await updates(page))[0].data.connectionId,'connection-B');await page.evaluate(()=>window.__test.finishUpgrade());await page.getByText('作业服务已连接，终端仍可使用。',{exact:true}).waitFor();await noUnrelatedWrites(page);
 });
 await check('worker-upgrade-experience-identity-unknown-preserves-ssh-and-review-is-readonly',async page=>{
  await mountUpgradeApp(page,{identity:true});assert.equal(await page.getByTestId('worker-service-upgrade').count(),0);await page.getByTestId('unified-compute-entry').click();await page.getByTestId('saved-compute-profile').getByRole('button',{name:'继续原连接',exact:true}).click();
  await page.getByRole('region',{name:'SSH 终端',exact:true}).locator('.xterm').waitFor();
  await page.getByTestId('ssh-diagnostic-toggle').click();
  assert.match(await page.getByTestId('ssh-service-identity-notice').innerText(),/SSH 认证有效/);
  assert.equal(await page.getByTestId('ssh-connection-status').innerText(),'已连接');
  assert.equal(await page.getByTestId('ssh-worker-preparing').locator('progress').count(),0);await page.getByTestId('ssh-service-review').click();await page.getByTestId('ssh-service-settings').waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid="ssh-service-update"]')?.disabled===true);await page.getByRole('button',{name:'刷新作业服务设置',exact:true}).click();await page.getByTestId('ssh-service-observation').getByText('远端健康检查与预期服务不一致，已停止接入。',{exact:true}).waitFor();assert.equal((await updates(page)).length,0);assert.doesNotMatch(await page.getByTestId('ssh-service-settings').innerText(),/PRIVATE_FIXTURE_IDENTITY/);await noUnrelatedWrites(page);await page.screenshot({path:path.join(out,'worker-identity-unconfirmed-review.png')});
 });
 await check('worker-upgrade-experience-unconfirmed-version-is-not-an-identity-failure',async page=>{
  await mountUpgradeApp(page,{unconfirmed:true});const notice=page.getByTestId('worker-service-version');await notice.waitFor();assert.equal(await page.getByTestId('worker-service-upgrade').count(),0);await page.getByTestId('worker-service-version-summary').click();assert.match(await notice.locator('p').innerText(),/当前服务已响应，实现版本尚未核对/);assert.doesNotMatch(await notice.locator('p').innerText(),/身份不一致|停止接入/);assert.equal((await updates(page)).length,0);await noUnrelatedWrites(page);
 });
 await check('worker-upgrade-experience-local-explicit-failure-fences-late-global-success',async page=>{
  await mountLocalAttempt(page);await page.getByTestId('compute-connection-guide').getByRole('button',{name:'确认并连接',exact:true}).click();await page.getByText(/^Explicit local attempt failed\s*\[[^\]\s]+@compute\.connect-wsl\]$/).waitFor();await page.evaluate(()=>window.__test.finishOldRestore());await page.waitForTimeout(120);assert.match(await page.locator('.statusbar').innerText(),/WSL 未连接/);assert.equal(await page.evaluate(()=>window.__test.localReads.length),0);await page.getByTestId('compute-connection-guide').getByRole('button',{name:'取消',exact:true}).click();await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.__test.localCommits),1);assert.equal(await page.evaluate(()=>window.__test.localReads.length),0);await noUnrelatedWrites(page);await page.screenshot({path:path.join(out,'local-attempt-failure-retains-unknown.png')});
 });
 await check('worker-upgrade-experience-local-plan-preview-keeps-original-recovery',async page=>{
  await mountLocalAttempt(page,{preview:true});await page.evaluate(()=>window.__test.finishOldRestore());await page.waitForFunction(()=>window.__test.localReads.includes('/api/runs'));assert.match(await page.locator('.statusbar').innerText(),/WSL 已连接/);assert.equal(await page.evaluate(()=>window.__test.localCommits),0);await page.getByTestId('compute-connection-guide').getByRole('button',{name:'取消',exact:true}).click();await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.__test.localCommits),0);await noUnrelatedWrites(page);
 });
}
