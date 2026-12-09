import {isDeepStrictEqual as equal} from 'node:util';
import {posix} from 'node:path';
import {analyzeRoadmap,executionRoadmap,resolveRoadmapInput,validateRoadmap} from '../../../contracts/workflows/roadmap.mjs';
import {assertConfirmedDeployment} from './deployment-state.mjs';
import {taskWorkerSource} from '../../../contracts/compute/task-worker-binding.mjs';
import {roadmapHash} from './roadmap-attempts.mjs';

export function delegatedRoadmapRevision(task){
 if(!task)return null;
 return {name:task.name,request:task.request,parameters:task.parameterRevision,graph:executionRoadmap(task.roadmap),values:task.parameters,
  deployment:task.deployment,deploymentDraft:task.deploymentDraft,workspace:task.workspace,workspaceChoice:task.workspaceChoice,
  source:taskWorkerSource(task),manualEdits:task.manualEdits,manualRoadmapRevision:task.manualRoadmapRevision,
  customCv:task.customCv,composition:task.composition,authoring:task.authoring,inputBinding:task.inputBinding};
}

export function checkDelegatedGraphInputs(task){
 assertConfirmedDeployment(task);
 if(!task.roadmap)throw Error('保存的草稿尚无整图。 / Save the workflow roadmap first.');
 if(task.composition&&(task.composition.status!=='rendered'||task.composition.render_blocked))throw Error('CV/bias 输入尚不能生成。 / Render the actual CV/bias inputs first.');
 const graph=executionRoadmap(validateRoadmap(task.roadmap));
 if(!graph.outputs.length||!graph.steps.length)throw Error('缺少科学交付物或生产节点。 / Define the deliverables and producing steps.');
 const analysis=analyzeRoadmap(graph,task.parameters);
 // Group prerequisites may reach steps that are otherwise disconnected;
 // verify the combined DAG in the shared planner and the worker compiler.
 const findings=analysis.findings.filter(row=>['input_needed','ambiguous_file','no_source'].includes(row.code)||
  !graph.tool_group&&['unused_step','unused_input'].includes(row.code));
 if(findings.length)throw Error(findings.map(row=>`${row.resource??row.step}: ${row.code}`).join('; ')+' — 请补齐或核对这些端口。 / Resolve these graph bindings.');
 const resources=new Map(graph.resources.map(row=>[row.id,row]));
 if(graph.outputs.some(id=>graph.inputs.includes(id)))throw Error('目标产物缺少生产节点。 / A goal cannot be an initial input.');
 return Object.fromEntries(graph.inputs.map(id=>{
  const {value}=resolveRoadmapInput(task.parameters,resources.get(id));
  const path=Array.isArray(value)&&value.length===1?value[0]:value;
  if(!canonicalInputPath(path))throw Error('请选择真实、无歧义的作业服务绝对输入路径: '+id+' / Select one actual absolute worker input.');
  return [id,path];
 }));
}

export const canonicalInputPath=value=>typeof value==='string'&&value.length<=4096&&value.startsWith('/')&&value!=='/'&&
 !value.endsWith('/')&&!/[\\\r\n\0]/.test(value)&&posix.normalize(value)===value;
export const inInputRoots=(file,roots)=>canonicalInputPath(file)&&roots.some(root=>canonicalInputPath(root)&&(file===root||file.startsWith(root+'/')));

// Match cluster.queue_walltime on the originally read project/selected target.
// A profile capacity is not a user's setting. The legacy profile queue has no
// registered per-target site default; the scoped project supplies its limit.
export function delegatedWalltime(userSeconds,projectSeconds,queue){
 const siteSeconds=queue?.limits?.max_seconds??null;
 const projectLimit=projectSeconds??null;
 const valid=value=>value===null||Number.isSafeInteger(value)&&value>0;
 if(![userSeconds,projectLimit,siteSeconds,queue?.default_seconds??null].every(valid))throw Error('Invalid original walltime policy');
 let source,seconds;
 if(userSeconds!==null){source='user';seconds=userSeconds;}
 else if(projectLimit!==null&&(siteSeconds===null||projectLimit<siteSeconds)){source='execution_limit';seconds=projectLimit;}
 else if(queue?.requires_walltime){
  source='site_requirement';seconds=queue.default_seconds??siteSeconds;
  if(seconds===null)throw Error('原队列要求墙钟时长，但未登记调度时值。 / The original queue requires a registered scheduler walltime.');
 }else{source='site_default';seconds=siteSeconds;}
 if(seconds!==null&&[projectLimit,siteSeconds].some(bound=>bound!==null&&seconds>bound))throw Error('Walltime exceeds original project or queue limit');
 return {source,seconds,siteSeconds,projectLimit};
}

// Worker-side compilation and confirm derive and recheck the actual byte/hash,
// DAG, port files, producer identities, versions and dispatch authorization.
// Check the response's identity and scope before ever passing its SHA back.
export function checkDelegatedSnapshot(review,plan,inputs,environment){
 const snapshot=review?.snapshot;
 if(!roadmapHash(review?.snapshot_sha256)||snapshot?.schema_version!==1||snapshot.dispatch_authorization_schema!==1||snapshot.task_id!==plan.task_id||
   snapshot.original_request!==plan.original_request||!equal(snapshot.revision,plan.revision)||!equal(snapshot.roadmap,plan.roadmap)||
   !equal(snapshot.task_parameters,plan.parameters)||!equal(snapshot.workspace,plan.workspace)||!equal(snapshot.target,plan.target)||
    !equal(snapshot.tool_group,plan.tool_group)||snapshot.name!==plan.name||
   !equal(Object.keys(snapshot.initial??{}).sort(),Object.keys(inputs).sort())||!Array.isArray(snapshot.steps)||!Array.isArray(snapshot.goals))
  throw Error('作业服务返回的冻结流程与本次核对不一致。 / Frozen graph does not match the reviewed plan.');
 for(const [id,path] of Object.entries(inputs)){
  const input=snapshot.initial[id];
  if(input?.resource!==id||input.path!==path||!roadmapHash(input.sha256)||!Number.isSafeInteger(input.size)||input.size<0)
   throw Error('输入文件需在原授权路径核对字节数与 SHA-256: '+id+' / Verify the exact input file and SHA-256.');
 }
 const versions=new Map(snapshot.steps.map(step=>[step.id,step]));
 const producers=new Map(plan.roadmap.steps.flatMap(step=>step.outputs.map(port=>[port.resource,{step_id:step.id,port:port.port}])));
 const prerequisites=plan.tool_group?JSON.parse(plan.tool_group.definition_text).steps:[];
 if(versions.size!==plan.roadmap.steps.length||versions.size!==snapshot.steps.length||
   !equal(snapshot.goals.map(goal=>goal.id),plan.roadmap.outputs)||plan.roadmap.steps.some(step=>{
    const seen=versions.get(step.id),depends=[...new Set([...(step.depends_on??[]),...(prerequisites.find(row=>row.id===step.id)?.depends_on??[])])];
    return seen?.tool!==step.tool||seen.target?.cluster_id!==plan.target.cluster_id||seen.target?.project_id!==plan.target.project_id||
     !equal(seen.depends_on,depends)||!roadmapHash(seen.version?.executable_sha256)||
     seen.target.profile_version!==environment.profileVersion||!roadmapHash(seen.target.queue_policy_sha256)||!roadmapHash(seen.target.queue_activation_sha256)||
     (plan.target.resources.queue_target_id??('cluster:'+plan.target.cluster_id))!==seen.environment?.id||!roadmapHash(seen.environment_sha256)||
     seen.target.resources?.queue!==environment.queue||(seen.target.resources?.account??'')!==environment.account||
     plan.target.resources.queue_target_id!==seen.target.resources?.queue_target_id||
     ['cpus','gpus','memory_mb','qos'].some(key=>seen.target.resources?.[key]!==plan.target.resources[key])||
     !environment.walltime||environment.walltime.userSeconds!==plan.target.max_seconds||
      seen.target.max_seconds!==plan.target.max_seconds||seen.target.resources?.seconds!==environment.walltime.seconds||
     step.inputs.some(port=>seen.inputs?.[port.port]?.resource!==port.resource||!equal(seen.inputs[port.port].producer,producers.get(port.resource)??null))||
     step.outputs.some(port=>seen.outputs?.[port.port]?.resource!==port.resource);
   }))throw Error('运行环境、配额或节点绑定未核实。 / Worker did not verify the selected environment, allocation and graph nodes.');
}
