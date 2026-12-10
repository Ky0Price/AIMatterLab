import {observedRunRevision,scientificRunPresentation} from '../../../contracts/compute/run-operation-receipt.mjs';
import Button from '../../ui/Button';
import ActionBar from '../../ui/ActionBar';
import StatusBadge from '../../ui/StatusBadge';
import Notice from '../../ui/Notice';
import {useConfirm} from '../../ui/ConfirmDialog';
import {useEffect,useRef,useState} from 'react';
import {Play,Sparkles} from 'lucide-react';
import {EmptyState,ErrorState,LoadingState} from '../../ui/States';
import {markOperationError,type OperationId} from '../../api/operation-diagnostics';
import {api} from '../../api/worker';
import {ObservedRead} from '../../api/observed-read.mjs';
import type {ClusterInputReceipt,ClusterNativeInputPatch,ClusterRun,ManagedRunReader} from '../../../contracts/dto/runs';
import type {ToolWorkflowRunLookup} from '../../../contracts/dto/tool-workflows';
import {parameterValue,setParameter} from '../../../contracts/workflows/task-fields.mjs';
import {ScientificParameterEditor,nativeParameterStatus,scientificBlockedFields} from '../../ui/ScientificParameterEditor';
import Disclosure from '../../ui/Disclosure';
import {editRunScience,projectRunScience,runScientificSource,updateLocalGpumdStepMirrors} from '../runs/run-scientific-snapshot.mjs';
import {assertClusterChild,assertNativeClusterChild,canCancelExplicitly,canPatchClusterOperand,canReviseIndependent,canSubmitIndependently,clusterActionIdentity,clusterLogSetting,clusterModuleConfigKey,clusterModuleConfigName,clusterModuleConfigPatch,clusterModuleConfigReason,clusterModuleKind,clusterModuleReference,clusterOperandCapability,clusterOperandPatch,clusterReviewFields,clusterScientificContext,clusterReviewValues,hasFrozenGraph,hasInstalledOwner,unverifiedClusterParser,validClusterLogCadence,verifyClusterInput,type ClusterReviewValues,type ClusterSnapshot} from './cluster-run-review';
import {getLanguage,languageText,t} from '../../ui/i18n';
import {EvidenceSelection,evidencePreSelection,type EvidenceLineRange} from '../conversations/EvidenceSelection';
import {executionNotStarted} from '../diagnostics/ui-diagnostics.mjs';
import ClusterResults from './ClusterResults';
import RunOrigin from '../runs/RunOrigin';
import RunTrackingNotice from '../runs/RunTrackingNotice';
import {ClusterObservationStatus,observationDelay,usePageVisibility} from './cluster-observation';
import './cluster.css';

type ClusterConnectionObservation=ClusterRun&{connection_action?:{kind:'authenticate_original_run';code:'needs_human_auth';runId:string}|null};
const terminalStatuses:readonly ClusterRun['status'][]=['succeeded','failed','cancelled'];
const cancellableStatuses:readonly ClusterRun['status'][]=['queued','running','unknown'];
const draftStatuses:readonly ClusterRun['status'][]=['draft','ready'];
const hasNoAutomaticObservation=(status:ClusterRun['status'])=>terminalStatuses.includes(status)||status==='tracking_interrupted';
// Keep uncertain submissions fenced even when the user leaves and reopens the record.
const unconfirmedSubmissions=new Map<string,{pending:boolean}>();

function hasSubmissionEvidence(run:ClusterRun){
 return run.submit_attempted===true||!!run.job_id||run.status==='tracking_interrupted'||cancellableStatuses.includes(run.status)||terminalStatuses.includes(run.status);
}

type SnapshotRead={key:string;status:string;receipt?:ClusterInputReceipt;text?:string};
const sameSnapshotOrigin=(left:Pick<ClusterSnapshot,'source'|'size'|'sha256'>|undefined,right:Pick<ClusterSnapshot,'source'|'size'|'sha256'>)=>
 !!left&&left.source===right.source&&left.size===right.size&&left.sha256===right.sha256;
const sameScalarRecord=(left:Record<string,unknown>,right:Record<string,unknown>)=>
 !!left&&!!right&&Object.keys(left).length===Object.keys(right).length&&Object.entries(left).every(([key,value])=>Object.hasOwn(right,key)&&right[key]===value);
const inputReadKey=(asset:ClusterSnapshot)=>JSON.stringify([asset.name,asset.source,asset.source_kind,asset.sha256,asset.size]);
const inputPath=(run:ClusterRun,asset:ClusterSnapshot)=>asset.source||run.directory+'/simulation/'+asset.name;
const reviewText=(zh:string,en:string)=>languageText(getLanguage()==='en',zh,en);
type RunConnectionAction='auth'|'update';
type RunObservationTarget={scope:string;workerGeneration:number;connected:boolean};
function runConnectionAction(error:unknown):RunConnectionAction|null{
 const detail=String(error);
 if(detail.includes('needs_worker_update'))return 'update';
 if(detail.includes('needs_human_auth'))return 'auth';
 return null;
}

async function readClusterRun(id:string,current:()=>boolean,expectedSourceId:string|undefined,inspect=false,readRun?:ManagedRunReader){
 if(!current())throw Error('cluster_source_changed');
 const result=readRun?await readRun<ClusterConnectionObservation>({kind:'cluster',operation:inspect?'inspect':'observation',runId:id}):inspect
  ? await api<ClusterConnectionObservation>('POST','/api/cluster/status',{run_id:id},undefined,expectedSourceId)
  : await api<ClusterConnectionObservation>('POST','/api/cluster/observation',{run_id:id},undefined,expectedSourceId).catch(async error=>{
   if(!current()||!/unknown route|not found|404|unsupported.*route/i.test(String(error)))throw error;
   const rows=await api<ClusterConnectionObservation[]>('GET','/api/cluster-runs',undefined,undefined,expectedSourceId);
   const prior=rows.find(row=>row.id===id);
   if(!prior)throw error;
   return prior;
  });
 if(!current())throw Error('cluster_source_changed');
 if(result?.id!==id)throw Error(t('作业服务返回的记录与所选作业不一致。'));
 return result;
}

export default function ClusterRunPage({id,conversationLink,sourceId='',workerGeneration=0,connected=true,visible=true,readOnly=false,readRun,onError,onAgent,onOpenConnections,onOpenWorkflow,historyGeneration}:{
 onOpenWorkflow?:(request:ToolWorkflowRunLookup)=>void;historyGeneration?:string;
 conversationLink?:(id:string)=>React.ReactNode;id:string;sourceId?:string;workerGeneration?:number;connected?:boolean;visible?:boolean;readOnly?:boolean;readRun?:ManagedRunReader;
 onError:(e:unknown)=>void;onAgent:(text:string)=>void;onOpenConnections?:(source:{runId:string})=>void;
}){
 const confirm=useConfirm(),askingAction=useRef(false);
 const source=sourceId||`generation:${workerGeneration}`;
 const expectedSourceId=/^[a-f0-9]{64}$/.test(sourceId)?sourceId:undefined;
 const scopeFor=(runId:string)=>JSON.stringify([source,runId,...(historyGeneration?[historyGeneration]:[])]);
 const origin=JSON.stringify([scopeFor(id),workerGeneration]);
 const [revision,setRevision]=useState<{origin:string;id:string}|null>(null);
 const activeId=revision?.origin===origin?revision.id:id,scope=scopeFor(activeId);
 const [record,setRecord]=useState<{scope:string;target:RunObservationTarget;value:ClusterRun;at:number;historyGeneration?:string}|null>(null);
 const [failedRead,setFailedRead]=useState<{scope:string;paused:boolean}|null>(null);
 const [connection,setConnection]=useState<{scope:string;action:RunConnectionAction|null}|null>(null);
 const [output,setOutput]=useState<{scope:string;text:string}|null>(null);
 const [failedLog,setFailedLog]=useState('');
 const [editor,setEditor]=useState<{target:RunObservationTarget;identity:string;authority:object;values:ClusterReviewValues;patch?:ClusterNativeInputPatch;sha256?:string;size?:number}|null>(null);
 const [sourceReads,setSourceReads]=useState<Record<string,SnapshotRead>>({});
 const savedSource=useRef<{scope:string;workerGeneration:number;reads:Record<string,{receipt:ClusterInputReceipt;text:string}>}|null>(null);
 const [operands,setOperands]=useState<{key:string;values:Record<string,string>}>({key:'',values:{}});
 const [nativeFeedback,setNativeFeedback]=useState<{target:RunObservationTarget;status:string;module?:boolean}|null>(null);
  const [activeSourcePreview,setActiveSourcePreview]=useState<string>();
  const moduleBuffer=useRef<typeof operands|null>(null);
 const [verifiedSave,setVerifiedSave]=useState<{scope:string;workerGeneration:number;revision:ClusterRun['action_revision'];name:string;sha256:string}|null>(null);
 const revisionAttempt=useRef({signature:'',key:''});
 const [logEvidenceRange,setLogEvidenceRange]=useState<EvidenceLineRange|null>(null);

 const currentRecord=record?.scope===scope?record:null,run=currentRecord?.value;
 const failure=failedRead?.scope===scope?failedRead:null;
 const connectionAction=connection?.scope===scope?connection.action:null;
 const log=output?.scope===scope?output.text:'';
 const canWrite=connected&&!readOnly&&!run?.migration_origin&&run?.status!=='tracking_interrupted';
 const authorizing=useRef({mode:readOnly});
 if(authorizing.current.mode!==readOnly)authorizing.current={mode:readOnly};
 const authority=authorizing.current;
 const writable=useRef(canWrite);writable.current=canWrite;
 const owner=useRef<RunObservationTarget>({scope,workerGeneration,connected}),mounted=useRef(false);
 if(owner.current.scope!==scope||owner.current.workerGeneration!==workerGeneration||owner.current.connected!==connected)owner.current={scope,workerGeneration,connected};
 const target=owner.current;
 const awaitingCurrent=!!currentRecord&&currentRecord.target!==target;
 const actionRevision=run?clusterActionIdentity(run):'';
 const draft=editor?.target===target&&editor.authority===authority&&editor.identity===actionRevision?editor:null;
 const buffered=useRef(false);
 const baseline=run?clusterReviewValues(run):null;
 const values=draft?.values??baseline;
 // An explicitly opened revision can precede the read-only record index.
 const originalReader=revision?.origin===origin&&canWrite&&expectedSourceId?undefined:readRun;
 const isFrozen=!!run&&(hasFrozenGraph(run)||!!run.managed_child||hasInstalledOwner(run));
 const activeDraft=!!run&&draftStatuses.includes(run.status)&&!run.superseded_by&&!hasSubmissionEvidence(run);
 const reviewable=!!run&&activeDraft&&canReviseIndependent(run);
 const latestAction=useRef({revision:actionRevision,visible,draft,awaitingCurrent,run});
 latestAction.current={revision:actionRevision,visible,draft,awaitingCurrent,run};
 const current=()=>mounted.current&&owner.current===target&&connected;
 const shown=usePageVisibility(),watching=visible&&shown,watch=useRef({watching});
 if(watch.current.watching!==watching)watch.current={watching};
 const inspection=useRef<typeof target|null>(null),operation=useRef<typeof target|null>(null);
 const [checking,setChecking]=useState<typeof target|null>(null);
 const [operationLabel,setOperationLabel]=useState<{target:typeof target;text:string}|null>(null);
 const readEpoch=useRef(0),[readCycle,setReadCycle]=useState(0);
 const inspecting=checking===target,busy=operationLabel?.target===target;
 function prioritizeExplicitRead(){setReadCycle(++readEpoch.current);}

 function accept(next:ClusterConnectionObservation,forScope=scope,explicitStatus=false){
  const attempt=unconfirmedSubmissions.get(forScope);
  // A periodic ready snapshot cannot tell the user what happened to the previous request.
  if(attempt&&!attempt.pending&&(hasSubmissionEvidence(next)||explicitStatus&&draftStatuses.includes(next.status)))unconfirmedSubmissions.delete(forScope);
  setRecord({scope:forScope,target,value:next,at:Date.now(),historyGeneration});
  setFailedRead(null);
  if(next.connection_action?.kind==='authenticate_original_run'&&next.connection_action.code==='needs_human_auth'&&next.connection_action.runId===next.id){
   setConnection({scope:forScope,action:'auth'});
  }else if(next.connection_action===null){
   setConnection({scope:forScope,action:null});
  }
  setEditor(previous=>previous?.target===target&&previous.authority===authority&&previous.identity===clusterActionIdentity(next)?previous:null);
 }
 function reportReadFailure(error:unknown,paused=false){
  setFailedRead({scope,paused});
  const action=runConnectionAction(error);
  if(action)setConnection({scope,action});
 }
 function reportActionError(error:unknown,edgeId:OperationId){
  const action=runConnectionAction(error),diagnostic=markOperationError(edgeId,error);
  if(action)setConnection({scope,action});
  else onError(diagnostic);
 }

 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;inspection.current=null;operation.current=null;};},[]);
 useEffect(()=>{setLogEvidenceRange(null);},[scope]);
 useEffect(()=>{
  if(!connected||!watching||busy||inspecting||!awaitingCurrent&&run&&hasNoAutomaticObservation(run.status))return;
  const visibility=watch.current,epoch=readEpoch.current;
  const active=()=>current()&&authorizing.current===authority&&watch.current===visibility&&readEpoch.current===epoch&&inspection.current!==target&&operation.current!==target;
  let accepted:ClusterConnectionObservation|null=null,seenFailures=0;
  const reader=new ObservedRead(()=>readClusterRun(activeId,active,expectedSourceId,false,originalReader),state=>{
   if(!active())return;
   if(state.value&&state.value!==accepted){
    accepted=state.value;
    seenFailures=0;
    accept(state.value);
    if(hasNoAutomaticObservation(state.value.status))reader.setConnected(false);
   }
   if(state.error&&state.failures>seenFailures){
    seenFailures=state.failures;
    reportReadFailure(state.error,state.paused);
   }
  },{delay:observationDelay});
  reader.setConnected(true);
  return()=>reader.dispose();
 },[scope,workerGeneration,connected,readOnly,watching,busy,inspecting,readCycle]);

 async function inspect(withLogs:boolean){
  if(!current()||inspection.current===target||operation.current===target)return;
  prioritizeExplicitRead();
  inspection.current=target;
  setChecking(target);
  const active=()=>current()&&authorizing.current===authority&&inspection.current===target;
  try{
   const inspectScheduler=withLogs&&run?.status!=='tracking_interrupted';
   const selectedReader=originalReader;
   const next=await readClusterRun(activeId,active,expectedSourceId,inspectScheduler,selectedReader);
   if(!active())return;
   accept(next,scope,inspectScheduler);
   if(withLogs&&next.job_id){
    try{
     const data=selectedReader?await selectedReader<{text:string}>({kind:'cluster',operation:'log',runId:activeId}):
      await api<{text:string}>('POST','/api/cluster/log',{run_id:activeId},undefined,expectedSourceId);
     if(!active())return;
     if(typeof data?.text!=='string')throw Error('invalid_cluster_log');
     setOutput({scope,text:data.text});
     setFailedLog('');
    }catch(error){
     if(!active())return;
     setFailedLog(scope);
     const action=runConnectionAction(error);
     if(action)setConnection({scope,action});
    }
   }
  }catch(error){if(active())reportReadFailure(error);}
  finally{if(inspection.current===target){inspection.current=null;setChecking(null);}}
 }

 async function perform(edgeId:OperationId,label:string,action:()=>Promise<ClusterRun>,revising=false){
  if(!current()||authorizing.current!==authority||!writable.current||operation.current===target||askingAction.current)return;
  const attempt=edgeId==='run.cluster-submit'?{pending:true}:null;
  if(attempt){
   if(unconfirmedSubmissions.has(scope))return;
   unconfirmedSubmissions.set(scope,attempt);
  }
  prioritizeExplicitRead();
  inspection.current=null;
  setChecking(null);
  operation.current=target;
  setOperationLabel({target,text:label});
  if(!revising)setConnection({scope,action:null});
  try{
   const next=await action();
   if(!next?.id||!revising&&next.id!==activeId)throw Error(t('作业服务返回的记录与所选作业不一致。'));
   if(attempt&&hasSubmissionEvidence(next))unconfirmedSubmissions.delete(scope);
   if(!current()||authorizing.current!==authority)return;
   if(revising){
     if(!writable.current||!latestAction.current.visible||latestAction.current.revision!==actionRevision)return;
     setRevision({origin,id:next.id});
    }
   accept(next,scopeFor(next.id));
  }catch(error){
   if(attempt&&executionNotStarted(error))unconfirmedSubmissions.delete(scope);
   if(current()&&authorizing.current===authority){
     if(revising&&String(error).includes('cluster_native_revision_unsupported')){
      setNativeFeedback({target,status:'unsupported',module:draft?.patch?.kind===clusterModuleKind});
      setEditor(previous=>previous?.target===target&&previous.authority===authority&&previous.identity===actionRevision&&previous.patch?
        (previous.patch.kind===clusterModuleKind?null:{target,identity:actionRevision,authority,
       values:{...previous.values,parameters:fields.filter(field=>field.reference_only&&parameterValue(previous.values.parameters,field.key)!==parameterValue(baseline?.parameters??{},field.key)).reduce((result,field)=>setParameter(result,field.key,
        parameterValue(baseline?.parameters??{},field.key)),previous.values.parameters)}}):previous);
      setOperands({key:'',values:{}});
     }
     else if(revising&&['cluster_revision_input_mismatch','cluster_revision_readback_mismatch','cluster_revision_receipt_mismatch'].some(code=>String(error).includes(code))){
       setNativeFeedback({target,status:'readback_mismatch',module:draft?.patch?.kind===clusterModuleKind});
       reportActionError(error,edgeId);
      }else reportActionError(error,edgeId);
    }
  }finally{
   if(attempt)attempt.pending=false;
   if(operation.current===target){operation.current=null;setOperationLabel(null);}
  }
 }
 async function requestAction(kind:'submit'|'cancel'){
  const submitting=kind==='submit';
  const canContinue=()=>current()&&authorizing.current===authority&&writable.current&&latestAction.current.visible&&latestAction.current.revision===actionRevision&&operation.current!==target&&
   !latestAction.current.awaitingCurrent&&!!latestAction.current.run&&
    (submitting?canSubmitIndependently(latestAction.current.run)&&!latestAction.current.draft&&!buffered.current&&!unconfirmedSubmissions.has(scope):canCancelExplicitly(latestAction.current.run));
  const statuses=submitting?draftStatuses:cancellableStatuses;
  if(!run||submitting&&(run.superseded_by||hasSubmissionEvidence(run))||!statuses.includes(run.status)||askingAction.current||!canContinue())return;
  const queue=run.queue_target_snapshot?.queue||run.resources?.queue;
  const location=[run.name,run.cluster_id,submitting?queue:run.job_id].filter(Boolean).join(' · ');
  askingAction.current=true;
  try{
   if(!await confirm(submitting?{title:t('提交到集群'),target:location,
    consequence:t('作业服务将上传输入快照并把此脚本提交给集群调度器。'),confirmLabel:t('提交作业'),tone:'danger',testId:'confirm-cluster-run-submit'}:{
    title:t('取消集群作业'),target:location,
    consequence:t('作业服务将核对原作业身份，再尝试向集群调度器发送取消请求。已写入的产物保留。'),confirmLabel:t('取消作业'),tone:'danger',testId:'confirm-cluster-run-cancel'}))return;
  }finally{askingAction.current=false;}
  if(!canContinue())return;
  const endpoint=submitting?'/api/cluster/submit':'/api/cluster/cancel';
  await perform(submitting?'run.cluster-submit':'run.cluster-cancel',t(submitting?'正在提交到集群…':'正在取消并核对作业…'),async()=>{
    const live=()=>current()&&authorizing.current===authority&&writable.current&&latestAction.current.visible&&latestAction.current.revision===actionRevision&&operation.current===target;
    let fresh:ClusterRun;
    // This is a record read, not a scheduler inspection. A confirm dialog can
    // outlive the last poll; never send a mutation for a changed observation.
    try{fresh=await readClusterRun(activeId,live,expectedSourceId,false,expectedSourceId?undefined:originalReader);}
    catch(error){if(submitting)unconfirmedSubmissions.delete(scope);throw error;}
    if(!live()||clusterActionIdentity(fresh)!==actionRevision||
       !(submitting?canSubmitIndependently(fresh):canCancelExplicitly(fresh))){
     if(submitting)unconfirmedSubmissions.delete(scope);
     throw Error(t('原作业记录已变化，请核对后再操作。'));
    }
    return api<ClusterRun>('POST',endpoint,{run_id:activeId,...observedRunRevision(fresh.action_revision)},undefined,expectedSourceId);
   });
 }
 function revise(){
  if(!run||!draft||!editableNow()||latestAction.current.draft!==draft||buffered.current)return;
  void perform('run.cluster-revise',t('正在保存修订…'),async()=>{
   const modulePatch=draft.patch?.kind===clusterModuleKind;
    const changes:Partial<ClusterReviewValues>&{idempotency_key?:string;input_patch?:ClusterNativeInputPatch}={
     ...!modulePatch&&draft.values,...draft.patch&&{input_patch:draft.patch},
    };
    if(!modulePatch&&typeof draft.values.name!=='string')throw Error(t('无法确认作业名称。'));
     if(draft.patch&&!stagedSourceMatches)throw Error('cluster_native_revision_unavailable');
    const expected=observedRunRevision(run.action_revision);
    const signature=JSON.stringify([scope,workerGeneration,actionRevision,changes]);
     // Keep a retry on its exact request; never replay it automatically.
    if(expected.expected_revision!==undefined&&revisionAttempt.current.signature!==signature)
      revisionAttempt.current={signature,key:crypto.randomUUID()};
    if(expected.expected_revision!==undefined&&revisionAttempt.current.key)changes.idempotency_key=revisionAttempt.current.key;
    const live=()=>current()&&authorizing.current===authority&&writable.current&&latestAction.current.visible&&latestAction.current.revision===actionRevision&&operation.current===target;
    const fresh=await readClusterRun(activeId,live,expectedSourceId,false,expectedSourceId?undefined:originalReader);
     if(!live()||clusterActionIdentity(fresh)!==actionRevision||!canReviseIndependent(fresh))throw Error(t('原作业记录已变化，请核对后再操作。'));
     const reply=await api<ClusterRun>('POST','/api/cluster/revise',{run_id:activeId,...expected,changes},undefined,expectedSourceId);
    if(!live())throw Error('cluster_source_changed');
    assertClusterChild(run,reply);
    // A writable selected-workspace view is already matched to the foreground
     // worker; its read-only record index may not know this just-created ID.
     const checked=await readClusterRun(reply.id,live,expectedSourceId);
    if(!live())throw Error('cluster_source_changed');
    assertClusterChild(run,checked);
    if(clusterActionIdentity(reply)!==clusterActionIdentity(checked)||checked.name!==draft.values.name||checked.engine!==run.engine||
        JSON.stringify(checked.parameters??{})!==JSON.stringify(draft.values.parameters)||
         (Object.hasOwn(checked,'user_max_seconds')?checked.user_max_seconds!==draft.values.max_seconds:
          draft.values.max_seconds!==null&&checked.max_seconds!==draft.values.max_seconds))throw Error('cluster_revision_readback_mismatch');
    if(draft.patch){
     assertNativeClusterChild(run,checked,draft.patch.name);
      if(modulePatch&&(!sameScalarRecord(run.resources,checked.resources)||JSON.stringify(checked.command)!==JSON.stringify(run.command)))throw Error('cluster_revision_input_mismatch');
      const asset=checked.snapshots.find(item=>item.name===draft.patch?.name);
      const previousAsset=run.snapshots.find(item=>item.name===draft.patch?.name);
     if(!asset||!previousAsset||typeof asset.source!=='string'||asset.source===previousAsset.source||asset.source_kind!=='local'||
         asset.sha256!==draft.sha256||asset.size!==draft.size||asset.native_revision?.parent_run_id!==run.id||
        asset.native_revision.parent_sha256!==draft.patch.sha256||
         !sameSnapshotOrigin(asset.native_revision.origin,previousAsset.native_revision?.origin??previousAsset))throw Error('cluster_revision_input_mismatch');
     const reads:NonNullable<typeof savedSource.current>['reads']=Object.create(null);
      if(draft.patch.kind===clusterModuleKind){
       const main=checked.snapshots.find(item=>item.name==='run.in');
       if(!main||main.sha256!==draft.patch.run_in.sha256)throw Error('cluster_revision_input_mismatch');
       const controlReceipt=await api<ClusterInputReceipt>('POST','/api/cluster/input',{run_id:checked.id,name:main.name},undefined,expectedSourceId);
       if(!live())throw Error('cluster_source_changed');
       const controlVerified=await verifyClusterInput(checked,main,controlReceipt);
       if(controlVerified.status!=='ready'||controlReceipt.run_id!==checked.id||controlReceipt.action_revision!==checked.action_revision||controlReceipt.preview_available!==true)
        throw Error('cluster_revision_input_mismatch');
       reads[main.name]={receipt:controlReceipt,text:controlVerified.text};
       if(!live())throw Error('cluster_source_changed');
      }
      const receipt=await api<ClusterInputReceipt>('POST','/api/cluster/input',{run_id:checked.id,name:asset.name},undefined,expectedSourceId);
     const verified=await verifyClusterInput(checked,asset,receipt);
     if(!live())throw Error('cluster_source_changed');
     if(verified.status!=='ready'||receipt.run_id!==checked.id||receipt.action_revision!==checked.action_revision||
         modulePatch&&receipt.preview_available!==true)throw Error('cluster_revision_input_mismatch');
     reads[asset.name]={receipt,text:verified.text};
      savedSource.current={scope:scopeFor(checked.id),workerGeneration,reads};
      setVerifiedSave({scope:scopeFor(checked.id),workerGeneration,revision:checked.action_revision,name:asset.name,sha256:asset.sha256});
    }
    return checked;
  },true);
 }

 function editableNow(){
   return current()&&authorizing.current===authority&&writable.current&&reviewable&&latestAction.current.visible&&!latestAction.current.awaitingCurrent&&
    latestAction.current.revision===actionRevision&&!askingAction.current&&operation.current!==target&&!unconfirmedSubmissions.has(scope);
  }
  function stage(change:(value:ClusterReviewValues)=>ClusterReviewValues){
   if(!run||!editableNow()||(moduleBuffer.current&&buffered.current)||latestAction.current.draft?.patch?.kind===clusterModuleKind)return;
   setEditor(previous=>{
    const prior=previous?.target===target&&previous.authority===authority&&previous.identity===actionRevision?previous:{target,identity:actionRevision,authority,values:clusterReviewValues(run)};
    return {...prior,values:change(prior.values)};
   });
  }
  const readScope=JSON.stringify([scope,workerGeneration,run?.action_revision,canWrite,visible,run?.migration_origin,run?.engine,
    run?.superseded_by,run?.cluster?.version,run?.queue_target_snapshot?.id,isFrozen]);
  const readIdentity=JSON.stringify([readScope,run?.snapshots]);
  const readAccess=useRef({readIdentity,readOnly,visible,awaitingCurrent});
  const readTickets=useRef(new Map<string,symbol>());
   const operandSequence=useRef(0);
  readAccess.current={readIdentity,readOnly,visible,awaitingCurrent};
  const toolContext=run?clusterScientificContext(run):undefined;
  const parserUnverified=toolContext?.sourceRevision===unverifiedClusterParser&&!isFrozen&&!run?.preset_overlay;
  const control=run&&runScientificSource(run.engine,parserUnverified?undefined:toolContext);
  const matchingControl=control?run?.snapshots?.filter(asset=>asset.name===control):undefined;
  const controlAsset=matchingControl?.length===1?matchingControl[0]:undefined;
  const readKey=(asset:ClusterSnapshot)=>JSON.stringify([readScope,inputReadKey(asset),
    asset.name===clusterModuleConfigName&&run?.engine==='gpumd.sampling'?actionRevision:null]);
  const readOf=(asset:ClusterSnapshot):SnapshotRead|undefined=>{
    const key=readKey(asset),result=sourceReads[asset.name];
    if(result?.key===key)return result;
    const saved=savedSource.current;
    const cached=saved?.scope===scope&&saved.workerGeneration===workerGeneration&&Object.hasOwn(saved.reads,asset.name)?saved.reads[asset.name]:undefined;
    if(cached&&cached.receipt.action_revision===run?.action_revision&&cached.receipt.sha256===asset.sha256&&cached.receipt.size===asset.size&&canWrite)
     return {key,status:'ready',...cached};
   };
  async function loadSnapshot(asset:ClusterSnapshot){
   if(!run||!current()||latestAction.current.revision!==actionRevision||authorizing.current!==authority||!expectedSourceId||latestAction.current.awaitingCurrent||run.migration_origin||(readOnly&&!!readRun)||!latestAction.current.visible)return;
   const key=readKey(asset),access=readAccess.current,ticket=Symbol();
   readTickets.current.set(asset.name,ticket);
   const live=()=>readTickets.current.get(asset.name)===ticket&&current()&&authorizing.current===authority&&readAccess.current.readIdentity===access.readIdentity&&readAccess.current.readOnly===access.readOnly&&
    readAccess.current.visible&&!readAccess.current.awaitingCurrent&&
     (asset.name!==clusterModuleConfigName||latestAction.current.revision===actionRevision);
   setSourceReads(prev=>({...prev,[asset.name]:{key,status:'loading'}}));
   try{
    const receipt=await api<ClusterInputReceipt>('POST','/api/cluster/input',{run_id:run.id,name:asset.name},undefined,expectedSourceId);
    const checked=await verifyClusterInput(run,asset,receipt);
    if(live())setSourceReads(prev=>({...prev,[asset.name]:checked.status==='ready'?{key,status:checked.status,receipt,text:checked.text}:{key,status:checked.status}}));
   }catch(error){if(live())setSourceReads(prev=>({...prev,[asset.name]:{key,status:/not authorized|permission denied/i.test(String(error))?'denied':'unavailable'}}));}
  }
  const sameRead=controlAsset?readOf(controlAsset):undefined;
   const controlPending=!!controlAsset&&!!expectedSourceId&&visible&&connected&&!run?.migration_origin&&!(readOnly&&readRun)&&!sameRead;
  useEffect(()=>{
   if(controlAsset&&visible&&connected&&!awaitingCurrent&&expectedSourceId&&(!sameRead||sameRead.status==='loading'))void loadSnapshot(controlAsset);
  },[readIdentity,controlAsset&&inputReadKey(controlAsset),expectedSourceId,visible,connected,awaitingCurrent,readOnly]);
  const observed=<ClusterObservationStatus connected={connected} observedAt={currentRecord?.at} error={!!failure} paused={failure?.paused} awaitingCurrent={awaitingCurrent}/>;
 const recovery=connectionAction&&<Notice compact severity="warning">
  <p>{t(connectionAction==='update'?'此连接方式需要按原来源更新作业服务；不会自动更新或改用其它连接。':run?'需要人工认证；请打开私有认证界面，现有作业不会重提。':'需要核对原作业连接；作业状态仍未确认，不会重新提交。')}</p>
  {onOpenConnections&&<Button  onClick={()=>onOpenConnections({runId:activeId})}>{t('核对原作业连接')}</Button>}
 </Notice>;
 if(!run||!values||!baseline){
   moduleBuffer.current=null;
   return <div className="page">
  {(!connected||!failure)&&observed}
  <LoadingState busy={connected&&!failure&&!connectionAction} label={t('读取任务中…')}/>
  {connected&&failure&&<ErrorState title="读取作业记录失败。" data-testid="cluster-observation-status" data-stale={false} retained={failure.paused?t('自动同步已暂停'):undefined} action={<Button disabled={inspecting} onClick={()=>void inspect(false)}>{t('重试')}</Button>}/>}
  {recovery}
 </div>;
  }
 const logReadFailed=failedLog===scope;
 const submissionUnconfirmed=unconfirmedSubmissions.has(scope);
 const workflowBinding=run.studio_workflow_binding;
 const workflowLookup:ToolWorkflowRunLookup|undefined=workflowBinding?.schema_version===2&&expectedSourceId&&!run.migration_origin&&currentRecord?.target.workerGeneration===workerGeneration&&currentRecord.historyGeneration===historyGeneration?
  {run_id:run.id,kind:'cluster',origin:{sourceId:expectedSourceId,...(historyGeneration?{generation:historyGeneration}:{})},binding:workflowBinding}:undefined;
 const verifyJobAndLogs=<Button disabled={!connected||inspecting||busy} onClick={()=>void inspect(true)}>{t(run.status==='tracking_interrupted'?'读取原作业与日志':'核对作业与日志')}</Button>;
 // Older receipts can record a node check result without a separate scientific result.
 const science=scientificRunPresentation(run);
 const targetValidation=Object.hasOwn(run,'compute_node_validation')?run.compute_node_validation:run.scientific_validation;
 const disabled=!canWrite||!visible||!reviewable||busy||awaitingCurrent||submissionUnconfirmed;
 const mounts=(run.snapshots??[]).map(asset=>{
  const key=asset.name,mapping=Object.hasOwn(values.remote_inputs,key)?values.remote_inputs:values.inputs;
  const original=(Object.hasOwn(baseline.remote_inputs,key)?baseline.remote_inputs:baseline.inputs)[key];
  return {name:key,path:mapping[key]===original?inputPath(run,asset):mapping[key]};
 });
 const controlPath=mounts.find(input=>input.name===control)?.path;
 const redirected=!!controlAsset&&controlPath!==inputPath(run,controlAsset);
 const inputReadable=connected&&visible&&!awaitingCurrent&&!run.migration_origin&&!(readOnly&&readRun);
 const readySource=controlAsset&&sameRead?.status==='ready'&&sameRead.text!==undefined&&!redirected&&inputReadable?
  {name:controlAsset.name,sha256:controlAsset.sha256,size:controlAsset.size,id:sameRead.key,etag:controlAsset.sha256,
   path:inputPath(run,controlAsset),text:sameRead.text}:undefined;
 const inputMapUnchanged=!Object.keys(baseline.inputs).some(key=>values.inputs[key]!==baseline.inputs[key])&&
   !Object.keys(baseline.remote_inputs).some(key=>values.remote_inputs[key]!==baseline.remote_inputs[key]);
  const queueUnchanged=values.resources.queue===baseline.resources.queue&&values.resources.account===baseline.resources.account;
  const nativeCapability=expectedSourceId&&readySource&&!readOnly&&inputMapUnchanged&&queueUnchanged&&
  !(nativeFeedback?.target===target&&!nativeFeedback.module&&nativeFeedback.status==='unsupported')?clusterOperandCapability(run,sameRead?.receipt):undefined;
 const reviewFields=clusterReviewFields(values.parameters);
 const {projection,fields,bindings}=projectRunScience({engine:run.engine,context:toolContext,parameters:draft?.patch?baseline.parameters:values.parameters,
  fields:run.engine?.startsWith('pydyn.')?reviewFields.map(({unit:_inferred,...field})=>field):reviewFields,inputs:mounts,source:readySource,readOnly:disabled||!nativeCapability||!!draft?.patch,
  localGpumdMirrors:!!control&&!parserUnverified,allowNative:binding=>!!nativeCapability&&canPatchClusterOperand(binding,nativeCapability)});
 const operandKey=readySource?JSON.stringify([readySource.id,actionRevision]):'';
  // This second immutable source attaches to the existing config slot, not
  // to the primary run.in editor or to a caller-selected path.
  const moduleRef=clusterModuleReference(run,inputReadable&&sameRead?.status==='ready'?sameRead.text:undefined);
  const moduleMount=moduleRef?.reason??(moduleRef&&clusterModuleConfigReason(moduleRef.name,mounts));
  const moduleAsset=moduleMount==='incomplete'?run.snapshots.find(item=>item.name===clusterModuleConfigName):undefined;
  const modulePath=moduleAsset?inputPath(run,moduleAsset):undefined;
  const moduleRedirected=redirected||!!moduleAsset&&mounts.find(mount=>mount.name===moduleAsset.name)?.path!==modulePath;
  const moduleRead=moduleAsset?readOf(moduleAsset):undefined;
  const moduleText=moduleRead?.status==='ready'&&!moduleRedirected&&inputReadable?moduleRead.text:undefined;
  const setting=moduleText!==undefined?clusterLogSetting(moduleText):undefined;
  const moduleEntry=setting&&'line' in setting?setting:undefined;
  const moduleProof=expectedSourceId&&readySource&&!readOnly&&inputMapUnchanged&&queueUnchanged&&moduleRef&&controlAsset&&moduleAsset&&moduleEntry&&
    !(nativeFeedback?.target===target&&nativeFeedback.module&&nativeFeedback.status==='unsupported')?
     clusterModuleConfigPatch(run,controlAsset,sameRead?.receipt,moduleAsset,moduleRead?.receipt,moduleRef,moduleEntry):undefined;
  const moduleStaged=draft?.patch?.kind===clusterModuleKind;
  const moduleEditKey=moduleProof&&moduleRead&&(!draft||moduleStaged)?JSON.stringify([clusterModuleKind,moduleRead.key]):undefined;
  const moduleReason=moduleRedirected?'redirected':moduleMount!=='incomplete'?moduleMount:
   setting&&'reason' in setting?setting.reason:moduleRead?.status??'incomplete';
  const stagedSourceMatches=draft?.patch?.kind===clusterModuleKind?
   !!moduleProof&&moduleProof.sha256===draft.patch.sha256&&moduleProof.line===draft.patch.line&&moduleProof.old===draft.patch.old&&
    moduleProof.run_in.line===draft.patch.run_in.line&&moduleProof.run_in.sha256===draft.patch.run_in.sha256:
   !!draft?.patch&&nativeCapability===(draft.patch.schema??1)&&readySource?.sha256===draft.patch.sha256;
 const moduleValue=moduleEditKey&&operands.key===moduleEditKey?operands.values[clusterModuleConfigKey]??'':'';
  const moduleValueValid=validClusterLogCadence(moduleValue.trim());
   moduleBuffer.current=operands.key===moduleEditKey?operands:null;
  buffered.current=(operands.key===operandKey||operands.key===moduleEditKey)&&Object.values(operands.values).some(value=>value.trim().length>0)&&!draft?.patch;
 const saved=inputReadable&&verifiedSave?.scope===scope&&verifiedSave.workerGeneration===workerGeneration&&verifiedSave.revision===run.action_revision&&
  run.snapshots?.some(asset=>asset.name===verifiedSave.name&&asset.sha256===verifiedSave.sha256);
 async function stageModuleConfig(){
   const nextValue=moduleValue.trim();
   if(!run||!editableNow()||latestAction.current.draft||!moduleProof||!moduleAsset||!moduleEntry||!controlAsset||!moduleValueValid||
      moduleText===undefined||!moduleEditKey||moduleBuffer.current!==operands)return;
   if(Number(nextValue)===Number(moduleEntry.old)){
    moduleBuffer.current=null;
    setOperands({key:'',values:{}});
     setNativeFeedback({target,status:'unchanged',module:true});
     return;
   }
   const sequence=++operandSequence.current, configTicket=readTickets.current.get(moduleAsset.name), controlTicket=readTickets.current.get(controlAsset.name);
   const bytes=new TextEncoder().encode(moduleText.slice(0,moduleEntry.start)+nextValue+moduleText.slice(moduleEntry.end));
   if(bytes.length>2*1024*1024){setNativeFeedback({target,status:'invalid_value',module:true});return;}
   const stillCurrent=()=>editableNow()&&!latestAction.current.draft&&moduleBuffer.current===operands&&sequence===operandSequence.current&&
    readTickets.current.get(moduleAsset.name)===configTicket&&readTickets.current.get(controlAsset.name)===controlTicket;
   try{
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
    if(!stillCurrent())return;
    moduleBuffer.current=null;
    setEditor({target,identity:actionRevision,authority,values:clusterReviewValues(run),patch:{...moduleProof,value:nextValue},sha256,size:bytes.length});
    setOperands({key:'',values:{}});
    setNativeFeedback(null);
   }catch{if(stillCurrent())setNativeFeedback({target,status:'invalid_value',module:true});}
  }
  async function stageOperand(key:string,value:string){
  if(!editableNow()||!run||!values||!baseline||!readySource||!controlAsset||!nativeCapability||!bindings.has(key)||(moduleBuffer.current&&buffered.current))return;
  const access=latestAction.current.draft, binding=bindings.get(key),sequence=++operandSequence.current;
  const sourceTicket=readTickets.current.get(controlAsset.name);
  if(access?.patch)return;
  try{
   const next=editRunScience(readySource.text,bindings,key,value);
   if(next===readySource.text){setOperands({key:'',values:{}});setNativeFeedback({target,status:'unchanged'});return;}
   const patch=clusterOperandPatch(controlAsset,binding,value,nativeCapability);
   const bytes=new TextEncoder().encode(next);
   const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
   if(!editableNow()||latestAction.current.draft!==access||sequence!==operandSequence.current||readTickets.current.get(controlAsset.name)!==sourceTicket)return;
   if(latestAction.current.draft?.patch)return;
   const originalParameters=baseline.parameters;
   const parameters=updateLocalGpumdStepMirrors(run.engine,originalParameters,next,binding,projection);
   const nextParameters=fields.filter(field=>field.reference_only&&parameterValue(parameters,field.key)!==parameterValue(originalParameters,field.key)).reduce((result,field)=>setParameter(result,field.key,
    parameterValue(parameters,field.key)),values.parameters);
   setEditor({target,identity:actionRevision,authority,values:{...values,parameters:nextParameters},patch,sha256,size:bytes.length});
   setOperands({key:'',values:{}});
   setNativeFeedback(null);
  }catch{if(editableNow())setNativeFeedback({target,status:'invalid_value'});}
 }
 const moduleLabel=moduleRef?reviewText('OPES 日志间隔','OPES log interval')+' · '+clusterModuleConfigKey:'';
  const modulePreviewKey=moduleAsset&&readKey(moduleAsset);
  const previewOpen=moduleText!==undefined&&!!modulePreviewKey&&activeSourcePreview===modulePreviewKey;
  const moduleUnit=moduleEntry?reviewText('OPES 求值步','OPES evaluation steps'):'';
  const feedback=nativeFeedback?.target===target?nativeFeedback:undefined;
  // Staged changes and explicit rejections already have their own status below.
  const moduleEditStatus=moduleEntry&&(!moduleProof||draft&&!moduleStaged)&&
   (!reviewable||readOnly||run.cancellation?nativeParameterStatus('read_only'):
    draft&&!moduleStaged?!draft.patch&&t('保存或放弃后可修改另一项。'):
    !(feedback?.module&&feedback.status==='unsupported')&&nativeParameterStatus('unsupported'));
  const modulePreview=moduleRef?<section data-testid="cluster-module-config" className="scientific-row" data-scientific-row={clusterModuleConfigKey} aria-label={moduleLabel}>
   <h4>{moduleLabel}</h4>
   <div><code>run.in:{moduleRef.line} → {modulePath??(moduleRef.name||clusterModuleConfigName)}</code></div>
   {moduleEntry?<div><strong>{moduleEntry.old}</strong> · {moduleUnit} · <code>{clusterModuleConfigName}:{moduleEntry.line}</code></div>:
    <Notice compact>{nativeParameterStatus(moduleReason==='ready'?'incomplete':moduleReason??'incomplete')}
      {moduleReason==='incomplete'&&!moduleRead&&' · '+t('此处仅核对主输入，未核对模块配置键。')}</Notice>}
   {moduleAsset&&!moduleRedirected&&<>
   <Button type="button" size="sm" data-testid="cluster-module-config-source" aria-expanded={previewOpen}
     disabled={!inputReadable||!expectedSourceId||moduleRead?.status==='loading'} onClick={()=>{
      if(!current()||authorizing.current!==authority||latestAction.current.revision!==actionRevision||!latestAction.current.visible)return;
      setActiveSourcePreview(previewOpen?undefined:modulePreviewKey);
      if(!previewOpen&&moduleRead?.status!=='ready')void loadSnapshot(moduleAsset);
     }}>{t(previewOpen?'关闭预览':'预览实际文件')} · {moduleAsset.name}</Button>
   {moduleText!==undefined&&<small> SHA256 · <code>{moduleAsset.sha256}</code> · {moduleAsset.size} bytes</small>}
   {previewOpen&&moduleText!==undefined&&<>
    {moduleEntry&&<pre tabIndex={0} className="scientific-raw">{moduleEntry.raw}</pre>}
    <Disclosure summary={t('完整原文')} forceOpen={!moduleEntry}><pre tabIndex={0}>{moduleText}</pre></Disclosure>
   </>}
   {moduleEditStatus&&<Notice compact>{moduleEditStatus}</Notice>}
     </>}
   {moduleEditKey&&!moduleStaged&&<div className="scientific-operand-controls">
    <label>{reviewText('新值','New value')} · {clusterModuleConfigKey}<input aria-label={reviewText('新值','New value')+' · '+clusterModuleConfigKey}
     inputMode="numeric" autoComplete="off" maxLength={129} value={moduleValue} placeholder={moduleEntry?.old}
     disabled={disabled||buffered.current&&operands.key!==moduleEditKey} aria-invalid={!!moduleValue.trim()&&!moduleValueValid||undefined}
     onChange={e=>{if(editableNow()&&!latestAction.current.draft&&(!buffered.current||operands.key===moduleEditKey)){
      operandSequence.current++;setOperands({key:moduleEditKey,values:{[clusterModuleConfigKey]:e.currentTarget.value}});
     }}}
     onKeyDown={e=>{if(e.nativeEvent.isComposing)return;
      if(e.key==='Enter'){e.preventDefault();if(moduleValueValid)void stageModuleConfig();}
      if(e.key==='Escape'&&moduleValue){e.stopPropagation();if(editableNow()){operandSequence.current++;setOperands({key:'',values:{}});}}
     }}/></label>
    <Button type="button" size="sm" data-testid="cluster-module-config-stage" disabled={disabled||!moduleValueValid}
     onClick={()=>void stageModuleConfig()}>{reviewText('保存此操作数','Save this operand')}</Button>
    {!!moduleValue.trim()&&!moduleValueValid&&<small>{nativeParameterStatus('invalid_value')}</small>}
   </div>}
  </section>:undefined;
  const formDisabled=disabled||!!moduleStaged||!!moduleValue.trim();
  const editableResource=(['cpus','gpus','memory_mb','queue','account','qos'] as const).filter(key=>
  key!=='qos'||run.cluster?.scheduler==='slurm'||Object.hasOwn(values.resources,key));
 return <div className="page cluster-review" data-testid="cluster-review"><div className="page-heading"><div><span className="eyebrow"><RunOrigin run={run}/> · {run.cluster?.scheduler} · {run.engine}</span><h1>{run.name}</h1><p>{t('审阅运行参数与完整提交脚本。科学检查结果供参考。适用的执行检查须在计算节点通过，作业才会启动引擎。')}</p></div><StatusBadge status={run.status}/>{conversationLink?.(activeId)}</div>
  {onOpenWorkflow&&workflowBinding?.schema_version===2&&<Notice compact>{workflowLookup?<Button data-testid="open-tool-workflow-step" onClick={()=>{if(mounted.current&&owner.current===target&&latestAction.current.visible)onOpenWorkflow(workflowLookup);}}>{t('返回计算流程')}</Button>:t('请核对原作业服务；此记录不会改用当前连接。')}</Notice>}
 {observed}
 {recovery}
 {submissionUnconfirmed&&!busy&&<Notice compact severity="warning" data-testid="cluster-submission-unconfirmed">
  {t('上次提交尚未确认。请核对原作业与日志，再决定下一步。')}
 </Notice>}
 {run.cancellation&&['running','queued','unknown'].includes(run.status)&&<Notice compact   data-testid="cluster-cancellation-receipt">
  {t(run.cancellation.signal_sent===true?'撤销命令已送达，正在等待作业的最终状态。':run.cancellation.status==='requested'?'已记录撤销请求，正在核对原作业。':run.cancellation.signal_sent===false?'原作业身份尚未核实，本次撤销命令未发出。':'撤销命令的送达情况未知，请核对原作业。')}
 </Notice>}
 <RunTrackingNotice run={run}/>
 {(readOnly||run.migration_origin)&&<Notice compact   data-testid="run-readonly-observation">{t('运行记录可查看；提交、续算等操作需匹配原服务与权限。')}</Notice>}
 <LoadingState busy={busy} label={operationLabel?.text||''}/>
 <ol className="run-flow">{['输入快照','审阅与资源检查','SSH 上传与提交','计算节点检查','计算与结果监控'].map(v=><li key={v}>{t(v)}</li>)}</ol>
 {run.queue_target_snapshot&&<section className="card resolved-queue-target" data-testid="resolved-queue-target"><strong>{run.queue_target_snapshot.queue} · {run.queue_target_snapshot.id}</strong><span>{t(run.queue_target_snapshot.usage_class==='owned'?'自有':run.queue_target_snapshot.usage_class==='paid'?'付费':'未知')} · {run.cluster_id} · v{run.queue_profile_version}</span><small>{t('环境')} · {Object.entries(run.queue_target_snapshot.environment.executables).map(([name,path])=>name+' '+path).join(' · ')}</small></section>}
 <section className="card">
  <h3>{t('运行参数')}</h3>
   {reviewable&&canWrite&&<p className="muted">{t('保存修订会创建新的输入快照并更新脚本预览，不会提交作业。')}</p>}
  {isFrozen&&<Notice compact data-testid="cluster-frozen-review">{t(run.managed_child?'此作业由原调度管理。':hasFrozenGraph(run)?'此记录属于冻结的计算流程，仅供审阅。':'此调用已按原来源冻结，不能在此修订。')}</Notice>}
   <div className="parameter-fields">
    <label>{t('作业名称')}<input aria-label={t('作业名称')} disabled={formDisabled} value={values.name??''} onChange={e=>{const name=e.currentTarget.value;stage(v=>({...v,name}));}}/></label>
    <label>{t('时长上限（秒）')}<input type="number" min="1" step="1" aria-label={t('时长上限（秒）')} disabled={formDisabled} value={values.max_seconds??''}
     onChange={e=>{const value=e.currentTarget.value;stage(v=>({...v,max_seconds:value===''?null:Number(value)}));}}/></label>
    {editableResource.map(key=><label key={key}>{key}<input aria-label={t('资源')+' · '+key} value={values.resources[key]??''} disabled={formDisabled||(!!run.queue_target_snapshot||!!draft?.patch)&&(key==='queue'||key==='account')}
      type={['cpus','gpus','memory_mb'].includes(key)?'number':'text'} onChange={e=>{if((run.queue_target_snapshot||latestAction.current.draft?.patch)&&(key==='queue'||key==='account'))return;const text=e.currentTarget.value;stage(v=>{
       const resources={...v.resources};
       if(!text&&(key==='account'||key==='qos'))delete resources[key];
       else resources[key]=['cpus','gpus','memory_mb'].includes(key)?text===''?null:Number(text):text;
       return {...v,resources};
      });}}/></label>)}
   </div>
  <ScientificParameterEditor key={readScope} fields={fields} parameters={values.parameters} projection={projection} disabled={formDisabled} onError={onError}
    onChange={(key,value)=>{if(fields.some(field=>field.key===key&&!field.reference_only)&&!scientificBlockedFields(projection,values.parameters).has(key))stage(v=>({...v,parameters:setParameter(v.parameters,key,value)}));}}
    native={{source:readySource,disabled:formDisabled||!nativeCapability||!!draft?.patch,input:key=>operands.key===operandKey?operands.values[key]:undefined,
     onInput:(key,value)=>{if(editableNow()&&nativeCapability&&bindings.has(key)&&!(moduleBuffer.current&&buffered.current)){
       operandSequence.current++;
       setOperands(previous=>({key:operandKey,values:{...(previous.key===operandKey?previous.values:{}),[key]:value??''}}));
      }},onSave:stageOperand}}
    nativeStatus={<>
      {modulePreview}
     {control&&(parserUnverified||!readySource||!nativeCapability&&reviewable&&!(nativeFeedback?.target===target&&!nativeFeedback.module&&nativeFeedback.status==='unsupported'))&&<Notice compact>
      <code>{controlAsset?inputPath(run,controlAsset):control}</code> · {nativeParameterStatus(parserUnverified?'adapter_unverified':redirected||!inputMapUnchanged?'redirected':!connected?'offline':!expectedSourceId?'unverified_service':readySource?(readOnly?'read_only':!queueUnchanged?'execution_locked':'unsupported'):sameRead?.status??(controlPending?'loading':controlAsset?'unavailable':'unbound'))}
     </Notice>}
     {feedback&&<Notice compact severity={feedback.status==='unchanged'?'info':'warning'}><code>{feedback.module?modulePath:controlAsset&&inputPath(run,controlAsset)}</code> · {nativeParameterStatus(feedback.status)}</Notice>}
     {draft?.patch&&<Notice compact data-testid="cluster-native-staged">{t('操作数仅暂存在本次修订中，尚未写入或提交。')}{' '}{t('保存或放弃后可修改另一项。')} · <code>{draft.patch.name}:{draft.patch.line} → {draft.patch.value}</code></Notice>}
     {saved&&<Notice compact severity="success" data-testid="cluster-native-readback">{nativeParameterStatus('saved')} · <code>{verifiedSave.name} · SHA256 {verifiedSave.sha256}</code></Notice>}
    </>}
    details={<section aria-label={t('输入快照')}>
     {(run.snapshots??[]).map(asset=>{
      const remote=Object.hasOwn(values.remote_inputs,asset.name),map=remote?'remote_inputs':'inputs',read=readOf(asset);
      return <div key={asset.name} data-cluster-input={asset.name} data-source-kind={remote?'remote':'local'}>
       <strong>{asset.name}</strong><p><code>{inputPath(run,asset)}</code> · SHA256 <code>{asset.sha256}</code> · {asset.size} bytes</p>
       {asset.native_revision&&<p>{t('由原输入快照修订')} · <code>{asset.native_revision.parent_run_id} · {asset.native_revision.parent_sha256} · {asset.native_revision.origin.source}</code></p>}
       {Object.hasOwn(values[map],asset.name)&&<label>{t('文件路径')} · {asset.name}<input aria-label={t('文件路径')+' · '+asset.name} disabled={formDisabled||!!draft?.patch}
        value={values[map][asset.name]} onChange={e=>{if(latestAction.current.draft?.patch)return;const path=e.currentTarget.value;stage(v=>({...v,[map]:{...v[map],[asset.name]:path}}));}}/></label>}
       <Button type="button" size="sm" disabled={!expectedSourceId||!inputReadable||read?.status==='loading'} onClick={()=>void loadSnapshot(asset)}>{t('读取原输入')} · {asset.name}</Button>
       {read&&read.status!=='ready'&&<small role="status">{nativeParameterStatus(read.status)}{read.status!=='loading'&&' · '+t('无法确认原输入内容')}</small>}
       {inputReadable&&read?.status==='ready'&&read.text!==undefined&&<Disclosure summary={t('完整原文')}><pre tabIndex={0}>{read.text}</pre></Disclosure>}
      </div>;
     })}
    </section>}/>
   {reviewable&&<div className="parameter-fields">
    <Button variant="primary" disabled={disabled||!draft||buffered.current||!!draft.patch&&!stagedSourceMatches} onClick={revise}>{t('保存修订并预览脚本')}</Button>
    {(draft||buffered.current)&&<Button disabled={disabled} onClick={()=>{if(editableNow()){operandSequence.current++;setEditor(null);setNativeFeedback(null);setOperands({key:'',values:{}});}}}>{t('放弃未保存修订')}</Button>}
   </div>}
 </section>
 <section className="card"><h3>{t('将执行的提交脚本')}</h3><pre className="batch-script">{run.script}</pre></section>
 <section className="card">
  <h3>{t('验证与监控')}</h3>
  {(!logReadFailed||log)&&verifyJobAndLogs}
  <p>{t('输入验证')} · {run.validation?.status??t('未记录')} · {run.validation?.scope}</p>
  <p>{t('计算节点检查')} · {targetValidation?.status??t('未记录')}</p>
  {targetValidation?.message&&<p>{targetValidation.message}</p>}
  <p>{t('科学验证')} · {science.status??t('未记录')}</p>
  {science.historicalStatus&&<p>{t('历史验证回执原文')} · {science.historicalStatus}</p>}
  {targetValidation?.derivatives?.status&&<p>{t('有限差分')} · {targetValidation.derivatives.status}</p>}
  <p>Job ID · {run.job_id||t(submissionUnconfirmed||hasSubmissionEvidence(run)?'作业编号尚未确认':'未提交')}</p>
  {run.migration_origin&&run.status!=='tracking_interrupted'&&<p>{t('原作业标识')} · <code>{run.migration_origin.run_id}</code></p>}
  {logReadFailed&&log&&<Notice compact severity="warning">{t('日志连接暂不可用')} · {t('上次记录')}</Notice>}
   {log?<><pre className="console" onMouseUp={e=>setLogEvidenceRange(evidencePreSelection(e.currentTarget))}>{log}</pre>{(!readRun||!readOnly)&&<EvidenceSelection source={{kind:'log',runId:run.id,target:'cluster'}} text={log} range={logEvidenceRange}/>}</>:
   logReadFailed?<ErrorState title="日志连接暂不可用" action={verifyJobAndLogs}/>:<EmptyState title="暂无运行日志" body="核对作业与日志"/>}
 </section>

 <ClusterResults key={scope} run={run} readRun={originalReader} sourceId={sourceId} connected={connected&&!awaitingCurrent} workerGeneration={workerGeneration} readOnly={readOnly||!!run.migration_origin} onError={onError}/>
 <ActionBar status={<StatusBadge status={run.status}/>}>
  {canWrite&&<Button onClick={()=>{if(current()&&writable.current&&authorizing.current===authority)onAgent(t('检查集群任务 {id} 的已记录参数和日志。只读监控，不重提 unknown 任务。').replace('{id}',run.id));}}><Sparkles size={15}/>{t('让 Agent 分析')}</Button>}
  {run.superseded_by?<Button disabled={!connected||busy||awaitingCurrent} onClick={()=>{if(current()&&authorizing.current===authority&&!latestAction.current.awaitingCurrent&&latestAction.current.revision===actionRevision&&run.superseded_by)setRevision({origin,id:run.superseded_by});}}>{t('打开修订后的作业')}</Button>
   :draftStatuses.includes(run.status)&&canSubmitIndependently(run)?<Button variant={draft?'secondary':'primary'} disabled={!canWrite||busy||!visible||!!draft||buffered.current||awaitingCurrent||submissionUnconfirmed||hasSubmissionEvidence(run)} onClick={()=>void requestAction('submit')}><Play size={15}/>{t('审阅完成，提交到集群')}</Button>
   :cancellableStatuses.includes(run.status)&&canCancelExplicitly(run)?<Button data-control="danger" disabled={!canWrite||busy||awaitingCurrent} onClick={()=>void requestAction('cancel')}>{t('取消已核实作业')}</Button>:null}
 </ActionBar>
 </div>;
}
