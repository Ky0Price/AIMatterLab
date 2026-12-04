import Button from '../../ui/Button';
import {useEffect,useId,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {Archive,ArchiveRestore,ArrowLeft,Check,ChevronRight,Folder,MoreHorizontal,Pencil,Pin,Trash2} from 'lucide-react';
import type {Conversation,ConversationGroup} from '../../../contracts/dto/agent';
import type {ConversationDeletionControls} from './deletion-controls';
import {t} from '../../ui/i18n';
import './conversation-menu.css';

type ConversationProps={
 conversation:Conversation;
 groups:{id:string;name:string}[];
 disabled?:boolean;
 deleting?:boolean;
 deletion?:ConversationDeletionControls;
 onRename:()=>void;
 onDelete:()=>void;
 onArchive?:()=>void;
 onOrganize:(pinned:boolean,groupId?:string|null)=>void;
};
type Props=ConversationProps|{group:ConversationGroup;disabled?:boolean;deleting?:boolean;onDelete:()=>void};

/** Keep the action menu outside the scrolling list and inside any owning dialog. */
export default function ConversationMenu(props:Props){
 const {disabled=false,deleting=false,onDelete}=props;
 const deletion='conversation' in props?props.deletion:undefined;
 const group='group' in props?props.group:null,conversation='conversation' in props?props.conversation:null;
 const onArchive='conversation' in props?props.onArchive:undefined;
 const groups='groups' in props?props.groups:[];
 const onRename=()=>{if('conversation' in props)props.onRename();};
 const onOrganize=(pinned:boolean,groupId?:string|null)=>{if('conversation' in props)props.onOrganize(pinned,groupId);};
 const [open,setOpen]=useState(false),[projects,setProjects]=useState(false);
 const [position,setPosition]=useState<{left:number;top:number;maxHeight:number}|null>(null);
 const trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null),lastFocus=useRef(false),focusMove=useRef(false),focusedView=useRef<boolean|null>(null);
 const anchorScroll=useRef(new Map<Element,{top:number;left:number}>());
 const menuId=useId(),label=t(group?'分组菜单':'会话菜单')+' · '+(group||conversation)!.name;
 const dialog=open?trigger.current?.closest<HTMLElement>('.modal[role="dialog"]'):null;

 function close(restoreFocus=false){setOpen(false);setProjects(false);setPosition(null);focusedView.current=null;if(restoreFocus)trigger.current?.focus({preventScroll:true});}
 function items(){return [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"],[role="menuitemradio"]')||[])].filter(item=>!item.disabled);}
 function showProjects(){lastFocus.current=false;setProjects(true);}
 function back(){focusMove.current=true;setProjects(false);}
 function act(action:()=>void){close(true);action();}

 useLayoutEffect(()=>{
  const popup=menu.current,button=trigger.current;
  if(!open||!popup||!button)return;
  anchorScroll.current.clear();
  for(let ancestor=button.parentElement;ancestor;ancestor=ancestor.parentElement){
   anchorScroll.current.set(ancestor,{top:ancestor.scrollTop,left:ancestor.scrollLeft});
  }
  const place=()=>{
   const anchor=button.getBoundingClientRect(),origin=dialog?.getBoundingClientRect(),margin=8;
   // Use the menu's layout size so its entrance animation cannot offset the final position.
   const scaleX=origin&&dialog?.offsetWidth?origin.width/dialog.offsetWidth:1;
   const scaleY=origin&&dialog?.offsetHeight?origin.height/dialog.offsetHeight:1;
   const maxHeight=Math.max(0,window.innerHeight-margin*2);
   const height=Math.min(popup.offsetHeight*scaleY,maxHeight),width=popup.offsetWidth*scaleX;
   const below=anchor.bottom+6,above=anchor.top-height-6;
   const top=below+height<=window.innerHeight-margin?below:above>=margin?above:Math.max(margin,window.innerHeight-height-margin);
   const left=Math.max(margin,Math.min(anchor.right-width,window.innerWidth-width-margin));
   setPosition({left:(left-(origin?.left||0))/scaleX-(dialog?.clientLeft||0),top:(top-(origin?.top||0))/scaleY-(dialog?.clientTop||0),maxHeight:maxHeight/scaleY});
  };
  place();
  const afterDialogAnimation=(event:AnimationEvent)=>{if(event.target===dialog)place();};
  dialog?.addEventListener('animationend',afterDialogAnimation);
  return()=>dialog?.removeEventListener('animationend',afterDialogAnimation);
 },[open,projects,groups.length,dialog]);

 // The positioning commit must make the popup visible before the browser can focus it.
 useLayoutEffect(()=>{
  if(!open||!position||focusedView.current===projects)return;
  const focus=focusMove.current?menu.current?.querySelector<HTMLButtonElement>('[data-project-action]'):lastFocus.current?items().at(-1):items()[0];
  focus?.focus({preventScroll:true});focusedView.current=projects;focusMove.current=false;lastFocus.current=false;
 },[open,projects,position]);

 useEffect(()=>{if(disabled&&open)close(true);},[disabled,open]);
 useEffect(()=>{
  if(!open)return;
  const outside=(event:PointerEvent)=>{const target=event.target as Node;if(!menu.current?.contains(target)&&!trigger.current?.contains(target))close();};
  const focusOutside=(event:FocusEvent)=>{const target=event.target as Node;if(!menu.current?.contains(target)&&!trigger.current?.contains(target))close();};
  const scroll=(event:Event)=>{
   const scroller=event.target===document?document.scrollingElement:event.target;
   if(!(scroller instanceof Element))return;
   const previous=anchorScroll.current.get(scroller);
   if(previous&&(previous.top!==scroller.scrollTop||previous.left!==scroller.scrollLeft))close(!!menu.current?.contains(document.activeElement));
  };
  const wheel=(event:WheelEvent)=>{if((event.deltaX||event.deltaY)&&!event.ctrlKey&&!menu.current?.contains(event.target as Node))close(!!menu.current?.contains(document.activeElement));};
  const resize=()=>close(!!menu.current?.contains(document.activeElement));
  document.addEventListener('pointerdown',outside,true);document.addEventListener('focusin',focusOutside);
  document.addEventListener('scroll',scroll,true);document.addEventListener('wheel',wheel,{capture:true,passive:true});window.addEventListener('resize',resize);
  return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',focusOutside);document.removeEventListener('scroll',scroll,true);document.removeEventListener('wheel',wheel,true);window.removeEventListener('resize',resize);};
 },[open]);

 function keyDown(event:KeyboardEvent<HTMLDivElement>){
  const enabled=items(),index=enabled.indexOf(document.activeElement as HTMLButtonElement);
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);}
  else if(event.key==='Tab'){close(true);}
  else if(event.key==='ArrowDown'||event.key==='ArrowUp'||event.key==='Home'||event.key==='End'){
   event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?enabled.length-1:(index+(event.key==='ArrowDown'?1:-1)+enabled.length)%enabled.length;enabled[next]?.focus();
  }else if(event.key==='ArrowRight'&&!projects&&(event.target as HTMLElement).closest('[data-project-action]')){event.preventDefault();showProjects();}
  else if(event.key==='ArrowLeft'&&projects){event.preventDefault();back();}
 }

 return <>
  <Button variant="icon" size="sm" tooltipPlacement="right" tooltip={t(group?'分组菜单':'会话菜单')} ref={trigger} className={'conversation-menu-trigger'+(group?' group-menu-trigger':'')} aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open?menuId:undefined} disabled={disabled} onClick={event=>{event.preventDefault();if(open)close(true);else{setProjects(false);setOpen(true);}}} onKeyDown={event=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();lastFocus.current=event.key==='ArrowUp';setProjects(false);setOpen(true);}}}><MoreHorizontal size={16} aria-hidden="true"/></Button>
  {open&&createPortal(<div ref={menu} id={menuId} className="conversation-popover" data-dialog-popover={!!dialog||undefined} role="menu" aria-label={label} onKeyDown={keyDown} style={{left:position?.left??0,top:position?.top??0,maxHeight:position?.maxHeight??'calc(100vh - 16px)',visibility:position?'visible':'hidden'}}>
   {projects&&conversation?<>
    <button type="button" role="menuitem" tabIndex={-1} className="conversation-popover-back" onClick={back}><ArrowLeft size={16}/><span>{t('移动到分组')}</span></button>
    <div role="separator" className="conversation-popover-separator"/>
    {[{id:'',name:t('未分组会话')},...groups].map(group=><button type="button" role="menuitemradio" data-control="choice" aria-checked={(conversation.groupId||'')===group.id} tabIndex={-1} key={group.id} disabled={disabled} onClick={()=>act(()=>onOrganize(!!conversation.pinned,group.id||null))}><Folder size={16}/><span title={group.name}>{group.name}</span>{(conversation.groupId||'')===group.id&&<Check size={15} className="conversation-popover-check"/>}</button>)}
   </>:group?<button type="button" role="menuitem" tabIndex={-1} disabled={disabled||deleting} data-control="danger" className="conversation-delete" aria-label={t('删除分组')+' · '+group.name} onClick={()=>act(onDelete)}><Trash2 size={16}/><span>{t('删除分组')}</span></button>:conversation&&<>
    <button type="button" role="menuitem" tabIndex={-1} disabled={disabled} aria-label={t('重命名会话')+' · '+conversation.name} onClick={()=>act(onRename)}><Pencil size={16}/><span>{t('重命名')}</span></button>
    <button type="button" role="menuitem" tabIndex={-1} disabled={disabled} onClick={()=>act(()=>onOrganize(!conversation.pinned))}><Pin size={16}/><span>{t(conversation.pinned?'取消置顶':'置顶')}</span></button>
    <button type="button" role="menuitem" tabIndex={-1} data-project-action aria-haspopup="menu" disabled={disabled} aria-label={t('移动会话到分组')+' · '+conversation.name} onClick={showProjects}><Folder size={16}/><span>{t('移动到分组')}</span><ChevronRight size={15}/></button>
    {onArchive&&<button type="button" role="menuitem" tabIndex={-1} disabled={deletion?undefined:deleting} ref={deletion?.register} onClick={()=>{if(!deletion?.pending)act(onArchive);}}>{conversation.archived?<ArchiveRestore size={16}/>:<Archive size={16}/>}<span>{t(conversation.archived?'恢复归档会话':'归档会话')}</span></button>}
    <div role="separator" className="conversation-popover-separator"/>
    <button type="button" role="menuitem" tabIndex={-1} disabled={disabled||deleting} ref={disabled||deleting?undefined:deletion?.register} data-control="danger" className="conversation-delete" aria-label={t('删除对话')+' · '+conversation.name} onClick={()=>{if(!deletion?.pending)act(onDelete);}}><Trash2 size={16}/><span>{t('删除对话')}</span></button>
   </>}
  </div>,dialog??document.body)}
 </>;
}
