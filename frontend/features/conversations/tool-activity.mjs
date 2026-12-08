import {hasSubmissionReceipt} from '../../../contracts/compute/run-operation-receipt.mjs';

const phases=new Set(['proposed','inProgress','notStarted','unknown','submitted']);
const labels={setup_base_workspace:'设置基础工作区',present_task:'更新计算流程',copy_project_inputs:'复制工作流输入',read_project_input:'读取输入文件',write_project_input:'保存输入文件',inspect_asset:'检查结构与数据',create_structure:'生成结构',suggest_parameters:'规划计算参数',inspect_pygas_catalog:'查阅 CV 与 Bias 库',render_pygas_workflow:'生成 CV 与 Bias',prepare_run:'准备计算草稿',prepare_cluster_run:'准备集群计算',probe_environment:'检查计算环境',diagnose_tools:'检查工具连接',read_runtime_guide:'读取运行环境',describe_engine:'查阅引擎参数',list_environments:'读取计算环境',list_projects:'读取项目',run_status:'查询任务状态',read_log:'读取运行日志',scientific_skill_catalog:'查阅功能指导',read_scientific_skill:'读取任务指导',search_materials_project:'搜索材料结构',import_materials_project:'导入材料结构',subagent:'子代理协作',delegate_subagent:'委托子代理检索',inspect_workflow_presets:'读取预设工作流配置',edit_workflow_preset:'更新工作流预设叠加层',validate_workflow_preset:'校验工作流预设叠加层',reset_workflow_preset:'还原工作流预设默认配置',read_diagnostic_attachment:'读取诊断附件',list_desktop_files:'列出工作区桌面文件',read_desktop_file:'读取桌面文件',write_desktop_file:'写入桌面文件',edit_desktop_file:'编辑桌面文件',run_desktop_program:'运行工作区命令',read_desktop_operation:'查询桌面操作状态',revise_run:'修订计算草稿',preview_roadmap:'预览路线图执行计划',roadmap_status:'查询路线图执行状态'};

export function toolLabel(name=''){return {commandExecution:'执行命令',fileChange:'修改文件',webSearch:'网页检索',search_software_docs:'查找软件资料',read_software_docs:'阅读软件资料',recovered_submission:'原会话的作业提交'}[name]||labels[name]||name.replaceAll('_',' ');}

export function runArtifactActionLabel(name){return name==='run_status'?'查看运行记录':'打开模块草稿';}

function phaseActivity(status,originalRun,submission){
 const state=originalRun?.reconciliationEvidence||status==='submitted'&&!hasSubmissionReceipt(originalRun)?'unknown':status==='inProgress'?'running':status;
 const confirmed=originalRun?.kind==='run'?'原作业服务已确认提交':'调度器已确认作业号';
 const summary=state==='unknown'?(submission?'提交结果待核对':'操作结果待核对'):state==='proposed'?'已提出工具调用':state==='notStarted'?'工具尚未执行':state==='submitted'?confirmed:'工具正在执行';
 return {state,summary,hint:state==='unknown'?'请先核对原作业或操作记录，避免重复执行。':undefined};
}

export function updateObservedSubmission(activity,receipt){
 const originalRun={...activity.originalRun,jobId:receipt.jobId,runStatus:receipt.runStatus,reconciliationEvidence:receipt.reconciliationEvidence};
 const status={observed:'submitted',unconfirmed:'unknown',not_started:'notStarted'}[receipt.state];
 return status?{...activity,...phaseActivity(status,originalRun,true),originalRun}:activity;
}

// Some adapters persist only the MCP content envelope. A returned job or tool
// configuration can itself have a failed status, so interpret only failures
// encoded as an operation receipt at the top of the response.
function receiptFailure(result){
 const envelope=result?.result??result;
 let data=envelope?.structuredContent??envelope;
 if(data===envelope&&Array.isArray(envelope?.content)&&envelope.content.length===1&&envelope.content[0]?.type==='text'){
  try{data=JSON.parse(envelope.content[0].text);}catch{return;}
 }
 if(data?.automatic_retry===false&&typeof data.code==='string'&&
   ['not_started','read_started','unconfirmed'].includes(data.operation_state)&&
   ['blocked','permission_required','failed','unknown'].includes(data.status))return data;
}

export function toolActivity(item){
 const result=item.result,receipt=receiptFailure(result);
 const failed=!!item.error||item.status==='failed'||result?.isError===true||!!receipt;
 const submission=['submit_compute_run','submit_cluster_run','submit_run'].includes(item.tool);
 if((submission||!receipt)&&phases.has(item.status)&&(item.status!=='inProgress'||item.toolCallId)){
  const originalRun=item.originalRun;
  return {...phaseActivity(item.status,originalRun,submission),originalRun,details:JSON.stringify(result??item.recoveryCode??item.status,null,2)?.slice(0,16000)||''};
 }
 let artifact,failure;function walk(v,depth=0){if(depth>8||v==null)return;if(typeof v==='string'){try{walk(JSON.parse(v),depth+1);}catch{}return;}if(Array.isArray(v)){for(const x of v)walk(x,depth+1);return;}if(typeof v!=='object')return;if(v.id&&(v.kind==='task-parameters'||v.kind==='cluster-setup'||v.engine))artifact=v;if(['blocked','permission_required','unknown','failed'].includes(v.status)&&(v.automatic_retry===false&&typeof v.code==='string'||['blocked','permission_required'].includes(v.status)))failure=v;for(const key of ['content','structuredContent','result','text','data'])if(key in v)walk(v[key],depth+1);}
 walk(result);
 if(receipt)failure=receipt;
 const state=failed?(failure?.status==='unknown'?'unknown':['blocked','permission_required'].includes(failure?.status)?'blocked':'failed'):item.status==='completed'||result?'completed':'running';
 const hints={context_required:'请核对当前会话和本次操作所需的资源。',input_changed:'输入已更新，请读取最新版本并保留手工修改。',access_required:'请核对本会话对目标文件或资源的访问权限。',connection_unavailable:'请在设置的计算连接中检查服务，然后重新连接。',invalid_input:'Agent 需要根据工具参数说明补齐技术字段。'};
 let hint=state==='unknown'?'结果尚未确认，请先核对当前流程或任务状态，避免重复提交。':failed?(hints[failure?.code]||'展开详情查看原因；修正后再继续当前流程。'):undefined;
 if(item.tool==='run_compute_command'&&failure?.code==='connection_unconfirmed'&&failure.message==='ssh_control_timeout'){
  if(failure.operation_state==='not_started')hint='检查原 SSH 连接超时，本次命令尚未发送。可在当前会话刷新该连接的状态。';
  if(failure.operation_state==='unconfirmed')hint='SSH 命令可能已发送。请按原请求编号核对执行结果。';
 }
 if(item.tool==='list_resource_tools'&&failure?.operation_state==='not_started')hint='本次工具清单查询尚未开始。已有配置的保存状态请查原配置回执。';
 return {state,originalRun:item.originalRun,artifact:failed?undefined:artifact,summary:state==='unknown'?'操作结果待核对':state==='blocked'?'需要补充条件':failed?'工具调用失败':artifact?.kind==='task-parameters'?'计算流程草稿已保存':artifact?.engine?'运行记录已更新':artifact?'已准备模块草稿':state==='completed'?'工具调用完成':'工具正在执行',hint,details:JSON.stringify(result??item.error??item.status,null,2)?.slice(0,16000)||''};
}
