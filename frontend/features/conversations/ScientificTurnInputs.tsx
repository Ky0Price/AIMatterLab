import {useEffect,useState} from 'react';
import './scientific-turn-inputs.css';
import {invoke} from '../../api/studio';
import Disclosure from '../../ui/Disclosure';
import Notice from '../../ui/Notice';
import {LoadingState} from '../../ui/States';
import {t} from '../../ui/i18n';
import ExecutionEvidence from './ExecutionEvidence';
import type {TurnInputDelivery,TurnInputIndex,TurnInputManifest} from '../../../contracts/dto/turn-input-manifest';

const statusLabel:Record<TurnInputDelivery,string>={acknowledged:'适配器已确认',rejected:'适配器已拒绝',unconfirmed:'投递待核对',not_sent:'尚未交给适配器'};

export function useTurnInputIndex(conversationId:string|null,ids:string[]){
 const turnKey=JSON.stringify([...new Set(ids)]),[update,setUpdate]=useState(0);
 const [index,setIndex]=useState<TurnInputIndex|null>(null);
 useEffect(()=>{
  if(!conversationId||typeof window==='undefined'||!window.studio?.conversationHistory)return;
  return window.studio.onEvent?.(event=>{
   if(event.method==='studio/turnInputUpdated'&&event.provider+':'+event.params?.threadId===conversationId)setUpdate(value=>value+1);
  });
 },[conversationId]);
 useEffect(()=>{
  let live=true;
  if(!conversationId||typeof window==='undefined'||!window.studio?.conversationHistory)return;
  const read=async()=>{
   const turns:string[]=JSON.parse(turnKey),result:TurnInputIndex={conversationId,entries:[],unlinked:[]};
   for(let offset=0;live&&(offset===0||offset<turns.length);offset+=64){
    const page:TurnInputIndex=await invoke<TurnInputIndex>('conversation.history.inputs',{conversationId,turnIds:turns.slice(offset,offset+64),unlinked:offset===0});
    if(!live||page?.conversationId!==conversationId)return;
    result.entries.push(...page.entries);if(offset===0)result.unlinked=page.unlinked;
   }
   if(live)setIndex(result);
  };
  void read().catch(()=>{if(live)setIndex(null);});return()=>{live=false;};
 },[conversationId,turnKey,update]);
 return {index:index?.conversationId===conversationId?index:null,update};
}

export default function ScientificTurnInputs({conversationId,attemptId,turnId,update,summary}:{conversationId:string;attemptId:string;turnId?:string;update:number;summary?:string}){
 const [open,setOpen]=useState(false),[data,setData]=useState<TurnInputManifest|null>(null),[error,setError]=useState(false);
 useEffect(()=>{
  let current=true;
  if(open){
   setError(false);
   void invoke<TurnInputManifest|null>('conversation.history.inputs',{conversationId,attemptId}).then(row=>{
    if(!current)return;
    if(!row||row.provider+':'+row.threadId!==conversationId||row.attemptId!==attemptId||turnId&&row.turnId!==turnId){setData(null);setError(true);return;}
    setData(row);
   }).catch(()=>{if(current){setData(null);setError(true);}});
  }
  return()=>{current=false;};
 },[open,conversationId,attemptId,turnId,update]);
 return <Disclosure className="turn-input-manifest" summary={summary||t('本轮输入清单')} onToggle={event=>setOpen(event.currentTarget.open)}>
  {open&&(error?<Notice compact severity="error">{t('未读取到原请求的输入清单，可收起后重试。')}</Notice>:!data?<LoadingState label={t('正在读取…')}/>:<>
   <dl><dt>{t('原请求')}</dt><dd><code>{data.requestId}</code></dd>
    <dt>{t('投递状态')}</dt><dd>{t(statusLabel[data.delivery])}{data.adapter&&' · '+data.adapter.toUpperCase()}</dd>
    <dt>{t('计算流程')}</dt><dd>{data.workflow?<>{data.workflow.taskId} · {t('参数修订')} {data.workflow.parameterRevision??t('未知')}</>:t('无已核实的流程修订')}</dd>
    <dt>{t('计算资源')}</dt><dd>{data.resources.length?data.resources.map((r,i)=><div key={i}>{r.id}{r.sourceId&&<> · {t('服务来源')} <code>{r.sourceId}</code></>}{r.targetSha256&&<> · SHA256 <code>{r.targetSha256}</code></>}</div>):t('未记录已选资源')}</dd>
    <dt>{t('技能')}</dt><dd>{data.skills.length?data.skills.map((s,i)=><div key={i}>{s.id||s.routes?.join(', ')} · {t(s.delivery==='included'?'本轮附带':'沿用此前确认的技能')} · SHA256 <code>{s.sha256}</code></div>):t('无已核实的技能摘要')}</dd>
    <dt>{t('输入块')}</dt><dd>{data.inputs.length?data.inputs.map((b,i)=><div key={i}>{i+1} · {t(b.kind==='text'?'文本':b.kind==='image'?'图片':'未知')} · {b.bytes??'—'} B {b.sha256&&<> · SHA256 <code>{b.sha256}</code></>}</div>):t('未观察到适配器输入')}</dd>
    {data.files.length>0&&<><dt>{t('附件引用')}</dt><dd>{data.files.map(f=><div key={f.id}>{f.id} · {f.size??'—'} B</div>)}</dd></>}
    <dt>{t('工具可见范围')}</dt><dd>{data.tools?<>{t(data.tools.scope==='dsh-guarded-names'?'DSH 隔离校验的工具名称':'本轮 Codex 科研 MCP 的工具名称')} · {data.tools.count} · SHA256 <code>{data.tools.sha256}</code>
     {data.tools.names?.length?<Disclosure summary={t('查看工具名称')}><ul>{data.tools.names.map((name,i)=><li key={i}><code>{name}</code></li>)}</ul></Disclosure>:data.tools.count>0&&<div>{t('此记录只含工具数量和摘要')}</div>}
    </>:t('提供方未返回可核实的工具清单')}</dd>
   </dl>
   {data.delivery==='acknowledged'&&data.executionObservation&&turnId&&<ExecutionEvidence conversationId={conversationId} turnId={turnId}/>}
  </>)}
 </Disclosure>;
}
