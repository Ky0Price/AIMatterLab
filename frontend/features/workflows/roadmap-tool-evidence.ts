import type {RoadmapExecution,RoadmapMissingTools,RoadmapPreview} from '../../../contracts/dto/roadmap-execution';
import type {RoadmapStep,WorkflowRoadmap} from '../../../contracts/workflows/roadmap.mjs';

export type ToolEvidence={status:'ready'|'needs_setup'|'unsupported'|'unchecked';reason?:string;receipt?:string;activation?:string};
const labels={ready:'可派发 · 待检查',needs_setup:'工具配置不足',unsupported:'此图适配器未支持',unchecked:'执行能力待核对'} as const;
export const evidenceLabel=(item:ToolEvidence)=>item.status==='ready'&&item.activation?'已实测 · 可派发':labels[item.status];
export const unchecked:ToolEvidence={status:'unchecked'};

export function offersPostprocessor(roadmap:WorkflowRoadmap,step:RoadmapStep){
 return !roadmap.tool_group&&step.inputs.length>0&&step.outputs.length>0&&!step.tool.endsWith('.md')&&
  !step.components?.length&&!Object.keys(step.runtime||{}).length;
}

export function stepEvidence(result:RoadmapMissingTools|RoadmapPreview,history:RoadmapExecution[]=[]):Record<string,ToolEvidence>{
 const rows:Record<string,ToolEvidence>={};
 if('snapshot' in result){
  const run=history.find(row=>row.task_id===result.snapshot.task_id&&row.snapshot_sha256===result.snapshot_sha256);
  for(const step of result.snapshot.steps){
   const actual=run?.nodes?.[step.id];
   const interrupted=['failed','blocked','unknown','cancelled','canceled'];
   if(run&&actual&&(interrupted.includes(actual.status)||interrupted.includes(actual.run_status||''))){
    rows[step.id]={status:'unchecked',reason:actual.reason||'请核对原执行回执。',receipt:run.id};
   }else{
    rows[step.id]={status:'ready',receipt:result.snapshot_sha256,activation:step.entry?.kind==='resource_tool'&&step.entry.tested_here===true?step.entry.activation_id:undefined};
   }
  }
  return rows;
 }
 for(const item of result.verified_steps||[]){
  if(/^[a-f0-9]{64}$/.test(item.verification_sha256))rows[item.step_id]={status:'ready',receipt:item.verification_sha256,activation:item.activation_id};
 }
 for(const item of result.missing_tools){
  const unsupported=['unsupported_graph_tool','unsupported_in_process_components'].includes(item.reason);
  rows[item.step_id]={status:unsupported?'unsupported':'needs_setup',reason:item.reason};
 }
 return rows;
}

export function evidenceReason(reason:string){
 if(reason==='unsupported_graph_tool')return '当前目标没有此工具的图执行适配器。';
 if(reason==='unsupported_in_process_components')return '此同进程组合需要匹配的 MD 适配器及联合测试。';
 if(reason==='tool_not_configured')return '此工具尚未在当前资源上配置。';
 return reason;
}
