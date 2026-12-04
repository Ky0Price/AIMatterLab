import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {button,calls} from './fsm/fault-ops-support.mjs';

async function mount(page,{transport,bound=true,section='home',foreground=false,sourceVerified=false,deployment=false}){
 await page.evaluate(async({transport,bound,section,foreground,sourceVerified,deployment})=>{
  const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
  const f=window.__test;
  const chat={id:'codex:original-update-chat',provider:'codex',threadId:'original-update-chat',name:'Original service conversation',projectId:'project',taskId:bound?'original-update-task':null};
  const target={distribution:'Original Ubuntu',root:'/fixture/original-worker',port:8879};
  const ssh={id:'original-update-ssh',version:2,kind:'ssh',name:'Original SSH service',host:'original.fixture.invalid',username:'fixture',port:22,ssh_client:'/usr/bin/ssh',mode:'interactive'};
  const other={...ssh,id:'unrelated-ssh',version:9,name:'Unrelated foreground service'};
  const binding=transport==='wsl'?{kind:'wsl',...target}:{kind:'ssh',version:2,profileId:ssh.id,profileVersion:ssh.version,hostIdentity:{hostname:'original',uid:1000,machineId:'fixture-machine'},root:target.root,runtime:target.root+'/old-worker',runtimeId:'fixture-old'};
  const run={...f.run,id:'original-update-run',name:'Original update job',kind:'cluster-run',cluster:{scheduler:'slurm'},cluster_id:'original-cluster',status:'running',job_id:'42',resources:{cpus:1},snapshots:[],script:'# sample'};
  const task={id:chat.taskId,name:'Original update workflow',provider:chat.provider,threadId:chat.threadId,projectId:'project',workflowVersion:2,parameterRevision:1,parameters:{engine:'pydyn.md'},steps:[],
   ...(sourceVerified?{workerSourceId:'a'.repeat(64)}:{}),artifacts:[{kind:'cluster-run',id:run.id}],deployment:{workerBinding:binding,
    ...(deployment?{revision:1,prepared:{artifactId:run.id,parameterRevision:1,deploymentRevision:1},config:{target:'cluster',targetId:run.cluster_id,projectId:chat.projectId,maxSeconds:60,resources:{}}}:{})}};
  const connection=profile=>({schemaVersion:2,connectionId:profile.id+'-master',profileId:profile.id,profileVersion:profile.version,status:'authenticated',authentication:'verified',capabilities:{multiplex:true},terminalSessionIds:[],serviceIds:[],revision:1});
  const service=profile=>({...connection(profile),attemptId:profile.id+'-attempt',serviceId:profile.id+'-service',status:'connected',operator:'human',workflowReady:true,serviceActive:true,phase:'ready'});
  const resource=profile=>({...connection(profile),selectionId:profile.id+'-selection',kind:'ssh-connection',status:'selected',connectionStatus:'authenticated',alive:true,operator:'human',workflowReady:true,agentReady:false,capabilities:{terminal:{status:'ready'},service:{status:'connected',workflowReady:true}}});
  const plan={planId:'original-wsl-update-plan',scope:'task',taskId:task.id,ownerName:task.name,status:'review',phase:'review',locked:true,connection:'connected',serviceVersion:'different',canUpdate:true,distributions:[target.distribution],target,discovery:'not_run',finished:false};
  f.conversation=chat;f.task=task;
  installResourceFixture({foreground,version:'different'},({method,data,fixture,previous})=>{
   const selected=fixture.foreground?other:null;
   if(method==='conversation.list')return [chat];
   if(method==='conversation.select'||method==='conversation.remember')return chat;
   if(method==='task.list')return bound?[task]:[];
   if(method==='compute.managed.snapshot')return {resources:[],conversations:[],sources:[]};
   if(method==='compute.resource.status')return selected?resource(selected):{schemaVersion:2,selectionId:null,kind:null,status:'none'};
   if(method==='worker.restore'||method==='worker.status'){
    const observed=selected||(transport==='ssh'?ssh:null);
    return {...data,status:'connected',sourceId:(selected?'b':'a').repeat(64),sourceKind:transport,serviceVersion:fixture.version,checkedAt:1,taskId:chat.taskId,conversationId:chat.id,
     ...observed?{connectionId:connection(observed).connectionId,profileId:observed.id,profileVersion:observed.version}:{}};
   }
   if(method==='worker.request'&&data.target==='/api/cluster-runs')return [run];
   if(method==='worker.request'&&data.target==='/api/cluster/observation')throw Error('needs_worker_update');
   if(method==='worker.request'&&data.target==='/api/cluster/status'&&deployment)throw Error('needs_worker_update');
   if(method==='compute.console.snapshot'||method==='compute.console.refresh')return {checkedAt:1,observation:'complete',resources:[],standalone:[],projects:[]};
   if(method==='ssh.auth.plan')return {paneId:'original-private-review',paneEpoch:1,status:'blocked',reason:transport==='wsl'?'needs_worker_update':'needs_original_worker'};
   if(method==='ssh.auth.finish'||method==='ssh.auth.closed')return {closed:true};
   if(method==='compute.connection.plan'||method==='compute.connection.status')return plan;
   if(method==='compute.connection.connect'){
    if(data.update!==true||data.planId!==plan.planId)throw Error('Unexpected WSL update target');
    return {...plan,status:'connected',phase:'finished',serviceVersion:'current',canUpdate:false,finished:true};
   }
   if(method==='compute.connection.cancel')return {...plan,status:'cancelled'};
   if(method==='compute.profiles.list')return {profiles:[ssh,other],defaults:{distribution:'Wrong default',root:'/fixture/unrelated',port:8767,ssh_client:'/usr/bin/ssh'}};
   if(method==='compute.profiles.read')return [ssh,other].find(row=>row.id===data.id&&row.version===data.version);
   if(method==='compute.sshConnection.list')return {connections:[connection(ssh),connection(other)]};
   if(method==='compute.sshConnection.state')return [connection(ssh),connection(other)].find(row=>row.connectionId===data.connectionId);
   if(method==='compute.sshService.registration')return {profileId:data.profileId,profileVersion:data.profileVersion,status:'configured',registration:{checkedAt:1}};
   if(method==='compute.sshService.status')return [service(ssh),service(other)].find(row=>row.connectionId===data.connectionId);
   if(method==='compute.resource.activate')return resource(data.profileId===ssh.id?ssh:other);
   if(method==='compute.sshService.reviewUpdate')return {level:'ready',totalCount:2,unfinishedCount:0,lossCount:0,approvalId:'original-ssh-review'};
   if(method==='compute.sshService.connect')return {...service(data.profileId===ssh.id?ssh:other),revision:2};
   if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:chat.threadId,turns:[{items:[{id:'prior-original-work',type:'agentMessage',text:'Prior original service conversation'}]}]}};
   return previous(method,data);
  });
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});
  localStorage.setItem('studio.conversation',chat.id);localStorage.setItem('studio.section',section);localStorage.setItem('studio.agent','false');
  return window.renderTest('App');
 },{transport,bound,section,foreground,sourceVerified,deployment});
 await page.locator('.conversation-item.selected-conversation').waitFor();
}

const methods=['ssh.auth.plan','ssh.auth.finish','ssh.auth.start','compute.connection.plan','compute.connection.connect','compute.sshService.reviewUpdate','compute.sshService.connect'];
const requests=async page=>(await calls(page)).filter(row=>methods.includes(row.method)||row.method==='worker.request'&&/\/(submit|cancel|prepare)$/.test(row.data.target));
const assertNoWrites=rows=>assert(!rows.some(row=>['ssh.auth.start','compute.connection.connect','compute.sshService.connect','worker.request'].includes(row.method)));

async function openRunRecovery(page){
 await page.locator('nav [data-testid="navigate-runs"]:visible').click();
 await page.locator('[data-job-key="cluster:original-update-run"] .job-record-open').click();
 await button(page,'核对原作业连接').click();
 const auth=page.getByTestId('ssh-connection-guide');
 await auth.getByTestId('ssh-original-run-scope').getByText(/original-update-run/).waitFor();
 return auth;
}

export async function frontendOriginalWorkerUpdateCases({check,out}){
 for(const [transport,sourceVerified] of [['wsl',false],['ssh',false],['ssh',true]])await check('worker-upgrade-experience-original-run-reviews-'+transport+(sourceVerified?'-verified-source':''),async page=>{
  await mount(page,{transport,sourceVerified});
  const auth=await openRunRecovery(page);
  const expected={kind:'original-run',runId:'original-update-run',taskId:'original-update-task',owner:{provider:'codex',threadId:'original-update-chat',taskId:'original-update-task'}};
  assert.deepEqual((await calls(page,'ssh.auth.plan')).map(row=>row.data),[expected]);
  assertNoWrites(await requests(page));
  if(transport==='ssh'&&!sourceVerified)await page.evaluate(()=>{
   const f=window.__test;f.ops.foreground=true;f.events.forEach(callback=>callback({method:'studio/computeResourceChanged'}));
  });
  await button(auth,transport==='wsl'?'按原来源更新作业服务':'恢复此流程的连接').click();
  const preview=page.getByTestId(transport==='wsl'?'compute-connection-guide':'ssh-service-settings');
  await preview.waitFor();
  assertNoWrites(await requests(page));
  if(transport==='wsl'){
   assert.deepEqual((await calls(page,'compute.connection.plan')).map(row=>row.data),[{taskId:'original-update-task'}]);
   await preview.getByRole('region',{name:'连接摘要'}).getByText('Original Ubuntu',{exact:true}).waitFor();
   await button(preview,'按原来源更新作业服务').click();
   await preview.getByRole('button',{name:'完成',exact:true}).waitFor();
   const [{data}]=await calls(page,'compute.connection.connect');
   assert.deepEqual({...data,requestId:'present'},{planId:'original-wsl-update-plan',requestId:'present',update:true});
   assert(data.requestId);
  }else{
   await preview.getByText('Original SSH service · 作业服务设置',{exact:true}).waitFor();
   const choice=preview.getByTestId('ssh-service-connection');
   await choice.locator('option[value="original-update-ssh-master"]').waitFor({state:'attached'});
   if(sourceVerified)assert.equal(await choice.inputValue(),'original-update-ssh-master');
   else{
    assert.equal(await choice.inputValue(),'');
    assert.equal(await preview.getByTestId('ssh-service-update').isDisabled(),true);
    await choice.selectOption('original-update-ssh-master');
   }
   await preview.getByTestId('ssh-service-update').click();
   await page.waitForFunction(()=>window.__test.ops.calls.some(row=>row.method==='compute.sshService.connect'));
   const [{data}]=await calls(page,'compute.sshService.connect');
   const expectedReview={connectionId:'original-update-ssh-master',profileId:'original-update-ssh',profileVersion:2,expectedAttemptId:'original-update-ssh-attempt'};
   assert.deepEqual((await calls(page,'compute.sshService.reviewUpdate')).map(row=>row.data),[expectedReview]);
   assert.deepEqual({...data,requestId:'present'},{...expectedReview,mode:'update',approvalId:'original-ssh-review',requestId:'present'});
   assert(data.requestId);
  }
  const recorded=await requests(page);
  assert.equal(recorded.filter(row=>['compute.connection.connect','compute.sshService.connect'].includes(row.method)).length,1);
  assert(!recorded.some(row=>row.method==='ssh.auth.start'||row.method==='worker.request'));
  await writeFile(path.join(out,'original-run-'+transport+(sourceVerified?'-verified-source':'')+'-update-requests.json'),JSON.stringify(recorded,null,2)+'\n');
 });

 await check('worker-upgrade-experience-unowned-run-review-does-not-switch-source',async page=>{
  await mount(page,{transport:'wsl',bound:false});
  const auth=await openRunRecovery(page);
  await auth.getByText(/当前作业服务尚未核验为此版本/).waitFor();
  assert.equal((await calls(page,'ssh.auth.plan'))[0].data.taskId,undefined);
  assert.equal(await button(auth,'按原来源更新作业服务').count(),0);
  await button(auth,'核对计算资源').click();
  await page.getByTestId('compute-resource-console').waitFor();
  assert.equal((await calls(page,'compute.connection.plan')).length,0);
  const recorded=await requests(page);
  assertNoWrites(recorded);
  await writeFile(path.join(out,'unowned-run-update-requests.json'),JSON.stringify(recorded,null,2)+'\n');
 });

 await check('worker-upgrade-experience-cluster-settings-opens-current-ssh-service-review',async page=>{
  await mount(page,{transport:'ssh',bound:false,foreground:true});
  await page.locator('nav [data-testid="navigate-compute-resources"]:visible').click();
  await button(page.getByTestId('compute-resource-console'),'添加或配置连接').click();
  const chooser=page.getByTestId('compute-resource-manager');
  await chooser.getByText('已有集群与高级设置',{exact:true}).click();
  await button(chooser,'打开已有集群配置').click();
  await page.getByRole('heading',{name:'集群连接与托管',exact:true}).waitFor();
  await page.locator('.cluster-auth-fields').getByRole('combobox').selectOption('interactive');
  await button(page,'按原来源更新作业服务').click();
  const editor=page.getByTestId('ssh-service-settings');
  await editor.getByText('Unrelated foreground service · 作业服务设置',{exact:true}).waitFor();
  assert.equal(await editor.getByTestId('ssh-service-connection').inputValue(),'unrelated-ssh-master');
  const recorded=await requests(page);
  assertNoWrites(recorded);
  assert.equal((await calls(page,'compute.connection.plan')).length,0);
  await writeFile(path.join(out,'cluster-settings-update-preview-requests.json'),JSON.stringify(await calls(page,'compute.sshService.status'),null,2)+'\n');
 });

 await check('worker-upgrade-experience-deployment-opens-original-ssh-service-review',async page=>{
  await mount(page,{transport:'ssh',deployment:true});
  await page.getByTestId('open-deployment').click();
  const notice=page.getByTestId('deployment-auth-action');
  await notice.getByText(/此连接方式需要按原来源更新作业服务/).waitFor();
  await button(notice,'按原来源更新作业服务').click();
  const editor=page.getByTestId('ssh-service-settings');
  await editor.getByText('Original SSH service · 作业服务设置',{exact:true}).waitFor();
  const choice=editor.getByTestId('ssh-service-connection');
  await choice.locator('option[value="original-update-ssh-master"]').waitFor({state:'attached'});
  assert.equal(await choice.inputValue(),'');
  const recorded=await requests(page);
  assertNoWrites(recorded);
  assert.equal((await calls(page,'compute.connection.plan')).length,0);
  const registration=(await calls(page,'compute.sshService.registration')).map(row=>row.data);
  assert.deepEqual(registration,[{profileId:'original-update-ssh',profileVersion:2}]);
  await writeFile(path.join(out,'deployment-update-preview-requests.json'),JSON.stringify(registration,null,2)+'\n');
 });
}
