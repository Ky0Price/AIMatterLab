import {useCallback,useEffect,useRef,useState} from 'react';
import type {TaskRecord} from '../../../contracts/dto/deployment';
import type {TaskNativeParametersReadResult,TaskNativeParametersSaveResult} from '../../../contracts/dto/workspace';
import {taskApi} from '../../api/task-client';

export type NativeStepScope=string|null;
export type NativeObservation={receipt?:TaskNativeParametersReadResult;status:string};
type Saved=Extract<TaskNativeParametersSaveResult,{status:'saved'}>;
type Pending={stepId:NativeStepScope;expected?:Saved;kind:'saved'|'uncertain'|'stale'|'conflict';revision:number;key:string;previous:string};
type DraftBuffer={anchor:string;values:Map<string,string>};
type OwnerState={receipts:Map<NativeStepScope,{scope:string;value:NativeObservation}>;buffers:Map<NativeStepScope,DraftBuffer>;outcomes:Map<NativeStepScope,string>;acknowledgedAnchor:Map<NativeStepScope,string>;handoff?:{stepId:NativeStepScope;revision:number;value:NativeObservation};flight:boolean;pending?:Pending};
const newOwner=():OwnerState=>({receipts:new Map(),buffers:new Map(),outcomes:new Map(),acknowledgedAnchor:new Map(),flight:false});
const sourceStamp=(source:Saved['source'])=>JSON.stringify([source.path,source.etag,source.sha256,source.size]);
const anchor=(receipt:TaskNativeParametersReadResult)=>receipt.status==='ready'?sourceStamp(receipt.source):'';
const owns=(result:{taskId:string;stepId:NativeStepScope}|undefined,taskId:string,stepId:NativeStepScope)=>result?.taskId===taskId&&result.stepId===stepId;
const hasEdit=(receipt:TaskNativeParametersReadResult,key:string)=>{
 const keys=(rows:typeof receipt.projection.sections[number]['rows']):boolean=>rows.some(row=>(row.status==='known'||row.status==='omitted')&&row.edit?.key===key||row.slots&&keys(row.slots));
 return receipt.projection.sections.some(section=>keys(section.rows));
};

/** One ledger per exact owner and one mutation lane, both shared by the two views. */
export function useWorkflowNativeParameters({taskId,owner,scope,revision,steps,active,canSave,connected,readDraft,onReadback,lock,unlock}:{
 taskId:string;owner:string;scope:string;revision:number;steps:NativeStepScope[];active:boolean;canSave:boolean;connected?:boolean;
 readDraft:()=>Promise<TaskRecord>;onReadback:(task:TaskRecord)=>void;lock:(readOnly?:boolean)=>boolean;unlock:()=>void;
}){
 const [,paint]=useState(0),[reloadCount,reload]=useState(0);
 const owners=useRef(new Map<string,OwnerState>()),alive=useRef(true),generation=useRef(0);
 const ownerKey=JSON.stringify([taskId,owner]);
 let state=owners.current.get(ownerKey);
 if(!state){
  state=newOwner();owners.current.set(ownerKey,state);
  // Bound retained state without evicting a scope with an unconfirmed write.
  for(const [key,old] of owners.current){if(owners.current.size<=8)break;if(key!==ownerKey&&!old.pending&&!old.flight&&!old.buffers.size)owners.current.delete(key);}
 }
 const model:OwnerState=state;
 const current=useRef({scope,revision,active,canSave,ownerKey,readDraft,onReadback});
 const privateGeneration=useRef(0);
 const lastOwner=useRef(ownerKey);
 if(lastOwner.current!==ownerKey){
  // Do not retain or present an old service's text/receipt across a scope switch.
  // The exact original scope may retain unsaved text and a write ack for recheck.
  const previous=owners.current.get(lastOwner.current);
  previous?.receipts.clear();if(previous)previous.handoff=undefined;
  lastOwner.current=ownerKey;privateGeneration.current++;
 }
 if(model.handoff&&revision>=model.handoff.revision){
  const {stepId,revision:verifiedRevision,value}=model.handoff;
  if(active&&revision===verifiedRevision)model.receipts.set(stepId,{scope,value});
  model.handoff=undefined;
 }
 const lastConnection=useRef(connected);
 const lastActive=useRef(active);
 if(lastActive.current!==active){
  lastActive.current=active;model.receipts.clear();model.handoff=undefined;privateGeneration.current++;
 }
 if(lastConnection.current!==connected){
  lastConnection.current=connected;model.receipts.clear();model.handoff=undefined;privateGeneration.current++;
 }
 current.current={scope,revision,active,canSave,ownerKey,readDraft,onReadback};
 const busy=model.flight,unconfirmed=!!model.pending;
 const stepList=JSON.stringify(steps.slice().sort((left,right)=>String(left).localeCompare(String(right))));
 const signal=useCallback(()=>{if(alive.current)paint(n=>n+1);},[]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;};},[]);
 // Ordinary diagram/list navigation does not change `active` or the owner.
 const read=useCallback(async(id:NativeStepScope,rev:number):Promise<NativeObservation>=>{
  try{
   const receipt=await taskApi.nativeParameters.read({taskId,stepId:id});
   if(!receipt||!owns(receipt,taskId,id)||!Array.isArray(receipt.projection?.sections)||!Array.isArray(receipt.projection?.nativeDetails)||
    receipt.status==='ready'&&(!receipt.source||typeof receipt.source.text!=='string'||typeof receipt.source.path!=='string'||typeof receipt.source.id!=='string'||typeof receipt.source.etag!=='string'))return {status:'unavailable'};
   return receipt.parameterRevision===rev?{status:receipt.status,receipt}:{status:'stale'};
  }catch{return {status:'unavailable'};}
 },[taskId]);
 function put(id:NativeStepScope,value:NativeObservation){model.receipts.set(id,{scope,value});signal();}
 useEffect(()=>{
  const ids=JSON.parse(stepList) as NativeStepScope[],ticket=++generation.current;
  if(!active||busy||!ids.length)return;
  const epoch=privateGeneration.current;
  const same=()=>alive.current&&current.current.active&&current.current.ownerKey===ownerKey&&current.current.scope===scope&&privateGeneration.current===epoch;
  for(const id of ids){
   if(model.pending?.stepId===id)continue; // Explicit recheck only; never resend a save.
   const prior=model.receipts.get(id);
   if(prior?.scope===scope&&prior.value.status!=='loading')continue;
   put(id,{status:'loading'});
   void read(id,revision).then(value=>{if(ticket===generation.current&&same())put(id,value);});
  }
  return()=>{generation.current++;};
 },[stepList,scope,revision,ownerKey,active,connected,busy,unconfirmed,reloadCount,read,signal,model]);

 const viewGeneration=privateGeneration.current;
 function ownsView(){return alive.current&&current.current.active&&current.current.ownerKey===ownerKey&&privateGeneration.current===viewGeneration;}
 function observe(id:NativeStepScope){
  const entry=model.receipts.get(id);return ownsView()&&current.current.scope===scope&&entry?.scope===scope?entry.value:undefined;
 }
 function input(id:NativeStepScope,key:string){
  const receipt=observe(id)?.receipt,buffer=model.buffers.get(id);
  return buffer&&receipt&&buffer.anchor===anchor(receipt)?buffer.values.get(key):undefined;
 }
 function onInput(id:NativeStepScope,key:string,value:string|undefined){
  const receipt=observe(id)?.receipt;
  if(!ownsView()||current.current.scope!==scope||receipt?.status!=='ready'||receipt.readOnlyReason||!current.current.canSave||model.flight||model.pending||!hasEdit(receipt,key))return;
  const stamp=anchor(receipt),prior=model.buffers.get(id);
  if(prior&&prior.anchor!==stamp)return;
  const values=new Map(prior?.values);
  if(value===undefined||value==='')values.delete(key);else values.set(key,value);
  if(values.size)model.buffers.set(id,{anchor:stamp,values});else model.buffers.delete(id);
  signal();
 }
 function discard(id:NativeStepScope){if(ownsView()&&current.current.scope===scope){model.buffers.delete(id);signal();}}
 function retry(id:NativeStepScope){
  if(!ownsView()||current.current.scope!==scope||model.flight||model.pending?.stepId===id)return;
  put(id,{status:'loading'});reload(n=>n+1);
 }
 async function verifyDraft(pending:Pending){
  const {stepId,expected,kind,revision:before}=pending;
  const currentRead=()=>ownsView()&&model.pending===pending;
  const saved=await current.current.readDraft(),savedRevision=saved?.parameterRevision;
  if(!currentRead()||saved?.id!==taskId||typeof savedRevision!=='number'||!Number.isSafeInteger(savedRevision)||
   savedRevision<Math.max(current.current.revision,expected?.parameterRevision??before))return;
  const readScope=current.current.scope,revisionAtRead=current.current.revision;
  const next=await read(stepId,savedRevision);
  const adopted=savedRevision!==revisionAtRead&&savedRevision===current.current.revision;
  if(!currentRead()||current.current.revision>savedRevision||current.current.scope!==readScope&&!adopted)return;
  const receipt=next.receipt;
  // A draft receipt alone is not file readback. Keep the original task/scope
  // pending until a readable source is observed, even if the draft advanced.
  if(receipt?.status!=='ready'){
   // Keep the observed failure (including a newer offline draft) distinct from
   // the save ack. It is diagnostic only, never an editable source receipt.
   model.receipts.set(stepId,{scope:current.current.scope,value:current.current.revision===savedRevision?next:{status:next.status}});
   model.outcomes.set(stepId,expected?'acknowledged_unread':kind==='uncertain'?'uncertain':'readback_unavailable');
   signal();return;
  }
  const exact=!!expected&&anchor(receipt)===sourceStamp(expected.source);
  if(expected&&!exact&&savedRevision<=expected.parameterRevision){
   model.receipts.delete(stepId);
   model.outcomes.set(stepId,'readback_mismatch');signal();return;
  }
  const status=exact?'saved':expected?'superseded':kind==='uncertain'?'checked':kind;
  if(kind==='uncertain'&&anchor(receipt)!==pending.previous){
   // A lost ack may have written this value; never offer to copy it onto a
   // different current source. Other unsaved operands still belong to their old anchor.
   const buffer=model.buffers.get(stepId);
   if(buffer?.anchor===pending.previous){buffer.values.delete(pending.key);if(!buffer.values.size)model.buffers.delete(stepId);}
  }
  // Do not replace this successful read with an extra IPC read when the parent
  // adopts its revision. Never hand the text across an owner change.
  model.receipts.clear();
  if(current.current.revision===savedRevision)model.receipts.set(stepId,{scope:current.current.scope,value:next});
  else model.handoff={stepId,revision:savedRevision,value:next};
  if(expected)model.acknowledgedAnchor.set(stepId,sourceStamp(expected.source));
  model.outcomes.set(stepId,status);model.pending=undefined;
  current.current.onReadback(saved);reload(n=>n+1);signal();
 }
 async function onSave(id:NativeStepScope,key:string,value:string){
  const receipt=observe(id)?.receipt;
  if(!ownsView()||current.current.scope!==scope||!current.current.canSave||model.pending||model.flight||
   receipt?.status!=='ready'||receipt.parameterRevision!==current.current.revision||receipt.readOnlyReason||
   !hasEdit(receipt,key)||input(id,key)?.trim()!==value||!value||!lock())return;
  model.flight=true;model.acknowledgedAnchor.delete(id);generation.current++;signal();
  try{
   let reply:TaskNativeParametersSaveResult|undefined;
   try{reply=await taskApi.nativeParameters.save({taskId,stepId:id,parameterRevision:receipt.parameterRevision,sourceId:receipt.source.id,etag:receipt.source.etag,bindingKey:key,value});}
   catch{/* A lost acknowledgment does not authorize another write. */}
   if(!alive.current)return;
   const acknowledged=owns(reply,taskId,id)&&reply?.status==='saved'&&reply.source&&typeof reply.source.path==='string'&&typeof reply.source.etag==='string'&&
    Number.isSafeInteger(reply.parameterRevision)&&reply.parameterRevision>receipt.parameterRevision?reply:undefined;
   const status=acknowledged?'saved':owns(reply,taskId,id)&&reply&&reply.status!=='saved'?reply.status:'uncertain';
   model.receipts.delete(id);
   if(acknowledged){
    const prior=model.buffers.get(id);if(prior){prior.values.delete(key);if(!prior.values.size)model.buffers.delete(id);}
   }
   if(status==='saved'||status==='uncertain'||status==='stale'||status==='conflict'){
    const pending:Pending={stepId:id,expected:acknowledged,kind:status,revision:receipt.parameterRevision,key,previous:anchor(receipt)};
    model.pending=pending;model.outcomes.set(id,acknowledged?'acknowledged_unread':status);signal();
    if(ownsView())try{await verifyDraft(pending);}catch{/* Keep the exact original scope pending. */}
   }else{
    model.outcomes.set(id,status);
    if(ownsView()&&current.current.scope===scope){const next=await read(id,revision);if(ownsView()&&current.current.scope===scope)put(id,next);}
   }
  }finally{model.flight=false;unlock();signal();}
 }
 async function recheck(){
  const pending=model.pending;
  if(!pending||!ownsView()||current.current.scope!==scope||model.flight||!lock(true))return;
  model.flight=true;generation.current++;signal();
  try{await verifyDraft(pending);}catch{/* Read only; the caller can recheck the original source again. */}
  finally{model.flight=false;unlock();signal();}
 }
 return {busy,unconfirmed,canSave:active&&canSave&&!busy&&!unconfirmed,pendingStep:model.pending?.stepId,observe,input,onInput,onSave,retry,recheck,discard,
  outcome:(id:NativeStepScope)=>{
   if(!ownsView())return;
   const status=model.outcomes.get(id);
   if(status!=='saved'&&status!=='superseded')return status;
   const actual=observe(id)?.receipt;
   if(actual?.status==='ready')return model.acknowledgedAnchor.get(id)===anchor(actual)?'saved':'superseded';
   return 'acknowledged_unread';
  },
  staleBuffer:(id:NativeStepScope)=>{const receipt=observe(id)?.receipt,buffer=model.buffers.get(id);return !!buffer&&receipt?.status==='ready'&&buffer.anchor!==anchor(receipt);},
 };
}
export type WorkflowNativeParameters=ReturnType<typeof useWorkflowNativeParameters>;
