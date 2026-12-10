import {isDeepStrictEqual as equal} from 'node:util';
import {createVerifiedWorkerScope} from '../compute/verified-worker-scope.mjs';
import {historySourceId} from './workflow-history-source.mjs';
import {assertConfirmedDeployment,assertDeploymentWorker} from './deployment-state.mjs';
import {isSshWorkerBinding,sameSshWorkerData,sameWorkerBinding,taskWorkerSource} from '../../../contracts/compute/task-worker-binding.mjs';
import {parameterValue,setParameter} from '../../../contracts/workflows/task-fields.mjs';
import {executionRoadmap,validateRoadmap,withRoadmapPrerequisites} from '../../../contracts/workflows/roadmap.mjs';
import {linuxPath} from '../../../contracts/transport-policy.mjs';
import {validDeployment} from '../../../contracts/compute/deployment.mjs';
import {ensureWorkflowDeploymentScope} from './workflow-deployment-scope.mjs';
import {readTurnInputManifest} from '../../../contracts/agent/turn-input-index.mjs';
import {projectRoadmapEvidence} from './roadmap-evidence.mjs';
import {redactTranscriptText} from '../../../contracts/agent/transcript-sanitizer.mjs';
import {createRoadmapAttempts,roadmapExecutionId,roadmapAttemptView,assertRoadmapReceipt,roadmapDigest,roadmapHash} from './roadmap-attempts.mjs';
import {checkDelegatedGraphInputs,checkDelegatedSnapshot,delegatedRoadmapRevision} from './roadmap-delegated-plan.mjs';

const hash=roadmapHash;
const executionId=roadmapExecutionId;
const index='roadmap-execution-index';
const roadmapPath=route=>'/api/workflow/roadmap/'+route;
function request(value,keys){
 if(!value||!equal(Object.keys(value).sort(),[...keys].sort())||typeof value.taskId!=='string'||!value.taskId)throw Error('Invalid roadmap request');
}
const receiptIdentity=row=>row&&[row.id,row.task_id,row.snapshot_sha256,row.worker_binding,row.job_record_schema??1,row.confirmed_at];
const historyOrigin=({sourceId,generation,binding})=>({sourceId,...(generation!==undefined?{generation}:{}),kind:isSshWorkerBinding(binding)?'cluster':'local'});
function assertRoadmapSchema(health){
 if(health?.roadmap_execution_schema!==1)throw Error('此作业服务尚未提供流程图执行接口。');
}

export function canReadSshRoadmapReceipt(original,originalFormat,actual,format){
 return Number.isSafeInteger(format)&&format>=1&&sameSshWorkerData(original,actual)&&
  (equal(original,actual)||(originalFormat??1)===format);
}

export function observedSshRoadmapFormat(original,actual,health){
 assertRoadmapSchema(health);
 if(!sameSshWorkerData(original,{...actual,root:health.root,hostIdentity:health.hostIdentity})||
  health.runtime!==actual.runtime||(health.runtime_id??health.runtimeId)!==actual.runtimeId)throw Error('原流程的 SSH 作业服务来源尚未核对。');
 const format=health.job_record_schema??1;
 if(!Number.isSafeInteger(format)||format<1)throw Error('作业记录格式尚未核对。');
 return format;
}

function assertGraphDefinition(health,plan){
 const semantic=plan.roadmap.steps.some(step=>step.depends_on!==undefined||step.components!==undefined||
  plan.roadmap.tool_group&&step.tool.startsWith('private.'));
 if(semantic&&health?.roadmap_definition_schema!==2)throw Error('此作业服务尚不支持步骤依赖、语义组件或资源私有工具组。请使用支持此定义的作业服务来核对。');
}

function registeredGroup(ref,groups,packages){
 const group=groups.read(ref);
 if(!equal(ref,{id:group.id,version:group.version})||!group.definition_text)throw Error('Unknown frozen tool group');
 const features=Object.create(null);
 for(const step of group.compiled.steps){
  const pkg=packages.read({package_id:step.tool_id,package_version:step.package_version});
  const feature=pkg.manifest.functions.find(item=>item.id===step.function_id);
  if(!feature||feature.engine!==step.engine||pkg.package_version!==step.package_version)throw Error('Frozen tool function changed');
  features[step.id]={package_version:pkg.package_version,function_id:feature.id,source_commit:pkg.source_commit,manifest_sha256:pkg.manifest_sha256,
    engine:feature.engine,command:feature.operation.command,entrypoint_sha256:pkg.files?.find(item=>item.path===feature.entrypoint)?.sha256||null,
    inputs:Object.fromEntries(feature.inputs.map(port=>[port.id,{type:port.type,format:port.format}])),
    outputs:Object.fromEntries(feature.outputs.map(port=>[port.id,{type:port.type,format:port.format}])),
    parameter_ids:feature.parameters.map(param=>param.id),parameters:step.parameters};
 }
 return {definition_text:group.definition_text,features};
}

export function createRoadmapController({worker,current,getSettings,getTask,catalog,groups,packages,assertIdle,confirm,approvePaidQueue,allocateWorkspace,sessionWorkspace=()=>null,toolExecutionTarget=()=>null,completed,sources=()=>[],getPresetOverlay=()=>null,resolveObservedDelegation}){

 const scope=createVerifiedWorkerScope({worker,current,getSettings,label:'Roadmap',allowSsh:true});
 const pendingObservations=new Set(),attempts=createRoadmapAttempts(catalog);
 function owned(taskId){
  const owner=current(),task=getTask(taskId);
  if(task?.id!==taskId||task.workflowVersion!==2||owner?.taskId!==taskId||owner?.provider!==task.provider||!task.threadId||owner.threadId!==task.threadId)throw Error('请先打开此流程所属的会话。');
  return task;
 }
 function deploymentOwner(taskId){
  const task=owned(taskId);
  assertDeploymentWorker(task,worker);
  return task;
 }
 function plan(task,environments,delegated){
  assertConfirmedDeployment(task);
  const config=delegated?.config??task.deployment?.config;
  const actual=delegated?.worker??worker;
  const remote=actual.identity?.kind==='ssh';
  if(!task.roadmap||config?.target!==(remote?'cluster':'local')||!delegated&&(!task.deployment.workerBinding||!sameWorkerBinding(task.deployment.workerBinding,actual)))throw Error('请先保存所选计算资源，并连接此流程的原作业服务。');
  if(config.localPurpose==='compute'&&(remote||actual.connection?.health?.local_compute_schema!==1))throw Error('正式本地计算需要支持硬配额的本地作业服务。');
  const existing=delegated?.session??(remote&&!delegated&&task.workspaceChoice==='pending'?sessionWorkspace(task):null);
  if(task.workspaceChoice==='pending'&&!existing&&!delegated)throw Error('请先选择此流程的工作区。');
  let parameters=structuredClone(task.parameters);
  for(const input of task.roadmap.resources.filter(resource=>resource.field)){
   const value=parameterValue(parameters,input.field);
   if(typeof value==='string'&&value)parameters=setParameter(parameters,input.field,linuxPath(value));
   if(Array.isArray(value))parameters=setParameter(parameters,input.field,value.map(path=>typeof path==='string'&&path?linuxPath(path):path));
  }
  if(!environments||typeof environments!=='object'||Array.isArray(environments)||Object.entries(environments).some(([key,id])=>!task.roadmap.steps.some(step=>step.id===key)||typeof id!=='string'||!id.length||id.length>128))throw Error('Invalid per-node environment selection');
  // The stale check, worker review and dispatch all see the same scientific plan.
  const roadmap=executionRoadmap(task.roadmap);
  const group=roadmap.tool_group?registeredGroup(roadmap.tool_group,groups,packages):null;
  if(group)validateRoadmap(withRoadmapPrerequisites(roadmap,JSON.parse(group.definition_text).steps));
  const presetOverlay=getPresetOverlay?.();
  return {task_id:task.id,name:task.name,original_request:task.request||task.name,
   ...presetOverlay?{preset_overlay:presetOverlay}:{},
   workspace:existing?{choice:'session',id:existing.workspace_id,root:existing.path}:delegated?{choice:'resource',id:delegated.workspace.workspaceId,root:delegated.workspace.root}:{
    choice:task.workspaceChoice??null,id:task.workspace?.id??null,root:task.workspace?.root??null},
   revision:{parameters:task.parameterRevision||0,deployment:task.deployment?.revision??0},
   ...(group?{tool_group:group}:{}),node_environments:structuredClone(environments),
   roadmap:structuredClone(roadmap),parameters,target:{project_id:config.projectId,gpu:config.gpu??0,max_seconds:config.maxSeconds,
    ...(remote?{cluster_id:config.targetId,resources:Object.fromEntries(Object.entries(config.resources).filter(([key,v])=>v!==''&&(!config.queueSelection||!['queue','account'].includes(key)))),
      conversation:{provider:task.provider,thread_id:task.threadId}}:{environment_id:config.targetId,...config.localPurpose==='compute'?{local_resources:{cpus:config.resources.cpus,memory_mb:config.resources.memory_mb}}:{}})}};
 }
 function privateToolTarget(task,source){
  if(!source.target.cluster_id||!source.roadmap.steps.some(step=>step.tool?.startsWith('private.')))return null;
  const target=toolExecutionTarget(task);
  if(!target?.resourceId||!target.workspaceId)throw Error('请核对此流程原 SSH 资源的工具工作区。');
  return target;
 }
 async function authorizePlan(task,source,guard,toolTarget,onBilling=()=>{},delegated){
  if(delegated?.projectId){if(delegated.billing)onBilling(delegated.billing);return {...source,target:{...source.target,project_id:delegated.projectId}};}
  const graph=source.roadmap,remote=!!source.target.cluster_id;
  const localInputs=graph.resources.filter(file=>graph.inputs.includes(file.id))
   .flatMap(file=>[parameterValue(source.parameters,file.field)].flat())
   .filter(file=>typeof file==='string'&&file);
  let userSeconds=source.target.max_seconds;
  const projectId=await ensureWorkflowDeploymentScope(delegated?.worker??worker,task,validDeployment(delegated?.config??task.deployment.config),{
   ...toolTarget,engines:graph.steps.map(step=>step.tool),localInputs:delegated?.inputRoots??localInputs,environments:remote?[]:Object.values(source.node_environments),
   ...delegated?.verifyScopedWalltime?{verifyRegisteredTarget:delegated.verifyScopedWalltime}:{},
   approvePaidQueue:async review=>{
    const exact={...review,nodes:graph.steps.map(step=>step.id),task_revision:source.revision};
    const result=delegated?await delegated.approvePaidQueue(exact,guard):await approvePaidQueue?.(task,exact,guard);
    guard();if(result?.authorization){userSeconds=result.user_max_seconds??userSeconds;onBilling(result);}
    return result;
   },
  },guard);
  return {...source,target:{...source.target,project_id:projectId,max_seconds:userSeconds}};
 }
 async function start(taskId){
  deploymentOwner(taskId);
  const ticket=await scope.verified();ticket.assert();deploymentOwner(taskId);
  assertRoadmapSchema(worker.connection.health);
  return ticket;
 }
 const post=(route,data)=>worker.request('POST',roadmapPath(route),data);
 const delegatedRows=taskId=>catalog.list('roadmap-submission-attempt').filter(row=>row.taskId===taskId);
 async function delegatedObservation(task,owner,row,origin,{guardReceipt=()=>{},confirmedAt,focused}={}){
  const sourceId=historySourceId(row.source?.binding);
  if(!sourceId||(row.source.sourceId!==undefined&&row.source.sourceId!==sourceId)||(origin&&origin.sourceId!==sourceId))
   throw Error('无法核对原作业服务。');
  const assertStatus=state=>{
   assertRoadmapReceipt(row,state);
   if(confirmedAt!==undefined&&state.confirmed_at!==confirmedAt)throw Error('无法核对原执行回执。');
   if(Object.keys(state.initial_private_versions??{}).length)throw Error('Private workflow data is not available through this receipt.');
  };
  const originalIdentity=({status,confirmedAt,...identity})=>identity;
  const identity=structuredClone(originalIdentity(row));
  const guard=()=>{
   guardReceipt();
   const saved=attempts.forOwner(row.id,owner),live=owned(task.id);
   const projectId=live.authoring?.projectId||live.projectId;
   if(!equal(current(),owner)||(projectId&&projectId!==row.projectId)||!saved||
      (focused&&(saved.status!=='received'||!Number.isFinite(saved.confirmedAt)||saved.confirmedAt!==confirmedAt))||!equal(originalIdentity(saved),identity))
    throw Error('此流程的原会话或授权已变化。');
  };
  guard();if(!resolveObservedDelegation)throw Error('无法核对此流程的原授权。');
  const port=await resolveObservedDelegation(owner,task,row,guard,origin);
  const assert=()=>{guard();port.assertCurrent();};assert();
  const proof=port.proof;
  if(origin&&(proof?.sourceId!==origin.sourceId||proof.generation!==origin.generation))throw Error('无法核对原作业服务。');
  return {binding:row.source.binding,delegated:true,generation:proof?.generation,sourceId:proof?.sourceId??sourceId,format:row.source.format,assert,target:row.target,
   readRun:data=>port.worker.request('POST','/api/cluster/observation',data),async read(route,data){
   if(!['status','snapshot'].includes(route)||data.task_id!==task.id||data.execution_id!==row.executionId)throw Error('Unowned workflow receipt');
   assert();const status=await port.worker.request('POST',roadmapPath('status'),data);assert();assertStatus(status);
   if(!focused)attempts.received(row,status,assert);
   if(route==='status')return status;
   const snapshot=await port.worker.request('POST',roadmapPath('snapshot'),data);assert();return snapshot;
  }};
 }
 async function observation(taskId,execution,origin,{focused,indexed:expectedIndex}={}){
  const task=owned(taskId),owner=structuredClone(current());
  const indexed=execution?catalog.get(index,execution):null;
  const indexedIdentity=structuredClone(receiptIdentity(indexed));
  if(indexed&&indexed.task_id!==taskId||expectedIndex&&!equal(indexedIdentity,receiptIdentity(expectedIndex)))throw Error('无法核对原执行回执。');
  const guardReceipt=()=>{if(indexed&&!equal(receiptIdentity(catalog.get(index,execution)),indexedIdentity))throw Error('此流程的会话或作业服务来源已变化。');};
  if(execution){
   const originals=delegatedRows(taskId).filter(row=>row.executionId===execution);
   if(originals.length>1)throw Error('无法核对原执行回执。');
   const [original]=originals;
   if(original){
    // A delegated execution has its own read-only authority, even with a hosted pin.
    if(focused&&(!Array.isArray(original.stepIds)||!original.stepIds.includes(focused.stepId)))throw Error('无法核对原执行步骤。');
    if(indexed&&(indexed.id!==execution||indexed.snapshot_sha256!==original.snapshotSha256||
       !equal(indexed.worker_binding,original.source.binding)||(indexed.job_record_schema??1)!==original.source.format||
       original.confirmedAt!==undefined&&indexed.confirmed_at!==original.confirmedAt))throw Error('无法核对原执行回执。');
    return delegatedObservation(task,owner,original,origin,{guardReceipt,confirmedAt:indexed?.confirmed_at,focused});
   }
  }
  const expected=structuredClone(taskWorkerSource(task));
  const binding=expected?.binding;
  if(!binding)throw Error('请核对此流程历史记录的原作业服务。');
  // A saved deployment cannot authorize a different source's indexed execution.
  if(indexed?.worker_binding&&expected?.binding&&!equal(indexed.worker_binding,expected.binding)&&!sameSshWorkerData(indexed.worker_binding,expected.binding))throw Error('原执行回执与此任务的已授权来源不同。');
  const guard=()=>{
   guardReceipt();
   if(!equal(current(),owner)||!equal(taskWorkerSource(owned(taskId)),expected)||
      (execution&&delegatedRows(taskId).some(row=>row.executionId===execution)))throw Error('此流程的会话或作业服务来源已变化。');
  };
  // Only the original runtime can establish a new format for an execution.
  // Old index entries and previously unindexed 0.2.15 executions used format 1.
  function compatibleFormat(actual,format,id){
   if(!isSshWorkerBinding(binding))return true;
   const candidates=id?[catalog.get(index,id)]:(catalog.roadmapExecutionsForTask?.(taskId)??catalog.list(index));
   const rows=candidates.filter(row=>row?.task_id===taskId&&sameSshWorkerData(row.worker_binding,binding));
   return rows.length?rows.some(row=>canReadSshRoadmapReceipt(row.worker_binding,row.job_record_schema,actual,format)):canReadSshRoadmapReceipt(binding,1,actual,format);
  }
  function assertFormat(actual,format,id){
   if(!compatibleFormat(actual,format,id))throw Error('原流程的作业记录格式与当前运行时不兼容，请使用原作业服务查看。');
  }
  function sourceFormat(actual,health){
   guard();
   const format=observedSshRoadmapFormat(binding,actual,health);
   assertFormat(actual,format,execution);
   return format;
  }
  function hostedObservation(hosted){
   const {id,generation}=hosted,actual=structuredClone(hosted.binding);
   const sourceId=historySourceId(actual);
   let format;
   const assert=()=>{guard();if(!sources().some(source=>source.kind==='ssh'&&source.id===id&&source.generation===generation&&equal(source.binding,actual)))throw Error('原作业服务已变化。');};
   const read=async(path,data)=>{
    assert();
    let observedFormat;
    const beforeDispatch=health=>{assert();observedFormat=sourceFormat(actual,health);};
    try{
     const result=await hosted.request('POST',path,data,{beforeDispatch,timeoutMs:15000});
     if(observedFormat===undefined)throw Error('作业记录格式尚未核对。');
     format=observedFormat;
     return result;
    }finally{assert();}
   };
   return {binding,sourceId,generation,assert,get format(){return format;},check:id=>assertFormat(actual,format,id),
    read:(route,data)=>read(roadmapPath(route),data),readRun:data=>read('/api/cluster/observation',data)};
  }
  // An explicit generation is a hosted source pin, not a preference over the foreground.
  if(origin?.generation!==undefined){
   const hosted=isSshWorkerBinding(indexed?.worker_binding)&&sources().find(source=>source.kind==='ssh'&&
    source.id===origin.sourceId&&source.generation===origin.generation&&sameSshWorkerData(binding,source.binding)&&historySourceId(source.binding)===origin.sourceId);
   if(!hosted)throw Error('无法核对原作业服务。');
   return hostedObservation(hosted);
  }
  let foreground;
  if(isSshWorkerBinding(binding)){
   try{foreground=scope.currentBinding();}catch{/* A separately hosted service can still read the original receipts. */}
   // A scoped receipt without a generation was observed on the foreground.
   if(origin&&(!sameSshWorkerData(binding,foreground)||historySourceId(foreground)!==origin.sourceId))throw Error('无法核对原作业服务。');
   if(!origin&&(!equal(binding,foreground)||worker.connection?.health?.roadmap_execution_schema!==1)){
    const candidates=sources().filter(source=>source.kind==='ssh'&&source.health?.roadmap_execution_schema===1&&sameSshWorkerData(binding,source.binding));
    const hosted=candidates.find(source=>equal(source.binding,binding))||
     candidates.find(source=>compatibleFormat(source.binding,source.health.job_record_schema??1,execution))||
     (!sameSshWorkerData(binding,foreground)&&candidates[0]);
    if(hosted)return hostedObservation(hosted);
   }
  }
  if(origin&&!isSshWorkerBinding(binding)&&(historySourceId(scope.currentBinding())!==origin.sourceId||
     (indexed&&!sameWorkerBinding(indexed.worker_binding,worker))))throw Error('无法核对原作业服务。');
  guard();
  const ticket=sameSshWorkerData(binding,foreground)?await scope.verified(foreground):await start(taskId);
  // The verified connection ticket pins the transport. Re-read its reported
  // format for SSH receipts; the bootstrap cache can predate a service update.
  guard();
  const format=isSshWorkerBinding(binding)?sourceFormat(ticket.binding,await worker.request('GET','/api/health')):worker.connection.health.job_record_schema??1;
  const assert=()=>{ticket.assert();guard();assertRoadmapSchema(worker.connection.health);assertFormat(ticket.binding,format,execution);};
  return {binding:isSshWorkerBinding(binding)?binding:ticket.binding,sourceId:historySourceId(ticket.binding),assert,format,check:id=>assertFormat(ticket.binding,format,id),read:post,
   readRun:data=>worker.request('POST',isSshWorkerBinding(ticket.binding)?'/api/cluster/observation':'/api/run/status',data)};
 }
 // The exact-node list and the job opener have the same read authority. A
 // caller's selector (including one just returned by locateRun) is not a grant.
 async function originalRun(value,focused=false){
  request(value,['taskId','executionId','snapshotSha256','stepId','runId','origin']);
  const {taskId,executionId:id,snapshotSha256,stepId,runId,origin}=value,pinned=Object.hasOwn(origin??{},'generation');
  const originKeys=['sourceId',...(pinned?['generation']:[]),...(focused?[]:['kind'])];
  if(!origin||!equal(Object.keys(origin).sort(),originKeys.sort())||
     pinned&&(typeof origin.generation!=='string'||!origin.generation||origin.generation.length>200||/[\r\n\0]/.test(origin.generation))||
     !hash(id)||!hash(snapshotSha256)||!hash(origin.sourceId)||!focused&&!['cluster','local'].includes(origin.kind)||
     ![stepId,runId].every(key=>typeof key==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(key)))throw Error('Invalid original roadmap run request');
  owned(taskId);
  const ref=catalog.get(index,id),ssh=isSshWorkerBinding(ref?.worker_binding),kind=ssh?'cluster':'local';
  if(ref?.id!==id||ref.task_id!==taskId||ref.snapshot_sha256!==snapshotSha256||id!==executionId(taskId,snapshotSha256)||
     (focused&&(!Number.isFinite(ref.confirmed_at)||ref.confirmed_at<=0))||
     (!ssh&&(pinned||historySourceId(ref.worker_binding)!==origin.sourceId))||(!focused&&origin.kind!==kind))throw Error('无法核对原执行回执。');
  const ticket=await observation(taskId,id,origin,{focused:focused?value:undefined,indexed:ref});ticket.assert();
  if(ticket.sourceId!==origin.sourceId||ticket.generation!==origin.generation||ssh&&!sameSshWorkerData(ref.worker_binding,ticket.binding)||
     !ssh&&historySourceId(ticket.binding)!==origin.sourceId)throw Error('无法核对原作业服务。');
  const state=await ticket.read('status',{task_id:taskId,execution_id:id});ticket.assert();
  if(state?.id!==id||state.task_id!==taskId||state.snapshot_sha256!==snapshotSha256||state.confirmed_at!==ref.confirmed_at||
     !Object.hasOwn(state.nodes??{},stepId)||state.nodes[stepId]?.run_id!==runId||
     focused&&(state.status==='unknown'||typeof state.status!=='string'||!Array.isArray(state.goals)))throw Error('无法核对原执行步骤。');
  ticket.check?.(id);
  const run=await ticket.readRun({run_id:runId});ticket.assert();
  const binding=run?.studio_workflow_binding;
  if(run?.id!==runId||(run.kind==='cluster-run')!==ssh||run.migration_origin||
     ticket.target&&(run.project_id!==ticket.target.project_id||run.cluster_id!==ticket.target.cluster_id)||
     binding?.schema_version!==2||binding.workflow_id!==taskId||binding.execution_id!==id||binding.step_id!==stepId||binding.snapshot_sha256!==snapshotSha256)throw Error('无法核对原作业记录。');
  return {ticket,state,run};
 }
 function storedReceipt(taskId,id,sha256,binding){
  const stored=catalog.get(index,id);
  if(stored&&(stored.id!==id||stored.task_id!==taskId||stored.snapshot_sha256!==sha256||
     !equal(stored.worker_binding,binding)&&!sameSshWorkerData(stored.worker_binding,binding)))throw Error('已保存执行回执的来源或快照不一致。');
  return stored;
 }
 async function orderedObservation(read,publish){
  const superseded=new Set();
  pendingObservations.add(superseded);
  try{
   const result=await read();
   publish(result,superseded);
   return result;
  }finally{pendingObservations.delete(superseded);}
 }
 function note(taskId,binding,row,format,superseded,scientificRevision,confirmedRetry){
   if(!scientificRevision)scientificRevision=attempts.manualRevision(row.id);
  if(row.task_id!==taskId||!hash(row.snapshot_sha256)||row.id!==executionId(taskId,row.snapshot_sha256))throw Error('Unexpected workflow execution receipt');
  const prior=storedReceipt(taskId,row.id,row.snapshot_sha256,binding);
  if(prior&&prior.confirmed_at!==row.confirmed_at)throw Error('已保存执行回执的确认时间不一致。');
  if(superseded.has(row.id)){if(catalog.remove)attempts.noteManual(row,binding,confirmedRetry);return;}
  const receipt=prior?{...prior}:{id:row.id,task_id:taskId,snapshot_sha256:row.snapshot_sha256,worker_binding:binding,job_record_schema:format,confirmed_at:row.confirmed_at};
  if(scientificRevision)receipt.scientific_revision=scientificRevision;
  if(Object.keys(row.initial_private_versions||{}).length)delete receipt.observation;
  else receipt.observation={execution_id:row.id,snapshot_sha256:row.snapshot_sha256,status:row.status,observed_at:Date.now(),
   goals:row.goals.map(goal=>({resource:goal.resource,status:goal.status,producer:goal.artifact?.producer,sha256:goal.artifact?.sha256,
    checks:goal.checks.map(({requirement,status})=>({requirement,status}))}))};
  catalog.put(index,row.id,receipt);
  if(catalog.remove)attempts.noteManual(row,binding,confirmedRetry);
  // Only earlier requests still waiting on this execution can be stale.
  for(const pending of pendingObservations){
   if(pending===superseded)break;
   pending.add(row.id);
  }
  completed?.(getTask(taskId),row);
 }
 return {
  async evidence(value){
   const {conversationId,turnId}=value||{},owner=current();
   if(!value||!equal(Object.keys(value).sort(),['conversationId','turnId'])||
      ![conversationId,turnId].every(id=>typeof id==='string'&&id.length>0&&id.length<=512)||
      !owner?.taskId||owner.provider+':'+owner.threadId!==conversationId)throw Error('请先打开此回执所属的会话。');
   const taskId=owned(owner.taskId).id;
   let ref;
   if(/^service:roadmap-[a-f0-9]{64}$/.test(turnId)){
    const id=turnId.slice('service:roadmap-'.length),noteId='roadmap-'+id;
    const note=catalog.get('agent-service-notification',noteId);
    if(note?.id===noteId&&note.taskId===taskId&&note.provider===owner.provider&&note.threadId===owner.threadId){
     ref={executionId:id,snapshotSha256:catalog.get(index,id)?.snapshot_sha256,observedAt:note.createdAt};
    }
   }else{
    const manifest=readTurnInputManifest(catalog,{provider:owner.provider,threadId:owner.threadId,turnId});
    if(manifest?.delivery==='acknowledged'&&manifest.workflow?.taskId===taskId)ref=manifest.executionObservation;
   }
   if(!hash(ref?.snapshotSha256)||executionId(taskId,ref.snapshotSha256)!==ref.executionId||
      !Number.isFinite(ref.observedAt))throw Error('此消息尚无已核对的流程执行引用。');
   const ticket=await observation(taskId,ref.executionId);ticket.assert();
   const original=storedReceipt(taskId,ref.executionId,ref.snapshotSha256,ticket.binding);
   if(!original)throw Error('未找到原流程执行回执。');
   const query={task_id:taskId,execution_id:ref.executionId};
   const state=await ticket.read('status',query);ticket.assert();
   if(state?.id!==ref.executionId||state.task_id!==taskId||state.snapshot_sha256!==ref.snapshotSha256||
      state.confirmed_at!==original.confirmed_at)throw Error('作业服务返回了不同的执行回执。');
   if(Object.keys(state.initial_private_versions||{}).length)throw Error('此执行含私有输入，请在所属流程的授权视图中查看。');
   const review=await ticket.read('snapshot',query);ticket.assert();
   if(review.snapshot_sha256!==ref.snapshotSha256||review.snapshot?.task_id!==taskId)throw Error('冻结流程与原始回执不一致。');
   return projectRoadmapEvidence({binding:original.worker_binding,snapshot:review.snapshot,state,
    observedAt:ref.observedAt,attempts:catalog.list('managed-compute-tool-attempt'),owner});
  },
  // Main-only capability. Not registered as a renderer route or worker MCP tool.
  async submitDelegated({binding,resolve,authorize,allocation,signal}){
   const {owner,intent,assertCurrent}=binding;
   const same=attempts.forOwner(intent.id,owner);
   if(same&&same.initiator?.textSha256!==intent.textSha256)throw Error('Original composer request identity changed.');
   const existing=same??attempts.allFor(owner).find(row=>row.status==='unknown');
   if(existing)return this.observeDelegated({owner,attemptId:existing.id,resolve,assertCurrent,signal});
   const guard=()=>{assertCurrent();if(signal?.aborted)throw Error('The original tool call ended before dispatch.');};
   guard();
   const task=getTask(owner.taskId),revision=structuredClone(delegatedRoadmapRevision(task)),revisionSha256=roadmapDigest(revision);
   const prior=attempts.allFor(owner).find(row=>row.revisionSha256===revisionSha256);
   if(prior)return this.observeDelegated({owner,attemptId:prior.id,resolve,assertCurrent,signal});
   const baseGuard=()=>{guard();if(!equal(delegatedRoadmapRevision(getTask(owner.taskId)),revision))throw Error('流程或部署已改变；请用最新修订重新委托。 / Workflow or target changed; the old delegation cannot submit it.');};
   const inputs=checkDelegatedGraphInputs(task);
   const direction=await authorize({task,guard:baseGuard});
    if(direction.state!=='interpreted')return direction.receipt;
    const interpretedGuard=()=>{baseGuard();direction.assertCurrent();};
    interpretedGuard();
    const delegated=await resolve({task,allocation,inputs,guard:interpretedGuard,user:direction.userAllocation});interpretedGuard();
   delegated.assertCurrent();assertRoadmapSchema(delegated.worker.connection.health);
   assertDeploymentWorker(task,delegated.worker);
   // The saved task retains its scientific goal; composer provenance is
    // journaled independently and must not replace that goal on an existing graph.
    const originalRequest=redactTranscriptText(task.request||intent.request);
   const environments=delegated.environments??{},source=plan({...task,request:originalRequest},environments,delegated);
   assertGraphDefinition(delegated.worker.connection.health,source);
   const toolTarget={resourceId:delegated.proof.resourceId,workspaceId:delegated.workspace.workspaceId};
   const current=()=>{
    interpretedGuard();delegated.assertCurrent();
    if(!equal(source,plan({...getTask(owner.taskId),request:originalRequest},environments,delegated)))throw Error('Workflow or execution descriptor changed.');
   };
   let billing;
   const authorized=await authorizePlan(task,source,current,toolTarget,value=>{billing=value;},delegated);current();
   const request=delegated.worker.request;
   const review=await request('POST',roadmapPath('preview'),authorized);current();
   if(review?.task_id===task.id&&review.missing_tools?.length)return {status:'blocked',operation_state:'not_started',draft_state:'saved',task_id:task.id,missing_tools:review.missing_tools.map(({step_id,tool,reason})=>({step_id,tool,reason})),automatic_retry:false};
   checkDelegatedSnapshot(review,authorized,inputs,delegated.environment);
   const ref={id:intent.id,provider:owner.provider,threadId:owner.threadId,projectId:owner.projectId,taskId:task.id,
    initiator:{kind:'composer-send',action:direction.action,sessionId:intent.sessionId,generation:intent.generation,turnId:intent.turnId,requestId:intent.requestId,textSha256:intent.textSha256},
    parameterRevision:revision.parameters,deploymentRevision:source.revision.deployment,revisionSha256,
    source:delegated.proof,target:structuredClone(authorized.target),workspace:structuredClone(source.workspace),environment:delegated.environment,
    snapshotSha256:review.snapshot_sha256,executionId:roadmapExecutionId(task.id,review.snapshot_sha256),
    stepIds:source.roadmap.steps.map(step=>step.id).sort(),goalIds:[...source.roadmap.outputs].sort()};
   await delegated.recheck();current();billing?.assertCurrent();
   const workspace=await delegated.allocate(current);current();
   if(source.workspace.choice==='session'&&(workspace?.workspace_id!==source.workspace.id||workspace?.path!==source.workspace.root))throw Error('ssh_workspace_changed');
   await delegated.recheck();current();billing?.assertCurrent();
   ref.workspaceReceipt={workspaceId:workspace.workspace_id,path:workspace.path,date:workspace.date,taskNumber:workspace.task_number};
   let claim;
   try{
    return await orderedObservation(
     ()=>request('POST',roadmapPath('confirm'),{plan:authorized,snapshot_sha256:ref.snapshotSha256,workspace_receipt:workspace},()=>{
      current();billing?.assertCurrent();claim=attempts.start(ref,current);
      if(!claim.claimed)throw Error('The original attempt must only be observed.');
     }),
     (state,superseded)=>{
      current();assertRoadmapReceipt(ref,state);
      if(Object.keys(state.initial_private_versions??{}).length)throw Error('Private workflow receipt must be inspected in the authorized native view.');
      attempts.received(claim.row,state,current);
      note(task.id,delegated.proof.binding,state,delegated.proof.format,superseded,revisionSha256);
     }).then(state=>{current();return roadmapAttemptView(attempts.forOwner(ref.id,owner),state);});
   }catch(error){
    if(!claim)throw error;
    // Losing transport/grant also removes the right to return even stored IDs.
    assertCurrent();delegated.assertCurrent();
    if(!claim.claimed)return this.observeDelegated({owner,attemptId:claim.row.id,resolve,assertCurrent,signal});
    return roadmapAttemptView(attempts.forOwner(ref.id,owner)??claim.row);
   }
  },
  async observeDelegated({owner,attemptId,resolve,assertCurrent,signal}){
   assertCurrent();const row=attempts.forOwner(attemptId,owner);
   if(!row)throw Error('未找到当前会话的原整图尝试。 / No original workflow attempt in this conversation.');
   const task=getTask(owner.taskId),guard=()=>{assertCurrent();if(signal?.aborted)throw Error('Observation cancelled.');};
   const port=await resolve({task,original:row,guard});guard();port.assertCurrent();
   let confirmed;
   try{
    await orderedObservation(()=>port.worker.request('POST',roadmapPath('status'),{task_id:row.taskId,execution_id:row.executionId}), (state,superseded)=>{
     guard();port.assertCurrent();assertRoadmapReceipt(row,state);
     if(Object.keys(state.initial_private_versions??{}).length)throw Error('Private workflow receipt must be inspected in the authorized native view.');
     confirmed=roadmapAttemptView(attempts.received(row,state,guard),state);
     note(row.taskId,row.source.binding,state,row.source.format,superseded,row.revisionSha256);
    });
   }catch{
    guard();port.assertCurrent();
    return {...roadmapAttemptView(row),worker_observation:'unavailable'};
   }
   guard();port.assertCurrent();return confirmed;
  },
  async preview(value){
   request(value,['taskId','environments']);const ticket=await start(value.taskId),task=deploymentOwner(value.taskId),source=plan(task,value.environments);
   assertGraphDefinition(worker.connection.health,source);
   const toolTarget=privateToolTarget(task,source);
   const guard=()=>{ticket.assert();if(!equal(plan(deploymentOwner(value.taskId),value.environments),source)||!equal(privateToolTarget(task,source),toolTarget))throw Error('流程或工具工作区已修改，请重新核对。');};
   let billing;const result=await post('preview',await authorizePlan(task,source,guard,toolTarget,value=>{billing=value;}));guard();
   if(result.task_id===value.taskId&&Array.isArray(result.missing_tools)&&result.missing_tools.length)return result;
   if(!hash(result.snapshot_sha256)||result.snapshot?.task_id!==value.taskId)throw Error('流程快照尚未核对。');
   if(billing){const {assertCurrent,...view}=billing;assertCurrent();return {...result,billing:view};}return result;
  },
  async confirm(value,event){
   request(value,['taskId','snapshotSha256','environments',...Object.hasOwn(value,'retryReceipt')?['retryReceipt']:[]]);if(!hash(value.snapshotSha256)||Object.hasOwn(value,'retryReceipt')&&!hash(value.retryReceipt))throw Error('Reviewed snapshot required');
   assertIdle();const ticket=await start(value.taskId),task=deploymentOwner(value.taskId),source=plan(task,value.environments);
   assertGraphDefinition(worker.connection.health,source);
   const toolTarget=privateToolTarget(task,source);
   const guard=()=>{ticket.assert();assertIdle();if(!equal(plan(deploymentOwner(value.taskId),value.environments),source)||!equal(privateToolTarget(task,source),toolTarget))throw Error('流程或工具工作区已修改，请重新核对。');};
   let billing;const authorized=await authorizePlan(task,source,guard,toolTarget,value=>{billing=value;}),review=await post('preview',authorized);guard();
   if(review.snapshot_sha256!==value.snapshotSha256||review.snapshot?.task_id!==value.taskId)throw Error('输入、参数或工具版本已变化，请重新核对。');
   if(value.retryReceipt!==undefined&&value.retryReceipt!==review.retry_receipt)throw Error('失败检查回执已变化，请重新核对。');
   const id=executionId(value.taskId,value.snapshotSha256);
   attempts.assertManual(value.taskId,id,value.retryReceipt,roadmapDigest(delegatedRoadmapRevision(task)));
   if(!await confirm(review,event))return null;billing?.assertCurrent();
   guard();
   const workspace=source.target.cluster_id?await allocateWorkspace({task:deploymentOwner(value.taskId),requestId:value.snapshotSha256},guard):null;
   if(source.workspace.choice==='session'&&(workspace?.workspace_id!==source.workspace.id||workspace?.path!==source.workspace.root))
    throw Error('ssh_workspace_changed');
   guard();
   return orderedObservation(
    ()=>{guard();attempts.claimManual(value.taskId,id,value.retryReceipt,guard,ticket.binding,roadmapDigest(delegatedRoadmapRevision(task)));return post('confirm',{plan:authorized,snapshot_sha256:value.snapshotSha256,...value.retryReceipt?{retry_receipt:value.retryReceipt}:{},...workspace?{workspace_receipt:workspace}:{}});},
    (state,superseded)=>{
     ticket.assert();if(state.snapshot_sha256!==value.snapshotSha256)throw Error('Worker confirmed a different snapshot');
     note(value.taskId,ticket.binding,state,worker.connection.health.job_record_schema??1,superseded,undefined,value.retryReceipt);
    });
  },
  async list(value){
   const typed=Object.hasOwn(value??{},'history'),focused=Object.hasOwn(value??{},'focus');
   request(value,['taskId',...(typed?['history']:[]),...(focused?['focus']:[])]);
   if(typed&&value.history!==true||focused&&!typed)throw Error('Invalid roadmap history request');
   const {taskId}=value;
   if(focused){
    const focus=value.focus;
    if(!focus||focus.taskId!==taskId)throw Error('Invalid original roadmap focus');
    // Re-observe only this indexed execution and its exact run; the regular
    // list's discovery/observation side effects do not apply to this jump.
    const {ticket,state}=await originalRun(focus,true);ticket.assert();
    return {rows:[{...state,history_origin:historyOrigin(ticket)}],unavailable:false};
   }
   const task=owned(taskId),owner=structuredClone(current()),delegated=delegatedRows(taskId);
   const delegatedIds=new Set(delegated.map(row=>row.executionId));
   const manualBinding=structuredClone(taskWorkerSource(task)?.binding);
   const ownedIndex=()=> (catalog.roadmapExecutionsForTask?.(taskId)??catalog.list(index)).filter(row=>row?.task_id===taskId&&!delegatedIds.has(row.id));
   const assertOwner=()=>{if(!equal(current(),owner)||owned(taskId).id!==taskId)throw Error('此流程的原会话已变化。');};
   const accepted=[];
   const from=(state,binding,ticket)=>typed&&ticket.sourceId?{...state,history_origin:historyOrigin({...ticket,binding})}:state;
   let history;
   await orderedObservation(async()=>{
    const reads=delegated.map(async row=>{
     const ticket=await delegatedObservation(task,owner,row);
     const states=[await ticket.read('status',{task_id:taskId,execution_id:row.executionId})];
     return {ticket,states};
    });
    // In mixed history, inspect exact manual index rows on the task's saved
    // binding. Never enumerate the worker under a delegated grant.
    if(delegated.length){
     const manual=manualBinding?ownedIndex().filter(row=>equal(row.worker_binding,manualBinding)||sameSshWorkerData(row.worker_binding,manualBinding)):[];
     for(const ref of manual)reads.push((async()=>{
      const ticket=await observation(taskId,ref.id);ticket.assert();
      const state=await ticket.read('status',{task_id:taskId,execution_id:ref.id});ticket.assert();
      if(state?.id!==ref.id||state.task_id!==taskId||state.snapshot_sha256!==ref.snapshot_sha256||state.confirmed_at!==ref.confirmed_at)throw Error('Unexpected original manual receipt');
      return {ticket,states:[state]};
     })());
    }else reads.push((async()=>{
     const ticket=await observation(taskId);ticket.assert();
     const states=await ticket.read('list',{task_id:taskId});ticket.assert();
     return {ticket,states};
    })());
    return Promise.allSettled(reads);
   },(results,superseded)=>{
    assertOwner();
    const states=new Map(),liveDelegatedIds=new Set(delegatedRows(taskId).map(row=>row.executionId));
     let available=false,unavailable=false;
    for(const result of results){
     if(result.status==='rejected'){unavailable=true;continue;}
     const {ticket,states:rows}=result.value;
     try{
      ticket.assert();
      for(const row of rows){
       ticket.check?.(row.id);
       if(row.task_id!==taskId||!hash(row.snapshot_sha256)||row.id!==executionId(taskId,row.snapshot_sha256))throw Error('Unexpected workflow execution receipt');
       if(!ticket.delegated&&(delegatedIds.has(row.id)||liveDelegatedIds.has(row.id)))throw Error('Unowned workflow receipt');
       const prior=storedReceipt(taskId,row.id,row.snapshot_sha256,ticket.binding);
       if(prior&&prior.confirmed_at!==row.confirmed_at)throw Error('已保存执行回执的确认时间不一致。');
      }
     }catch(error){if(!typed)throw error;unavailable=true;continue;}
     available=true;accepted.push(ticket);
     for(const row of rows){
      if(states.has(row.id))continue;
      note(taskId,ticket.binding,row,ticket.format,superseded);
      states.set(row.id,from(row,catalog.get(index,row.id)?.worker_binding??ticket.binding,ticket));
     }
    }
    if(!available&&!typed){const failure=results.find(result=>result.status==='rejected');throw failure?.reason??Error('原作业服务已变化。');}
    const rows=[...states.values()];
    history=typed?{rows,unavailable:unavailable||!available}:rows;
   });
   assertOwner();for(const ticket of accepted)ticket.assert();return history;
  },
  async run(value){
   const {run,ticket}=await originalRun(value);ticket.assert();return run;
  },
  async snapshot(value){
   const scoped=Object.hasOwn(value??{},'sourceId')||Object.hasOwn(value??{},'snapshotSha256');
   const pinned=Object.hasOwn(value??{},'generation');
   request(value,['taskId','executionId',...(scoped?['sourceId','snapshotSha256']:[]),...(pinned?['generation']:[])]);
   if(pinned&&(!scoped||typeof value.generation!=='string'||!value.generation||value.generation.length>200||/[\r\n\0]/.test(value.generation)))throw Error('Invalid original service generation');
   if(!hash(value.executionId)||scoped&&(!hash(value.sourceId)||!hash(value.snapshotSha256)))throw Error('Invalid execution identity');
   owned(value.taskId);
   const original=catalog.get(index,value.executionId);
   if(scoped&&(original?.id!==value.executionId||original.task_id!==value.taskId||original.snapshot_sha256!==value.snapshotSha256||
      value.executionId!==executionId(value.taskId,value.snapshotSha256)||!isSshWorkerBinding(original.worker_binding)&&historySourceId(original.worker_binding)!==value.sourceId))throw Error('无法核对原执行快照。');
   const ticket=await observation(value.taskId,value.executionId,scoped?{sourceId:value.sourceId,...(pinned?{generation:value.generation}:{})}:undefined,{indexed:original});ticket.assert();
   if(scoped&&(ticket.generation!==value.generation||ticket.sourceId!==value.sourceId))throw Error('无法核对原作业服务。');
   const review=await ticket.read('snapshot',{task_id:value.taskId,execution_id:value.executionId});ticket.assert();ticket.check?.(value.executionId);
   if(review?.snapshot?.task_id!==value.taskId||!hash(review.snapshot_sha256)||
      executionId(value.taskId,review.snapshot_sha256)!==value.executionId||scoped&&review.snapshot_sha256!==value.snapshotSha256)throw Error('Unexpected frozen workflow identity');
   storedReceipt(value.taskId,value.executionId,review.snapshot_sha256,ticket.binding);
   return review;
  }
 };
}
