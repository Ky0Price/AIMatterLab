import {useEffect,useState} from 'react';
import type {RoadmapEvidence} from '../../../contracts/dto/roadmap-execution';
import type {TypedInvoke} from '../../../contracts/dto/ipc';
import {invoke} from '../../api/studio';
import Disclosure from '../../ui/Disclosure';
import Notice from '../../ui/Notice';
import {LoadingState} from '../../ui/States';
import {t} from '../../ui/i18n';

const request:TypedInvoke=invoke;
const states:Record<string,string>={passed:'通过',failed:'失败',needs_review:'待人工验收',unavailable:'尚无产物',
 observed:'已观察文件',missing:'文件缺失',invalid:'解析或完整性检查失败',unobserved:'未记录',running:'运行中',pending:'等待中',
 submitted:'已提交',queued:'排队中',succeeded:'已成功退出',cancelled:'已取消',blocked:'受阻',unknown:'待核对'};
const status=(value:string)=>t(states[value]||value);
const operator:Record<string,string>={ge:'≥',le:'≤',eq:'=',contains:'∋'};
const format=(value:unknown)=>typeof value==='string'?value:JSON.stringify(value);

function EvidenceDetails({evidence}:{evidence:RoadmapEvidence}){
 return <div>
  <p>{t('消息引用时间')} · {new Date(evidence.observedAt).toLocaleString()}<br/>
   {t('原回执读取时间')} · {new Date(evidence.readAt).toLocaleString()}</p>
  <p>{t('原流程执行')} · <code>{evidence.executionId}</code><br/>{t('快照摘要')} · <code>{evidence.snapshotSha256}</code>
   {evidence.sourceId&&<><br/>{t('作业服务来源')} · <code>{evidence.sourceId}</code></>}</p>
  {evidence.nodes.map(node=><Disclosure key={node.id} summary={<>{node.label} · {node.tool}</>}>
   <p>{t('步骤')} · <code>{node.id}</code>{node.status&&<> · {status(node.status)}</>}</p>
   {node.runId&&<p>{t('原始作业')} · <code>{node.runId}</code>{node.jobId&&<> · {t('调度作业号')} <code>{node.jobId}</code></>}</p>}
   {node.calls.map(call=><p key={call.toolCallId}>{t('关联工具调用')} · {call.toolName} · <code>{call.toolCallId}</code> · {t('对话轮次')} <code>{call.turnId}</code></p>)}
   <p>{t('退出码')} · {node.exitCode??t('未记录')}</p>
   <p>{t('实际读取的输入')} · {t(node.consumption==='passed'?'消费证明通过':node.consumption==='failed'?'消费证明检查失败':'未记录消费证明')}</p>
   {node.consumed.map(input=><p key={input.port}>{input.port} · {input.resource} · {input.bytesRead} B<br/>
    <code>{input.path}</code><br/>SHA-256 · <code>{input.sha256}</code>
    {input.producer&&<><br/>{input.producer.step_id}.{input.producer.port} · <code>{input.producer.run_id}</code></>}</p>)}
   {node.outputs.map(out=><p key={out.port}>{t('输出端口')} {out.port} · {out.resource} · {status(out.status)}
    {out.sha256&&<> · {out.size} B<br/><code>{out.path}</code><br/>SHA-256 · <code>{out.sha256}</code></>}</p>)}
  </Disclosure>)}
  {evidence.goals.map(goal=><Disclosure key={goal.resource} summary={<>{t('科学验收')} · {goal.label} · {status(goal.status)}</>}>
   {goal.artifact&&<p>{goal.resource} · {goal.artifact.size} B<br/>SHA-256 · <code>{goal.artifact.sha256}</code>
    {goal.artifact.producer&&<><br/>{goal.artifact.producer.step_id}.{goal.artifact.producer.port} · <code>{goal.artifact.producer.run_id}</code></>}</p>}
   {goal.checks.map((check,index)=><p key={index}>{check.requirement} · {status(check.status)}
    {check.fact&&<><br/>{t('验收阈值')} · {check.fact} {operator[check.op||'']||check.op} {format(check.expected)}
     <br/>{t('实测值')} · {format(check.observed)}</>}</p>)}
  </Disclosure>)}
 </div>;
}

type Props={conversationId:string;turnId:string};
function ScopedEvidence({conversationId,turnId}:Props){
 const [open,setOpen]=useState(false),[record,setRecord]=useState<RoadmapEvidence|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  if(!open)return;
  let current=true;setRecord(null);setError('');
  request('task.roadmap.evidence',{conversationId,turnId}).then(value=>{if(current)setRecord(value);},cause=>{if(current)setError(String(cause?.message||cause));});
  return ()=>{current=false;};
 },[open,conversationId,turnId]);
 return <Disclosure summary={t('查看原流程执行证据')} onToggle={event=>setOpen(event.currentTarget.open)}>
  {open&&(error?<Notice compact severity="error">{error}</Notice>:record?<EvidenceDetails evidence={record}/>:<LoadingState inline label={t('读取中…')}/>)}
 </Disclosure>;
}
export default function ExecutionEvidence(props:Props){
 return <ScopedEvidence key={JSON.stringify([props.conversationId,props.turnId])} {...props}/>;
}
