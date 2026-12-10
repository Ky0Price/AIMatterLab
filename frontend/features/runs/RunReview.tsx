import LoadingFeedback from '../../ui/LoadingFeedback';
import Tooltip from "../../ui/Tooltip";
import {useEffect,useRef,useState} from 'react';
import {Play,FileCode2,ShieldCheck} from 'lucide-react';
import {api} from '../../api/worker';
import {type Run} from '../../../contracts/dto/runs';
import type {ToolWorkflowRunLookup,WorkflowHistoryOrigin} from '../../../contracts/dto/tool-workflows';
import {type Environment} from '../../../contracts/dto/compute';
import {CodeEditor} from "../../ui/widgets";
import {useConfirm} from '../../ui/ConfirmDialog';
import {UNDO_TOAST_DURATION,useToast} from '../../ui/Toast';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import ActionBar from '../../ui/ActionBar';
import {observedLocalSubmissionStatus,observedRunRevision} from '../../../contracts/compute/run-operation-receipt.mjs';
import Button from '../../ui/Button';
import RunDetail from './RunDetail';
import {magusCpu} from '../tools/MagusMatterSim';
import {flattenParameters,setParameter} from "../../../contracts/workflows/task-fields.mjs";

import {ParameterFields} from "../../ui/ParameterFields";
import {getLanguage,languageText,t} from "../../ui/i18n";
import {RunReviewDraft,reviewDraftIdentity,reviewDraftKey,reviewValues,type DraftRemoval,type ReviewValues} from './run-review-draft.mjs';
import IndependentScientificReview from './IndependentScientificReview';
import {runInputAsset,runScientificSource,verifyRunInputText,type RunInputReceipt} from './run-scientific-snapshot.mjs';

type LocalRunEvidence=Run&{snapshots?:unknown;environment_snapshot?:{id?:string;executables?:Record<string,string>};preset_overlay?:unknown;preset_overlay_config?:unknown;tool_function?:unknown;registered_function?:unknown;launch_claim?:unknown;child_start_intent?:unknown;submit_attempted?:boolean};
type ReviewExecution={draft:RunReviewDraft;epoch:number;parent:Run;child?:Run};
type ReviewOutcome='inspection'|'submitting'|'confirmed'|'rejected'|'uncertain';
type RetainedRevision={parent:Run;prepared:Run;run:Run;outcome:ReviewOutcome;epoch:number};
const isUnsubmitted=(run:Run)=>run.status==='draft'||run.status==='ready';
const hasLaunchEvidence=(run:LocalRunEvidence)=>!!(run.identity||run.launch_claim||run.child_start_intent||run.submit_attempted===true);
const isRetainedHistory=(run:Run)=>!!(run.migration_origin||run.tracking||run.status==='tracking_interrupted');
const sameRunRecord=(expected:Run,value:Run)=>value?.id===expected.id&&value.project_id===expected.project_id&&
 value.environment_id===expected.environment_id&&value.engine===expected.engine&&value.directory===expected.directory&&value.created_at===expected.created_at;
const sameReviewedChild=(expected:Run,value:Run)=>sameRunRecord(expected,value)&&value.revision_of===expected.revision_of&&
 value.studio_workflow_binding===undefined&&!isRetainedHistory(value);
const readOnlyRevision=(run:LocalRunEvidence)=>!!run.superseded_by||isRetainedHistory(run)||isUnsubmitted(run)&&hasLaunchEvidence(run);
function reviewOutcome(run:Run,prepared?:Run):ReviewOutcome{
 if(run.superseded_by)return 'inspection';
 if(observedLocalSubmissionStatus(run.status))return 'confirmed';
 if(run.status==='unknown'||isUnsubmitted(run)&&hasLaunchEvidence(run))return 'uncertain';
 const check=run.execution_check,previous=prepared?.execution_check;
 if(prepared&&isUnsubmitted(run)&&check?.status==='failed'&&(previous?.status!=='failed'||
    check.checked_at!==undefined&&previous.checked_at!==undefined&&check.checked_at>previous.checked_at))return 'rejected';
 // Draft/ready alone may be an observation taken before submission finishes.
 return prepared?'uncertain':'inspection';
}
function revisionOrder(revision:Run['action_revision']){
 if(typeof revision==='number'&&Number.isSafeInteger(revision)&&revision>=0)return BigInt(revision);
 if(typeof revision==='string'&&/^r:(?:0|[1-9][0-9]*)(?![\s\S])/.test(revision))return BigInt(Number.MAX_SAFE_INTEGER)+1n+BigInt(revision.slice(2));
}
function canObserveRevision(retained:RetainedRevision,record:Run){
 if(!sameReviewedChild(retained.prepared,record))return false;
 // Without a lineage-bearing prepare receipt, begin ordering at the first observed outcome.
 const before=retained.outcome==='submitting'&&retained.prepared.revision_of===undefined?undefined:revisionOrder(retained.run.action_revision);
 const after=revisionOrder(record.action_revision);
 if(before!==undefined&&(after===undefined||after<before||
    after===before&&retained.outcome==='confirmed'&&record.status!==retained.run.status))return false;
 // Once launched, an older unsubmitted view can never lift the fence.
 if(isUnsubmitted(record)||record.status==='validating'){
  if(retained.outcome==='confirmed'||hasLaunchEvidence(retained.run)||retained.run.superseded_by)return false;
  if(retained.outcome==='rejected'&&reviewOutcome(record,retained.prepared)!=='rejected')return false;
 }
 return true;
}
const nativeExecutable:Record<string,string>={'gpumd.md':'gpumd','gpumd.sampling':'gpu-sampling','nep.train':'nep','nep.eval':'nep','pydyn.md':'python','pydyn.sampling':'python'};
function independentScientificSource(run:LocalRunEvidence){
 const executable=Object.hasOwn(nativeExecutable,run.engine)?nativeExecutable[run.engine]:undefined;
 if(!executable||run.tool_function!=null||run.registered_function!=null||run.preset_overlay!=null||run.preset_overlay_config!=null)return undefined;
 // Only the first-party invocation shape, not a self-registered package lookup.
 // executable_snapshot pins bytes, not an upstream source commit; the shared
 // projection here is the shipped built-in grammar, not a version attestation.
 const env=run.environment_snapshot,argv=run.command;
 if(!env?.executables?.[executable]||env.id!==run.environment_id||argv?.[0]!==env.executables[executable]||
    run.executable_snapshot?.path!==argv[0]||!/^[a-f0-9]{64}$/.test(run.executable_snapshot?.sha256??'')||
    (executable==='python'?argv.length!==2||argv[1]!=='run.py':argv.length!==1))return undefined;
 return runScientificSource(run.engine);
}

// The worker includes snapshot metadata on the run wire record. The old DTO
// omits it. Give the existing draft store actual input identities, not merely
// source paths; its baseline still uses the original logical filenames.
function reviewRecord(run:LocalRunEvidence):Run{
 if(!Array.isArray(run.snapshots)||!Object.hasOwn(nativeExecutable,run.engine))return run;
 return {...run,inputs:Object.fromEntries(Object.entries(run.inputs).map(([name,path])=>{
  const asset=runInputAsset(run,name);return [name,JSON.stringify([path,asset?.sha256,asset?.size])];
 }))};
}

const draftRestored='studio:run-review-draft-restored';
const unavailableInput=()=>languageText(getLanguage()==='en','无法核对原始输入快照','Could not verify the original input snapshot');

export function taskModule(engine:string){
 if(engine.startsWith('magus.'))return 'MAGUS · CPU';
 if(engine.startsWith('hotham.'))return t('机器学习哈密顿量');
 if(engine.endsWith('.sampling'))return t('增强采样');
 if(engine.startsWith('nep.'))return t('NEP');
 if(engine.startsWith('hotpp.'))return t('HotPP');
 if(engine==='pygas.build'||engine==='bias.validate')return t('Bias 开发');
 if(engine.startsWith('pygas.'))return t('结果分析');
 return t('分子动力学');
}
export default function RunReview({run,conversationLink,draftScope,legacyDraftScopes=[],connected=true,viewActive=true,environments,onRefresh,onError,onReplace,onOpenWorkflow,workflowOrigin,theme}:{workflowOrigin?:WorkflowHistoryOrigin;conversationLink?:(id:string)=>React.ReactNode;run:Run;draftScope:string;legacyDraftScopes?:string[];connected?:boolean;viewActive?:boolean;environments:Environment[];onRefresh:()=>void|Promise<void>;onError:(e:unknown)=>void;onReplace:(r:Run)=>void;onOpenWorkflow?:(request:ToolWorkflowRunLookup)=>void;theme:string}){
 const confirm=useConfirm(),toast=useToast(),askingPath=useRef(false),activeView=useRef(viewActive);activeView.current=viewActive;
 const record=reviewRecord(run);
 const draftRef=useRef<RunReviewDraft|null>(null),[,redraw]=useState(0),identity=reviewDraftIdentity(draftScope,run),baseline=JSON.stringify(reviewValues(run));
 if(!draftRef.current||draftRef.current.identity!==identity||draftRef.current.fingerprint!==baseline||draftRef.current.inputHashes!==JSON.stringify(record.inputs))draftRef.current=new RunReviewDraft(draftScope,record,()=>window.localStorage,legacyDraftScopes);
 const draft=draftRef.current,valuesAtRender=draft.values,{name,environment,gpu,seconds,inputs,parameters,edits}=valuesAtRender;
 function patch(changes:Partial<ReviewValues>){
  if(!mounted.current||!activeView.current||!reviewableRef.current||draftRef.current!==draft||executing.current||pending.current.has(identity)||askingPath.current)return;
  draft.stage(changes);redraw(value=>value+1);
 }
 const [selected,setSelected]=useState(''),[inputInfo,setInputInfo]=useState<(Partial<RunInputReceipt>&{draft:RunReviewDraft;epoch:number;name:string})|null>(null),[working,setWorking]=useState(false);
 const [opening,setOpening]=useState<{identity:string;sequence:number}|null>(null);
 const [step,setStep]=useState(''),pending=useRef(new Map<string,RetainedRevision>()),checkingRevision=useRef<RetainedRevision|null>(null);
 const submittingRevision=useRef<{prepared:Run;epoch:number}|null>(null);
 // Fence both records synchronously. Draft refreshes and host handoff must not reopen either stale draft.
 function retainRevision(value:Omit<RetainedRevision,'epoch'>){
  const observed={...value,epoch:sourceEpoch.current};
  pending.current.set(reviewDraftIdentity(draftScope,value.parent),observed);
  pending.current.set(reviewDraftIdentity(draftScope,value.prepared),observed);
  redraw(n=>n+1);
 }
 const keyRef=useRef({sig:'',key:''}),openSeq=useRef(0),executing=useRef<ReviewExecution|null>(null),mounted=useRef(true),connectedRef=useRef(connected);
 const expectedSourceId=/^\["worker-source","([a-f0-9]{64})"\]$/.exec(draftScope)?.[1];
 const sourceEpoch=useRef(0),sourceScope=useRef(draftScope);
 if(connectedRef.current&&!connected||sourceScope.current!==draftScope)sourceEpoch.current++;
 connectedRef.current=connected;sourceScope.current=draftScope;
 const runRequest=<T,>(name:string,data:unknown)=>api<T>('POST','/api/run/'+name,data,undefined,expectedSourceId);
 function currentSource(epoch:number){return mounted.current&&draftRef.current===draft&&sourceEpoch.current===epoch&&connectedRef.current;}
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>window.studio?.onEvent(event=>{if(event.method==='studio/workerConnected'){sourceEpoch.current++;redraw(value=>value+1);}}),[]);
 const workflowBound=run.studio_workflow_binding!==undefined||!!run.magus_restart;
 const local=run as LocalRunEvidence,unsubmitted=isUnsubmitted(run);
 const history=readOnlyRevision(local);
 const reviewable=!history&&!workflowBound&&unsubmitted&&!pending.current.has(identity),reviewableRef=useRef(reviewable);reviewableRef.current=reviewable;
 const latestRun=useRef(run);latestRun.current=run;
 const controlName=environment===run.environment_id&&reviewable?independentScientificSource(local):undefined,epoch=sourceEpoch.current;
 useEffect(()=>{
  openSeq.current++;executing.current=null;setWorking(false);setStep('');keyRef.current={sig:'',key:''};
  setSelected('');setInputInfo(null);
  return()=>{openSeq.current++;};
 },[identity,baseline,draft.inputHashes]);
 useEffect(()=>{if(!connected||!viewActive){openSeq.current++;setSelected('');setInputInfo(null);}},[connected,viewActive]);
 useEffect(()=>{const beforeUnload=(event:BeforeUnloadEvent)=>{if(draft.error&&(draft.dirty||draft.conflict)){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',beforeUnload);return()=>window.removeEventListener('beforeunload',beforeUnload);},[draft]);
 useEffect(()=>{
  const restore=(event:Event)=>{
   const restored=event as CustomEvent<string[]>;
   if(!restored.detail.includes(draft.key)&&!legacyDraftScopes.some(scope=>restored.detail.includes(reviewDraftKey(scope,run))))return;
   if(draftRef.current!==draft||draft.dirty||draft.conflict||executing.current||pending.current.has(identity))return;
   draftRef.current=new RunReviewDraft(draftScope,record,()=>window.localStorage,legacyDraftScopes);
   resetInput();redraw(value=>value+1);
  };
  window.addEventListener(draftRestored,restore);
  return()=>window.removeEventListener(draftRestored,restore);
 },[draft]);
 function resetInput(){openSeq.current++;setSelected('');setInputInfo(null);}
 function canEdit(){return mounted.current&&activeView.current&&reviewableRef.current&&draftRef.current===draft&&!executing.current&&!pending.current.has(identity)&&!askingPath.current&&!draft.conflict;}
 function stageField(key:string,value:unknown){if(canEdit()&&sourceEpoch.current===epoch)patch({parameters:JSON.stringify(setParameter(JSON.parse(draft.values.parameters),key,value))});}
 function stageText(file:string,expected:string|undefined,next:string,update?:(parameters:Record<string,unknown>)=>Record<string,unknown>){
  const values=draft.values;
  if(!canEdit()||sourceEpoch.current!==epoch||values.inputs[file]!==run.directory+'/simulation/'+file||!Object.hasOwn(run.inputs,file)||values.edits[file]!==expected)return false;
  const edits={...values.edits,[file]:next};
  if(update){const before=JSON.parse(values.parameters),after=update(before);patch({edits,...before!==after&&{parameters:JSON.stringify(after)}});}
  else patch({edits});
  return true;
 }
 const inputReceipt=inputInfo?.draft===draft&&inputInfo.epoch===epoch&&inputInfo.name===selected&&connected&&viewActive?inputInfo:null;
 function offerUndo(removal:DraftRemoval,message:string){
  toast.show({message,duration:UNDO_TOAST_DURATION,onDismiss:removal.release,action:{label:t('撤销'),onClick:()=>{
   const {restored,skipped,memoryOnly}=removal.restore();
   if(restored.length)window.dispatchEvent(new CustomEvent(draftRestored,{detail:restored}));
   if(skipped||memoryOnly){
    toast.show({message:t(skipped?(restored.length?'已恢复部分草稿。':'此草稿未能恢复。'):'草稿已恢复到当前会话，本地保存仍不可用。'),severity:'info'});
   }else toast.show({message:t('已恢复本地草稿')});
  }}});
 }
 function discardDraft(){
  if(!activeView.current||executing.current||pending.current.has(identity)||askingPath.current||draftRef.current!==draft)return;
  const removal=draft.discardWithUndo();
  if(removal){resetInput();if(removal.count)offerUndo(removal,t('已丢弃本地草稿'));}
  redraw(value=>value+1);
 }
 function clearOtherDrafts(){
  if(!activeView.current||executing.current||pending.current.has(identity)||askingPath.current||draftRef.current!==draft||!draft.error||draft.conflict)return;
  const removal=draft.clearOtherDraftsWithUndo();
  if(!removal){redraw(value=>value+1);return;}
  patch({});
  if(removal.count)offerUndo(removal,t('已清理其他本地审阅草稿'));
 }
 async function changeSource(file:string,path:string){
  if(!canEdit()||!Object.hasOwn(run.inputs,file))return;
  const values=draft.values;
  if(path===values.inputs[file])return;
  if(file in values.edits){
   askingPath.current=true;
   try{
    if(!await confirm({title:t('更换来源路径'),target:file,consequence:t('该文件的本地编辑将被丢弃。'),confirmLabel:t('更换来源路径')}))return;
   }finally{askingPath.current=false;}
   if(!canEdit()||draft.values!==values||epoch!==sourceEpoch.current)return;
  }
  const next={...values.edits};delete next[file];
  patch({inputs:{...values.inputs,[file]:path},edits:next});
  if(selected===file)resetInput();
 }
 async function readSnapshot(file:string){
  const current=()=>!!expectedSourceId&&currentSource(epoch)&&activeView.current&&reviewableRef.current&&Object.hasOwn(run.inputs,file)&&draft.values.inputs[file]===run.directory+'/simulation/'+file;
  if(!current())throw Error('Original input snapshot unavailable');
  const value=await runRequest<RunInputReceipt>('input',{run_id:run.id,name:file});
  if(!current())throw Error('Original input snapshot changed');
  return value;
 }
 async function open(name:string){
  const seq=++openSeq.current;
  const current=()=>seq===openSeq.current&&sourceEpoch.current===epoch&&currentSource(epoch)&&connectedRef.current&&activeView.current&&reviewableRef.current&&draft.values.inputs[name]===run.directory+'/simulation/'+name;
  if(!current()||!Object.hasOwn(run.inputs,name))return;
  if(!expectedSourceId&&(controlName||Array.isArray(local.snapshots)))return; // A real snapshot must stay on its registered service.
  setOpening({identity,sequence:seq});
  setSelected(name);setInputInfo(null);
  try{
   // Preserve the legacy generic preview for legacy records. A modern scoped
   // record must prove the bytes again before opening its text editor.
   let value=await (expectedSourceId?readSnapshot(name):runRequest<RunInputReceipt>('input',{run_id:run.id,name}));
   if(expectedSourceId&&Array.isArray(local.snapshots)){
    const asset=runInputAsset(local,name),checked=asset&&await verifyRunInputText(asset,value);
    value=checked?.status==='ready'?{...value,text:checked.text}:checked?.status==='binary'||checked?.status==='incomplete'?{...value,editable:false,text:undefined}:
     {...value,editable:false,text:undefined,reason:unavailableInput()};
   }
   if(current())setInputInfo({...value,draft,epoch,name});
  }catch(e){if(current()){setInputInfo({draft,epoch,name,reason:e instanceof Error?e.message:String(e)});onError(e);}}
  finally{if(mounted.current&&seq===openSeq.current)setOpening(null);}
 }
 function ownsReviewedChild(parent:Run,child?:Run,awaitingRevision=false){
  const latest=latestRun.current;
  return sameRunRecord(parent,latest)&&latest.studio_workflow_binding===undefined&&!isRetainedHistory(latest)&&!hasLaunchEvidence(latest)&&
   (latest.superseded_by?(latest.status==='cancelled'||isUnsubmitted(latest))&&
     (child?latest.superseded_by===child.id&&child.revision_of===parent.id:awaitingRevision):
    isUnsubmitted(latest)&&latest.action_revision===parent.action_revision);
 }
 async function execute(){
  if(!reviewableRef.current||pending.current.has(identity)||executing.current||askingPath.current||draft.conflict||!currentSource(epoch)||!activeView.current||
     latestRun.current.action_revision!==run.action_revision||draft.values!==valuesAtRender||!environment||!(seconds>=1)||!(gpu>=0))return;
  const transaction:ReviewExecution={draft,epoch,parent:run};executing.current=transaction;setWorking(true);
  const sameService=()=>mounted.current&&sourceEpoch.current===epoch&&connectedRef.current;
  const parentCurrent=()=>currentSource(epoch)&&executing.current===transaction&&ownsReviewedChild(run,transaction.child);
  // After dispatch, an exact child selection can receive its own receipt without navigating again.
  const current=()=>parentCurrent()||!!transaction.child&&sameService()&&
   pending.current.get(identity)?.prepared===transaction.child&&sameReviewedChild(transaction.child,latestRun.current);
  const currentObservation=(previous:RetainedRevision,record:Run)=>{
   if(!canObserveRevision(previous,record))return;
   const latest=latestRun.current;
   if(canObserveRevision(previous,latest)){
    const outcome=reviewOutcome(latest,previous.prepared);
    if((outcome==='confirmed'||latest.status==='unknown')&&!canObserveRevision({...previous,run:latest,outcome},record))return latest;
   }
   return record;
  };
  try{
   const parsed=JSON.parse(parameters);
   const sig=JSON.stringify([run.id,name,environment,gpu,seconds,inputs,parsed,edits]);
   if(keyRef.current.sig!==sig)keyRef.current={sig,key:crypto.randomUUID()};
   setStep(t('保存审阅后的输入'));
   const revised=await runRequest<Run>('revise',{run_id:run.id,...observedRunRevision(run.action_revision),spec:{name,environment_id:environment,gpu,max_seconds:seconds,inputs,parameters:parsed,idempotency_key:keyRef.current.key},edits});
   if(!currentSource(epoch)||executing.current!==transaction)return;
   if(typeof revised?.id!=='string'||!revised.id||revised.id===run.id||typeof revised.directory!=='string'||!revised.directory||
      revised.project_id!==run.project_id||revised.environment_id!==environment||revised.engine!==run.engine||
      // A lineage-bearing receipt must name this parent and a new snapshot directory.
      (revised.revision_of!==undefined&&
       (revised.revision_of!==run.id||revised.directory===run.directory))||
      revised.studio_workflow_binding!==undefined||isRetainedHistory(revised))
    throw Error(t('提交响应与当前输入版本不匹配，请核对原作业。'));
   transaction.child=revised;
   if(!parentCurrent())return;
   const finish=(record:Run,outcome:ReviewOutcome)=>{
    retainRevision({parent:run,prepared:revised,run:record,outcome});
    if(outcome==='confirmed'){draft.discard();if(activeView.current&&parentCurrent())onReplace(record);}
   };
   if(!activeView.current||!isUnsubmitted(revised)||readOnlyRevision(revised)){
    const outcome=reviewOutcome(revised);finish(revised,outcome);
    if(outcome==='confirmed')await onRefresh();
    return;
   }
   let revision:ReturnType<typeof observedRunRevision>;
   try{revision=observedRunRevision(revised.action_revision);}catch(error){finish(revised,'inspection');throw error;}
   const retained:RetainedRevision={parent:run,prepared:revised,run:revised,outcome:'submitting',epoch};
   retainRevision(retained);submittingRevision.current=retained;
   setStep(t('正在核对输入并提交…'));
   let submitted:Run;
   try{
    const receipt=await runRequest<Run>('submit',{run_id:revised.id,...revision});
    const observed=currentObservation(retained,receipt);
    if(!observed)throw Error(t('提交响应与当前输入版本不匹配，请核对原作业。'));
    submitted=observed;
   }catch(e){
    const latest=latestRun.current;
    let recovered=current()&&observedLocalSubmissionStatus(latest.status)&&canObserveRevision(retained,latest)?latest:undefined;
    if(!recovered&&current())retainRevision({...retained,run:{...revised,status:'unknown'},outcome:'uncertain'});
    if(!recovered){
     if(current()&&connectedRef.current)try{const observed=await runRequest<Run>('status',{run_id:revised.id});
      if(current())recovered=currentObservation(retained,observed);
     }catch{}
    }
    if(recovered&&current()){
     const outcome=reviewOutcome(recovered,revised);finish(recovered,outcome);
     if(outcome==='confirmed'){await onRefresh();return;}
    }
    throw e;
   }
   finally{if(submittingRevision.current===retained)submittingRevision.current=null;}
   const outcome=reviewOutcome(submitted,revised);
   if(current()){
    finish(submitted,outcome);
    await onRefresh();
   }else if(outcome==='confirmed'&&sameService()&&pending.current.get(identity)?.prepared===revised){
    // Navigation may finish first. Keep evidence on its own fence, not in the new view.
    retainRevision({parent:run,prepared:revised,run:submitted,outcome});draft.discard();
   }
  }catch(e){if(current()){onError(e);await onRefresh();}}
  finally{if(executing.current===transaction){executing.current=null;if(mounted.current&&draftRef.current===draft){setWorking(false);setStep('');}}}
 }
 async function readOriginal(id:string,receive:(record:Run)=>void|Promise<void>,owner=()=>true){
  if(!currentSource(epoch)||!activeView.current||!owner())return;
  try{
   const record=await runRequest<Run>('status',{run_id:id});
   if(currentSource(epoch)&&activeView.current&&owner()&&record.id===id)await receive(record);
  }catch(error){if(currentSource(epoch)&&activeView.current&&owner())onError(error);}
 }
 const openOriginal=(id:string)=>{void readOriginal(id,onReplace,()=>sameRunRecord(run,latestRun.current)&&
  latestRun.current.superseded_by===run.superseded_by&&latestRun.current.studio_workflow_binding===run.studio_workflow_binding);};
 const flight=executing.current;
 // The SAVE operation itself may retire the parent. Keep only that exact child's flight in view.
 const pendingExecution=working&&flight!==null&&flight.draft===draft&&flight.epoch===epoch&&connected&&ownsReviewedChild(flight.parent,flight.child,true);
 const retained=pending.current.get(identity);
 const viewingChild=(value:RetainedRevision)=>sameReviewedChild(value.prepared,latestRun.current);
 const viewingRevision=(value:RetainedRevision)=>viewingChild(value)||ownsReviewedChild(value.parent,value.prepared);
 const visiblePending=retained&&viewingRevision(retained)&&(!pendingExecution||retained.outcome!=='submitting')?retained:null;
 const hasCurrentChild=(value:RetainedRevision)=>connected&&viewingChild(value)&&canObserveRevision(value,run)&&
  (value.outcome!=='submitting'||observedLocalSubmissionStatus(run.status)||run.status==='unknown');
 useEffect(()=>{
  // Keep the latest exact child observation as the floor for delayed parent/child reads.
  if(currentSource(epoch)&&retained&&pending.current.get(identity)===retained&&retained.run!==run&&retained.outcome!=='submitting'&&hasCurrentChild(retained)){
   retainRevision({...retained,run,outcome:reviewOutcome(run,retained.outcome==='inspection'?undefined:retained.prepared)});
  }
 },[identity,retained,run,working,connected]);
 if(visiblePending){
  const observed=hasCurrentChild(visiblePending);
  const child=observed?run:visiblePending.run;
  const prepared=visiblePending.outcome==='inspection'?undefined:visiblePending.prepared;
  const retainedOutcome=visiblePending.outcome==='submitting'?'uncertain':visiblePending.outcome;
  const outcome=observed?reviewOutcome(run,prepared):retainedOutcome;
  const sourceVerified=observed||visiblePending.epoch===epoch;
  const submissionInFlight=()=>submittingRevision.current?.prepared===visiblePending.prepared&&submittingRevision.current?.epoch===epoch;
  const checkingSubmit=submissionInFlight();
  const awaitingReceipt=checkingSubmit&&visiblePending.outcome==='submitting'&&!observed;
  const needsCheck=(outcome==='uncertain'&&!awaitingReceipt)||(!sourceVerified&&(outcome==='rejected'||outcome==='inspection'));
  const currentRevision=()=>pending.current.get(identity)===visiblePending&&viewingRevision(visiblePending);
  const checkRevision=async (refresh=false)=>{
   if(!currentSource(epoch)||!activeView.current||executing.current||submissionInFlight()||checkingRevision.current===visiblePending||!currentRevision())return;
   checkingRevision.current=visiblePending;
   try{await readOriginal(child.id,async record=>{
    if(!canObserveRevision(visiblePending,record)||(observed&&!canObserveRevision({...visiblePending,run:child,outcome},record)))return;
    const next=reviewOutcome(record,prepared);
    retainRevision({...visiblePending,run:record,outcome:next});
    const newlyConfirmed=next==='confirmed'&&outcome!=='confirmed';
    if(newlyConfirmed&&sameRunRecord(visiblePending.parent,run)){draft.discard();onReplace(record);}
    if((refresh||newlyConfirmed)&&currentSource(epoch)&&activeView.current)await onRefresh();
   },()=>currentRevision()&&(!viewingChild(visiblePending)||latestRun.current===run));}
   finally{if(checkingRevision.current===visiblePending)checkingRevision.current=null;}
  };
  return <>{needsCheck&&<Notice severity="warning" action={<Button disabled={!connected||!viewActive||!!flight||checkingSubmit} onClick={()=>void checkRevision()}>{t('核对原记录')}</Button>}>
    {t(outcome==='uncertain'?'执行反馈中断；保留原修订任务，核对状态后再操作。':'运行状态待核对')}</Notice>}
   {awaitingReceipt&&<LoadingFeedback busy label={t('正在核对输入并提交…')}/>}
   {outcome==='rejected'&&<Notice severity="error">{t('本次执行未提交。请查看诊断详情。')}{child.execution_check?.message&&<pre className="report">{child.execution_check.message}</pre>}</Notice>}
   {outcome==='inspection'&&!needsCheck&&sameRunRecord(visiblePending.parent,run)&&isUnsubmitted(child)&&!readOnlyRevision(child)&&<Notice compact announce={false}>
    {t('此草稿已被审阅版本替换')}{' · '}{t('未提交')}</Notice>}
   <RunDetail conversationLink={conversationLink} sourceScope={draftScope} readOnly={!sourceVerified||outcome==='inspection'||(outcome==='uncertain'&&child.status!=='unknown')||readOnlyRevision(child)}
    connected={connected} viewActive={viewActive} run={child} onRefresh={()=>checkRevision(true)} onError={onError} onOpenWorkflow={onOpenWorkflow} workflowOrigin={workflowOrigin}
    onOpenRun={id=>{void readOriginal(id,onReplace,()=>sourceVerified&&currentRevision());}}/></>;
 }
 if(!pendingExecution&&!reviewable)return <RunDetail conversationLink={conversationLink} sourceScope={draftScope} readOnly={history||!!retained} connected={connected} viewActive={viewActive} run={run}
  onRefresh={onRefresh} onError={onError} onOpenWorkflow={onOpenWorkflow} workflowOrigin={workflowOrigin} onOpenRun={openOriginal}/>;
 return <div className="task-review page" data-testid="task-review">
  {conversationLink?.(run.id)}
  <div className="page-heading"><div><h1>{t('审阅计算参数')}</h1><p>{t(taskModule(run.engine))} · <code>{run.engine}</code></p></div><span className="tag">{t('待你审阅')}</span></div>
  <LoadingFeedback busy={working||opening?.identity===identity&&opening.sequence===openSeq.current} label={working?step||t('处理中…'):t('读取输入中…')}/>
  {(draft.dirty||draft.conflict||draft.error)&&<Notice severity={draft.conflict||draft.error?'warning':'info'} data-testid="run-review-draft" action={<>
   <button className="button" data-control="danger" disabled={working} data-testid="discard-run-review-draft" onClick={discardDraft}>{t('丢弃本地草稿')}</button>
   {draft.error&&!draft.conflict&&<><button className="button" disabled={working} onClick={()=>patch({})}>{t('重试保存草稿')}</button><button className="button" data-control="danger" disabled={working} onClick={clearOtherDrafts}>{t('清理其他本地审阅草稿')}</button></>}
  </>}>
   {t(draft.conflict?'原始记录已变化或本地草稿无法读取；旧草稿保留，未自动套用。':draft.error?'本地持久化失败；修改仅保留在当前界面会话，关闭界面前请重试保存。':'本地编辑草稿已保留，尚未提交；切换页面后可继续编辑。')}
   {draft.conflict&&draft.saved&&<Disclosure summary={t('查看原草稿')}><pre>{JSON.stringify(draft.saved.values,null,2)}</pre></Disclosure>}
  </Notice>}
  <section className="card"><h3><Tooltip content={t('任务草稿已准备。检查输入后，点击执行才会开始验证与计算。')}>{t('任务与资源')}</Tooltip></h3>
   <div className="form-row"><label>{t('计算名称')}<input disabled={working||draft.conflict} value={name} onChange={e=>patch({name:e.target.value})}/></label><label>{t('计算环境')}<select disabled={working||draft.conflict} value={environment} onChange={e=>patch({environment:e.target.value})}>{environments.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label></div>
   <div className="form-row">{magusCpu({...run,inputs,parameters:JSON.parse(parameters)})?<label>{t('计算设备')}<input readOnly value="CPU"/></label>:<label>GPU<input disabled={working||draft.conflict} type="number" min={0} value={gpu} onChange={e=>patch({gpu:Number(e.target.value)})}/></label>}<label>{t('时长上限 · s')}<input disabled={working||draft.conflict} type="number" min={1} value={seconds} onChange={e=>patch({seconds:Number(e.target.value)})}/></label></div>
   <h4>{t('科学参数')} {run.continuation_metadata?.parameter_scope==='inherited_unverified'&&<Tooltip content={t('这些值继承自父作业，需按当前实际输入复核；checkpoint 速度尚未检查。参数仍可编辑。')}><span className="tag">{t('继承值')}</span></Tooltip>}</h4>{controlName?<IndependentScientificReview run={local} invocation={{name:controlName}} owner={JSON.stringify([identity,baseline,draft.inputHashes,epoch])}
     connected={connected} sourceVerified={!!expectedSourceId} active={viewActive} disabled={working||draft.conflict||!reviewable}
     parameters={JSON.parse(parameters)} inputs={inputs} edits={edits} snapshotBoundEdits={draft.saved===null||Object.hasOwn(draft.saved,'inputHashes')} readSnapshot={readSnapshot} onField={stageField}
     stageText={(file,previous,next,update)=>connectedRef.current&&!!expectedSourceId&&stageText(file,previous,next,update)} onError={onError}/>:<ParameterFields fields={flattenParameters(JSON.parse(parameters))} parameters={JSON.parse(parameters)} disabled={working||draft.conflict} onError={onError} onChange={stageField}/>}
  </section>
  <section className="card"><h3><FileCode2 size={15}/><Tooltip content={t('默认使用草稿的不可变快照。可替换来源路径，或打开文本文件直接修改。')}>{t('实际输入文件')}</Tooltip></h3>
   {Object.entries(inputs).map(([file,path])=><div className="review-input" key={file}><button className="button" data-control="choice" aria-pressed={selected===file} disabled={working||!connected||!expectedSourceId&&(!!controlName||Array.isArray(local.snapshots))||!Object.hasOwn(run.inputs,file)||path!==run.directory+'/simulation/'+file} onClick={()=>void open(file)}>{file}{Object.hasOwn(edits,file)?' *':''}</button><input disabled={working||draft.conflict} value={path} aria-label={file} onChange={e=>void changeSource(file,e.target.value)}/></div>)}
   {selected&&<div className="review-source"><div className="toolbar"><span>{selected}</span><small className="mono">{inputReceipt?.sha256?.slice(0,16)}</small></div>
    {inputReceipt?.editable?<CodeEditor value={edits[selected]??inputReceipt.text??''} readOnly={working||draft.conflict} onChange={value=>{if(connectedRef.current)stageText(selected,edits[selected],value);}} language={/\.py$/.test(selected)?'python':/\.ya?ml$/.test(selected)?'yaml':'plaintext'} theme={theme}/>:<p className="muted">{inputReceipt?.reason||(opening?.identity===identity&&opening.sequence===openSeq.current?t('读取输入中…'):unavailableInput())}</p>}
   </div>}
  </section>
  <ActionBar className="review-execute" status={<><ShieldCheck size={17}/><span>{t('修改会生成新的输入快照；提交时检查实际输入和目标环境。')}</span></>}><Button variant="primary" data-testid="execute-reviewed" disabled={working||draft.conflict||!connected||!environment||!(seconds>=1)||!(gpu>=0)} onClick={()=>void execute()}><Play size={15}/>{working?step:t('确认并执行')}</Button></ActionBar>
  {run.validation.status==='failed'&&<Notice severity="error"><pre className="report">{run.validation.message}</pre></Notice>}
 </div>;
}
