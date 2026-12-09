import test from 'node:test';
import assert from 'node:assert/strict';
import {createManagedComputeTools} from '../../agent/tools/managed-compute-tools.mjs';
import {toolFailure} from '../../agent/tools/tool-failure.mjs';
import {scheduleOwnerId} from '../../desktop/platform/schedule-owner.mjs';

function fixture({runIntent,protectedTask=false,supportsManagedSchedules=true,workerObservation}={}){
 let current=true,delegation='original-delegation';
 const scope={provider:'codex',threadId:'thread-a',taskId:'task-a',projectId:'project-a',inputRoot:'/worker/inputs',checkCurrent:()=>current};
 const owner={provider:scope.provider,threadId:scope.threadId,taskId:scope.taskId,projectId:scope.projectId,runId:'run-b'};
 const task={id:scope.taskId,parameters:{files:['/worker/inputs/model.xyz']},...protectedTask?{composition:{mode:'graph'},artifacts:[{id:protectedTask===true?'run-b':protectedTask,kind:'cluster-run'}]}:{}};
 const serviceCalls=[],mutations=[],observed=[];
 const resources={
  owns:()=>false,tools:()=>[],
  resolveService:async(_scope,id)=>({sourceId:id==='ssh:target-b'?'source-b':'source-a',environmentIds:['env'],clusterIds:['cluster'],supportsManagedSchedules}),
  serviceRequest:async(_scope,request)=>{
   request.checkCurrent();request.onDispatch?.();serviceCalls.push(request);
   const {id,params}=request.data;
   const result={id:params.arguments.run_id||'new-draft',project_id:'project-a',status:'running'};
   if(params.name.startsWith('prepare'))result.status='draft';
   if(params.name.startsWith('validate'))Object.assign(result,{status:'ready',validation:{status:'passed',paths:['/unrelated']}});
   if(params.name.startsWith('submit'))Object.assign(result,{status:'queued',job_id:'90017'});
   if(params.name.startsWith('cancel'))Object.assign(result,{cancel_requested:true,cancellation:{status:'requested'}});
   if(workerObservation)Object.assign(result,workerObservation);
   return {status:200,data:{jsonrpc:'2.0',id,result:{isError:false,content:[{type:'text',text:JSON.stringify(result)}]}}};
  }
 };
 const original={id:'schedule-b',kind:'poll',sourceId:'source-b',revision:3,scope:owner,key:'poll',delegationId:delegation};
 const schedules={snapshot:()=>({sources:[{id:'source-b',schedules:[original,{...original,id:'other-owner',scope:{...owner,threadId:'thread-foreign'}}]}]}),upsert:async(value,options)=>{options.assertCurrent();mutations.push(value);return value;}};
 const assertWorkflow=value=>{if(value!==scope||!current)throw Error('workflow changed');return task;};
 const tools=createManagedComputeTools({resources,schedules,assertWorkflow,assertScheduleIntent:()=>delegation,assertRunIntent:runIntent,
  assertRunSource:({runId,sourceId})=>runId==='run-b'&&sourceId==='source-b'?'cluster-run':null,
  onRunObserved:entry=>observed.push(entry)});
 return {tools,scope,serviceCalls,mutations,observed,resources,schedules,assertWorkflow,revoke:()=>{current=false;},delegate:value=>{delegation=value;}};
}

test('an older worker keeps its run and indexed schedule reads and identifies the missing schedule capability',async()=>{
 const f=fixture({supportsManagedSchedules:false}),args={resource_id:'ssh:target-b'};
 assert.equal((await f.tools.call('list_task_schedules',args,f.scope)).schedules.length,1);
 assert.equal((await f.tools.call('read_compute_run_status',{...args,run_id:'run-b'},f.scope)).status,'running');
 await assert.rejects(f.tools.call('task_schedule_status',{...args,schedule_id:'schedule-b'},f.scope),error=>{
  const receipt=JSON.parse(toolFailure(error,{dispatched:true}).content[0].text);
  return receipt.code==='capability_required'&&receipt.operation_state==='not_started';
 });
 assert.equal(f.mutations.length,0);
});

test('an absent schedule delegation prevents scoped stop before any worker mutation',async()=>{
 const f=fixture();
 const tools=createManagedComputeTools({resources:f.resources,schedules:f.schedules,assertWorkflow:f.assertWorkflow,assertRunSource:()=> 'cluster-run'});
 await assert.rejects(tools.call('stop_task_schedule',{resource_id:'ssh:target-b',schedule_id:'schedule-b'},f.scope),
  {message:'managed_schedule_task_delegation_required',operationNotStarted:true});
 assert.equal(f.mutations.length,0);
});

test('the exact schedule can wait for confirmation and then uses the approved worker scope once',async()=>{
 const f=fixture(),offered=Promise.withResolvers(),answer=Promise.withResolvers(),dispatched=[];
 const tools=createManagedComputeTools({resources:{...f.resources,async serviceRequest(_scope,request){
  request.checkCurrent();request.beforeScheduleDispatch();request.onDispatch();dispatched.push(request.data);
  return {status:200,data:request.data};
 }},schedules:{...f.schedules,upsert:(data,op)=>op.request('POST','/api/managed-schedules/upsert',data)},
 assertWorkflow:f.assertWorkflow,assertRunSource:()=> 'cluster-run',
 requestScheduleApproval(scope,action,args,details){offered.resolve({scope,action,args,details});return answer.promise;}});
 const args={resource_id:'ssh:target-b',kind:'poll',run_id:'run-b',mutation_id:'approved-poll',interval_seconds:300,max_runs:4};
 const pending=tools.call('attach_task_schedule',args,f.scope),approval=await offered.promise;
 assert.deepEqual(approval,{scope:f.scope,action:'upsert',args,details:{kind:'poll',run_id:'run-b',interval_seconds:300,max_runs:4}});
 assert.deepEqual(dispatched,[]);
 let checked=0;answer.resolve({intent:'approved-turn',assert(){checked++;}});
 const result=await pending;
 assert.equal(checked,1);assert.equal(dispatched.length,1);assert.equal(result.scope.threadId,f.scope.threadId);
 assert.equal(result.sourceId,'source-b');assert.equal(result.delegationId,'approved-turn');
});

test('explicit service run observations preserve both task authority and original target',async()=>{
 const f=fixture();
 const result=await f.tools.call('read_compute_run_status',{resource_id:'ssh:target-b',run_id:'run-b'},f.scope);
 assert.deepEqual(result,{id:'run-b',kind:'cluster-run',status:'running',job_id:null});
 assert.equal(f.serviceCalls[0].target,'/mcp');
 assert.equal(f.serviceCalls[0].data.params.name,'cluster_run_status');
 await assert.rejects(f.tools.call('read_compute_run_status',{resource_id:'ssh:target-a',run_id:'run-b'},f.scope),/original service/);
 await assert.rejects(f.tools.call('read_compute_run_status',{resource_id:'ssh:target-b',run_id:'run-foreign'},f.scope),/original service/);
 await assert.rejects(f.tools.call('read_compute_run_status',{resource_id:'ssh:target-b',run_id:'run-b',project_id:'forged'},f.scope),/Invalid/);
 assert.equal(f.serviceCalls.length,1);
});

test('explicit verified target prepares a draft with app-owned project and namespaced idempotency',async()=>{
 const f=fixture(),request={resource_id:'ssh:target-b',kind:'cluster-run',spec:{engine:'gpumd.sampling',cluster_id:'cluster',max_seconds:600,idempotency_key:'request-1',inputs:{'model.xyz':'model.xyz'},resources:{queue:'fixture',cpus:1,gpus:0,memory_mb:256}}};
 assert.deepEqual(await f.tools.call('prepare_compute_run',request,f.scope),{id:'new-draft',kind:'cluster-run',status:'draft'});
 const call=f.serviceCalls[0].data.params;
 assert.equal(call.name,'prepare_cluster_run');assert.equal(call.arguments.spec.project_id,'project-a');assert.match(call.arguments.spec.idempotency_key,/^[a-f0-9]{64}$/);
 assert.deepEqual(f.observed.map(({sourceId,runId,kind})=>[sourceId,runId,kind]),[['source-b','new-draft','cluster-run']]);
 await assert.rejects(f.tools.call('prepare_compute_run',{...request,spec:{...request.spec,inputs:{'model.xyz':'unselected.xyz'}}},f.scope),/this exact workflow/);
 await assert.rejects(f.tools.call('prepare_compute_run',{...request,spec:{...request.spec,cluster_id:'foreign'}},f.scope),/authorized environment or cluster/);
 assert.equal(f.serviceCalls.length,1);
});

test('chat keeps an exploratory cluster exit separate from a preflight that calls itself passed',async()=>{
 const f=fixture({workerObservation:{status:'succeeded',engine:'fixture',validation:{status:'passed'},
  scientific_validation:{status:'passed',scientific_status:'passed',run_id:'other-run'}}});
 const receipt=await f.tools.call('read_compute_run_status',{resource_id:'ssh:target-b',run_id:'run-b'},f.scope);
 assert.equal(receipt.status,'succeeded');
 assert.equal(receipt.validation.status,'passed');
 assert.equal(receipt.scientific_validation.status,'not_run');
});

test('schedule list and exact edit keep scope and the original human delegation identity',async()=>{
 const f=fixture(),target={resource_id:'ssh:target-b'};
 const listed=await f.tools.call('list_task_schedules',target,f.scope);
 assert.deepEqual(listed.schedules.map(row=>row.id),['schedule-b']);
 f.delegate('new-edit-turn');
 const edit={...target,kind:'poll',schedule_id:'schedule-b',expected_revision:3,mutation_id:'edit-1',interval_seconds:60};
 const result=await f.tools.call('attach_task_schedule',edit,f.scope);
 assert.equal(result.delegationId,'original-delegation');assert.equal(result.scope.runId,'run-b');
 await assert.rejects(f.tools.call('attach_task_schedule',{...edit,schedule_id:'other-owner'},f.scope),/exact ID and revision/);
 assert.equal(f.mutations.length,1);
});

test('a restarted owner lists its original schedules and sends exact status, stop and edits through the acquired service',async()=>{
 const f=fixture(),original=f.schedules.snapshot().sources[0].schedules[0],requests=[];
 const sourceId='replacement',resource_id='ssh:target-b',schedule_id=original.id;
 const sources=[
  {id:sourceId,schedules:[{...original,id:'new-plan',sourceId}]},
  {id:original.sourceId,schedules:[original,...['provider','threadId','projectId','taskId'].map(key=>({
   ...original,id:'other-'+key,scope:{...original.scope,[key]:'another-owner'}
  })),{...original,id:'wrong-index',sourceId:'unrelated'}]},
  {id:'unrelated',schedules:[{...original,id:'other-server',sourceId:'unrelated'}]}
 ];
 const forward=action=>(data,op)=>op.request('POST','/api/managed-schedules/'+action,data);
 const tools=createManagedComputeTools({
  resources:{...f.resources,resolveService:async()=>({sourceId,readSourceIds:[original.sourceId],kind:'ssh',supportsManagedSchedules:true}),
   async serviceRequest(_scope,request){request.checkCurrent();request.beforeScheduleDispatch?.();requests.push(request);return {status:200,data:request.data};}},
  schedules:{snapshot:()=>({sources}),status:forward('status'),stop:forward('stop'),upsert:forward('upsert')},assertWorkflow:f.assertWorkflow,
  assertRunSource:({runId,sourceId})=>runId===original.scope.runId&&sourceId===original.sourceId?'cluster-run':null,
  assertScheduleIntent:()=> 'new-user-delegation'
 });
 assert.deepEqual((await tools.call('list_task_schedules',{resource_id},f.scope)).schedules.map(item=>item.id),['new-plan',schedule_id]);
 for(const tool of ['task_schedule_status','stop_task_schedule']){
  await assert.rejects(tools.call(tool,{resource_id,schedule_id:'other-threadId'},f.scope),/not registered/);
  await tools.call(tool,{resource_id,schedule_id},f.scope);
 }
 const edit={resource_id,schedule_id,kind:'poll',expected_revision:3,mutation_id:'edit-on-original',max_runs:5};
 await tools.call('attach_task_schedule',edit,f.scope);
 assert.deepEqual(requests.map(r=>[r.target,r.expectedSourceId,r.data.sourceId,r.data.scheduleId]),[
  ['/api/managed-schedules/status',sourceId,original.sourceId,schedule_id],
  ['/api/managed-schedules/stop',sourceId,original.sourceId,schedule_id],
  ['/api/managed-schedules/upsert',sourceId,original.sourceId,schedule_id]
 ]);
 assert.equal(requests[2].data.expectedRevision,3);
 assert.equal(requests[2].data.delegationId,original.delegationId);
 assert.deepEqual(requests[2].data.scope,original.scope);
 original.revision=4;
 await tools.call('attach_task_schedule',edit,f.scope);
 assert.deepEqual(requests[3].data,requests[2].data);
 const {expected_revision:_,...unversioned}=edit;
 await assert.rejects(tools.call('attach_task_schedule',unversioned,f.scope),/exact ID and revision/);
 sources[0].schedules.push({...original,sourceId});
 for(const tool of ['task_schedule_status','stop_task_schedule','attach_task_schedule']){
  await assert.rejects(tools.call(tool,tool==='attach_task_schedule'?edit:{resource_id,schedule_id},f.scope),/Multiple original sources/);
 }
 assert.equal(requests.length,4);
});

test('a lost creation receipt on an original run is looked up through the current service without creating on a historical source',async()=>{
 const f=fixture(),original=f.schedules.snapshot().sources[0].schedules[0],sourceId='replacement',requests=[];
 const knownRunSources=new Set([original.sourceId]);
 const tools=createManagedComputeTools({
  resources:{...f.resources,resolveService:async()=>({sourceId,kind:'ssh',readSourceIds:[original.sourceId,'another-verified-source'],supportsManagedSchedules:true}),
   async serviceRequest(_scope,request){request.beforeScheduleDispatch();requests.push(request);return {status:200,data:request.data};}},
  schedules:{snapshot:()=>({sources:[]}),upsert:(data,op)=>op.request('POST','/api/managed-schedules/upsert',data)},
  assertWorkflow:f.assertWorkflow,assertScheduleIntent:()=> 'request-turn',
  assertRunSource:({sourceId,runId})=>knownRunSources.has(sourceId)&&runId===original.scope.runId?'cluster-run':null,
 });
 const create={resource_id:'ssh:target-b',kind:'poll',run_id:original.scope.runId,mutation_id:'lost-reply',max_runs:3};
 await tools.call('attach_task_schedule',create,f.scope);
 assert.equal(requests[0].expectedSourceId,sourceId);
 assert.deepEqual(requests[0].data,{sourceId,scope:original.scope,kind:'poll',mutationId:'lost-reply',maxRuns:3,delegationId:'request-turn'});
 knownRunSources.add('another-verified-source');
 await assert.rejects(tools.call('attach_task_schedule',create,f.scope),/exact run/);
 assert.equal(requests.length,1);
});

test('a reopened ordinary conversation can stop its original wake and explicitly delegate a new wake on the current source',async()=>{
 const f=fixture(),scope={...f.scope,taskId:null},owner={...f.schedules.snapshot().sources[0].schedules[0].scope,
  taskId:scheduleOwnerId(scope),runId:null};
 const old={id:'old-wake',sourceId:'original',scope:owner,kind:'wake_agent',delegationId:'original-turn'};
 const granted=[];
 const tools=createManagedComputeTools({
  resources:{...f.resources,resolveService:async()=>({sourceId:'current',readSourceIds:['original'],supportsManagedSchedules:true}),
   async serviceRequest(_scope,request){request.beforeScheduleDispatch();return {status:200,data:request.data};}},
  schedules:{snapshot:()=>({sources:[{id:'original',schedules:[old,{...old,id:'workflow-wake',scope:{...owner,taskId:'task-a'}}]}]}),
   stop:(data,op)=>op.request('POST','/api/managed-schedules/stop',data),upsert:(data,op)=>op.request('POST','/api/managed-schedules/upsert',data)},
  assertScheduleIntent:(context,operation)=>{assert.equal(context,scope);granted.push(operation);return 'fresh-human-turn';}
 });
 const target={resource_id:'ssh:target-b'};
 assert.deepEqual((await tools.call('list_task_schedules',target,scope)).schedules.map(row=>row.id),[old.id]);
 assert.deepEqual(await tools.call('stop_task_schedule',{...target,schedule_id:old.id},scope),{sourceId:'original',scheduleId:old.id});
 const created=await tools.call('attach_task_schedule',{...target,kind:'wake_agent',wake_text:'check progress',mutation_id:'wake-2'},scope);
 assert.equal(created.sourceId,'current');assert.equal(created.delegationId,'fresh-human-turn');assert.deepEqual(created.scope,owner);
 assert.deepEqual(granted,['stop','stop','upsert','upsert']);
});

test('an edit checks the saved action subtype and current delegation before sending it',async()=>{
 const f=fixture(),original=f.schedules.snapshot().sources[0].schedules[0];
 Object.assign(original,{kind:'action',action:{type:'read_log',name:'queue.out'}});
 let grant='edit-turn',sent=0;
 const tools=createManagedComputeTools({resources:{...f.resources,async serviceRequest(_scope,request){
  grant='later-turn';
  request.beforeScheduleDispatch();
  sent++;
  return {status:200,data:{}};
 }},schedules:{...f.schedules,upsert:(data,op)=>op.request('POST','/api/managed-schedules/upsert',data)},
 assertWorkflow:f.assertWorkflow,assertRunSource:()=> 'cluster-run',
 assertScheduleIntent:(_scope,_operation,args)=>{assert.deepEqual(args.action,original.action);return grant;}});
 await assert.rejects(tools.call('attach_task_schedule',{resource_id:'ssh:target-b',kind:'action',
  schedule_id:'schedule-b',expected_revision:3,mutation_id:'edit-2',interval_seconds:120},f.scope),
  {message:'managed_schedule_task_delegation_required',operationNotStarted:true});
 assert.equal(sent,0);
});

test('a workflow revoked during service approval cannot dispatch',async()=>{
 const f=fixture(),tools=createManagedComputeTools({resources:f.resources,schedules:f.schedules,assertWorkflow:f.assertWorkflow,authorizeTask:async()=>f.revoke()});
 await assert.rejects(tools.call('inspect_compute_service',{resource_id:'ssh:target-b'},f.scope),/changed/);
 assert.equal(f.serviceCalls.length,0);
});

test('validate, submit and cancel dispatch the original authorized worker operation and retain the exact safe receipt',async()=>{
 const seen=[],f=fixture({runIntent:(scope,action,args)=>seen.push([scope.threadId,action,args.run_id])});
 const args={resource_id:'ssh:target-b',run_id:'run-b'};
 const v=await f.tools.call('validate_compute_run',args,f.scope);assert.deepEqual(v.validation,{status:'passed'});assert.equal(v.status,'ready');
 const s=await f.tools.call('submit_compute_run',args,f.scope);assert.equal(s.status,'queued');assert.equal(s.job_id,'90017');
 const c=await f.tools.call('cancel_compute_run',args,f.scope);assert.equal(c.status,'running');assert.deepEqual(c.cancellation,{status:'requested'});assert.equal(c.cancel_requested,true);
 assert.deepEqual(f.serviceCalls.map(x=>x.data.params),['validate','submit','cancel'].map(action=>({name:action+'_cluster_run',arguments:{run_id:'run-b'}})));
 assert.deepEqual(f.observed.map(entry=>[entry.runId,entry.operation,entry.observation.status]),[['run-b','validate','ready'],['run-b','submit','queued'],['run-b','cancel','running']]);
 assert(seen.every(([id,,run])=>id==='thread-a'&&run==='run-b'));
});

test('submit and read retain conflicting scheduler job IDs only as unconfirmed evidence',async()=>{
 const args={resource_id:'ssh:target-b',run_id:'run-b'};
 for(const conflict of ['job_id_mismatch','terminal_outcome_mismatch','scheduler_state_mismatch']){
  const f=fixture({runIntent:()=>true,workerObservation:{status:'unknown',job_id:'521',reconciliation_evidence:{conflict,job_ids:['521','522']}}});
  for(const name of ['submit_compute_run','read_compute_run_status']){
   const result=await f.tools.call(name,args,f.scope);
   assert.equal(result.status,'unknown');assert.equal(result.operation_state,'unconfirmed');assert.equal(result.automatic_retry,false);
   assert.equal(result.job_id,null);assert.equal(result.submission_state,undefined);
   assert.deepEqual(result.reconciliation_evidence,{conflict,job_ids:['521','522']});
  }
 }
});

test('managed execution rejects missing human intent and wrong sources while permitting independent workflow runs',async()=>{
 const noIntent=fixture(),protectedValue=fixture({runIntent:()=>true,protectedTask:true});
 const exact={resource_id:'ssh:target-b',run_id:'run-b'};
 await assert.rejects(noIntent.tools.call('submit_compute_run',exact,noIntent.scope),/human run intent/);
 await assert.rejects(protectedValue.tools.call('cancel_compute_run',{...exact,resource_id:'ssh:target-a'},protectedValue.scope),/original service/);
 assert.equal(noIntent.serviceCalls.length,0);assert.equal(protectedValue.serviceCalls.length,0);
 assert.equal((await protectedValue.tools.call('validate_compute_run',exact,protectedValue.scope)).status,'ready');
 assert.equal((await protectedValue.tools.call('submit_compute_run',exact,protectedValue.scope)).status,'queued');
 assert.equal(protectedValue.serviceCalls.length,2);
});

test('an independent run in a conversation with a graph retains its normal validate and submit path',async()=>{
 const f=fixture({runIntent:()=>true,protectedTask:'different-graph-run'}),exact={resource_id:'ssh:target-b',run_id:'run-b'};
 assert.equal((await f.tools.call('validate_compute_run',exact,f.scope)).status,'ready');
 assert.equal((await f.tools.call('submit_compute_run',exact,f.scope)).status,'queued');
 assert.equal(f.serviceCalls.length,2);
});
