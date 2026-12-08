import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createManagedComputeResources} from '../../backend/main/compute/managed-compute-resources.mjs';
import {createConversationActivity} from '../../backend/main/compute/conversation-activity.mjs';
import {managedProjectAccess} from '../../backend/main/compute/managed-project-access.mjs';
import {resourceFingerprint} from '../../backend/main/compute/managed-compute-aliases.mjs';
import {createQueueBilling,billingResource} from '../../backend/main/compute/queue-billing.mjs';
import {createManagedComputeTools} from '../../agent/tools/managed-compute-tools.mjs';
import {toolFailure,toolValueResult} from '../../agent/tools/tool-failure.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

function fixture(t,{serviceReady=true,selectionCatalog,resourceOptions,toolOptions}={}) {
 const profiles=new Map(),states=new Map(),shells=new Map(),store=new Map(),calls=[],shellRequests=[],cancelled=new Set(),control={};
 let generation=0;
 const access=managedProjectAccess({catalog:{get:(k,id)=>store.get(id),put:(k,id,row)=>store.set(id,row),list:()=>[...store.values()]}});
 const jobService=async resource=>{
  if(!serviceReady)throw Error('ssh_service_registration_required');
  const serviceGeneration='fixture-service-'+(++generation),cluster={id:'scheduler-'+resource.profileId,version:1,transport_kind:'ssh-service-local'};
  const binding={root:'/fixture/worker',hostIdentity:{hostname:'fixture.invalid',uid:1000,machineId:'fixture'}};
  return {id:'source-'+resource.profileId,generation:serviceGeneration,binding,health:{...control.health},schedulerInspection:true,
   async verify(){await control.verify?.(serviceGeneration);},
   async forward(method,target,body,mcp,timeout,check){
    check?.(control.health);calls.push(target);
    const overridden=await control.workerRoute?.(target,body,method);
    if(overridden!==undefined)return {status:200,data:overridden};
    const workerProject=control.workerProjects?.[resource.profileId];
    if(target==='/api/projects')return control.projectCatalog?await control.projectCatalog(cluster):
     {status:200,data:workerProject?[{id:workerProject,policy:{clusters:[cluster.id]}}]:[]};
    if(target==='/api/clusters')return control.clusterCatalog??{status:200,data:[{id:'ordinary-ssh-cluster',version:1},cluster]};
    if(target==='/api/cluster/profile')return control.clusterProfile??{status:200,data:{...cluster,service_binding:{root:binding.root,...binding.hostIdentity}}};
    assert.deepEqual([method,target,body,mcp,timeout],['POST','/api/ssh-service/inspect-scheduler',{},false,15000]);
    return {status:200,data:{status:'observed',observed_at:100,automatic_retry:false,observations:[
     {scheduler:'slurm',status:'observed',queues:[{name:'fixture-only',default:true,availability:'up',node_count:1,node_state:'idle',gres:'gpu:1'}]},
     {scheduler:'lsf',status:'not_found',queues:[]}
    ]}};
   }};
 };
 const manager=createManagedComputeResources({selectionCatalog,
  terminal:{connections:{state:async({connectionId})=>states.get(connectionId),async managedShell(op,ref) {
   calls.push(op);shellRequests.push({op,ref});
   await control.shell?.(op,ref);
   if(op==='open'){
    if(cancelled.has(ref.leaseId))throw Error('ssh_connection_changed');
    shells.set(ref.leaseId,{sessionId:randomUUID(),alive:true,ownerEpoch:1,expiresAt:Date.now()+60000});
   }
   if(op==='close'){cancelled.add(ref.leaseId);shells.delete(ref.leaseId);return {closed:true};}
   return shells.get(ref.leaseId);
  }}},
  profiles:{read:({id})=>profiles.get(id)},authorizeTerminal:access.terminalDecision,
  services:{ssh:jobService,wsl:jobService},...resourceOptions
 });
 t.after(()=>manager.stop());
 const scope={provider:'deepseek',threadId:'chat',taskId:null,projectId:null,checkCurrent:()=>true};
 const gateway=createManagedComputeTools({resources:manager,assertWorkflow:()=>assert.fail('A chat attempted to create or require a workflow'),...toolOptions});
 const speak=(text,owner=scope)=>manager.recordUserTurn({...owner,text,turnId:randomUUID()});
 async function host(id,name,hostname='fixture.invalid') {
  const profile={id,name,version:1,kind:'ssh',host:hostname,port:22,username:'fixture',ssh_client:'ssh'};
  const ref={connectionId:'connection-'+id,profileId:id,profileVersion:1};
  profiles.set(id,profile);states.set(ref.connectionId,{...ref,status:'authenticated',authentication:'verified',capabilities:{multiplex:true}});
  await manager.publish(ref);await manager.refreshService(ref);return 'ssh:'+id;
 }
 async function local(id,name){
  const receipt={profileId:id,profileVersion:1,distribution:'Fixture Linux',root:'/fixture/local',runtime:'/fixture/runtime',port:8767};
  profiles.set(id,{id,name,version:1,kind:'wsl',distribution:receipt.distribution,root:receipt.root,port:receipt.port});
  await manager.publishWsl(receipt);return 'wsl:'+id;
 }
 const setAllowed=(project,id,allowed)=>access.set(project,{kind:'ssh',profileId:id,targetFingerprint:resourceFingerprint(profiles.get(id))},allowed);
 return {manager,gateway,scope,speak,host,local,calls,setAllowed,shellRequests,shells,control};
}

function deferred(){
 let resolve;const promise=new Promise(complete=>{resolve=complete;});return {promise,resolve};
}

test('DeepSeek can inspect queues on the only hosted SSH target in an ordinary chat, even with no worker project',async t=>{
 const f=fixture(t),resource_id=await f.host('a','示例甲');
 for(const projectId of [null,'desktop-project']){
  const scope={...f.scope,threadId:'chat-'+(projectId||'none'),projectId};
  f.speak('读取我的个人skill，看看集群有哪些自有队列空着',scope);
  const inventory=await f.gateway.call('list_compute_resources',{},scope);
  assert.equal(inventory.resources[0].canAcquire,true);
  const lease=await f.gateway.call('acquire_compute_resource',{resource_id},scope);
  assert.equal(lease.status,'acquired');assert(lease.terminal.sessionId);
  const probe=await f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},scope);
  assert.equal(probe.terminal_available,true);
  assert.equal(probe.project_access,projectId?'project_missing':'service_lease_required');
  assert.equal(probe.project_id,projectId??undefined);
  assert.equal(probe.scheduler.observations[0].queues[0].node_state,'idle');
  assert.deepEqual(probe.cluster_ids,[]);
  assert.equal((await f.gateway.call('acquire_compute_resource',{resource_id,alias:'示例甲'},scope)).reused,true);
  await assert.rejects(f.gateway.call('acquire_compute_resource',{profile_id:'b',alias:'示例甲'},scope),/invalid_request/);
 }
 assert.equal(f.calls.filter(call=>call==='open').length,2);
 assert.equal(f.calls.filter(call=>call==='/api/ssh-service/inspect-scheduler').length,2);
});

test('inspect compute service reports project evidence separately from service and queue readiness',async t=>{
 const f=fixture(t),resource_id=await f.host('a','示例甲'),projectId='desktop-project';
 const scope={...f.scope,projectId};
 f.speak('检查示例甲的队列和项目授权',scope);
 await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},scope);
 const catalog=(policy,authoring_only=false)=>({status:200,data:[{id:projectId,authoring_only,policy:{clusters:policy}}]});
 const cases=[
  {reply:{status:401,data:{error:'private credential detail'}},access:'unobserved',reason:'authentication_failed',step:'project_catalog',httpStatus:401},
  {reply:{status:403},access:'unobserved',reason:'request_failed',step:'project_catalog',httpStatus:403},
  {reply:{status:503},access:'unobserved',reason:'request_failed',step:'project_catalog',httpStatus:503},
  {reply:{status:200,data:{}},access:'unobserved',reason:'invalid_receipt',step:'project_catalog',httpStatus:200},
  {reply:Error('private forward detail'),access:'unobserved',reason:'request_failed',step:'project_catalog'},
  {reply:{status:200,data:[{id:'different-project',policy:{clusters:['scheduler-a']}}]},access:'project_missing'},
  {reply:catalog(['scheduler-a'],true),access:'conversation'},
  {reply:catalog(['different-cluster']),access:'not_granted'},
  {reply:catalog(['scheduler-a']),clusterCatalog:{status:503},access:'unobserved',reason:'request_failed',step:'cluster_catalog',httpStatus:503},
  {reply:catalog(['scheduler-a']),clusterProfile:{status:404,data:{error:'private cluster detail'}},access:'unobserved',reason:'request_failed',step:'cluster_profile',httpStatus:404},
  {reply:catalog(['scheduler-a']),access:'authorized'},
 ];
 for(const {reply,clusterCatalog,clusterProfile,access,reason,step,httpStatus} of cases){
  f.control.projectCatalog=()=>{if(reply instanceof Error)throw reply;return reply;};
  Object.assign(f.control,{clusterCatalog,clusterProfile});
  const probe=await f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},scope);
  assert.equal(probe.service_status,'ready');
  assert.equal(probe.project_id,projectId);
  assert.equal(probe.project_access,access);
  assert.equal(probe.project_access_reason,reason);
  assert.equal(probe.project_access_step,step);
  assert.equal(probe.project_access_http_status,httpStatus);
  assert.deepEqual(probe.cluster_ids,['authorized','conversation'].includes(access)?['scheduler-a']:[]);
  assert.equal(probe.scheduler.observations[0].queues[0].node_state,'idle');
  assert.doesNotMatch(JSON.stringify(probe),/private/);
 }
 f.control.projectCatalog=()=>catalog(['scheduler-a'],true);
 assert.deepEqual((await f.manager.resolveService(scope,resource_id)).clusterIds,['scheduler-a']);
});

test('a workflow submit cannot prepare a replacement execution when the selected service lost its draft project',async t=>{
 const f=fixture(t),resource_id=await f.host('a','Fixture cluster');
 const scope={...f.scope,taskId:'hotpp-draft',projectId:'old-draft-project'};
 f.control.projectCatalog=()=>({status:200,data:[{id:scope.projectId,policy:{clusters:['scheduler-a']}}]});
 f.speak('Prepare the saved HotPP training draft on Fixture cluster',scope);
 await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},scope);
 assert.ok((await f.manager.resolveService(scope,resource_id,{newExecution:true})).clusterIds.includes('scheduler-a'));
 f.control.projectCatalog=()=>({status:200,data:[]});
 await assert.rejects(f.manager.resolveService(scope,resource_id,{newExecution:true}),
  error=>error.message==='managed_compute_project_missing'&&error.operationNotStarted===true);
 assert.ok(!f.calls.some(call=>call==='/api/cluster/prepare'||call==='/api/cluster/submit'));
});

test('a chat uses an acquired service for one independently prepared job and keeps its worker identity across retries and other conversations',async t=>{
 const runs=new Map(),projects=new Map(),index=new Map();
 const activity=createConversationActivity({catalog:{get:(kind,id)=>index.get(kind+id),put:(kind,id,value)=>index.set(kind+id,value),list:()=>[...index.values()]}});
 const runProject=(scope,{sourceId,runId})=>activity.runProject(scope,sourceId,runId);
 const f=fixture(t,{resourceOptions:{authorizeRun:(scope,ref)=>!!runProject(scope,ref),runProject,authorizeRunAction:()=>true},
  toolOptions:{assertRunIntent:()=>true,assertRunSource:({scope,...ref})=>runProject(scope,ref)?'cluster-run':null,
   runProject:({scope,...ref})=>runProject(scope,ref),onRunObserved:activity.recordRun}});
 f.control.health={managed_submit_monitor_schema:1,managed_run_action_schema:1,run_action_revision_schema:1};
 const resource_id=await f.host('a','示例甲');
 const scope=f.scope,spec={engine:'gpumd.md',cluster_id:'scheduler-a',inputs:{},resources:{cpus:1},max_seconds:20,idempotency_key:'first'};
 let monitor,submissions=0;
 f.control.workerRoute=(route,body,method)=>{
  if(route==='/api/projects'&&method==='POST'){
   if(projects.has(body.id)&&JSON.stringify(projects.get(body.id))!==JSON.stringify(body))throw Error('The original conversation deployment scope is immutable');
   projects.set(body.id,body);return {...body,revision:0};
  }
  if(route==='/api/cluster/prepare'){
   const {project_id,idempotency_key}=body.spec;
   assert(projects.has(project_id));
   const id=idempotency_key.slice(0,24);
   if(!runs.has(id))runs.set(id,{id,kind:'cluster-run',cluster_id:spec.cluster_id,project_id,status:'draft'});
   return runs.get(id);
  }
  if(route==='/api/cluster/validate')return Object.assign(runs.get(body.run_id),{status:'ready'});
  if(route==='/api/cluster/submit'){submissions++;monitor=body.managed_monitor;return Object.assign(runs.get(body.run_id),{job_id:'39',status:'queued'});}
  if(route==='/api/cluster/status'||route==='/api/cluster/observation')return runs.get(body.run_id);
  if(route==='/api/cluster/cancel')return Object.assign(runs.get(body.run_id),{cancel_requested:true});
  if(route==='/api/cluster/log')return {text:'observed'};
 };
 f.speak('在示例甲提交独立作业');await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},scope);
 const prepare=()=>f.gateway.call('prepare_compute_run',{resource_id,kind:'cluster-run',spec},scope);
 const first=await prepare();assert.deepEqual(await prepare(),first);
 await assert.rejects(f.gateway.call('prepare_compute_run',{resource_id,kind:'cluster-run',spec:{...spec,max_seconds:21}},scope),/immutable/);
 assert.equal(runs.size,1);
 assert.equal(projects.size,1);const [project]=projects.values();
 assert.deepEqual(project.policy.clusters,['scheduler-a']);assert.deepEqual(project.policy.engines,['gpumd.md']);
 assert.equal(project.policy.max_seconds,spec.max_seconds);assert.equal(project.conversation_scope.resourceId,resource_id);
 const ref={resource_id,run_id:first.id};
 assert.equal((await f.gateway.call('validate_compute_run',ref,scope)).status,'ready');
 assert.equal((await f.gateway.call('submit_compute_run',ref,scope)).job_id,'39');
 assert.equal(submissions,1);assert.equal(monitor.scope.projectId,project.id);assert.equal(monitor.scope.threadId,scope.threadId);
 assert.equal((await f.gateway.call('read_compute_run_status',ref,scope)).status,'queued');
 assert.deepEqual(await f.gateway.call('read_compute_run_log',{...ref,name:'console.log'},scope),{text:'observed'});
 const foreign={...scope,threadId:'other-chat'};
 f.speak('在示例甲查作业',foreign);await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},foreign);
 await assert.rejects(f.gateway.call('read_compute_run_status',ref,foreign),/linked to this conversation/);
 assert.equal((await f.gateway.call('cancel_compute_run',ref,scope)).cancel_requested,true);
 await f.manager.release(scope,{resourceId:resource_id});
 await assert.rejects(prepare(),/lease_required/);
 assert.equal(submissions,1);
});

test('project-free paid execution accepts only an explicit target and unchanged user-reviewed terms and limits',async t=>{
 const target={id:'paid-target',queue:'metered',account:'fixture-account',enabled:true,usage_class:'paid',engines:['gpumd.md'],
  limits:{cpus:4,gpus:1,memory_mb:2048,max_seconds:300}};
 const cluster={id:'scheduler-a',version:2,transport_kind:'ssh-service-local',queue_targets:[target]};
 const reviews=[];let decision=false,onReview,run;
 const f=fixture(t,{resourceOptions:{authorizeRun:()=>true,runProject:()=>run?.project_id,authorizeRunAction:()=>true,
  requestPaidQueueApproval:async(_scope,details)=>{reviews.push(details);await onReview?.();return decision;}},
  toolOptions:{schedules:{},runProject:()=>run?.project_id,assertRunSource:()=> 'cluster-run',assertRunIntent:()=>true}});
 f.control.health={managed_submit_monitor_schema:1};
 const resource_id=await f.host('a','示例甲'),writes=[],binding={root:'/fixture/worker',hostname:'fixture.invalid',uid:1000,machineId:'fixture'};
 f.control.workerRoute=(route,data,method)=>{
  if(route==='/api/clusters')return [structuredClone(cluster)];
  if(route==='/api/cluster/profile')return {...structuredClone(cluster),service_binding:binding};
  if(route==='/api/projects'&&method==='POST'){writes.push(data);return {...data,revision:0};}
  if(route==='/api/cluster/prepare')return run={...data.spec,id:'run',status:'ready',queue_profile_version:cluster.version,
   queue_target_snapshot:structuredClone(target),queue_policy_snapshot:writes.at(-1).policy.cluster_queue_policies[cluster.id]};
  if(route==='/api/cluster/observation')return {...run};
  if(route==='/api/cluster/submit')return Object.assign(run,{status:'queued',job_id:'71'});
 };
 const scope=f.scope,spec={engine:'gpumd.md',cluster_id:cluster.id,inputs:{},max_seconds:20,idempotency_key:'paid-1',
  resources:{cpus:2,gpus:0,memory_mb:512}};
 const prepare=()=>f.gateway.call('prepare_compute_run',{resource_id,kind:'cluster-run',spec},scope);
 f.speak('在示例甲提交独立作业');await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},scope);
 await assert.rejects(prepare(),/已授权队列环境/);
 spec.resources.queue_target_id=target.id;
 await assert.rejects(prepare(),/declined/);
 assert.equal(reviews.length,1);
 assert.deepEqual(reviews[0].estimate.unknowns,['rate','expected_seconds']);
 spec.paid_conditions='Fixture account will pay the specified allocation';
 await assert.rejects(prepare(),/declined/);assert.deepEqual(writes,[]);
 assert.equal(reviews[0].account,'fixture-account');assert.equal(reviews[0].limits.max_seconds,20);
 decision=true;onReview=()=>cluster.version++;
 await assert.rejects(prepare(),/configuration changed/);assert.deepEqual(writes,[]);
 onReview=()=>f.manager.release(scope,{resourceId:resource_id});
 await assert.rejects(prepare(),/lease_required/);assert.deepEqual(writes,[]);
 onReview=null;await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},scope);
 assert.equal((await prepare()).id,'run');
 assert.deepEqual(writes[0].policy.cluster_queue_policies[cluster.id].paid.limits,{cpus:2,gpus:0,memory_mb:512,max_seconds:20});
 assert.deepEqual(writes[0].policy.cluster_queue_policies[cluster.id].allowed_target_ids,[target.id]);
 await f.manager.release(scope,{resourceId:resource_id});
 await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},scope);
 const submit=()=>f.gateway.call('submit_compute_run',{resource_id,run_id:'run'},scope);
 decision=false;await assert.rejects(submit(),/declined/);
 assert.equal(f.calls.filter(call=>call.endsWith('/submit')).length,0);
 decision=true;assert.equal((await submit()).job_id,'71');
 assert.equal(f.calls.filter(call=>call.endsWith('/submit')).length,1);
});
test('the chat saves and corrects a queue rate and runtime; an authorized paid job prepares without inventing a user time limit',async t=>{
 const realTarget={id:'paid-target',queue:'metered',account:'fixture-account',enabled:true,usage_class:'paid',engines:['gpumd.md'],
  limits:{cpus:8,gpus:4,memory_mb:8192,max_seconds:28800}};
 const profile={id:'scheduler-a',version:1,transport_kind:'ssh-service-local',queue_targets:[realTarget]};
 const stored=[],asking=[],f=fixture(t,{resourceOptions:{requestPaidQueueApproval:async(_scope,details)=>{asking.push(details);return false;}}});
 const resource_id=await f.host('a','示例甲'),scope=f.scope,base={resource_id,cluster_id:profile.id,queue_target_id:realTarget.id,software:'GPUMD',task_type:'md'};
 f.control.workerRoute=(route,data,method)=>{
  if(route==='/api/clusters')return [profile];
  if(route==='/api/cluster/profile')return {...profile,service_binding:{root:'/fixture/worker',hostname:'fixture.invalid',uid:1000,machineId:'fixture'}};
  if(route==='/api/projects'&&method==='POST')return {...data,revision:0};
  if(route==='/api/cluster/prepare'){stored.push(data.spec);return {id:'fixture-run',project_id:data.spec.project_id,status:'draft'};}
 };
 f.speak('使用示例甲，检查队列');
 await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},scope);
 const read=()=>f.gateway.call('read_queue_billing',{...base,resources:{gpus:2}},scope);
 assert.deepEqual((await read()).estimate.unknowns,['rate','expected_seconds']);
 const quote='单价3元/GPU小时，平均耗时30分钟';f.speak(quote);
 await f.gateway.call('record_queue_billing',{...base,source_text:quote,rate:{amount:3,currency:'CNY',unit:'gpu_hour'},expected_seconds:1800},scope);
 assert.equal((await read()).estimate.amount,3);
 f.speak('单价改为4元/GPU小时');
 await f.gateway.call('record_queue_billing',{...base,source_text:'单价改为4元/GPU小时',rate:{amount:4,currency:'CNY',unit:'gpu_hour'}},scope);
 assert.equal((await read()).estimate.amount,4);
 const raw={engine:'gpumd.md',cluster_id:profile.id,billing_software:'GPUMD',billing_task_type:'md',resources:{queue_target_id:'paid-target',gpus:2},inputs:{},idempotency_key:'one'};
 const prepare=()=>f.gateway.call('prepare_compute_run',{resource_id,kind:'cluster-run',spec:raw},scope);
 f.speak('不计价格，直接提交');
 const result=await prepare();assert.equal(asking.length,0);assert.equal(result.billing.estimate.amount,4);
 assert.equal(result.billing.authorization.mode,'ignore_cost');assert.equal(result.billing.user_max_seconds,null);
 assert.equal(result.billing.site_max_seconds,28800);assert.equal(stored[0].max_seconds,null);
 f.speak('不计费用直接提交，最长运行2小时');raw.idempotency_key='two';
 const limited=await prepare();assert.equal(limited.billing.user_max_seconds,7200);assert.equal(stored[1].max_seconds,7200);
 const other={...scope,threadId:'another-chat'};f.speak('使用示例甲，检查队列',other);
 await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},other);
 assert.equal((await f.gateway.call('read_queue_billing',{...base,resources:{gpus:2}},other)).estimate.amount,4);
 await assert.rejects(f.gateway.call('prepare_compute_run',{resource_id,kind:'cluster-run',spec:raw},other),/declined/);
 assert.equal(asking.length,1);assert.equal(stored.length,2);
});

test('a delegated project-free wake uses an empty worker policy and loses access when the service lease ends',async t=>{
 let project,saved;
 const schedules={snapshot:()=>({sources:saved?[{id:saved.sourceId,schedules:[saved]}]:[]}),
  upsert:(value,operation)=>operation.request('POST','/api/managed-schedules/upsert',value)};
 const f=fixture(t,{toolOptions:{schedules,assertScheduleIntent:()=> 'wake-request'}});
 f.control.health={managed_schedule_schema:1};
 const resource_id=await f.host('a','示例甲');
 f.control.workerRoute=(route,data,method)=>{
  if(route==='/api/projects'&&method==='POST'){project=data;return {...project,revision:0};}
  if(route==='/api/managed-schedules/upsert'){saved={...data,id:'wake',status:'scheduled'};return saved;}
 };
 f.speak('使用示例甲，定时提醒我检查作业');await f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},f.scope);
 const plan=await f.gateway.call('attach_task_schedule',{resource_id,kind:'wake_agent',wake_text:'查看进度',mutation_id:'wake1',interval_seconds:300,max_runs:2},f.scope);
 assert.equal(plan.scope.projectId,project.id);
 assert.deepEqual(project.policy.engines,[]);assert.deepEqual(project.policy.clusters,[]);assert.deepEqual(project.policy.environments,[]);
 assert.equal((await f.gateway.call('list_task_schedules',{resource_id},f.scope)).schedules.length,1);
 assert.equal(await f.manager.eligibleForWake(f.scope,'source-a'),true);
 await f.manager.release(f.scope,{resourceId:resource_id});
 assert.equal(await f.manager.eligibleForWake(f.scope,'source-a'),false);
});

test('checking a compute environment offers its sole candidate and a confirmed selection permits one terminal acquisition',async t=>{
 const f=fixture(t),resource_id=await f.host('primary','实验室');
 f.speak('检查我的计算环境');
 await f.gateway.call('list_compute_resources',{},f.scope);
 const acquire=()=>f.gateway.call('acquire_compute_resource',{resource_id,access:'terminal'},f.scope);
 const receipt=await acquire();
 assert.equal(receipt.status,'choice_required');assert.deepEqual(receipt.candidates.map(c=>c.resourceId),[resource_id]);
 assert.deepEqual(await acquire(),receipt);
 assert.equal(f.shellRequests.length,0);
 const confirm=f.manager.bindComputeChoice(f.scope,[resource_id]);
 assert.equal(confirm({resourceId:resource_id}),resource_id);
 assert((await acquire()).terminal.sessionId);
 assert.equal((await acquire()).reused,true);
 assert.equal(f.shellRequests.filter(call=>call.op==='open').length,1);
});

test('382181f4: the compute picker omits each resource explicitly excluded in the current chat',async t=>{
 const f=fixture(t);
 const resources=await Promise.all(['计算甲','计算乙','计算丙'].map(async (name,index)=>({name,id:await f.host('picker-'+index,name)})));
 return checkGenerated(async ({index,pick})=>{
  const excluded=pick(resources);
  const scope={...f.scope,threadId:'picker-'+index};
  const access=pick(['terminal','service']);
  f.speak('请查看集群队列。不要使用「'+excluded.name+'」',scope);
  await f.gateway.call('list_compute_resources',{},scope);
  const acquire=()=>f.gateway.call('acquire_compute_resource',{alias:'cluster',access},scope);
  const receipt=await acquire();
  assert.equal(receipt.status,'choice_required');
  assert.deepEqual(receipt.candidates.map(candidate=>candidate.resourceId).sort(),resources.filter(row=>row!==excluded).map(row=>row.id).sort());
  assert.deepEqual(await acquire(),receipt);
  assert.equal(f.shellRequests.length,0);
  assert.equal(f.calls.length,0);
 });
});

test('ordinary dialog answers bind the displayed name and ID to the inventory from the same turn',async t=>{
 const f=fixture(t),a=await f.host('primary','训练机'),b=await f.host('other','备用机');
 const yes='使用「训练机」('+a+')',no='先不连，只看扫描方案';
 const question={question:'扫描目录需要集群的终端，确认使用它吗？',labels:[yes,no,'使用「训练机」('+b+')','不要使用「备用机」('+b+')']};
 const scope=f.scope;
 f.speak('整理我的计算目录');
 assert.equal(f.manager.bindResourceQuestion(scope,question),null);
 await f.gateway.call('list_compute_resources',{},scope);
 const confirm=f.manager.bindResourceQuestion(scope,question);
 for(const label of question.labels.slice(1))assert.equal(confirm(label),null);
 assert.equal(confirm('使用另一个资源'),null);
 assert.equal(f.manager.bindResourceQuestion(scope,{question:'要排除哪个集群？',labels:[yes]}),null);
 assert.equal(f.manager.capture(scope.provider,scope.threadId).resources.length,0);
 assert.equal(confirm(yes),a);assert.equal(f.shells.size,0);
 const lease=await f.gateway.call('acquire_compute_resource',{resource_id:a,access:'terminal'},scope);
 assert.equal(lease.resource.resourceId,a);assert(lease.terminal.sessionId);
 assert.equal((await f.gateway.call('acquire_compute_resource',{resource_id:b,access:'terminal'},scope)).retry.resource_id,a);
 assert.equal(f.shells.size,1);
});

test('an ordinary dialog cannot release an excluded, replaced, revoked, ambiguous or foreign target',async t=>{
 const f=fixture(t),id=await f.host('primary','甲');
 const labels=['Use “甲” ('+id+')','只看方案'],question={question:'Which cluster should be used?',labels};
 const scope={...f.scope,projectId:'project'};
 async function offer(text='扫描我集群的目录'){
  f.speak(text,scope);await f.gateway.call('list_compute_resources',{},scope);return f.manager.bindResourceQuestion(scope,question);
 }
 let confirm=await offer('不要使用甲');assert.equal(confirm(labels[0]),null);
 confirm=await offer();f.speak('新的问题',scope);assert.equal(confirm(labels[0]),null);
 confirm=await offer();await f.manager.revokeConnection({connectionId:'connection-primary'});await f.host('primary','甲','changed.invalid');
 assert.equal(confirm(labels[0]),null);
 confirm=await offer();f.setAllowed('project','primary',false);
 assert.equal(confirm(labels[0]),id);
 await assert.rejects(f.gateway.call('acquire_compute_resource',{resource_id:id,access:'terminal'},scope),/project_grant_required/);
 const other={...scope,threadId:'different'};f.speak('你好',other);
 await assert.rejects(f.gateway.call('acquire_compute_resource',{resource_id:id,access:'terminal'},other),/instruction_required/);
 await f.host('second','甲');await offer();
 assert.equal(f.manager.bindResourceQuestion(scope,{question:'选择哪个集群？',labels:['甲','暂不连接']}),null);
 assert.equal(f.shellRequests.length,0);
});

test('the trusted resource picker settles a current conversation choice and preserves the acquisition checks',async t=>{
 const f=fixture(t),a=await f.host('a','示例甲'),b=await f.host('b','示例乙');
 const acquire=args=>f.gateway.call('acquire_compute_resource',args,f.scope);
 f.speak('探测一下实验集群');
 const receipt=await acquire({alias:'实验集群',access:'service'});assert.equal(receipt.status,'choice_required');
 const offered=receipt.candidates.map(resource=>resource.resourceId);assert.deepEqual(offered,[a,b]);
 const confirm=f.manager.bindComputeChoice(f.scope,offered);
 assert.equal(f.manager.bindComputeChoice(f.scope,[a])({resourceId:b}),null);
 assert.equal(confirm({custom:'先解释两种方案'}),null);
 assert.throws(()=>f.manager.bindComputeChoice({...f.scope,projectId:'different-project'},offered),/turn_changed/);
 assert.throws(()=>f.manager.bindComputeChoice({...f.scope,threadId:'other-chat'},offered),/turn_changed/);
 assert.equal(f.manager.capture(f.scope.provider,f.scope.threadId).resources.length,0);
 assert.equal(confirm({custom:'就是示例乙'}),b);
 assert.equal(confirm({resourceId:a}),null);
 assert.deepEqual((await acquire({resource_id:a,access:'service'})).retry,{resource_id:b,access:'service'});
 assert.equal((await acquire({resource_id:b,access:'service'})).status,'acquired');
 assert.equal((await f.gateway.call('inspect_compute_service',{resource_id:b,probe_scheduler:true},f.scope)).scheduler.observations[0].status,'observed');
 assert.deepEqual(f.manager.capture(f.scope.provider,f.scope.threadId).resources.map(resource=>resource.resourceId),[b]);
 f.speak('检查一下计算环境');
 assert.throws(()=>confirm({resourceId:b}),/turn_changed/);
});

test('normal conversational affirmation resolves the exact previous resource choice without lending its terminal to another chat',async t=>{
 const f=fixture(t),resource_id=await f.host('a','示例甲');await f.host('b','示例乙');
 f.speak('帮我看看集群有哪些空闲队列');
 const choice=await f.gateway.call('acquire_compute_resource',{resource_id},f.scope);
 assert.equal(choice.status,'choice_required');assert.equal(choice.candidates.length,2);assert(!f.calls.includes('open'));
 f.speak('是示例甲');
 const acquired=await f.gateway.call('acquire_compute_resource',{alias:'示例甲'},f.scope);
 assert.equal(acquired.resource.resourceId,resource_id);
 const other={...f.scope,threadId:'unrelated'};
 await assert.rejects(f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},other),error=>{
  const reply=JSON.parse(toolFailure(error,{dispatched:true}).content[0].text);
  return reply.code==='resource_lease_required'&&reply.operation_state==='not_started';
 });
 f.speak('不要查看示例乙的队列',other);
 await assert.rejects(f.gateway.call('acquire_compute_resource',{alias:'示例乙'},other),/instruction_required/);
 assert.equal(f.calls.filter(call=>call==='open').length,1);
});

test('a uniquely named hosted service can be acquired on the first human turn with any public selector',async t=>{
 const f=fixture(t),resource_id=await f.host('a','甲');await f.host('b','乙');
 for(const [phrase,selector] of [['就是甲',{resource_id}],['甲',{profile_id:'a'}],['我指的是「甲」，查一下它的队列',{alias:'甲'}],['用甲查队列',{resource_id}]]){
  const scope={...f.scope,threadId:randomUUID()};
  f.speak(phrase,scope);
  const result=await f.gateway.call('acquire_compute_resource',{...selector,access:'service'},scope);
  assert.equal(result.status,'acquired');assert.equal(result.resource.resourceId,resource_id);
  assert.equal(result.terminal,undefined);
  const probe=await f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},scope);
  assert.equal(probe.scheduler.observations[0].queues[0].name,'fixture-only');
 }
 assert.equal(f.shellRequests.length,0);
});

test('a generic queue observation selects the only eligible SSH service and offers multiple eligible clusters in chat',async t=>{
 const f=fixture(t),one=await f.host('a','甲');
 f.speak('探测一下集群队列，我的自有队列哪些空卡？');
 assert.equal((await f.gateway.call('acquire_compute_resource',{resource_id:one,access:'service'},f.scope)).status,'acquired');
 const two=await f.host('b','乙'),other={...f.scope,threadId:'new'};
 f.speak('探测一下集群队列，我的自有队列哪些空卡？',other);
 const options=await f.gateway.call('acquire_compute_resource',{resource_id:one,access:'service'},other);
 assert.equal(options.status,'choice_required');assert.equal(options.candidates.length,2);
 f.speak('就是乙',other);const wrong=await f.gateway.call('acquire_compute_resource',{resource_id:one,access:'service'},other);
 assert.equal(wrong.status,'target_selected');assert.deepEqual(wrong.retry,{resource_id:two,access:'service'});
 assert.equal((await f.gateway.call('acquire_compute_resource',wrong.retry,other)).resource.resourceId,two);
});

test('duplicate names require a chat ID, and a longer registered name wins over its prefix',async t=>{
 const f=fixture(t),one=await f.host('a','甲'),two=await f.host('b','甲'),long=await f.host('c','甲集群');
 const call=(id,scope=f.scope)=>f.gateway.call('acquire_compute_resource',{resource_id:id,access:'service'},scope);
 f.speak('就是甲');const choice=await call(one);
 assert.equal(choice.status,'choice_required');assert.deepEqual(choice.candidates.map(x=>x.resourceId),[one,two]);
 f.speak(two);assert.equal((await call(two)).resource.resourceId,two);
 const scope={...f.scope,threadId:'long-target'};
 f.speak('请使用甲集群',scope);assert.deepEqual((await call(one,scope)).retry,{resource_id:long,access:'service'});
 assert.equal((await call(long,scope)).resource.resourceId,long);
});

test('a direct chat designation survives a follow-up and restart only for that conversation, project and exact hosted target',async t=>{
 const saved=new Map(),selectionCatalog={get:(_,k)=>saved.get(k),put:(_,k,v)=>saved.set(k,structuredClone(v)),remove:(_,k)=>saved.delete(k)};
 const first=fixture(t,{selectionCatalog}),id=await first.host('a','甲');await first.host('b','乙');
 first.speak('就是甲');assert.equal(saved.size,1);
 assert.doesNotMatch(JSON.stringify([...saved.values()]),/就是甲|fixture\.invalid|password/);
 const moved=fixture(t,{selectionCatalog});await moved.host('a','甲','replacement.invalid');
 moved.speak('继续查');
 await assert.rejects(moved.gateway.call('acquire_compute_resource',{resource_id:id,access:'service'},moved.scope),/choice_changed/);
 assert.equal(moved.shellRequests.length,0);
 const second=fixture(t,{selectionCatalog});await second.host('a','甲');await second.host('b','乙');
 const call=(scope)=>second.gateway.call('acquire_compute_resource',{resource_id:id,access:'service'},scope);
 for(const scope of [{...second.scope,projectId:'other'},{...second.scope,threadId:'other'},{...second.scope,provider:'codex'}]){
  second.speak('继续查',scope);await assert.rejects(call(scope),/instruction_required/);
 }
 second.speak('继续查');assert.equal((await call(second.scope)).status,'acquired');
 second.speak('不要再使用甲');await assert.rejects(call(second.scope),/instruction_required/);
 await second.gateway.call('release_compute_resource',{resource_id:id},second.scope);
 second.speak('继续查');await assert.rejects(call(second.scope),/instruction_required/);
});

test('a model clarification after discovery accepts the human reply only in the same project and conversation',async t=>{
 const f=fixture(t);await f.host('a','示例甲');await f.host('b','示例乙');
 f.speak('看看集群的队列');await f.gateway.call('list_compute_resources',{},f.scope);
 const different={...f.scope,projectId:'different'};
 f.speak('就是它',different);
 await assert.rejects(f.gateway.call('acquire_compute_resource',{alias:'示例乙'},different),/instruction_required/);
 f.speak('就是示例乙',different);
 assert.equal((await f.gateway.call('acquire_compute_resource',{alias:'示例乙'},different)).resource.resourceId,'ssh:b');
 await f.gateway.call('release_compute_resource',{resource_id:'ssh:b'},different);
 f.speak('看看集群的队列');await f.gateway.call('list_compute_resources',{},f.scope);
 f.speak('是示例乙');assert.equal((await f.gateway.call('acquire_compute_resource',{alias:'示例乙'},f.scope)).status,'acquired');
});

test('an explicit project refusal revokes ordinary terminal use without changing a different chat’s project access',async t=>{
 const f=fixture(t),resource_id=await f.host('a','示例甲');
 const own={...f.scope,projectId:'project-a'},other={...f.scope,threadId:'peer',projectId:'project-b'};
 const lease=async scope=>{f.speak('请使用示例甲',scope);return (await f.gateway.call('acquire_compute_resource',{resource_id},scope)).terminal;};
 const one=await lease(own),two=await lease(other);
 f.setAllowed(own.projectId,'a',false);
 await assert.rejects(f.gateway.call('read_compute_terminal',{session_id:one.sessionId},own),/project_grant_required/);
 assert.deepEqual((await f.gateway.call('list_compute_terminals',{},own)).sessions,[]);
 assert.equal((await f.gateway.call('list_compute_terminals',{},other)).sessions[0].sessionId,two.sessionId);
 f.setAllowed(own.projectId,'a',true);
 assert.equal((await f.gateway.call('list_compute_terminals',{},own)).sessions[0].sessionId,one.sessionId);
});

test('a confirmed PTY failure advertises the same verified service and still requires an exact service acquisition',async t=>{
 const f=fixture(t),resource_id=await f.host('a','示例甲');
 f.control.shell=op=>{if(op==='open')throw Error('ssh_shell_readiness_timeout');};
 f.speak('使用示例甲查看队列');
 const acquire=args=>f.gateway.call('acquire_compute_resource',args,f.scope);
 const failure=await acquire({resource_id});
 assert.deepEqual({status:failure.status,code:failure.code,leaseStatus:failure.leaseStatus,retry:failure.retry},
  {status:'terminal_unavailable',code:'ssh_shell_readiness_timeout',leaseStatus:'none',retry:{resource_id,access:'service'}});
 assert.deepEqual(JSON.parse(toolValueResult(failure).content[0].text),failure);
 assert.equal(toolValueResult(failure).isError,true);
 assert.deepEqual(f.shellRequests.map(row=>row.op),['open','close']);
 assert.deepEqual(f.shellRequests[0].ref,f.shellRequests[1].ref);
 assert.equal(f.manager.snapshot()[0].terminalAvailable,4);
 await assert.rejects(f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},f.scope),/resource_lease_required/);
 const service=await acquire(failure.retry);
 assert.equal(service.access,'service');assert.equal(Object.hasOwn(service,'terminal'),false);
 assert.deepEqual(f.shellRequests.map(row=>row.op),['open','close']);
 const probe=await f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},f.scope);
 assert.equal(probe.project_access,'conversation');assert.equal(probe.terminal_available,false);
 assert.equal(probe.scheduler.observations[0].queues[0].name,'fixture-only');
 assert.equal(f.calls.includes('/api/projects'),false);
 assert.deepEqual((await f.manager.resolveService(f.scope,resource_id)).clusterIds,['scheduler-a']);
 const foreign={...f.scope,provider:'codex'};
 await assert.rejects(f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},foreign),/resource_lease_required/);
 await assert.rejects(acquire({access:'service'}),/invalid_request/);
 await assert.rejects(acquire({resource_id,access:'legacy-session'}),/invalid_request/);
 assert.doesNotMatch(JSON.stringify({failure,service}),/connection-a|fixture\.invalid|source-a|fixture-service-/);
});

test('a service lease stays usable during a failed upgrade and a deduplicated parallel terminal upgrade',async t=>{
 const f=fixture(t),resource_id=await f.host('a','示例甲');
 f.speak('使用示例甲查看队列');
 const acquire=access=>f.gateway.call('acquire_compute_resource',{resource_id,access},f.scope);
 const inspect=()=>f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},f.scope);
 assert.equal((await acquire('service')).access,'service');
 const assignment=f.manager.consoleEntries().channels[0];
 f.control.shell=op=>{if(op==='open')throw Error('ssh_shell_interaction_required');};
 const failed=await acquire('terminal');
 assert.equal(failed.code,'ssh_shell_interaction_required');assert.equal(failed.leaseStatus,'service_retained');
 assert.equal((await inspect()).terminal_available,false);
 assert.equal(f.manager.consoleEntries().channels[0].leaseId,assignment.leaseId);

 const entered=deferred(),opening=deferred();
 f.control.shell=async op=>{if(op==='open'){entered.resolve();await opening.promise;}};
 const upgrade=acquire('terminal');await entered.promise;
 const duplicate=acquire('terminal');
 assert.equal((await acquire('service')).reused,true);
 assert.equal((await inspect()).terminal_available,false);
 const preparing=f.manager.consoleEntries().channels[0];
 assert.equal(preparing.status,'assigned');assert.equal(preparing.terminalStatus,'preparing');assert.equal(preparing.sessionId,null);
 assert.equal(f.manager.snapshot()[0].terminalAvailable,3);
 opening.resolve();
 const [first,second]=await Promise.all([upgrade,duplicate]);
 assert.equal(first.access,'terminal');assert.equal(first.reused,false);assert.equal(second.reused,true);
 assert.deepEqual(first.terminal,second.terminal);
 assert.deepEqual(f.shellRequests.filter(row=>row.op==='open').map(row=>row.ref.leaseId).length,2);
 assert.notEqual(f.shellRequests[0].ref.leaseId,f.shellRequests[2].ref.leaseId);
 assert.equal(f.manager.consoleEntries().channels[0].leaseId,assignment.leaseId);
 assert.equal(f.manager.consoleEntries().channels[0].serviceContext,true);
 assert.equal((await inspect()).terminal_available,true);
 assert.deepEqual(await f.gateway.call('release_compute_resource',{resource_id},f.scope),{status:'released',resourceId:resource_id,terminalClosed:true});
 await assert.rejects(inspect(),/resource_lease_required/);
 assert.equal(f.shells.size,0);
});

test('unknown terminal close preserves its capacity reservation while the independently verified service is available',async t=>{
 const f=fixture(t),resource_id=await f.host('a','示例甲');
 f.speak('使用示例甲查看队列');
 f.control.shell=op=>{if(op==='open')throw Error('terminal_unavailable');if(op==='close')throw Error('terminal_unavailable');};
 const acquire=access=>f.gateway.call('acquire_compute_resource',{resource_id,access},f.scope);
 const failed=await acquire('terminal');
 assert.equal(failed.leaseStatus,'unknown');assert.deepEqual(failed.retry,{resource_id,access:'service'});
 assert.equal(f.manager.snapshot()[0].terminalAvailable,3);
 assert.equal((await acquire('service')).access,'service');
 assert.equal((await f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},f.scope)).scheduler.status,'observed');
 const channel=f.manager.consoleEntries().channels[0];
 assert.equal(channel.status,'assigned');assert.equal(channel.terminalStatus,'unknown');assert.equal(channel.sessionId,null);
 assert.equal((await acquire('terminal')).leaseStatus,'unknown');
 assert.equal(f.shellRequests.filter(row=>row.op==='open').length,1);
 assert.deepEqual(await f.gateway.call('release_compute_resource',{resource_id},f.scope),{status:'unconfirmed',resourceId:resource_id,terminalClosed:false});
 await assert.rejects(f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},f.scope),/resource_lease_required/);
 assert.equal(f.manager.snapshot()[0].terminalAvailable,3);
 f.control.shell=undefined;await f.manager.sweep();
 assert.deepEqual(f.manager.consoleEntries().channels,[]);
 assert.equal(f.manager.snapshot()[0].terminalAvailable,4);
});

test('a confirmed SSH channel refusal does not announce a service recovery when no worker is ready',async t=>{
 const f=fixture(t,{serviceReady:false}),resource_id=await f.host('a','示例甲');
 f.speak('使用示例甲');f.control.shell=op=>{if(op==='open')throw Error('ssh_channel_refused');};
 const failure=await f.gateway.call('acquire_compute_resource',{resource_id},f.scope);
 assert.equal(failure.code,'ssh_channel_refused');assert.equal(failure.leaseStatus,'none');assert.equal(Object.hasOwn(failure,'retry'),false);
 assert.equal(f.manager.snapshot()[0].terminalAvailable,4);
 assert.equal(f.manager.consoleEntries().channels.length,0);
});

test('a project refusal prevents host-only service observation and release cancels a pending service verification',async t=>{
 const f=fixture(t),resource_id=await f.host('a','示例甲');
 const owner={...f.scope,projectId:'desktop-project'};
 f.speak('使用示例甲查看队列',owner);
 const acquire=()=>f.gateway.call('acquire_compute_resource',{resource_id,access:'service'},owner);
 const inspect=()=>f.gateway.call('inspect_compute_service',{resource_id,probe_scheduler:true},owner);
 f.setAllowed(owner.projectId,'a',false);
 await assert.rejects(acquire(),/project_grant_required/);
 assert.equal(f.calls.includes('/api/ssh-service/inspect-scheduler'),false);
 f.setAllowed(owner.projectId,'a',true);await acquire();
 f.setAllowed(owner.projectId,'a',false);
 await assert.rejects(inspect(),/project_grant_required/);
 await f.gateway.call('release_compute_resource',{resource_id},owner);
 f.setAllowed(owner.projectId,'a',true);
 const entered=deferred(),verify=deferred();
 f.control.verify=()=>{entered.resolve();return verify.promise;};
 const pending=acquire(),rejection=assert.rejects(pending,/resource_lease_changed/);
 await entered.promise;
 assert.equal((await f.gateway.call('release_compute_resource',{resource_id},owner)).status,'not_acquired');
 verify.resolve();await rejection;
 await assert.rejects(inspect(),/resource_lease_required/);
 assert.equal(f.shellRequests.length,0);
});

test('choice candidates follow the requested lane across SSH and WSL, including an independent worker project grant',async t=>{
 const f=fixture(t),allowed=await f.host('a','材料甲'),denied=await f.host('b','材料乙'),local=await f.local('c','仿真机');
 const scope={...f.scope,projectId:'desktop-project'};
 f.setAllowed(scope.projectId,'b',false);f.control.workerProjects={b:scope.projectId};
 const acquire=args=>f.gateway.call('acquire_compute_resource',args,scope);
 f.speak('使用计算机甲',scope);
 assert.deepEqual((await acquire({alias:'计算机甲',access:'service'})).candidates.map(row=>row.resourceId),[allowed,denied,local]);
 assert.deepEqual((await acquire({alias:'计算机甲',access:'terminal'})).candidates.map(row=>row.resourceId),[allowed]);
 f.speak('使用仿真机',scope);
 const unsupported=await acquire({resource_id:local,access:'terminal'});
 assert.equal(unsupported.code,'managed_compute_terminal_not_supported');assert.deepEqual(unsupported.retry,{resource_id:local,access:'service'});
 assert.equal((await acquire(unsupported.retry)).access,'service');
 f.speak('使用材料乙',scope);
 const deniedTerminal=await acquire({resource_id:denied,access:'terminal'});
 assert.equal(deniedTerminal.code,'managed_compute_project_grant_required');
 assert.equal((await acquire(deniedTerminal.retry)).access,'service');
 assert.deepEqual((await f.manager.resolveService(scope,denied)).clusterIds,['scheduler-b']);
 assert.equal(f.shellRequests.length,0);
});

test('controller-attested aliases share price and runtime facts while grants follow the conversation and selected resource',async()=>{
 const billing=createQueueBilling(),scope={provider:'codex',threadId:'owner'};
 const host=id=>({root:'/work/'+id,hostIdentity:{machineId:id,uid:1000}});
 const context=(id,key)=>({resource_id:id,resource_key:billingResource(id,host(id),key),software:'science',task_type:'sample'});
 const review={queue:'paid',profile_version:1,cluster_id:'scheduler',queue_target_id:'q-paid',engines:['science'],limits:{gpus:2}};
 const controller='a'.repeat(64),first=context('login-one',controller),alias=context('login-two',controller);
 const quote='单价2元/GPU小时，平均耗时30分钟';
 billing.note({...scope,text:quote,turnId:'quote'});
 billing.note({...scope,text:'用登录节点一',turnId:'target'});
 billing.record(scope,first,review,{source_text:quote,rate:{amount:2,currency:'CNY',unit:'gpu_hour'},expected_seconds:1800});
 const no=async()=>false;
 billing.note({...scope,text:'本会话可以使用付费队列',turnId:'standing'});
 const before=await billing.authorize(scope,first,review,'job1',no);
 assert.equal(before.estimate.amount,2);
 assert.equal(billing.facts(scope,alias,review).estimate.amount,2);
 assert.equal(billing.facts(scope,context('other',undefined),review).rate,null);
 assert.equal(billing.facts(scope,context('other','b'.repeat(64)),review).rate,null);
 await assert.rejects(billing.authorize(scope,alias,review,'job2',no),/declined/);
 await assert.rejects(billing.authorize({...scope,threadId:'other'},first,review,'job3',no),/declined/);
 billing.note({...scope,text:'不要跑付费队列',turnId:'stop'});
 assert.throws(before.assertCurrent,/withdrew/);
 await assert.rejects(billing.authorize(scope,first,review,'job4',no),/withdrew/);
});
