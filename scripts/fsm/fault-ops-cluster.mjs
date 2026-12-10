import assert from 'node:assert/strict';
import {button,calls,expand,finish,gate} from './fault-ops-support.mjs';
import {captureTransition} from './capture.mjs';

const workerCalls=async(page,method,target)=>(await calls(page,'worker.request')).filter(row=>row.data.method===method&&row.data.target===target).map(row=>row.data.data);

async function mountCluster(page,{queue=false,conversationId=''}={}){
 await page.evaluate(async ({queue,conversationId})=>{
  const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
  const f=window.__test,environment={executables:{python:'/fixture/bin/python',gpumd:'/fixture/bin/gpumd'},repositories:{},variables:{}};
  const registered={id:'original-cluster',version:4,name:'Original cluster profile',scheduler:'slurm',auth_mode:'key',host:'fixture.invalid',username:'owner',port:2222,ssh_client:'/usr/bin/ssh',
   identity_file:'',proxy_jump:[],via:[],read_roots:[],remote_root:'/fixture/original',queue:'short',activation:'',limits:{cpus:2,gpus:0,memory_mb:2048},
   environment,probe:{observed_at:1700000000,scheduler_status:'passed',ssh_status:'passed',queue_status:'passed',detected_schedulers:['slurm'],queues:['short']},
   ...queue?{queue_targets:[{id:'owned-target',queue:'short',usage_class:'owned',enabled:true,engines:['gpumd.md'],environment,activation:'',limits:{cpus:2,gpus:0,memory_mb:2048,max_seconds:60}}]}:{}};
  const project={...f.project,id:'pinned-project',name:'Original project',policy:{...f.project.policy,clusters:[registered.id],engines:['gpumd.md']}};
  const job={...f.run,id:'original-monitor-run',kind:'cluster-run',name:'Original cluster queue record',project_id:project.id,
   cluster_id:registered.id,cluster:{scheduler:'slurm'},status:'running',job_id:'job-fixture-8'};
  const fixture=installResourceFixture({registered,project,errors:[],profileMode:'initial',monitorMode:'success'},({method,data,fixture,hold,previous})=>{
   if(method==='conversation.clusterFiles.skill')return hold('skill',()=>({cluster_id:registered.id,version:registered.version,source:'# Session submission guide'}));
   if(method==='cluster.download')return hold('download',()=>{throw Error('Fixture download was rejected');});
   if(method!=='worker.request')return previous(method,data);
   if(data.target==='/api/clusters')return data.method==='GET'?[registered]:hold('save',()=>{throw Error('Original cluster save refused');});
   if(data.target==='/api/cluster/profile'){
    if(fixture.profileMode==='restore')return hold('profile',()=>{throw Error('Original profile could not be restored');});
    if(fixture.profileMode==='approval')return hold('profile',()=>({...registered,version:5}));
    return registered;
   }
   if(data.target==='/api/cluster/test')return hold('test',()=>({status:'failed',username_matches:false}));
   if(data.target==='/api/cluster/probe')return hold('probe',()=>{throw Error('controlled cluster observation failed');});
   if(data.target==='/api/environments')return [];
   if(data.target==='/api/engines')return ['gpumd.md'];
   if(data.target==='/api/projects'&&data.method==='GET')return [project];
   if(data.target==='/api/cluster/skill')return hold('skill',()=>({cluster_id:registered.id,version:registered.version,source:'# Published original cluster skill\nOnly the pinned project and cluster.'}));
   if(data.target==='/api/cluster/browse')return {exists:true,size:16,sha256:'a'.repeat(64),base64:btoa('Original preview')};
   if(data.target==='/api/cluster-runs')return fixture.monitorMode==='fail'?hold('monitor',()=>{throw Error('Original monitor unavailable');}):hold('monitor',()=>[job]);
   return previous(method,data);
  });
  const {default:ClusterPage}=await import('/frontend/features/cluster/ClusterPage.tsx');
  const {useToast}=await import('/frontend/ui/Toast.tsx');
  function Page(){
   const {show}=useToast();
   return window.React.createElement(ClusterPage,{worker:true,sourceId:'fixture-bound-cluster',settings:f.settings,serviceVersion:'current',project:conversationId?undefined:project,conversationId,
    selectedClusterId:registered.id,onRefresh(){},onAgent(){},onRun:id=>{fixture.openedRun=id;},onAuthenticate(){},onConnectCompute:async()=>{},onTerminal(){},
    onError:error=>{fixture.errors.push(String(error));show({severity:'error',message:error.message||String(error),testId:'cluster-fixture-diagnostic'});}});
  }
  window.renderWithProviders(window.React.createElement('div',{style:{height:'100vh',overflow:'auto'}},window.React.createElement(Page)));
 },{queue,conversationId});
 const panel=page.getByTestId('cluster-settings');
 await panel.getByLabel('集群配置').locator('option[value="original-cluster"]').waitFor({state:'attached'});
 await page.waitForFunction(()=>document.querySelector('[aria-label="集群配置"]')?.value==='original-cluster');
 await page.locator('[data-testid="ssh-test"]:enabled').waitFor();
 return panel;
}

async function tab(panel,name){
 const more=panel.locator('.settings-advanced');
 if(!await more.evaluate(node=>node.open))await more.locator('summary').click();
 await button(more,name).click();
}

export async function faultOpsCluster({check,edge}){
 await check('session-cluster-skill-uses-the-selected-profile-and-conversation',async page=>{
  const panel=await mountCluster(page,{conversationId:'codex:files'});
  await tab(panel,'提交 Skill');
  await button(panel,'查看注册的 SKILL.md').click();await gate(page,'skill');await finish(page,'skill');
  await panel.getByText('# Session submission guide',{exact:true}).waitFor();
  assert.deepEqual((await calls(page,'conversation.clusterFiles.skill')).map(c=>c.data),[{conversationId:'codex:files',cluster_id:'original-cluster',profile_version:4}]);
  assert.deepEqual(await workerCalls(page,'POST','/api/cluster/skill'),[]);
 });
 await check('fault-ops-cluster-form-original-profile-recovery',async page=>{
  page.setDefaultTimeout(12_000);
  const panel=await mountCluster(page),name=panel.getByLabel('连接名称',{exact:true}),save=button(panel,'保存连接');
  assert.equal(await name.inputValue(),'Original cluster profile');
  await name.fill('Retained unsaved label');
  const restore=button(panel,'恢复已保存配置');
  await page.evaluate(()=>{window.__test.ops.profileMode='restore';});
  await edge(page,'c-77613e5b21b789a8ce',async()=>{
   await restore.click();await gate(page,'profile');
   await panel.getByText('正在读取连接配置…',{exact:true}).waitFor();
  });
  await edge(page,'c-c30a49eac68cf95281',async()=>{
   await finish(page,'profile');await page.getByTestId('cluster-fixture-diagnostic').getByText('Original profile could not be restored',{exact:true}).waitFor();
   assert.equal(await name.inputValue(),'Retained unsaved label');
  });
  await save.click();await gate(page,'save');
  await edge(page,'c-d07ebed9e53fbc7a32',async()=>{
   await finish(page,'save');await page.getByTestId('cluster-fixture-diagnostic').getByText('Original cluster save refused',{exact:true}).waitFor();
   assert.equal(await name.inputValue(),'Retained unsaved label');assert.equal(await save.isEnabled(),true);
  });
  const saveRequests=await workerCalls(page,'POST','/api/clusters');
  assert.equal(saveRequests.length,1);assert.equal(saveRequests[0].id,'original-cluster');assert.equal(saveRequests[0].version,4);assert.equal(saveRequests[0].name,'Retained unsaved label');
  const authentication=panel.locator('.cluster-auth-fields select');
  await authentication.selectOption('interactive');
  await expand(panel,'高级连接设置：客户端、密钥、端口与路由');
  const jump=panel.getByLabel('本地 ProxyJump · 每行一个跳板');
  await jump.fill('fixture-alias-without-user-or-port');
  await edge(page,'c-19132f6c270f7bfb36',async()=>{
   await save.click();await panel.locator('.notice-surface').getByText(/受控交互跳板须逐跳填写/).waitFor();
   assert.equal(await jump.inputValue(),'fixture-alias-without-user-or-port');
   assert.equal((await workerCalls(page,'POST','/api/clusters')).length,1);
  });
  assert.equal(await panel.getByLabel('导入本机已有连接').count(),0);
  assert.equal((await calls(page,'ssh.existing')).length,0);
  assert.equal((await calls(page,'ssh.import')).length,0);
 });

 await check('fault-ops-cluster-original-ssh-and-probe-guards',async page=>{
  const panel=await mountCluster(page);
  await panel.getByTestId('ssh-test').click();await gate(page,'test');
  await edge(page,'c-66526f2fff4823d951',async()=>{
   await finish(page,'test');await panel.getByText('SSH 连接验证未通过',{exact:true}).waitFor();
   assert.equal(await panel.getByLabel('集群配置',{exact:true}).inputValue(),'original-cluster');
  });
  const [ssh]=await workerCalls(page,'POST','/api/cluster/test');
  assert.equal(ssh.connection.id,'original-cluster');assert.equal(ssh.connection.version,4);assert.equal(ssh.connection.port,2222);
  const readButton=button(panel,'检查连接与调度器');
  await readButton.click();await gate(page,'probe');
  await edge(page,'c-8b30496e1f6121391a',async()=>{
   await finish(page,'probe');await panel.getByTestId('cluster-probe-unconfirmed').waitFor();
   assert.equal(await panel.getByLabel('集群配置',{exact:true}).inputValue(),'original-cluster');await page.getByTestId('cluster-fixture-diagnostic').waitFor();
  });
  assert.deepEqual(await workerCalls(page,'POST','/api/cluster/probe'),[{cluster_id:'original-cluster'}]);
  assert((await workerCalls(page,'GET','/api/clusters')).length>=2);
  // Skill reads require a conversation; the separate selected-conversation case covers that entry.
  assert.equal((await workerCalls(page,'POST','/api/clusters')).length,0);
 });

 await check('fault-ops-cluster-queue-environment-json',async page=>{
  const panel=await mountCluster(page,{queue:true}),queue=panel.getByTestId('cluster-queue-settings');
  await panel.getByTestId('cluster-ready-queues').click();
  await queue.waitFor();
  assert.equal(await queue.getByTestId('queue-policy-approve').count(),0);
  assert.deepEqual(await workerCalls(page,'POST','/api/projects'),[]);
  assert((await workerCalls(page,'POST','/api/cluster/profile')).every(row=>row.cluster_id==='original-cluster'));

  await expand(queue,'高级环境配置');
  const json=queue.getByLabel('显式科学环境 · JSON'),raw='{ drafted but invalid',account=queue.getByTestId('queue-account-0');
  await edge(page,'c-628adfabdfb34ffba1',async()=>{
   await account.fill('draft-owned-account');await json.fill(raw);
   await queue.getByText('请先填写有效环境。',{exact:true}).waitFor();assert.equal(await json.inputValue(),raw);
   assert.equal(await account.inputValue(),'draft-owned-account');assert.equal(await queue.getByTestId('queue-policy-approve').count(),0);
  });
  await edge(page,'c-92a70dab817a8381b6',async()=>{
   await button(panel,'保存连接').click();
   assert.equal(await json.inputValue(),raw);await queue.getByText('请先填写有效环境。',{exact:true}).waitFor();
   assert.deepEqual(await workerCalls(page,'POST','/api/clusters'),[]);
  });
 });

 await check('fault-ops-cluster-invalid-environment-prevents-queue-target',async page=>{
  const panel=await mountCluster(page);
  await panel.getByTestId('cluster-ready-scheduler').click();
  const editor=panel.getByRole('region',{name:'科学环境',exact:true});
  await expand(editor,'高级 JSON');
  const json=editor.getByLabel('显式科学环境 · JSON');
  await json.fill('{ invalid original environment');
  await panel.getByTestId('cluster-ready-queues').click();
  const queue=panel.getByTestId('cluster-queue-settings');
  await edge(page,'c-86ff0422836d52b8a4',async()=>{
   await queue.getByTestId('queue-add').click();await queue.getByText(/请先填写有效环境/).waitFor();
   assert.equal(await queue.getByLabel(/目标标识/).count(),0);
  });
  assert.equal((await workerCalls(page,'POST','/api/clusters')).length,0);
 });

 await check('fault-ops-cluster-download-retains-preview-and-identity',async page=>{
  const panel=await mountCluster(page);await tab(panel,'远程文件');
  const files=panel.getByTestId('cluster-files');
  const name=files.getByLabel('相对路径');await name.fill('results/pinned.txt');
  await button(files,'浏览 / 预览').click();await files.getByText('Original preview',{exact:true}).waitFor();
  await button(files,'下载文件').click();await gate(page,'download');
  await edge(page,'c-8660962998613f8861',async()=>{
   await finish(page,'download');await files.getByText(/Fixture download was rejected/).waitFor();
   await files.getByText('Original preview',{exact:true}).waitFor();assert.equal(await button(files,'下载文件').isEnabled(),true);
   assert.equal(await name.inputValue(),'results/pinned.txt');
  });
  assert.deepEqual((await calls(page,'cluster.download')).map(row=>row.data),[
   {project_id:'pinned-project',cluster_id:'original-cluster',relative:'results/pinned.txt',root_index:0,expected_sha256:'a'.repeat(64)},
  ]);
  assert.deepEqual(await workerCalls(page,'POST','/api/cluster/browse'),[{project_id:'pinned-project',cluster_id:'original-cluster',relative:'results/pinned.txt',root_index:0}]);
 });

 await check('fault-ops-cluster-monitor-retains-original-record-on-error',async page=>{
  const panel=await mountCluster(page);await tab(panel,'作业监视');await gate(page,'monitor');
  const monitor=panel.getByTestId('cluster-monitor'),job=monitor.getByRole('button',{name:/Original cluster queue record/}),sync=button(monitor,'同步记录');
  await finish(page,'monitor');await job.waitFor();
  const state=monitor.getByTestId('cluster-observation-status'),previous=await state.locator('time').getAttribute('datetime');
  await page.evaluate(()=>{window.__test.ops.monitorMode='fail';});
  await edge(page,'c-6de4eedfe4671d31b7',async()=>{await sync.click();await gate(page,'monitor');assert.equal(await sync.isDisabled(),true);await job.waitFor();});
  await edge(page,'c-4b75ed9b1c82ad61ee',async()=>{
   await finish(page,'monitor');await state.and(page.locator('[data-stale=true]')).waitFor();await job.waitFor();
   assert.equal(await state.locator('time').getAttribute('datetime'),previous);
  });
  await job.click();assert.equal(await page.evaluate(()=>window.__test.ops.openedRun),'original-monitor-run');
  assert.equal((await workerCalls(page,'GET','/api/cluster-runs')).length,2);
  assert.equal((await workerCalls(page,'POST','/api/cluster/submit')).length,0);
 });

 await check('fault-ops-cluster-offline-opens-ssh-chooser-alone',async page=>{
  await page.evaluate(async()=>{
   const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
   const profile={id:'offline-cluster-ssh',version:2,kind:'ssh',name:'Saved cluster SSH',host:'fixture.invalid',username:'owner',port:22,ssh_client:'ssh.exe',mode:'interactive'};
   installResourceFixture({},({method,hold,data,previous})=>{
    if(method==='worker.status'||method==='worker.restore')return {status:'disconnected',checkedAt:5};
    if(method==='compute.resource.status')return {schemaVersion:2,selectionId:null,kind:null,status:'none'};
    if(method==='compute.profiles.list')return hold('profiles',()=>({profiles:[profile]}));
    return previous(method,data);
   });
   localStorage.setItem('studio.section','ssh');localStorage.setItem('studio.agent','false');
   await window.renderTest('App');
  });
  const panel=page.getByTestId('cluster-settings'),chooser=page.getByTestId('compute-resource-manager');
  const connect=button(panel,'连接计算资源');
  await connect.waitFor();
  await edge(page,'c-ee5b3324a3bb8a76f5',async()=>{
   await connect.click();await gate(page,'profiles');
   await finish(page,'profiles');await chooser.locator('[data-profile-id="offline-cluster-ssh"][data-profile-version="2"]').getByText('Saved cluster SSH',{exact:true}).waitFor();
  });
  assert.equal((await calls(page,'compute.profiles.list')).length,1);
  for(const method of ['compute.profiles.read','worker.connect','compute.connection.plan','compute.connection.connect','compute.sshConnection.open','compute.sshService.connect'])assert.equal((await calls(page,method)).length,0,method);
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.section')),'ssh');
 });

 await check('fault-ops-cluster-run-original-source-ssh',async page=>{
  await page.clock.install();
  await page.evaluate(async()=>{
   const {installResourceFixture}=await import('/scripts/fsm/fault-ops-support.mjs');
   const chat={id:'codex:original-job-chat',provider:'codex',threadId:'original-job-chat',name:'Original bound conversation',projectId:'project',taskId:'bound-cluster-flow'};
   const workerBinding={kind:'ssh',version:2,profileId:'bound-ssh',profileVersion:6,hostIdentity:{hostname:'original',uid:1001,machineId:'fixture-machine'},
    root:'/fixture/remote',runtime:'/fixture/remote/runtime',runtimeId:'original-runtime'};
   const profile={id:workerBinding.profileId,version:workerBinding.profileVersion,kind:'ssh',name:'Original saved cluster service',host:'fixture.invalid',username:'owner',port:22,ssh_client:'ssh.exe',mode:'interactive'};
   const task={id:chat.taskId,name:'Owned cluster workflow',provider:chat.provider,threadId:chat.threadId,projectId:'project',parameters:{},steps:[],
    artifacts:[{kind:'cluster-run',id:'persisted-cluster-run'}],deployment:{workerBinding}};
   Object.assign(window.__test,{conversation:chat,task});
   const run={...window.__test.run,id:'persisted-cluster-run',name:'Original cluster run',kind:'cluster-run',project_id:'project',cluster:{scheduler:'slurm'},cluster_id:'original-cluster',status:'running',job_id:'302',resources:{cpus:1},snapshots:[],script:'# Fixture only',scientific_validation:{status:'not_run'}};
   const sourceId='a'.repeat(64);
   installResourceFixture({offline:false},({method,data,fixture,hold,previous})=>{
    if(method==='conversation.list')return [chat];
    if(method==='conversation.select'||method==='conversation.remember')return chat;
    if(method==='task.list')return [task];
    if(method==='worker.status'||method==='worker.restore')return {...data,status:fixture.offline?'disconnected':'connected',sourceId,sourceKind:'ssh',serviceVersion:'current',checkedAt:5,taskId:task.id,conversationId:chat.id};
    if(method==='worker.request'&&fixture.offline)throw Error('Original worker disconnected');
    if(method==='worker.request'&&data.target==='/api/cluster-runs')return [run];
    if(method==='worker.request'&&data.target==='/api/cluster/observation')return fixture.holdRead?hold('observation',()=>{throw Error('needs_human_auth');}):run;
    if(method==='worker.request'&&data.target==='/api/cluster/status')return run;
    if(method==='compute.resource.status')return {schemaVersion:2,selectionId:null,kind:null,status:'none'};
    if(method==='agent.rpc'&&['thread/resume','thread/read'].includes(data.method))return {model:'fixture-model',thread:{id:chat.threadId,turns:[{items:[{id:'original-cluster-history',type:'agentMessage',text:'Original run follow-up history'}]}]}};
    if(method==='ssh.auth.plan')return hold('privatePlan',()=>({paneId:'original-job-auth',paneEpoch:1,status:'review',authMode:'interactive',
     origin:{kind:'original-run',runId:run.id,runName:run.name,projectId:run.project_id,clusterId:run.cluster_id,version:4}}));
    if(method==='ssh.auth.finish'||method==='ssh.auth.closed')return {closed:true};
    if(method==='compute.profiles.list')return {profiles:[profile,{...profile,id:'unrelated-ssh',version:9,name:'Unrelated SSH'}]};
    if(method==='compute.profiles.read')return hold('readProfile',()=>profile);
    if(method==='compute.sshService.registration')return {profileId:profile.id,profileVersion:profile.version,status:'configured',registration:{root:workerBinding.root,runtime:workerBinding.runtime,workerJobFormat:'sqlite-v1'}};
    if(method==='compute.sshConnection.list')return {connections:[]};
    if(method==='compute.sshConnection.open')return hold('startSsh',()=>({
     connectionId:'owned-restore-master',profileId:profile.id,profileVersion:profile.version,loginRequestId:data.requestId,schemaVersion:2,
     status:'authenticating',authentication:'pending',capabilities:{multiplex:false,manualHandoff:true},terminalSessionIds:[],serviceIds:[],revision:1,
    }));
    if(method==='sharedTerminal.list')return {sessions:[]};
    return previous(method,data);
   });
   Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});
   localStorage.setItem('studio.conversation',chat.id);localStorage.setItem('studio.section','home');localStorage.setItem('studio.agent','false');
   await window.renderTest('App');
  });
  await page.getByText('Original run follow-up history',{exact:true}).waitFor({state:'attached'});
  await page.locator('nav [data-testid="navigate-runs"]:visible').click();
  await page.locator('[data-job-key="cluster:persisted-cluster-run"] .job-record-open').click();
  const review=page.getByTestId('cluster-review'),jobTitle=review.getByRole('heading',{name:'Original cluster run',exact:true});
  await jobTitle.waitFor();
  await page.evaluate(()=>{window.__test.ops.holdRead=true;});
  await page.clock.runFor(10_200);await gate(page,'observation');await finish(page,'observation');
  const stale=review.locator('[data-testid="cluster-observation-status"][data-stale="true"]');
  await stale.waitFor();await jobTitle.waitFor();
  const guide=page.getByTestId('ssh-connection-guide');
  await captureTransition(page,{from:'ops.clusterRun.stale',to:'ops.auth.loading',button:'核对原作业连接',action:async()=>{
   await button(review,'核对原作业连接').click();await gate(page,'privatePlan');
   await guide.getByTestId('loading-feedback').getByText('核对已保存连接…',{exact:true}).waitFor();
  }});
  assert.deepEqual((await calls(page,'ssh.auth.plan')).map(row=>row.data),[{
   kind:'original-run',runId:'persisted-cluster-run',taskId:'bound-cluster-flow',owner:{provider:'codex',threadId:'original-job-chat',taskId:'bound-cluster-flow'},
  }]);
  await finish(page,'privatePlan');
  await guide.getByTestId('ssh-original-run-scope').filter({hasText:/Original cluster run.*只读使用原连接快照.*v4/s}).waitFor();
  await button(guide,'关闭').click();await guide.waitFor({state:'detached'});
  assert.deepEqual((await calls(page,'ssh.auth.finish')).map(row=>row.data),[{paneId:'original-job-auth',paneEpoch:1,retain:false}]);
  await page.evaluate(()=>{window.__test.ops.offline=true;});await page.clock.runFor(3_000);
  await button(page,'恢复原作业服务').click();
  const service=page.getByTestId('ssh-service-settings');
  await service.getByText('Original saved cluster service · 作业服务设置',{exact:true}).waitFor();
  await service.getByTestId('ssh-service-registration').getByText('已登记',{exact:true}).waitFor();
  assert.equal(await service.getByTestId('ssh-service-connection').inputValue(),'');
  assert.deepEqual((await calls(page,'compute.sshService.registration')).map(row=>row.data),[{profileId:'bound-ssh',profileVersion:6}]);
  for(const method of ['ssh.auth.start','compute.sshConnection.open','compute.sshService.connect','compute.connection.plan','worker.connect'])assert.equal((await calls(page,method)).length,0,method);
  await edge(page,'c-6ac157a4a62030a3bb',async()=>{
   await service.getByTestId('ssh-service-login').click();await gate(page,'readProfile');await finish(page,'readProfile');await gate(page,'startSsh');
   await page.locator('#workspace-terminal').waitFor();
  });
  assert.deepEqual((await calls(page,'compute.profiles.read')).map(row=>row.data),[{id:'bound-ssh',version:6}]);
  const starts=await calls(page,'compute.sshConnection.open');
  assert.equal(starts.length,1);assert.equal(starts[0].data.profileId,'bound-ssh');assert.equal(starts[0].data.profileVersion,6);
  await finish(page,'startSsh');
  await stale.waitFor();await jobTitle.waitFor();
  assert.equal((await calls(page,'compute.sshService.connect')).length,0);
  assert.equal((await workerCalls(page,'POST','/api/cluster/submit')).length,0);
  assert.equal((await workerCalls(page,'POST','/api/cluster/cancel')).length,0);
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.section')),'cluster-run:persisted-cluster-run');
 });
}
