import assert from 'node:assert/strict';
import path from 'node:path';
import {exerciseFault} from './fsm/fault-condition.mjs';

async function mountUpgradeApp(page,{identity=false,unconfirmed=false,hostedHistory=false}={}){
 await page.evaluate(async({identity,unconfirmed,hostedHistory})=>{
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
  if(hostedHistory){f.upgradeTarget='B';f.upgradeService=f.serviceFor('B');}
  window.studio.invoke=async(method,data)=>{
   if(hostedHistory){
    const requireOrigin=()=>{if(Object.entries(originalRef).some(([k,v])=>data?.[k]!==v))throw Error('Wrong source for hosted service');};
    if(method==='compute.managed.snapshot'||method==='compute.managed.refresh')return {resources:[hosted],conversations:[],sources:[]};
    if(method==='compute.managed.runRecords'){
     requireOrigin();return {generation:f.upgradeFinishes?'updated':'original',serviceVersion:f.upgradeFinishes?'current':'different',sourceId:'a'.repeat(64),
      local:[{...f.run,id:'retained-original-run',name:'Retained original job'}],cluster:[]};
    }
    if(method==='compute.sshConnection.list')return {connections:['B','A'].map(f.connectionFor)};
    if(method==='sharedTerminal.list')return {sessions:['B','A'].map(f.shellFor)};
    if(method==='sharedTerminal.read')return {...f.shellFor(data.sessionId==='shell-A'?'A':'B'),output:'',cursor:0,dropped:false};
    if(method==='compute.managed.serviceStatus'){requireOrigin();return {...f.serviceFor('A'),revision:1+f.upgradeFinishes,
     runtimeComparison:{status:f.upgradeFinishes?'current':'different',remoteRuntimeId:f.upgradeFinishes?bundledRuntime:oldRuntime,bundledRuntimeId:bundledRuntime,release:{order:f.upgradeFinishes?'same':'bundled_newer',remoteVersion:'0.12.0',bundledVersion:'0.13.0'}}};}
    if(method==='compute.managed.updateService'){requireOrigin();if(data.expectedRuntimeId!==oldRuntime||data.bundledRuntimeId!==bundledRuntime||f.upgradeFinishes)throw Error('Unexpected runtime or duplicate update');
     f.upgradeCalls.push({method,data});f.upgradeFinishes++;f.events.forEach(fn=>fn({method:'studio/managedActivity'}));return hosted;}
   }
   if(method==='conversation.list')return [f.upgradeChat];if(method==='conversation.select'||method==='conversation.remember')return f.upgradeChat;
   if(method==='worker.restore')return {...f.upgradeStatus(),conversationId:f.upgradeChat.id};if(method==='worker.status')return f.upgradeStatus();
   if(method==='compute.profiles.list')return {profiles:[f.profileFor(f.upgradeTarget)],defaults:{distribution:'Ubuntu',root:'~/fixture',port:8767,ssh_client:'/usr/bin/ssh'}};if(method==='compute.profiles.read')return f.profileFor(f.upgradeTarget);
   if(method==='compute.sshConnection.list')return {connections:[f.connectionFor(f.upgradeTarget)]};if(method==='compute.sshConnection.state')return f.connectionFor(f.upgradeTarget);
   if(method==='compute.resource.status')return f.upgradeResource();if(method==='compute.resource.activate'){f.upgradeCalls.push({method,data});return f.upgradeResource();}
   if(method==='compute.sshService.registration')return {status:'configured',profileId:data.profileId,profileVersion:data.profileVersion,registration:{checkedAt:1}};
   if(method==='compute.sshService.status')return f.upgradeService;
   if(method==='compute.sshService.connect'){
    f.upgradeCalls.push({method,data});if(data.mode!=='update'||data.connectionId!=='connection-'+f.upgradeTarget||data.expectedAttemptId!=='attempt-'+f.upgradeTarget)throw Error('Unexpected update identity');
    f.upgradeService={...f.upgradeService,status:'connecting',workflowReady:false,phase:'transferring_worker',progress:{kind:'transfer',completedBytes:25,totalBytes:100},revision:2};f.events.forEach(fn=>fn({method:'studio/sshServiceChanged',params:f.upgradeService}));
    return new Promise(resolve=>f.finishUpgrade=()=>{f.upgradeVersion='current';f.upgradeFinishes++;f.upgradeService={...f.serviceFor(f.upgradeTarget),status:'connected',workflowReady:true,attemptId:'updated-'+f.upgradeTarget,revision:3};f.events.forEach(fn=>fn({method:'studio/workerConnected',params:{sourceKind:'ssh'}}));f.events.forEach(fn=>fn({method:'studio/sshServiceChanged',params:f.upgradeService}));resolve(f.upgradeService);});
   }
   if(method==='sharedTerminal.list')return {sessions:[f.shellFor(f.upgradeTarget)]};if(method==='sharedTerminal.read')return {...f.shellFor(f.upgradeTarget),output:'',cursor:0};if(method==='sharedTerminal.resize')return {accepted:true};
   if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:f.upgradeChat.threadId,turns:[{items:[{id:'preserved-upgrade-message',type:'agentMessage',text:'Existing service history remains'}]}]}};
   return original(method,data);
  };return window.renderTest('App');
 },{identity,unconfirmed,hostedHistory});
 await page.getByText('Existing service history remains',{exact:true}).waitFor();await page.locator('.composer textarea').fill('Keep these unsent upgrade instructions');
}
const updates=page=>page.evaluate(()=>window.__test.upgradeCalls.filter(call=>call.method==='compute.sshService.connect'));
const noUnrelatedWrites=async page=>assert.equal(await page.evaluate(()=>window.__test.calls.filter(call=>['worker.connect','compute.sshConnection.open','compute.profiles.save','sharedTerminal.owner','sharedTerminal.close','compute.sshConnection.close','task.execute'].includes(call.method)||call.method==='worker.request'&&/\/(submit|cancel|prepare)$/.test(call.data?.target||'')).length),0);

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
  assert.deepEqual(await page.evaluate(()=>window.__test.upgradeCalls),[{method:'compute.managed.updateService',data:{connectionId:'connection-A',profileId:'upgrade-profile-shared',profileVersion:1,expectedRuntimeId:'a'.repeat(20),bundledRuntimeId:'c'.repeat(20)}}]);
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
