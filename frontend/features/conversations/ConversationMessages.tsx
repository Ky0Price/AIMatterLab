import Disclosure from '../../ui/Disclosure';
import Button from '../../ui/Button';
import ChatMessage,{connectionAction,originalRunHint,type ChatMessageValue,type ChatMessageActions} from './ChatMessage';
import {Fragment,memo} from 'react';
import ScientificTurnInputs,{useTurnInputIndex} from './ScientificTurnInputs';
import ExecutionEvidence from './ExecutionEvidence';
import type {ConversationBookmark} from '../../../contracts/dto/conversation-history';
import {ChevronRight,Wrench} from 'lucide-react';
import {t} from '../../ui/i18n';
import {toolLabel} from './tool-activity.mjs';
import {messageKey} from './message-mapping.mjs';
const bookmarkKey=(message:{turnId?:string;itemId?:string})=>JSON.stringify([message.turnId,message.itemId]);

type Props={messages:ChatMessageValue[];language:string;actions:ChatMessageActions;disabled:boolean;canOriginalRun:boolean;canCluster:boolean;canCompute:boolean;bookmarked?:ReadonlySet<string>;toolGroupOpen?:Record<string,boolean>;onToolGroupToggle?:(key:string,open:boolean)=>void};

export default memo(function ConversationMessages({messages,bookmarks,conversationId=null,...props}:Omit<Props,'bookmarked'>&{bookmarks?:ConversationBookmark[];conversationId?:string|null}){
 const {index,update}=useTurnInputIndex(conversationId,messages.flatMap(m=>m.turnId?[m.turnId]:[]));
 const attempts=new Map(index?.entries.map(e=>[e.turnId,e.attemptId]));
 const anchors=new Map<string,ChatMessageValue>();
 for(const m of messages)if(m.turnId&&(m.role==='agent'&&m.text.trim()||m.role==='user'&&!anchors.has(m.turnId)))anchors.set(m.turnId,m);
 const bookmarked=bookmarks&&new Set(bookmarks.map(bookmarkKey));
 const groups:ChatMessageValue[][]=[];
 for(const message of messages){
  // Tool-only provider responses can include an empty assistant item. Keep its
  // position in the transcript for later deltas, but group only visible rows.
  if(message.role==='agent'&&!message.text.trim()&&!message.diff?.trim())continue;
  const previous=groups.at(-1);
  if(message.role==='tool'&&previous?.[0].role==='tool'&&previous?.[0].turnId===message.turnId)previous.push(message);
  else groups.push([message]);
 }
 return <>{groups.map(group=>group[0].role==='tool'
  ?<ToolGroup key={messageKey(group[0])} messages={group} {...props} bookmarked={bookmarked}/>
  :<Fragment key={messageKey(group[0])}><ChatMessage message={group[0]} {...props} bookmarked={bookmarked?.has(bookmarkKey(group[0]))}/>
   {conversationId&&group[0].turnId&&anchors.get(group[0].turnId)===group[0]&&attempts.has(group[0].turnId)&&<ScientificTurnInputs key={JSON.stringify([conversationId,attempts.get(group[0].turnId)])} conversationId={conversationId} turnId={group[0].turnId} attemptId={attempts.get(group[0].turnId)!} update={update}/>}
   {conversationId&&group[0].role==='service'&&/^service:roadmap-[a-f0-9]{64}$/.test(group[0].id)&&<ExecutionEvidence conversationId={conversationId} turnId={group[0].id}/>}
  </Fragment>
 )}{conversationId&&index?.unlinked.map(attempt=><ScientificTurnInputs key={JSON.stringify([conversationId,attempt.attemptId])} conversationId={conversationId} attemptId={attempt.attemptId} update={update} summary={t('尚未关联答复的请求')+' · '+new Date(attempt.createdAt).toLocaleString()}/>)}</>;
});

const sharedTerminalTools=new Set(['list_shared_terminals','read_shared_terminal','write_shared_terminal']);
const states=[['proposed','已提议'],['running','处理中'],['notStarted','未开始'],['failed','失败'],['unknown','待核对'],['blocked','待补充'],['submitted','已提交'],['completed','已完成']];
function toolName(message:ChatMessageValue){return message.toolName||message.text.split('\n',1)[0];}
type HoistedAction={key:string;label:string;disabled?:boolean;onClick:()=>void;testId?:string};

function hoistedGroupActions(messages:ChatMessageValue[],props:Omit<Props,'messages'>):HoistedAction[]{
 const seen=new Set<string>(),items:HoistedAction[]=[];
 const push=(action:HoistedAction)=>{if(seen.has(action.key))return;seen.add(action.key);items.push(action);};
 for(const message of messages){
  const artifact=message.activity?.artifact;
  if(artifact?.kind==='task-parameters'&&artifact.id)push({key:'workflow:'+artifact.id,label:t('打开计算流程'),onClick:()=>props.actions.workflow(artifact.id),testId:'tool-group-open-workflow'});
  else if(artifact?.engine&&artifact.id)push({key:'run:'+artifact.id,label:t('打开模块草稿'),onClick:()=>props.actions.run(artifact.id),testId:'tool-group-open-run'});
  const ref=message.activity?.originalRun,original=ref?.runId||originalRunHint(message.activity?.details),connection=connectionAction(message.activity?.details);
  if(original&&props.canOriginalRun)push({key:JSON.stringify(['orig',ref?.sourceId,original]),label:t('打开原作业'),disabled:props.disabled,onClick:()=>props.actions.originalRun(original,ref),testId:'tool-group-open-original-run'});
  else if(!original&&connection==='cluster'&&props.canCluster)push({key:'cluster',label:t('打开集群连接'),disabled:props.disabled,onClick:props.actions.cluster,testId:'tool-group-open-cluster'});
  if(connection==='compute'&&props.canCompute)push({key:'compute',label:t('核对作业服务更新'),disabled:props.disabled,onClick:props.actions.compute,testId:'tool-group-open-compute'});
 }
 return items;
}

function ToolGroup({messages,toolGroupOpen,onToolGroupToggle,...props}:Props){
 const first=messages[0],groupKey=messageKey(first),counts=new Map<string,number>();
 for(const message of messages){
  const state=message.activity?.state||'running';
  counts.set(state,(counts.get(state)||0)+1);
 }
 const allTerminal=messages.every(message=>sharedTerminalTools.has(toolName(message).replace(/^mcp__gpusampling__/,'')));
 const label=messages.length===1?t(toolLabel(toolName(first))):`${t(allTerminal?'共享终端调用':'工具调用')} · ${messages.length}`;
 const status=states.filter(([state])=>counts.has(state)).map(([state,label])=>`${t(label)} ${counts.get(state)}`).join(' · ');
 const severity=counts.has('failed')?'error':counts.has('unknown')||counts.has('blocked')?'warning':undefined;
 const override=toolGroupOpen?.[groupKey];
 const open=override!==undefined?override:(severity?true:undefined);
 const hoisted=!open?hoistedGroupActions(messages,props):[];
 return <div className="tool-group-block">
  <Disclosure className="tool-group" data-testid="tool-group" data-severity={severity} open={open} onToggle={event=>{const next=event.currentTarget.open;if(next!==Boolean(open))onToolGroupToggle?.(groupKey,next);}} summaryProps={{"data-message-id": `tool-group:${first.id}`, "data-turn-id": first.turnId, "title": status}} summary={<>
    <ChevronRight className="tool-group-chevron" size={14} aria-hidden="true"/>
    <span className="tool-group-copy">
     <span className="tool-group-label"><Wrench size={14} aria-hidden="true"/><span>{label}</span></span>
     <span className="tool-group-status">{status}</span>
    </span>
   </>}>
   <div className="tool-group-content">{messages.map(message=><ChatMessage key={messageKey(message)} message={message} {...props} bookmarked={props.bookmarked?.has(bookmarkKey(message))}/>)}</div>
  </Disclosure>
  {hoisted.length>0&&<div className="tool-group-actions" data-testid="tool-group-actions">{hoisted.map(action=><Button key={action.key} type="button"  data-testid={action.testId} disabled={action.disabled} onClick={action.onClick}>{action.label}</Button>)}</div>}
 </div>;
}
