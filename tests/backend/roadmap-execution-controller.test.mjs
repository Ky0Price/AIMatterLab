import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRoadmapController} from '../../backend/main/workspace/roadmap-execution.mjs';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {assertRendererWorkerRoute,assertWorkerRoute} from '../../contracts/transport-policy.mjs';
import {wslSourceId} from '../../backend/main/compute/worker-service-version.mjs';

function fixture({catalog,completed}={}){
 const hash='a'.repeat(64),workerBinding={distribution:'Fixture',root:'/worker',port:8999};
 const health={root:'/worker',name:'gpu-sampling-studio',roadmap_execution_schema:1};
 const owner={provider:'codex',threadId:'thread',taskId:'task',serial:1};
 const task={id:'task',provider:'codex',threadId:'thread',workflowVersion:2,workspaceChoice:'draft',
  request:'Deliver the original trajectory',name:'Workflow',parameterRevision:2,parameters:{files:['D:/input/run.in']},
  roadmap:{inputs:['control'],resources:[{id:'control',field:'files'}],steps:[{id:'md',tool:'gpumd.md'}]},deployment:{workerBinding,revision:3,
   config:{target:'local',projectId:'project',targetId:'env',directoryName:'graph',resources:{cpus:1,gpus:1,memory_mb:512},gpu:1,maxSeconds:120}}};
 const state={id:createHash('sha256').update(JSON.stringify([task.id,hash])).digest('hex'),task_id:task.id,snapshot_sha256:hash,confirmed_at:1,status:'running',goals:[]};
 const worker={identity:{distribution:'Fixture',root:'/worker'},connectionTarget:{port:8999},connectionEpoch:1,connection:{health}};
 const calls=[],index=new Map(),hooks={confirm:()=>true,states:()=>[state],preview:()=>hash,sources:()=>[],
  sessionWorkspace:()=>null,allocateWorkspace:async()=>({workspace_id:'workspace'})};
 worker.request=async(method,route,body)=>{
  calls.push({method,route,body:structuredClone(body)});
  if(route==='/api/health')return worker.connection.health;
  if(route==='/api/environments')return [{id:'env'},{id:'per-node'}];
  if(route==='/api/clusters')return [{id:'slurm',version:1}];
  if(route==='/api/projects'){assert.equal(method,'POST');return {...body,revision:0};}
  if(route.endsWith('/status'))return hooks.status?hooks.status():structuredClone(state);
  if(route.endsWith('/preview')||route.endsWith('/snapshot'))return {snapshot_sha256:hooks.preview(),snapshot:hooks.snapshot?.()||{task_id:task.id},...hooks.retryReceipt?{retry_receipt:hooks.retryReceipt}:{}};
  if(route.endsWith('/list'))return hooks.states();
  if(route.endsWith('/confirm'))return hooks.confirmed?hooks.confirmed():structuredClone(state);
  assert.fail(route);
 };
 const controller=createRoadmapController({worker,current:()=>owner,getTask:id=>id===task.id?task:null,
  getSettings:()=>({distribution:'Fixture',workerRoot:'/worker',workerPort:8999}),assertIdle:()=>{},
  catalog:catalog??{get:(kind,id)=>index.get(kind==='roadmap-execution-index'?id:kind+':'+id),put:(_kind,id,data)=>index.set(id,structuredClone(data)),list:kind=>kind==='roadmap-execution-index'?[...index.values()]:hooks.attempts||[]},
  sources:()=>hooks.sources(),sessionWorkspace:task=>hooks.sessionWorkspace(task),toolExecutionTarget:()=>hooks.toolTarget,
  allocateWorkspace:(...args)=>hooks.allocateWorkspace(...args),confirm:(...args)=>hooks.confirm(...args),completed});
 const request={taskId:'task',environments:{md:'per-node'}};
 return {controller,worker,owner,task,request,approval:{...request,snapshotSha256:hash},state,hooks,calls,index};
}

test('a delayed roadmap reply cannot replace a newer execution observation',async t=>{
 const root=mkdtempSync(join(tmpdir(),'roadmap-observation-order-'));
 const catalog=new Catalog(root),reader=new Catalog(root),namespace='roadmap-execution-index';
 t.after(()=>{reader.db.close();catalog.db.close();rmSync(root,{recursive:true,force:true});});
 const transitions=[['running','passed'],['unknown','failed'],['failed','running']];
 for(const [olderStatus,newerStatus] of transitions)for(const newerOperation of ['list','confirm'])for(const olderFinishesFirst of [false,true]){
  await t.test(`${olderStatus} to ${newerStatus} via ${newerOperation}, older finishes first=${olderFinishesFirst}`,async()=>{
   const delivered=[],f=fixture({catalog,completed:(_,row)=>delivered.push([row.id,row.status])});
   const {controller,hooks,state,request,approval}=f;
   catalog.remove(namespace,state.id);
   const distinctDigest='b'.repeat(64),distinct={...state,status:'passed',snapshot_sha256:distinctDigest,
    id:createHash('sha256').update(JSON.stringify([state.task_id,distinctDigest])).digest('hex')};
   catalog.remove(namespace,distinct.id);
   const older={...state,status:olderStatus},newer={...state,status:newerStatus};
   const oldRead=Promise.withResolvers(),newRead=Promise.withResolvers();
   const oldEntered=Promise.withResolvers(),newEntered=Promise.withResolvers();
   let calls=0;
   hooks.states=()=>{
    if(!calls++){oldEntered.resolve();return oldRead.promise;}
    newEntered.resolve();return newRead.promise;
   };
   hooks.confirmed=()=>{newEntered.resolve();return newRead.promise;};
   const first=controller.list({taskId:request.taskId});
   await oldEntered.promise;
   const retry=newerStatus==='running';
   if(retry)hooks.retryReceipt='c'.repeat(64);
   const second=newerOperation==='list'?controller.list({taskId:request.taskId}):
    controller.confirm({...approval,...retry?{retryReceipt:hooks.retryReceipt}:{}},{});
   await newEntered.promise;
   const finishOld=()=>oldRead.resolve([older,distinct]);
   const finishNew=()=>newRead.resolve(newerOperation==='list'?[newer]:newer);
   if(olderFinishesFirst){finishOld();await first;finishNew();await second;}
   else {finishNew();await second;finishOld();await first;}
   assert.equal(reader.get(namespace,state.id).observation.status,newerStatus);
   assert.equal(reader.get(namespace,distinct.id).observation.status,'passed');
   const deliveredForRun=delivered.filter(([id])=>id===state.id).map(([,status])=>status);
   assert.deepEqual(deliveredForRun,olderFinishesFirst?[olderStatus,newerStatus]:[newerStatus]);
  });
 }
});

function evidenceFixture(){
 const f=fixture(),{state,hooks,index,task}=f,hash='b'.repeat(64),input='c'.repeat(64);
 const producer={step_id:'analysis',port:'series',run_id:'original-run'};
 const asset={resource:'curve',sha256:hash,size:34,path:'/run/curve',producer};
 const check={requirement:'at least two samples',fact:'samples',op:'ge',value:2};
 hooks.snapshot=()=>({task_id:task.id,target:{project_id:'project'},initial:{},steps:[
  {id:'analysis',label:'Trajectory analysis',tool:'analysis',inputs:{trajectory:{resource:'trajectory'}},outputs:{series:{resource:'curve'}}}],
  goals:[{id:'curve',label:'Sampled curve',requirements:[check.requirement],checks:[check]}]});
 state.nodes={analysis:{status:'passed',exit:{exit_code:0},run_id:'original-run',job_id:'81',
  inputs:{trajectory:{resource:'trajectory',sha256:input,size:68,path:'/run/input'}},
  consumption:{status:'passed'},consumed:[{port:'trajectory',resource:'trajectory',sha256:input,bytes_read:68}],
  outputs:{series:{...asset,status:'observed'}}}};
 state.goals=[{resource:'curve',status:'passed',artifact:asset,checks:[{...check,observed:3,status:'passed'}]}];
 const ref={executionId:state.id,snapshotSha256:state.snapshot_sha256,observedAt:100};
 const identity={provider:'codex',threadId:'thread',turnId:'turn',attemptId:'attempt'};
 const manifest={...identity,delivery:'acknowledged',workflow:{taskId:'task'},executionObservation:ref};
 index.set('scientific-turn-input-by-turn:'+JSON.stringify(['codex','thread','turn']),identity);
 index.set('scientific-turn-input:'+JSON.stringify(['codex','thread','attempt']),manifest);
 const binding=task.deployment.workerBinding;
 index.set(state.id,{id:state.id,task_id:'task',worker_binding:binding,snapshot_sha256:state.snapshot_sha256,confirmed_at:state.confirmed_at});
 const call={provider:'codex',threadId:'thread',taskId:'task',kind:'run',runId:'original-run',sourceId:wslSourceId(binding),projectId:'project',state:'observed',
  chatTurnId:'submitting-turn',toolName:'submit_compute_run',toolCallId:'dsh-call-'+'d'.repeat(64)};
 hooks.attempts=[call,{...call,sourceId:'another-service'},{...call,threadId:'other-thread'},{...call,state:'not_started'},{...call,jobId:'735'}];
 const args={conversationId:'codex:thread',turnId:'turn'};
 return {...f,manifest,args};
}

test('historical reply and completion notification reopen only the original worker execution',async()=>{
 const f=evidenceFixture(),evidence=await f.controller.evidence(f.args),node=evidence.nodes[0];
 assert.deepEqual(f.calls.filter(call=>call.route!=='/api/health').map(call=>[call.route,call.body.execution_id]),
  ['/api/workflow/roadmap/status','/api/workflow/roadmap/snapshot'].map(route=>[route,f.state.id]));
 assert.equal(node.calls.length,1);assert.equal(node.calls[0].turnId,'submitting-turn');assert.equal(node.exitCode,0);
 assert.equal(node.consumed[0].bytesRead,68);assert.equal(node.outputs[0].size,34);
 assert.equal(evidence.goals[0].checks[0].observed,3);assert.equal(evidence.goals[0].status,'passed');assert.equal(evidence.observedAt,100);
 const id='roadmap-'+f.state.id;f.index.set('agent-service-notification:'+id,{id,threadId:'thread',provider:'codex',taskId:'task',createdAt:90});
 assert.equal((await f.controller.evidence({...f.args,turnId:'service:'+id})).observedAt,90);
});

test('missing output identity or a mismatched actual read cannot become scientific acceptance',async()=>{
 const f=evidenceFixture(),node=f.state.nodes.analysis;
 node.consumed[0].bytes_read--;node.outputs.series.producer={...node.outputs.series.producer,run_id:'foreign'};
 const evidence=await f.controller.evidence(f.args);
 assert.equal(evidence.nodes[0].exitCode,0);assert.deepEqual(evidence.nodes[0].consumed,[]);
 assert.equal(evidence.nodes[0].outputs[0].status,'unobserved');assert.equal(evidence.goals[0].artifact,null);
 assert.equal(evidence.goals[0].status,'unavailable');assert.equal(evidence.goals[0].checks[0].observed,undefined);
});

test('unacknowledged, forged and cross-conversation references cannot read a receipt',async()=>{
 const f=evidenceFixture();f.manifest.delivery='unconfirmed';
 for(const args of [f.args,{...f.args,conversationId:'qwen:thread'},{...f.args,turnId:'service:roadmap-'+f.state.id},{...f.args,executionId:f.state.id}])
  await assert.rejects(f.controller.evidence(args));
 assert.equal(f.calls.length,0);
});

test('changed source, confirmation time, private input and conversation switch stop evidence reads',async()=>{
 for(const failure of ['source','time','private','switch']){
  const f=evidenceFixture();
  if(failure==='source')f.index.get(f.state.id).worker_binding={...f.task.deployment.workerBinding,root:'/other'};
  if(failure==='time')f.state.confirmed_at++;
  if(failure==='private')f.state.initial_private_versions={trajectory:'private'};
  if(failure==='switch')f.hooks.status=()=>{f.owner.threadId='different';return f.state;};
  await assert.rejects(f.controller.evidence(f.args));
  assert(!f.calls.some(call=>call.route.endsWith('/snapshot')));
 }
});

function sshFixture(){
 const f=fixture(),hostIdentity={hostname:'fixture',uid:1001,machineId:'fixture-machine'};
 const original={kind:'ssh',version:2,profileId:'saved-profile',profileVersion:3,root:'/worker',hostIdentity,runtime:'/worker/runtimes/previous',runtimeId:'previous'};
 const upgraded={...original,runtime:'/worker/runtimes/updated',runtimeId:'updated'};
 const health=binding=>({name:'gpu-sampling-studio',ssh_service:true,roadmap_execution_schema:1,execution_policy:'desktop-review-v1',
  ...Object.fromEntries(['root','hostIdentity','runtime','runtimeId'].map(key=>[key,binding[key]]))});
 const connect=binding=>{
  const identity={...structuredClone(binding),version:3,connectionId:'authenticated-master'};
  Object.assign(f.worker,{identity,connectionTarget:{...identity,port:8999},connection:{transport:'ssh-connection',health:health(binding)},connectionEpoch:f.worker.connectionEpoch+1});
 };
 f.task.deployment.workerBinding=structuredClone(original);
 f.task.deployment.config={...f.task.deployment.config,target:'cluster',resources:{cpus:1,gpus:0,memory_mb:512,queue:'short'},targetId:'slurm'};
 connect(original);
 return {...f,original,upgraded,connect,health};
}

test('one native confirmation binds original intent, current files, revision, scoped override and a receipt',async()=>{
 const f=fixture();const review=await f.controller.preview(f.request);
 const post=f.calls.at(-1);assert.equal(post.body.original_request,f.task.request);
 assert.deepEqual(post.body.parameters.files,['/mnt/d/input/run.in']);assert.deepEqual(post.body.node_environments,{md:'per-node'});
 assert.deepEqual(post.body.revision,{parameters:2,deployment:3});assert.match(post.body.target.project_id,/^workflow-scope-/);assert.deepEqual(post.body.target,{project_id:post.body.target.project_id,environment_id:'env',gpu:1,max_seconds:120});
 const event={};let confirmed=0;f.hooks.confirm=(snapshot,sender)=>{assert.equal(sender,event);assert.deepEqual(snapshot,review);confirmed++;return true;};
 assert.deepEqual(await f.controller.confirm(f.approval,event),f.state);assert.equal(confirmed,1);
 assert.equal(f.index.get(f.state.id).observation.status,'running');
 assert.deepEqual(f.calls.at(-1).body,{plan:post.body,snapshot_sha256:review.snapshot_sha256});
});

test('local formal graph preview and confirmation freeze the project allocation only on a capable worker',async()=>{
 const f=fixture();
 Object.assign(f.task.deployment.config,{localPurpose:'compute',resources:{cpus:2,gpus:1,memory_mb:512}});
 await assert.rejects(f.controller.preview(f.request),/支持硬配额/);
 assert.equal(f.calls.some(call=>call.route.endsWith('/preview')),false);
 f.worker.connection.health.local_compute_schema=1;
 await f.controller.preview(f.request);
 assert.deepEqual(f.calls.at(-1).body.target.local_resources,{cpus:2,memory_mb:512});
 await f.controller.confirm(f.approval,{});
 assert.deepEqual(f.calls.at(-1).body.plan.target.local_resources,{cpus:2,memory_mb:512});
});

test('formal graph preview derives a private scope with the conversation allocation when no project was selected',async()=>{
 const f=fixture(),requests=f.worker.request,config=f.task.deployment.config;
 Object.assign(config,{projectId:'',directoryName:'graph',localPurpose:'compute',resources:{cpus:2,memory_mb:512,gpus:1}});
 f.task.roadmap.inputs=['control'];f.task.roadmap.steps[0].tool='gpumd.md';
 f.worker.connection.health.local_compute_schema=1;
 let scope;
 f.worker.request=async(method,route,data)=>{
  if(route==='/api/environments')return [{id:'env'},{id:'per-node'}];
  if(route==='/api/projects'){assert.equal(method,'POST');scope=data;return {...scope,revision:0};}
  return requests(method,route,data);
 };
 await f.controller.preview(f.request);
 assert.equal(f.calls.at(-1).body.target.project_id,scope.id);
 assert.deepEqual(scope.policy.local_compute,{purpose:'compute',cpus:2,memory_mb:512});
});

test('retrying the original preflight requires a fresh explicit receipt and human confirmation',async()=>{
 const f=fixture();
 f.hooks.retryReceipt='b'.repeat(64);
 const review=await f.controller.preview(f.request);
 assert.equal(review.retry_receipt,f.hooks.retryReceipt);
 await assert.rejects(f.controller.confirm({...f.approval,retryReceipt:'c'.repeat(64)},{}),/回执已变化/);
 assert.equal(f.calls.some(item=>item.route.endsWith('/confirm')),false);
 f.hooks.confirm=()=>false;
 assert.equal(await f.controller.confirm({...f.approval,retryReceipt:review.retry_receipt},{}),null);
 f.hooks.confirm=()=>true;
 await f.controller.confirm({...f.approval,retryReceipt:review.retry_receipt},{});
 assert.equal(f.calls.at(-1).body.retry_receipt,f.hooks.retryReceipt);
});

test('new graph definitions require an advertised worker capability while old snapshots remain readable',async()=>{
 const f=fixture();f.task.roadmap.steps[0].depends_on=['readiness'];
 f.task.roadmap.steps.push({id:'readiness',tool:'installation.check'});
 await assert.rejects(f.controller.preview(f.request),/尚不支持步骤依赖/);
 assert(f.calls.every(call=>!call.route.endsWith('/preview')));
 assert.equal((await f.controller.snapshot({taskId:'task',executionId:f.state.id})).snapshot_sha256,f.state.snapshot_sha256);
 f.worker.connection.health.roadmap_definition_schema=2;
 await f.controller.preview(f.request);
 assert.deepEqual(f.calls.at(-1).body.roadmap.steps[0].depends_on,['readiness']);
});

test('a private tool roadmap uses the original registered workspace of the same conversation and rejects a switch before dispatch',async()=>{
 const f=sshFixture(),request=f.worker.request;
 f.task.roadmap.inputs=['control'];f.task.roadmap.steps[0].tool='private.demo';
 Object.assign(f.task.deployment.config,{projectId:'',directoryName:'workflow',resources:{cpus:1,gpus:0,memory_mb:512,queue:'short'}});
 f.hooks.toolTarget={workspaceId:'original-workspace',resourceId:'ssh:saved-profile'};
 let project;
 f.worker.request=async(method,route,data)=>{
  if(route==='/api/clusters')return [{id:'slurm',version:1}];
  if(route==='/api/projects'){assert.equal(method,'POST');project=data;return {...data,revision:0};}
  return request(method,route,data);
 };
 await f.controller.preview(f.request);
 assert.equal(project.conversation_scope.workspaceId,'original-workspace');
 assert.equal(project.conversation_scope.resourceId,'ssh:saved-profile');
 f.hooks.confirm=()=>{f.hooks.toolTarget={...f.hooks.toolTarget,workspaceId:'replacement'};return true;};
 await assert.rejects(f.controller.confirm(f.approval,{}),/工作区已修改/);
 assert.equal(f.calls.filter(call=>call.route.endsWith('/confirm')).length,0);
});

test('an existing SSH session directory satisfies the draft workspace step and is frozen at approval',async()=>{
 const f=sshFixture(),receipt={workspace_id:'original-workspace',path:'/fixture/AIMatterLab/workfile/2026-11-20/task-1'};
 f.task.workspaceChoice='pending';
 await assert.rejects(f.controller.preview(f.request),/选择此流程的工作区/);
 f.hooks.sessionWorkspace=task=>{assert.equal(task.threadId,f.owner.threadId);return receipt;};
 f.hooks.allocateWorkspace=async()=>assert.fail('Preview cannot allocate or claim a directory');
 const review=await f.controller.preview(f.request);
 assert.deepEqual(f.calls.at(-1).body.workspace,{choice:'session',id:receipt.workspace_id,root:receipt.path});
 f.hooks.confirm=()=>false;
 assert.equal(await f.controller.confirm(f.approval,{}),null);
 f.hooks.confirm=()=>true;
 f.hooks.allocateWorkspace=async()=>({...receipt,path:'/fixture/AIMatterLab/workfile/2026-11-21/task-1'});
 await assert.rejects(f.controller.confirm(f.approval,{}),/ssh_workspace_changed/);
 assert.equal(f.calls.filter(({route})=>route.endsWith('/confirm')).length,0);
 f.hooks.allocateWorkspace=async({requestId})=>{assert.equal(requestId,review.snapshot_sha256);return receipt;};
 assert.deepEqual(await f.controller.confirm(f.approval,{}),f.state);
 assert.deepEqual(f.calls.at(-1).body.workspace_receipt,receipt);
});
for(const [label,change] of Object.entries({
 'parameter edit':f=>{f.task.parameters.files=['/input/new'];},'draft revision':f=>f.task.parameterRevision++,
 'registration change':f=>f.task.deployment.config.targetId='different','conversation switch':f=>f.owner.threadId='elsewhere',
 'worker restart':f=>f.worker.connectionEpoch++,'replacement of original worker':f=>f.worker.identity.root='/elsewhere',
 'workspace replacement':f=>{f.task.workspace={id:'new',root:'/other'};},'changed original request':f=>f.task.request='another request'
}))test('a '+label+' while the native dialog is open prevents execution',async()=>{
 const f=fixture();f.hooks.confirm=()=>{change(f);return true;};
 await assert.rejects(f.controller.confirm(f.approval,{}));assert(!f.calls.some(c=>c.route.endsWith('/confirm')));assert.equal(f.index.size,0);
});
test('cancel, a different worker review and an invalid per-invocation selection cannot release work',async()=>{
 const f=fixture();f.hooks.confirm=()=>false;assert.equal(await f.controller.confirm(f.approval,{}),null);
 f.hooks.preview=()=>'b'.repeat(64);f.hooks.confirm=()=>assert.fail('stale confirmation');
 await assert.rejects(f.controller.confirm(f.approval,{}));await assert.rejects(f.controller.preview({...f.request,environments:{other:'env'}}));
 assert(!f.calls.some(c=>c.route.endsWith('/confirm')));assert.equal(f.index.size,0);
});
test('readback is scoped to the owner and the renderer has no generic graph authority',async()=>{
 const f=fixture();f.hooks.states=()=>[{...f.state,task_id:'other'}];
 await assert.rejects(f.controller.list({taskId:'task'}));assert.equal(f.index.size,0);
 assert.equal((await f.controller.snapshot({taskId:'task',executionId:f.state.id})).snapshot_sha256,f.state.snapshot_sha256);
 await assert.rejects(f.controller.snapshot({taskId:'task',executionId:'b'.repeat(64)}));
 for(const action of ['preview','confirm','status','list','snapshot']){
  const route='/api/workflow/roadmap/'+action;assertWorkerRoute('POST',route);
  assert.throws(()=>assertRendererWorkerRoute('POST',route));
 }
 await assert.rejects(f.controller.confirm({...f.approval,command:['python']},{}));
});

test('updating the foreground SSH runtime preserves confirmed graph and snapshot observation in its original chat',async()=>{
 const f=sshFixture(),ref={taskId:'task',executionId:f.state.id};
 await f.controller.confirm(f.approval,{});
 const stored=f.index.get(f.state.id);
 f.connect(f.upgraded);f.calls.length=0;f.state.status='passed';
 assert.deepEqual(await f.controller.list({taskId:'task'}),[f.state]);
 assert.equal((await f.controller.snapshot(ref)).snapshot_sha256,f.state.snapshot_sha256);
 assert.deepEqual(f.index.get(f.state.id),{...stored,observation:{...stored.observation,status:'passed',observed_at:f.index.get(f.state.id).observation.observed_at}});
 assert.deepEqual(f.task.deployment.workerBinding,f.original);
 await assert.rejects(f.controller.preview(f.request),/来源不同/);
 await assert.rejects(f.controller.confirm(f.approval,{}),/来源不同/);
 assert.deepEqual(f.calls.map(({route})=>route),['/api/health','/api/health','/api/workflow/roadmap/list','/api/health','/api/health','/api/workflow/roadmap/snapshot']);
});

test('a hosted replacement observes only the original SSH storage, even without a foreground connection',async()=>{
 const f=sshFixture(),ref={taskId:'task',executionId:f.state.id};
 await f.controller.confirm(f.approval,{});
 f.worker.connection=null;f.calls.length=0;
 const calls=[],source={kind:'ssh',binding:f.upgraded,health:f.health(f.upgraded),async request(method,route,body,{beforeDispatch}){
  beforeDispatch(this.health);calls.push({method,route,body});
  return route.endsWith('/list')?[f.state]:{snapshot_sha256:f.state.snapshot_sha256,snapshot:{task_id:f.task.id}};
 }};
 f.hooks.sources=()=>[{...source,binding:{...f.upgraded,profileVersion:f.upgraded.profileVersion+1},request:()=>assert.fail('changed saved profile')},source];
 assert.deepEqual(await f.controller.list({taskId:'task'}),[f.state]);
 assert.equal((await f.controller.snapshot(ref)).snapshot_sha256,f.state.snapshot_sha256);
 assert.deepEqual(f.index.get(f.state.id).worker_binding,f.original);
 assert.equal(f.index.get(f.state.id).confirmed_at,1);
 assert.deepEqual(calls,[{method:'POST',route:'/api/workflow/roadmap/list',body:{task_id:'task'}},
  {method:'POST',route:'/api/workflow/roadmap/snapshot',body:{task_id:'task',execution_id:f.state.id}}]);
 assert.deepEqual(f.calls,[]);
 f.hooks.sources=()=>[{...source,health:{...source.health,hostIdentity:{...source.health.hostIdentity,uid:9}}}];
 await assert.rejects(f.controller.list({taskId:'task'}),/来源尚未核对/);
 assert.equal(calls.length,2);
});

test('a verified original SSH receipt carries its format through a matching runtime update only',async()=>{
 const f=sshFixture(),snapshot={taskId:'task',executionId:f.state.id};
 f.worker.connection.health.job_record_schema=2;
 await f.controller.confirm(f.approval,{});
 const original=f.index.get(f.state.id);assert.equal(original.job_record_schema,2);
 f.connect(f.upgraded);f.worker.connection.health.job_record_schema=2;
 assert.equal((await f.controller.snapshot(snapshot)).snapshot_sha256,f.state.snapshot_sha256);
 assert.deepEqual(await f.controller.list({taskId:'task'}),[f.state]);
 const before=structuredClone(f.index.get(f.state.id));
 const request=f.worker.request;
 f.worker.request=async(...args)=>{
  const result=await request(...args);
  return args[1]==='/api/health'?{...result,job_record_schema:3}:result;
 };
 f.calls.length=0;
 await assert.rejects(f.controller.list({taskId:'task'}),/作业记录格式/);
 await assert.rejects(f.controller.snapshot(snapshot),/作业记录格式/);
 assert(f.calls.every(call=>call.route==='/api/health'));
 assert.deepEqual(f.index.get(f.state.id),before);
 f.task.deployment.workerBinding=structuredClone(f.upgraded);
 await assert.rejects(f.controller.snapshot(snapshot),/作业记录格式/);
 assert.deepEqual(f.index.get(f.state.id),before);
});

test('cross-runtime discovery cannot assign new-format rows to a legacy task without matching original receipts',async()=>{
 const f=sshFixture(),snapshot={taskId:'task',executionId:f.state.id};
 f.connect(f.upgraded);f.worker.connection.health.job_record_schema=2;
 await assert.rejects(f.controller.list({taskId:'task'}),/作业记录格式/);
 await assert.rejects(f.controller.snapshot(snapshot),/作业记录格式/);
 assert.equal(f.index.size,0);
 f.worker.connection.health.job_record_schema=1;
 await f.controller.list({taskId:'task'});
 const old=f.index.get(f.state.id);delete old.job_record_schema;
 f.worker.connection.health.job_record_schema=2;
 await assert.rejects(f.controller.list({taskId:'task'}),/作业记录格式/);
 await assert.rejects(f.controller.snapshot(snapshot),/作业记录格式/);
 f.worker.connection.health.job_record_schema=1;
 assert.equal((await f.controller.snapshot(snapshot)).snapshot_sha256,f.state.snapshot_sha256);
 assert.equal(Object.hasOwn(old,'job_record_schema'),false);
});

test('hosted SSH format checks use live pre-dispatch health and refuse unindexed incompatible rows before saving a batch',async()=>{
 const f=sshFixture(),snapshot={taskId:'task',executionId:f.state.id};
 f.worker.connection.health.job_record_schema=2;
 await f.controller.confirm(f.approval,{});
 const before=structuredClone(f.index.get(f.state.id));f.worker.connection=null;
 const same={...f.health(f.upgraded),job_record_schema:2},fresh={...same,job_record_schema:3};
 let calls=0;
 const otherHash='b'.repeat(64),other={...f.state,id:createHash('sha256').update(JSON.stringify(['task',otherHash])).digest('hex'),snapshot_sha256:otherHash};
 f.hooks.sources=()=>[{kind:'ssh',binding:f.upgraded,health:same,async request(_method,route,_body,{beforeDispatch}){
  beforeDispatch(fresh);calls++;
  return route.endsWith('/list')?[{...f.state,status:'passed'},other]:{snapshot_sha256:f.state.snapshot_sha256,snapshot:{task_id:'task'}};
 }}];
 await assert.rejects(f.controller.list({taskId:'task'}),/作业记录格式/);
 await assert.rejects(f.controller.snapshot(snapshot),/作业记录格式/);
 assert.equal(calls,0);
 fresh.job_record_schema=2;
 await assert.rejects(f.controller.list({taskId:'task'}),/作业记录格式/);
 assert.equal(calls,1);assert.equal(f.index.size,1);assert.deepEqual(f.index.get(f.state.id),before);
 assert.equal((await f.controller.snapshot(snapshot)).snapshot_sha256,f.state.snapshot_sha256);
});

test('original graph readback checks original profile, host, UID and data root separately',async()=>{
 const f=sshFixture();
 const changes=[{profileId:'other-profile'},{profileVersion:4},{root:'/other'},
  ...Object.entries({hostname:'other',uid:1002,machineId:'other-machine'}).map(([key,value])=>({hostIdentity:{...f.original.hostIdentity,[key]:value}}))];
 for(const change of changes){
  f.connect({...f.upgraded,...change});
  await assert.rejects(f.controller.list({taskId:'task'}),/来源不同/);
  await assert.rejects(f.controller.snapshot({taskId:'task',executionId:f.state.id}),/来源不同/);
 }
 assert.deepEqual(f.calls,[]);
 assert.equal(f.index.size,0);
});

test('a selection change before hosted dispatch or during readback prevents the old response from reaching another chat',async()=>{
 for(const stage of ['before','after']){
  const f=sshFixture(),health=f.health(f.upgraded);f.worker.connection=null;
  const requests=[],dispatched=[];
  f.index.set(f.state.id,{id:f.state.id,task_id:f.task.id,worker_binding:f.original,snapshot_sha256:f.state.snapshot_sha256,confirmed_at:f.state.confirmed_at});
  const before=structuredClone([...f.index]);
  f.index.set=()=>assert.fail('an old owner must not publish or write back a receipt');
  const switchOwner=()=>{f.owner.serial++;f.owner.threadId='different-chat';};
  f.hooks.sources=()=>[{kind:'ssh',binding:f.upgraded,health,async request(method,route,body,{beforeDispatch}){
   const call={method,route,body};requests.push(call);
   if(stage==='before')switchOwner();
   beforeDispatch(health);dispatched.push(call);
   if(stage==='after')switchOwner();
   return [{...f.state,initial_private_versions:{input:'private-to-original-chat'}}];
  }}];
  await assert.rejects(f.controller.list({taskId:f.task.id}),{message:'此流程的原会话已变化。'});
  const expected={method:'POST',route:'/api/workflow/roadmap/list',body:{task_id:f.task.id}};
  assert.deepEqual(requests,[expected]);assert.deepEqual(dispatched,stage==='before'?[]:[expected]);
  assert.deepEqual(f.calls,[]);assert.deepEqual([...f.index],before);
 }
});
