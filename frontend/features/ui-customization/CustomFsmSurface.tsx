import {useEffect,useRef,type MouseEvent} from 'react';
import {ArrowLeft,ArrowRight} from 'lucide-react';
import type {FrontendFsmActionId,FrontendFsmButton,FrontendFsmNode,FrontendFsmPlacement,FrontendFsmSnapshot} from '../../../contracts/dto/frontend-fsm';
import Button from '../../ui/Button';
import {Modal} from '../../ui/Dialogs';
import Tooltip from '../../ui/Tooltip';
import {t} from '../../ui/i18n';
import './custom-fsm.css';

export type ActivateCustomEntry=(kind:'button'|'edge',id:string,control:HTMLButtonElement,from?:string)=>void;

export function fsmActions(snapshot:FrontendFsmSnapshot|undefined){
 const incompatible=new Set(snapshot?.issues.map(issue=>`${issue.kind}:${issue.id}`));
 return {
  buttons:snapshot?.buttons.filter(button=>button.enabled!==false&&!incompatible.has(`button:${button.id}`))??[],
  edges:snapshot?.edges.filter(edge=>edge.enabled!==false&&!incompatible.has(`edge:${edge.id}`))??[],
 };
}

export function baseFsmNode(snapshot:FrontendFsmSnapshot|undefined,action:FrontendFsmActionId|undefined){
 return action?snapshot?.catalog.nodes.find(node=>node.action===action)?.id:undefined;
}

export function CustomFsmButtons({buttons,placement,activate,pendingId}:{buttons:FrontendFsmButton[];placement:FrontendFsmPlacement;activate:ActivateCustomEntry;pendingId?:string}){
 const placed=buttons.filter(button=>button.placement===placement).sort((first,second)=>(first.order??0)-(second.order??0));
 if(!placed.length)return null;
 return <div className={`custom-fsm-buttons custom-fsm-${placement}`} role="group" aria-label={t('自定义按钮')} data-testid={`custom-fsm-${placement}`}>
  {placed.map(button=>{
   const onClick=(event:MouseEvent<HTMLButtonElement>)=>activate('button',button.id,event.currentTarget);
   const common={'data-testid':`custom-fsm-button-${button.id}`,onClick,loading:pendingId===button.id,disabled:!!pendingId&&pendingId!==button.id};
   return <Tooltip key={button.id} asChild content={button.label} placement={placement==='rail'?'right':'vertical'} pointerTransparent>
    {placement==='rail'?<Button variant="icon" size="sm" aria-label={button.label} tooltip={false} {...common}>
     <span aria-hidden="true">{Array.from(button.label)[0]?.toLocaleUpperCase()}</span>
    </Button>:<Button size="sm" {...common}><span>{button.label}</span></Button>}
   </Tooltip>;
  })}
 </div>;
}

export function CustomFsmEdges({from,edges,activate,pendingId}:{from?:string;edges:ReturnType<typeof fsmActions>['edges'];activate:ActivateCustomEntry;pendingId?:string}){
 const visible=from?edges.filter(edge=>edge.from===from):[];
 if(!visible.length)return null;
 return <div className="custom-fsm-edges" role="group" aria-label={t('自定义连线')} data-testid="custom-fsm-edges" data-fsm-source={from}>
  {visible.map(edge=><Tooltip key={edge.id} asChild content={edge.label} pointerTransparent>
   <Button size="sm" data-testid={`custom-fsm-edge-${edge.id}`} loading={pendingId===edge.id} disabled={!!pendingId&&pendingId!==edge.id} onClick={event=>activate('edge',edge.id,event.currentTarget,from)}><span>{edge.label}</span><ArrowRight size={14} aria-hidden="true"/></Button>
  </Tooltip>)}
 </div>;
}

export function CustomFsmSurface({node,children,onBack,onClose}:{node:FrontendFsmNode;children:React.ReactNode;onBack?:()=>void;onClose:()=>void}){
 const content=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  (content.current?.querySelector<HTMLButtonElement>('[data-fsm-source] button')||content.current)?.focus();
 },[node.id]);
 return <Modal title={node.label} translateTitle={false} onClose={onClose}>
  <div ref={content} tabIndex={-1} className="custom-fsm-surface" data-testid="custom-fsm-surface" data-fsm-node={node.id} aria-label={node.label}>
   {node.description&&<p>{node.description}</p>}
   {children}
   {onBack&&<Button data-testid="custom-fsm-back" size="sm" onClick={onBack}><ArrowLeft size={14} aria-hidden="true"/>{t('返回上一步')}</Button>}
  </div>
 </Modal>;
}
