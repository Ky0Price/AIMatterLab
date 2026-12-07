import {randomUUID} from 'node:crypto';
import {clusterReceiptConflict,observedClusterJobId,observedLocalSubmissionStatus,submitAttemptToolReceipt,workerRunOperationFailure,validDshToolCallId,toolAttemptNamespace} from '../../../contracts/compute/run-operation-receipt.mjs';

const namespace='managed-compute-submit-attempt';
const conversationFields=['provider','threadId','projectId'];
const selectionFields=[...conversationFields,'taskId','environmentId','inputRoot'];
const key=({sourceId,runId,kind})=>JSON.stringify([sourceId,kind,runId]);
const attemptIdValid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const conversationKey=(provider,threadId)=>provider+':'+threadId;
const matchesConversation=(row,scope)=>!!scope?.provider&&!!scope.threadId&&conversationFields.every(field=>(row?.[field]??null)===(scope[field]??null));
const attemptRows=(catalog,{provider,threadId})=>catalog.computeAttemptsForConversation?.(provider,threadId)??catalog.list?.(namespace)??[];

// The native context was replaced, while the observed operation still belongs to
// its original thread. The persisted recovery receipts provide only read access.
function recoveredOwners(catalog,scope){
 if(!scope?.provider||!scope.threadId)return [];
 const {provider,projectId}=scope,currentKey=conversationKey(provider,scope.threadId);
 const active=catalog.get('conversation',currentKey);
 if(!matchesConversation(active,scope)||(active.taskId??null)!==(scope.taskId??null)||catalog.get('deleted-conversation',currentKey)||
    catalog.get('retired-conversation-context',currentKey))return [];
 const checked=new Set([scope.threadId]),ancestors=[];
 let threadId=scope.threadId;
 for(;;){
  const links=(catalog.retiredContextsForReplacement?.(provider,threadId)??catalog.list?.('retired-conversation-context')??[])
   .filter(link=>link?.provider===provider&&link.replacementThreadId===threadId);
  if(links.length!==1)return ancestors;
  const [link]=links,previous=link.threadId;
  if(typeof previous!=='string'||!previous||previous.length>200||(link.projectId??null)!==(projectId??null)||link.taskId!==null||
     !(link.reason==='explicit-missing-history-recovery'||provider==='codex'&&link.reason==='verified-empty-recovery'))return ancestors;
  if(checked.has(previous))return [];
  const previousKey=conversationKey(provider,previous);
  if(link.id!==undefined&&link.id!==previousKey||catalog.get('deleted-conversation',previousKey)||catalog.get('conversation',previousKey))return ancestors;
  checked.add(previous);ancestors.push({provider,threadId:previous,projectId});threadId=previous;
 }
}

function recoveredAttempts(catalog,scope){
 return recoveredOwners(catalog,scope).flatMap(owner=>attemptRows(catalog,owner).filter(row=>
  matchesConversation(row,owner)&&row.taskId===null&&row.state!=='not_started'&&attemptIdValid(row.attemptId)));
}

export function recoveredSubmissionCards(catalog,scope){
 return recoveredAttempts(catalog,scope).sort((left,right)=>right.startedAt-left.startedAt).map(row=>({
  id:'recovered-submit-'+row.attemptId,type:'mcpToolCall',tool:'submit_compute_run',
  ...submitAttemptToolReceipt(row),recoveredSubmission:true,
 }));
}

export function workerRunFromMcpReply(response,rpcId){
 const data=response?.data,blocks=data?.result?.content;
 if(response?.status!==200||data?.jsonrpc!=='2.0'||data.id!==rpcId||data.error||data.result?.isError===true||
    !Array.isArray(blocks)||blocks.length!==1||blocks[0]?.type!=='text'||typeof blocks[0].text!=='string'||blocks[0].text.length>256*1024)return;
 try{return JSON.parse(blocks[0].text);}catch{/* The response did not identify an observed run. */}
}

/** A write fence at the transport boundary. After restart, an unfinished record needs a same-source read. */
export function createComputeSubmitAttempts({catalog,now=Date.now,uuid=randomUUID,onChange=()=>{}}){
 const inFlight=new Set(),latestRead=new Map();
 const read=ref=>catalog.get(namespace,key(ref));
 const unresolved=ref=>read(ref)?.state==='unconfirmed';
 const assertAvailable=ref=>{
  if(unresolved(ref))throw Error('managed_compute_run_action_unconfirmed');
 };
 function save(row){
  const write=()=>{catalog.put(namespace,row.id,row);if(row.toolCallId)catalog.put(toolAttemptNamespace,row.toolCallId,row);};
  if(row.toolCallId&&catalog.transaction)catalog.transaction(write);else write();
 }
 function begin(scope,ref,turnId,toolCallId,chatTurnId){
  assertAvailable(ref);
  const correlated=validDshToolCallId(toolCallId)&&typeof chatTurnId==='string'&&chatTurnId.length>0;
  if(correlated&&catalog.get(toolAttemptNamespace,toolCallId))throw Error('managed_compute_run_action_already_dispatched');
  const id=key(ref),attemptId=uuid();
  const row={provider:scope.provider,threadId:scope.threadId,taskId:scope.taskId??null,projectId:scope.projectId,
   ...ref,id,attemptId,...turnId?{turnId}:{},...correlated?{toolCallId,chatTurnId,toolName:'submit_compute_run'}:{},startedAt:now(),state:'unconfirmed'};
  save(row);
  inFlight.add(attemptId);
  return row;
 }
 function update(row,state,status,jobId,observedSourceId=row.sourceId){
  const current=read(row);
  if(current?.attemptId!==row.attemptId||current.state!=='unconfirmed')return;
  const {reconciliationEvidence:priorConflict,...original}=current;
  const changed={...original,observedSourceId,state,...status?{status}:{},...observedClusterJobId(jobId)?{jobId}:{},resolvedAt:now()};
  save(changed);onChange(changed);
 }
 function observed(scope,ref,run){
  const cluster=ref.kind==='cluster-run';
  return !run?.reconciliation_evidence?.conflict&&run?.id===ref.runId&&run.project_id===(ref.workerProjectId||scope.projectId)&&
   (cluster?run.kind===undefined||run.kind==='cluster-run':run.kind!=='cluster-run')&&
   (!cluster||!ref.toolCallId||observedClusterJobId(run.job_id))&&
   (observedLocalSubmissionStatus(run.status)||cluster&&run.status==='unknown'&&observedClusterJobId(run.job_id));
 }
 function recordConflict(row,run,observedSourceId=row.sourceId){
  if(!row.toolCallId||row.kind!=='cluster-run'||run?.id!==row.runId||run.project_id!==(row.workerProjectId||row.projectId)||
     run.kind!==undefined&&run.kind!=='cluster-run')return false;
  const evidence=clusterReceiptConflict(run,row.jobId);
  if(!evidence)return false;
  const changed={...row,state:'unconfirmed',observedSourceId,reconciliationEvidence:evidence};
  save(changed);onChange(changed);return true;
 }
 function finish(row,response,{monitoredSubmit,rpcId}={}){
  if(!row)return;
  inFlight.delete(row.attemptId);
  if(workerRunOperationFailure(response,rpcId)?.operation_state==='not_started'){
   update(row,'not_started');
   return;
  }
  const run=monitoredSubmit&&response?.status===200?response.data:workerRunFromMcpReply(response,rpcId);
  if(recordConflict(row,run))return;
  if(observed(row,row,run))update(row,'observed',run.status,run.job_id);
  else onChange();
 }
 function captureRead(scope,ref){
  const row=originalAttempt(scope,ref);
  if(!row||inFlight.has(row.attemptId)||row.state!=='unconfirmed'&&!(row.toolCallId&&row.kind==='cluster-run'))return;
  const ticket={};
  latestRead.set(row.attemptId,ticket);
  return (response,rpcId)=>{
   if(latestRead.get(row.attemptId)!==ticket)return;
   latestRead.delete(row.attemptId);
   const run=workerRunFromMcpReply(response,rpcId);
   const current=read(ref);
   if(!current||current.attemptId!==row.attemptId||run?.id!==row.runId||run.project_id!==(row.workerProjectId||scope.projectId))return;
   const observedSourceId=ref.observedSourceId??ref.sourceId;
   if(recordConflict(current,run,observedSourceId))return;
   if(observed(scope,current,run)&&current.state==='unconfirmed')update(current,'observed',run.status,run.job_id,observedSourceId);
  };
 }
 function originalAttempt(scope,ref){
  const row=read(ref);
  if(!row||row.state==='not_started'||row.resourceId!==ref.resourceId)return;
  if(matchesConversation(row,scope)||row.taskId===null&&recoveredOwners(catalog,scope).some(owner=>matchesConversation(row,owner)))return row;
 }
 async function observeOriginal(row,selected,selectedOwner,serviceRequest){
  const current=()=>{
   const next=selectedOwner();
   return !!row&&next.revision===selected.revision&&selectionFields.every(field=>next.context?.[field]===selected.context?.[field])&&
    originalAttempt(next.context,row)?.attemptId===row.attemptId;
  };
  const checkCurrent=()=>{if(!current())throw Error('managed_compute_context_changed');};
  checkCurrent();
  const scope={...selected.context,checkCurrent:current};
  const rpcId=randomUUID(),name=row.kind==='cluster-run'?'cluster_run_status':'run_status';
  const response=await serviceRequest(scope,{resourceId:row.resourceId,expectedRunSourceId:row.sourceId,method:'POST',target:'/mcp',mcp:true,
   data:{jsonrpc:'2.0',id:rpcId,method:'tools/call',params:{name,arguments:{run_id:row.runId}}},timeoutMs:20000,checkCurrent});
  checkCurrent();
  const run=workerRunFromMcpReply(response,rpcId);
  if(run?.id!==row.runId||run.project_id!==(row.workerProjectId||row.projectId)||(row.kind==='cluster-run'?run.kind!==undefined&&run.kind!=='cluster-run':run.kind==='cluster-run'))throw Error('未能核对原作业，请检查原计算服务。');
  // The service records only the newest read. A late response must return that durable result.
  const updated=read(row);
  const observedRunId=run.migration_origin?.run_id===row.runId&&/^migrated-[a-f0-9]{64}$/.test(response.observedRunId||'')
   ?response.observedRunId:undefined;
  return {state:updated.state,...response.observedSourceId?{observedSourceId:response.observedSourceId}:{},...updated.reconciliationEvidence?{reconciliationEvidence:updated.reconciliationEvidence}:{},
   ...observedRunId?{observedRunId}:{},
   ...updated.state==='observed'&&updated.kind==='cluster-run'&&observedClusterJobId(updated.jobId)?{jobId:updated.jobId}:{},
   ...updated.state==='observed'&&updated.kind==='run'&&observedLocalSubmissionStatus(updated.status)?{runStatus:updated.status}:{}};
 }
 function observeToolRun(toolCallId,selectedOwner,serviceRequest){
  if(!validDshToolCallId(toolCallId))throw Error('Invalid submission reference');
  const row=catalog.get(toolAttemptNamespace,toolCallId);
  return observeOriginal(row?.toolCallId===toolCallId&&row.toolName==='submit_compute_run'?row:null,selectedOwner(),selectedOwner,serviceRequest);
 }
 function observeRecoveredRun(attemptId,selectedOwner,serviceRequest){
  if(!attemptIdValid(attemptId))throw Error('Invalid submission reference');
  const selected=selectedOwner(),row=recoveredAttempts(catalog,selected.context).find(row=>row.attemptId===attemptId);
  return observeOriginal(row,selected,selectedOwner,serviceRequest);
 }
 function history(scope){
  if(!scope?.provider||!scope.threadId)return [];
  return [...attemptRows(catalog,scope).filter(row=>matchesConversation(row,scope)&&row.state!=='not_started'),...recoveredAttempts(catalog,scope)];
 }
 function summarize(rows){
  return rows.filter(row=>row.state==='unconfirmed')
   .sort((a,b)=>b.startedAt-a.startedAt)
   .map(({runId,kind,resourceId,sourceId,taskId,turnId,attemptId,startedAt})=>({
    runId,kind,resourceId,sourceId,...taskId?{originalTaskId:taskId}:{},...turnId?{turnId}:{},attemptId,startedAt,state:inFlight.has(attemptId)?'awaiting_reply':'needs_original_observation',
   }));
 }
 function list(scope){return summarize(history(scope));}
 function conversationState(scope){
  const rows=history(scope);
  return {history:rows,attempts:summarize(rows)};
 }
 return {assertAvailable,begin,finish,captureRead,list,originalAttempt,observeToolRun,observeRecoveredRun,history,conversationState};
}
