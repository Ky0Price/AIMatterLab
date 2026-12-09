import {isDeepStrictEqual as equal} from 'node:util';
import {createHash} from 'node:crypto';
import {createVerifiedWorkerScope} from '../compute/verified-worker-scope.mjs';
import {assertConfirmedDeployment,assertDeploymentWorker} from './deployment-state.mjs';
import {isSshWorkerBinding,sameSshWorkerData,sameWorkerBinding,taskWorkerSource} from '../../../contracts/compute/task-worker-binding.mjs';
import {parameterValue,setParameter} from '../../../contracts/workflows/task-fields.mjs';
import {validateRoadmap,withRoadmapPrerequisites} from '../../../contracts/workflows/roadmap.mjs';
import {linuxPath} from '../../../contracts/transport-policy.mjs';
import {validDeployment} from '../../../contracts/compute/deployment.mjs';
import {ensureWorkflowDeploymentScope} from './workflow-deployment-scope.mjs';
import {readTurnInputManifest} from '../../../contracts/agent/turn-input-index.mjs';
import {projectRoadmapEvidence} from './roadmap-evidence.mjs';

const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const executionId=(taskId,sha256)=>createHash('sha256').update(JSON.stringify([taskId,sha256])).digest('hex');
const index='roadmap-execution-index';
const roadmapPath=route=>'/api/workflow/roadmap/'+route;
function request(value,keys){
 if(!value||!equal(Object.keys(value).sort(),[...keys].sort())||typeof value.taskId!=='string'||!value.taskId)throw Error('Invalid roadmap request');
}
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

export function createRoadmapController({worker,current,getSettings,getTask,catalog,groups,packages,assertIdle,confirm,approvePaidQueue,allocateWorkspace,sessionWorkspace=()=>null,toolExecutionTarget=()=>null,completed,sources=()=>[],getPresetOverlay=()=>null}){

 const scope=createVerifiedWorkerScope({worker,current,getSettings,label:'Roadmap',allowSsh:true});
 const pendingObservations=new Set();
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
 function plan(task,environments){
  assertConfirmedDeployment(task);
  const config=task.deployment?.config;
  const remote=worker.identity?.kind==='ssh';
  if(!task.roadmap||config?.target!==(remote?'cluster':'local')||!task.deployment.workerBinding||!sameWorkerBinding(task.deployment.workerBinding,worker))throw Error('请先保存所选计算资源，并连接此流程的原作业服务。');
  if(config.localPurpose==='compute'&&(remote||worker.connection?.health?.local_compute_schema!==1))throw Error('正式本地计算需要支持硬配额的本地作业服务。');
  const existing=remote&&task.workspaceChoice==='pending'?sessionWorkspace(task):null;
  if(task.workspaceChoice==='pending'&&!existing)throw Error('请先选择此流程的工作区。');
  let parameters=structuredClone(task.parameters);
  for(const input of task.roadmap.resources.filter(resource=>resource.field)){
   const value=parameterValue(parameters,input.field);
   if(typeof value==='string'&&value)parameters=setParameter(parameters,input.field,linuxPath(value));
   if(Array.isArray(value))parameters=setParameter(parameters,input.field,value.map(path=>typeof path==='string'&&path?linuxPath(path):path));
  }
  if(!environments||typeof environments!=='object'||Array.isArray(environments)||Object.entries(environments).some(([key,id])=>!task.roadmap.steps.some(step=>step.id===key)||typeof id!=='string'||!id.length||id.length>128))throw Error('Invalid per-node environment selection');
  const group=task.roadmap.tool_group?registeredGroup(task.roadmap.tool_group,groups,packages):null;
  if(group)validateRoadmap(withRoadmapPrerequisites(task.roadmap,JSON.parse(group.definition_text).steps));
  const presetOverlay=getPresetOverlay?.();
  return {task_id:task.id,name:task.name,original_request:task.request||task.name,
   ...presetOverlay?{preset_overlay:presetOverlay}:{},
   workspace:existing?{choice:'session',id:existing.workspace_id,root:existing.path}:{
    choice:task.workspaceChoice??null,id:task.workspace?.id??null,root:task.workspace?.root??null},
   revision:{parameters:task.parameterRevision||0,deployment:task.deployment.revision},
   ...(group?{tool_group:group}:{}),node_environments:structuredClone(environments),
   roadmap:structuredClone(task.roadmap),parameters,target:{project_id:config.projectId,gpu:config.gpu??0,max_seconds:config.maxSeconds,
    ...(remote?{cluster_id:config.targetId,resources:Object.fromEntries(Object.entries(config.resources).filter(([key,v])=>v!==''&&(!config.queueSelection||!['queue','account'].includes(key)))),
      conversation:{provider:task.provider,thread_id:task.threadId}}:{environment_id:config.targetId,...config.localPurpose==='compute'?{local_resources:{cpus:config.resources.cpus,memory_mb:config.resources.memory_mb}}:{}})}};
 }
 function privateToolTarget(task,source){
  if(!source.target.cluster_id||!source.roadmap.steps.some(step=>step.tool?.startsWith('private.')))return null;
  const target=toolExecutionTarget(task);
  if(!target?.resourceId||!target.workspaceId)throw Error('请核对此流程原 SSH 资源的工具工作区。');
  return target;
 }
 async function authorizePlan(task,source,guard,toolTarget,onBilling=()=>{}){
  const graph=source.roadmap,remote=!!source.target.cluster_id;
  const localInputs=graph.resources.filter(file=>graph.inputs.includes(file.id))
   .flatMap(file=>[parameterValue(source.parameters,file.field)].flat())
   .filter(file=>typeof file==='string'&&file);
  let userSeconds=source.target.max_seconds;
  const projectId=await ensureWorkflowDeploymentScope(worker,task,validDeployment(task.deployment.config),{
   ...toolTarget,engines:graph.steps.map(step=>step.tool),localInputs,environments:remote?[]:Object.values(source.node_environments),
   approvePaidQueue:async review=>{
    const exact={...review,nodes:graph.steps.map(step=>step.id),task_revision:source.revision};
    const result=await approvePaidQueue?.(task,exact,guard);
    guard();if(result?.authorization){userSeconds=result.user_max_seconds;onBilling(result);}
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
 async function observation(taskId,execution){
  const expected=structuredClone(taskWorkerSource(owned(taskId))),owner=structuredClone(current()),binding=expected?.binding;
  const guard=()=>{
   if(!equal(current(),owner)||!equal(taskWorkerSource(owned(taskId)),expected))throw Error('此流程的会话或作业服务来源已变化。');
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
  let foreground;
  if(isSshWorkerBinding(binding)){
   try{foreground=scope.currentBinding();}catch{/* A separately hosted service can still read the original receipts. */}
   if(!equal(binding,foreground)||worker.connection?.health?.roadmap_execution_schema!==1){
    const candidates=sources().filter(source=>source.kind==='ssh'&&source.health?.roadmap_execution_schema===1&&sameSshWorkerData(binding,source.binding));
    const hosted=candidates.find(source=>equal(source.binding,binding))||
     candidates.find(source=>compatibleFormat(source.binding,source.health.job_record_schema??1,execution))||
     (!sameSshWorkerData(binding,foreground)&&candidates[0]);
    if(hosted){
     let format;
     const beforeDispatch=health=>{format=sourceFormat(hosted.binding,health);};
     return {binding,assert:guard,get format(){return format;},check:id=>assertFormat(hosted.binding,format,id),
      read:(route,data)=>hosted.request('POST',roadmapPath(route),data,{beforeDispatch,timeoutMs:15000})};
    }
   }
  }
  const ticket=sameSshWorkerData(binding,foreground)?await scope.verified(foreground):await start(taskId);
  // The verified connection ticket pins the transport. Re-read its reported
  // format for SSH receipts; the bootstrap cache can predate a service update.
  const format=isSshWorkerBinding(binding)?sourceFormat(ticket.binding,await worker.request('GET','/api/health')):worker.connection.health.job_record_schema??1;
  const assert=()=>{ticket.assert();guard();assertRoadmapSchema(worker.connection.health);assertFormat(ticket.binding,format,execution);};
  return {binding:isSshWorkerBinding(binding)?binding:ticket.binding,assert,format,check:id=>assertFormat(ticket.binding,format,id),read:post};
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
 function note(taskId,binding,row,format,superseded){
  if(row.task_id!==taskId||!hash(row.snapshot_sha256)||row.id!==executionId(taskId,row.snapshot_sha256))throw Error('Unexpected workflow execution receipt');
  const prior=storedReceipt(taskId,row.id,row.snapshot_sha256,binding);
  if(prior&&prior.confirmed_at!==row.confirmed_at)throw Error('已保存执行回执的确认时间不一致。');
  if(superseded.has(row.id))return;
  const receipt=prior?{...prior}:{id:row.id,task_id:taskId,snapshot_sha256:row.snapshot_sha256,worker_binding:binding,job_record_schema:format,confirmed_at:row.confirmed_at};
  if(Object.keys(row.initial_private_versions||{}).length)delete receipt.observation;
  else receipt.observation={execution_id:row.id,snapshot_sha256:row.snapshot_sha256,status:row.status,observed_at:Date.now(),
   goals:row.goals.map(goal=>({resource:goal.resource,status:goal.status,producer:goal.artifact?.producer,sha256:goal.artifact?.sha256,
    checks:goal.checks.map(({requirement,status})=>({requirement,status}))}))};
  catalog.put(index,row.id,receipt);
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
   const ticket=await observation(taskId);ticket.assert();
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
   if(!await confirm(review,event))return null;billing?.assertCurrent();
   guard();
   const workspace=source.target.cluster_id?await allocateWorkspace({task:deploymentOwner(value.taskId),requestId:value.snapshotSha256},guard):null;
   if(source.workspace.choice==='session'&&(workspace?.workspace_id!==source.workspace.id||workspace?.path!==source.workspace.root))
    throw Error('ssh_workspace_changed');
   guard();
   return orderedObservation(
    ()=>post('confirm',{plan:authorized,snapshot_sha256:value.snapshotSha256,...value.retryReceipt?{retry_receipt:value.retryReceipt}:{},...workspace?{workspace_receipt:workspace}:{}}),
    (state,superseded)=>{
     ticket.assert();if(state.snapshot_sha256!==value.snapshotSha256)throw Error('Worker confirmed a different snapshot');
     note(value.taskId,ticket.binding,state,worker.connection.health.job_record_schema??1,superseded);
    });
  },
  async list(value){
   request(value,['taskId']);const ticket=await observation(value.taskId);ticket.assert();
   return orderedObservation(
    ()=>ticket.read('list',{task_id:value.taskId}),
    (states,superseded)=>{
     ticket.assert();
     for(const state of states)ticket.check(state.id);
     for(const state of states)note(value.taskId,ticket.binding,state,ticket.format,superseded);
    });
  },
  async snapshot(value){
   request(value,['taskId','executionId']);if(!hash(value.executionId))throw Error('Invalid execution identity');
   const ticket=await observation(value.taskId,value.executionId);ticket.assert();
   const review=await ticket.read('snapshot',{task_id:value.taskId,execution_id:value.executionId});ticket.assert();
   if(review.snapshot?.task_id!==value.taskId||!hash(review.snapshot_sha256)||
      executionId(value.taskId,review.snapshot_sha256)!==value.executionId)throw Error('Unexpected frozen workflow identity');
   storedReceipt(value.taskId,value.executionId,review.snapshot_sha256,ticket.binding);
   return review;
  }
 };
}
