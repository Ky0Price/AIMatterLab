import {magusText} from '../../ui/magus-text';
import LoadingFeedback from '../../ui/LoadingFeedback';
import {UpdateCandidate} from '../tools/MagusUpdate';
import MatterSimResults,{magusCpu} from '../tools/MagusMatterSim';
import {DftbResults} from '../tools/MagusDftb';
import {PressureResults} from '../tools/MagusPressure';
import AniResults from '../tools/MagusAni';
import QuipResults from '../tools/MagusQuip';
import {TernaryResults} from '../tools/MagusTernary';
import LammpsResults from '../tools/MagusLammps';
import {DatasetResults} from '../tools/MagusDatasetUpdate';
import SharedMtpResults from '../tools/MagusSharedMtp';
import StagePotentials from '../tools/MagusStagePotentials';
import SearchOperatorResults from '../tools/MagusSearchOperators';
import CompositionResults from '../tools/MagusStageComposition';
import ExternalResults from '../tools/MagusExternalResults';
import ChgnetResults from '../tools/MagusChgnet';
import KimResults,{KimSearchResults} from '../tools/MagusKim';
import LayerGeometry from '../tools/MagusLayerGeometry';
import MolecularGeometry from '../tools/MagusMolecularGeometry';
import BinaryHullResults from '../tools/MagusBinaryHull';
import XtbResults from '../tools/MagusXtb';
import TbliteResults,{TbliteSearchResults} from '../tools/MagusTblite';
import QeSearchResults from '../tools/MagusQeSearch';
import QeTrainingResults from '../tools/MagusQeTraining';
import {QeScfResults} from '../tools/MagusQeScf';
import {SmfrResults} from '../tools/MagusSmfr';
import {ParallelSearchResults} from '../tools/MagusParallelSearch';
import {SelfTestResults} from '../tools/MagusSelfTest';
import {GenerationStatistics,readLocalPlot} from '../tools/MagusAnalysis';
import MagusSymmetry from '../tools/MagusSymmetry';
import Notice from '../../ui/Notice';
import {observedRunRevision} from '../../../contracts/compute/run-operation-receipt.mjs';
import Button from '../../ui/Button';
import TabList from '../../ui/TabList';
import Disclosure from '../../ui/Disclosure';
import {EmptyState,ErrorState,LoadingState} from '../../ui/States';
import Tooltip from "../../ui/Tooltip";
import {useConfirm} from '../../ui/ConfirmDialog';
import {runContinuation} from "./run-continuation.mjs";
import {missingResumeInput,parseResumeParameters} from './resume-parameters.mjs';
import ResumeParametersEditor from './ResumeParametersEditor';

import {tr} from "../../ui/i18n";
import {ObservedRead,type ReadObservation} from "../../api/observed-read.mjs";

import {useEffect,useId,useRef,useState} from 'react';
import {appendLogChunks} from './log-buffer.mjs';
import {Play,Square,ShieldCheck,Download,Files,RotateCw} from 'lucide-react';
import {markOperationError,operationErrorMessage,type OperationId} from '../../api/operation-diagnostics';
import {api} from '../../api/worker';
import {invoke} from '../../api/studio';
import type {ManagedRunReader,Run} from '../../../contracts/dto/runs';
import type {ToolWorkflowRunLookup,WorkflowHistoryOrigin} from '../../../contracts/dto/tool-workflows';
import {Badge,Modal} from "../../ui/Dialogs";
import {Chart,Structure,CodeEditor} from "../../ui/widgets";
import {EvidenceSelection,evidencePreSelection,type EvidenceLineRange} from '../conversations/EvidenceSelection';
import './jobs-experience.css';
import RunOrigin from './RunOrigin';
import RunTrackingNotice from './RunTrackingNotice';
import {hasLegacyAotiValidationScope} from './validation-scope';
const terminal=(status:string)=>['succeeded','failed','cancelled'].includes(status);
const cancellable=(status:string,bound:boolean)=>status==='queued'||status==='running'||status==='unknown'&&!bound;
const initialResumeParameters='{}';
const localSubmissionsAwaitingStatus=new Set<string>();
const unsubmittedRun=(status:string)=>status==='draft'||status==='ready';
type ResumeDiscard={identity:string;raw:string};
type RunArtifactList={run:string;artifacts:unknown[]};
type RunArtifactFile={offset:number;size:number;text?:string;image?:string};
export default function RunDetail({run,conversationLink,sourceScope,connected=true,readOnly:readOnlyView=false,readRun,viewActive=true,onRefresh,onError,onOpenRun,onOpenWorkflow,workflowOrigin}:{workflowOrigin?:WorkflowHistoryOrigin;conversationLink?:(id:string)=>React.ReactNode;run:Run;sourceScope:string;connected?:boolean;readOnly?:boolean;readRun?:ManagedRunReader;viewActive?:boolean;onRefresh:()=>void|Promise<void>;onError:(e:unknown)=>void;onOpenRun?:(id:string)=>void;onOpenWorkflow?:(request:ToolWorkflowRunLookup)=>void}){
 const readOnly=readOnlyView||!!run.migration_origin;
 const confirm=useConfirm(),askingAction=useRef(false);
 const readOnlyRef=useRef(readOnly);readOnlyRef.current=readOnly;
  const viewActiveRef=useRef(viewActive);viewActiveRef.current=viewActive;
 const workingRef=useRef<symbol|null>(null),auxiliaryRef=useRef(false),mounted=useRef(false),fileFlight=useRef<{key:string;sequence:number}|null>(null),previewFlight=useRef<{key:string;sequence:number}|null>(null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;workingRef.current=null;};},[]);
 const [workingLabel,setWorkingLabel]=useState(''),[auxiliary,setAuxiliary]=useState<{identity:string;label:string}|null>(null),[previewLoading,setPreviewLoading]=useState<{identity:string;sequence:number}|null>(null);
 const [tab,setTab]=useState(run.magus_restart?'概览':'日志'),[logState,setLogState]=useState({chunks:[] as string[],truncated:false}),[files,setFiles]=useState<any[]>([]),[selected,setSelected]=useState(''),[text,setText]=useState(''),[structure,setStructure]=useState<any>(null),[frame,setFrame]=useState(0);
 const resultTab=['产物','曲线','结构','评估'].includes(tab);
 const tabGroupId=useId(),viewChoice=useRef(0);
 function selectView(next:string){viewChoice.current++;setTab(next);}
 const tabRef=useRef(tab);tabRef.current=tab;
 const [logObservation,setLogObservation]=useState<ReadObservation<{offset:number;text:string}>|null>(null),logReader=useRef<ObservedRead<{offset:number;text:string}>|null>(null),connectedRef=useRef(connected);connectedRef.current=connected;
 const [image,setImage]=useState(''),[analysis,setAnalysis]=useState<any>(null);
 const [logEvidenceRange,setLogEvidenceRange]=useState<EvidenceLineRange|null>(null),[fileEvidenceRange,setFileEvidenceRange]=useState<EvidenceLineRange|null>(null);
  const [resume,setResume]=useState<string|null>(null),[resumeParameters,setResumeParameters]=useState(initialResumeParameters),[working,setWorking]=useState(false);
  const [loadingFile,setLoadingFile]=useState(false),[fileError,setFileError]=useState(''),[fileRange,setFileRange]=useState<{offset:number;size:number}|null>(null),[actionMessage,setActionMessage]=useState('');
 const fileSeq=useRef(0),previewSeq=useRef(0),resumeAttempt=useRef<{key:string;parameters:Record<string,unknown>}|null>(null),cachedResume=useRef<string|null>(null);
 const workflowBound=run.studio_workflow_binding!==undefined,workflowRunRef=useRef({bound:workflowBound,id:run.id,status:run.status,superseded:!!run.superseded_by});workflowRunRef.current={bound:workflowBound,id:run.id,status:run.status,superseded:!!run.superseded_by};
  const [resumePending,setResumePending]=useState(false),[resumeIssue,setResumeIssue]=useState<{identity:string;raw:string|null}|null>(null);
  const [discardResume,setDiscardResume]=useState<ResumeDiscard|null>(null),discardResumeRef=useRef<ResumeDiscard|null>(null);
 const continuation=runContinuation(run.engine,run.parameters?.mode,run.status,!!(run.parameters?.native_plugin||run.parameters?.stage_chain||run.parameters?.train_nep||run.parameters?.use_parallel||run.parameters?.use_smfr||Object.keys(run.inputs||{}).some(n=>n.endsWith('/pw.relax')))),continuationRef=useRef(continuation);continuationRef.current=continuation;
 const identity=JSON.stringify([sourceScope,run.id,run.project_id,run.environment_id,run.directory]);
 const expectedSourceId=/^\["worker-source","([a-f0-9]{64})"\]$/.exec(sourceScope)?.[1];
 const historyOrigin=workflowOrigin&&/^[a-f0-9]{64}$/.test(workflowOrigin.sourceId)?workflowOrigin:undefined;
 const workflowBinding=run.studio_workflow_binding;
 const workflowLookup:ToolWorkflowRunLookup|undefined=historyOrigin&&workflowBinding&&!run.migration_origin?{run_id:run.id,kind:'local',origin:historyOrigin,binding:workflowBinding}:undefined;
 const sourceEpoch=useRef(0),workflowSelection=useRef(workflowLookup);
 workflowSelection.current=workflowLookup;
 const runRequest=<T,>(name:string,data:unknown)=>api<T>('POST','/api/run/'+name,data,undefined,expectedSourceId);
  const actionRevision=JSON.stringify([identity,run.action_revision,run.name,run.action_revision===undefined?run.updated_at:undefined,run.status,run.engine,run.gpu,run.max_seconds,run.inputs,run.parameters,run.cancellation,run.studio_workflow_binding]);
  const latestAction=useRef(actionRevision);latestAction.current=actionRevision;
  const legacyResumeKey='studio.resume.'+run.id;
  const resumeStorageKey=sourceScope?'studio.resume.v2.'+identity:legacyResumeKey;
  const [legacyResume,setLegacyResume]=useState<{identity:string;raw:string}|null>(null);
  const unrelatedLegacy=useRef<{identity:string;raw:string}|null>(null);
  const unreadableResume=resumeIssue?.identity===identity?resumeIssue:null;
  const resumeStorageError=unreadableResume!==null;
  const corruptResume=unreadableResume?.raw;
  const discardConfirmation=viewActive&&!readOnly&&!workflowBound&&discardResume?.identity===identity?discardResume:null;
 const collection=useRef({identity,connected,epoch:0,sequence:0,loaded:false,pending:false});
 const collectionStatus=useRef({identity,status:run.status}),terminalLogRead=useRef(false);
 const validFrame=Number.isSafeInteger(frame)&&frame>=0;
 const [collectionState,setCollectionState]=useState('idle'),[collectionError,setCollectionError]=useState('');
 if(collection.current.identity!==identity||collection.current.connected!==connected){collection.current={identity,connected,epoch:collection.current.epoch+1,sequence:0,loaded:false,pending:false};}
 function clearArtifactPreview(){setTab(current=>['曲线','结构','评估'].includes(current)?'产物':current);fileSeq.current++;previewSeq.current++;setSelected('');setText('');setImage('');setStructure(null);setAnalysis(null);setFrame(0);setLoadingFile(false);setFileError('');setFileRange(null);}
 useEffect(()=>{setFiles([]);clearArtifactPreview();setCollectionState('idle');setCollectionError('');return()=>{collection.current.epoch++;collection.current.pending=false;fileSeq.current++;previewSeq.current++;};},[identity]);
 useEffect(()=>{setCollectionState(previous=>previous==='idle'?'idle':'stale');setCollectionError('');},[connected]);
 useEffect(()=>{const previous=collectionStatus.current;collectionStatus.current={identity,status:run.status};if(previous.identity!==identity||previous.status===run.status)return;collection.current.epoch++;collection.current.pending=false;collection.current.loaded=false;setCollectionState('stale');if(terminal(run.status)&&resultTab&&connectedRef.current)void collect(false);},[identity,run.status]);
 // Existing main-process notification means a verified connection was replaced/restored.
  // Invalidate the previous connection's preview and confirmation without reading or mutating the worker.
  useEffect(()=>window.studio?.onEvent(event=>{if(event.method==='studio/workerConnected'){sourceEpoch.current++;collection.current.epoch++;collection.current.sequence++;collection.current.loaded=false;collection.current.pending=false;clearArtifactPreview();closeResumeDiscard();setFiles([]);setCollectionState('idle');setCollectionError('');}}),[]);

  function readResumeRecord(){
   resumeAttempt.current=null;cachedResume.current=null;
   setResumePending(false);setResumeParameters(initialResumeParameters);setResumeIssue(null);setLegacyResume(null);
   if(workflowBound||readOnly)return false;
   let raw:string|null=null;
   try{
    raw=localStorage.getItem(resumeStorageKey);cachedResume.current=raw;
    if(raw===null){
     const legacy=unassignedLegacyResume();
     if(legacy!==null){setLegacyResume({identity,raw:legacy});return false;}
     return true;
    }
    const attempt=JSON.parse(raw);
    if(!attempt||typeof attempt.key!=='string'||!attempt.key||!attempt.parameters||typeof attempt.parameters!=='object'||Array.isArray(attempt.parameters))throw Error('续算请求记录无效，请先人工核对已有草稿');
    resumeAttempt.current=attempt;
    setResumePending(true);setResumeParameters(JSON.stringify(attempt.parameters,null,2));
    return true;
   }catch(error){setResumeIssue({identity,raw});onError(error);return false;}
  }
  function closeResumeDiscard(){discardResumeRef.current=null;setDiscardResume(null);}
  function resolveLegacyResume(raw:string,belongsHere:boolean){
   if(!canDiscardResume()||!connectedRef.current||!sourceScope)return;
   try{
    if(localStorage.getItem(legacyResumeKey)===raw&&localStorage.getItem(resumeStorageKey)===null){
     if(belongsHere){
      localStorage.setItem(resumeStorageKey,raw);
      localStorage.removeItem(legacyResumeKey);
     }else unrelatedLegacy.current={identity,raw};
    }
    readResumeRecord();
   }catch(error){onError(error);}
  }
  useEffect(()=>{setResume(null);closeResumeDiscard();readResumeRecord();},[identity,workflowBound,readOnly]);
  useEffect(()=>{if(!viewActive){setResume(null);closeResumeDiscard();}},[viewActive]);

 useEffect(()=>{
  fileSeq.current++;previewSeq.current++;workingRef.current=null;setWorking(false);
   setLogState({chunks:[],truncated:false});setFiles([]);setSelected('');setStructure(null);setText('');setImage('');setAnalysis(null);setLoadingFile(false);setFileError('');setTab(run.magus_restart?'概览':'日志');
   setFileRange(null);setActionMessage('');setLogEvidenceRange(null);terminalLogRead.current=false;
  setLogObservation(null);let disposed=false,offset=0,applied:{offset:number;text:string}|null=null;
  const reader=new ObservedRead(async()=>{
   let next=offset,text='',eof=false;
   for(let count=0;count<8;count++){
    const chunk=readRun?await readRun<{offset:number;text:string}>({kind:'local',operation:'log',runId:run.id,offset:next}):
     await runRequest<{offset:number;text:string}>('log',{run_id:run.id,offset:next});
    if(disposed||!connectedRef.current||collection.current.identity!==identity)return {offset:next,text,eof:false};
    const bytes=chunk.offset-next;next=chunk.offset;text+=chunk.text;eof=bytes===0&&!chunk.text;
    if(eof||bytes<256*1024&&!terminal(workflowRunRef.current.status))break;
   }
   return {offset:next,text,eof};
  },observation=>{
   setLogObservation(observation);const response=observation.value;
   if(response&&response!==applied){applied=response;offset=response.offset;setLogState(previous=>{const appended=appendLogChunks(previous.chunks,response.text);return {chunks:appended.chunks,truncated:previous.truncated||appended.truncated};});if(response.eof&&terminal(workflowRunRef.current.status)){terminalLogRead.current=true;reader.setConnected(false);}}
  },{delay:2000});
  logReader.current=reader;reader.setConnected(connectedRef.current);
  return()=>{disposed=true;reader.dispose();if(logReader.current===reader)logReader.current=null;};
 },[identity,workflowBound]);
 useEffect(()=>{if(!connected||!terminal(run.status))terminalLogRead.current=false;logReader.current?.setConnected(connected&&!terminalLogRead.current);},[connected,run.status]);
 useEffect(()=>{if(!unsubmittedRun(run.status))localSubmissionsAwaitingStatus.delete(identity);},[identity,run.status]);
 const awaitingSubmission=unsubmittedRun(run.status)&&localSubmissionsAwaitingStatus.has(identity);
 function ownsObservedRun(observed:Run){
  return observed?.id===run.id&&observed.project_id===run.project_id&&observed.environment_id===run.environment_id&&observed.directory===run.directory;
 }
 function checkOriginalSubmission(){
  const epoch=sourceEpoch.current;
  void auxiliaryAction(tr('正在核对运行状态…'),async()=>{
   const observed=await runRequest<Run&{submit_attempted?:boolean}>('status',{run_id:run.id});
   if(!mounted.current||sourceEpoch.current!==epoch||collection.current.identity!==identity||!viewActiveRef.current||!connectedRef.current||readOnlyRef.current)return;
   if(!ownsObservedRun(observed))throw Error(tr('提交响应与当前输入版本不匹配，请核对原作业。'));
   if(unsubmittedRun(observed.status)&&!observed.submit_attempted)localSubmissionsAwaitingStatus.delete(identity);
   await onRefresh();
  });
 }
 const actionEdges={validate:'run.validate',submit:'run.submit',cancel:'run.cancel',reconcile:'run.reconcile-stop'} satisfies Record<string,OperationId>;
 async function action(name:keyof typeof actionEdges){
  const confirms=name==='submit'||name==='cancel';
  const allowed=()=>{
   const current=workflowRunRef.current;
   if(readOnlyRef.current||!mounted.current||!connectedRef.current||workingRef.current||collection.current.identity!==identity||current.id!==run.id)return false;
   if(current.status==='tracking_interrupted'||current.bound&&name!=='cancel')return false;
   if(confirms&&(!viewActiveRef.current||latestAction.current!==actionRevision))return false;
   if(name==='cancel')return cancellable(current.status,current.bound);
   return name!=='submit'||!localSubmissionsAwaitingStatus.has(identity)&&!current.superseded&&unsubmittedRun(current.status);
  };
  if(askingAction.current||!allowed())return;
  if(confirms){
   const epoch=collection.current.epoch;
   const target=run.name+' · '+run.environment_id;
   askingAction.current=true;
   try{
    if(!await confirm(name==='submit'?{title:tr('提交计算'),target,
     consequence:tr('提交后，作业服务将使用当前输入快照，并按此记录的资源设置运行。'),confirmLabel:tr('提交作业'),tone:'danger',testId:'confirm-local-run-submit'}:{
     title:tr('取消本地作业'),target,
     consequence:tr('作业服务将核对原记录并尝试停止作业。已写入的产物保留。'),confirmLabel:tr('取消作业'),tone:'danger',testId:'confirm-local-run-cancel'}))return;
   }finally{askingAction.current=false;}
   if(collection.current.epoch!==epoch||!allowed())return;
  }
  const flight=Symbol();workingRef.current=flight;setWorkingLabel(tr(({validate:'正在验证输入…',submit:'正在提交计算…',cancel:'正在取消并核对作业…',reconcile:'正在核对运行状态…'} as Record<string,string>)[name]||'处理中…'));setWorking(true);
  const epoch=sourceEpoch.current,current=()=>mounted.current&&workingRef.current===flight&&collection.current.identity===identity&&
   (!expectedSourceId||sourceEpoch.current===epoch&&connectedRef.current&&!readOnlyRef.current);
  try{
   if(name==='submit')localSubmissionsAwaitingStatus.add(identity);
   const result=await runRequest<Run>(name,{run_id:run.id,...confirms?observedRunRevision(run.action_revision):{}});
   if(!current())return;
   const message=result.reconciliation?.message||result.cancellation?.message||'';
   const uncertain=result.cancellation?.status==='unconfirmed'||result.reconciliation?.status==='blocked';
   if(name==='validate'&&result.validation?.status==='failed')onError(markOperationError(actionEdges.validate,result.validation.message||tr('输入验证失败')));
   setActionMessage(message&&uncertain?operationErrorMessage(actionEdges[name],message):message);
   await onRefresh();
  }catch(e){
   if(!current())return;onError(markOperationError(actionEdges[name],e));
   if(name==='submit'){
    try{const latest=await runRequest<Run>('status',{run_id:run.id});if(current()&&ownsObservedRun(latest)&&!unsubmittedRun(latest.status))setActionMessage(tr('已读取原作业状态，请查看运行记录。'));}catch{}
   }
   if(confirms&&current())await onRefresh();
  }finally{if(workingRef.current===flight){workingRef.current=null;if(mounted.current&&workflowRunRef.current.id===run.id)setWorking(false);}}
 }
 async function collect(manual=true){
  const observed=collection.current;if(!mounted.current||!connectedRef.current||observed.identity!==identity||observed.pending||!manual&&observed.loaded)return;
  observed.pending=true;const epoch=observed.epoch,sequence=++observed.sequence;
  const current=()=>collection.current===observed&&observed.epoch===epoch&&observed.sequence===sequence&&connectedRef.current;
  setCollectionState('loading');setCollectionError('');
  try{const r=readRun?await readRun<RunArtifactList>({kind:'local',operation:'artifacts',runId:run.id}):
    await runRequest<RunArtifactList>('collect',{run_id:run.id});
   if(!current())return;if(r.run!==run.id||!Array.isArray(r.artifacts))throw Error('产物列表响应与当前作业不匹配');setFiles(r.artifacts);observed.loaded=true;setCollectionState('passed');}
  catch(e){if(!current())return;setCollectionState('error');setCollectionError(manual?operationErrorMessage('run.refresh-artifacts',e):e instanceof Error?e.message:String(e));}
  finally{if(current())observed.pending=false;}
 }
 async function openFile(name:string){
  if(!connected||!mounted.current)return;const key=JSON.stringify([identity,name]);if(fileFlight.current?.key===key&&fileFlight.current.sequence===fileSeq.current)return;
  const seq=++fileSeq.current,flight={key,sequence:seq};fileFlight.current=flight;previewSeq.current++;
  if(tabRef.current==='结构')selectView('产物');
  if(selected!==name)setFrame(0);
  setSelected(name);setStructure(null);setImage('');setText('');setFileRange(null);setFileEvidenceRange(null);setFileError('');setLoadingFile(true);
  try{const r=readRun?await readRun<RunArtifactFile>({kind:'local',operation:'file',runId:run.id,name}):
    await runRequest<RunArtifactFile>('file',{run_id:run.id,name});
   if(seq!==fileSeq.current)return;setText(r.text||"");setImage(r.image||"");if(Number.isSafeInteger(r.offset)&&Number.isSafeInteger(r.size))setFileRange({offset:r.offset,size:r.size});}
  catch(e){if(seq!==fileSeq.current)return;setFileError(e instanceof Error?e.message:String(e));if(!['产物','结构'].includes(tabRef.current))onError(e);}
  finally{if(fileFlight.current===flight)fileFlight.current=null;if(seq===fileSeq.current)setLoadingFile(false);}
 }
 function changeFrame(next:number){
  if(next===frame)return;
  previewSeq.current++;
  setPreviewLoading(null);
  setFrame(next);
  setStructure(null);
  if(tabRef.current==='结构')selectView('产物');
 }
 async function preview(){
  if(!connected||readRun||!mounted.current||!validFrame)return;const key=JSON.stringify([identity,selected,frame]);if(previewFlight.current?.key===key&&previewFlight.current.sequence===previewSeq.current)return;
  const requestedView=viewChoice.current,seq=++previewSeq.current,name=selected,flight={key,sequence:seq};previewFlight.current=flight;setPreviewLoading({identity,sequence:seq});
  try{const value=await api('POST','/api/inspect',{project_id:run.project_id,environment_id:run.environment_id,path:run.directory+'/results/'+name,kind:'structure',frame});if(seq!==previewSeq.current)return;setStructure(value);if(requestedView===viewChoice.current)setTab('结构');}catch(e){if(seq===previewSeq.current)onError(e);}finally{if(previewFlight.current===flight)previewFlight.current=null;if(seq===previewSeq.current)setPreviewLoading(null);}
 }
 function unassignedLegacyResume(){
  const raw=sourceScope?localStorage.getItem(legacyResumeKey):null,ignored=unrelatedLegacy.current;
  return ignored?.identity===identity&&ignored.raw===raw?null:raw;
 }
 function resumeRecordChanged(){
  return localStorage.getItem(resumeStorageKey)!==cachedResume.current||
   cachedResume.current===null&&unassignedLegacyResume()!==null;
 }
 function openContinuation(){
  if(readOnlyRef.current||workflowRunRef.current.bound||!terminal(workflowRunRef.current.status)||!viewActiveRef.current||collection.current.identity!==identity)return;
  try{
   if(resumeRecordChanged()&&!readResumeRecord())return;
   setResume(identity);
  }catch(error){onError(error);}
 }
 async function createResume(){
   if(readOnlyRef.current||!viewActiveRef.current||!mounted.current||workflowRunRef.current.bound||!terminal(workflowRunRef.current.status)||!connectedRef.current||collection.current.identity!==identity||workingRef.current||resumeStorageError)return;
  if(!continuationRef.current.allowed){onError(Error(tr(continuationRef.current.reason!)));return;}
  const flight=Symbol();workingRef.current=flight;setWorkingLabel(tr('正在创建续算草稿…'));setWorking(true);
  const epoch=sourceEpoch.current,current=()=>mounted.current&&workingRef.current===flight&&collection.current.identity===identity&&
   (!expectedSourceId||sourceEpoch.current===epoch&&connectedRef.current&&!readOnlyRef.current);
  try{
   if(resumeRecordChanged()){
    if(readResumeRecord())onError(Error(tr('本地续算记录已变化，请重新打开续算。')));
    setResume(null);return;
   }
   let attempt=resumeAttempt.current;
   if(!attempt){
    const parameters=parseResumeParameters(resumeParameters,{forSubmission:true,translate:tr}),missing=missingResumeInput(run.engine,parameters);
    if(missing)throw Error(tr(missing));
    attempt={key:crypto.randomUUID(),parameters};
   }
   const cached=JSON.stringify(attempt);
   localStorage.setItem(resumeStorageKey,cached);
   cachedResume.current=cached;resumeAttempt.current=attempt;setResumePending(true);
   const created=await runRequest<Run>('resume',{run_id:run.id,...observedRunRevision(run.action_revision),parameters:{...attempt.parameters,idempotency_key:attempt.key}});
   if(expectedSourceId&&!current())return;
   const latestCache=localStorage.getItem(resumeStorageKey);
   if(latestCache===cached)localStorage.removeItem(resumeStorageKey);
   if(!current())return;
   if(latestCache!==null&&latestCache!==cached)readResumeRecord();
   else{cachedResume.current=null;resumeAttempt.current=null;setResumePending(false);}
   setResume(null);if(viewActiveRef.current)onOpenRun?.(created.id);await onRefresh();
  }catch(error){if(current())onError(error);}
  finally{if(workingRef.current===flight){workingRef.current=null;if(workflowRunRef.current.id===run.id)setWorking(false);}}
 }
 async function auxiliaryAction(label:string,read:()=>Promise<void>){if(!mounted.current||!connectedRef.current||auxiliaryRef.current)return;auxiliaryRef.current=true;setAuxiliary({identity,label});try{await read();}catch(error){if(mounted.current&&collection.current.identity===identity)onError(error);}finally{auxiliaryRef.current=false;if(mounted.current&&collection.current.identity===identity)setAuxiliary(null);}}
  function canDiscardResume(){return mounted.current&&viewActiveRef.current&&!readOnlyRef.current&&!workflowRunRef.current.bound&&collection.current.identity===identity&&!workingRef.current;}
  function openResumeDiscard(raw:string){
   if(!canDiscardResume())return;
   const request={identity,raw};discardResumeRef.current=request;setDiscardResume(request);
  }
  function discardCorruptResume(request:ResumeDiscard){
   if(discardResumeRef.current!==request||!canDiscardResume())return;
   closeResumeDiscard();
   try{
    if(localStorage.getItem(resumeStorageKey)===request.raw)localStorage.removeItem(resumeStorageKey);
    readResumeRecord();
   }catch(error){onError(error);}
 }
 function readEvaluation(){
  if(readRun)return;
  const requestedView=viewChoice.current,service=collection.current,epoch=service.epoch;
  void auxiliaryAction(tr('正在读取评估指标…'),async()=>{
   const value=await api('POST','/api/inspect',{project_id:run.project_id,environment_id:run.environment_id,path:run.directory+'/results',kind:'regression'});
   if(!mounted.current||collection.current!==service||service.epoch!==epoch)return;
   setAnalysis(value);
   if(requestedView===viewChoice.current)setTab('评估');
  });
 }
 const primaryTab=resultTab?'结果':tab==='验证'?'概览':tab;
 const partialFile=fileRange&&fileRange.offset<fileRange.size?<Notice compact   data-testid="artifact-partial-preview">{tr('部分预览：仅显示文件前缀，曲线不代表完整结果。')} {fileRange.offset.toLocaleString()} / {fileRange.size.toLocaleString()} bytes</Notice>:null;
 const legacyAotiReceipt=hasLegacyAotiValidationScope(run);
 const validationScope=legacyAotiReceipt?tr('旧 AOTI 回执未记录独立有限差分。'):run.validation?.scope;
 return <div className="run-detail">
  <div className="detail-heading"><div><h2>{run.name}</h2><p className="run-identity"><RunOrigin run={run}/><code>{run.engine}</code><code>{run.migration_origin?.run_id??run.id}</code></p></div><Badge status={run.status}/>{conversationLink?.(run.id)}</div>
  {workflowBound&&<Notice compact announce={false}  data-testid="tool-workflow-run-readonly"><span>{run.studio_workflow_binding?.schema_version===1?tr('此运行由工具组步骤管理；请返回原步骤核对留存回执。'):tr('请核对原执行回执。')}</span>{onOpenWorkflow&&workflowLookup&&<Button data-testid="open-tool-workflow-step" onClick={()=>{if(mounted.current&&viewActiveRef.current&&workflowSelection.current===workflowLookup)onOpenWorkflow(workflowLookup);}}>{run.studio_workflow_binding?.schema_version===1?tr('返回所属工具组步骤'):tr('返回计算流程')}</Button>}{onOpenWorkflow&&!workflowLookup&&<p>{tr('请核对原作业服务；此记录不会改用当前连接。')}</p>}</Notice>}
  {!workflowBound&&run.superseded_by&&<Notice compact announce={false} >{tr('此草稿已被审阅版本替换')}<Button  onClick={()=>onOpenRun?.(run.superseded_by!)}>{tr('打开审阅版本')}</Button></Notice>}
  <RunTrackingNotice run={run}/>
  {readOnly&&<Notice compact   data-testid="run-readonly-observation">{tr('运行记录可查看；提交、续算等操作需匹配原服务与权限。')}</Notice>}
  {!readOnly&&!workflowBound&&legacyResume?.identity===identity&&<Notice compact severity="warning">
   {tr('旧版续算记录只保存了作业号。请核对原服务与作业目录后，再将该记录关联到此作业。')}
   <p><code>{sourceScope}</code> · <code>{run.directory}</code> · <code>{run.id}</code></p>
   <Disclosure summary={tr('查看本地续算记录')}><pre>{legacyResume.raw}</pre></Disclosure>
   <div className="button-row"><Button disabled={working||!viewActive||!connected} onClick={()=>resolveLegacyResume(legacyResume.raw,true)}>{tr('已核对，将旧记录关联到此作业')}</Button>
    <Button disabled={working||!viewActive||!connected} onClick={()=>resolveLegacyResume(legacyResume.raw,false)}>{tr('旧记录属于其他作业，保留原记录')}</Button></div>
  </Notice>}
  {!readOnly&&!workflowBound&&unreadableResume&&<Notice compact severity="error"  >{tr('续算请求记录无法读取；先核对已有草稿，禁止自动创建新请求。')}
   {typeof corruptResume==='string'&&<><Disclosure summary={<>{tr('查看本地续算记录')}</>}><pre>{corruptResume}</pre></Disclosure><Button  disabled={working||!viewActive} onClick={()=>openResumeDiscard(corruptResume)}>{tr('已核对，清除损坏记录')}</Button></>}
  </Notice>}
  {actionMessage&&<Notice compact  >{actionMessage}</Notice>}
  {awaitingSubmission&&!working&&<Notice compact severity="warning" data-testid="local-submission-unconfirmed"
   action={<Button disabled={readOnly||!viewActive||!connected||auxiliary?.identity===identity} onClick={checkOriginalSubmission}>{tr('核对原记录')}</Button>}>
   {tr('提交响应未确认，请核对原作业；不会自动重提。')}
  </Notice>}
  <LoadingState busy={working||previewLoading?.identity===identity&&previewLoading.sequence===previewSeq.current||auxiliary?.identity===identity||loadingFile&&!['产物','结构'].includes(tab)} label={working?workingLabel:auxiliary?.identity===identity?auxiliary.label:previewLoading?.identity===identity&&previewLoading.sequence===previewSeq.current?tr('正在读取结构预览…'):tr('正在读取文件…')}/>
  <div className="run-actions">
   {!workflowBound&&['draft','ready'].includes(run.status)&&<><Button  disabled={readOnly||!connected||working||!['draft','ready'].includes(run.status)} onClick={()=>void action('validate')}><ShieldCheck size={14}/>{tr("验证")}</Button>
   <Button variant="primary" disabled={readOnly||!connected||working||!!run.superseded_by||awaitingSubmission} onClick={()=>void action('submit')}><Play size={14}/>{tr("提交计算")}</Button></>}
   {!readRun&&run.engine.startsWith('nep.')&&<Button  disabled={!connected} onClick={readEvaluation}>{tr("评估指标")}</Button>}
   {cancellable(run.status,workflowBound)&&<Button variant="danger" disabled={readOnly||!connected||working} onClick={()=>void action('cancel')}><Square size={13}/>{tr("取消")}</Button>}
   {!workflowBound&&run.status==='unknown'&&<Button  disabled={readOnly||!connected||working} onClick={()=>void action('reconcile')}>{tr('核对停止状态')}</Button>}
   {!workflowBound&&<Button tooltip={continuation.reason?tr(continuation.reason):undefined}   disabled={readOnly||!connected||!continuation.allowed||working||resumeStorageError||legacyResume?.identity===identity||!!run.superseded_by||!['succeeded','failed','cancelled'].includes(run.status)} onClick={openContinuation}><RotateCw size={14}/>{tr("续算")}</Button>}
   <Button variant="icon" size="sm" disabled={!connected||!!readRun} disabledReason={tr(readRun?'提交、续算等操作需匹配原服务与权限。':'作业服务未连接')} aria-label={tr("导出不可变输入与复现记录 ZIP")} onClick={()=>void auxiliaryAction(tr('正在导出运行记录…'),async()=>{await invoke('export',{run});})}><Download size={16} aria-hidden="true"/></Button>
  </div>
  <div className="detail-meta"><span>{magusCpu(run)?'CPU':`${tr('GPU 编号')} ${run.gpu}`}</span><span>{tr("上限")}{run.max_seconds}s</span><span>{tr("输入已快照")}</span><span>{new Date(run.created_at*1000).toLocaleString()}</span></div>
  <TabList className="subtabs" label={run.name}>
   {['概览','日志','结果','输入'].map(label=><button key={label} type="button" role="tab" data-control="tab"
    id={tabGroupId+'-'+label} aria-controls={tabGroupId+'-panel'} aria-selected={primaryTab===label} tabIndex={primaryTab===label?0:-1}
    onClick={()=>{
     selectView(label==='结果'?(resultTab?tab:'产物'):label);
     if(label==='结果'&&collectionState!=='error')void collect(false);
    }}>{tr(label)}</button>)}
  </TabList>
  <div className="run-tab-panel" role="tabpanel" tabIndex={0} id={tabGroupId+'-panel'} aria-labelledby={tabGroupId+'-'+primaryTab}>
  {tab==='日志'&&<>{(!connected||logObservation?.error)&&<Notice compact   data-testid="run-log-observation"><div><strong>{tr(!connected?'日志连接暂不可用':logObservation?.paused?'日志连续读取失败，已暂停自动查询。':'日志读取失败；保留最近输出。')}</strong>{logObservation?.observedAt&&<p>{tr('最近观测')} · {new Date(logObservation.observedAt).toLocaleString()}</p>}</div><Button  disabled={!connected||logObservation?.pending} onClick={()=>void logReader.current?.refresh()}>{tr('重新查询')}</Button></Notice>}<pre className="console" onMouseUp={e=>setLogEvidenceRange(evidencePreSelection(e.currentTarget))}>{logState.chunks.length===0?tr('尚无进程输出。提交后日志会持续更新。'):<>{logState.truncated&&<span>{tr('…（较早输出已省略）')}{'\n'}</span>}{logState.chunks.map((chunk,index)=><span key={index}>{chunk}</span>)}</>}</pre>{connected&&!readRun&&!logState.truncated&&logState.chunks.length>0&&<EvidenceSelection source={{kind:'log',runId:run.id,target:'run'}} hasContent={logState.chunks.length>0} getText={()=>logState.chunks.join('')} range={logEvidenceRange}/>}</>}
  {(tab==='概览'||tab==='验证')&&<div className="validation-report run-overview"><dl><div><dt>{tr('计算环境')}</dt><dd>{run.environment_id}</dd></div><div><dt>{tr('执行范围标识')}</dt><dd>{run.project_id}</dd></div></dl>
   {run.error&&<section className="run-error"><h4>{tr('错误')}</h4><pre>{run.error}</pre></section>}
   <section className="run-checks"><h4>{tr('验证范围')} <Badge status={run.validation.status}/></h4>
    {validationScope&&<p>{validationScope}</p>}{run.validation.message&&run.validation.message!==run.validation.scope&&<p>{run.validation.message}</p>}
    {run.validation.scientific_status&&<p>{tr('科学验证')} · <Badge status={run.validation.scientific_status}/></p>}
    {run.output_validation&&<p>{tr('产物检查')} · <Badge status={run.output_validation.status}/> {run.output_validation.message||run.output_validation.scope}</p>}
    {run.output_validation?.native_operation&&<section data-testid="native-operation-result"><h4>MAGUS · {run.output_validation.native_operation.plan.plugin} · {run.output_validation.native_operation.plan.device.toUpperCase()}</h4><p>{run.output_validation.native_operation.stages.map(s=>s.stage+': '+s.plugin).join(' → ')} · {run.output_validation.frames} {magusText('copy.b9d33622822b')}</p>{run.output_validation.native_operation.models.map(m=><p key={m.stage+'/'+m.destination}>{m.stage} / {m.model}<br/>SHA-256 · <code>{m.sha256}</code></p>)}</section>}
     {run.output_validation?.status==='passed'&&run.output_validation.stage_potentials&&<StagePotentials rows={run.output_validation.stage_potentials}/>}
     {run.engine==='magus.calculate'&&run.output_validation?.status==='passed'&&run.output_validation.external_calculator&&<ExternalResults report={run.output_validation.external_calculator}/>}
    {run.engine==='magus.calculate'&&run.output_validation?.status==='passed'&&run.output_validation.dataset_update&&<DatasetResults report={run.output_validation.dataset_update}/>}
     {run.engine==='magus.calculate'&&run.output_validation?.status==='passed'&&run.output_validation.mtp_shared&&<SharedMtpResults report={run.output_validation.mtp_shared}/>}
     {run.engine==='magus.calculate'&&run.output_validation?.dftb&&<DftbResults report={run.output_validation.dftb}/>}
    {run.engine==='magus.calculate'&&run.output_validation?.pressure_report&&<PressureResults report={run.output_validation.pressure_report}/>}
    {run.engine==='magus.calculate'&&run.output_validation?.ani&&<AniResults report={run.output_validation.ani}/>}
    {run.engine==='magus.calculate'&&run.output_validation?.quip&&<QuipResults report={run.output_validation.quip}/>}
    {run.engine==='magus.summary'&&run.output_validation?.phase_summary&&<TernaryResults report={run.output_validation.phase_summary}/>}
     {run.engine==='magus.summary'&&run.output_validation?.ternary_summary&&<TernaryResults report={run.output_validation.ternary_summary}/>}
    {run.engine==='magus.calculate'&&run.output_validation?.lammps&&<LammpsResults report={run.output_validation.lammps}/>}
     {run.engine==='magus.calculate'&&run.output_validation?.chgnet&&<ChgnetResults report={run.output_validation.chgnet}/>}
    {run.engine==='magus.calculate'&&run.output_validation?.kim&&<KimResults report={run.output_validation.kim}/>} {run.engine==='magus.search'&&run.output_validation?.kim_search&&<KimSearchResults report={run.output_validation.kim_search}/>}
    {run.engine==='magus.generate'&&run.output_validation?.molecular_geometry&&<MolecularGeometry report={run.output_validation.molecular_geometry}/>}
    {run.engine==='magus.generate'&&run.output_validation?.layer_geometry&&<LayerGeometry report={run.output_validation.layer_geometry}/>}
    {run.engine==='magus.calculate'&&run.output_validation?.mattersim&&<MatterSimResults report={run.output_validation.mattersim}/>}
    {run.engine==='magus.search'&&run.output_validation?.status==='passed'&&run.output_validation.search_operators&&<SearchOperatorResults report={run.output_validation.search_operators}/>}
    {run.engine==='magus.search'&&run.output_validation?.status==='passed'&&run.output_validation.stage_composition&&<CompositionResults report={run.output_validation.stage_composition}/>}
    {run.engine==='magus.search'&&run.output_validation?.binary_hull&&<BinaryHullResults report={run.output_validation.binary_hull}/>}
    {run.engine==='magus.calculate'&&run.output_validation?.xtb&&<XtbResults report={run.output_validation.xtb}/>}
    {run.engine==='magus.calculate'&&run.output_validation?.tblite&&<TbliteResults report={run.output_validation.tblite}/>}{run.engine==='magus.search'&&run.output_validation?.tblite_search&&<TbliteSearchResults report={run.output_validation.tblite_search}/>}
     {run.engine==='magus.calculate'&&[run.output_validation?.qe_scf,run.output_validation?.qe_relax].map(r=>r&&<QeScfResults key={r.mode} report={r}/>)}
     {run.engine==='magus.search'&&run.output_validation?.qe_training&&<QeTrainingResults report={run.output_validation.qe_training}/>}
      {run.engine==='magus.search'&&run.output_validation?.qe_search&&<QeSearchResults report={run.output_validation.qe_search}/>}
      {run.engine==='magus.search'&&run.output_validation?.smfr&&<SmfrResults report={run.output_validation.smfr}/>}
     {run.engine==='magus.search'&&run.output_validation?.parallel_search&&<ParallelSearchResults report={run.output_validation.parallel_search}/>}
     {run.magus_restart&&<section data-testid="magus-restart-evidence"><h4>{magusText('copy.e1d2a067abc3')}</h4><p>{magusText('restart.parent')} · <code>{run.magus_restart.parent_run}</code></p><p>{magusText('restart.generation')}：{run.magus_restart.generation} · {magusText('copy.0e855a562779')}：{Object.keys(run.magus_restart.files).length}</p>{run.output_validation?.restart&&<p>{magusText('copy.26d0c7232aa1')}：{run.output_validation.restart.last_generation}</p>}</section>}
    {run.engine==='magus.update'&&run.output_validation?.candidate&&<UpdateCandidate report={run.output_validation.candidate}/>}
    {run.engine==='magus.test'&&run.output_validation?.selftest&&<SelfTestResults report={run.output_validation.selftest}/>}
    {run.engine==='magus.tool'&&run.output_validation?.generation_statistics&&<GenerationStatistics key={run.id} report={run.output_validation.generation_statistics} readPlot={connected?()=>readLocalPlot(offset=>api('POST','/api/run/file',{run_id:run.id,name:'generation-statistics.svg',offset})):undefined}/>}
    {run.engine==='magus.tool'&&run.output_validation?.substrate_symmetry&&<MagusSymmetry report={run.output_validation.substrate_symmetry}/>}
    {run.engine==='magus.search'&&run.output_validation?.training&&<section data-testid="magus-trained-model"><h3>{magusText('copy.3f447e12ec0a')}</h3><p>{magusText('copy.6bcdd2343a5b')}：{run.output_validation.training.rounds} · {magusText('copy.2c277e7d52a0')}：{run.output_validation.training.labeled_frames}</p><p>{run.output_validation.training.model} · SHA-256 · <code>{run.output_validation.training.model_sha256}</code></p></section>}
    {run.engine.startsWith('magus.')&&!!run.validation.models?.length&&<dl data-testid="magus-observed-models">{run.validation.models.map(m=><div key={m.model}><dt>{m.calculator} · {m.model}</dt><dd>SHA-256 · <code>{m.sha256}</code></dd></div>)}</dl>}
    {run.execution_check&&<p>{tr('计算节点预检')} · <Badge status={run.execution_check.status}/> {run.execution_check.message}</p>}
    <Disclosure className="run-evidence" summary={<>{tr('验证详情')}</>}>
     {legacyAotiReceipt&&<p>{tr('历史验证回执原文')}</p>}
     <pre>{JSON.stringify(run.validation,null,2)}</pre>{run.execution_check&&<pre>{JSON.stringify(run.execution_check,null,2)}</pre>}
    </Disclosure>
   </section>
   <Disclosure className="run-evidence" summary={<>{tr('工作目录')}</>}><code>{run.directory}</code></Disclosure>
   {run.exit&&<Disclosure className="run-evidence" summary={<>{tr('退出状态')} · {run.exit.exit_code}</>}><pre>{JSON.stringify(run.exit,null,2)}</pre></Disclosure>}</div>}
  {tab==='输入'&&<div className="input-record"><h4>{tr('输入来源')}</h4><div className="run-input-sources">{Object.entries(run.inputs).map(([name,path])=><Disclosure className="run-evidence" key={name} summary={<>{name}</>}><code>{path}</code></Disclosure>)}</div><Disclosure className="run-evidence" summary={<>{tr('实际执行命令')}</>}><pre>{run.command.join(' ')}</pre></Disclosure><h4>{tr("科学参数")} {run.continuation_metadata?.parameter_scope==='inherited_unverified'&&<Tooltip content={tr("这些值继承自父作业，需按当前实际输入复核；checkpoint 速度尚未检查。")}><span className="tag">{tr("继承值")}</span></Tooltip>}</h4><pre>{JSON.stringify(run.parameters||{},null,2)}</pre><Disclosure className="run-evidence" summary={<>{tr('复现记录')}</>}><p>{tr('完整快照与哈希保存在 reproduction.json；原始输入不会被覆盖。')}</p></Disclosure></div>}
  {resultTab&&<div className="result-subtabs" role="group" aria-label={tr('结果视图')}>{[['产物','文件'],['曲线','曲线'],['结构','结构'],['评估','评估']].filter(([key])=>key!=='评估'||run.engine.startsWith('nep.')).map(([key,label])=><button key={key} type="button" data-control="choice" aria-pressed={tab===key} disabled={key==='曲线'?!text:key==='结构'?!structure:key==='评估'?!analysis:false} onClick={()=>selectView(key)}>{tr(label)}</button>)}</div>}
  {resultTab&&<div data-testid="artifact-observation">
   <Button size="sm" data-testid="refresh-artifact-list" disabled={!connected} loading={collectionState==='loading'}
    disabledReason={!connected?tr('作业服务未连接'):undefined} onClick={()=>void collect()}>
    {collectionState!=='loading'&&<RotateCw size={14}/>}
    {tr(collectionState==='loading'?'正在读取产物列表…':collectionState==='error'?'重试读取列表':'刷新产物列表')}
   </Button>
   {collectionState==='error'&&<ErrorState title="产物列表读取失败"
    retained={files.length?tr('保留上次读取的产物列表。'):undefined} details={collectionError&&<pre>{collectionError}</pre>}/>}
   {collectionState==='stale'&&<Notice compact severity="warning">{tr('运行或连接已变化；产物列表需重新读取。')}</Notice>}
   {collectionState==='passed'&&!files.length&&<EmptyState title="尚无产物" body={tr('当前结果目录为空。')}/>}
  </div>}
  {(tab==='产物'||tab==='结构')&&<>
   <div className="artifacts-layout"><div className="file-list">{files.map(f=><button key={f.name} type="button" data-control="row" aria-current={selected===f.name?'true':undefined} disabled={!connected} onClick={()=>void openFile(f.name)}><Files size={13}/><span>{f.name}</span><small>{(f.size/1024).toFixed(1)} KB</small></button>)}</div><div className="artifact-preview">
   {selected&&<div className="toolbar"><span>{selected}</span>{!readRun&&(/\.(xyz|traj)$/i.test(selected)||(run.engine==='magus.tool'&&selected==='slab.vasp'))&&<><input className="frame-input" type="number" min={0} aria-label="frame" value={frame} onChange={e=>changeFrame(Number(e.target.value))}/><Button disabled={!connected||!validFrame} onClick={()=>void preview()}>{tr("结构预览")}</Button></>}</div>}
   {partialFile}{loadingFile?<LoadingState label={tr('正在读取文件…')}/>
    :fileError?<ErrorState title="无法读取产物文件" retained={tr('保留当前文件选择。')} details={<pre>{fileError}</pre>}
     action={<Button disabled={!connected} disabledReason={tr('作业服务未连接')} onClick={()=>void openFile(selected)}>{tr('重新读取文件')}</Button>}/>
    :image?<img className="artifact-image" src={image} alt={selected}/>
    :structure&&tab==='结构'?<Structure data={structure} viewKey={JSON.stringify([identity,selected])}/>
    :<><CodeEditor onLineSelection={setFileEvidenceRange} value={text||tr('选择一个产物查看原始输出')} onChange={()=>{}} readOnly language="plaintext"/>{connected&&!readRun&&selected&&text&&<EvidenceSelection source={{kind:'artifact',runId:run.id,name:selected,target:'run'}} text={text} range={fileEvidenceRange}/>}</>}
  </div></div></>}
  {tab==='评估'&&<pre className="report">{JSON.stringify(analysis,null,2)}</pre>}
  {tab==='曲线'&&<>{partialFile}<Chart text={text} name={selected} viewKey={JSON.stringify([identity,selected])}/></>}
  </div>
   {viewActive&&!readOnly&&!workflowBound&&terminal(run.status)&&resume===identity&&<Modal title={tr("从实际 checkpoint 创建续算")} onClose={()=>setResume(null)}>
    <ResumeParametersEditor engine={run.engine} value={resumeParameters} onChange={setResumeParameters} disabled={!connected||working||resumePending}/>
    <Button variant="primary"  disabled={!connected||working||!continuation.allowed} onClick={()=>void createResume()}>{tr(resumePending?'重试同一续算请求':'创建续算草稿')}</Button>
    {resumePending&&<Notice compact >{tr('响应未确认；保留原参数与幂等键，重试只核对同一草稿，不提交计算。')}</Notice>}
   </Modal>}
   {discardConfirmation&&<Modal title="清除损坏的本地续算记录" onClose={closeResumeDiscard}>
    <p><strong>{run.name}</strong> · <code>{run.id}</code></p>
    <p>{tr('我已核对现有作业和草稿；清除损坏的本地续算记录后，需要重新填写并人工创建请求。继续？')}</p>
    <div className="button-row"><Button  onClick={closeResumeDiscard}>{tr('取消')}</Button><Button variant="danger" disabled={working} onClick={()=>discardCorruptResume(discardConfirmation)}>{tr('已核对，清除损坏记录')}</Button></div>
   </Modal>}
 </div>;
}
