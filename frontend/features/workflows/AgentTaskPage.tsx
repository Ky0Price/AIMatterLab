import Notice from '../../ui/Notice';
import {scientificRunPresentation} from '../../../contracts/compute/run-operation-receipt.mjs';
import {EmptyState, ErrorState, LoadingState} from '../../ui/States';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import {scrollInWorkspace} from '../../ui/scrollInPane';
import {taskDraftStorage} from './task-draft-storage';
import {parameterDisplayLabel} from "../../ui/parameter-label.mjs";
import type {TaskRecord} from '../../../contracts/dto/deployment';
import {preparedProjectId} from '../../../contracts/compute/deployment.mjs';

import {localBuildReviewEligibility} from "./local-build-review-eligibility.mjs";

import {stepMatchesQuery} from "./task-step-search.mjs";

import {legacyAuthoringBindingEligible,taskWorkerSource,unavailableDesktopTaskSource} from "../../../contracts/compute/task-worker-binding.mjs";
import {desktopTaskSourceNotice} from '../compute/desktop-task-source';

import WorkspacePanel from './WorkspacePanel';
import type {ToolEvidence} from './roadmap-tool-evidence';
import WorkflowRoadmap,{type RoadmapInvocationSelection} from './WorkflowRoadmap';
import {WorkflowInvocationEditor,WorkflowInvocationGroup,invocationForStep,invocationBatchFields,invocationGroupBlockedFields,planInvocationBatch,emptyInvocationBatch,type WorkflowInvocation,type WorkflowInvocationForm,type InvocationBatchDraft,type InvocationBatchPlan} from './WorkflowInvocationEditor';
import {useWorkflowNativeParameters,type NativeStepScope} from './useWorkflowNativeParameters';
import {executionRoadmap,projectRoadmapDisplayGroups,type WorkflowRoadmap as Roadmap} from '../../../contracts/workflows/roadmap.mjs';
import {displayTaskModules,moduleFieldValue,workflowMissingTargets} from './task-module-fields.mjs';
import RoadmapExecutionPanel from './RoadmapExecutionPanel';
import type {FrozenGroupView} from './roadmap-layout';
import type {ToolGroupRecord} from '../../../contracts/dto/tools';
import type {ToolWorkflowFocus} from "./useToolWorkflowNavigation";
import type {ToolWorkflowRunLookup} from '../../../contracts/dto/tool-workflows';
import type {RoadmapHistoryRun} from '../../../contracts/dto/roadmap-execution';
import ConsumerArtifactPicker from './ConsumerArtifactPicker';
import ConsumerStageEditor from './ConsumerStageEditor';
import {consumerArtifactApi} from "../../api/consumer-artifact-client";
import {consumerStageApi} from "../../api/consumer-stage-client";
import TaskStageEditor from './TaskStageEditor';
import {useTaskStageDrafts} from './stage-editor-draft';
import {writeSessionDraft} from '../../ui/session-drafts';
import {taskStageApi} from "../../api/task-stage-client";
import {LocalInputReview} from './LocalInputReview';
import {EvidenceSelection,evidencePreSelection,type EvidenceLineRange} from '../conversations/EvidenceSelection';
import {localReviewApi} from "../../api/local-review-client";
import {useLocalReviewStatus,currentLocalReview,localReviewNotice} from './useLocalReviewStatus';
import type {CustomCvInvoke} from "../custom-cv/custom-cv-contract";
import type {Provider as CustomProvider} from "../custom-cv/custom-cv-types";
import type {CompositionAssetImportResult} from "../pygas/CompositionAssetImport";
import {useEffect,useId,useMemo,useRef,useState} from 'react';
import {Sparkles,ArrowUpRight,Play,ChevronDown,RefreshCw} from 'lucide-react';
import {moduleFields} from "../../ui/task-fields.mjs";
import {normalizeSteps,missingRequirements,setParameter,fieldMissing,workflowMissing,type TaskStep} from "../../../contracts/workflows/task-fields.mjs";

import {taskApi} from '../../api/task-client';
import {toolGroups} from '../../api/tools';
import {api} from '../../api/worker';
import {type Environment} from '../../../contracts/dto/compute';
import type {Run,ClusterRun,ManagedRunReader,ManagedRunReadOperation} from '../../../contracts/dto/runs';
import type {TaskInputReadResult,TaskNativeParametersReadResult,TaskToolDisplayReceipt} from '../../../contracts/dto/workspace';
import {workflowFileView} from "../../ui/ParameterFields";
import {workflowOutbox} from "./draft-outbox.mjs";

import {reviewState} from "./review-state.mjs";

import {knownRunReconcile,knownRunReconcileScope} from "../../../contracts/workflows/known-run-reconcile.mjs";

import {ObservedRead,type ReadObservation} from "../../api/observed-read.mjs";

import RunDetail from "../runs/RunDetail";
import {hasLegacyAotiValidationScope} from '../runs/validation-scope';
import PygasTaskComposer,{taskHasComposition,type CompositionState} from "../pygas/PygasTaskComposer";
import {getLanguage,languageText,t} from "../../ui/i18n";
import {useTaskPygasDirty} from "../pygas/pygas-local-draft";
const invocationText=(zh:string,en:string)=>languageText(getLanguage()==='en',zh,en);
// Retain the owner across remounts as well as across scope changes in one view.
const outboxOwners=new WeakMap<ReturnType<typeof workflowOutbox>,string>();
function planningNotes(step:TaskStep){return (step.optional||step.description)&&<Disclosure className="workflow-planning-notes" summary={t('步骤条件与说明')}>{step.optional&&<p>{t('可选步骤')}</p>}{step.description&&<p>{step.description}</p>}</Disclosure>;}
export default function AgentTaskPage({worker:observedWorker,runSourceScope,projectSource,onProjectRecovered,task:observedTask,environments,onReconnect,onBindDraft,onError,onRun,onCluster,onSetup,onReview,onRefresh,onDeploy,roadmapReturnFocus,navigationBusy=false,toolWorkflowFocus,onOpenWorkflow,onRoadmapRun,historyScope,viewActive=true,onAgent,customCvInvoke,customProvider,onCustomDiscussion,importAsset,onMissingTool,onMissingToolQuestion,toolSetupRevision}:{runSourceScope:string;projectSource?:string;onProjectRecovered?:()=>void|Promise<void>;customCvInvoke?:CustomCvInvoke;customProvider?:CustomProvider;onCustomDiscussion?:(request:{taskId:string;reason:'formula'|'stable_phase';includePrivate:boolean;entryId?:string})=>void;importAsset?:(request:{taskId:string})=>Promise<CompositionAssetImportResult>;onDeploy?:(id:string,fromRoadmap?:boolean)=>void;roadmapReturnFocus?:string;navigationBusy?:boolean;toolWorkflowFocus?:ToolWorkflowFocus;onOpenWorkflow?:(request:ToolWorkflowRunLookup)=>void;onRoadmapRun?:(request:RoadmapHistoryRun)=>void;historyScope?:string;viewActive?:boolean;worker:boolean;onReconnect?:()=>void|Promise<void>;onBindDraft?:(id:string)=>void|Promise<void>;task:any;environments:Environment[];theme:string;onError:(e:unknown)=>void;onRun:(id:string)=>void;onCluster:(id:string)=>void;onSetup:(id:string)=>void;onAgent:(text:string)=>void;onReview:(task:any)=>void;onReplace:(run:Run)=>void;onRefresh:()=>void|Promise<void>;onMissingTool?:(task:any,tool:string,temporaryStep?:string)=>void;onMissingToolQuestion?:(task:any,tool?:string)=>void;toolSetupRevision?:string}){
 const nativeOwner=JSON.stringify([observedTask.id,observedTask.threadId,observedTask.provider,observedTask.projectId,observedTask.workerSourceId,taskWorkerSource(observedTask),
  observedTask.authoring?.environmentId,observedTask.authoring?.inputRoot,observedTask.authoring?.workerBinding,observedTask.workspace?.id,observedTask.workspace?.root,
  runSourceScope,projectSource,toolSetupRevision]);
 const ownerEpoch=useRef({key:nativeOwner});
 if(ownerEpoch.current.key!==nativeOwner)ownerEpoch.current={key:nativeOwner};
 const owner=ownerEpoch.current;
 // A disconnect/reconnect invalidates observed text even if the stable source
 // identity stays the same. The native ledger can still recheck its original ack.
 const sourceUnavailable=unavailableDesktopTaskSource(observedTask),worker=observedWorker&&!sourceUnavailable;
 const scopedWorker=useRef(worker),serviceEpoch=useRef(0);
 if(scopedWorker.current!==worker){scopedWorker.current=worker;serviceEpoch.current++;}
 const service=serviceEpoch.current;
 const [readback,setReadbackTask]=useState<{owner:typeof owner;service:number;task:TaskRecord}>();
 const task:any=readback?.owner===owner&&readback.service===service&&(readback.task.parameterRevision??0)>(observedTask.parameterRevision??0)?readback.task:observedTask;
 const [toolEvidence,setToolEvidence]=useState<{key:string;steps:Record<string,ToolEvidence>}|null>(null);
 const groupId=task.roadmap?.tool_group?.id,groupVersion=task.roadmap?.tool_group?.version;
 const [boundGroup,setBoundGroup]=useState<ToolGroupRecord>();
 const [historyOpen,setHistoryOpen]=useState(false),[historyOpened,setHistoryOpened]=useState(false);
 const [toolDisplay,setToolDisplay]=useState<{scope:string;receipt:TaskToolDisplayReceipt}>();
 const scienceRoadmap=executionRoadmap(task.roadmap),hasDeclaredTool=!!groupVersion||Array.isArray(task.steps)&&task.steps.some((step:TaskStep)=>step?.tool_function);
 const displayScope=hasDeclaredTool?JSON.stringify([nativeOwner,service,task.steps,scienceRoadmap]):'';
 // Reuse immutable recommendations across value edits so controls don't move under focus.
 const displayReceipt=toolDisplay?.scope===displayScope?toolDisplay.receipt:undefined;
 useEffect(()=>{
  if(!viewActive||!displayScope)return;
  let active=true;
  void taskApi.toolDisplay(task.id).then(receipt=>{
   if(active&&receipt?.taskId===task.id&&receipt.updatedAt===(task.updatedAt??null)&&Array.isArray(receipt.steps))setToolDisplay({scope:displayScope,receipt});
  },()=>{if(active)setToolDisplay(current=>current?.scope===displayScope?undefined:current);});
  return()=>{active=false;};
 },[task.id,task.updatedAt,viewActive,displayScope,toolSetupRevision]);
 useEffect(()=>{
  if(!viewActive||!groupId||!groupVersion)return;
  let current=true;
  void toolGroups.read(groupId,groupVersion).then(record=>{if(current)setBoundGroup(record);},()=>{if(current)setBoundGroup(undefined);});
  return ()=>{current=false;};
 },[viewActive,groupId,groupVersion]);
 const compositionOwner=task.id+':'+(task.composition?.graphPath||'auto'),hasComposition=taskHasComposition(task);
 const clusterRoadmap=task.deployment?.config?.target==='cluster'&&taskWorkerSource(task)?.binding.kind==='ssh';
 const noGraphPlanning=task.workflowVersion===2&&task.parameters?.engine==='pygas.build'&&typeof task.threadId==='string'&&!!task.threadId.trim()&&!hasComposition&&Array.isArray(task.parameters.files)&&task.parameters.files.length===0&&!task.inputBinding&&!(task.artifacts||[]).length;
 const [composition,setComposition]=useState<CompositionState&{owner:string}>({owner:'',loading:true,dirty:false,saving:false,error:false,renderBlocked:true});
 const localCompositionDirty=useTaskPygasDirty(task.id),stageDrafts=useTaskStageDrafts(task.id),stageUnsaved=stageDrafts.length>0;
 const compositionUnsaved=localCompositionDirty||hasComposition&&(composition.owner!==compositionOwner||composition.loading||composition.dirty||composition.saving||composition.error);
 const supportsLocalReview=task.workflowVersion===2&&['pygas.build','bias.validate','gpumd.sampling'].includes(task.parameters?.engine);
 const localBuildReview=localBuildReviewEligibility(task.parameters?.engine,composition.owner===compositionOwner?composition.savedGraphMode:undefined,task.parameters);
 const compositionBlocked=compositionUnsaved||hasComposition&&composition.renderBlocked;
 const buildStageEditable=task.workflowVersion===2&&['','pygas.build','bias.validate','gpumd.sampling'].includes(task.parameters?.engine||'')&&!!task.threadId&&!!task.authoring?.projectId&&!!task.authoring.environmentId&&!!task.authoring.inputRoot&&composition.owner===compositionOwner&&!composition.loading&&['metad','cvonly'].includes(composition.savedGraphMode||'')&&task.composition?.status==='rendered'&&!!task.composition.graphPath&&!!task.composition.sourcePath&&/^[a-f0-9]{64}$/.test(task.composition.graph_sha256||'')&&/^[a-f0-9]{64}$/.test(task.composition.source_sha256||''),consumerStageEditable=task.workflowVersion===2&&!!task.customCv?.id,retainedConsumer=stageDrafts.some(engine=>engine!=='pygas.build');
 const outbox=workflowOutbox(task.id,taskDraftStorage);
 const parameterOwner=JSON.stringify([observedTask.id,observedTask.provider,observedTask.threadId,observedTask.projectId,observedTask.workerSourceId,
  taskWorkerSource(observedTask),observedTask.authoring?.environmentId,observedTask.authoring?.inputRoot,observedTask.workspace?.id,observedTask.workspace?.root,
  !observedWorker&&observedTask.workerSourceId&&!runSourceScope.startsWith('["worker-source",')?JSON.stringify(['worker-source',observedTask.workerSourceId]):runSourceScope,
  observedTask.workerSourceId?null:projectSource]);
 const foreignPending=()=>!!(outbox.pendingCount||outbox.activeSave)&&outboxOwners.has(outbox)&&outboxOwners.get(outbox)!==parameterOwner;
 const [query,setQuery]=useState(''),[onlyMissing,setOnlyMissing]=useState(false);
 const [frozenGroup,setFrozenGroup]=useState<FrozenGroupView|null>(null);
 const [reconnecting,setReconnecting]=useState(false);
 const legacyBinding=!sourceUnavailable&&!!onBindDraft&&legacyAuthoringBindingEligible(task);
 async function reconnect(){if(sourceUnavailable||reconnecting||(!onReconnect&&!onBindDraft))return;setReconnecting(true);try{if(legacyBinding&&onBindDraft)await onBindDraft(task.id);else await onReconnect?.();}finally{if(alive.current)setReconnecting(false);}}
 const manualEdits=task.manualEdits;
 function rememberEditReceipt(saved:TaskRecord|undefined){
  if(ownerEpoch.current!==owner||serviceEpoch.current!==service||saved?.parameters===undefined)return;
  const revision=saved.parameterRevision;
  if(saved.id!==task.id||typeof revision!=='number'||!Number.isSafeInteger(revision))return;
  setReadbackTask(previous=>ownerEpoch.current!==owner||serviceEpoch.current!==service||previous?.owner===owner&&previous.service===service&&(previous.task.parameterRevision??0)>revision?previous:{owner,service,task:saved});
 }
 const [formState,setFormState]=useState(()=>({owner,service,parameters:(foreignPending()?task.parameters||{}:outbox.apply(task.parameters||{})) as Record<string,any>}));
 const parameters:Record<string,any>=formState.owner===owner&&formState.service===service?formState.parameters:task.parameters||{};
 function setParameters(next:Record<string,any>|((current:Record<string,any>)=>Record<string,any>)){
  setFormState(previous=>ownerEpoch.current!==owner||serviceEpoch.current!==service?previous:{owner,service,parameters:typeof next==='function'?next(previous.owner===owner&&previous.service===service?previous.parameters:parameters):next});
 }
 const [saving,setSaving]=useState(false),[operation,setOperation]=useState<'review'|'execute'|null>(null),[saveError,setSaveError]=useState(()=>outbox.pendingCount>0),[observedRun,setObservedRun]=useState<{scope:symbol;value:Run|ClusterRun;at:number}|null>(null),[open,setOpen]=useState<Record<string,boolean>>({});
 const busy=operation!==null,reviewFlight=useRef(false),executeFlight=useRef<symbol|null>(null);
 const liveExecute=useRef(execute);liveExecute.current=execute;
 const [graphSelection,setGraphSelection]=useState<RoadmapInvocationSelection>();
 const [listGroup,setListGroup]=useState<{id:string;trigger:HTMLElement}>();
 const [groupDetails,setGroupDetails]=useState('');
 const activeView=useRef(viewActive);activeView.current=viewActive;
 const [batchState,setBatches]=useState<{owner:typeof owner;service:number;values:Record<string,InvocationBatchDraft>}>({owner,service,values:{}});
 const batches:Record<string,InvocationBatchDraft>=batchState.owner===owner&&batchState.service===service?batchState.values:{};
 const [roadmapEditOwner,setEditingRoadmap]=useState<{owner:typeof owner;service:number}|null>(null);
 const editingRoadmap=roadmapEditOwner?.owner===owner&&roadmapEditOwner.service===service;
 const [,paintWriteLane]=useState(0),writeLanes=useRef(new Map<string,{owner:typeof owner;kind:'native'|'batch'}>());
 // A late release belongs to the lane that acquired it, never the new service.
 const writeKind=writeLanes.current.get(nativeOwner)?.kind;
 const writeLocked=()=>writeLanes.current.has(nativeOwner);
 const invocationHost=useRef<HTMLElement>(null),graphPanelId=useId(),listGroupPanelId=useId();
 const toolEvidenceKey=JSON.stringify([task.id,task.parameterRevision,parameters,task.deployment,scienceRoadmap,worker,nativeOwner,service,stageUnsaved,!!compositionUnsaved]);
 const pageRef=useRef<HTMLDivElement>(null),previewSequence=useRef(0),previewOwner=useRef('');
 const [openedReview,setLocalReviewOpen]=useState<string|null>(null),[localReviewNonce,setLocalReviewNonce]=useState(0);
 // Scope the optional review challenge to its saved record and current service;
 // opening the diagram or list does not change either.
 const reviewSource=JSON.stringify([nativeOwner,service,scienceRoadmap,task.composition,task.stageConfiguration,task.consumerStage,task.consumerArtifact,task.inputBinding,task.authoring?.compositionAuthority]);
 const reviewScope=JSON.stringify([reviewSource,task.parameterRevision,task.parameters?.engine,worker,viewActive,supportsLocalReview,localBuildReview.allowed]);
 const localReviewOpen=openedReview===reviewScope;
 const localReviewStatus=useLocalReviewStatus(task,worker,localReviewNonce,reviewSource),localReady=currentLocalReview(task,localReviewStatus);
 useEffect(()=>{setLocalReviewOpen(null);},[reviewScope]);
 const [filePreviewState,setFilePreview]=useState<{scope:string;path:string;loading?:boolean;value?:TaskInputReadResult;error?:string}|null>(null);
 const [evidenceRange,setEvidenceRange]=useState<EvidenceLineRange|null>(null);
 const fileScope=JSON.stringify([nativeOwner,service,task.parameterRevision,task.updatedAt,viewActive]);
 const filePreview=filePreviewState?.scope===fileScope?filePreviewState:null;
 if(previewOwner.current!==fileScope){previewOwner.current=fileScope;previewSequence.current++;}
 useEffect(()=>{setFilePreview(null);return()=>{previewSequence.current++;};},[fileScope]);
 async function previewFile(path:string){
  if(previewOwner.current!==fileScope||!viewActive)return;
  const sequence=++previewSequence.current,scope=fileScope;
  setEvidenceRange(null);setFilePreview({scope,path,loading:true});
  try{const value=await taskApi.readInput({taskId:task.id,path});if(sequence===previewSequence.current&&scope===previewOwner.current)setFilePreview({scope,path,value});}
  catch(error){if(sequence===previewSequence.current&&scope===previewOwner.current)setFilePreview({scope,path,error:error instanceof Error?error.message:String(error)});}
 }
 const alive=useRef(true),latest=useRef(task);latest.current=task;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 // Join a save already started by this workflow's previous view. Never replay a failed save on mount.
 useEffect(()=>{const pending=outbox.activeSave;if(!pending||foreignPending())return;let current=true;const owns=()=>current&&ownerEpoch.current===owner&&serviceEpoch.current===service;setSaving(true);void pending.then(saved=>{if(owns()){rememberEditReceipt(saved);setParameters(outbox.apply(saved?.parameters||latest.current.parameters||{}));setSaveError(outbox.pendingCount>0);}},()=>{if(owns())setSaveError(true);}).finally(()=>{if(current&&alive.current)setSaving(false);});return()=>{current=false;};},[outbox]);
 const sourceSteps=task.steps?.length?task.steps:task.plan?.map((s:any)=>s.step)||[];
 const normalizedSteps=normalizeSteps(sourceSteps,parameters,task.missingFields||[]);
 const steps=displayTaskModules(normalizedSteps,parameters.engine,task.roadmap,displayReceipt);
 const fileView=workflowFileView(normalizedSteps,parameters,task.workflowVersion===2?task.steps||[]:undefined);
 const missing=workflowMissing(normalizedSteps,parameters,task.missingFields||[]);
 const requirements=missingRequirements(task.missingFields||[]);
 const runArtifacts=Array.isArray(task.artifacts)?task.artifacts.filter((entry:any)=>['run','cluster-run'].includes(entry?.kind)):[];
 const latestArtifact=runArtifacts.at(-1);
 const artifact=latestArtifact&&typeof latestArtifact.id==='string'&&latestArtifact.id&&
  runArtifacts.filter((entry:any)=>entry.id===latestArtifact.id&&entry.kind===latestArtifact.kind).length===1?latestArtifact:undefined;
 useEffect(()=>{setOpen({});setGraphSelection(undefined);setListGroup(undefined);setGroupDetails('');setBatches({owner,service,values:{}});setHistoryOpen(false);setHistoryOpened(false);},[task.id]);
 useEffect(()=>{setParameters(foreignPending()?task.parameters||{}:outbox.apply(task.parameters||{}));setSaveError(outbox.pendingCount>0);},[task.id,task.updatedAt,owner,service]);
 const savedRunSource=observedTask.workerSourceId;
 const originalRunSource=typeof savedRunSource==='string'&&/^[a-f0-9]{64}$/.test(savedRunSource)?savedRunSource:undefined;
 const boundRunScope=originalRunSource?JSON.stringify(['worker-source',originalRunSource]):JSON.stringify(['unverified-task-run',task.id]);
 const prepared=task.deployment?.prepared,preparedHere=artifact&&prepared?.artifactId===artifact.id&&
  (task.deployment.config?.target?task.deployment.config.target===(artifact.kind==='cluster-run'?'cluster':'local'):
    !task.artifacts.some((entry:any)=>entry?.id===artifact.id&&entry.kind!==artifact.kind));
 const originalProject=artifact&&!(preparedHere&&prepared.projectId&&artifact.projectId&&prepared.projectId!==artifact.projectId)?
  artifact.projectId||(preparedHere?preparedProjectId(task):undefined)||(task.workflowVersion===1||!task.deployment?task.projectId:undefined):undefined;
 const runSourceMatches=!!originalRunSource&&boundRunScope===runSourceScope;
 const runConnected=worker&&runSourceMatches&&typeof originalProject==='string'&&!!originalProject;
 const savedRunScope=JSON.stringify([task.id,task.provider,task.threadId,taskWorkerSource(observedTask),originalRunSource,originalProject,artifact?.id,artifact?.kind,artifact?.preparedRevision]);
 // An offline render may have a legacy fallback scope, but a connected replacement
 // must retire the old receipt even when it has the same run ID.
 const foreignRunSource=/^\["worker-source","[a-f0-9]{64}"\]$/.test(runSourceScope)&&!runSourceMatches;
 const runIdentity=useMemo(()=>Symbol(),[savedRunScope,foreignRunSource||worker&&!runSourceMatches]);
 const runOwner=useMemo(()=>Symbol(),[runIdentity,historyScope,runConnected,viewActive,owner]);
 const lastRun=viewActive&&observedRun?.scope===runIdentity?observedRun:null,run=lastRun?.value??null;
 const runOwnerRef=useRef(runOwner);runOwnerRef.current=runOwner;
 const [observedRunStatus,setObservedRunStatus]=useState<{scope:symbol;status:ReadObservation<Run|ClusterRun>}|null>(null),runReader=useRef<ObservedRead<Run|ClusterRun>|null>(null);
 const runObservation=observedRunStatus?.scope===runOwner?observedRunStatus.status:null;
 const matchesArtifact=(value:Run|ClusterRun)=>!!value&&value.id===artifact?.id&&value.project_id===originalProject&&
  (artifact?.kind==='cluster-run'?'kind' in value&&value.kind==='cluster-run':!('kind' in value))&&!value.migration_origin;
 useEffect(()=>{
  if(!viewActive||!artifact||!originalRunSource||!runConnected)return;
  const reader=new ObservedRead(async()=>{
   const value=await api<Run|ClusterRun>('POST',artifact.kind==='cluster-run'?'/api/cluster/observation':'/api/run/status',{run_id:artifact.id},undefined,originalRunSource);
   if(!matchesArtifact(value))throw Error('Unexpected run identity');return value;
  },value=>{
   if(runOwnerRef.current!==runOwner)return;
   setObservedRunStatus({scope:runOwner,status:value});
   if(value.value&&value.observedAt!==null)setObservedRun({scope:runIdentity,value:value.value,at:value.observedAt});
  });
  runReader.current=reader;reader.setConnected(true);
  return()=>{reader.dispose();if(runReader.current===reader)runReader.current=null;};
 },[runOwner]);
 async function flush(){
  if(foreignPending())throw Error(invocationText('未发送原来源的待保存字段；请返回原来源核对','Pending fields from the original source were not sent. Return to that source to check them.'));
  setSaving(outbox.pendingCount>0);try{const saved=await outbox.flush(changes=>{
    if(!alive.current||ownerEpoch.current!==owner||serviceEpoch.current!==service)throw Error(invocationText('草稿所属来源已变化；未发送后续字段修改','The draft source changed; remaining field edits were not sent.'));
    return taskApi.edit({id:task.id,changes});
   });if(alive.current&&ownerEpoch.current===owner&&serviceEpoch.current===service&&latest.current.id===task.id){
    rememberEditReceipt(saved);
    setParameters(outbox.apply(saved&&(saved.parameterRevision===undefined||saved.parameterRevision>=(latest.current.parameterRevision??0))?saved.parameters||{}:latest.current.parameters||{}));setSaveError(false);
   }return saved;
  }catch(error){if(alive.current){setSaveError(outbox.pendingCount>0);if(ownerEpoch.current===owner&&serviceEpoch.current===service)onError(error);}throw error;}finally{if(alive.current){setSaving(false);setSaveError(outbox.pendingCount>0);}}
 }
 function patch(key:string,value:any){if(!alive.current||ownerEpoch.current!==owner||serviceEpoch.current!==service||foreignPending()||writeLocked()||reviewFlight.current||busy||editingRoadmap||!activeView.current||navigationBusy)return;previewSequence.current++;setFilePreview(null);try{outbox.stage(key,value);outboxOwners.set(outbox,parameterOwner);setParameters(old=>setParameter(old,key,value));setSaveError(false);void flush().catch(()=>{});}catch(error){setSaveError(true);onError(error);}}
 const chooseWorkflowFile=task.workflowVersion===2&&worker&&task.authoring?.inputRoot&&importAsset?async()=>{
  const receipt=await importAsset({taskId:task.id});
  return alive.current&&ownerEpoch.current===owner&&serviceEpoch.current===service&&receipt.taskId===task.id&&!receipt.cancelled?receipt.asset?.path??null:null;
 }:undefined;
 async function importSupplementalFile(){
  const result=await importAsset?.({taskId:task.id});
  if(!alive.current||ownerEpoch.current!==owner||serviceEpoch.current!==service||!result||result.taskId!==task.id||result.cancelled||!result.asset)return;
  if(!task.customCv?.id&&!retainedConsumer&&!foreignPending()){
   const current=outbox.apply(latest.current.parameters||{}),files=Array.isArray(current.files)?current.files:[];
   if(!files.includes(result.asset.path))patch('files',[...files,result.asset.path]);
  }
  await onRefresh();
 }
 async function review(){
  if(reviewFlight.current||writeLocked()||editingRoadmap||native.unconfirmed||compositionUnsaved||stageUnsaved||busy||!task.threadId)return;
  reviewFlight.current=true;setOperation('review');
  try{await flush();if(outbox.pendingCount)throw Error('先保存当前参数再复核');const saved=await taskApi.read(task.id);if(alive.current&&ownerEpoch.current===owner&&serviceEpoch.current===service&&latest.current.id===task.id)onReview(saved);}
  catch(error){if(alive.current&&ownerEpoch.current===owner&&serviceEpoch.current===service&&latest.current.id===task.id)onError(error);}
  finally{reviewFlight.current=false;if(alive.current)setOperation(null);}
 }
 async function retrySave(){if(alive.current&&activeView.current&&ownerEpoch.current===owner&&serviceEpoch.current===service&&!writeLocked()&&!foreignPending())await flush().catch(()=>{});}
 async function execute(){
  const current=()=>alive.current&&activeView.current&&runOwnerRef.current===runOwner;
  if(liveExecute.current!==execute||!current()||!canExecute||busy||executeFlight.current||reconcilePending.current||writeLocked()||editingRoadmap||native.unconfirmed||compositionBlocked||stageUnsaved||!artifact)return;
  const flight=Symbol();executeFlight.current=flight;setOperation('execute');
  try{
   const result=await taskApi.execute({taskId:task.id,artifactId:artifact.id});
   if(!current())return;
   if(matchesArtifact(result))setObservedRun({scope:runIdentity,value:result,at:Date.now()});
   await onRefresh();
  }catch(error){if(current())onError(error);}
  finally{if(executeFlight.current===flight){executeFlight.current=null;if(alive.current)setOperation(null);}}
 }
 const reconcileTarget=knownRunReconcile(task),reconcileConnected=worker&&runSourceMatches,reconcileScope=knownRunReconcileScope(task,reconcileConnected);
 const [reconciling,setReconciling]=useState(false),reconcileOwner=useRef(reconcileScope),reconcileSequence=useRef(0),reconcilePending=useRef(false);
 if(reconcileOwner.current!==reconcileScope){reconcileOwner.current=reconcileScope;reconcileSequence.current++;reconcilePending.current=false;}
 useEffect(()=>{setReconciling(false);return()=>{reconcileSequence.current++;reconcilePending.current=false;};},[reconcileScope]);
 useEffect(()=>window.studio?.onEvent(event=>{if(event.method==='studio/workerConnected'){reconcileSequence.current++;reconcilePending.current=false;setReconciling(false);}}),[]);
 async function reconcile(){
  if(!alive.current||!activeView.current||!reconcileConnected||reconcileOwner.current!==reconcileScope||runOwnerRef.current!==runOwner||!reconcileTarget||reconcilePending.current||executeFlight.current)return;
  const ticket=++reconcileSequence.current;reconcilePending.current=true;setReconciling(true);
  const ownsFlight=()=>alive.current&&ticket===reconcileSequence.current&&reconcileScope===reconcileOwner.current;
  const current=()=>ownsFlight()&&runOwnerRef.current===runOwner;
  try{await taskApi.linkRun(reconcileTarget.request);if(current())await onRefresh();}
  catch(e){if(current())onError(e);}
  finally{if(ownsFlight()){reconcilePending.current=false;setReconciling(false);}}
 }
 const runStale=!!runObservation?.error||!!lastRun&&(!runConnected||runObservation?.value?.id!==artifact?.id);
 const latestRun=useRef({owner:runOwner,identity:runIdentity,stale:runStale,open:historyOpen,record:run});
 latestRun.current={owner:runOwner,identity:runIdentity,stale:runStale,open:historyOpen,record:run};
 const readHistoryRun:ManagedRunReader=async <T,>(request:ManagedRunReadOperation):Promise<T>=>{
  const target=latestRun.current;
  const current=()=>{const latest=latestRun.current;return alive.current&&latest.owner===target.owner&&!latest.stale&&latest.open&&latest.record?.id===target.record?.id;};
  if(request.kind!=='local'||request.originalSourceId||!originalRunSource||!target.record||target.record.migration_origin||'kind' in target.record||
     target.identity!==runIdentity||target.record.project_id!==originalProject||request.runId!==target.record.id||!current())throw Error(t('无法核对原作业记录。'));
  const path=request.operation==='artifacts'?'collect':request.operation;
  const result=await api<T>('POST','/api/run/'+path,{run_id:request.runId,...request.operation==='log'?{offset:request.offset}:request.operation==='file'?{name:request.name}:{}},undefined,originalRunSource);
  if(!current()||request.operation==='status'&&!matchesArtifact(result as Run))throw Error(t('无法核对原作业记录。'));
  return result;
 };
 const state=reviewState({worker:worker&&!runStale,saving,saveError,missing,task,artifact,run});
 const plan:Roadmap|undefined=task.roadmap;
 const activeGroups:NonNullable<Roadmap['display_groups']>=plan?.display_groups??[];
 const declaredIds=new Set<string>((sourceSteps as Array<TaskStep|string>).flatMap((step,index)=>typeof step==='string'?['step-'+index]:step?[step.id]:[]));
 const primaryIndependent=!plan?steps.filter(step=>declaredIds.has(step.id)&&(!step.tool||step.tool===parameters.engine)):[];
 const exactIndependent=primaryIndependent.filter(step=>typeof step.tool==='string'&&step.tool===parameters.engine);
 const independentId=!plan?(exactIndependent.length===1?exactIndependent[0].id:
  primaryIndependent.length===1?primaryIndependent[0].id:!sourceSteps.length&&steps.length===1?steps[0].id:undefined):undefined;
 const invocations=new Map<string,WorkflowInvocation>(steps.map(step=>[step.id,invocationForStep(step,plan,independentId,parameters.engine)]));
 for(const node of plan?.steps??[])if(!invocations.has(node.id))invocations.set(node.id,invocationForStep({id:node.id,title:node.label,fields:[]},plan,undefined,parameters.engine));
 const moduleSteps=[...steps,...[...invocations.values()].flatMap(item=>item.step&&!steps.some(step=>step.id===item.id)?[item.step]:[])];
 const graphInvocation=graphSelection?.kind==='step'?(plan?invocations.get(graphSelection.id):independentId?invocations.get(independentId):undefined):undefined;
 const selectedGroupId=graphSelection?.kind==='group'?graphSelection.id:listGroup?.id;
 const selectedGroup=activeGroups.find(group=>group.id===selectedGroupId);
 const readScopes=new Set<NativeStepScope>();
 function observeScope(invocation:WorkflowInvocation|undefined){if(invocation?.nativeScope!==undefined)readScopes.add(invocation.nativeScope);}
 observeScope(graphInvocation);
 for(const step of moduleSteps)if(Object.hasOwn(open,step.id)&&open[step.id])observeScope(invocations.get(step.id));
 if(selectedGroup){
  for(const entry of selectedGroup.primary??[]){
   if(entry.kind==='native'&&selectedGroup.members.includes(entry.step_id)&&invocations.has(entry.step_id))readScopes.add(entry.step_id);
   else if(entry.kind==='field')observeScope(invocations.get(entry.step_id));
  }
  if(selectedGroup.id===groupDetails)selectedGroup.members.forEach(id=>observeScope(invocations.get(id)));
 }
 const revision:number=task.parameterRevision??0;
 const nativeContext=JSON.stringify([nativeOwner,service,revision,task.updatedAt]);
 const nativeActive=viewActive&&task.workflowVersion===2&&!!task.threadId;
 function lockWrite(kind:'native'|'batch',readOnly=false){
  if(ownerEpoch.current!==owner||serviceEpoch.current!==service||writeLocked()||editingRoadmap||busy||reviewFlight.current||navigationBusy||!activeView.current||
   !readOnly&&(saving||saveError||outbox.pendingCount||outbox.activeSave||state.locked))return false;
  writeLanes.current.set(nativeOwner,{owner,kind});paintWriteLane(value=>value+1);return true;
 }
 function unlockWrite(){
  if(writeLanes.current.get(nativeOwner)?.owner!==owner)return;
  writeLanes.current.delete(nativeOwner);
  if(alive.current)paintWriteLane(value=>value+1);
 }
 const nativeCanSave=nativeActive&&!busy&&!editingRoadmap&&!saving&&!saveError&&!state.locked&&!navigationBusy&&!stageUnsaved&&!compositionUnsaved&&!foreignPending()&&!writeKind;
 const native=useWorkflowNativeParameters({taskId:task.id,owner:nativeOwner,scope:nativeContext,revision,active:nativeActive,steps:[...readScopes],
  canSave:nativeCanSave,connected:worker,
  readDraft:async()=>{
    const saved=await taskApi.read(task.id);
    const authoring=saved?.authoring as {environmentId?:string;inputRoot?:string}|undefined;
    if(saved?.provider!==task.provider||saved?.threadId!==task.threadId||saved?.projectId!==task.projectId||saved?.workerSourceId!==task.workerSourceId||
     authoring?.environmentId!==task.authoring?.environmentId||authoring?.inputRoot!==task.authoring?.inputRoot||
     JSON.stringify(taskWorkerSource(saved))!==JSON.stringify(taskWorkerSource(task)))throw Error('Native draft owner changed');
    return saved;
   },onReadback:saved=>{
   rememberEditReceipt(saved);
    const actual=(saved.parameters??{}) as Record<string,unknown>;
    setParameters(foreignPending()?actual:outbox.apply(actual));
   previewSequence.current++;setFilePreview(null);
    if(saved.parameterRevision!==revision||JSON.stringify(saved.roadmap&&executionRoadmap(saved.roadmap))!==JSON.stringify(scienceRoadmap))setLocalReviewOpen(null);
    setLocalReviewNonce(value=>value+1);
   void Promise.resolve().then(()=>ownerEpoch.current===owner&&serviceEpoch.current===service?onRefresh():undefined).catch(error=>{if(ownerEpoch.current===owner&&serviceEpoch.current===service)onError(error);});
  },lock:readOnly=>lockWrite('native',readOnly),unlock:unlockWrite});
 // Only observations from the current view owner may resolve a group target.
 const nativeReceipts=new Map<string,TaskNativeParametersReadResult>();
  for(const id of readScopes){
   if(id===null)continue;
   const receipt=native.observe(id)?.receipt;
   if(receipt?.status==='ready'&&receipt.parameterRevision===revision)nativeReceipts.set(id,receipt);
  }
  const displayGroups=activeGroups.length?projectRoadmapDisplayGroups(plan,{steps:Array.isArray(task.steps)?task.steps:[],parameters,authoring:task.authoring},
   {extended:true,native:{taskId:task.id,parameterRevision:revision,receipts:nativeReceipts}}):[];
  const graphGroup=graphSelection?.kind==='group'?displayGroups.find(group=>group.id===graphSelection.id):undefined;
  const selectedListGroup=displayGroups.find(group=>group.id===listGroup?.id);
  const activeGroup=graphGroup??selectedListGroup;
  async function refreshEditedRoadmap(){
   if(!alive.current||ownerEpoch.current!==owner||serviceEpoch.current!==service)return;
   previewSequence.current++;setFilePreview(null);setLocalReviewOpen(null);
   await onRefresh();
  }
  const canExecute=runConnected&&state.canExecute&&!reconciling&&!writeKind&&!editingRoadmap&&!native.unconfirmed;
 const science=scientificRunPresentation(run);
 const runPreflight=run&&('kind' in run?(Object.hasOwn(run,'compute_node_validation')?run.compute_node_validation:run.scientific_validation):run.execution_check);
 const runValidationScope=run&&!('kind' in run)
  ?(hasLegacyAotiValidationScope(run)?t('旧 AOTI 回执未记录独立有限差分。'):run.validation?.scope):undefined;
 const localNotice=localReviewNotice(task,localReviewStatus,busy),localNoticeVisible=!!localNotice&&(localReviewStatus.phase==='error'||!(task.review?.status==='ready'&&task.review?.parameterRevision===task.parameterRevision));
 const visibleSteps=moduleSteps.filter(step=>(!onlyMissing||step.fields.some(field=>fieldMissing(field,parameters)))&&stepMatchesQuery(step,parameters,query));
 const missingTargets=workflowMissingTargets(steps,parameters);
 const originalFocus=viewActive&&toolWorkflowFocus?.task_id===task.id?toolWorkflowFocus:undefined;
 const workspaceRequest=originalFocus&&!originalFocus.roadmap?originalFocus:undefined;
 const roadmapHistoryScope=JSON.stringify([historyScope,task.id,task.provider,task.threadId,taskWorkerSource(task),task.workspace?.id,task.workspace?.root,runSourceScope]);
 const workspaceView=useMemo(()=>({key:JSON.stringify([viewActive,nativeOwner,service,historyScope])}),[viewActive,nativeOwner,service,historyScope]);
 const workspaceViewRef=useRef(workspaceView);
 workspaceViewRef.current=workspaceView;
 const [workspaceEntry,setWorkspaceEntry]=useState<{view:typeof workspaceView;nonce?:ToolWorkflowFocus['nonce']}>();
 const workspaceOpen=viewActive&&workspaceEntry?.view===workspaceView;
 const workspaceFocus=workspaceOpen&&workspaceEntry?.nonce!==undefined&&workspaceEntry.nonce===workspaceRequest?.nonce?workspaceRequest:undefined;
 const lastWorkspaceNonce=useRef<ToolWorkflowFocus['nonce']|undefined>(undefined);
 function reveal(element:HTMLElement){
  for(let owner:HTMLElement|null=element;owner&&owner!==pageRef.current;owner=owner.parentElement){
   if(owner instanceof HTMLDetailsElement)owner.open=true;
  }
 }
 useEffect(()=>{
  const nonce=workspaceRequest?.nonce;
  if(!viewActive||!nonce||lastWorkspaceNonce.current===nonce||workspaceViewRef.current!==workspaceView)return;
  const section=pageRef.current?.querySelector<HTMLElement>('[data-testid="workflow-workspace-entry"]');
  if(!section)return;
  lastWorkspaceNonce.current=nonce;
  setWorkspaceEntry({view:workspaceView,nonce});reveal(section);
  const summary=section.querySelector<HTMLElement>(':scope > summary');
  if(section.getClientRects().length&&summary){summary.scrollIntoView({block:'nearest'});summary.focus({preventScroll:true});}
 },[workspaceRequest?.nonce,workspaceView,viewActive]);
 function locateField(stepId:string,key:string){
  const page=pageRef.current;
  setGraphSelection(undefined);setListGroup(undefined);setOnlyMissing(false);setQuery('');setOpen(old=>({...old,[stepId]:true}));
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
   if(!page||page!==pageRef.current||ownerEpoch.current!==owner||serviceEpoch.current!==service||!activeView.current||!page.getClientRects().length)return;
   const body=page.querySelector<HTMLElement>('[data-task-step="'+CSS.escape(stepId)+'"] .visual-step-body');
   const element=body?.querySelector<HTMLElement>('[data-field="'+CSS.escape(key)+'"]');
   if(!element)return;
   const focusable=':is(input,textarea,select,button):enabled';
   const control=element.querySelector<HTMLElement>('.aml-field-control '+focusable)||element.querySelector<HTMLElement>(focusable);
   // Closed secondary menus do not make a missing field ineligible for focus.
   reveal(control||element);
   scrollInWorkspace(control||element,{block:'center',behavior:'smooth'});
   if(!control)element.tabIndex=-1;
   (control||element).focus({preventScroll:true});
  }));
 }
 function locateRequirements(){
  const summary=pageRef.current?.querySelector<HTMLElement>('[data-testid="workflow-requirements"]');
  if(!summary)return;
  reveal(summary);
  scrollInWorkspace(summary,{block:'center',behavior:'smooth'});summary.focus({preventScroll:true});
 }
 function locateMissing(stepId?:string){
  const target=missingTargets.find(({step})=>!stepId||step.id===stepId);
  if(target)locateField(target.step.id,target.field.key);
  else if(!stepId)locateRequirements();
 }

 function restoreFocus(trigger:Element){
  const target=trigger as HTMLElement|SVGElement;
  requestAnimationFrame(()=>{
   if(target.isConnected&&target.getClientRects().length){target.focus({preventScroll:true});return;}
   const key=target.dataset.selectKey,group=target.dataset.roadmapGroup??target.dataset.moduleGroup;
   if(key)pageRef.current?.querySelector<SVGElement>('[data-select-key="'+CSS.escape(key)+'"]')?.focus({preventScroll:true});
   else if(group)pageRef.current?.querySelector<HTMLElement>('['+(target.dataset.roadmapGroup!==undefined?'data-roadmap-group':'data-module-group')+'="'+CSS.escape(group)+'"]')?.focus({preventScroll:true});
  });
 }
 function closeGraph(restore=false){if(restore&&graphSelection)restoreFocus(graphSelection.trigger);setGraphSelection(undefined);}
 function chooseGraph(selection:RoadmapInvocationSelection){
  if(graphSelection?.kind===selection.kind&&graphSelection.id===selection.id){closeGraph();restoreFocus(selection.trigger);return;}
  setListGroup(undefined);setGraphSelection(selection);
  const exact=selection.kind==='step'?(plan?selection.id:independentId):undefined;
  if(exact)setOpen(old=>({...old,[exact]:false}));
  requestAnimationFrame(()=>{const host=invocationHost.current;if(ownerEpoch.current!==owner||serviceEpoch.current!==service||!host||!host.isConnected)return;
   host.focus({preventScroll:true});
   const bottom=host.closest('.workspace-content')?.getBoundingClientRect().bottom??window.innerHeight;
   if(host.getBoundingClientRect().top>Math.min(bottom,window.innerHeight)-110)host.scrollIntoView({block:'start'});
  });
 }
 const form:WorkflowInvocationForm={native,plan,editable:viewActive,compact:true,fileView,manualEdits,parameters,onChange:patch,onError,
  onChooseFile:chooseWorkflowFile,onPreview:!saving&&!saveError?previewFile:undefined,disabled:busy||editingRoadmap||state.locked||navigationBusy||!!writeKind||foreignPending()};
 function setBatch(id:string,value:InvocationBatchDraft){setBatches(old=>ownerEpoch.current!==owner||serviceEpoch.current!==service?old:{owner,service,values:{...(old.owner===owner&&old.service===service?old.values:{}),[id]:value}});}
 async function applyBatch(id:string,requested:InvocationBatchPlan){
  const group=displayGroups.find(item=>item.id===id),selection=Object.hasOwn(batches,id)?batches[id]:undefined;
  if(!group||!selection||!form.editable||form.disabled||foreignPending()||!lockWrite('batch'))return;
  try{
   // Stage only after verifying against the current saved declaration and values.
   const current=await taskApi.read(task.id);
   if(!alive.current||ownerEpoch.current!==owner||serviceEpoch.current!==service||!activeView.current||!current||current.id!==task.id||latest.current.id!==task.id||current.threadId!==task.threadId||current.provider!==task.provider||current.projectId!==task.projectId){
    if(alive.current)setBatch(id,{...selection,anchor:undefined,result:invocationText('调用所属会话已变化；未尝试批量编辑。','The invocation owner changed; no batch edits were attempted.')});
    return;
   }
   const savedGroup=projectRoadmapDisplayGroups(current.roadmap,{steps:Array.isArray(current.steps)?current.steps:[],parameters:current.parameters as Record<string,unknown>,authoring:current.authoring as typeof task.authoring},{extended:true}).find(item=>item.id===id);
   const savedParameters=(current.parameters??{}) as Record<string,unknown>;
   const savedInvocations=new Map(normalizeSteps(Array.isArray(current.steps)?current.steps:[],savedParameters).map(step=>[step.id,invocationForStep(step,current.roadmap,undefined,savedParameters.engine)]));
   const confirmed=savedGroup&&planInvocationBatch(invocationBatchFields(savedGroup,savedInvocations,invocationGroupBlockedFields(savedGroup,savedInvocations,{...form,plan:current.roadmap,parameters:savedParameters},current.parameterRevision??0)),selection,savedParameters,current.parameterRevision??0);
   if(!confirmed||confirmed.anchor!==requested.anchor||confirmed.anchor!==selection.anchor||(current.parameterRevision??0)<(latest.current.parameterRevision??0)){setBatch(id,{...selection,anchor:undefined,result:invocationText('草稿已变化：已完成 0 项；未尝试所列字段。核对后再预览和确认。','The draft changed: 0 completed; the listed fields were not attempted. Check, preview and confirm again.')});await onRefresh();return;}
   // The outbox sends these distinct scalar keys as one desktop draft edit. No file mutations or execution requests.
   if(foreignPending())return;
   for(const item of confirmed.changed){outbox.stage(item.key,confirmed.value);outboxOwners.set(outbox,parameterOwner);}
   await flush();
   if(alive.current)setBatch(id,{...emptyInvocationBatch,result:invocationText('已保存所列字段','Saved the listed fields')+' · '+confirmed.changed.length});
  }catch(error){if(alive.current&&ownerEpoch.current===owner&&serviceEpoch.current===service){setSaveError(outbox.pendingCount>0);setBatch(id,{...selection,anchor:undefined,result:invocationText('批量保存未获确认；未确认的修改仍可核对。','Batch save was not confirmed. Check the unconfirmed edits.')});onError(error);}}
  finally{unlockWrite();}
 }
 function groupEditor(group:NonNullable<typeof activeGroup>){return <WorkflowInvocationGroup group={group} invocations={invocations} form={form} revision={revision}
  batch={Object.hasOwn(batches,group.id)?batches[group.id]:emptyInvocationBatch} setBatch={value=>setBatch(group.id,value)} onBatch={value=>void applyBatch(group.id,value)}
  planningNotes={planningNotes} membersOpen={groupDetails===group.id} onToggleMembers={open=>setGroupDetails(value=>open?group.id:value===group.id?'':value)}/>;}
 return <div ref={pageRef} className="page agent-task-page" data-testid="agent-task-page">
 <WorkflowRoadmap evidence={toolEvidence?.key===toolEvidenceKey?toolEvidence.steps:undefined} onSetup={clusterRoadmap&&onMissingTool?(step,tool,temporary)=>onMissingTool(task,tool,temporary?step:undefined):undefined} key={JSON.stringify([nativeOwner,service])} taskId={task.id} name={task.name} roadmap={task.roadmap} parameters={parameters}
  boundGroup={boundGroup?.id===groupId&&boundGroup?.version===groupVersion?boundGroup:undefined}
  group={worker&&workspaceFocus&&frozenGroup&&frozenGroup.taskId===task.id&&frozenGroup.workspaceId===task.workspace?.id&&frozenGroup.historyScope===roadmapHistoryScope&&frozenGroup.nonce===workspaceFocus.nonce?frozenGroup.record:undefined}
  displayGroups={displayGroups} invocation={graphSelection} invocationPanelId={graphPanelId} onInvocation={chooseGraph} onClearInvocation={()=>closeGraph()} onDiscuss={onAgent}
  onSaved={task.workflowVersion===2?refreshEditedRoadmap:undefined} onStepEditorOpen={open=>{if(ownerEpoch.current===owner&&serviceEpoch.current===service)setEditingRoadmap(open?{owner,service}:null);}} editDisabled={!!(busy||saving||navigationBusy||writeKind||native.unconfirmed)}
  onPlan={()=>onAgent(t('请根据当前需求从目标产物倒推，在同一计算流程保存流程图，标出每次工具执行、输入来源和仍需我确认或提供的内容。'))}/>
 {(graphSelection&&graphSelection.kind==='step'||graphGroup)&&<section ref={invocationHost} tabIndex={-1} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();closeGraph(true);}}} id={graphPanelId} className="roadmap-invocation-editor" data-testid="roadmap-invocation-editor" aria-labelledby={graphPanelId+'-title'}>
   <div className="invocation-editor-heading"><h2 id={graphPanelId+'-title'}>{graphGroup?.label??graphInvocation?.title??invocationText('调用参数','Invocation parameters')}</h2>
    <Button type="button" data-testid="close-roadmap-invocation" onClick={()=>closeGraph(true)}>{invocationText('关闭调用参数','Close invocation parameters')}</Button></div>
   {graphGroup?groupEditor(graphGroup):graphInvocation?<WorkflowInvocationEditor key={graphInvocation.id} invocation={graphInvocation} form={form} planningNotes={planningNotes}/>:<p className="muted">{invocationText('没有可唯一关联的调用字段；请查看各模块及来源。','No form uniquely matches this invocation. Check the modules and their sources.')}</p>}
  </section>}
  <section className="workflow-modules" aria-label={t('模块步骤与参数')}>
   <div className="flow-filters"><h2>{t('模块步骤与参数')}</h2><input aria-label={t('搜索流程参数')} placeholder={t('搜索步骤、参数或文件…')} value={query} onChange={e=>setQuery(e.target.value)}/><label><input type="checkbox" checked={onlyMissing} onChange={e=>setOnlyMissing(e.target.checked)}/>{t('只看缺项')}</label>{missing.length>0&&<Button onClick={()=>locateMissing()}>{t('定位缺项')} · {missing.length}</Button>}</div>
   <output className="workflow-parameter-status muted" data-testid="workflow-parameter-status">{saving||writeKind?t('保存参数中…'):native.unconfirmed?invocationText('原生修改待核对；未自动重试。','Native edit outcome unconfirmed; no automatic retry.'):foreignPending()?invocationText('原来源仍有待保存字段；请返回原来源核对。','Return to the original source to check its unsaved fields.'):saveError?t('参数尚未保存，不能复核或执行。'):missing.length?t('待补充')+' · '+missing.length:t('参数已保存')}</output>
    {native.unconfirmed&&<Notice compact><Button type="button" data-testid="recheck-native-draft" disabled={!!writeKind||busy||saving} onClick={()=>void native.recheck()}>{invocationText('回读当前草稿与来源','Read back the current draft and source')}</Button></Notice>}
    {displayGroups.length>0&&<div className="workflow-list-groups" aria-label={invocationText('语义组','Display groups')}>
     {displayGroups.map(group=><Button key={group.id} type="button" data-module-group={group.id} aria-expanded={listGroup?.id===group.id}
      aria-controls={listGroup?.id===group.id?listGroupPanelId:undefined} onClick={event=>{
       closeGraph();setListGroup(listGroup?.id===group.id?undefined:{id:group.id,trigger:event.currentTarget});
      }}>{group.label} · {group.members.length}</Button>)}
    </div>}
    {selectedListGroup&&<section id={listGroupPanelId} className="roadmap-invocation-editor" data-testid="module-group-editor" aria-labelledby={listGroupPanelId+'-title'} onKeyDown={event=>{if(event.key==='Escape'&&listGroup){event.stopPropagation();restoreFocus(listGroup.trigger);setListGroup(undefined);}}}>
     <div className="invocation-editor-heading"><h3 id={listGroupPanelId+'-title'}>{selectedListGroup.label}</h3><Button type="button" onClick={()=>{if(listGroup)restoreFocus(listGroup.trigger);setListGroup(undefined);}}>{invocationText('关闭调用参数','Close invocation parameters')}</Button></div>
     {groupEditor(selectedListGroup)}
    </section>}
   <div className="visual-flow" data-testid="visual-flow">{visibleSteps.map(step=>{
    const index=moduleSteps.indexOf(step),{primary,advanced}=moduleFields(step.fields);
    const absent=[...primary,...advanced].filter(field=>fieldMissing(field,parameters));
    const sameGraph=graphInvocation?.id===step.id;
     const inOpenGroup=!!activeGroup&&activeGroup.id===groupDetails&&activeGroup.members.includes(step.id);
     const expanded=!sameGraph&&!inOpenGroup&&Object.hasOwn(open,step.id)&&open[step.id],bodyId=listGroupPanelId+'-fields-'+index;
    return <section key={step.id} data-task-step={step.id} className={'visual-flow-step '+(absent.length?'needs-parameters':'parameters-ready')}>
     <div className="visual-step-header">
      <button type="button" data-control="disclosure" className="visual-step-heading" aria-expanded={expanded} aria-controls={bodyId} onClick={()=>{if(sameGraph||inOpenGroup)closeGraph();setListGroup(undefined);setOpen(old=>({...old,[step.id]:!expanded}));}}>
       <span className="step-number">{index+1}</span><span className="visual-step-title"><strong>{t(step.title)}</strong></span>
       {step.tool&&<span className="tag">{step.tool}</span>}<ChevronDown size={17} aria-hidden="true" className={expanded?'expanded-chevron':''}/>
      </button>
      {absent.length>0&&<Button size="sm" className="module-missing-action" aria-label={t('定位模块缺项')+' · '+t(step.title)} onClick={()=>locateMissing(step.id)}><i className="flow-dot missing" aria-hidden="true"/>{t('待补充')} · {absent.length}</Button>}
      {absent.length===0&&step.fields.length>0&&<span className="module-missing-action muted" aria-label={t('模块参数齐全')+' · '+t(step.title)}><i className="flow-dot ready" aria-hidden="true"/>{t('参数齐全')}</span>}
     </div>
     {!expanded&&primary.length>0&&<div className="module-field-preview" data-testid="module-field-preview">{primary.map(field=>{
      const absent=fieldMissing(field,parameters);
      return <button type="button" data-control="row" key={field.key} className={absent?'parameter-needs-input':undefined} onClick={()=>locateField(step.id,field.key)}>
       <span>{t(parameterDisplayLabel(field))}</span><strong>{absent?t('待补充'):moduleFieldValue(field,parameters,t)}{field.unit&&<> <small>{field.unit}</small></>}</strong>
      </button>;
     })}</div>}
     <div id={bodyId} className="visual-step-body" hidden={!expanded}>{expanded&&(
      <WorkflowInvocationEditor invocation={invocations.get(step.id)!} form={form} planningNotes={planningNotes}/>
     )}</div>
    </section>;
   })}</div>
   {requirements.length>0&&<Disclosure className="workflow-requirements" variant="section" summary={<>{t('待确认事项')} · {requirements.length}</>} summaryProps={{'data-testid':'workflow-requirements'}}>
    <ul>{requirements.map((requirement,index)=><li key={index}>{requirement}</li>)}</ul>
   </Disclosure>}
   {!moduleSteps.length?<EmptyState title={t('计算流程尚未填写')} body={t('等待 Agent 填写计算流程。')}/>:!visibleSteps.length&&<EmptyState title={t('没有匹配的步骤')} body={t('可清除搜索或查看全部步骤。')} action={<Button onClick={()=>{setQuery('');setOnlyMissing(false);}}>{t('查看全部步骤')}</Button>}/>}
  </section>

 {(task.roadmap?.steps?.length>0||originalFocus?.roadmap)&&<RoadmapExecutionPanel onEvidence={steps=>setToolEvidence({key:toolEvidenceKey,steps})} key={task.id} taskId={task.id} revision={toolEvidenceKey}
  nodes={task.roadmap?.steps??[]} environments={environments} defaultEnvironment={task.deployment?.config?.targetId} projectId={task.deployment?.config?.projectId}
  connected={worker} disabled={!!(!task.roadmap?.steps?.length||busy||saving||saveError||writeKind||editingRoadmap||native.unconfirmed||navigationBusy||stageUnsaved||compositionUnsaved||state.locked)} configured={clusterRoadmap||task.deployment?.config?.target==='local'}
  onConfigure={task.workflowVersion===2&&onDeploy?()=>onDeploy(task.id,true):undefined} configureDisabled={navigationBusy||busy||stageUnsaved}
  cluster={clusterRoadmap} historyScope={roadmapHistoryScope} viewActive={viewActive} historyFocus={originalFocus?.roadmap?originalFocus:undefined}
   onRun={onRoadmapRun} onMissingTool={clusterRoadmap&&onMissingTool?tool=>onMissingTool(task,tool):undefined} onMissingToolQuestion={clusterRoadmap&&onMissingToolQuestion?tool=>onMissingToolQuestion(task,tool):undefined} toolSetupRevision={toolSetupRevision} focusKey={roadmapReturnFocus}/>}
 {!worker&&<Notice compact className="workflow-offline"  data-testid="workflow-offline"><div><strong>{t('计算连接暂不可用')}</strong><p>{t(sourceUnavailable?desktopTaskSourceNotice(sourceUnavailable):legacyBinding?'此旧草稿缺少服务来源。请确认当前连接设置指向原服务，再连接并关联；参数和文件保持原样。':'已保存参数仍可查看和编辑；连接恢复后再核对文件与执行条件。')}</p></div>{!sourceUnavailable&&(!!onReconnect||legacyBinding)&&<Button  data-testid={legacyBinding?'connect-bind-draft':undefined} disabled={reconnecting||navigationBusy} onClick={()=>void reconnect()}>{t(reconnecting?'正在连接…':legacyBinding?'连接并关联此草稿':'重新连接')}</Button>}</Notice>}

 {(buildStageEditable||stageDrafts.includes('pygas.build'))&&<Disclosure className="workflow-native-stage" summary={<>{t('计算阶段与原生参数')}</>}><TaskStageEditor taskId={task.id} revision={task.parameterRevision||0} workerReady={worker} recoveryOnly={!buildStageEditable} disabled={buildStageEditable&&compositionUnsaved||busy||saving||saveError||state.locked} api={taskStageApi} onSaved={onRefresh}/></Disclosure>}
 {(task.workflowVersion===2&&(task.customCv?.id||importAsset)||retainedConsumer)&&<Disclosure className="consumer-stage-entry" summary={<>{t(task.customCv?.id||retainedConsumer?'采用实际构建产物，进入验证或原生采样':'补充输入文件')}</>}>{consumerStageEditable&&<ConsumerArtifactPicker taskId={task.id} revision={task.parameterRevision||0} workerReady={worker} disabled={compositionUnsaved||busy||saving||saveError||state.locked} language={getLanguage()} api={consumerArtifactApi} onAdopted={async()=>{await onRefresh();}}/>}{(consumerStageEditable||retainedConsumer)&&<ConsumerStageEditor taskId={task.id} revision={task.parameterRevision||0} workerReady={worker} recoveryOnly={!consumerStageEditable} disabled={consumerStageEditable&&compositionUnsaved||busy||saving||saveError||state.locked} language={getLanguage()} api={consumerStageApi} onSaved={onRefresh}/>} {importAsset&&<Button type="button"  disabled={compositionUnsaved||busy||saving||saveError||state.locked} onClick={()=>void importSupplementalFile().catch(onError)}>{t(task.customCv?.id?'导入消费端势模型或验证历史':'补充输入文件')}</Button>}</Disclosure>}
 {task.workflowVersion===2&&<Disclosure key={workspaceView.key} variant="section" className="workflow-secondary" data-testid="workflow-workspace-entry" open={workspaceOpen} summary={t('工作区与工具组')} onToggle={event=>{
   if(event.target!==event.currentTarget||!viewActive||workspaceViewRef.current!==workspaceView||!pageRef.current?.contains(event.currentTarget))return;
   const opened=event.currentTarget.open;
   setWorkspaceEntry(current=>opened?(current?.view===workspaceView?current:{view:workspaceView}):current?.view===workspaceView?undefined:current);
  }}>
   {workspaceOpen&&<WorkspacePanel projectSource={viewActive&&!sourceUnavailable?projectSource:undefined} onRecovered={onProjectRecovered} toolWorkflowFocus={workspaceFocus} historyScope={roadmapHistoryScope} task={task} worker={worker} busy={busy||saving||navigationBusy} onRefresh={onRefresh} onError={onError} onFrozenGroup={setFrozenGroup}/>}
  </Disclosure>}

 {filePreview&&<section className="card task-input-preview" data-testid="task-input-preview" aria-label={t('实际文件预览')} aria-busy={!!filePreview.loading}><div className="file-preview-heading"><h3>{t('实际文件预览')} · {filePreview.path.split(/[\\/]/).at(-1)}</h3><Button  onClick={()=>{previewSequence.current++;setFilePreview(null);}}>{t('关闭预览')}</Button></div><Disclosure summary={<>{t('完整路径')}</>}><p className="mono">{filePreview.value?.path||filePreview.path}</p></Disclosure>{filePreview.loading?<LoadingState label={t('读取实际文件中…')}/>:filePreview.error?<ErrorState title={t('文件尚未读取')} retained={t('本地修改仍保留。')} details={<pre>{filePreview.error}</pre>} action={<Button disabled={!worker} onClick={()=>void previewFile(filePreview.path)}>{t('重新读取')}</Button>}/>:filePreview.value&&<><p className="file-preview-identity">SHA256 · {filePreview.value.sha256} · {filePreview.value.size} bytes</p>{filePreview.value.reason&&<p>{filePreview.value.reason}</p>}{filePreview.value.binary?<p>{t('二进制文件，仅展示实际路径、大小与哈希。')}</p>:<><pre tabIndex={0} onMouseUp={e=>setEvidenceRange(evidencePreSelection(e.currentTarget))}>{filePreview.value.text??t('尚无可预览文本')}</pre>{filePreview.value.text&&<EvidenceSelection source={{kind:'taskInput',taskId:task.id,path:filePreview.path}} text={filePreview.value.text} range={evidenceRange}/>}</>}{filePreview.value.truncated&&<p>{t('文本已截断，仅预览文件开头。')}</p>}<p className="muted">{t('读取文件不代表构建、运行或科学验证通过。')}</p></>}</section>}
 {(noGraphPlanning||hasComposition)&&<Disclosure variant="section" className="workflow-secondary" data-testid="workflow-composition-entry" summary={t('pyGAS 类库与组合图')}>
  {noGraphPlanning&&<section data-testid="no-graph-planning-entry"><Button  disabled={navigationBusy||busy||saving||saveError||state.locked} onClick={()=>onAgent(t('请使用当前会话的实际结构和已登记 pyGAS 类库，在同一流程中准备可审核的 CV/Bias 组合图与源码。自行补齐可以从来源确定的技术设置；不构建、不运行。'))}>{t('在当前会话准备组合图')}</Button></section>}
 {hasComposition&&<PygasTaskComposer key={compositionOwner} task={task} worker={worker} disabled={busy||state.locked||saving||saveError} language={getLanguage()} onStateChange={value=>{if(ownerEpoch.current===owner&&serviceEpoch.current===service)setComposition({...value,owner:compositionOwner});}} onSaved={onRefresh} onError={onError} onDiscussion={onAgent} customCvInvoke={customCvInvoke} customProvider={customProvider} onCustomDiscussion={onCustomDiscussion} importAsset={importAsset}/>}
  </Disclosure>}
 {stageUnsaved&&<Notice compact severity="warning" data-testid="stage-draft-gate"><p>{t('阶段参数有未保存修改或待核对的保存结果。请先保存、核对或丢弃，再复核、部署或执行。')}</p>{stageDrafts.map(engine=><Button type="button"  key={engine} onClick={()=>{if(engine!=='pygas.build')writeSessionDraft(JSON.stringify(['consumer-stage-choice',task.id]),engine);const editor=pageRef.current?.querySelector<HTMLElement>(engine==='pygas.build'?'[data-testid="task-stage-editor"]':'[data-testid="consumer-stage-editor"]');if(editor){reveal(editor);editor.scrollIntoView({block:'start',behavior:'smooth'});}}}>{t('查看阶段草稿')} · {engine}</Button>)}</Notice>}
 {compositionBlocked&&<Notice compact>{t(compositionUnsaved?'先保存并完成组合图的来源与维度检查，再复核或部署当前流程。':'组合图尚未满足生成条件，请核对缺项与生成限制。')}</Notice>}

 {runStale&&<Notice compact className="workflow-observation"  data-testid="workflow-status-unavailable"><div><strong>{t('运行状态待核对')}</strong><p>{t(runObservation?.paused?'连续读取失败，已暂停自动查询。':'暂时无法获取最新状态；保留最近观测。')}{lastRun&&' '+t('最近观测')+' · '+new Date(lastRun.at).toLocaleString()}</p></div><Button  disabled={!runConnected||runObservation?.pending} onClick={()=>{if(runOwnerRef.current===runOwner)void runReader.current?.refresh();}}>{t('重新查询')}</Button></Notice>}
 {foreignPending()&&<Notice compact>{invocationText('原来源仍有待保存字段；请返回原来源核对。','Return to the original source to check its unsaved fields.')}</Notice>}
  {saveError&&!foreignPending()&&<ErrorState title={t('参数尚未保存，不能复核或执行。')} retained={t('修改已保留在本机，切换会话或重开后可重试保存。')} action={<Button disabled={!!writeKind} onClick={()=>void retrySave()}>{t('重试保存')}</Button>}/>}
 {(task.threadId||supportsLocalReview||task.review?.summary)&&<Disclosure variant="section" className="workflow-secondary local-review-entry" data-testid="workflow-review-entry" summary={t('复核输入')}>
  <p className="workflow-revision">{t('草稿版本')} · {task.parameterRevision||0}</p>
  <div className="button-row">
   {task.threadId&&<Button variant={task.workflowVersion!==2&&!canExecute?'primary':'secondary'} data-testid="review-workflow"
    loading={operation==='review'} disabled={compositionUnsaved||stageUnsaved||busy||state.locked||saving||saveError||!!writeKind||editingRoadmap||native.unconfirmed||task.review?.status==='reviewing'} onClick={()=>void review()}>
    {operation!=='review'&&<Sparkles size={16}/>}
    {t(operation==='review'?'正在打开 Agent 复核…':'让 Agent 复核')}</Button>}
   {supportsLocalReview&&localBuildReview.allowed&&<Button data-testid="open-local-review" aria-expanded={localReviewOpen}
    disabled={compositionBlocked||stageUnsaved||busy||state.locked||saving||saveError||!!writeKind||editingRoadmap||native.unconfirmed||missing.length>0}
    onClick={()=>{if(!stageUnsaved&&!writeLocked()&&!native.unconfirmed&&ownerEpoch.current===owner&&serviceEpoch.current===service)setLocalReviewOpen(reviewScope);}}>{t('人工核对输入（不发给模型）')}</Button>}
  </div>
  {supportsLocalReview&&localBuildReview.reason&&<Notice compact data-testid="local-review-ineligible">{t(localBuildReview.reason)}</Notice>}
  {(task.threadId||task.review?.summary)&&<Notice compact className="workflow-review-note"><strong>{t(task.review?.status==='reviewing'?'AI 正在复核':task.review?.status==='ready'&&task.review?.parameterRevision===task.parameterRevision?'Agent 复核完成':'等待 Agent 复核')}</strong>{task.review?.summary&&<span>{t(task.review.summary)}</span>}</Notice>}
  {localReady&&<Notice compact>{t('本地人工输入复核已确认；目标环境与实际产物仍须验证。')}</Notice>}
 {localReviewOpen&&supportsLocalReview&&localBuildReview.allowed&&<LocalInputReview key={reviewScope} taskId={task.id} workerReady={worker} editInProgress={compositionUnsaved||stageUnsaved||saving||saveError||!!writeKind||editingRoadmap||native.unconfirmed} api={localReviewApi} onClose={()=>setLocalReviewOpen(current=>current===reviewScope?null:current)} onShowGraph={()=>{const editor=pageRef.current?.querySelector<HTMLElement>('[data-testid="workflow-composition-entry"]');if(editor){reveal(editor);editor.scrollIntoView({block:'start',behavior:'smooth'});}}} onConfirmed={async()=>{if(ownerEpoch.current!==owner||serviceEpoch.current!==service)return;await onRefresh();if(ownerEpoch.current===owner&&serviceEpoch.current===service)setLocalReviewNonce(n=>n+1);}}/>}
 {localNotice&&localNoticeVisible&&<Notice compact role={localNotice.role} data-testid="local-review-status">{t(localNotice.message)}{localNotice.error&&<p>{t(localNotice.error)}</p>}</Notice>}
  </Disclosure>}
  <Disclosure variant="section" className="workflow-secondary workflow-run-actions" data-testid="workflow-run-entry" summary={t('部署与运行')}>
 {task.workflowVersion===2&&!(localNoticeVisible&&!navigationBusy&&!saving&&!missing.length&&!(localReady||task.review?.status==='ready'&&task.review?.parameterRevision===task.parameterRevision))&&<Notice compact  data-testid="deployment-readiness" >{t(navigationBusy?'Agent 正在同步当前会话，完成后可打开部署。':saving?'参数正在保存，可以先查看部署设置。':missing.length?'仍有缺项，可以先配置算力；运行前需补齐实际输入。':!(localReady||task.review?.status==='ready'&&task.review?.parameterRevision===task.parameterRevision)?'当前版本尚未复核；可直接运行，也可返回流程让 Agent 检查。':compositionBlocked?'CV/Bias 修改尚待保存或检查；可先配置部署。':'当前参数复核完成，可配置部署。')}</Notice>}
 {task.workflowVersion!==2&&<p className="muted" data-testid="execution-reason">{t(state.reason)}</p>}
  <div className="flow-actions">
  {task.workflowVersion===2?<Button variant="primary" tooltip={navigationBusy?t('正在同步会话，完成后可继续部署。'):undefined} data-testid="open-deployment" disabled={navigationBusy||busy||stageUnsaved||!!writeKind||editingRoadmap||native.unconfirmed} onClick={()=>{if(!stageUnsaved&&!writeLocked()&&!editingRoadmap&&!native.unconfirmed)onDeploy?.(task.id);}}><Play size={16}/>{t('配置当前任务运行')}</Button>
   :<Button variant={canExecute||!task.threadId?'primary':'secondary'} data-testid="execute-workflow" loading={operation==='execute'} disabled={compositionBlocked||stageUnsaved||busy||!canExecute} onClick={()=>void execute()}>
    {operation!=='execute'&&<Play size={16}/>}
    {t(operation==='execute'?'处理中…':'执行当前任务')}</Button>}
 </div>
 </Disclosure>
  {reconcileTarget&&<Notice compact announce={false}  data-testid="known-run-reconcile">{reconcileTarget.uncertain&&t('提交响应未确认，请核对原作业；不会自动重提。')}<Button  data-testid="reconcile-known-run" disabled={!reconcileConnected||reconciling||operation==='execute'} aria-busy={reconciling} onClick={()=>void reconcile()}><RefreshCw size={14}/>{t(reconciling?'处理中…':'核对运行状态')}</Button></Notice>}
 {task.artifacts?.length>0&&<Disclosure className="flow-artifacts" summary={<>{t('模块草稿与输入记录')} · {task.artifacts.length}</>}>{task.artifacts.map((a:any)=>['cluster-run','cluster-setup','run'].includes(a.kind)?<button data-control="row" className="tool-card" key={a.kind+':'+a.id} onClick={()=>a.kind==='cluster-run'?onCluster(a.id):a.kind==='cluster-setup'?onSetup(a.id):onRun(a.id)}>{a.name||a.engine||a.kind}<ArrowUpRight size={15}/></button>:<div className="tool-card artifact-record" key={a.kind+':'+a.id}>{a.name||a.engine||a.kind}</div>)}</Disclosure>}
 {artifact&&(!originalRunSource||!originalProject||worker&&!runSourceMatches)&&!run&&<Notice compact>{t('此作业记录的原服务尚待核对；不会改用当前连接。')}</Notice>}
 {run&&<Disclosure variant="section" className="workflow-secondary flow-run-status" data-testid="workflow-run-history" onToggle={event=>{setHistoryOpen(event.currentTarget.open);if(event.currentTarget.open)setHistoryOpened(true);}} summary={<span className="run-version-heading">{t(state.runCurrent?'当前版本作业':'历史作业')} · {run.status}<span className="tag">{state.runRevision===null?t('历史 · 版本未记录'):t('参数版本')+' '+state.runRevision}</span></span>}>
  {!state.runCurrent&&<p>{t('此作业属于之前的输入；当前参数需独立复核和执行。')}</p>}
  <p>{run.engine} · {run.id}</p>
  {'kind' in run&&<p>{t('输入契约验证')} · {run.validation?.status||'not_run'}</p>}
  <p>{t('计算节点预检')} · {runPreflight?.status||'not_run'}{runPreflight?.message&&' · '+runPreflight.message}</p>
  <p>{t('科学验证')} · {science.status??t('未记录')}</p>
  {science.historicalStatus&&<p>{t('历史验证回执原文')} · {science.historicalStatus}</p>}
  {!('kind' in run)&&<p>{t('输入契约检查')} · {run.validation?.status||'not_run'}{runValidationScope&&' · '+runValidationScope}</p>}
  {historyOpened&&!('kind' in run)&&!['draft','ready'].includes(run.status)&&<RunDetail sourceScope={boundRunScope} readOnly readRun={readHistoryRun} connected={runConnected&&!runStale&&historyOpen} viewActive={viewActive&&historyOpen} run={run} onError={onError} onRefresh={onRefresh} onOpenRun={onRun} onOpenWorkflow={onOpenWorkflow} workflowOrigin={runConnected&&!runStale&&originalRunSource?{sourceId:originalRunSource}:undefined}/>}
 </Disclosure>}
 </div>;
}
