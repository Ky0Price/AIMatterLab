import {isDeepStrictEqual as equal} from 'node:util';
import {sshSourceId,wslSourceId} from '../compute/worker-service-version.mjs';
import {stableSshWorkerBinding} from '../../../contracts/compute/task-worker-binding.mjs';
import {validDshToolCallId} from '../../../contracts/compute/run-operation-receipt.mjs';

const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const count=value=>Number.isSafeInteger(value)&&value>=0;
const identity=file=>file&&digest(file.sha256)&&count(file.size);

function nodeEvidence(step,node,calls){
 const runId=node.run_id||null;
 const outputs=Object.entries(step.outputs).map(([port,declared])=>{
  const file=node.outputs?.[port],producer={step_id:step.id,port,run_id:runId};
  const matches=runId&&file?.resource===declared.resource&&equal(file.producer,producer);
  const observed=matches&&file.status==='observed'&&identity(file);
  return {port,resource:declared.resource,status:observed?'observed':matches&&['invalid','missing'].includes(file.status)?file.status:'unobserved',
   ...observed?{sha256:file.sha256,size:file.size,path:file.path}:{}};
 });
 const consumed=[];
 if(runId&&node.consumption?.status==='passed')for(const proof of node.consumed||[]){
  const file=node.inputs?.[proof.port];
  if(identity(file)&&step.inputs[proof.port]?.resource===file.resource&&proof.resource===file.resource&&
     proof.sha256===file.sha256&&proof.bytes_read===file.size&&equal(proof.producer??null,file.producer??null)){
   consumed.push({port:proof.port,resource:file.resource,path:file.path,sha256:proof.sha256,bytesRead:proof.bytes_read,
    producer:file.producer||null});
  }
 }
 return {id:step.id,label:step.label,tool:step.tool,runId,jobId:node.job_id||null,
  status:node.run_status||node.status||null,exitCode:Number.isInteger(node.exit?.exit_code)?node.exit.exit_code:null,
  consumption:node.consumption?.status==='failed'?'failed':consumed.length?'passed':'unobserved',consumed,outputs,
  calls:runId?calls.filter(call=>call.runId===runId&&(!call.jobId||!node.job_id||call.jobId===node.job_id))
   .map(({toolCallId,chatTurnId,toolName})=>({toolCallId,turnId:chatTurnId,toolName})):[]};
}

export function projectRoadmapEvidence({binding,snapshot,state,observedAt,attempts,owner}){
 const ssh=binding.kind==='ssh',sourceId=ssh?sshSourceId(stableSshWorkerBinding(binding)):wslSourceId(binding);
 const calls=attempts.filter(call=>sourceId&&call.sourceId===sourceId&&call.provider===owner.provider&&call.threadId===owner.threadId&&
  call.taskId===state.task_id&&call.kind===(ssh?'cluster-run':'run')&&call.projectId===snapshot.target.project_id&&
  call.state==='observed'&&call.toolName==='submit_compute_run'&&validDshToolCallId(call.toolCallId)&&call.chatTurnId);
 const nodes=snapshot.steps.map(step=>nodeEvidence(step,state.nodes[step.id]||{},calls));
 const goals=snapshot.goals.map(goal=>{
  const result=(state.goals||[]).find(row=>row.resource===goal.id),file=result?.artifact,producer=file?.producer;
  const source=producer?nodes.find(node=>node.id===producer.step_id&&node.runId&&node.runId===producer.run_id)
   ?.outputs.find(out=>out.port===producer.port&&out.resource===goal.id&&out.status==='observed'):snapshot.initial?.[goal.id];
  const linked=identity(file)&&identity(source)&&source.sha256===file.sha256&&source.size===file.size;
  const checks=(result?.checks||[]).map(check=>{
   const declared=goal.checks?.some(rule=>['requirement','fact','op','value'].every(key=>equal(rule[key],check[key])));
   if(!declared||!linked||!Object.hasOwn(check,'observed'))return {requirement:check.requirement,status:check.status==='unavailable'?'unavailable':'needs_review'};
   return {requirement:check.requirement,fact:check.fact,op:check.op,expected:check.value,observed:check.observed,status:check.status};
  });
  const verified=linked&&checks.length>0&&checks.every(check=>check.status==='passed')&&
   (goal.requirements||[]).every(line=>checks.some(check=>check.requirement===line))&&
   (goal.checks||[]).every(rule=>checks.some(check=>check.requirement===rule.requirement&&check.fact===rule.fact&&check.op===rule.op&&equal(check.expected,rule.value)));
  return {resource:goal.id,label:goal.label,status:verified&&result.status==='passed'?'passed':linked&&checks.some(check=>check.status==='failed')?'failed':linked?'needs_review':'unavailable',
   artifact:linked?{sha256:file.sha256,size:file.size,producer:producer||null}:null,checks};
 });
 return {taskId:state.task_id,executionId:state.id,snapshotSha256:state.snapshot_sha256,sourceId,observedAt,readAt:Date.now(),nodes,goals};
}
