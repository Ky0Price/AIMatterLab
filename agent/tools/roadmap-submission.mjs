import {isDeepStrictEqual as equal} from 'node:util';
import {roadmapSubmissionTools} from '../../contracts/agent/managed-compute-capabilities.mjs';
import {normalizeInlineSchema,validateToolJson} from '../../contracts/tools/tool-package.mjs';
import {taskOperation} from '../../backend/main/workspace/task-operations.mjs';
import {delegatedRoadmapRevision} from '../../backend/main/workspace/roadmap-delegated-plan.mjs';
import {roadmapDigest,roadmapTextHash,roadmapIntentId} from '../../backend/main/workspace/roadmap-attempts.mjs';
import {directionData,readRoadmapDirection} from '../sessions/roadmap-direction.mjs';

const [submit,read]=roadmapSubmissionTools;
const unavailable=message=>Object.assign(Error(message),{operationNotStarted:true});
const noDelegation=()=>unavailable('本轮没有可核对的原整图提交委托。 / No verifiable original whole-graph instruction in this live turn.');
const auditKind='roadmap-direction-check';
const guidance={
 unwitnessed:'保留草稿；本轮没有与此整图匹配的普通发送见证。不要重试或宣称已提交。 / Keep the draft. No matching ordinary Send was witnessed; do not retry or report submission.',
 plan_or_no_submit:'保存或规划不等于提交。保留草稿，不必重复询问。 / Keep the draft; this is not a submission request. Do not ask again.',
 ambiguous:'只问一次原文中真正未决的整图、科学取舍或目标/费用条件；保留草稿。 / Ask once about the unresolved graph, scientific choice or target/billing condition; keep the draft.',
 allocation_unresolved:'只问一次无法核对的原部署设置、单位或上限；保留草稿。 / Clarify the unresolved original deployment settings, units or ceilings once; keep the draft.',
 unavailable:'只说明一次：此轮原模型无法完成安全独立判读；保留草稿，可使用原人工审阅/提交入口。不要切换服务商或重试。 / Explain once that safe independent interpretation is unavailable on the original model. Keep the draft; the existing manual review/submit path is available. Do not switch providers or retry.',
 timeout:'原模型独立判读超时；保留草稿，不重试。 / The original model timed out; keep the draft without retrying.',
 stale:'原轮次、目标、模型或修订已变化；丢弃结果并保留草稿。 / Original scope, target, model or revision changed. Discard the result and keep the draft.',
 already_checked:'原发送已经核对，不重复判读或发问。 / This original Send already had its one check. Do not interpret or ask again.',
};
const denied=(state,taskId)=>({state,receipt:{status:'blocked',code:'roadmap_direction_'+state,task_id:taskId,
 operation_state:'not_started',draft_state:'saved',automatic_retry:false,
 clarification:['ambiguous','allocation_unresolved'].includes(state)?'ask_once':'none',next_step:guidance[state]}});

export function createRoadmapSubmissionTools({agents,workflow,records,catalog,controller,resolve,checkResource,directionTimeoutMs=45000}){
 // These keys are main-owned per-turn objects. Nothing in a tool request can
 // set a first-save receipt, interpreter input, or positive interpretation.
 const fresh=new WeakMap(),reported=new WeakSet();
 function turn(scope){
  const send=agents.roadmapSendForTurn(scope);
  return send&&{...send,sessionId:scope.sessionId,id:roadmapIntentId({...scope,requestId:send.requestId}),textSha256:roadmapTextHash(send.request)};
 }
 function firstSave(scope,task,receipt){
  const send=agents.roadmapSendForTurn(scope);
  if(!send||send.owner.taskId!==null||receipt.status!=='draft'||receipt.has_roadmap!==true||receipt.task_id!==task.id||
    task.provider!==scope.provider||task.threadId!==scope.threadId||(task.projectId??null)!==(scope.projectId??null))return;
  fresh.set(send.owner,{id:task.id,revision:structuredClone(delegatedRoadmapRevision(task)),turnId:send.turnId});
 }
 function readOwner(scope,id){
  if(scope.isSubagent||!scope.sessionId||!scope.threadId||scope.checkCurrent?.()!==true||!workflow.sessionScopeCurrent(scope))
   throw unavailable('当前工具不拥有该流程或原项目。 / This session does not own the workflow or original project.');
  const owner=workflow.currentFor(scope.provider,scope.threadId),task=records.bound(scope.provider,scope.threadId);
  if(!task||task.id!==id||task.provider!==scope.provider||task.threadId!==scope.threadId||owner.taskId!==task.id||owner.projectId!==scope.projectId)
   throw unavailable('当前工具不拥有该流程或原项目。 / This session does not own the workflow or original project.');
  return {task,owner};
 }
 function submitBinding(scope,args){
  const intent=turn(scope);
  const {task,owner}=readOwner(scope,args.task_id);
  if(!intent)return null;
  const first=intent.owner.taskId===null?fresh.get(intent.owner):null;
  const fixed=intent.owner.taskId??first?.id,revision=structuredClone(delegatedRoadmapRevision(task));
  if(!fixed||fixed!==task.id||first&&(first.turnId!==intent.turnId||!equal(first.revision,revision))||
    intent.owner.taskId&&!equal(intent.revision,revision)||task.parameterRevision!==args.parameter_revision)return false;
  function assertCurrent(){
   const live=turn(scope),next=readOwner(scope,task.id);
   if(live?.owner!==intent.owner||live.turnId!==intent.turnId||live.generation!==intent.generation||
     !equal(owner,next.owner)||!equal(delegatedRoadmapRevision(next.task),revision))throw noDelegation();
  }
  assertCurrent();return {owner,intent,assertCurrent,task};
 }
 async function direction({scope,binding,task,guard,signal}){
  const {intent}=binding;
  // The existing taskOperation serializes/deduplicates in-flight calls;
  // this separate durable fence also refuses a second check after settling.
  // The port revalidates pre-send resource identity and the real grant without
  // a workspace write, a paid prompt or access to model-proposed sizing.
  let resourceCheck;
  try{resourceCheck=await checkResource({scope,resourceCapture:intent.resource,task,guard:()=>{guard();intent.checkResource?.();intent.resource?.assertCurrent();}});}
  catch(error){throw Object.assign(error,{operationNotStarted:true});}
  const assertCurrent=()=>{resourceCheck();intent.direction?.assertCurrent();};
  try{assertCurrent();}catch{return denied('stale',task.id);}
  const hasOriginalGraph=intent.owner.taskId!==null;
  const data=directionData(intent.request,hasOriginalGraph);
  // Durable consume-before-send fence. No model payload or semantic evidence
  // goes into it; after a crash/reopen it can only inhibit, never authorize.
  const claim=catalog.transaction(()=>{
   assertCurrent();const previous=catalog.get(auditKind,intent.id);
   if(previous)return previous.textSha256===intent.textSha256?'consumed':'changed';
   catalog.put(auditKind,intent.id,{textSha256:intent.textSha256,turnId:intent.turnId});return 'claimed';
  });
  if(claim!=='claimed')return denied(claim==='changed'?'stale':'already_checked',task.id);
  if(!intent.direction||!data)return denied('unavailable',task.id);
  const deadline=AbortSignal.timeout(directionTimeoutMs),stale=new AbortController();
  const runSignal=AbortSignal.any([intent.signal,deadline,stale.signal,...signal?[signal]:[]]);
  let onAbort,watch;
  try{
   try{assertCurrent();}catch{return denied('stale',task.id);}
   runSignal.throwIfAborted();
   const cancelled=new Promise((_,reject)=>{onAbort=()=>reject(unavailable('Independent interpretation cancelled'));runSignal.addEventListener('abort',onAbort,{once:true});});
   watch=setInterval(()=>{try{assertCurrent();}catch{stale.abort();}},150);watch.unref?.();
   const raw=await Promise.race([cancelled,Promise.resolve().then(()=>{
    runSignal.throwIfAborted();return intent.direction.run(data,{signal:runSignal,assertCurrent});
   })]);
   runSignal.throwIfAborted();assertCurrent();
   const result=readRoadmapDirection(raw,intent.request,hasOriginalGraph);
   return result.state==='interpreted'?{...result,assertCurrent}:denied(result.state,task.id);
  }catch{
   if(stale.signal.aborted||intent.signal.aborted)return denied('stale',task.id);
   if(!deadline.aborted){try{assertCurrent();}catch{return denied('stale',task.id);}}
   return denied(deadline.aborted?'timeout':'unavailable',task.id);
  }finally{clearInterval(watch);if(onAbort)runSignal.removeEventListener('abort',onAbort);}
 }
 return {tools:()=>roadmapSubmissionTools,owns:name=>name===submit.name||name===read.name,firstSave,
  async call(name,args,scope,{signal}={}){
   const mutation=name===submit.name;
   if(!mutation&&name!==read.name)throw unavailable('Unknown workflow submission tool');
   try{validateToolJson(args);args=normalizeInlineSchema(args,mutation?submit.inputSchema:read.inputSchema,name);}
   catch(error){throw Object.assign(error,{operationNotStarted:true});}
   if(mutation){
    const binding=submitBinding(scope,args);
    if(!binding)return denied(binding===false?'stale':'unwitnessed',args.task_id).receipt;
    const identity=roadmapDigest([binding.intent.id,args.cluster_id,args.queue_target_id,args.max_seconds,
      args.resources&&[args.resources.cpus,args.resources.gpus,args.resources.memory_mb]]);
    const result=await taskOperation(records,binding.owner.taskId,'roadmap-delegation',identity,async()=>{
     binding.assertCurrent();
     return controller.submitDelegated({binding,allocation:args,signal,
      authorize:options=>direction({scope,binding,signal,...options}),
      resolve:resolve({scope,resourceCapture:binding.intent.resource,intent:binding.intent,signal})});
    });
    if(result.clarification==='ask_once'||['roadmap_direction_unavailable','roadmap_direction_timeout'].includes(result.code)){
     if(reported.has(binding.intent.owner))return denied('already_checked',args.task_id).receipt;
     reported.add(binding.intent.owner);
    }
    return result;
   }
   const {owner}=readOwner(scope,args.task_id);
   const assertCurrent=()=>{const next=readOwner(scope,args.task_id);if(!equal(owner,next.owner))throw noDelegation();};
   assertCurrent();
   return controller.observeDelegated({owner,attemptId:args.attempt_id,assertCurrent,signal,resolve:resolve({scope,signal})});
  }
 };
}
