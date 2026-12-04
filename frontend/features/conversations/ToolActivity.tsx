import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import {LoadingState} from '../../ui/States';
import {CheckCircle2, CircleAlert, CircleHelp, LoaderCircle} from 'lucide-react';
import {t} from "../../ui/i18n";
import {runArtifactActionLabel,toolLabel} from "./tool-activity.mjs";

export default function ToolActivity({message,onWorkflow,onRun,onExpand}:{message:any;onWorkflow?:(id:string)=>void;onRun?:(id:string)=>void;onExpand?:()=>void}){
 const value=message.activity||{state:'running',summary:'工具正在执行',details:message.text};
 const name=message.toolName||message.text.split('\n')[0],Icon=['completed','submitted'].includes(value.state)?CheckCircle2:value.state==='running'?LoaderCircle:['proposed','unknown'].includes(value.state)?CircleHelp:CircleAlert;
 const status=({proposed:'已提议',submitted:'已提交',notStarted:'未开始',completed:'已完成',unknown:'待核对',blocked:'待补充',failed:'失败'} as Record<string,string>)[value.state]||'处理中';
 return <section className={'agent-activity '+value.state} data-testid="tool-activity">
  <div className="activity-heading"><Icon size={16} aria-hidden="true"/><strong>{t(toolLabel(name))}</strong><span>{t(status)}</span></div>
  {value.summary&&value.summary!=='工具调用完成'&&value.summary!=='工具正在执行'&&<p>{t(value.summary)}</p>}
  {value.hint&&<p className="activity-guidance">{t(value.hint)}</p>}
  {value.originalRun?.reconciliationEvidence&&<p>{t('原作业记录存在冲突')}{value.originalRun.reconciliationEvidence.job_ids?.length>0&&<> · {t('待核对的调度作业号')} <code>{value.originalRun.reconciliationEvidence.job_ids.join(', ')}</code></>}</p>}
  {value.state==='submitted'&&value.originalRun?.jobId&&<p>{t('调度作业号')} <code>{value.originalRun.jobId}</code></p>}
  {value.artifact?.kind==='task-parameters'?<Button  onClick={()=>onWorkflow?.(value.artifact.id)}>{t('打开计算流程')}</Button>
   :value.artifact?.engine?<Button  onClick={()=>onRun?.(value.artifact.id)}>{t(runArtifactActionLabel(name))}</Button>:null}
  <Disclosure onToggle={event=>{if(event.currentTarget.open)onExpand?.();}} summary={<>{t('查看工具详情')}</>}>{onExpand?<LoadingState label={t('正在读取工具详情…')}/>:<><code>{name}</code><pre>{value.details||message.text}</pre></>}</Disclosure>
 </section>;
}
