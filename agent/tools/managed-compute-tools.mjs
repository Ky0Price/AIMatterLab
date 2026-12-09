import {managedServiceTools as definitions} from '../../contracts/agent/managed-compute-capabilities.mjs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {scheduleOwnerId,parentlessScheduleProject} from '../../desktop/platform/schedule-owner.mjs';
import {clusterReceiptConflict,observedClusterJobId,scientificRunStatus,workerRunOperationFailure} from '../../contracts/compute/run-operation-receipt.mjs';

const runActions=new Map([
 ['validate_compute_run','validate'],['submit_compute_run','submit'],['cancel_compute_run','cancel']
]);
const byName=new Map(definitions.map(value=>[value.name,value.inputSchema]));
const readOnlyTools=new Set(definitions.filter(tool=>tool.annotations.readOnlyHint).map(tool=>tool.name));
const record=value=>value&&typeof value==='object'&&!Array.isArray(value);
function valid(value,rules,field='arguments'){
 if(rules.enum)return rules.enum.includes(value);
 if(rules.type==='string')return typeof value==='string'&&value.length>=rules.minLength&&value.length<=rules.maxLength&&!value.includes('\0');
 if(rules.type==='number')return Number.isFinite(value)&&value>=rules.minimum&&value<=rules.maximum;
 if(rules.type==='integer')return Number.isSafeInteger(value)&&value>=rules.minimum&&value<=rules.maximum;
 if(rules.type==='boolean')return typeof value==='boolean';
 if(!record(value)||rules.maxProperties&&Object.keys(value).length>rules.maxProperties)return false;
 if(rules.additionalProperties===true)return true;
 if(rules.additionalProperties?.type==='string')return Object.entries(value).every(([key,item])=>key.length<=512&&typeof item==='string'&&item.length<=4096);
 const missing=rules.required.find(key=>!Object.hasOwn(value,key));
 if(missing)throw deny('Invalid managed compute tool arguments: missing '+field+'.'+missing);
 return Object.entries(value).every(([key,item])=>Object.hasOwn(rules.properties,key)&&valid(item,rules.properties[key],field+'.'+key));
}
const logTools={run:'read_log','cluster-run':'cluster_read_log'};
const statusTools={run:'run_status','cluster-run':'cluster_run_status'};
const collectTools={run:'collect_artifacts','cluster-run':'collect_cluster_artifacts'};
const artifactTools={run:'read_artifact','cluster-run':'read_cluster_result'};
const inputTools={run:'read_run_input','cluster-run':'read_cluster_input'};
const scheduleOwner=(item,sourceId,scope)=>item.sourceId===sourceId&&['provider','threadId','taskId','projectId'].every(key=>item.scope?.[key]===scope[key]);
const deny=message=>Object.assign(Error(message),{operationNotStarted:true});

function observedRun(value,{kind,runId,projectId}){
 if(!record(value)||value.id!==runId||value.project_id!==projectId||typeof value.status!=='string'||!value.status||value.status.length>64)throw Error('The observed run does not match this project and original service');
 if(kind==='cluster-run'&&value.kind!==undefined&&value.kind!=='cluster-run'||kind==='run'&&value.kind==='cluster-run')throw Error('The worker returned a different run kind');
 const bounded=value=>typeof value==='string'&&value.length>0&&value.length<=128?value:null;
 const connection=value.connection_action;
 const evidence=kind==='cluster-run'&&clusterReceiptConflict(value);
 if(evidence){
  return {id:value.id,kind,status:'unknown',job_id:null,reconciliation_evidence:evidence,
   operation_state:'unconfirmed',automatic_retry:false,next_step:'Check the conflicting receipts on this original worker before another write.'};
 }
 return {id:value.id,kind,status:value.status,job_id:bounded(value.job_id),
  ...(record(value.validation)?{validation:{status:bounded(value.validation.status)}}:{}),
  ...(record(value.validation)||record(value.scientific_validation)?{scientific_validation:{status:scientificRunStatus(value)}}:{}),
  ...(record(value.execution_check)?{execution_check:{status:bounded(value.execution_check.status),required:value.execution_check.required===true}}:{}),
  ...(record(value.cancellation)?{cancellation:{status:bounded(value.cancellation.status)}}:{}),
  ...(typeof value.cancel_requested==='boolean'?{cancel_requested:value.cancel_requested}:{}),
  ...(kind==='cluster-run'&&connection?.kind==='authenticate_original_run'&&connection.code==='needs_human_auth'&&connection.runId===runId
    ?{connection_action:{kind:connection.kind,code:connection.code,runId}}:{})};
}
/** The model selects an acquired resource and operation. Main supplies every owner and worker identity. */
export function createManagedComputeTools({resources,schedules,assertWorkflow,authorizeTask=async()=>{},assertScheduleIntent,requestScheduleApproval,assertRunIntent,assertRunSource,runProject,captureRunPreparation,onRunObserved=()=>{},nextObservationStartedAt=Date.now,requestResourceChoice,getPresetOverlay=()=>null}){
 function scheduleIntent(scope,operation,args){
  try{
   const delegation=assertScheduleIntent?.(scope,operation,args);
   if(typeof delegation!=='string'||!delegation)throw deny('managed_schedule_task_delegation_required');
   return delegation;
  }catch(error){throw Object.assign(error,{operationNotStarted:true});}
 }
 async function checkedOwner(scope,resourceId){
  if(scope?.checkCurrent?.()!==true||!scope.threadId)throw deny('managed_compute_context_changed');
  const task=scope.taskId?assertWorkflow(scope):null;
  if(task)await authorizeTask(task,scope,resourceId);
  const assertCurrent=()=>{if(scope.checkCurrent()!==true||task&&assertWorkflow(scope).id!==task.id)throw Error('managed_compute_context_changed');};
  assertCurrent();
  return {task,assertCurrent};
 }
 async function checkedSource(scope,resourceId,args,readStatus){
  const {task,assertCurrent}=await checkedOwner(scope,resourceId);
  const service=await resources.resolveService(scope,resourceId,{newExecution:!!args?.spec,runId:args?.run_id,readStatus,clusterId:args?.spec?.cluster_id,targetId:args?.spec?.resources?.queue_target_id});
  assertCurrent();
  if(typeof service?.sourceId!=='string'||!service.sourceId)throw Error('managed_compute_service_changed');
  return {task,service,sourceId:service.sourceId,assertCurrent};
 }
 function runKind({task,scope,runId,sourceId,resourceId,kind,readStatus}){
  const actual=assertRunSource?.({task,scope,runId,sourceId,resourceId,kind,readStatus});
  if(!['run','cluster-run'].includes(actual)||kind&&kind!==actual)throw Error('Select an exact run linked to this conversation and original service');
  return actual;
 }
 function runInputs(task,scope,inputs,service){
  const relative=value=>typeof value==='string'&&value.length>0&&!value.includes('\\')&&!value.includes('\0')&&!value.startsWith('/')&&value.split('/').every(part=>part&&part!=='.'&&part!=='..');
  if(!task){
   return Object.fromEntries(Object.entries(inputs).map(([name,file])=>{
    if(!relative(name)||!relative(file.startsWith('/')?file.slice(1):file))throw deny('Use a file under an input root authorized on this worker');
    if(!file.startsWith('/')&&!service.projectInputRoot)throw deny('The original worker project input directory is unavailable');
    return [name,file.startsWith('/')?file:path.posix.join(service.projectInputRoot,file)];
   }));
  }
  const candidateFiles=[...(task.parameters?.files||[]),...(task.authoring?.generatedInputs||[]),...(task.authoring?.compositionFiles||[]),...(task.authoring?.imports||[]).filter(row=>row.status==='passed').map(row=>row.path)];
  const selected=new Set(candidateFiles.map(value=>scope.inputRoot&&typeof value==='string'&&value.startsWith(scope.inputRoot+'/')?path.posix.relative(scope.inputRoot,value):value).filter(relative));
  if(!Object.entries(inputs).every(([name,file])=>relative(name)&&relative(file)&&selected.has(file)))throw Error('Run inputs must be selected or generated for this exact workflow');
  if(service.conversationScoped){
   if(!scope.inputRoot||service.projectInputRoot!==scope.inputRoot)throw deny('Restore the original worker that owns the selected workflow inputs');
   return Object.fromEntries(Object.entries(inputs).map(([name,file])=>[name,path.posix.join(service.projectInputRoot,file)]));
  }
  return inputs;
 }
 async function callWorker(scope,{resourceId,sourceId},assertCurrent,name,args,dispatch,signal,toolCallId){
  const rpcId='managed-run-operation',data={jsonrpc:'2.0',id:rpcId,method:'tools/call',params:{name,arguments:args}};
  const response=await resources.serviceRequest(scope,{resourceId,expectedSourceId:sourceId,method:'POST',target:'/mcp',mcp:true,data,timeoutMs:20000,checkCurrent:assertCurrent,onDispatch:dispatch,...signal?{signal}:{},...toolCallId?{toolCallId}:{}});
  assertCurrent();
  const failure=workerRunOperationFailure(response,rpcId);
  if(failure)throw Object.assign(Error(failure.message),{workerFailure:failure});
  if(response?.status!==200||response.data?.jsonrpc!=='2.0'||response.data.id!==rpcId||response.data.error||response.data.result?.isError)throw Error('The original worker did not confirm the requested run operation');
  const blocks=response.data.result?.content,text=Array.isArray(blocks)&&blocks.length===1&&blocks[0].type==='text'&&blocks[0].text;
  if(typeof text!=='string'||Buffer.byteLength(text)>256*1024)throw Error('The worker reply exceeds the run tool limit');
  try{return JSON.parse(text);}catch{throw Error('The worker returned an invalid run receipt');}
 }
 async function call(name,args,scope,{signal,toolCallId}={}){
  if(resources.owns(name)){
   const receipt=await resources.callTool(name,args,scope,{signal});
   if(name!=='acquire_compute_resource'||receipt.status!=='choice_required'||!requestResourceChoice)return receipt;
   const confirm=resources.bindComputeChoice(scope,receipt.candidates.map(candidate=>candidate.resourceId));
   return requestResourceChoice(scope,receipt,{access:args.access,signal,confirm});
  }
  const operation={dispatched:false,readOnly:readOnlyTools.has(name),run:null,observationStartedAt:0,toolCallId};
  try{return await perform(name,args,scope,operation,signal);}catch(error){
   throw Object.assign(error,{operationDispatched:operation.dispatched,readOnlyOperation:operation.readOnly,...operation.run});
  }
 }
 async function perform(name,args,scope,operation,signal){
  const shape=byName.get(name);
  if(!shape||!valid(args,shape))throw deny('Invalid managed compute tool arguments');
  const dispatch=()=>{
   operation.dispatched=true;
   operation.observationStartedAt=nextObservationStartedAt();
  };
  const preparation=name==='prepare_compute_run'?captureRunPreparation?.(scope):undefined;
  if(name==='read_queue_billing'||name==='record_queue_billing'){
   const {assertCurrent}=await checkedOwner(scope,args.resource_id);
   const receipt=await resources.queueBilling(scope,args,{record:name==='record_queue_billing'});assertCurrent();return receipt;
  }
  if(name==='inspect_compute_service'){
   const {assertCurrent}=await checkedOwner(scope,args.resource_id);
   const result=await resources.inspectService(scope,args.resource_id,{probeScheduler:args.probe_scheduler===true});
   assertCurrent();return result;
  }
  const {task,service,sourceId,assertCurrent}=await checkedSource(scope,args.resource_id,args,name==='read_compute_run_status').catch(error=>{
   // Only read-only checks have run for this tool operation.
   throw Object.assign(error,{operationNotStarted:true});
  });
  const {resource_id:resourceId,run_id:runId,schedule_id:scheduleId}=args;
  const source={resourceId,sourceId};
  const serviceKind={ssh:'cluster-run',wsl:'run'}[service.kind];
  const runScope=(id,originalSourceId,readStatus)=>({task,scope,runId:id,sourceId:originalSourceId,resourceId,kind:serviceKind,readStatus});
  const actualProject=(id,originalSourceId=sourceId,readStatus=false)=>service.conversationScoped?runProject?.(runScope(id,originalSourceId,readStatus)):scope.projectId;
  const anchor=(id,readStatus,originalSourceId=sourceId)=>runKind(runScope(id,originalSourceId,readStatus));
  function readableRunSource(id,readStatus){
   if(!service.readSourceIds?.length||assertRunSource?.(runScope(id,sourceId,readStatus)))return sourceId;
   const matches=[...new Set(service.readSourceIds)].filter(original=>assertRunSource?.(runScope(id,original,readStatus)));
   if(matches.length!==1)throw deny('Select an exact run linked to this conversation and original service');
   return matches[0];
  }
  if(name==='prepare_compute_run'){
   const {kind,spec}=args,cluster=kind==='cluster-run';
   if(spec.activation_id&&(!cluster||!spec.engine.startsWith('private.')))throw deny('Choose the installed cluster tool for the selected activation');
   if(!cluster&&spec.max_seconds===undefined)throw deny('Select the duration for this local allocation');
   if(spec.paid_conditions&&(!cluster||!spec.resources?.queue_target_id))throw deny('Select the registered paid queue for these terms');
   if(cluster?!(service.clusterIds||[]).includes(spec.cluster_id)||spec.environment_id!==undefined||spec.gpu!==undefined||spec.local_resources!==undefined:!(service.environmentIds||[]).includes(spec.environment_id)||spec.gpu===undefined||spec.cluster_id!==undefined||spec.resources!==undefined)throw Error('Choose the matching authorized environment or cluster and its required run parameters');
   const inputs=runInputs(task,scope,spec.inputs,service);
   const idempotency_key=createHash('sha256').update(JSON.stringify([scope.provider,scope.threadId,scope.taskId,scope.projectId,sourceId,spec.idempotency_key,...preparation?[preparation.turnId]:[]])).digest('hex');
   const presetOverlay=getPresetOverlay?.();
   const value=await callWorker(scope,source,assertCurrent,cluster?'prepare_cluster_run':'prepare_run',{spec:{...spec,inputs,project_id:scope.projectId,idempotency_key,...presetOverlay?{preset_overlay:presetOverlay}:{}}},dispatch,signal);
   if(!record(value)||typeof value.id!=='string'||(service.conversationScoped?!/^workflow-scope-[a-f0-9]{48}$/.test(value.project_id):value.project_id!==scope.projectId)||!['prepared','draft','ready','needs_auth','needs_human_auth'].includes(value.status))throw Error('The original worker did not return an exact prepared draft receipt');
   if(['prepared','draft','ready'].includes(value.status)){
    const entry={scope,task,sourceId,resourceId,kind,runId:value.id,operation:'prepare',workerProjectId:value.project_id,observationStartedAt:operation.observationStartedAt,observation:observedRun(value,{kind,runId:value.id,projectId:value.project_id})};
    const newlyLinked=await onRunObserved(entry);
    assertCurrent();
    if(newlyLinked!==false)preparation?.record(entry);
   }
   assertCurrent();return {id:value.id,kind,status:value.status,...value.billing?{billing:value.billing}:{}};
  }
  if(name==='read_compute_run_status'||name==='read_compute_run_log'){
   const readLog=name==='read_compute_run_log';
   const originalSourceId=readableRunSource(runId,!readLog);
   const kind=anchor(runId,!readLog,originalSourceId);
   operation.run={originalRunId:runId,originalRunKind:kind};
   const value=await callWorker(scope,source,assertCurrent,(readLog?logTools:statusTools)[kind],{run_id:runId,...readLog?{name:args.name,offset:args.offset??0}:{}},dispatch);
   anchor(runId,!readLog,originalSourceId);
   if(readLog)return value;
   const observation=observedRun(value,{kind,runId,projectId:actualProject(runId,originalSourceId,true)});
   await onRunObserved({scope,task,sourceId:originalSourceId,observedSourceId:sourceId,resourceId,kind,runId,operation:'status',observationStartedAt:operation.observationStartedAt,observation});assertCurrent();return originalSourceId===sourceId?observation:{...observation,original_source_id:originalSourceId,observed_source_id:sourceId};
  }
  if(['collect_compute_artifacts','read_compute_artifact','read_compute_run_input'].includes(name)){
   const originalSourceId=readableRunSource(runId,false);
   const kind=anchor(runId,false,originalSourceId);
   operation.run={originalRunId:runId,originalRunKind:kind};
   const workerTool=name==='collect_compute_artifacts'?collectTools[kind]:name==='read_compute_artifact'?artifactTools[kind]:inputTools[kind];
   const payload={run_id:runId,...(args.name?{name:args.name}:{}),...(args.names?{names:args.names}:{}),...(args.offset!==undefined?{offset:args.offset}:{})};
   const value=await callWorker(scope,source,assertCurrent,workerTool,payload,dispatch);
   anchor(runId,false,originalSourceId);
   return value;
  }
  if(name==='resume_compute_run'||name==='revise_compute_run'){
   const isResume=name==='resume_compute_run';
   const kind=anchor(runId);
   if(isResume&&kind!=='run')throw deny('Continuation runs through resume_compute_run currently support local worker runs');
   operation.run={originalRunId:runId,originalRunKind:kind};
   const workerTool=isResume?'resume_run':(kind==='cluster-run'?'revise_cluster_run':'revise_run');
   const payload=isResume?{run_id:runId,parameters:args.parameters}:{run_id:runId,...(args.spec?{spec:args.spec,changes:args.spec}:{}),...(args.edits?{edits:args.edits}:{})};
   const value=await callWorker(scope,source,assertCurrent,workerTool,payload,dispatch,signal);
   const observation=observedRun(value,{kind,runId:value.id,projectId:value.project_id||actualProject(runId)});
   await onRunObserved({scope,task,sourceId,resourceId,kind,runId:value.id,workerProjectId:value.project_id,operation:isResume?'resume':'revise',observationStartedAt:operation.observationStartedAt,observation});
   assertCurrent();
   return {id:value.id,kind,status:value.status,...(value.preset_overlay?{preset_overlay:value.preset_overlay}:{})};
  }
  const runAction=runActions.get(name);
  if(runAction){
   const kind=anchor(runId);
   operation.run={originalRunId:runId,originalRunKind:kind};
   const checkOperation=()=>{
    assertCurrent();anchor(runId);
    if(typeof assertRunIntent!=='function')throw deny('Explicit authorized human run intent is required');
    if(assertRunIntent(scope,runAction,args,sourceId)===false)throw deny('This run operation needs a current instruction from the user');
   };
   checkOperation();
   let value;
   try{
    value=await callWorker(scope,source,checkOperation,runAction+(kind==='cluster-run'?'_cluster_run':'_run'),{run_id:runId},dispatch,signal,runAction==='submit'?operation.toolCallId:undefined);
   }catch(error){
    if(runAction==='submit'&&kind==='cluster-run')void schedules.refresh?.(sourceId).catch(()=>{});
    throw error;
   }
   const observation=observedRun(value,{kind,runId,projectId:actualProject(runId)});
   await onRunObserved({scope,task,sourceId,resourceId,kind,runId,operation:runAction,observationStartedAt:operation.observationStartedAt,observation});
   assertCurrent();
   if(observation.reconciliation_evidence?.conflict)return observation;
   if(runAction==='submit'&&kind==='cluster-run'&&observation.status==='unknown'&&observedClusterJobId(observation.job_id))
    return {...observation,submission_state:'confirmed',automatic_retry:false,next_step:'Read the scheduler state of this exact original run.'};
   return observation.status==='unknown'?{...observation,operation_state:'unconfirmed',automatic_retry:false,
    next_step:'Read the status of this exact original run before another write.'}:observation;
  }
  const owner={provider:scope.provider,threadId:scope.threadId,taskId:scheduleOwnerId(scope),projectId:parentlessScheduleProject(scope)};
  const scheduleProject=(runId,original)=>runId?actualProject(runId,original):parentlessScheduleProject(scope);
  const visibleSources=new Set([sourceId,...(service.readSourceIds||[])]);
  const ownedSchedules=()=>schedules.snapshot().sources
   .filter(source=>visibleSources.has(source.id))
   .flatMap(source=>source.schedules.filter(item=>scheduleOwner(item,source.id,{...owner,projectId:scheduleProject(item.scope?.runId,source.id)})));
  function exactSchedule(id){
   const matches=ownedSchedules().filter(item=>item.id===id);
   if(matches.length>1)throw deny('Multiple original sources contain this schedule ID; check the original schedule in the desktop.');
   return matches[0];
  }
  const operationFor=beforeScheduleDispatch=>({assertCurrent,request:async(method,target,data)=>{
   assertCurrent();
   const observed=await resources.resolveService(scope,resourceId);
   if(observed?.sourceId!==sourceId)throw deny('The acquired resource changed its original service identity');
   const result=await resources.serviceRequest(scope,{resourceId,expectedSourceId:sourceId,method,target,data,checkCurrent:assertCurrent,beforeScheduleDispatch,onDispatch:dispatch});
   assertCurrent();
   if(result?.status!==200)throw Error('The original service did not confirm the schedule request');
   return result.data;
  }});
  async function confirmSchedule(action,selection,details){
   let intent;
   try{intent=scheduleIntent(scope,action,selection);}catch(error){
    if(error.message!=='managed_schedule_task_delegation_required'||!requestScheduleApproval)throw error;
    const approval=await requestScheduleApproval(scope,action,selection,details,{signal});
    assertCurrent();
    return approval;
   }
   return {intent,assert(){
    if(scheduleIntent(scope,action,selection)!==intent)throw deny('managed_schedule_task_delegation_required');
   }};
  }
  if(name==='list_task_schedules')return {schedules:ownedSchedules()};
  if(!service.supportsManagedSchedules)throw deny('managed_compute_worker_update_required');
  if(name==='task_schedule_status'||name==='stop_task_schedule'){
   const item=exactSchedule(scheduleId);
   if(!item)throw Error('This schedule is not registered to this conversation on the original service');
   if(item.scope.runId)anchor(item.scope.runId,true,item.sourceId);
   const stopping=name==='stop_task_schedule';
   const approval=stopping?await confirmSchedule('stop',args,{schedule_id:scheduleId,name:item.name,kind:item.kind,run_id:item.scope.runId}):null;
   const result=await schedules[stopping?'stop':'status']({sourceId:item.sourceId,scheduleId},operationFor(approval?.assert));
   assertCurrent();return result;
  }
  const {kind,key:requestedKey,name:displayName,mutation_id:mutationId,expected_revision:expectedRevision,interval_seconds:intervalSeconds,max_runs:maxRuns,expires_at:expiresAt,timeout_seconds:timeoutSeconds,action,script,wake_text:wakeText}=args;
  const editing=expectedRevision!==undefined||scheduleId!==undefined;
  const previous=editing?exactSchedule(scheduleId):null;
  // The worker checks mutation replay before revision CAS. Its committed receipt
  // can already be in the index when the requesting conversation retries.
  if(editing&&(!previous||expectedRevision===undefined||previous.kind!==kind||requestedKey!==undefined&&requestedKey!==previous.key||runId!==undefined&&runId!==previous.scope.runId||typeof previous.delegationId!=='string'))throw Error('Read the current schedule and use its exact ID and revision when editing');
  const targetRun=runId??previous?.scope.runId??null,key=requestedKey??previous?.key;
  if(kind!=='wake_agent'||targetRun){
   // A run bound only to an older source may recover a lost creation receipt.
   // The main process checks that binding again and limits the worker to replay.
   const runSource=previous?.sourceId??readableRunSource(targetRun,false);
   anchor(targetRun,false,runSource);
  }
  if(!editing&&(kind==='wake_agent'&&!wakeText||kind==='action'&&!action||kind==='script'&&(!script||!key)))throw Error('Schedule payload does not match the selected operation');
  const effectiveIntent=kind==='action'&&action===undefined&&previous?{...args,action:previous.action}:args;
  const {resource_id:_resource,mutation_id:_mutation,...details}=effectiveIntent;
  const approval=await confirmSchedule('upsert',effectiveIntent,{...details,run_id:targetRun});
  const delegationId=previous?previous.delegationId:approval.intent;
  const planSourceId=previous?.sourceId??sourceId;
  const request=Object.fromEntries(Object.entries({sourceId:planSourceId,...(previous&&planSourceId!==sourceId?{scheduleId}:{}),
   scope:{...owner,projectId:scheduleProject(targetRun,planSourceId),runId:targetRun},kind,key,name:displayName,mutationId,expectedRevision,intervalSeconds,maxRuns,expiresAt,timeoutSeconds,action,script,wakeText,delegationId}).filter(([,value])=>value!==undefined));
  const result=await schedules.upsert(request,operationFor(approval.assert));
  assertCurrent();return result;
 }
 return {tools:()=>[...resources.tools(),...definitions],owns:name=>resources.owns(name)||byName.has(name),call};
}
