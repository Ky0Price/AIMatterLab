// Real controllers + SQLite, only in-process original-service fixtures. No service/startup or scheduler.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createToolWorkflowController} from '../../backend/main/workspace/tool-workflows.mjs';
import {createRoadmapController} from '../../backend/main/workspace/roadmap-execution.mjs';
import {roadmapExecutionId} from '../../backend/main/workspace/roadmap-attempts.mjs';
import {createManagedWorkbench} from '../../desktop/platform/managed-workbench.mjs';
import {sshSourceId,wslSourceId} from '../../backend/main/compute/worker-service-version.mjs';
import {recordedStep,workflowRead} from '../helpers/tool-workflows-components.mjs';

const GROUP_INDEX='tool-workflow-index',ROADMAP_INDEX='roadmap-execution-index';
const clone=structuredClone;
function sqlite(t){
 const dir=mkdtempSync(join(tmpdir(),'aimlab-original-history-')),catalog=new Catalog(dir);
 t.after(()=>{catalog.db.close();rmSync(dir,{recursive:true,force:true});});
 return catalog;
}
const rows=catalog=>catalog.db.prepare('SELECT kind,id,data FROM records ORDER BY kind,id').all();
const localSettings=({distribution,root,port})=>({distribution,workerRoot:root,workerPort:port});
const sshHealth=binding=>({name:'gpu-sampling-studio',ssh_service:true,root:binding.root,hostIdentity:binding.hostIdentity,runtime:binding.runtime,runtimeId:binding.runtimeId,roadmap_execution_schema:1,job_record_schema:1});

function groupFixture(catalog,label){
 const workerBinding={distribution:'Fixture',root:'/fixture/'+label,port:8777};
 const task={id:'task',provider:'codex',threadId:'thread',workflowVersion:2,workspaceChoice:'workspace',workspace:{id:'workspace',root:workerBinding.root+'/workspace',workerBinding}};
 const bundle=recordedStep(workflowRead({id:'execution-'+label,workspaceId:'workspace'}));
 bundle.execution.snapshot_sha256=label.repeat(64);
 const {execution,workflow}=bundle,step=execution.steps[0],runId='shared-run';step.run_id=runId;step.review.run_id=runId;workflow.run_ids=[runId];
 const binding={schema_version:1,workflow_id:workflow.id,execution_id:execution.id,step_id:step.id,snapshot_sha256:execution.snapshot_sha256,
  group_id:execution.group.id,group_version:execution.group.version,configuration_id:step.configuration_id,execution_skill_id:step.execution_skill_id,execution_skill_sha256:step.review.execution_skill_sha256};
 catalog.put(GROUP_INDEX,execution.id,{schema_version:1,task_id:task.id,execution_id:execution.id,workflow_id:workflow.id,workspace_id:'workspace',worker_binding:workerBinding,
  target:execution.target,group_id:execution.group.id,group_version:execution.group.version,snapshot_sha256:execution.snapshot_sha256,last_revision:execution.revision,
  step_bindings:execution.steps.map(({id,tool_id,package_version,function_id,configuration_id,execution_skill_id})=>({id,tool_id,package_version,function_id,configuration_id,execution_skill_id}))});
 const calls=[],health={name:'gpu-sampling-studio',root:workerBinding.root,tool_workflow_schema:1};
 const dispatch=(method,route,data)=>{
  calls.push({method,route,data});
  if(route==='/api/health')return health;
  if(route==='/api/run/status'){assert.deepEqual(data,{run_id:runId});return {id:runId,studio_workflow_binding:clone(binding)};}
  if(route==='/api/workflow/read'){assert.deepEqual(data,{execution_id:execution.id});return clone(bundle);}
  assert.fail('Not a read: '+route);
 };
 return {task,execution,binding,calls,dispatch,workerBinding,health,lookup:{run_id:runId,kind:'local',origin:{sourceId:wslSourceId(workerBinding)},binding}};
}

test('same task/workspace and run ID resolve only the selected schema-1 service; forged and late lookups do not write',async t=>{
 const catalog=sqlite(t),a=groupFixture(catalog,'a'),b=groupFixture(catalog,'b'),worker={connectionEpoch:0};
 let active,task,intercept;
 const owner={provider:'codex',threadId:'thread',taskId:'task'};
 let original=owner;
 function bind(fixture){active=fixture;worker.connectionEpoch++;worker.identity={distribution:fixture.workerBinding.distribution,root:fixture.workerBinding.root};worker.connectionTarget={port:fixture.workerBinding.port};worker.connection={health:fixture.health};}
 worker.request=async(...args)=>{const reply=active.dispatch(...args);return intercept?intercept(args,reply):reply;};
 bind(a);
 const controller=createToolWorkflowController({catalog,worker,getSettings:()=>localSettings(active.workerBinding),getTask:()=>task,current:()=>owner,originalOwner:()=>original,groups:{list:()=>[]},configurations:{list:()=>[]},assertIdle:()=>assert.fail('write'),confirm:()=>assert.fail('write')});
 const before=rows(catalog);
 for(const fixture of [a,b]){
  bind(fixture);task=fixture.task;
  assert.deepEqual(controller.list({task_id:'task'}).map(row=>row.execution_id),[fixture.execution.id]);
  const context=await controller.context({task_id:'task'});assert.equal(context.source_id,fixture.lookup.origin.sourceId);
  assert.deepEqual(context.workflows.map(row=>row.execution_id),[fixture.execution.id]);
  const location=await controller.locateRun(fixture.lookup);
  assert.deepEqual(location,{task_id:'task',provider:'codex',thread_id:'thread',conversation_id:'codex:thread',workspace_id:'workspace',workflow_id:fixture.binding.workflow_id,
   execution_id:fixture.execution.id,step_id:fixture.binding.step_id,run_id:'shared-run',source_id:fixture.lookup.origin.sourceId,snapshot_sha256:fixture.binding.snapshot_sha256});
  assert.deepEqual(fixture.calls.map(({method,route})=>[method,route]),[['GET','/api/health'],['GET','/api/health'],['POST','/api/run/status'],['POST','/api/workflow/read']]);
 }
 const count=a.calls.length+b.calls.length;
 for(const [forged,reason] of [[{run_id:'shared-run'},/Exact typed/],[{...a.lookup,origin:b.lookup.origin},/original confirmed/],
  [{...b.lookup,binding:{...b.binding,snapshot_sha256:a.binding.snapshot_sha256}},/original confirmed/],
  [{...b.lookup,binding:{...b.binding,step_id:'absent'}},/original workflow reference/],
  [{...b.lookup,origin:{...b.lookup.origin,generation:'foreign'}},/Restore the original verified job service/]])await assert.rejects(controller.locateRun(forged),reason);
 task=a.task; // B remains connected and has the same run ID.
 await assert.rejects(controller.locateRun(a.lookup),/Restore the original verified job service/);
 worker.connection=null;
 await assert.rejects(controller.locateRun(a.lookup),/Restore the original verified job service/);
 bind(a);original={...owner,taskId:'replacement-task'};
 await assert.rejects(controller.locateRun(a.lookup),/original workflow conversation is unavailable/);
 assert.equal(a.calls.length+b.calls.length,count);
 original=owner;
 intercept=(args,reply)=>{if(args[1]==='/api/run/status')reply.studio_workflow_binding=b.binding;return reply;};
 await assert.rejects(controller.locateRun(a.lookup),/frozen workflow step/);
 assert.deepEqual(a.calls.slice(-2).map(call=>call.route),['/api/health','/api/run/status']);
 for(const [change,reason] of [[()=>{original={...owner,taskId:'replacement-task'};},/Original workflow owner or index changed/],
  [()=>bind(b),/Workflow history owner, target or service changed/]]){
  const gate=Promise.withResolvers(),entered=Promise.withResolvers(),aCount=a.calls.length,bCount=b.calls.length;
  intercept=(args,reply)=>{if(args[1]==='/api/workflow/read'){entered.resolve();return gate.promise.then(()=>reply);}return reply;};
  const pending=controller.locateRun(a.lookup);void pending.catch(()=>entered.resolve());
  await entered.promise;change();gate.resolve();await assert.rejects(pending,reason);original=owner;
  assert.deepEqual(a.calls.slice(aCount).map(call=>call.route),['/api/health','/api/run/status','/api/workflow/read']);
  assert.equal(b.calls.length,bCount);assert.deepEqual(rows(catalog),before);
 }
});

const roadmapBinding=label=>({kind:'ssh',version:2,profileId:'fixture-'+label,profileVersion:1,hostIdentity:{hostname:'fixture-'+label,uid:1001,machineId:'fixture-'+label},root:'/fixture/'+label,runtime:'/fixture/'+label+'/runtime',runtimeId:'runtime-'+label});
const runId='shared-run',stepId='same-node',taskId='original-task';
const owner={provider:'codex',threadId:'owned-thread',taskId,projectId:null,serial:1};
function frozen(catalog,binding,digest){
 const snapshot_sha256=digest.repeat(64),id=roadmapExecutionId(taskId,snapshot_sha256),sourceId=sshSourceId(binding);
 const state={id,snapshot_sha256,task_id:taskId,confirmed_at:1,status:'passed',workspace_receipt:{workspace_id:'same-workspace',path:binding.root+'/session',provider:owner.provider,thread_id:owner.threadId},nodes:{[stepId]:{run_id:runId,status:'passed'}},goals:[]};
 const runBinding={schema_version:2,workflow_id:taskId,execution_id:id,step_id:stepId,snapshot_sha256,tool_version:'fixture-tool'};
 catalog.put(ROADMAP_INDEX,id,{id,task_id:taskId,worker_binding:binding,confirmed_at:state.confirmed_at,snapshot_sha256,job_record_schema:1});
 return {id,state,sourceId,runBinding,snapshot:{snapshot_sha256,snapshot:{task_id:taskId,original_request:'Original '+digest}},
  lookup:{run_id:runId,kind:'cluster',origin:{sourceId},binding:runBinding},record:{id:runId,kind:'cluster-run',studio_workflow_binding:runBinding}};
}

test('schema-2 locates actual SSH worker records and exact nodes; mixed desktop history reads owned attempts and manual index independently',async t=>{
 const catalog=sqlite(t),a=roadmapBinding('a'),b=roadmapBinding('b');
 const automatic=frozen(catalog,a,'a'),manual=frozen(catalog,a,'b'),other=frozen(catalog,b,'c');
 // The two frozen executions on one service reuse a node name, not a run ID.
 manual.state.nodes[stepId].run_id='manual-run';manual.record.id='manual-run';manual.lookup.run_id='manual-run';
 let selected=owner,permission=true,generation='lease-A',lateSnapshot,lateStatus;
 const task={id:taskId,provider:owner.provider,threadId:owner.threadId,workflowVersion:2};
 const source={sourceId:automatic.sourceId,binding:a,generation,resourceId:'ssh:fixture-a',workspaceId:'same-workspace',workspaceRoot:a.root,format:1};
 const attempt={id:'attempt-a',taskId,provider:owner.provider,threadId:owner.threadId,projectId:null,executionId:automatic.id,attemptToken:'token',
  snapshotSha256:automatic.state.snapshot_sha256,source,status:'received',confirmedAt:1,stepIds:[stepId],goalIds:[],workspaceReceipt:{workspaceId:'same-workspace',path:automatic.state.workspace_receipt.path}};
 catalog.put('roadmap-submission-attempt',attempt.id,attempt);
 const calls=[];
 const worker={connection:null,connectionEpoch:1,async request(method,route,data){
  calls.push({transport:'foreground',method,route,data});
  if(route==='/api/health')return worker.connection.health;
  if(route==='/api/cluster/observation')return clone(data.run_id===manual.record.id?manual.record:other.record);
  if(route==='/api/workflow/roadmap/status')return clone(data.execution_id===manual.id?manual.state:other.state);
  if(route==='/api/workflow/roadmap/snapshot')return clone(data.execution_id===manual.id?manual.snapshot:other.snapshot);
  assert.fail('Unexpected foreground route: '+route);
 }};
 const connect=binding=>{worker.identity=binding;worker.connectionTarget={port:8777};worker.connection={health:sshHealth(binding)};worker.connectionEpoch++;};
 let resolutions=0;
 const resolveObservedDelegation=async(_owner,_task,original,guard,origin)=>{
  resolutions++;assert.equal(original.executionId,automatic.id);guard();const captured=generation;
  if(origin?.generation!==undefined&&origin.generation!==captured)throw Error('Original workflow lease generation changed');
  const assertCurrent=()=>{guard();if(!permission||generation!==captured)throw Error('revoked private scope');};
  assertCurrent();return {proof:{sourceId:source.sourceId,generation:captured},assertCurrent,worker:{async request(method,route,data){
   assertCurrent();calls.push({transport:'lease',method,route,data});
   if(route.endsWith('/status')){if(lateStatus)await lateStatus();return clone(automatic.state);}
   if(route.endsWith('/snapshot')){if(lateSnapshot)await lateSnapshot();assertCurrent();return clone(automatic.snapshot);}
   if(route==='/api/cluster/observation'){assert.equal(data.run_id,runId);return clone(automatic.record);}
   assert.fail('Unexpected delegated route: '+route);
  }}};
 };
 const opts={worker,catalog,current:()=>selected,getTask:id=>id===taskId?task:null,getSettings:()=>({}),resolveObservedDelegation,assertIdle:()=>assert.fail('write'),confirm:()=>assert.fail('write')};
 const read=createRoadmapController(opts),locate=createToolWorkflowController(opts);
 const typed={taskId,history:true},autoReq={taskId,executionId:automatic.id,snapshotSha256:automatic.state.snapshot_sha256,sourceId:automatic.sourceId,generation};
 assert.deepEqual((await read.list(typed)).rows.map(row=>row.id),[automatic.id]);
 assert.deepEqual(await read.snapshot(autoReq),automatic.snapshot);
 const scopedLookup={...automatic.lookup,origin:{sourceId:automatic.sourceId,generation}};
 const expectedLocation={roadmap:true,task_id:taskId,provider:owner.provider,thread_id:owner.threadId,conversation_id:owner.provider+':'+owner.threadId,
  workspace_id:'',workflow_id:taskId,execution_id:automatic.id,step_id:stepId,run_id:runId,source_id:automatic.sourceId,source_generation:generation,snapshot_sha256:autoReq.snapshotSha256};
 const leaseReads=[{transport:'lease',method:'POST',route:'/api/workflow/roadmap/status',data:{task_id:taskId,execution_id:automatic.id}},
  {transport:'lease',method:'POST',route:'/api/cluster/observation',data:{run_id:runId}}];
 let count=calls.length;
 assert.deepEqual(await locate.locateRun(scopedLookup),expectedLocation);assert.deepEqual(calls.slice(count),leaseReads);
 count=calls.length;
 await assert.rejects(locate.locateRun({...scopedLookup,origin:{...scopedLookup.origin,generation:'different-lease'}}),/lease generation changed/);
 const resolved=resolutions;
 await assert.rejects(locate.locateRun({...scopedLookup,origin:{...scopedLookup.origin,sourceId:other.sourceId}}),/lease source changed/);
 assert.equal(resolutions,resolved);assert.equal(calls.length,count);
 connect(b); // The unrelated foreground also has the same run ID; it cannot stand in for the lease.
 assert.deepEqual(await locate.locateRun(automatic.lookup),expectedLocation);assert.deepEqual(calls.slice(count),leaseReads);
 count=calls.length;automatic.state.initial_private_versions={input:'private-to-original-chat'};
 await assert.rejects(locate.locateRun(scopedLookup),{message:'Unexpected roadmap run identity'});
 assert.deepEqual(calls.slice(count),leaseReads.slice(0,1));delete automatic.state.initial_private_versions;
 const jump={taskId,executionId:automatic.id,snapshotSha256:autoReq.snapshotSha256,stepId,runId,origin:{sourceId:automatic.sourceId,generation,kind:'cluster'}};
 assert.deepEqual(await read.run(jump),automatic.record);
 await assert.rejects(read.run({...jump,runId:'not-the-original'}));
 task.deployment={workerBinding:a,config:{target:'cluster'}};connect(a);
 const history=await read.list(typed);assert.deepEqual(new Set(history.rows.map(row=>row.id)),new Set([automatic.id,manual.id]));assert.equal(history.unavailable,false);
 const manualRow=history.rows.find(row=>row.id===manual.id),{sourceId}=manualRow.history_origin;
 assert.deepEqual(await read.snapshot({taskId,executionId:manual.id,snapshotSha256:manual.state.snapshot_sha256,sourceId}),manual.snapshot);
 assert.deepEqual(await read.snapshot(autoReq),automatic.snapshot);
 const manualLocation={...expectedLocation,execution_id:manual.id,run_id:manual.record.id,snapshot_sha256:manual.state.snapshot_sha256};
 delete manualLocation.source_generation;
 assert.deepEqual(await locate.locateRun(manual.lookup),manualLocation);
 await assert.rejects(locate.locateRun({...manual.lookup,run_id:runId}),/Unexpected roadmap run identity/);
 const before=rows(catalog);count=calls.length;
 await assert.rejects(locate.locateRun({...manual.lookup,origin:{sourceId:other.sourceId}}),/Restore the original verified job service/);
 await assert.rejects(read.snapshot({...autoReq,sourceId:other.sourceId}));assert.equal(calls.length,count);assert.deepEqual(rows(catalog),before);
 permission=false;
 await assert.rejects(locate.locateRun(scopedLookup),/revoked/);
 await assert.rejects(locate.locateRun(automatic.lookup),/revoked/);
 assert.equal(calls.length,count);assert.deepEqual(rows(catalog),before);
 const partial=await read.list(typed);assert.equal(partial.unavailable,true);assert.deepEqual(partial.rows.map(row=>row.id),[manual.id]);
 assert(!JSON.stringify(partial).includes('revoked private scope'));
 await assert.rejects(read.snapshot(autoReq),/revoked/);
 permission=true;
 const gate=Promise.withResolvers(),entered=Promise.withResolvers();lateStatus=()=>{entered.resolve();return gate.promise;};
 count=calls.length;const beforeLate=rows(catalog),pendingLocate=locate.locateRun(scopedLookup);void pendingLocate.catch(()=>entered.resolve());
 await entered.promise;permission=false;gate.resolve();await assert.rejects(pendingLocate,/revoked/);lateStatus=null;
 assert.deepEqual(calls.slice(count),leaseReads.slice(0,1));assert.deepEqual(rows(catalog),beforeLate);
 permission=true;
 const snapshotGate=Promise.withResolvers(),snapshotEntered=Promise.withResolvers();lateSnapshot=()=>{snapshotEntered.resolve();return snapshotGate.promise;};
 const pending=read.snapshot(autoReq);void pending.catch(()=>snapshotEntered.resolve());
 await snapshotEntered.promise;generation='lease-B';snapshotGate.resolve();await assert.rejects(pending,/revoked/);lateSnapshot=null;
 count=calls.length;await assert.rejects(locate.locateRun(scopedLookup),/lease generation changed/);assert.equal(calls.length,count);
 await assert.rejects(read.snapshot(autoReq));
 selected={...owner,threadId:'unrelated'};await assert.rejects(read.list(typed));
 assert(calls.every(row=>/\/(health|status|snapshot|observation)$/.test(row.route)));
});

test('the real workbench lease rejects a stale generation before all remote preflight and focuses only the original run',async t=>{
 const catalog=sqlite(t),binding=roadmapBinding('lease'),resourceId='ssh:'+binding.profileId;
 const originalOwner={...owner,projectId:'original-project'},attemptKind='roadmap-submission-attempt';
 const task={id:taskId,provider:owner.provider,threadId:owner.threadId,projectId:originalOwner.projectId,workflowVersion:2,
  deployment:{workerBinding:binding,config:{target:'cluster'}}};
 const original=frozen(catalog,binding,'a'),other=frozen(catalog,binding,'b'),health=sshHealth(binding),sourceId=original.sourceId;
 const workspace={resourceId:'a'.repeat(64),workspaceId:'b'.repeat(64),root:'/fixture/project',hostIdentity:binding.hostIdentity,account:'fixture'};
 const session={resource_id:workspace.resourceId,workspace_id:workspace.workspaceId,root:workspace.root,provider:owner.provider,thread_id:owner.threadId,
  date:'2026-12-07',task_number:1,path:workspace.root+'/workfile/2026-12-07/task-1',checked_at:1};
 original.state.workspace_receipt=session;
 const cluster={id:'original-cluster',version:1,transport_kind:'ssh-service-local',service_binding:{root:binding.root,...binding.hostIdentity}};
 Object.assign(original.record,{project_id:originalOwner.projectId,cluster_id:cluster.id});
 const profile={id:binding.profileId,version:binding.profileVersion,kind:'ssh',host:'lease.invalid',port:22,username:workspace.account,name:'Fixture lease'};
 const calls=[],grantChecks=[],never=()=>assert.fail('History must not acquire, approve, or dispatch');
 let connectionId,generation,allowed=true,policyRevision=0,selected=originalOwner,holdRun;
 const foreground={identity:binding,connection:{health},connectionEpoch:1,connectionTarget:{port:8777},async request(method,route,data){
  calls.push(['foreground',method,route,clone(data)]);
  if(route==='/api/health')return health;
  if(route==='/api/workflow/roadmap/status'&&data.execution_id===other.id)return clone(other.state);
  assert.fail('Wrong foreground request: '+route);
 }};
 const app=createManagedWorkbench({catalog,worker:foreground,profiles:{read:()=>profile},terminal:{connections:{state:async()=>({
  connectionId,profileId:profile.id,profileVersion:profile.version,status:'authenticated',authentication:'verified',capabilities:{multiplex:true}})}},
  managedServices:{async ssh(){
   const channel=generation;
   const verify=async()=>{calls.push([channel,'GET','/api/health',undefined]);return health;};
   return {id:sourceId,binding,health,generation:channel,verify,async forward(method,route,data,mcp,_timeout,beforeDispatch){
    assert.equal(mcp,false);beforeDispatch?.(await verify());calls.push([channel,method,route,clone(data)]);
    let answer;
    if(route==='/api/projects'&&method==='GET')answer=[{id:originalOwner.projectId,policy:{clusters:[cluster.id]}}];
    else if(route==='/api/clusters'&&method==='GET')answer=[cluster];
    else if(route==='/api/cluster/profile'){assert.deepEqual(data,{cluster_id:cluster.id});answer=cluster;}
    else if(route==='/api/custom-cv/access'){assert.deepEqual(data,{provider:owner.provider});answer={blocked_project_ids:[],blocked_paths:[],bindings:[]};}
    else if(route==='/api/resource-workspace/session'){assert.deepEqual(data,{resource_id:workspace.resourceId,provider:owner.provider,thread_id:owner.threadId});answer=session;}
    else if(route==='/api/cluster/observation'){assert.deepEqual(data,{run_id:runId});await holdRun?.();answer=original.record;}
    else {
     assert.deepEqual(data,{task_id:taskId,execution_id:original.id},'No other execution is read on the managed port');
     if(route==='/api/workflow/roadmap/status')answer=original.state;
     else if(route==='/api/workflow/roadmap/snapshot')answer=original.snapshot;
     else assert.fail('Unexpected managed request: '+route);
    }
    return {status:200,data:clone(answer)};
   }};
  }},
  resourceWorkspace:{assertHandoff:async()=>workspace,resolveHostedResourceWorkspace:()=>workspace,publicWorkspace:row=>row},
  projectAccess:{terminalDecision:()=>{grantChecks.push(generation);return allowed?true:'denied';},terminalRevision:()=>policyRevision},
  projectSkills:{confirmedComputeAliases:()=>null},resourceActivity:{acquired(){}},
  agents:{isBusy:()=>false,requestOperationApproval:never},workflow:{currentFor:()=>originalOwner},handle(){},notify(){},dispatch(){}});
 t.after(()=>app.resources.stop());
 // Only the fixture establishes a known grant. Neither controller can acquire one.
 async function connect(channel){
  generation=channel;connectionId='connection-'+channel;
  const ref={connectionId,profileId:profile.id,profileVersion:profile.version};
  await app.resources.publish(ref);await app.resources.refreshService(ref);
  const scope={...originalOwner,checkCurrent:()=>true};
  app.resources.recordUserTurn({...scope,turnId:channel,text:`Use ${resourceId} as the job service for this conversation.`});
  assert.equal((await app.resources.acquire(scope,{resourceId,access:'service'})).status,'acquired');
  calls.length=0;grantChecks.length=0;
 }
 await connect('lease-A');
 const attempt={...originalOwner,id:'original-attempt',executionId:original.id,attemptToken:'original-token',snapshotSha256:original.state.snapshot_sha256,
  source:{sourceId,resourceId,binding,workspaceId:workspace.workspaceId,workspaceRoot:workspace.root,format:1,generation:'lease-A'},
  target:{project_id:originalOwner.projectId,cluster_id:cluster.id},workspace:{choice:'session',id:workspace.workspaceId,root:session.path},
  workspaceReceipt:{workspaceId:workspace.workspaceId,path:session.path},stepIds:[stepId],goalIds:[],status:'received',confirmedAt:1};
 catalog.put(attemptKind,attempt.id,attempt);
 const resolveObservedDelegation=(...args)=>app.resolveObservedRoadmap(...args);
 const options={catalog,getTask:id=>id===taskId?task:null,worker:foreground,current:()=>selected,getSettings:()=>({}),resolveObservedDelegation,
  sources:()=>app.resources.listSources(),confirm:never,assertIdle:never,allocateWorkspace:never};
 const read=createRoadmapController(options),locate=createToolWorkflowController({...options,originalOwner:()=>originalOwner});
 const lookup=channel=>({...original.lookup,origin:{sourceId,...(channel?{generation:channel}:{})}});
 const focus=channel=>({taskId,history:true,focus:{taskId,executionId:original.id,snapshotSha256:attempt.snapshotSha256,stepId,runId,origin:lookup(channel).origin}});
 const run=channel=>({...focus(channel).focus,origin:{...lookup(channel).origin,kind:'cluster'}});
 const snapshot=channel=>({taskId,executionId:original.id,snapshotSha256:attempt.snapshotSha256,...lookup(channel).origin});
 const status='/api/workflow/roadmap/status',observation='/api/cluster/observation',frozenRoute='/api/workflow/roadmap/snapshot';
 const preflight=['/api/projects','/api/clusters','/api/cluster/profile','/api/custom-cv/access','/api/cluster/profile','/api/resource-workspace/session'];
 function trail(channel,routes){
  assert.deepEqual(grantChecks,[channel]);
  assert.deepEqual(calls.map(([port,method,route])=>[port,method,route]),routes.flatMap(route=>[
   [channel,'GET','/api/health'],[channel,['/api/projects','/api/clusters'].includes(route)?'GET':'POST',route]]));
  calls.length=0;grantChecks.length=0;
 }
 const historyRow=channel=>({...original.state,history_origin:{sourceId,generation:channel,kind:'cluster'}});
 const locatedFocus=location=>({taskId:location.task_id,history:true,focus:{taskId:location.task_id,executionId:location.execution_id,
  snapshotSha256:location.snapshot_sha256,stepId:location.step_id,runId:location.run_id,origin:{sourceId:location.source_id,generation:location.source_generation}}});
 const location=await locate.locateRun(lookup('lease-A'));
 assert.equal(location.source_generation,'lease-A');assert.equal(location.execution_id,original.id);assert.equal(location.source_id,sourceId);
 trail('lease-A',[...preflight,status,observation]);
 const beforeFocus=rows(catalog);
 assert.deepEqual(await read.list(locatedFocus(location)),{rows:[historyRow('lease-A')],unavailable:false});
 trail('lease-A',[...preflight,status,observation]);assert.deepEqual(rows(catalog),beforeFocus);
 assert.deepEqual(await read.snapshot(snapshot('lease-A')),original.snapshot);trail('lease-A',[...preflight,status,frozenRoute]);
 assert.deepEqual(await read.run(run('lease-A')),original.record);trail('lease-A',[...preflight,status,observation]);
 const regular=await read.list({taskId,history:true});
 assert.deepEqual(regular.rows.map(row=>row.history_origin.generation),['lease-A',undefined]);assert.deepEqual(regular.rows.map(row=>row.id),[original.id,other.id]);
 calls.length=0;
 await app.resources.revokeConnection({connectionId});await connect('lease-B');
 assert.equal(app.resources.listSources()[0].generation,'lease-B');
 const beforeStale=rows(catalog);
 for(const request of [()=>locate.locateRun(lookup('lease-A')),()=>read.list(focus('lease-A')),()=>read.run(run('lease-A')),()=>read.snapshot(snapshot('lease-A'))])
  await assert.rejects(request,/managed_compute_resource_lease_required/);
 assert.deepEqual(grantChecks,[],'No grant lookup on the replacement');
 assert.deepEqual(calls,[],'No replacement or foreground health, project, cluster, private-policy, session, snapshot or job requests');
 assert.deepEqual(rows(catalog),beforeStale);
 const recovered=await locate.locateRun(lookup());assert.deepEqual(recovered,{...location,source_generation:'lease-B'});
 trail('lease-B',[...preflight,status,observation]);
 assert.deepEqual(await read.list(locatedFocus(recovered)),{rows:[historyRow('lease-B')],unavailable:false});
 trail('lease-B',[...preflight,status,observation]);
 // The index, owner, and any existing immutable delegated truth must agree before I/O.
 const ref=catalog.get(ROADMAP_INDEX,original.id);
 await assert.rejects(read.list({...focus('lease-B'),focus:{...focus('lease-B').focus,stepId:'other-node'}}));assert.deepEqual(calls,[]);
 for(const change of [{...ref,task_id:'other-task'},{...ref,worker_binding:roadmapBinding('other')},{...ref,snapshot_sha256:'d'.repeat(64)}]){
  catalog.put(ROADMAP_INDEX,original.id,change);await assert.rejects(read.list(focus('lease-B')));assert.deepEqual(calls,[]);
 }
 catalog.put(ROADMAP_INDEX,original.id,ref);
 selected={...originalOwner,projectId:'another-project'};
 await assert.rejects(read.list(focus('lease-B')));assert.deepEqual(calls,[]);selected=originalOwner;
 catalog.put(attemptKind,attempt.id,{...attempt,status:'unknown'});
 await assert.rejects(read.list(focus('lease-B')));assert.deepEqual(calls,[]);assert.equal(catalog.get(attemptKind,attempt.id).status,'unknown');
 catalog.put(attemptKind,attempt.id,{...attempt,source:{...attempt.source,workspaceId:'c'.repeat(64)}});
 await assert.rejects(read.list(focus('lease-B')),/managed_compute_resource_lease_required/);assert.deepEqual(calls,[]);
 catalog.put(attemptKind,attempt.id,{...attempt,target:{...attempt.target,project_id:'another-project'}});
 await assert.rejects(read.list(focus('lease-B')),/frozen project authorization/);assert.deepEqual(calls,[]);
 catalog.put(attemptKind,attempt.id,attempt);
 original.state.nodes[stepId].run_id='wrong-run';
 await assert.rejects(read.list(focus('lease-B')));trail('lease-B',[...preflight,status]);
 original.state.nodes[stepId].run_id=runId;
 original.record.project_id='another-project';
 await assert.rejects(read.list(focus('lease-B')));trail('lease-B',[...preflight,status,observation]);
 original.record.project_id=originalOwner.projectId;
 const later=Promise.withResolvers(),entered=Promise.withResolvers();holdRun=()=>{entered.resolve();return later.promise;};
 const pending=read.list(focus('lease-B')).then(value=>({value}),error=>({error}));
 assert.equal(await Promise.race([entered.promise.then(()=>true),pending.then(()=>false)]),true,'Reached the original job read');
 allowed=false;policyRevision++;later.resolve();assert.match((await pending).error?.message??'',/managed_compute_project_grant_required/);
 trail('lease-B',[...preflight,status,observation]);holdRun=null;
 // Explicit release must persist the revocation; neither surrounding read may write a record.
 assert.deepEqual(rows(catalog),beforeStale);
 await app.resources.release({...originalOwner,checkCurrent:()=>true},{resourceId});
 const afterRelease=rows(catalog);
 assert.deepEqual(afterRelease.filter(row=>!beforeStale.some(old=>old.kind===row.kind&&old.id===row.id&&old.data===row.data)).map(row=>row.kind),
  ['conversation-compute-choice','managed-ssh-hosting']);
 assert.deepEqual(afterRelease.map(({kind,id})=>[kind,id]),beforeStale.map(({kind,id})=>[kind,id]));
 assert.deepEqual(catalog.get('managed-ssh-hosting',profile.id).leases,{});
 await assert.rejects(read.list(focus('lease-B')),/managed_compute_resource_lease_required/);assert.deepEqual(calls,[]);
 assert.deepEqual(grantChecks,[]);assert.deepEqual(rows(catalog),afterRelease);
});

test('a local schema-2 run is located only on the verified original service and frozen execution',async t=>{
 const catalog=sqlite(t),binding={distribution:'Fixture',root:'/fixture/local-roadmap',port:8777};
 const hash='d'.repeat(64),id=roadmapExecutionId(taskId,hash),sourceId=wslSourceId(binding);
 const task={id:taskId,provider:owner.provider,threadId:owner.threadId,workflowVersion:2,deployment:{workerBinding:{kind:'wsl',...binding},config:{target:'local'}}};
 catalog.put(ROADMAP_INDEX,id,{id,task_id:taskId,snapshot_sha256:hash,confirmed_at:1,worker_binding:task.deployment.workerBinding});
 const state={id,task_id:taskId,snapshot_sha256:hash,confirmed_at:1,status:'running',nodes:{[stepId]:{run_id:runId,status:'unknown'}},goals:[]};
 const runBinding={schema_version:2,workflow_id:taskId,execution_id:id,step_id:stepId,snapshot_sha256:hash,tool_version:'fixture-tool'};
 const lookup={run_id:runId,kind:'local',origin:{sourceId},binding:runBinding};
 const calls=[],worker={identity:{distribution:binding.distribution,root:binding.root},connectionTarget:{port:binding.port},connectionEpoch:1,
  connection:{health:{name:'gpu-sampling-studio',root:binding.root,roadmap_execution_schema:1}},async request(method,route,data){
   calls.push({method,route,data});
   if(route==='/api/health')return worker.connection.health;
   if(route==='/api/workflow/roadmap/status')return clone(state);
   if(route==='/api/run/status')return {id:runId,status:'unknown',studio_workflow_binding:clone(runBinding)};
   assert.fail('Unexpected read route: '+route);
  }};
 const locate=createToolWorkflowController({catalog,worker,current:()=>owner,getTask:()=>task,getSettings:()=>localSettings(binding),assertIdle:()=>assert.fail('write'),confirm:()=>assert.fail('write')});
 const before=rows(catalog);
 const location=await locate.locateRun(lookup);
 assert.deepEqual(location,{roadmap:true,task_id:taskId,provider:owner.provider,thread_id:owner.threadId,conversation_id:owner.provider+':'+owner.threadId,
  workspace_id:'',workflow_id:taskId,execution_id:id,step_id:stepId,run_id:runId,source_id:sourceId,snapshot_sha256:hash});
 const reads=[{method:'GET',route:'/api/health',data:undefined},{method:'POST',route:'/api/workflow/roadmap/status',data:{task_id:taskId,execution_id:id}}];
 assert.deepEqual(calls,[...reads,{method:'POST',route:'/api/run/status',data:{run_id:runId}}]);calls.length=0;
 await assert.rejects(locate.locateRun({...lookup,kind:'cluster'}),/Unexpected roadmap run identity/);assert.deepEqual(calls,[]);
 await assert.rejects(locate.locateRun({...lookup,binding:{...runBinding,step_id:'wrong-step'}}),/Unexpected roadmap run identity/);
 assert.deepEqual(calls,reads);calls.length=0;
 const read=createRoadmapController({catalog,worker,current:()=>owner,getTask:()=>task,getSettings:()=>localSettings(binding)});
 const focus={taskId,executionId:id,snapshotSha256:hash,stepId,runId,origin:{sourceId}};
 assert.deepEqual(await read.list({taskId,history:true,focus}),{rows:[{...state,history_origin:{sourceId,kind:'local'}}],unavailable:false});
 assert.deepEqual(calls,[...reads,{method:'POST',route:'/api/run/status',data:{run_id:runId}}]);calls.length=0;
 worker.connectionTarget.port++;worker.connectionEpoch++;
 await assert.rejects(read.list({taskId,history:true,focus}),/无法核对原作业服务/);
 await assert.rejects(locate.locateRun(lookup),/Restore the original verified job service/);
 assert.deepEqual(calls,[]);assert.deepEqual(rows(catalog),before);
});

test('manual SSH history pins the hosted read-only generation, including after foreground switches or goes offline',async t=>{
 const catalog=sqlite(t),a=roadmapBinding('a'),b=roadmapBinding('b'),manual=frozen(catalog,a,'a');
 const upgraded={...a,runtime:a.runtime+'-update',runtimeId:a.runtimeId+'-update'};
 const task={id:taskId,provider:owner.provider,threadId:owner.threadId,workflowVersion:2,deployment:{workerBinding:a,config:{target:'cluster'}}};
 const worker={identity:b,connectionTarget:{port:8777},connectionEpoch:1,connection:{health:sshHealth(b)},request:()=>assert.fail('A pinned read must not use the foreground')};
 let liveHealth=sshHealth(upgraded),hold,ownerNow=owner;
 const reads=[],hosted={kind:'ssh',id:sshSourceId(upgraded),generation:'hosted-A',binding:upgraded,health:sshHealth(upgraded),async request(method,route,data,{beforeDispatch}){
  beforeDispatch(liveHealth);reads.push({method,route,data});
  if(route==='/api/workflow/roadmap/status'){if(hold)await hold();return clone(manual.state);}
  if(route==='/api/cluster/observation')return clone(manual.record);
  assert.fail('Unexpected hosted route: '+route);
 }};
 let sources=[hosted];
 const locate=createToolWorkflowController({catalog,worker,current:()=>ownerNow,getTask:()=>task,getSettings:()=>({}),sources:()=>sources,assertIdle:()=>assert.fail('write'),confirm:()=>assert.fail('write')});
 const lookup={...manual.lookup,origin:{sourceId:hosted.id,generation:hosted.generation}},before=rows(catalog);
 const expected=[{method:'POST',route:'/api/workflow/roadmap/status',data:{task_id:taskId,execution_id:manual.id}},
  {method:'POST',route:'/api/cluster/observation',data:{run_id:runId}}];
 const located=await locate.locateRun(lookup);
 assert.equal(located.execution_id,manual.id);assert.equal(located.source_id,hosted.id);assert.equal(located.source_generation,hosted.generation);
 assert.deepEqual(reads,expected);reads.length=0;
 worker.connection=null;worker.connectionEpoch++;
 assert.deepEqual(await locate.locateRun(lookup),located);assert.deepEqual(reads,expected);reads.length=0;
 liveHealth={...liveHealth,job_record_schema:2};
 await assert.rejects(locate.locateRun(lookup),/receipt format is not compatible/);assert.deepEqual(reads,[]);
 liveHealth=sshHealth(upgraded);
 const gate=Promise.withResolvers(),entered=Promise.withResolvers();hold=()=>{entered.resolve();return gate.promise;};
 const pending=locate.locateRun(lookup);void pending.catch(()=>entered.resolve());
 await entered.promise;sources=[{...hosted,generation:'hosted-B'}];gate.resolve();await assert.rejects(pending,/Restore the original verified job service/);hold=null;
 assert.deepEqual(reads,expected.slice(0,1));reads.length=0;
 await assert.rejects(locate.locateRun(lookup),/Restore the original verified job service/);assert.deepEqual(reads,[]);
 const replacement={...lookup,origin:{...lookup.origin,generation:'hosted-B'}};
 assert.deepEqual(await locate.locateRun(replacement),{...located,source_generation:'hosted-B'});
 assert.deepEqual(reads,expected);reads.length=0;
 sources=[];await assert.rejects(locate.locateRun(replacement),/Restore the original verified job service/);
 // Even an exact foreground connection is not the missing hosted generation.
 worker.identity=upgraded;worker.connection={health:sshHealth(upgraded)};worker.connectionEpoch++;
 await assert.rejects(locate.locateRun(lookup),/Restore the original verified job service/);
 sources=[hosted];const ownerGate=Promise.withResolvers(),ownerEntered=Promise.withResolvers();hold=()=>{ownerEntered.resolve();return ownerGate.promise;};
 const old=locate.locateRun(lookup);void old.catch(()=>ownerEntered.resolve());
 await ownerEntered.promise;ownerNow={...owner,threadId:'another-chat',serial:2};ownerGate.resolve();await assert.rejects(old,/Original workflow owner or index changed/);
 assert.deepEqual(reads,expected.slice(0,1));assert.deepEqual(rows(catalog),before);
});
