import {randomUUID} from 'node:crypto';
import {observedClusterJobId,workerRunOperationFailure} from '../../../contracts/compute/run-operation-receipt.mjs';

const namespace='managed-compute-submit-attempt';
const submittedStatuses=new Set(['queued','running','succeeded','failed','cancelled']);
const conversationFields=['provider','threadId','projectId'];
const key=({sourceId,runId,kind})=>JSON.stringify([sourceId,kind,runId]);
const matchesConversation=(row,scope)=>!!scope.projectId&&conversationFields.every(field=>row?.[field]===scope[field]);
function runResult(response,rpcId){
 const data=response?.data,blocks=data?.result?.content;
 if(response?.status!==200||data?.jsonrpc!=='2.0'||data.id!==rpcId||data.error||data.result?.isError===true||
    !Array.isArray(blocks)||blocks.length!==1||blocks[0]?.type!=='text'||typeof blocks[0].text!=='string'||blocks[0].text.length>256*1024)return;
 try{return JSON.parse(blocks[0].text);}catch{/* The response did not identify an observed run. */}
}

/** A write fence at the transport boundary. After restart, an unfinished record needs a same-source read. */
export function createComputeSubmitAttempts({catalog,now=Date.now,uuid=randomUUID,onChange=()=>{}}){
 const inFlight=new Set();
 const read=ref=>catalog.get(namespace,key(ref));
 const unresolved=ref=>read(ref)?.state==='unconfirmed';
 const assertAvailable=ref=>{
  if(unresolved(ref))throw Error('managed_compute_run_action_unconfirmed');
 };
 function begin(scope,ref,turnId){
  assertAvailable(ref);
  const id=key(ref),attemptId=uuid();
  const row={provider:scope.provider,threadId:scope.threadId,taskId:scope.taskId??null,projectId:scope.projectId,
   ...ref,id,attemptId,...turnId?{turnId}:{},startedAt:now(),state:'unconfirmed'};
  catalog.put(namespace,id,row);
  inFlight.add(attemptId);
  return row;
 }
 function update(row,state,status){
  const current=read(row);
  if(current?.attemptId!==row.attemptId||current.state!=='unconfirmed')return;
  catalog.put(namespace,row.id,{...current,state,...status?{status}:{},resolvedAt:now()});
  onChange();
 }
 function observed(scope,ref,run){
  const cluster=ref.kind==='cluster-run';
  return run?.id===ref.runId&&run.project_id===scope.projectId&&
   (cluster?run.kind===undefined||run.kind==='cluster-run':run.kind!=='cluster-run')&&
   (submittedStatuses.has(run.status)||cluster&&run.status==='unknown'&&observedClusterJobId(run.job_id));
 }
 function finish(row,response,{monitoredSubmit,rpcId}={}){
  if(!row)return;
  inFlight.delete(row.attemptId);
  if(workerRunOperationFailure(response,rpcId)?.operation_state==='not_started'){
   update(row,'not_started');
   return;
  }
  const run=monitoredSubmit&&response?.status===200?response.data:runResult(response,rpcId);
  if(observed(row,row,run))update(row,'observed',run.status);
  else onChange();
 }
 function captureRead(scope,ref){
  const row=originalAttempt(scope,ref);
  if(row?.state!=='unconfirmed'||inFlight.has(row.attemptId))return;
  return (response,rpcId)=>{
   const run=runResult(response,rpcId);
   if(observed(scope,ref,run))update(row,'observed',run.status);
  };
 }
 function originalAttempt(scope,ref){
  const row=read(ref);
  if(row?.state!=='not_started'&&row?.resourceId===ref.resourceId&&matchesConversation(row,scope))return row;
 }
 function history(scope){
  return (catalog.list?.(namespace)||[]).filter(row=>matchesConversation(row,scope)&&row.state!=='not_started');
 }
 function list(scope){
  return history(scope).filter(row=>row.state==='unconfirmed')
   .sort((a,b)=>b.startedAt-a.startedAt)
   .map(({runId,kind,resourceId,sourceId,taskId,turnId,attemptId,startedAt})=>({
    runId,kind,resourceId,sourceId,...taskId?{originalTaskId:taskId}:{},...turnId?{turnId}:{},attemptId,startedAt,state:inFlight.has(attemptId)?'awaiting_reply':'needs_original_observation',
   }));
 }
 return {assertAvailable,begin,finish,captureRead,list,originalAttempt,history};
}
