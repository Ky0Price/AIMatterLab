import Disclosure from '../../ui/Disclosure';
import Notice from '../../ui/Notice';
import Button from '../../ui/Button';
import {ErrorState, LoadingState} from '../../ui/States';
import {useEffect} from 'react';
import {languageText, getLanguage, t} from '../../ui/i18n';
import type {ToolWorkflowReview} from '../../../contracts/dto/tool-workflows';
import RunTrackingNotice from '../runs/RunTrackingNotice';
import type {FrozenGroupView} from './roadmap-layout';
import {useToolWorkflows,toolWorkflowHistoryUnavailable,type ToolWorkflowsOptions} from './useToolWorkflows';
import './tool-workflows.css';

function reviewCard(review:ToolWorkflowReview){return <Disclosure className="tool-step-review" open data-testid="tool-step-review" summary={<>{t('本步骤实际执行回执')}</>}><dl><dt>{t('原任务')}</dt><dd>{review.run_id}</dd><dt>{t('计算环境')}</dt><dd>{review.target.environment_id}</dd><dt>{t('步骤目录')}</dt><dd>{review.directory}</dd><dt>{t('运行工作目录')}</dt><dd>{review.working_directory}</dd><dt>{t('时限')}</dt><dd>{review.max_seconds}s</dd><dt>{t('包 / 功能')}</dt><dd>{review.package_id} · {review.package_version} · {review.function_id}</dd><dt>{t('冻结工具组')}</dt><dd>{review.group_id} · {review.group_version}</dd><dt>{t('配置 / 执行技能')}</dt><dd>{review.configuration_id} · {review.execution_skill_id} · {review.execution_skill_sha256}</dd></dl><h5>{t('实际命令参数')}</h5><pre>{JSON.stringify(review.argv,null,2)}</pre><h5>{t('不可变输入快照')}</h5><ul>{review.inputs.map(input=><li key={input.name}>{input.name} · SHA256 {input.sha256}{input.size!==undefined?' · '+input.size+' bytes':''}{input.source&&<p>{input.source}</p>}</li>)}</ul><h5>{t('实际输出通过标准')}</h5><pre>{JSON.stringify(review.criteria,null,2)}</pre><Disclosure summary={<>{t('环境、授权与安装身份')}</>}><p>{review.environment_sha256}</p><p>{review.authorization_sha256}</p><pre>{JSON.stringify({python:review.python,install_files:review.install_files},null,2)}</pre><p>{t('任务请求哈希')}: {review.request_hash}</p><p>{t('审阅摘要')}: {review.review_sha256}</p></Disclosure></Disclosure>;}

export default function ToolWorkflowsPanel(props:ToolWorkflowsOptions&{onFrozenGroup?:(group:FrozenGroupView|null)=>void}){
 const {bundle,group,enabled,loading,error,groupError,refresh,focusedStep}=useToolWorkflows(props);
 const workspaceId=props.task.workspace?.id,nonce=props.toolWorkflowFocus?.nonce;
 const interrupted=bundle?.execution.status==='tracking_interrupted';
 useEffect(()=>{
  props.onFrozenGroup?.(props.worker&&workspaceId&&group?{taskId:props.task.id,workspaceId,historyScope:props.historyScope,nonce:props.toolWorkflowFocus?.nonce,record:group}:null);
  return ()=>props.onFrozenGroup?.(null);
 },[props.onFrozenGroup,props.worker,props.task.id,workspaceId,props.historyScope,props.toolWorkflowFocus?.nonce,group]);
 const executionId=bundle?.execution.id;
 useEffect(()=>{
  if(!executionId||!focusedStep||typeof document==='undefined')return;
  const element=document.getElementById('tool-flow-step-'+executionId+'-'+focusedStep);
  element?.scrollIntoView?.({block:'nearest'});element?.focus?.({preventScroll:true});
 },[executionId,focusedStep,nonce]);
 if(!props.toolWorkflowFocus)return null;
 return <section className="tool-workflows-panel" data-testid="tool-workflows-panel">
  <h3>{languageText(getLanguage()==='en','历史工具组流程','Historical tool-group workflow')}</h3>
  <p>{languageText(getLanguage()==='en','此处仅查看原执行及其留存回执。','This view only shows the original execution and its saved receipts.')}</p>
  {!workspaceId&&<Notice compact severity="error">{t('请返回此流程原来保存的工作区；未自动切换或执行。')}</Notice>}
  {workspaceId&&!props.worker&&<Notice compact>{t('原作业服务未连接。恢复连接后核对同一流程，已有任务由作业服务保管。')}</Notice>}
  {loading&&!bundle&&<LoadingState label={t('正在读取流程上下文…')}/>}
  {(error||groupError)&&<ErrorState data-testid="tool-workflow-error" title={t('暂时无法核对工具组流程')} retained={bundle?t('仅显示上次流程记录；恢复原上下文后再核对。'):undefined}
   showRepair={false} action={<><p>{[error,groupError].filter(Boolean).map(value=>value===toolWorkflowHistoryUnavailable?languageText(getLanguage()==='en',value,'Could not verify the original conversation, workspace, or job service. Restore the original source and retry.'):value).join(' · ')}</p>{!bundle&&<Button disabled={!enabled||loading} onClick={refresh}>{t('重试')}</Button>}</>}/>}
  {bundle&&<div className="tool-flow-execution" data-testid="tool-workflow-execution">
   <h4>{bundle.workflow.name} · {interrupted?t('追踪已中断'):bundle.execution.status}</h4>
   <p>{t('执行模式')}: {bundle.execution.execution_mode} · {t('修订')}: {bundle.execution.revision}</p>
   <p>{t('工作区')}: {bundle.workflow.workspace_id} · {t('计算目标')}: {bundle.execution.target.environment_id}</p>
   <p>{t('冻结组')}: {bundle.execution.group.id} · {bundle.execution.group.version}</p>
   <dl><dt>{t('流程主文件夹')}</dt><dd>{bundle.workflow.root}</dd><dt>{t('本次执行目录')}</dt><dd>{bundle.execution.root}</dd><dt>{t('执行快照')}</dt><dd>{bundle.execution.id} · {bundle.execution.snapshot_sha256}</dd></dl>
   {bundle.execution.reason&&<Notice compact announce={false}>{bundle.execution.reason}</Notice>}
   <Button disabled={!enabled||loading} onClick={refresh}>{t('核对原流程状态')}</Button>
   <RunTrackingNotice run={bundle.execution} recordLabel="原执行标识" testId="tool-workflow-tracking-interrupted"/>
   {!props.worker&&<Notice compact>{t('仅显示上次流程记录；恢复原上下文后再核对。')}</Notice>}
   <div className="tool-flow-steps">{bundle.execution.steps.map((step,index)=><article key={step.id} id={'tool-flow-step-'+bundle.execution.id+'-'+step.id} tabIndex={-1} data-testid={'tool-workflow-step-'+step.id} data-focused={focusedStep===step.id} className="tool-flow-step">
    <h5>{index+1}. {step.id} · {step.tool_id} / {step.function_id}</h5>
    <p>{t('步骤判定')}: {step.status==='completed'?t('程序已完成'):step.status} · {t('实际作业状态')}: {step.run_status==='tracking_interrupted'?t('追踪已中断'):step.run_status||t('尚无作业')}</p>
    <p>{t('原任务')}: {step.run_id||t('尚未准备')}</p>
    {step.reason&&<Notice compact>{step.reason}</Notice>}
    {!!step.check_findings?.length&&<Disclosure data-testid={'tool-step-findings-'+step.id} summary={<>{t('流程检查提示')} · {step.check_findings.length}</>}><ul>{step.check_findings.map((finding,index)=><li key={finding.code+':'+index}>{finding.message}</li>)}</ul></Disclosure>}
    <p>{t('准确包版本')}: {step.package_version}</p><p>{t('配置与执行技能')}: {step.configuration_id} · {step.execution_skill_id}</p>
    {['unknown','stale','failed','cancelled','blocked'].includes(step.status)&&<Notice compact announce={false}>{t('保留原任务和原因，不自动重提或推进后续步骤。')}</Notice>}
    {step.review&&reviewCard(step.review)}
   </article>)}</div>
  </div>}
 </section>;
}
