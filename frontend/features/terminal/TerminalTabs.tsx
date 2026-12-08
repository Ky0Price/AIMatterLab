import {useId,type KeyboardEvent,type ReactNode} from 'react';
import {t} from '../../ui/i18n';
import Tooltip from '../../ui/Tooltip';

export type TerminalTab={key:string;label:string;description?:string;disabled?:boolean;conversationScoped?:boolean};

type Props={tabs:readonly TerminalTab[];selected?:string;onSelect:(key:string)=>void;children:ReactNode};
export default function TerminalTabs({tabs,selected,onSelect,children}:Props){
 const id=useId(),panelId=id+'-terminal';
 const tabId=(key:string)=>id+'-'+encodeURIComponent(key);
 const active=tabs.find(tab=>tab.key===selected);
 const focusable=active&&!active.disabled?active.key:tabs.find(tab=>!tab.disabled)?.key;
 function moveFocus(event:KeyboardEvent<HTMLButtonElement>,key:string){
  const keys=tabs.filter(tab=>!tab.disabled).map(tab=>tab.key),index=keys.indexOf(key);
  if(index<0||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  const next=event.key==='Home'?keys[0]:event.key==='End'?keys.at(-1):keys[(index+(event.key==='ArrowLeft'?-1:1)+keys.length)%keys.length];
  if(next)document.getElementById(tabId(next))?.focus();
 }
 return <div className="terminal-deck">
  <div className="terminal-content" id={panelId} role={active?'tabpanel':undefined} aria-labelledby={active?tabId(active.key):undefined}>{children}</div>
  {tabs.length>0&&<div className="terminal-session-tabs" role="tablist" aria-label={t('已打开的终端')} data-testid="terminal-session-tabs">
   {tabs.map(tab=><Tooltip key={tab.key} asChild content={tab.description||tab.label}><button type="button" role="tab" data-control="tab" id={tabId(tab.key)} data-terminal-key={tab.key}
    aria-controls={panelId} aria-selected={tab.key===selected} tabIndex={tab.key===focusable?0:-1} disabled={tab.disabled}
    onKeyDown={event=>moveFocus(event,tab.key)} onClick={()=>{if(!tab.disabled)onSelect(tab.key);}}>{tab.label}</button></Tooltip>)}
  </div>}
 </div>;
}
