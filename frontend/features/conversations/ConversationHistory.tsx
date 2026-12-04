import Button from '../../ui/Button';
import {useEffect,useMemo,useRef,useState} from 'react';
import {ChevronUp,Search} from 'lucide-react';
import type {Conversation} from '../../../contracts/dto/agent';
import type {ConversationAnchor,ConversationHistorySearchRequest,ConversationHistorySearchResult} from '../../../contracts/dto/conversation-history';
import {conversationHistory} from '../../api/conversation-history';
import {EmptyState,ErrorState,LoadingState} from '../../ui/States';
import Notice from '../../ui/Notice';
import {t} from '../../ui/i18n';
import './conversation-history.css';

type SearchProps={scope:Omit<ConversationHistorySearchRequest,'query'>;conversations?:Conversation[];onOpen:(anchor:ConversationAnchor)=>void};
export function ConversationHistorySearch({scope,conversations,onOpen}:SearchProps){
 const [query,setQuery]=useState(''),[attempt,setAttempt]=useState(0);
 const {conversationId,projectId}=scope;
 const request=useMemo(()=>({query,...conversationId?{conversationId}:{projectId:projectId??null}}),[conversationId,projectId,query,attempt]);
 const [observation,setObservation]=useState<{request:ConversationHistorySearchRequest;value:ConversationHistorySearchResult|null}|null>(null);
 const current=observation?.request===request?observation:null;
 const result=current?.value,failed=current?.value===null;
 const label=t(conversationId?'在会话中查找':'搜索聊天正文');
 useEffect(()=>{
  if(!request.query.trim())return;
  let active=true;
  const timer=setTimeout(()=>{
   void conversationHistory.search(request)
    .then(value=>{if(active)setObservation({request,value});}).catch(()=>{if(active)setObservation({request,value:null});});
  },180);
  return()=>{active=false;clearTimeout(timer);};
 },[request]);
 const shown=result?.matches.filter(value=>!conversations||conversations.some(chat=>chat.id===value.conversationId&&(chat.projectId??null)===(projectId??null)))||[];
 return <div className="chat-history-search" role="search" aria-label={label}>
  <label><Search size={16} aria-hidden="true"/><input type="search" autoFocus aria-label={label} placeholder={label} maxLength={250} value={query} onChange={event=>setQuery(event.target.value)}/></label>
  {query.trim()&&<div className="history-search-results">
   {failed?<ErrorState title={t('聊天搜索暂时不可用。')} action={<Button size="sm" onClick={()=>setAttempt(n=>n+1)}>{t('重试')}</Button>}/>:!result?<LoadingState label={t('正在搜索聊天正文…')}/>:<>
    {shown.map(({name,snippet,archived,...anchor})=><button type="button" data-control="row" key={JSON.stringify([anchor.conversationId,anchor.turnId,anchor.itemId])} onClick={()=>onOpen(anchor)}><strong>{name}{archived&&' · '+t('已归档')}</strong><span>{snippet}</span></button>)}
    {!shown.length&&<EmptyState role="status" title={t('没有匹配的消息')} body={t('换个关键词再搜索。')}/>}
    {result.unavailable>0&&<Notice compact severity="warning">{t('部分聊天历史暂时无法读取。')}</Notice>}
   </>}
  </div>}
 </div>;
}

export function ConversationHistoryToolbar({conversationId,source,onOpen}:{conversationId:string;source:Conversation['source'];onOpen:(anchor:ConversationAnchor)=>void}){
 const [find,setFind]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null);
 function closeFind(){setFind(false);trigger.current?.focus({preventScroll:true});}
 return <div className="chat-history-toolbar" onKeyDown={event=>{
  if(find&&event.key==='Escape'&&!event.nativeEvent.isComposing){
   event.preventDefault();event.stopPropagation();closeFind();
  }
 }}>
  <div className="chat-history-actions">
   <button ref={trigger} data-control="disclosure" className="text-button" type="button" aria-expanded={find} onClick={()=>setFind(value=>!value)}><Search size={14}/>{t('在会话中查找')}</button>
   {source&&<Button variant="ghost" tooltip={source.name} className="text-button chat-original-source" type="button" onClick={()=>onOpen({conversationId:source.conversationId,turnId:source.turnId,...source.itemId?{itemId:source.itemId}:{}})} >{t('返回来源')} · {source.name}</Button>}
  </div>
  {find&&<ConversationHistorySearch scope={{conversationId}} onOpen={anchor=>{closeFind();onOpen(anchor);}}/>}
 </div>;
}

export function OlderConversationPage({loading,disabled,onLoad}:{loading:boolean;disabled:boolean;onLoad:()=>void}){
 return <div className="older-conversation-page"><Button type="button" loading={loading} disabled={disabled&&!loading} onClick={onLoad}><ChevronUp size={14} aria-hidden="true"/>{t(loading?'正在读取更早消息…':'加载更早消息')}</Button></div>;
}
