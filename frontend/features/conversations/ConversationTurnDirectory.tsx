import {memo,useCallback,useEffect,useLayoutEffect,useRef,useState,type FocusEvent,type KeyboardEvent,type MouseEvent} from 'react';
import {RotateCcw} from 'lucide-react';
import type {ConversationTurnDirectoryEntry} from '../../../contracts/dto/conversation-history';
import {conversationHistory} from '../../api/conversation-history';
import {t} from '../../ui/i18n';
import Tooltip from '../../ui/Tooltip';
import './conversation-turn-directory.css';

type DirectoryState={conversationId:string;entries:ConversationTurnDirectoryEntry[];loading:boolean;complete:boolean;error:boolean};
const emptyEntries:ConversationTurnDirectoryEntry[]=[];

export function useConversationTurnDirectory(conversationId:string|null,refreshKey?:string|null){
 const [state,setState]=useState<DirectoryState|null>(null);
 const [attempt,setAttempt]=useState(0);
 const retry=useCallback(()=>setAttempt(previous=>previous+1),[]);
 useEffect(()=>{
  if(!conversationId)return;
  const owner=conversationId;
  let current=true;
  setState(previous=>previous?.conversationId===owner?{...previous,loading:true,error:false}:{
   conversationId:owner,entries:emptyEntries,loading:true,complete:false,error:false,
  });
  async function load(){
   const cursors=new Set<string>(),turnIds=new Set<string>();
   let before:string|undefined,entries:ConversationTurnDirectoryEntry[]=[];
   do{
    const page=await conversationHistory.directory({conversationId:owner,...before?{before}:{}});
    if(!current)return;
    if(page.before&&cursors.has(page.before))throw Error('Invalid conversation directory cursor');
    const older=page.entries.filter(entry=>{
     if(turnIds.has(entry.turnId))return false;
     turnIds.add(entry.turnId);
     return true;
    });
    const collected=entries=[...older,...entries];
    const complete=!page.before;
    setState(previous=>!complete&&previous?.conversationId===owner&&(previous.complete||previous.entries.length>collected.length)?previous:{
     conversationId:owner,entries:collected,loading:!complete,complete,error:false,
    });
    before=page.before||undefined;
    if(before)cursors.add(before);
   }while(before);
  }
  void load().catch(()=>{
   if(current)setState(previous=>previous?.conversationId===owner?{...previous,loading:false,error:true}:previous);
  });
  return()=>{current=false;};
 },[conversationId,refreshKey,attempt]);
 const selected=state?.conversationId===conversationId?state:null;
 return {entries:selected?.entries||emptyEntries,loading:selected?.loading??!!conversationId,error:selected?.error??false,retry};
}

type Props={
 entries:readonly ConversationTurnDirectoryEntry[];
 activeTurnId?:string|null;
 onSelect:(turnId:string)=>void;
 loading?:boolean;
 error?:boolean;
 onRetry?:()=>void;
};

const DirectoryMarker=memo(function DirectoryMarker({turnId,label,active,tappable,buttons}:{
 turnId:string;label:string;active:boolean;tappable:boolean;buttons:Map<string,HTMLButtonElement>;
}){
 const length=label.length>64?'long':label.length>20?'medium':'short';
 const setButton=useCallback((node:HTMLButtonElement|null)=>{if(node)buttons.set(turnId,node);else buttons.delete(turnId);},[buttons,turnId]);
 return <Tooltip asChild content={label} placement="right">
  <button type="button" className="conversation-turn-directory-entry" data-testid="conversation-turn-directory-entry"
   data-directory-turn-id={turnId} data-title-length={length} aria-label={label} aria-current={active?'location':undefined} tabIndex={tappable?0:-1} ref={setButton}>
   <span aria-hidden="true"/>
  </button>
 </Tooltip>;
});

function eventTurn(target:EventTarget){
 return target instanceof Element?target.closest<HTMLButtonElement>('[data-directory-turn-id]')?.dataset.directoryTurnId:undefined;
}

export default function ConversationTurnDirectory({entries,activeTurnId,onSelect,loading,error,onRetry}:Props){
 const list=useRef<HTMLDivElement>(null);
 const buttons=useRef(new Map<string,HTMLButtonElement>());
 const [focused,setFocused]=useState<string|null>(null);
 const active=entries.some(entry=>entry.turnId===activeTurnId)?activeTurnId:entries.at(-1)?.turnId;
 const tabStop=entries.some(entry=>entry.turnId===focused)?focused:active;
 function reveal(id:string|null|undefined){
  const viewport=list.current,button=id?buttons.current.get(id):undefined;
  if(!viewport||!button)return;
  const bounds=viewport.getBoundingClientRect(),marker=button.getBoundingClientRect();
  if(marker.top<bounds.top)viewport.scrollTop+=marker.top-bounds.top;
  else if(marker.bottom>bounds.bottom)viewport.scrollTop+=marker.bottom-bounds.bottom;
 }
 useLayoutEffect(()=>{if(!focused)reveal(active);},[active,focused]);
 function move(event:KeyboardEvent<HTMLElement>){
  const turnId=eventTurn(event.target);
  if(!turnId)return;
  const index=entries.findIndex(entry=>entry.turnId===turnId);
  let next=index;
  switch(event.key){
   case 'ArrowUp':case 'ArrowLeft':next=Math.max(0,index-1);break;
   case 'ArrowDown':case 'ArrowRight':next=Math.min(entries.length-1,index+1);break;
   case 'Home':next=0;break;
   case 'End':next=entries.length-1;break;
   default:return;
  }
  event.preventDefault();
  const id=entries[next]?.turnId;
  if(id)buttons.current.get(id)?.focus({preventScroll:true});
 }
 function focus(event:FocusEvent<HTMLElement>){
  const id=eventTurn(event.target);
  if(id){setFocused(id);reveal(id);}
 }
 function select(event:MouseEvent<HTMLElement>){
  const id=eventTurn(event.target);
  if(id)onSelect(id);
 }
 const attachmentLabel=t('附件消息');
 if(!entries.length&&!(error&&onRetry))return null;
 return <nav className="conversation-turn-directory" data-testid="conversation-turn-directory" aria-label={t('对话目录')} aria-busy={loading||undefined} onKeyDown={move} onClick={select} onFocus={focus}
  onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocused(null);}}>
  <div className="conversation-turn-directory-list" ref={list}>
   {entries.map(({turnId,title})=><DirectoryMarker key={turnId} turnId={turnId} label={title||attachmentLabel}
    active={turnId===active} tappable={turnId===tabStop} buttons={buttons.current}/>)}
  </div>
  {error&&onRetry&&<Tooltip asChild content={t('重试读取对话目录')} placement="right">
   <button data-control="quiet" type="button" className="conversation-turn-directory-retry" aria-label={t('重试读取对话目录')} onClick={onRetry}><RotateCcw size={13} aria-hidden="true"/></button>
  </Tooltip>}
 </nav>;
}
