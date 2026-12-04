import {useCallback,useEffect,useRef,useState} from 'react';
import type {FrontendFsmActivateRequest,FrontendFsmActivateResult,FrontendFsmEditRequest,FrontendFsmEditResult,FrontendFsmSnapshot} from '../../../contracts/dto/frontend-fsm';
import {operationErrorMessage} from '../../api/operation-diagnostics';
import {invoke} from '../../api/studio';
import {t} from '../../ui/i18n';

export function useFrontendFsm(){
 const [snapshot,setSnapshot]=useState<FrontendFsmSnapshot>();
 const [readError,setReadError]=useState('');
 const [reading,setReading]=useState(false);
 const active=useRef(false),lastRead=useRef(0);

 const accept=useCallback((next:FrontendFsmSnapshot)=>{
  if(!active.current)return;
  setSnapshot(current=>!current||next.revision>=current.revision?next:current);
  setReadError('');
 },[]);

 const read=useCallback(async(explicit=false)=>{
  const sequence=++lastRead.current;
  if(active.current)setReading(true);
  try{
   const next=await invoke<FrontendFsmSnapshot>('frontendFsm.read',{});
   if(!next?.catalog)throw Error(t('自定义界面设置暂时无法读取。'));
   if(active.current&&sequence===lastRead.current)accept(next);
  }catch(error){
   if(!active.current||sequence!==lastRead.current)return;
   const message=t('自定义界面设置暂时无法读取。');
   setReadError(explicit?operationErrorMessage('ui-customization.read',error,message):message);
  }finally{
   if(active.current&&sequence===lastRead.current)setReading(false);
  }
 },[accept]);

 useEffect(()=>{
  active.current=true;
  const unsubscribe=window.studio?.onEvent(event=>{
   if(event.method==='studio/frontendFsmChanged')void read();
  });
  void read();
  return()=>{active.current=false;lastRead.current++;unsubscribe?.();};
 },[read]);

 async function edit(request:FrontendFsmEditRequest){
  const result=await invoke<FrontendFsmEditResult>('frontendFsm.edit',request);
  accept(result.snapshot);
  return result;
 }

 async function activate(request:FrontendFsmActivateRequest){
  const result=await invoke<FrontendFsmActivateResult>('frontendFsm.activate',request);
  if(result.status!=='ready')accept(result.snapshot);
  return result;
 }

 return {snapshot,readError,reading,read,edit,activate};
}

export type FrontendFsmClient=ReturnType<typeof useFrontendFsm>;
