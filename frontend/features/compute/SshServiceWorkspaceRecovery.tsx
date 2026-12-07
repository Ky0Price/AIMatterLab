import {useEffect,useRef,useState} from 'react';
import type {ResourceWorkspaceReference} from '../../../contracts/dto/compute';
import Button from '../../ui/Button';
import {useToast} from '../../ui/Toast';
import {t} from '../../ui/i18n';
import ResourceWorkspaceReview,{migrationActivationMessage,sameWorkspaceTarget,type ServiceRecovery} from './ResourceWorkspaceReview';

export default function SshServiceWorkspaceRecovery({target,resourceName,entry,disabled=false,onConfirmed}:{
 target:ResourceWorkspaceReference;resourceName:string;entry:ServiceRecovery;disabled?:boolean;onConfirmed?:()=>void;
}){
 const [open,setOpen]=useState(false);
 const mounted=useRef(false),reviewed=useRef<ResourceWorkspaceReference|null>(null),latest=useRef(target);
 const toast=useToast();
 latest.current=target;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 function show(){
  if(disabled||!mounted.current||reviewed.current&&sameWorkspaceTarget(reviewed.current,target))return;
  reviewed.current=target;
  setOpen(true);
 }
 function close(){reviewed.current=null;setOpen(false);}
 const original=reviewed.current;
 const isCurrent=()=>mounted.current&&!!original&&reviewed.current===original&&sameWorkspaceTarget(original,latest.current);
 return <>
  <Button data-testid="ssh-service-review-workspace" disabled={disabled} onClick={show}>{t('核对原工作区与作业服务')}</Button>
  {open&&original&&sameWorkspaceTarget(original,target)&&<ResourceWorkspaceReview target={original} resourceName={resourceName}
   changing serviceRecovery={entry} isCurrent={isCurrent} onClose={close} onConfirmed={(receipt,action)=>{
    if(!isCurrent())return;
    close();onConfirmed?.();toast.show(action==='migration'?{message:migrationActivationMessage(receipt.migrationActivation),severity:receipt.migrationActivation==='ready'?'success':'info'}:{message:t('工作区已确认。作业服务尚未启动或停止。')});
   }}/>}
 </>;
}
