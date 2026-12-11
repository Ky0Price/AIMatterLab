import {useCallback,useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react';
import ConversationTurnDirectory,{useConversationTurnDirectory} from './ConversationTurnDirectory';
import type {ChatMessageValue} from './ChatMessage';
import {conversationTurnTitle} from '../../../contracts/agent/conversation-history.mjs';
import {scrollInPane} from '../../ui/scrollInPane';

type Entry={turnId:string;title:string};
type Props={
 conversationId:string|null;
 messages:ChatMessageValue[];
 scroll:RefObject<HTMLDivElement|null>;
 onJump:()=>void;
 onLocate:(turnId:string)=>void;
};

// Persisted turn IDs and provisional message IDs belong to separate namespaces.
const localKey=(id:string)=>'message:'+id;
const turnKey=(id:string)=>'turn:'+id;
const rowKey=(row:HTMLElement)=>row.dataset.turnId?turnKey(row.dataset.turnId):localKey(row.dataset.messageId||'');

function mergeEntries(saved:Entry[],messages:ChatMessageValue[]){
 const result=saved.map(row=>({...row,key:turnKey(row.turnId)}));
 const known=new Set(result.map(row=>row.key));
 const visible=new Set<string>();
 let additions:typeof result=[];
 for(const message of messages){
  if(message.role!=='user')continue;
  const key=message.turnId?turnKey(message.turnId):localKey(message.id);
  if(visible.has(key))continue;
  visible.add(key);
  if(known.has(key)){
   // An older loaded page can overlap the stored index. Keep its missing prefix
   // before the shared turn, and the newest live messages after the last one.
   if(additions.length){result.splice(result.findIndex(row=>row.key===key),0,...additions);additions=[];}
   continue;
  }
  const title=conversationTurnTitle(message.text);
  additions.push({key,turnId:message.turnId||'',title});
 }
 return result.concat(additions);
}

export default function ConversationOutline({conversationId,messages,scroll,onJump,onLocate}:Props){
 const directory=useConversationTurnDirectory(conversationId);
 const entries=useMemo(()=>mergeEntries(directory.entries,messages),[directory.entries,messages]);
 const [active,setActive]=useState<string|null>(null);
 const requested=useRef<string|null>(null);
 const pendingFrame=useRef<number|null>(null);
 const sync=useCallback(()=>{
  const log=scroll.current;
  if(!log)return;
  const rows=log.querySelectorAll<HTMLElement>('.message.user[data-message-id]');
  if(!rows.length){setActive(null);return;}
  const viewport=log.getBoundingClientRect();
  const threshold=viewport.top+Math.min(32,viewport.height/4);
  let reading=rowKey(rows[0]),selectedVisible=false;
  for(const row of rows){
   const box=row.getBoundingClientRect(),key=rowKey(row);
   if(box.top<=threshold)reading=key;
   if(requested.current===key&&box.bottom>viewport.top&&box.top<viewport.bottom)selectedVisible=true;
  }
  const atBottom=log.scrollHeight>log.clientHeight&&log.scrollTop+log.clientHeight>=log.scrollHeight-2;
  setActive(selectedVisible?requested.current:atBottom?rowKey(rows[rows.length-1]):reading);
 },[scroll]);
 useLayoutEffect(()=>{
  const log=scroll.current;
  if(!log)return;
  const schedule=()=>{if(pendingFrame.current===null)pendingFrame.current=requestAnimationFrame(()=>{pendingFrame.current=null;sync();});};
  const manual=()=>{requested.current=null;schedule();};
  const keyScroll=(event:KeyboardEvent)=>{if(['ArrowDown','ArrowUp','PageUp','PageDown','Home','End',' '].includes(event.key))manual();};
  log.addEventListener('scroll',schedule,{passive:true});
  log.addEventListener('wheel',manual,{passive:true});
  log.addEventListener('pointerdown',manual);
  log.addEventListener('keydown',keyScroll);
  const resize=new ResizeObserver(schedule);resize.observe(log);schedule();
  return ()=>{
   resize.disconnect();log.removeEventListener('scroll',schedule);log.removeEventListener('wheel',manual);
   log.removeEventListener('pointerdown',manual);log.removeEventListener('keydown',keyScroll);
   if(pendingFrame.current!==null)cancelAnimationFrame(pendingFrame.current);
   pendingFrame.current=null;
  };
 },[scroll,sync]);
 const firstMessage=messages[0],lastMessage=messages.at(-1);
 useLayoutEffect(()=>{sync();},[entries.length,messages.length,firstMessage?.id,firstMessage?.turnId,lastMessage?.id,lastMessage?.turnId,sync]);
 function jump(key:string){
  const log=scroll.current,entry=entries.find(value=>value.key===key);
  if(!log||!entry)return;
  onJump();requested.current=key;
  const row=Array.from(log.querySelectorAll<HTMLElement>('.message.user[data-message-id]')).find(node=>rowKey(node)===key);
  if(row){
   log.querySelector('[data-located]')?.removeAttribute('data-located');
   row.setAttribute('data-located','true');
   scrollInPane(row,log,{block:'start',behavior:'instant'});sync();
  }else if(entry.turnId&&conversationId)onLocate(entry.turnId);
 }
 // Expose real IDs to consumers and accessibility tests whenever they exist.
 // Only provisional rows need a synthetic ID while the provider confirms a turn.
 const controls=useMemo(()=>{
  const ids=new Set(entries.filter(row=>row.turnId).map(row=>row.turnId));
  return entries.map(row=>{
   let id=row.turnId||row.key;
   if(!row.turnId){while(ids.has(id))id='message:'+id;ids.add(id);}
   return {key:row.key,turnId:id,title:row.title};
  });
 },[entries]);
 return <ConversationTurnDirectory entries={controls} activeTurnId={controls.find(row=>row.key===active)?.turnId}
  onSelect={id=>{const row=controls.find(value=>value.turnId===id);if(row)jump(row.key);}} loading={directory.loading} error={directory.error} onRetry={directory.retry}/>;
}
