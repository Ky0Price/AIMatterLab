import {isDeepStrictEqual as equal} from 'node:util';
import {sameWorkerBinding} from '../../../contracts/compute/task-worker-binding.mjs';
import {roadmapExecutionId,roadmapHash} from './roadmap-attempts.mjs';

const version=value=>Number.isSafeInteger(value)&&value>=0;
const kinds=new Set(['run','cluster-run']);

/** Compare only recorded revisions; an unclassified old run or pending dispatch is not an unlock. */
export function currentRunLock(task){
 const {parameterRevision:current,deployment,execution}=task;
 const prepared=deployment?.prepared,request=deployment?.request;
 const artifacts=(task.artifacts||[]).filter(row=>kinds.has(row.kind));
 const older=value=>version(value)&&value<current;
 const linked=(ref,kind)=>{
  const matched=artifacts.filter(row=>typeof ref.artifactId==='string'&&row.id===ref.artifactId&&(!kind||row.kind===kind));
  return matched.length===1&&matched[0].preparedRevision===ref.parameterRevision;
 };
 if(prepared&&(!older(prepared.parameterRevision)||!linked(prepared)))return true;
 if(request&&(!older(request.parameterRevision)||!prepared||request.parameterRevision!==prepared.parameterRevision||
    request.deploymentRevision!==prepared.deploymentRevision||request.projectId!==prepared.projectId))return true;
 if(['validating','submitting','unknown'].includes(execution?.phase)||execution?.status==='unknown')return true;
 if(execution?.artifactId&&(!older(execution.parameterRevision)||!linked(execution,execution.artifactKind)))return true;
 if(['queued','running'].includes(execution?.status)&&(!execution.artifactId||execution.phase!=='confirmed'))return true;
 if(task.inputBinding&&(!older(task.inputBinding.parameterRevision)||!linked(task.inputBinding)))return true;
 return artifacts.some(row=>!older(row.preparedRevision));
}

const index='roadmap-execution-index',attempts='roadmap-submission-attempt';
const maxSnapshots=32;
const statuses=new Set(['running','passed','needs_review','failed','blocked','cancelled']);
export function localNativeExecutionState(catalog,task){
 if(!task.roadmap)return null;
 const rows=catalog.roadmapExecutionsForTask?.(task.id)??catalog.list?.(index)?.filter(row=>row.task_id===task.id);
 const submissions=catalog.list?.(attempts)?.filter(row=>row.taskId===task.id);
 return {rows,submissions};
}

/** The worker list does not carry the draft revision. Use only its bounded, exact snapshot read. */
export async function roadmapNativeLock(ctx,worker,local){
 const {task}=ctx;
 const {rows,submissions}=local;
 if(!Array.isArray(rows)||!Array.isArray(submissions)||rows.length>maxSnapshots||submissions.length>maxSnapshots)return 'execution_lock_unverified';
 if(submissions.some(row=>row.status!=='received'))return 'execution_locked';
 if(worker.connection.health?.roadmap_execution_schema!==1)return 'execution_lock_unverified';
 const valid=(row,digest)=>row?.task_id===task.id&&roadmapHash(digest)&&row.id===roadmapExecutionId(task.id,digest)&&
   Number.isFinite(row.confirmed_at)&&row.confirmed_at>0;
 try{
  const states=await ctx.call('POST','/api/workflow/roadmap/list',{task_id:task.id});
  if(!Array.isArray(states)||states.length>maxSnapshots)return 'execution_lock_unverified';
  if(states.some(row=>row?.task_id===task.id&&row.status==='unknown'))return 'execution_locked';
  if(states.some(row=>!valid(row,row?.snapshot_sha256)||!statuses.has(row.status))||new Set(states.map(row=>row.id)).size!==states.length)
   return 'execution_lock_unverified';
  const byId=new Map(states.map(row=>[row.id,row]));
  const format=worker.connection.health?.job_record_schema??1;
  if(!Number.isSafeInteger(format)||format<1)return 'execution_lock_unverified';
  for(const row of rows){
   const state=byId.get(row?.id);
   if(!state||!valid(row,row.snapshot_sha256)||row.confirmed_at!==state.confirmed_at||(row.job_record_schema??1)!==format||
    !sameWorkerBinding(row.worker_binding,worker))
    return 'execution_lock_unverified';
  }
  for(const row of submissions){
   const state=byId.get(row.executionId);
   if(!state||row.provider!==task.provider||row.threadId!==task.threadId||row.projectId!==task.projectId||
     row.snapshotSha256!==state.snapshot_sha256||row.confirmedAt!==state.confirmed_at||row.source?.format!==format||!sameWorkerBinding(row.source?.binding,worker))
    return 'execution_lock_unverified';
  }
  for(const state of states){
   if(Object.keys(state.initial_private_versions||{}).length)return 'execution_lock_unverified';
   const observed=await ctx.call('POST','/api/workflow/roadmap/snapshot',{task_id:task.id,execution_id:state.id});
   // The worker verifies SHA against the stored snapshot before returning it.
   const snapshot=observed?.snapshot,revision=snapshot?.revision;
   if(observed?.snapshot_sha256!==state.snapshot_sha256||snapshot?.schema_version!==1||snapshot.task_id!==task.id||
    !version(revision?.parameters)||!version(revision?.deployment)||
    snapshot.target?.cluster_id&&(snapshot.target.conversation?.provider!==task.provider||snapshot.target.conversation?.thread_id!==task.threadId))
    return 'execution_lock_unverified';
   if(revision.parameters>=task.parameterRevision)return 'execution_locked';
  }
  if(states.length){
   // Catch a new confirm or an unresolved transition while inspecting older
   // receipts. This is an observation, not a cross-service execution mutex.
   const fresh=await ctx.call('POST','/api/workflow/roadmap/list',{task_id:task.id});
   const identity=row=>JSON.stringify([row?.task_id,row?.id,row?.snapshot_sha256,row?.confirmed_at,statuses.has(row?.status),
    !!Object.keys(row?.initial_private_versions||{}).length]);
   if(!Array.isArray(fresh)||fresh.length!==states.length||!equal(fresh.map(identity).sort(),states.map(identity).sort()))return 'execution_lock_unverified';
  }
  return null;
 }catch{ctx.guard();return 'execution_lock_unverified';}
}

/** Commit the owner and whole-row comparison under the catalog's BEGIN IMMEDIATE.
 * TaskRecords.save publishes inside the call, so publish the identical event only after COMMIT. */
export function commitNativeDraft({catalog,records,ctx,next,locks,assertIdle,invocationCurrent}){
 const saved=catalog.transaction(()=>{
  ctx.guard();assertIdle(ctx.task);
  const before=catalog.get('agent-task',ctx.task.id);
  if(!equal(before,ctx.task)||!equal(locks,localNativeExecutionState(catalog,ctx.task))||!invocationCurrent())return null;
  next.updatedAt=Math.max(Date.now(),(before.updatedAt||0)+1);
  return catalog.put('agent-task',next.id,next);
 });
 if(!saved)return null;
 records.cache?.set(saved.id,saved);
 records.publish?.({method:'studio/taskUpdated',provider:saved.provider,params:{task:saved,showFlow:false}});
 return saved;
}
