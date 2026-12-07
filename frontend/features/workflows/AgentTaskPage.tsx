import Notice from '../../ui/Notice';
import {scientificRunPresentation} from '../../../contracts/compute/run-operation-receipt.mjs';
import {EmptyState, ErrorState, LoadingState} from '../../ui/States';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import {taskDraftStorage} from './task-draft-storage';
import {parameterDisplayLabel} from "../../ui/parameter-label.mjs";
import type {TaskRecord} from '../../../contracts/dto/deployment';

import Tooltip,{HelpTip} from "../../ui/Tooltip";
import {localBuildReviewEligibility} from "./local-build-review-eligibility.mjs";

import {stepMatchesQuery} from "./task-step-search.mjs";

import {legacyAuthoringBindingEligible,taskWorkerSource} from "../../../contracts/compute/task-worker-binding.mjs";

import WorkspacePanel from './WorkspacePanel';
import type {ToolEvidence} from './roadmap-tool-evidence';
import WorkflowRoadmap from './WorkflowRoadmap';
import WorkflowEntrySummary from './WorkflowEntrySummary';
import {keyWorkflowFields,workflowMissingTargets} from './workflow-entry-summary.mjs';
import RoadmapExecutionPanel from './RoadmapExecutionPanel';
import type {FrozenGroupView} from './roadmap-layout';
import type {ToolGroupRecord} from '../../../contracts/dto/tools';
import type {ToolWorkflowFocus} from "./useToolWorkflowNavigation";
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
import {useEffect,useRef,useState} from 'react';
import {Sparkles,ArrowUpRight,Play,ChevronDown,RefreshCw} from 'lucide-react';
import {partitionFields} from "../../ui/task-fields.mjs";
import {normalizeSteps,missingRequirements,setParameter,fieldMissing,parameterValue,workflowMissing} from "../../../contracts/workflows/task-fields.mjs";

import {taskApi} from '../../api/task-client';
import {toolGroups} from '../../api/tools';
import {api} from '../../api/worker';
import {type Environment} from '../../../contracts/dto/compute';
import {type Run,type ClusterRun} from '../../../contracts/dto/runs';
import {type TaskInputReadResult} from '../../../contracts/dto/workspace';
import {GroupedParameterFields,workflowFileView} from "../../ui/ParameterFields";
import {workflowOutbox} from "./draft-outbox.mjs";

import {reviewState} from "./review-state.mjs";

import {knownRunReconcile,knownRunReconcileScope} from "../../../contracts/workflows/known-run-reconcile.mjs";

import {ObservedRead,type ReadObservation} from "../../api/observed-read.mjs";

import RunDetail from "../runs/RunDetail";
import {hasLegacyAotiValidationScope} from '../runs/validation-scope';
import PygasTaskComposer,{taskHasComposition,type CompositionState} from "../pygas/PygasTaskComposer";
import {getLanguage,t} from "../../ui/i18n";
import {useTaskPygasDirty} from "../pygas/pygas-local-draft";
export default function AgentTaskPage({worker,runSourceScope,projectSource,onProjectRecovered,task,environments,onReconnect,onBindDraft,onError,onRun,onCluster,onSetup,onReview,onRefresh,onDeploy,roadmapReturnFocus,navigationBusy=false,toolWorkflowFocus,onOpenWorkflow,viewActive=true,onAgent,customCvInvoke,customProvider,onCustomDiscussion,importAsset,onMissingTool,onMissingToolQuestion,toolSetupRevision}:{runSourceScope:string;projectSource?:string;onProjectRecovered?:()=>void|Promise<void>;customCvInvoke?:CustomCvInvoke;customProvider?:CustomProvider;onCustomDiscussion?:(request:{taskId:string;reason:'formula'|'stable_phase';includePrivate:boolean;entryId?:string})=>void;importAsset?:(request:{taskId:string})=>Promise<CompositionAssetImportResult>;onDeploy?:(id:string,fromRoadmap?:boolean)=>void;roadmapReturnFocus?:string;navigationBusy?:boolean;toolWorkflowFocus?:ToolWorkflowFocus;onOpenWorkflow?:(runId:string)=>void;viewActive?:boolean;worker:boolean;onReconnect?:()=>void|Promise<void>;onBindDraft?:(id:string)=>void|Promise<void>;task:any;environments:Environment[];theme:string;onError:(e:unknown)=>void;onRun:(id:string)=>void;onCluster:(id:string)=>void;onSetup:(id:string)=>void;onAgent:(text:string)=>void;onReview:(task:any)=>void;onReplace:(run:Run)=>void;onRefresh:()=>void|Promise<void>;onMissingTool?:(task:any,tool:string,temporaryStep?:string)=>void;onMissingToolQuestion?:(task:any,tool?:string)=>void;toolSetupRevision?:string}){
 const [toolEvidence,setToolEvidence]=useState<{key:string;steps:Record<string,ToolEvidence>}|null>(null);
 const groupId=task.roadmap?.tool_group?.id,groupVersion=task.roadmap?.tool_group?.version;
 const [boundGroup,setBoundGroup]=useState<ToolGroupRecord>();
 useEffect(()=>{
  if(!groupId||!groupVersion)return;
  let current=true;
  void toolGroups.read(groupId,groupVersion).then(record=>{if(current)setBoundGroup(record);},()=>{if(current)setBoundGroup(undefined);});
  return ()=>{current=false;};
 },[groupId,groupVersion]);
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
 const [outbox]=useState(()=>workflowOutbox(task.id,taskDraftStorage));
 const [query,setQuery]=useState(''),[onlyMissing,setOnlyMissing]=useState(false);
 const [frozenGroup,setFrozenGroup]=useState<FrozenGroupView|null>(null);
 const [reconnecting,setReconnecting]=useState(false);
 const legacyBinding=!!onBindDraft&&legacyAuthoringBindingEligible(task);
 async function reconnect(){if(reconnecting||(!onReconnect&&!onBindDraft))return;setReconnecting(true);try{if(legacyBinding&&onBindDraft)await onBindDraft(task.id);else await onReconnect?.();}finally{if(alive.current)setReconnecting(false);}}
 const [editReceipt,setEditReceipt]=useState<{taskId:string;revision:number;manualEdits?:Readonly<Record<string,number>>}>();
 const manualEdits=editReceipt&&editReceipt.taskId===task.id&&editReceipt.revision>(task.parameterRevision??0)
  ?editReceipt.manualEdits:task.manualEdits;
 function rememberEditReceipt(saved:TaskRecord|undefined){
  if(!saved||saved.id!==task.id||typeof saved.parameterRevision!=='number'||!Number.isSafeInteger(saved.parameterRevision))return;
  const receipt={taskId:task.id,revision:saved.parameterRevision,manualEdits:saved.manualEdits};
  setEditReceipt(previous=>previous&&previous.taskId===task.id&&previous.revision>receipt.revision?previous:receipt);
 }
 const [parameters,setParameters]=useState<Record<string,any>>(()=>outbox.apply(task.parameters||{})),[saving,setSaving]=useState(false),[operation,setOperation]=useState<'review'|'execute'|null>(null),[saveError,setSaveError]=useState(()=>outbox.pendingCount>0),[run,setRun]=useState<Run|ClusterRun|null>(null),[open,setOpen]=useState<Record<string,boolean>>({});
 const busy=operation!==null,reviewFlight=useRef(false);
 const toolEvidenceKey=JSON.stringify([task.id,task.parameterRevision,parameters,task.deployment,task.roadmap,worker,runSourceScope,toolSetupRevision,stageUnsaved,!!compositionUnsaved]);
 const pageRef=useRef<HTMLDivElement>(null),previewSequence=useRef(0),previewOwner=useRef('');
 const [localReviewOpen,setLocalReviewOpen]=useState(false),[localReviewNonce,setLocalReviewNonce]=useState(0);const localReviewStatus=useLocalReviewStatus(task,worker,localReviewNonce),localReady=currentLocalReview(task,localReviewStatus);
 useEffect(()=>{setLocalReviewOpen(false);},[task.id,supportsLocalReview,localBuildReview.allowed]);
 const [filePreview,setFilePreview]=useState<{path:string;loading?:boolean;value?:TaskInputReadResult;error?:string}|null>(null);
 const [evidenceRange,setEvidenceRange]=useState<EvidenceLineRange|null>(null);
 const fileScope=JSON.stringify([task.id,task.parameterRevision,task.updatedAt]);if(previewOwner.current!==fileScope){previewOwner.current=fileScope;previewSequence.current++;}
 useEffect(()=>{setFilePreview(null);return()=>{previewSequence.current++;};},[fileScope]);
 async function previewFile(path:string){const sequence=++previewSequence.current,scope=previewOwner.current;setEvidenceRange(null);setFilePreview({path,loading:true});try{const value=await taskApi.readInput({taskId:task.id,path});if(sequence===previewSequence.current&&scope===previewOwner.current)setFilePreview({path,value});}catch(error){if(sequence===previewSequence.current&&scope===previewOwner.current)setFilePreview({path,error:error instanceof Error?error.message:String(error)});}}
 const alive=useRef(true),latest=useRef(task);latest.current=task;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 // Join a save already started by this workflow's previous view. Never replay a failed save on mount.
 useEffect(()=>{const pending=outbox.activeSave;if(!pending)return;let current=true;setSaving(true);void pending.then(saved=>{if(current){rememberEditReceipt(saved);setParameters(outbox.apply(saved?.parameters||latest.current.parameters||{}));setSaveError(outbox.pendingCount>0);}},()=>{if(current)setSaveError(true);}).finally(()=>{if(current)setSaving(false);});return()=>{current=false;};},[outbox]);
 const steps=normalizeSteps(task.steps?.length?task.steps:task.plan?.map((s:any)=>s.step)||[],parameters,task.missingFields||[]);
 const fileView=workflowFileView(steps,parameters,task.workflowVersion===2?task.steps||[]:undefined);
 const missing=workflowMissing(steps,parameters,task.missingFields||[]);
 const requirements=missingRequirements(task.missingFields||[]);
 const artifact=task.artifacts?.filter((a:any)=>['run','cluster-run'].includes(a.kind)).at(-1);
 useEffect(()=>{setOpen(old=>{let changed=false;const next={...old};for(const step of normalizeSteps(task.steps?.length?task.steps:task.plan?.map((s:any)=>s.step)||[],task.parameters||{},task.missingFields||[])){if(!(step.id in next)){next[step.id]=false;changed=true;}}return changed?next:old;});},[task.id,task.updatedAt]);
 useEffect(()=>{setParameters(outbox.apply(task.parameters||{}));},[task.id,task.updatedAt]);
 const boundRunScope=task.workerSourceId?JSON.stringify(['worker-source',task.workerSourceId]):runSourceScope;
 const runConnected=worker&&boundRunScope===runSourceScope;
 const [runObservation,setRunObservation]=useState<ReadObservation<Run|ClusterRun>|null>(null),runReader=useRef<ObservedRead<Run|ClusterRun>|null>(null),workerRef=useRef(runConnected);workerRef.current=runConnected;
 useEffect(()=>{setRun(null);setRunObservation(null);if(!artifact)return;const reader=new ObservedRead(async()=>{const value=await api<Run|ClusterRun>('POST',artifact.kind==='cluster-run'?'/api/cluster/status':'/api/run/status',{run_id:artifact.id});if(value?.id!==artifact.id)throw Error('Unexpected run identity');return value;},value=>{setRunObservation(value);if(value.value)setRun(value.value);});runReader.current=reader;reader.setConnected(workerRef.current);return()=>{reader.dispose();if(runReader.current===reader)runReader.current=null;};},[task.id,boundRunScope,artifact?.id,artifact?.kind]);
 useEffect(()=>{runReader.current?.setConnected(runConnected);},[runConnected]);
 async function flush(){
  setSaving(outbox.pendingCount>0);try{const saved=await outbox.flush(changes=>taskApi.edit({id:task.id,changes}));if(alive.current){rememberEditReceipt(saved);setParameters(outbox.apply(saved?.parameters||latest.current.parameters||{}));setSaveError(false);}return saved;
  }catch(error){if(alive.current){setSaveError(true);onError(error);}throw error;}finally{if(alive.current)setSaving(false);}
 }
 function patch(key:string,value:any){previewSequence.current++;setFilePreview(null);try{outbox.stage(key,value);setParameters(old=>setParameter(old,key,value));setSaveError(false);void flush().catch(()=>{});}catch(error){setSaveError(true);onError(error);}}
 const chooseWorkflowFile=task.workflowVersion===2&&worker&&task.authoring?.inputRoot&&importAsset?async()=>{
  const receipt=await importAsset({taskId:task.id});
  return alive.current&&receipt.taskId===task.id&&!receipt.cancelled?receipt.asset?.path??null:null;
 }:undefined;
 async function importSupplementalFile(){
  const result=await importAsset?.({taskId:task.id});
  if(!alive.current||!result||result.taskId!==task.id||result.cancelled||!result.asset)return;
  if(!task.customCv?.id&&!retainedConsumer){
   const current=outbox.apply(latest.current.parameters||{}),files=Array.isArray(current.files)?current.files:[];
   if(!files.includes(result.asset.path))patch('files',[...files,result.asset.path]);
  }
  await onRefresh();
 }
 async function review(){
  if(reviewFlight.current||compositionUnsaved||stageUnsaved||busy||!task.threadId)return;
  reviewFlight.current=true;setOperation('review');
  try{await flush();if(outbox.pendingCount)throw Error('先保存当前参数再复核');const saved=await taskApi.read(task.id);if(alive.current&&latest.current.id===task.id)onReview(saved);}
  catch(error){if(alive.current&&latest.current.id===task.id)onError(error);}
  finally{reviewFlight.current=false;if(alive.current)setOperation(null);}
 }
 async function retrySave(){await flush().catch(()=>{});}
 async function execute(){if(busy||compositionBlocked||stageUnsaved||!artifact)return;setOperation('execute');try{const result=await taskApi.execute({taskId:task.id,artifactId:artifact.id});setRun(result);await onRefresh();}catch(e){onError(e);}finally{setOperation(null);}}
 const reconcileTarget=knownRunReconcile(task),reconcileScope=knownRunReconcileScope(task,worker);
 const [reconciling,setReconciling]=useState(false),reconcileOwner=useRef(reconcileScope),reconcileSequence=useRef(0),reconcilePending=useRef(false);
 if(reconcileOwner.current!==reconcileScope){reconcileOwner.current=reconcileScope;reconcileSequence.current++;reconcilePending.current=false;}
 useEffect(()=>{setReconciling(false);return()=>{reconcileSequence.current++;reconcilePending.current=false;};},[reconcileScope]);
 useEffect(()=>window.studio?.onEvent(event=>{if(event.method==='studio/workerConnected'){reconcileSequence.current++;reconcilePending.current=false;setReconciling(false);}}),[]);
 async function reconcile(){if(!worker||!reconcileTarget||reconcilePending.current)return;const ticket=++reconcileSequence.current,owner=reconcileScope;reconcilePending.current=true;setReconciling(true);const current=()=>alive.current&&ticket===reconcileSequence.current&&owner===reconcileOwner.current;try{await taskApi.linkRun(reconcileTarget.request);if(current())await onRefresh();}catch(e){if(current())onError(e);}finally{if(current()){reconcilePending.current=false;setReconciling(false);}}}
 const runStale=!!runObservation&&(!runObservation.connected||!!runObservation.error);
 const state=reviewState({worker:worker&&!runStale,saving,saveError,missing,task,artifact,run}),canExecute=state.canExecute;
 const science=scientificRunPresentation(run);
 const runPreflight=run&&('kind' in run?(Object.hasOwn(run,'compute_node_validation')?run.compute_node_validation:run.scientific_validation):run.execution_check);
 const runValidationScope=run&&!('kind' in run)
  ?(hasLegacyAotiValidationScope(run)?t('旧 AOTI 回执未记录独立有限差分。'):run.validation?.scope):undefined;
 const localNotice=localReviewNotice(task,localReviewStatus,busy),localNoticeVisible=!!localNotice&&(localReviewStatus.phase==='error'||!(task.review?.status==='ready'&&task.review?.parameterRevision===task.parameterRevision));
 const stages=['定义目标','补齐输入','复核输入','执行验证','运行与结果'];
 const visibleStage=localReady&&state.stage===2&&!saving&&!saveError&&!missing.length?3:state.stage,visibleReason=localReady?'本地人工输入复核已确认；目标环境与实际产物仍须验证。':!saving&&!saveError&&!missing.length&&localNoticeVisible&&localNotice?localNotice.message:state.reason;
 const visibleSteps=steps.filter(step=>(!onlyMissing||step.fields.some(field=>fieldMissing(field,parameters)))&&stepMatchesQuery(step,parameters,query));
 function fieldSummary(field:any){const value=parameterValue(parameters,field.key);if((field.type==='file'||/(?:^|[._])(?:file|path)$/.test(field.key)||/^[A-Za-z]?:?[\\/]/.test(String(value)))&&typeof value==='string')return value.split(/[\\/]/).at(-1);if(Array.isArray(value)&&(field.type==='files'||field.key==='files'||value.length>0&&value.every(v=>typeof v==='string'&&/^(?:[A-Za-z]:)?[\\/]/.test(v))))return value.length+' '+t('个文件')+' · '+value.slice(0,2).map(path=>String(path).split(/[\\/]/).at(-1)).join(', ')+(value.length>2?'…':'');if(Array.isArray(value)&&value.some(Array.isArray)){
  const width=Array.isArray(value[0])?value[0].length:0;
  return value.every(row=>Array.isArray(row)&&row.length===width)?value.length+' × '+width:value.length+' '+t('行');
 }if(value&&typeof value==='object'&&!Array.isArray(value))return t('展开查看');
 if(Array.isArray(value)&&value.length>6){
  const consecutive=value.every((item,index)=>Number.isSafeInteger(item)&&(index===0||item===value[index-1]+1));
  return value.length+' '+t('项')+' · '+(consecutive?value[0]+'–'+value[value.length-1]:value.slice(0,3).map(item=>item&&typeof item==='object'?t('展开查看'):String(item).slice(0,24)).join(', ')+'…');
 }return Array.isArray(value)?value.join(', '):String(value??'—');}
 const overviewFields=keyWorkflowFields(steps,parameters),missingTargets=workflowMissingTargets(steps,parameters);
 function locateField(stepId:string,key:string){
  const page=pageRef.current;
  setOnlyMissing(false);setQuery('');setOpen(old=>({...old,[stepId]:true}));
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
   if(!page||page!==pageRef.current||!page.getClientRects().length)return;
   const element=page.querySelector<HTMLElement>('[data-field="'+CSS.escape(key)+'"]');
   if(!element)return;
   const control=element.querySelector<HTMLElement>(':is(input,textarea,select,button):enabled');
   for(let owner:HTMLElement|null=control||element;owner&&owner!==page;owner=owner.parentElement){
    if(owner instanceof HTMLDetailsElement)owner.open=true;
   }
   element.scrollIntoView({block:'center',behavior:'smooth'});
   if(!control)element.tabIndex=-1;
   (control||element).focus({preventScroll:true});
  }));
 }
 function locateRequirements(){
  const section=pageRef.current?.querySelector<HTMLElement>('.workflow-requirements');
  section?.scrollIntoView({block:'center',behavior:'smooth'});section?.focus({preventScroll:true});
 }
 function locateMissing(stepId?:string){
  const target=missingTargets.find(({step})=>!stepId||step.id===stepId);
  if(target)locateField(target.step.id,target.field.key);
  else if(!stepId)locateRequirements();
 }

 function locateRoadmapField(path:string){
  const step=steps.find(item=>item.fields.some(field=>field.key===path));
  if(step)locateField(step.id,path);
  else if(/^files\.\d+$/.test(path))locateRoadmapField('files');
 }
 return <div ref={pageRef} className="page agent-task-page" data-testid="agent-task-page">
 <WorkflowRoadmap evidence={toolEvidence?.key===toolEvidenceKey?toolEvidence.steps:undefined} onSetup={clusterRoadmap&&onMissingTool?(step,tool,temporary)=>onMissingTool(task,tool,temporary?step:undefined):undefined} key={task.id} taskId={task.id} name={task.name} roadmap={task.roadmap} parameters={parameters}
  boundGroup={boundGroup?.id===groupId&&boundGroup?.version===groupVersion?boundGroup:undefined}
  group={worker&&frozenGroup?.taskId===task.id&&frozenGroup?.workspaceId===task.workspace?.id?frozenGroup?.record:undefined}
  fields={steps.flatMap(step=>step.fields.map(field=>field.key))} onField={locateRoadmapField} onDiscuss={onAgent}
  onSaved={task.workflowVersion===2?onRefresh:undefined} editDisabled={!!(busy||saving||navigationBusy)}
  onPlan={()=>onAgent(t('请根据当前需求从目标产物倒推，在同一计算流程保存流程图，标出每次工具执行、输入来源和仍需我确认或提供的内容。'))}/>
 <WorkflowEntrySummary roadmap={task.roadmap} missing={missingTargets} requirementCount={requirements.length} onField={locateField} onRequirements={locateRequirements}/>
 {overviewFields.length>0&&<section className="workflow-key-parameters" data-testid="workflow-key-parameters" aria-label={t('关键参数')}><div className="workflow-summary-heading"><h3>{t('关键参数')}</h3><HelpTip label={t('关键参数')} content={t('点击参数定位并修改')}/></div><div className="workflow-summary-grid">{overviewFields.map(({step,field})=><button type="button" data-control="row" key={field.key} className={fieldMissing(field,parameters)?'parameter-needs-input':''} onClick={()=>locateField(step.id,field.key)}><span>{t(parameterDisplayLabel(field))}{field.unit&&' · '+field.unit}</span><strong>{fieldMissing(field,parameters)?t('待补充'):fieldSummary(field)}</strong></button>)}</div></section>}
 {task.roadmap?.steps?.length>0&&<RoadmapExecutionPanel onEvidence={steps=>setToolEvidence({key:toolEvidenceKey,steps})} key={task.id} taskId={task.id} revision={toolEvidenceKey}
  nodes={task.roadmap.steps} environments={environments} defaultEnvironment={task.deployment?.config?.targetId} projectId={task.deployment?.config?.projectId}
  connected={worker} disabled={!!(busy||saving||saveError||navigationBusy||stageUnsaved||compositionUnsaved||state.locked)} configured={clusterRoadmap||task.deployment?.config?.target==='local'}
  onConfigure={task.workflowVersion===2&&onDeploy?()=>onDeploy(task.id,true):undefined} configureDisabled={navigationBusy||busy||stageUnsaved}
  cluster={clusterRoadmap} onRun={clusterRoadmap?onCluster:onRun} onMissingTool={clusterRoadmap&&onMissingTool?tool=>onMissingTool(task,tool):undefined} onMissingToolQuestion={clusterRoadmap&&onMissingToolQuestion?tool=>onMissingToolQuestion(task,tool):undefined} toolSetupRevision={toolSetupRevision} focusKey={roadmapReturnFocus||(toolWorkflowFocus?.roadmap?toolWorkflowFocus.nonce:undefined)}/>}
 {!worker&&<Notice compact className="workflow-offline"  data-testid="workflow-offline"><div><strong>{t('计算连接暂不可用')}</strong><p>{t(legacyBinding?'此旧草稿缺少服务来源。请确认当前连接设置指向原服务，再连接并关联；参数和文件保持原样。':'已保存参数仍可查看和编辑；连接恢复后再核对文件与执行条件。')}</p></div>{(!!onReconnect||legacyBinding)&&<Button  data-testid={legacyBinding?'connect-bind-draft':undefined} disabled={reconnecting||navigationBusy} onClick={()=>void reconnect()}>{t(reconnecting?'正在连接…':legacyBinding?'连接并关联此草稿':'重新连接')}</Button>}</Notice>}
 <section className="workflow-overview" data-testid="workflow-overview">
  <div className="workflow-stage-title"><div><span>{t('当前阶段')}</span><h2>{t(stages[visibleStage])}</h2></div><span className="workflow-revision">{t('草稿版本')} {task.parameterRevision||0}</span></div>
  {(!localNoticeVisible||visibleReason!==localNotice?.message)&&<p data-testid="execution-reason">{t(visibleReason)}</p>}
  <ol className="workflow-pipeline" aria-label={t('当前阶段')}>{stages.map((name,index)=><li key={name} className={index===visibleStage?'current':index<visibleStage?'previous':''} aria-current={index===visibleStage?'step':undefined}><span>{index+1}</span>{t(name)}</li>)}</ol>
 </section>
 {(buildStageEditable||stageDrafts.includes('pygas.build'))&&<Disclosure className="workflow-native-stage" summary={<>{t('计算阶段与原生参数')}</>}><TaskStageEditor taskId={task.id} revision={task.parameterRevision||0} workerReady={worker} recoveryOnly={!buildStageEditable} disabled={buildStageEditable&&compositionUnsaved||busy||saving||saveError||state.locked} api={taskStageApi} onSaved={onRefresh}/></Disclosure>}
 {(task.workflowVersion===2&&(task.customCv?.id||importAsset)||retainedConsumer)&&<Disclosure className="consumer-stage-entry" summary={<>{t(task.customCv?.id||retainedConsumer?'采用实际构建产物，进入验证或原生采样':'补充输入文件')}</>}>{consumerStageEditable&&<ConsumerArtifactPicker taskId={task.id} revision={task.parameterRevision||0} workerReady={worker} disabled={compositionUnsaved||busy||saving||saveError||state.locked} language={getLanguage()} api={consumerArtifactApi} onAdopted={async()=>{await onRefresh();}}/>}{(consumerStageEditable||retainedConsumer)&&<ConsumerStageEditor taskId={task.id} revision={task.parameterRevision||0} workerReady={worker} recoveryOnly={!consumerStageEditable} disabled={consumerStageEditable&&compositionUnsaved||busy||saving||saveError||state.locked} language={getLanguage()} api={consumerStageApi} onSaved={onRefresh}/>} {importAsset&&<Button type="button"  disabled={compositionUnsaved||busy||saving||saveError||state.locked} onClick={()=>void importSupplementalFile().catch(onError)}>{t(task.customCv?.id?'导入消费端势模型或验证历史':'补充输入文件')}</Button>}</Disclosure>}
 {task.workflowVersion===2&&<WorkspacePanel projectSource={viewActive?projectSource:undefined} onRecovered={onProjectRecovered} toolWorkflowFocus={toolWorkflowFocus?.task_id===task.id&&!toolWorkflowFocus?.roadmap?toolWorkflowFocus:undefined} task={task} worker={worker} busy={busy||saving||navigationBusy} onRefresh={onRefresh} onError={onError} onFrozenGroup={setFrozenGroup}/>}
 <div className="flow-filters"><input aria-label={t('搜索流程参数')} placeholder={t('搜索步骤、参数或文件…')} value={query} onChange={e=>setQuery(e.target.value)}/><label><input type="checkbox" checked={onlyMissing} onChange={e=>setOnlyMissing(e.target.checked)}/>{t('只看缺项')}</label><Button  disabled={!missing.length} onClick={()=>locateMissing()}>{t('定位缺项')} · {missing.length}</Button></div>
 {filePreview&&<section className="card task-input-preview" data-testid="task-input-preview" aria-label={t('实际文件预览')} aria-busy={!!filePreview.loading}><div className="file-preview-heading"><h3>{t('实际文件预览')} · {filePreview.path.split(/[\\/]/).at(-1)}</h3><Button  onClick={()=>{previewSequence.current++;setFilePreview(null);}}>{t('关闭预览')}</Button></div><Disclosure summary={<>{t('完整路径')}</>}><p className="mono">{filePreview.value?.path||filePreview.path}</p></Disclosure>{filePreview.loading?<LoadingState label={t('读取实际文件中…')}/>:filePreview.error?<ErrorState title={t('文件尚未读取')} retained={t('本地修改仍保留。')} details={<pre>{filePreview.error}</pre>} action={<Button disabled={!worker} onClick={()=>void previewFile(filePreview.path)}>{t('重新读取')}</Button>}/>:filePreview.value&&<><p className="file-preview-identity">SHA256 · {filePreview.value.sha256} · {filePreview.value.size} bytes</p>{filePreview.value.reason&&<p>{filePreview.value.reason}</p>}{filePreview.value.binary?<p>{t('二进制文件，仅展示实际路径、大小与哈希。')}</p>:<><pre tabIndex={0} onMouseUp={e=>setEvidenceRange(evidencePreSelection(e.currentTarget))}>{filePreview.value.text??t('尚无可预览文本')}</pre>{filePreview.value.text&&<EvidenceSelection source={{kind:'taskInput',taskId:task.id,path:filePreview.path}} text={filePreview.value.text} range={evidenceRange}/>}</>}{filePreview.value.truncated&&<p>{t('文本已截断，仅预览文件开头。')}</p>}<p className="muted">{t('读取文件不代表构建、运行或科学验证通过。')}</p></>}</section>}
 {noGraphPlanning&&<section className="card" data-testid="no-graph-planning-entry"><strong>{t('pyGAS 类库与组合图')}</strong><Button  disabled={navigationBusy||busy||saving||saveError||state.locked} onClick={()=>onAgent(t('请使用当前会话的实际结构和已登记 pyGAS 类库，在同一流程中准备可审核的 CV/Bias 组合图与源码。自行补齐可以从来源确定的技术设置；不构建、不运行。'))}>{t('在当前会话准备组合图')}</Button></section>}
 {hasComposition&&<PygasTaskComposer key={compositionOwner} task={task} worker={worker} disabled={busy||state.locked||saving||saveError} language={getLanguage()} onStateChange={value=>setComposition({...value,owner:compositionOwner})} onSaved={onRefresh} onError={onError} onDiscussion={onAgent} customCvInvoke={customCvInvoke} customProvider={customProvider} onCustomDiscussion={onCustomDiscussion} importAsset={importAsset}/>}
 {stageUnsaved&&<Notice compact severity="warning" data-testid="stage-draft-gate"><p>{t('阶段参数有未保存修改或待核对的保存结果。请先保存、核对或丢弃，再复核、部署或执行。')}</p>{stageDrafts.map(engine=><Button type="button"  key={engine} onClick={()=>{if(engine!=='pygas.build')writeSessionDraft(JSON.stringify(['consumer-stage-choice',task.id]),engine);const editor=pageRef.current?.querySelector<HTMLElement>(engine==='pygas.build'?'[data-testid="task-stage-editor"]':'[data-testid="consumer-stage-editor"]');const details=editor?.closest('details');if(details)details.open=true;editor?.scrollIntoView({block:'start',behavior:'smooth'});}}>{t('查看阶段草稿')} · {engine}</Button>)}</Notice>}
 {compositionBlocked&&<Notice compact>{t(compositionUnsaved?'先保存并完成组合图的来源与维度检查，再复核或部署当前流程。':'组合图尚未满足生成条件，请核对缺项与生成限制。')}</Notice>}
 <div className="flow-legend"><span><i className="flow-dot missing"/>{t('需要参数')}</span><Tooltip content={t('绿色表示参数齐全，实际科学验证在执行时进行。')}><span><i className="flow-dot ready"/>{t('参数齐全')}</span></Tooltip></div>
 <div className="visual-flow" data-testid="visual-flow">{visibleSteps.map(step=>{const index=steps.findIndex(s=>s.id===step.id);
  const grouped=partitionFields(step.fields),ordered=[...grouped.primary,...grouped.advanced],absent=ordered.filter(field=>fieldMissing(field,parameters)),expanded=open[step.id]??false;
  return <section key={step.id} className={'visual-flow-step '+(absent.length?'needs-parameters':'parameters-ready')}><div className="visual-step-header">{absent.length?<Button variant="icon" size="sm" tooltip={t('点击定位第一个缺项')} className="step-status" aria-label={t('定位模块缺项')+' · '+t(step.title)}  onClick={()=>locateMissing(step.id)}><i className="flow-dot missing" aria-hidden="true"/></Button>:<span className="step-status step-status-complete" role="img" aria-label={t('模块参数齐全')+' · '+t(step.title)} title={t('参数齐全')}><i className="flow-dot ready" aria-hidden="true"/></span>}<button data-control="disclosure" className="visual-step-heading" aria-expanded={expanded} onClick={()=>setOpen(old=>({...old,[step.id]:!expanded}))}><span className="step-number">{index+1}</span><span className="visual-step-title"><strong>{t(step.title)}</strong><small>{absent.length?t('需要参数')+' · '+absent.length+' '+t('项')+' · '+absent.slice(0,2).map(f=>t(parameterDisplayLabel(f))).join('、'):(grouped.primary.length?grouped.primary:step.fields).slice(0,3).map(f=>t(parameterDisplayLabel(f))+': '+fieldSummary(f)+(f.unit?' '+f.unit:'')).join(' · ')||t('流程步骤')}</small></span>{step.tool&&<span className="tag">{step.tool}</span>}<ChevronDown size={17} className={expanded?'expanded-chevron':''}/></button></div>{expanded&&<div className="visual-step-body">{step.description&&<Disclosure className="workflow-planning-notes" summary={<>{t('规划说明')}</>}><p>{step.description}</p></Disclosure>}<GroupedParameterFields compact fileView={fileView} manualEdits={manualEdits} fields={step.fields} parameters={parameters} onChange={patch} onError={onError} onChooseFile={chooseWorkflowFile} onPreview={!saving&&!saveError?previewFile:undefined} disabled={busy||state.locked}/>{!step.fields.length&&<p className="muted">{t('此步骤暂无参数；可在对话中补充。')}</p>}</div>}</section>;
 })}</div>
 {requirements.length>0&&<section className="workflow-requirements" tabIndex={-1} data-testid="workflow-requirements"><h3><i className="flow-dot missing"/>{t('Agent 记录的待确认事项')}</h3><p>{t('以下保留 Agent 记录的原始事项；工作区与文件导入状态以上方已保存记录为准，其余未完成工作仍需补充并复核。')}</p><ul>{requirements.map((requirement,index)=><li key={index}>{requirement}</li>)}</ul></section>}
 {!steps.length?<EmptyState title={t('计算流程尚未填写')} body={t('等待 Agent 填写计算流程。')}/>:!visibleSteps.length&&<EmptyState title={t('没有匹配的步骤')} body={t('可清除搜索或查看全部步骤。')} action={<Button onClick={()=>{setQuery('');setOnlyMissing(false);}}>{t('查看全部步骤')}</Button>}/>}
 {runStale&&<Notice compact className="workflow-observation"  data-testid="workflow-status-unavailable"><div><strong>{t('运行状态待核对')}</strong><p>{t(runObservation?.paused?'连续读取失败，已暂停自动查询。':'暂时无法获取最新状态；保留最近观测。')}{runObservation?.observedAt&&' '+t('最近观测')+' · '+new Date(runObservation.observedAt).toLocaleString()}</p></div><Button  disabled={!worker||runObservation?.pending} onClick={()=>void runReader.current?.refresh()}>{t('重新查询')}</Button></Notice>}
 {saveError&&<ErrorState title={t('参数尚未保存，不能复核或执行。')} retained={t('修改已保留在本机，切换会话或重开后可重试保存。')} action={<Button onClick={()=>void retrySave()}>{t('重试保存')}</Button>}/>}
 {(task.threadId||supportsLocalReview||task.review?.summary)&&<section className="local-review-entry" aria-label={t('复核输入')}>
  <h3>{t('复核输入')}</h3>
  <div className="button-row">
   {task.threadId&&<Button variant={task.workflowVersion!==2&&!canExecute?'primary':'secondary'} data-testid="review-workflow"
    loading={operation==='review'} disabled={compositionUnsaved||stageUnsaved||busy||state.locked||saving||saveError||task.review?.status==='reviewing'} onClick={()=>void review()}>
    {operation!=='review'&&<Sparkles size={16}/>}
    {t(operation==='review'?'正在打开 Agent 复核…':'让 Agent 复核')}</Button>}
   {supportsLocalReview&&localBuildReview.allowed&&<Button data-testid="open-local-review" aria-expanded={localReviewOpen}
    disabled={compositionBlocked||stageUnsaved||busy||state.locked||saving||saveError||missing.length>0}
    onClick={()=>{if(!stageUnsaved)setLocalReviewOpen(true);}}>{t('人工核对输入（不发给模型）')}</Button>}
  </div>
  {supportsLocalReview&&localBuildReview.reason&&<Notice compact data-testid="local-review-ineligible">{t(localBuildReview.reason)}</Notice>}
  {(task.threadId||task.review?.summary)&&<Notice compact className="workflow-review-note"><strong>{t(task.review?.status==='reviewing'?'AI 正在复核':task.review?.status==='ready'&&task.review?.parameterRevision===task.parameterRevision?'Agent 复核完成':'等待 Agent 复核')}</strong>{task.review?.summary&&<span>{t(task.review.summary)}</span>}</Notice>}
  {localReady&&<Notice compact>{t('本地人工输入复核已确认；目标环境与实际产物仍须验证。')}</Notice>}
 </section>}
 {localReviewOpen&&supportsLocalReview&&localBuildReview.allowed&&<LocalInputReview taskId={task.id} workerReady={worker&&!compositionUnsaved&&!stageUnsaved&&!saving&&!saveError} api={localReviewApi} onClose={()=>setLocalReviewOpen(false)} onShowGraph={()=>pageRef.current?.querySelector('[data-testid="task-pygas-composer"]')?.scrollIntoView({block:'start',behavior:'smooth'})} onConfirmed={async()=>{await onRefresh();setLocalReviewNonce(n=>n+1);}}/>}
 {localNotice&&localNoticeVisible&&<Notice compact  role={localNotice.role} data-testid="local-review-status">{t(localNotice.message)}{localNotice.error&&<p>{t(localNotice.error)}</p>}</Notice>}
 {task.workflowVersion===2&&!(localNoticeVisible&&!navigationBusy&&!saving&&!missing.length&&!(localReady||task.review?.status==='ready'&&task.review?.parameterRevision===task.parameterRevision))&&<Notice compact  data-testid="deployment-readiness" >{t(navigationBusy?'Agent 正在同步当前会话，完成后可打开部署。':saving?'参数正在保存，可以先查看部署设置。':missing.length?'仍有缺项，可以先配置算力；运行前需补齐实际输入。':!(localReady||task.review?.status==='ready'&&task.review?.parameterRevision===task.parameterRevision)?'当前版本尚未复核；可直接运行，也可返回流程让 Agent 检查。':compositionBlocked?'CV/Bias 修改尚待保存或检查；可先配置部署。':'当前参数复核完成，可配置部署。')}</Notice>}
 <div className="flow-actions"><span>{saving?t('保存参数中…'):missing.length?t('待补充')+' · '+missing.length:t('参数已保存')}</span>
  {task.workflowVersion===2?<Button variant="primary" tooltip={navigationBusy?t('正在同步会话，完成后可继续部署。'):undefined} data-testid="open-deployment" disabled={navigationBusy||busy||stageUnsaved} onClick={()=>{if(!stageUnsaved)onDeploy?.(task.id);}}><Play size={16}/>{t('配置当前任务运行')}</Button>
   :<Button variant={canExecute||!task.threadId?'primary':'secondary'} data-testid="execute-workflow" loading={operation==='execute'} disabled={compositionBlocked||stageUnsaved||busy||!canExecute} onClick={()=>void execute()}>
    {operation!=='execute'&&<Play size={16}/>}
    {t(operation==='execute'?'处理中…':'执行当前任务')}</Button>}
 </div>
 {reconcileTarget&&<Notice compact announce={false}  data-testid="known-run-reconcile">{reconcileTarget.uncertain&&t('提交响应未确认，请核对原作业；不会自动重提。')}<Button  data-testid="reconcile-known-run" disabled={!worker||reconciling} aria-busy={reconciling} onClick={()=>void reconcile()}><RefreshCw size={14}/>{t(reconciling?'处理中…':'核对运行状态')}</Button></Notice>}
 {task.artifacts?.length>0&&<Disclosure className="flow-artifacts" summary={<>{t('模块草稿与输入记录')} · {task.artifacts.length}</>}>{task.artifacts.map((a:any)=>['cluster-run','cluster-setup','run'].includes(a.kind)?<button data-control="row" className="tool-card" key={a.kind+':'+a.id} onClick={()=>a.kind==='cluster-run'?onCluster(a.id):a.kind==='cluster-setup'?onSetup(a.id):onRun(a.id)}>{a.name||a.engine||a.kind}<ArrowUpRight size={15}/></button>:<div className="tool-card artifact-record" key={a.kind+':'+a.id}>{a.name||a.engine||a.kind}</div>)}</Disclosure>}
 {run&&<section className="flow-run-status" data-testid="workflow-run-history">
  <div className="run-version-heading"><h3>{t(state.runCurrent?'当前版本作业':'历史作业')} · {run.status}</h3><span className="tag">{state.runRevision===null?t('历史 · 版本未记录'):t('参数版本')+' '+state.runRevision}</span></div>
  {!state.runCurrent&&<p>{t('此作业属于之前的输入；当前参数需独立复核和执行。')}</p>}
  <p>{run.engine} · {run.id}</p>
  {'kind' in run&&<p>{t('输入契约验证')} · {run.validation?.status||'not_run'}</p>}
  <p>{t('计算节点预检')} · {runPreflight?.status||'not_run'}{runPreflight?.message&&' · '+runPreflight.message}</p>
  <p>{t('科学验证')} · {science.status??t('未记录')}</p>
  {science.historicalStatus&&<p>{t('历史验证回执原文')} · {science.historicalStatus}</p>}
  {!('kind' in run)&&<p>{t('输入契约检查')} · {run.validation?.status||'not_run'}{runValidationScope&&' · '+runValidationScope}</p>}
  {!('kind' in run)&&!['draft','ready'].includes(run.status)&&<RunDetail sourceScope={boundRunScope} connected={runConnected} viewActive={viewActive} run={run} onError={onError} onRefresh={onRefresh} onOpenRun={onRun} onOpenWorkflow={onOpenWorkflow}/>}
 </section>}
 </div>;
}
