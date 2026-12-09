import {useEffect,useState} from 'react';
import {readPreference,writePreference} from '../ui/preference-storage';
import {initialBottomExpanded} from './workspace-shell.mjs';

function useLayoutPreference<T extends number|boolean>(key:string, fallback:T, initial:()=>T) {
 const [value,setValue]=useState<T>(initial);
 useEffect(()=>{writePreference(key,String(value));},[key,value]);
 function persist(mode:'defaults'|'current'){
  if(mode==='defaults')setValue(fallback);
  return writePreference(key,String(mode==='defaults'?fallback:value));
 }
 return [value,setValue,persist] as const;
}

function useSize(key:string, fallback:number, min=0, max=Infinity) {
 return useLayoutPreference(key,fallback,()=>{
  const value=Number(readPreference(key));
  return Number.isFinite(value)&&value>0 ? Math.min(max,Math.max(min,value)) : fallback;
 });
}

export function useWorkspaceLayout() {
 const [sidebarVisible,setSidebarVisible,persistSidebarVisible]=useLayoutPreference('studio.sidebarVisible',true,()=>readPreference('studio.sidebarVisible')!=='false');
 const [sidebarWidth,setSidebarWidth,persistSidebarWidth]=useSize('studio.sidebarWidth',240);
 const [agentVisible,setAgentVisible,persistAgentVisible]=useLayoutPreference('studio.agent',true,()=>readPreference('studio.agent')!=='false');
 const [agentWidth,setAgentWidth,persistAgentWidth]=useSize('studio.agentWidth',0);
 const [overviewAgentWidth,setOverviewAgentWidth,persistOverviewAgentWidth]=useSize('studio.overviewAgentWidth',0);
 const [bottomHeight,setBottomHeight,persistBottomHeight]=useSize('studio.bottom',300,90,380);
 const [bottomExpanded,setBottomExpanded,persistBottomExpanded]=useLayoutPreference('studio.terminalExpanded',false,()=>initialBottomExpanded(readPreference));
 function persistLayout(mode:'defaults'|'current'){
  return [persistSidebarVisible(mode),persistSidebarWidth(mode),persistAgentVisible(mode),persistAgentWidth(mode),
   persistOverviewAgentWidth(mode),persistBottomHeight(mode),persistBottomExpanded(mode)].every(Boolean);
 }
 const [windowWidth,setWindowWidth]=useState(()=>window.innerWidth);
 useEffect(()=>{
  let frame:number|null=null;
  const apply=()=>setWindowWidth(window.innerWidth);
  const resize=()=>{
   if(typeof requestAnimationFrame!=='function'){apply();return;}
   if(frame!==null)return;
   frame=requestAnimationFrame(()=>{frame=null;apply();});
  };
  window.addEventListener('resize',resize);
  apply();
  return ()=>{window.removeEventListener('resize',resize);if(frame!==null&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);};
 },[]);
 return {sidebarVisible,setSidebarVisible,sidebarWidth,setSidebarWidth,agentVisible,setAgentVisible,
  agentWidth,setAgentWidth,overviewAgentWidth,setOverviewAgentWidth,bottomHeight,setBottomHeight,
  bottomExpanded,setBottomExpanded,windowWidth,persistLayout};
}
