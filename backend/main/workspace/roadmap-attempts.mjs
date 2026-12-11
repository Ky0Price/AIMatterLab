import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';

const kind='roadmap-submission-attempt',executions='roadmap-execution-index';
const dispatches='roadmap-dispatch-claim';
export const roadmapDigest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const roadmapExecutionId=(taskId,snapshot)=>roadmapDigest([taskId,snapshot]);
export const roadmapHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const roadmapIntentId=({provider,threadId,requestId})=>roadmapDigest([provider,threadId,requestId]);
export const roadmapTextHash=text=>createHash('sha256').update(text).digest('hex');
const ownerMatches=(row,owner)=>row&&['provider','threadId','projectId','taskId'].every(key=>(row[key]??null)===(owner[key]??null));

// Recovery must preserve the original source of any graph activity for this task,
// regardless of the saved draft's current roadmap or revision.
export function hasRoadmapActivity(catalog,taskId){
 return catalog.list(kind).some(row=>row?.taskId===taskId)||
  catalog.list(dispatches).some(row=>row?.taskId===taskId)||
  (catalog.roadmapExecutionsForTask?.(taskId)??catalog.list(executions)).some(row=>row?.task_id===taskId);
}

export function createRoadmapAttempts(catalog){
 function forOwner(id,owner){const row=catalog.get(kind,id);return ownerMatches(row,owner)?row:null;}
 function start(data,guard){
  return catalog.transaction(()=>{
   guard();
   const old=forOwner(data.id,data);
   if(old){if(old.initiator?.textSha256!==data.initiator?.textSha256)throw Error('The original composer request identity was reused with different text.');return {row:old};}
   if(catalog.get(kind,data.id))throw Error('The original roadmap submission belongs to a different task or project.');
   const earlier=catalog.list(kind).find(row=>row.taskId===data.taskId&&row.status==='unknown');
   if(catalog.list(dispatches).some(row=>row.taskId===data.taskId&&row.origin==='native'))
    throw Error('Observe the original native workflow attempt before submitting another graph.');
   if(earlier){
    if(!ownerMatches(earlier,data))throw Error('Reconcile the original roadmap attempt before submitting another revision.');
    return {row:earlier};
   }
   const sameRevision=catalog.list(kind).find(row=>ownerMatches(row,data)&&row.revisionSha256===data.revisionSha256);
   if(sameRevision){if(!equal(sameRevision.source.binding,data.source.binding))throw Error('The saved graph was already submitted on its original service.');return {row:sameRevision};}
   const prior=catalog.get(dispatches,data.executionId),record=catalog.get(executions,data.executionId);
   if(prior||record||catalog.list(executions).some(row=>row.task_id===data.taskId&&
     (!row.scientific_revision||row.scientific_revision===data.revisionSha256)))
    throw Error('This saved graph already has a submission attempt; observe its original receipt.');
   const row={...data,attemptToken:randomUUID(),status:'unknown',claimedAt:Date.now()};
   catalog.put(kind,row.id,row);
   catalog.put(dispatches,row.executionId,{executionId:row.executionId,taskId:row.taskId,attemptId:row.id,sourceId:row.source.sourceId});
   return {row,claimed:true};
  });
 }
 function received(row,state,guard){
  assertRoadmapReceipt(row,state);
  return catalog.transaction(()=>{
   guard();
   const saved=forOwner(row.id,row);
   if(saved?.attemptToken!==row.attemptToken||saved.executionId!==row.executionId||!equal(saved.source,row.source)||
     saved.confirmedAt!==undefined&&saved.confirmedAt!==state.confirmed_at)throw Error('The original submission attempt changed.');
   const accepted={...saved,status:'received',confirmedAt:state.confirmed_at};
   catalog.put(kind,row.id,accepted);return accepted;
  });
 }
 // The worker also has a persistent idempotent freeze lock. This local claim
 // prevents a second HTTP confirm; native retries of an observed failed
 // preflight still use the existing explicit retry-receipt route.
 function assertManual(taskId,executionId,retry,scientificRevision){
  if(retry&&catalog.list(dispatches).some(row=>row.origin==='native'&&row.taskId===taskId))
   throw Error('The original native workflow confirmation is unresolved.');
  if(scientificRevision&&!retry&&catalog.list(kind).some(row=>row.taskId===taskId&&row.revisionSha256===scientificRevision))
   throw Error('The same scientific revision was already submitted.');
  const rows=catalog.list(kind).filter(row=>row.taskId===taskId);
  if(rows.some(row=>row.status==='unknown')||!retry&&(rows.some(row=>row.executionId===executionId)||
    catalog.list(dispatches).some(row=>row.origin==='native'&&row.taskId===taskId)))
   throw Error('请先核对原整图提交回执，不会重新提交。 / Observe the original workflow submission; it will not be replayed.');
 }
 function claimManual(taskId,executionId,retry,guard,binding,scientificRevision){
  if(!catalog.transaction)return; // Older injected read/write-only controllers have no durable journal.
  catalog.transaction(()=>{
   guard();assertManual(taskId,executionId,retry,scientificRevision);
   if(retry){catalog.put(dispatches,executionId,{origin:'native',executionId,taskId,binding,scientificRevision,retryReceipt:retry});return;}
   if(catalog.list(dispatches).some(row=>row.origin==='native'&&row.taskId===taskId)||catalog.get(dispatches,executionId)||catalog.get(executions,executionId))throw Error('This frozen graph already has a submission attempt.');
   catalog.put(dispatches,executionId,{origin:'native',executionId,taskId,binding,scientificRevision});
  });
 }
 function noteManual(state,binding,confirmedRetry){
  const row=catalog.get(dispatches,state.id);
  if(row?.origin==='native'&&equal(row.binding,binding)&&
    (!row.retryReceipt||row.retryReceipt===state.last_retry_receipt||row.retryReceipt===confirmedRetry))catalog.remove(dispatches,state.id);
 }
 return {forOwner,start,received,assertManual,claimManual,noteManual,manualRevision:id=>catalog.get(dispatches,id)?.scientificRevision,allFor:owner=>catalog.list(kind).filter(row=>ownerMatches(row,owner))};
}

export function assertRoadmapReceipt(row,state){
 if(state?.id!==row.executionId||state.task_id!==row.taskId||state.snapshot_sha256!==row.snapshotSha256||
   !Number.isFinite(state.confirmed_at)||state.confirmed_at<=0||!['running','passed','needs_review','failed','blocked','cancelled','unknown'].includes(state.status)||
   !state.nodes||typeof state.nodes!=='object'||Array.isArray(state.nodes)||!Array.isArray(state.goals)||
   !equal(Object.keys(state.nodes).sort(),row.stepIds)||!equal(state.goals.map(goal=>goal?.resource).sort(),row.goalIds)||
   row.workspaceReceipt&&(state.workspace_receipt?.workspace_id!==row.workspaceReceipt.workspaceId||state.workspace_receipt?.path!==row.workspaceReceipt.path||
    state.workspace_receipt?.provider!==row.provider||state.workspace_receipt?.thread_id!==row.threadId))
  throw Error('Unexpected receipt for the original frozen workflow.');
}

export function roadmapAttemptView(row,state){
 const received=row.status==='received';
 return {status:received?'submitted':'unknown',submission_state:received?'received':'unknown',automatic_retry:false,
  task_id:row.taskId,parameter_revision:row.parameterRevision,attempt_id:row.id,execution_id:row.executionId,
  snapshot_sha256:row.snapshotSha256,resource_id:row.source.resourceId,
  ...(received&&state?{worker_status:state.status,
   nodes:row.stepIds.map(step_id=>({step_id,status:state.nodes[step_id]?.status??'unknown'})),
   goals:row.goalIds.map(resource=>({resource,status:state.goals.find(goal=>goal.resource===resource)?.status??'unknown'}))}:{}),
  next_step:received?'The original worker received the frozen graph. Node start and physical goals are separate observations. / 原作业服务已接收冻结整图；节点启动及科学目标另行核对。':
   'Read this exact attempt on its original service with read_calculation_workflow_submission. Do not submit again. / 只核对原服务上的这次尝试，不重提。'};
}
