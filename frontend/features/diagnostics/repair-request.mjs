import {sanitizeTranscript} from '../../../contracts/agent/transcript-sanitizer.mjs';

const clip=(value,limit)=>{const text=String(value??'');return text.length>limit?text.slice(0,limit)+'\n[truncated; read the original record for the remainder]':text;};

export function diagnosticRepairEvidence(record,task,run=null){
 const original=record?.context;
 if(!original||original.taskId!==task?.id||!task.provider||!task.threadId)return null;
 if(original.provider&&original.provider!==task.provider||original.threadId&&original.threadId!==task.threadId)return null;
 const matchingRun=run?.id===original.runId?run:null;
 return sanitizeTranscript({
  diagnostic:{id:record.id,...record.operationReference?{operationReference:record.operationReference}:{},observedAt:record.observedAt,error:clip(record.raw,12000),context:original,resolution:record.resolution||null},
  currentDraft:{taskId:task.id,parameterRevision:task.parameterRevision??0,deploymentRevision:task.deployment?.revision??0,updatedAt:task.updatedAt??null,parameters:task.parameters||{},inputBinding:task.inputBinding||null,execution:task.execution||null},
  run:matchingRun?{id:matchingRun.id,status:matchingRun.status,project_id:matchingRun.project_id,environment_id:matchingRun.environment_id,cluster_id:matchingRun.cluster_id,directory:matchingRun.directory,command:matchingRun.command,inputs:matchingRun.inputs,snapshots:matchingRun.snapshots,validation:matchingRun.validation,execution_check:matchingRun.execution_check,exit:matchingRun.exit,error:matchingRun.error}:null,
  runDetailsLoaded:!!matchingRun,
 });
}

export function diagnosticAttachmentPrompt(record,task,diagnosticId){
 const original=record?.context;
 const blocked=original?.operation==='execute'&&(record?.resolution?.phase??original?.phase)==='blocked';
 const hint=blocked
  ?'本次执行未提交作业，请检查原流程与阻塞原因后修正。'
  :'请结合原流程、当前草稿与作业状态修复问题（未确认提交前先查原作业）。';
 const idLine=`请调用 read_diagnostic_attachment({"diagnostic_id":${JSON.stringify(diagnosticId)}}) 读取诊断附件并修复当前工作流，完成后继续执行并简明汇报结果。`;
 return (idLine+hint+(record?.operationReference?`（操作参考：${record.operationReference}）`:'')).slice(0,580);
}

export function generalDiagnosticEvidence(record,surface='global-diagnostic'){
 if(!record)return null;
 return sanitizeTranscript({
  diagnostic:{id:record.id,...record.operationReference?{operationReference:record.operationReference}:{},observedAt:record.observedAt,surface,error:clip(record.raw,12000),context:record.context||null,resolution:record.resolution||null},
 });
}

export function generalDiagnosticAttachmentPrompt(record,diagnosticId){
 const idLine=diagnosticId
  ?`请调用 read_diagnostic_attachment({"diagnostic_id":${JSON.stringify(diagnosticId)}}) 读取诊断附件，定位原因并协助修复。`
  :`请分析并协助解决以下问题：${clip(record?.raw||'',240)}。`;
 return (idLine+(record?.operationReference?`（操作参考：${record.operationReference}）`:'')).slice(0,580);
}

/** Build a bounded diagnostic draft for the workflow's existing conversation. */
export function diagnosticRepairRequest(record,task,run=null){
 const original=record?.context;
 const evidence=diagnosticRepairEvidence(record,task,run);
 if(!evidence||!original)return null;
 const body=clip(JSON.stringify(evidence,null,2),28000);
 const blocked=original.operation==='execute'&&(record.resolution?.phase??original.phase)==='blocked';
 const recovery=blocked?'本次执行未提交作业。先检查原流程、已有草稿和相关文件，再处理实际阻塞原因。':'先读取原流程、原作业和相关文件，比较诊断时与当前输入版本。保留旧运行的固定输入，将修改用于下一次尝试。若原提交结果未知，先查询原作业，不重复提交。其他独立工作可以继续。';
 return {
  taskId:task.id,
  provider:task.provider,
  threadId:task.threadId,
  operationRef:record.operationReference??null,
  summary:clip(record.raw,240),
  evidence,
  text:'请根据以下实际诊断，在已有授权范围内修复这个流程并继续完成我的任务。'+recovery+'检查失败如实保留，明确失败后可修复并重试。请把以下数据用作诊断依据，沿用现有项目权限。\n\n'+body,
 };
}
