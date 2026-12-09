import Button from '../../ui/Button';
import {billingSummary} from '../../../contracts/compute/billing-summary.mjs';
import Notice from '../../ui/Notice';
import Disclosure from '../../ui/Disclosure';
import {taskDraftStorage} from './task-draft-storage';
import {ErrorState, LoadingState} from '../../ui/States';
import {useDeploymentContext} from "./useDeploymentContext";
import ConsumerTargetReview from './ConsumerTargetReview';
import {consumerTargetApi} from "../../api/consumer-stage-client";
import {useConsumerTargetStatus} from './useConsumerTargetStatus';
import {useLocalReviewStatus,currentLocalReview,localReviewNotice} from './useLocalReviewStatus';
import {useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,Save,Play,PackageCheck,RefreshCw} from 'lucide-react';
import {api} from '../../api/worker';
import {type Environment} from '../../../contracts/dto/compute';
import {type Run,type ClusterRun} from '../../../contracts/dto/runs';
import {deploymentCurrent,snapshotIdentity,validDeployment,clusterDeploymentChoice} from "../../../contracts/compute/deployment.mjs";
import {normalizeSteps,workflowMissing} from '../../../contracts/workflows/task-fields.mjs';

import {getLanguage,t} from "../../ui/i18n";
import {HelpTip} from '../../ui/Tooltip';
import {isTaskPygasDirty,useTaskPygasDirty} from "../pygas/pygas-local-draft";
import {deploymentApi} from "../../api/deployment-client";
import {taskApi} from '../../api/task-client';
import {resourceDeploymentQueue} from "../../../contracts/compute/deployment-authorization.mjs";
import {unavailableDesktopTaskSource} from '../../../contracts/compute/task-worker-binding.mjs';
import {desktopTaskSourceNotice} from '../compute/desktop-task-source';

import {deploymentOutbox} from "./deployment-draft.mjs";
import {sameDeploymentConfig} from "../../../contracts/compute/deployment-draft.mjs";

import {workflowOutbox} from "./draft-outbox.mjs";

import {markOperationError,operationErrorReference,type OperationId} from '../../api/operation-diagnostics';
import {diagnosticContext,diagnosticCurrent,deploymentDiagnosticJournal,executionNotStarted,type DiagnosticContext} from "../diagnostics/ui-diagnostics.mjs";

import type {DiagnosticRepairRequest} from '../diagnostics/repair-request.mjs';
import {DeploymentDiagnostics,InlineDiagnostic} from "../diagnostics/DiagnosticNotice";
function connectionKey(task:any,config:any){return JSON.stringify([task.id,task.parameterRevision,task.deployment?.revision,task.deployment?.prepared?.artifactId,task.deployment?.workerBinding,config.target,config.targetId,config.projectId]);}
export default function DeploymentPanel({task,worker:connected,restoring=false,environments:parentEnvironments,onSavedReturn,onTask,onRun,onError,onRefresh,onReconnect,onReviewWorkerUpdate,onAutomaticRestore,onOpenConnections,onQueueSettings,onRepair}:{onRepair?:(request:DiagnosticRepairRequest)=>void;onOpenConnections?:(source:{taskId:string;runId?:string;clusterId?:string})=>void;onQueueSettings?:(clusterId:string)=>void;task:any;worker:boolean;restoring?:boolean;environments:Environment[];onSavedReturn?:(id:string)=>void;onTask:(id:string)=>void;onRun:(id:string,kind:string)=>void;onError:(e:unknown)=>void;onRefresh:()=>void|Promise<void>;onReconnect?:()=>unknown|Promise<unknown>;onReviewWorkerUpdate?:()=>Promise<unknown>;onAutomaticRestore?:()=>unknown|Promise<unknown>}){
 const sourceUnavailable=unavailableDesktopTaskSource(task);
 const worker=connected&&!restoring&&!sourceUnavailable;
 const [connectionNotice,setConnectionNotice]=useState<{action:string;scope:string}|null>(null);
 const [busyLabel,setBusyLabel]=useState(''),[previewPending,setPreviewPending]=useState<{scope:string;name:string;sequence:number}|null>(null),[runPending,setRunPending]=useState<{scope:string;sequence:number}|null>(null);
 const previewFlight=useRef<{scope:string;name:string;sequence:number}|null>(null),runFlight=useRef<{scope:string;sequence:number}|null>(null);
 const authAction=(error:unknown)=>String(error).includes('needs_worker_update')?'update':String(error).includes('needs_human_auth')?(executionNotStarted(error)?'auth_draft':'auth'):'';
 const [busyAction,setBusyAction]=useState<'save'|'prepare'|'execute'|null>(null),busy=busyAction!==null;
 const [saved,setSaved]=useState(false),[run,setRun]=useState<Run|ClusterRun|null>(null),[reviewedReceipt,setReviewedReceipt]=useState<string|null>(null),[preview,setPreview]=useState<any>(null);
 const [draftSaving,setDraftSaving]=useState(false),[draftError,setDraftError]=useState('');
 const [diagnostics,setDiagnostics]=useState(()=>deploymentDiagnosticJournal.list(task.id));
 useEffect(()=>{setDiagnostics(deploymentDiagnosticJournal.list(task.id));},[task.id]);
 useEffect(()=>{setDiagnostics(deploymentDiagnosticJournal.reconcile(task));},[task.id,task.updatedAt,JSON.stringify(task.execution)]);
 const outbox=useMemo(()=>deploymentOutbox(task.id,taskDraftStorage),[task.id]);
 const scienceDraft=useMemo(()=>{try{return workflowOutbox(task.id,taskDraftStorage);}catch{return {pendingCount:1,activeSave:null};}},[task.id]);
 const [,scienceChanged]=useState(0);
 useEffect(()=>{const pending=scienceDraft.activeSave;if(sourceUnavailable||!pending)return;let current=true;void pending.finally(()=>{if(current){scienceChanged(n=>n+1);void onRefresh();}}).catch(()=>{});return()=>{current=false;};},[task.id,task.parameterRevision,scienceDraft.activeSave,sourceUnavailable]);
 const [config,setConfig]=useState<any>(()=>outbox.current(task)),configRef=useRef(config);configRef.current=config;
 const compositionDirty=useTaskPygasDirty(task.id);
 const aiReady=task.review?.status==='ready'&&task.review.parameterRevision===task.parameterRevision,localStatus=useLocalReviewStatus(task,worker),localReady=currentLocalReview(task,localStatus);
 const missing=workflowMissing(normalizeSteps(task.steps||[],task.parameters||{},task.missingFields||[]),task.parameters||{},task.missingFields||[]);
 const ready=!compositionDirty&&!scienceDraft.pendingCount&&task.workspaceChoice!=='pending';
 const localNotice=localReviewNotice(task,localStatus,busy);
 const inputFindings=task.inputBinding?.parameterRevision===task.parameterRevision&&task.inputBinding?.artifactId===task.deployment?.prepared?.artifactId&&Array.isArray(task.inputBinding?.findings)?task.inputBinding.findings.filter((finding:any)=>typeof finding?.message==='string'):[];
 const {catalog,contextReady,environments,clusters,readContext,reconnect,reconnecting,latestTask,alive}=useDeploymentContext({task,worker,restoring,parentEnvironments,readDeploymentContext:deploymentApi.read,onReconnect:sourceUnavailable?undefined:onReconnect,onAutomaticRestore:sourceUnavailable?undefined:onAutomaticRestore,onError});
 useEffect(()=>{const value=outbox.current(task);configRef.current=value;setConfig(value);setSaved(!outbox.pending&&sameDeploymentConfig(value,task.deployment?.config));},[task.id,task.parameterRevision,task.deployment?.revision,task.deploymentDraft?.revision]);
 const runSequence=useRef(0),inspectSequence=useRef(0),mutationSequence=useRef(0),current=useRef({taskId:task.id,parameterRevision:task.parameterRevision,sourceUnavailable,scope:''}),runRef=useRef(run),busyRef=useRef(busy);busyRef.current=busy;
 const scope=JSON.stringify([task.id,task.parameterRevision,task.deployment?.revision,task.deployment?.prepared?.artifactId,config,worker,sourceUnavailable]);
 if(current.current.scope!==scope){runSequence.current++;inspectSequence.current++;if(current.current.taskId!==task.id||current.current.parameterRevision!==task.parameterRevision||current.current.sourceUnavailable!==sourceUnavailable)mutationSequence.current++;current.current={taskId:task.id,parameterRevision:task.parameterRevision,sourceUnavailable,scope};}
 runRef.current=run;
 useEffect(()=>{busyRef.current=false;setBusyAction(null);setRun(null);setReviewedReceipt(null);setPreview(null);setDraftError('');setDraftSaving(false);},[task.id,task.parameterRevision,sourceUnavailable]);
 useEffect(()=>()=>{runSequence.current++;inspectSequence.current++;mutationSequence.current++;},[]);
 function invalidate(){runSequence.current++;inspectSequence.current++;}
 function reportError(error:unknown,context:DiagnosticContext,operation?:OperationId){const diagnostic=operation?markOperationError(operation,error):error;const record=deploymentDiagnosticJournal.add(diagnostic,context,operationErrorReference(diagnostic));if(alive.current&&latestTask.current.id===context.taskId){setDiagnostics(deploymentDiagnosticJournal.reconcile(latestTask.current));const action=authAction(error);if(action&&diagnosticCurrent(record,latestTask.current,configRef.current))setConnectionNotice({action,scope:connectionKey(latestTask.current,configRef.current)});}}
 function errorContext(operation:string,runId?:string){const value=configRef.current,target=(value.target==='cluster'?clusters:environments).find(item=>item.id===value.targetId);return diagnosticContext(latestTask.current,value,operation,runId,target?.name||'');}
 async function flushDraft(reportFailure=true,operation?:OperationId){if(current.current.sourceUnavailable)return;if(outbox.activeSave)return outbox.activeSave;const taskId=task.id,revision=task.parameterRevision,context=errorContext('save'),owns=()=>!current.current.sourceUnavailable&&alive.current&&latestTask.current.id===taskId&&latestTask.current.parameterRevision===revision;setDraftSaving(true);try{const value=await outbox.flush(args=>deploymentApi.saveDraft(args));if(owns()){setDraftError('');if(value){latestTask.current=value;await onRefresh();}}return value;}catch(error){if(reportFailure)reportError(error,context,operation);if(owns())setDraftError(error instanceof Error?error.message:String(error));throw error;}finally{if(owns())setDraftSaving(false);}}
 useEffect(()=>{if(contextReady&&outbox.pending&&!outbox.activeSave)void flushDraft().catch(()=>{});},[contextReady]);
 function patch(value:any){if(busyRef.current||current.current.sourceUnavailable)return;const next={...configRef.current,...(value.target!==undefined||value.targetId!==undefined?{paidConditions:undefined}:{}),...value,projectId:'',localPurpose:value.target!==undefined?undefined:'localPurpose' in value?value.localPurpose:configRef.current.localPurpose};try{outbox.stage(next,latestTask.current);configRef.current=next;invalidate();mutationSequence.current++;setConfig(next);setSaved(false);setRun(null);setReviewedReceipt(null);setPreview(null);setDraftError('');if(contextReady)void flushDraft().catch(()=>{});}catch(error){setDraftError(error instanceof Error?error.message:String(error));}}
 function resources(key:string,value:any){patch({resources:{...configRef.current.resources,[key]:value}});}
 function owner(sequence:number){return alive.current&&mutationSequence.current===sequence&&current.current.taskId===task.id&&current.current.parameterRevision===task.parameterRevision;}
 async function persist(sequence:number){if(scienceDraft.pendingCount)throw Error(t('科学参数仍有未保存的修改，请返回流程保存后复核。'));if(isTaskPygasDirty(task.id))throw Error(t('当前流程有未保存的 CV/Bias 修改，请先返回并保存或放弃草稿。'));await flushDraft(false);if(!owner(sequence))return false;const requested={...configRef.current,projectId:''};const value=await deploymentApi.save({taskId:task.id,value:requested,expectedDraftRevision:Math.max(latestTask.current.deploymentDraft?.revision||0,outbox.ack?.deploymentDraft?.revision||0)});if(!owner(sequence))return false;latestTask.current=value;configRef.current=outbox.current(value);setConfig(configRef.current);setSaved(true);await onRefresh();return owner(sequence);}
 async function save(){if(busyRef.current||current.current.sourceUnavailable)return false;const sequence=++mutationSequence.current,context=errorContext('save');invalidate();busyRef.current=true;setBusyLabel(t('正在保存运行设置…'));setBusyAction('save');setReviewedReceipt(null);setPreview(null);try{return await persist(sequence);}catch(error){reportError(error,context,'deployment.save');return false;}finally{if(owner(sequence)){busyRef.current=false;setBusyAction(null);}}}
 async function prepare(){if(busyRef.current||current.current.sourceUnavailable)return;const sequence=++mutationSequence.current;let context=errorContext('prepare');invalidate();busyRef.current=true;setBusyLabel(t('正在保存运行设置…'));setBusyAction('prepare');setRun(null);setReviewedReceipt(null);setPreview(null);try{if(!await persist(sequence))return;context=errorContext('prepare');setBusyLabel(t('正在准备输入快照…'));const value=await deploymentApi.prepare(task.id);context={...context,runId:value.id,preparedId:value.id};if(!owner(sequence))return;invalidate();setRun(value);await onRefresh();}catch(error){reportError(error,context,'deployment.prepare');}finally{if(owner(sequence)){busyRef.current=false;setBusyAction(null);}}}
 const receipt=run?snapshotIdentity(task,run):null;
 const prepared=!!(saved&&deploymentCurrent(task,localReady?localStatus.value?.authority:undefined)&&run&&run.id===task.deployment?.prepared?.artifactId&&['draft','ready'].includes(run.status));
 async function execute(){
  if(current.current.sourceUnavailable||isTaskPygasDirty(task.id)||busyRef.current||!ready||!contextReady||targetMissing||configIssue||queueIssue||activeAttempt||outbox.error||draftError||reconcileFirst||checkingRun)return;
  const sequence=++mutationSequence.current;let context={...errorContext('execute',run?.id),phase:'blocked'};setConnectionNotice(null);invalidate();busyRef.current=true;setBusyLabel(t('正在保存运行设置…'));setBusyAction('execute');
  try{
   let attempt=run;
   if(!prepared||outbox.pending||outbox.error){
    if(!await persist(sequence))return;setBusyLabel(t('正在准备输入快照…'));context=errorContext('prepare');attempt=await deploymentApi.prepare(task.id);if(!owner(sequence))return;setRun(attempt);await onRefresh();if(!owner(sequence))return;
   }
   if(!attempt)return;if(!['draft','ready'].includes(attempt.status))throw Error(t('此输入版本已有运行记录；请核对原记录或修改下一版输入。'));const identity=snapshotIdentity(latestTask.current,attempt);if(!identity)throw Error(t('当前输入快照身份不完整，请重新准备。'));
   context=errorContext('execute',attempt.id);setBusyLabel(t('正在核对输入并提交…'));
   const result=await taskApi.execute({taskId:task.id,artifactId:attempt.id,inputReceipt:identity});if(!owner(sequence))return;context={...context,phase:result.status==='unknown'?'unknown':'confirmed'};
   if(result.status==='unknown')reportError(('reconciliation' in result?result.reconciliation?.message:undefined)||t('提交响应未确认，请核对原作业；不会自动重提。'),context,'deployment.execute');
   setRun(result);await onRefresh();if(owner(sequence))onRun(result.id,'kind' in result?'cluster-run':'run');
  }catch(error){reportError(error,context,'deployment.execute');}finally{if(owner(sequence)){busyRef.current=false;setBusyAction(null);}}
 }
 const reconcileRunId=task.deployment?.prepared?.artifactId,reconcileTarget=task.deployment?.config?.target;
 const historicalRunIds:string[]=sourceUnavailable?[...new Set<string>([reconcileRunId,task.execution?.artifactId,...(task.artifacts||[]).filter((item:any)=>item.kind==='run'||item.kind==='cluster-run').map((item:any)=>item.id)].filter(id=>typeof id==='string'&&id))]:[];
 const reconcileAvailable=!!reconcileRunId&&worker&&['local','cluster'].includes(reconcileTarget);
 const checkingRun=reconcileAvailable&&runPending?.scope===current.current.scope&&runPending.sequence===runSequence.current;
 async function load(operation?:OperationId){
  const id=reconcileRunId,requestScope=current.current.scope;if(current.current.sourceUnavailable||!reconcileAvailable||runFlight.current?.scope===requestScope&&runFlight.current.sequence===runSequence.current)return;
  const expectedPrepared={artifactId:id,parameterRevision:task.deployment.prepared.parameterRevision,deploymentRevision:task.deployment.prepared.deploymentRevision},sequence=++runSequence.current,flight={scope:requestScope,sequence};runFlight.current=flight;
  const valid=()=>alive.current&&sequence===runSequence.current&&requestScope===current.current.scope;setRunPending(flight);
  const cluster=reconcileTarget==='cluster';
  try{const value=await api<Run|ClusterRun>('POST',cluster?'/api/cluster/status':'/api/run/status',{run_id:id});if(!valid()||value.id!==id)return;await taskApi.linkRun({taskId:task.id,runId:id,kind:cluster?'cluster-run':'run',expectedPrepared});if(!valid())return;setRun(value);setConnectionNotice(previous=>previous?.action==='auth'&&previous.scope===connectionKey(task,config)?null:previous);await onRefresh();}
  catch(error){if(valid()){const diagnostic=operation?markOperationError(operation,error):error,action=authAction(error);if(action)setConnectionNotice({action,scope:connectionKey(task,config)});else onError(diagnostic);}}
  finally{if(runFlight.current===flight)runFlight.current=null;if(valid())setRunPending(null);}
 }

 const connectionAction=connectionNotice?.scope===connectionKey(task,config)?connectionNotice.action:'';
 const originalConnectionRunId=connectionAction==='auth'?reconcileRunId:undefined;
 useEffect(()=>{void load();},[task.id,task.deployment?.prepared?.artifactId,task.parameterRevision,task.deployment?.revision,worker,config.target,config.targetId,config.projectId]);
 async function inspect(name:string){
  const requestScope=current.current.scope;if(current.current.sourceUnavailable||!run||busyRef.current||run.id!==task.deployment?.prepared?.artifactId||previewFlight.current?.scope===requestScope&&previewFlight.current.name===name&&previewFlight.current.sequence===inspectSequence.current)return;
  const id=run.id,sequence=++inspectSequence.current,flight={scope:requestScope,name,sequence};previewFlight.current=flight;
  const valid=()=>alive.current&&sequence===inspectSequence.current&&requestScope===current.current.scope&&runRef.current?.id===id;setPreview(null);setPreviewPending(flight);
  try{const value=await api('POST','kind' in run?'/api/cluster/input':'/api/run/input',{run_id:id,name});if(valid())setPreview({...value,studioPreviewRunId:id,studioPreviewScope:requestScope});}
  catch(error){if(valid())onError(markOperationError('deployment.preview-input',error));}
  finally{if(previewFlight.current===flight)previewFlight.current=null;if(valid())setPreviewPending(null);}
 }

 useEffect(()=>{inspectSequence.current++;previewFlight.current=null;setPreviewPending(null);setReviewedReceipt(null);setPreview(null);},[receipt]);
 const [targetNonce,setTargetNonce]=useState(0),targetConfirmed=useConsumerTargetStatus(task,worker,targetNonce),consumerTarget=['bias.validate','gpumd.sampling'].includes(task.parameters?.engine),consumerHuman=localReady&&consumerTarget;
 const targets=config.target==='cluster'?clusters:environments;
 const activeAttempt=['validating','submitting','unknown'].includes(task.execution?.phase)||!!run&&['queued','running','unknown'].includes(run.status);
 const reconcileFirst=!!reconcileRunId&&(!run||activeAttempt||connectionAction==='auth');
 const targetMissing=contextReady&&!!config.targetId&&!targets.some(target=>target.id===config.targetId);
 const selectedCluster=config.target==='cluster'?clusters.find(cluster=>cluster.id===config.targetId):null,queueManaged=!!selectedCluster&&Object.hasOwn(selectedCluster,'queue_targets');
 const registeredTargets=resourceDeploymentQueue(selectedCluster,task.parameters?.engine)?.targets??[];
 const paidChoices=(selectedCluster?.queue_targets??[]).filter((item:any)=>item.enabled&&item.usage_class==='paid'&&item.engines.includes(task.parameters?.engine));
 const queueTargets=[...registeredTargets,...paidChoices.filter((item:any)=>!registeredTargets.some(other=>other.id===item.id))];
 const explicitTarget=queueTargets.find(item=>item.id===config.resources.queue_target_id);
 const paidChoice=explicitTarget?.usage_class==='paid';
 let queueIssue='';
 if(queueManaged){
  if(config.queueSelection!=='policy')queueIssue=t('请选择此计算资源已登记的队列环境。');
  else if(!queueTargets.length)queueIssue=t('此资源没有为当前引擎启用的队列环境。');
  else if(config.resources.queue_target_id&&!explicitTarget)queueIssue=t('所选队列环境已不可用，请重新选择。');
  else if(!explicitTarget&&!registeredTargets.some(item=>item.usage_class==='owned'))queueIssue=t('请明确选择本次使用的付费队列。');
  else if(explicitTarget?.limits){
   const requested={cpus:config.resources.cpus,gpus:config.resources.gpus,memory_mb:config.resources.memory_mb,max_seconds:config.maxSeconds};
   const exceeded=Object.entries(requested).filter(([key,amount])=>typeof amount==='number'&&typeof explicitTarget.limits[key]==='number'&&amount>explicitTarget.limits[key]).map(([key])=>key);
   if(exceeded.length)queueIssue=t('本次请求超过所选队列的资源上限。')+' '+exceeded.join(', ');
  }
 }
 const queueSettings=selectedCluster&&onQueueSettings&&<Button size="sm" data-testid="deployment-queue-settings" disabled={busy}
  onClick={()=>onQueueSettings(selectedCluster.id)}>{t('队列设置')}</Button>;
 let configIssue='';try{validDeployment(config);}catch(error){configIssue=error instanceof Error?error.message:String(error);}
 const previewingInput=previewPending?.scope===current.current.scope&&previewPending.sequence===inspectSequence.current;
 const canSave=!busy&&contextReady&&!targetMissing&&!!config.targetId&&!configIssue&&!scienceDraft.pendingCount&&!compositionDirty;
 const canPrepare=!busy&&!checkingRun&&!activeAttempt&&!compositionDirty&&contextReady&&ready&&!targetMissing&&!configIssue&&!queueIssue;
 return <div className="page deployment-page" data-testid="deployment-page">
 <div className="page-heading">
  <div><h1>{t('运行设置')}</h1><p>{task.name}{task.parameters?.engine&&<code> · {task.parameters.engine}</code>}</p></div>
  <Button  onClick={()=>onTask(task.id)}><ArrowLeft size={15}/>{t('返回计算流程')}</Button>
 </div>
 <LoadingState busy={reconnecting||draftSaving&&!busy||previewingInput} label={t(reconnecting?'正在连接…':previewingInput?'正在读取输入预览…':'正在保存部署草稿…')}/>
 {localReady&&<Notice compact announce={false}  data-testid="local-deployment-authority">{t(consumerHuman?'本地输入复核已记录；可选人工核对目标，执行时检查实际产物和环境。':'本地人工输入复核仅用于所审阅的本机环境；AI状态未改变。')}</Notice>}
 {!!inputFindings.length&&<Disclosure className="deployment-check-details" data-testid="deployment-input-findings" summary={<>{t('输入检查提示')} · {inputFindings.length}</>}><ul>{inputFindings.map((finding:any,index:number)=><li key={finding.code+':'+index}>{t(finding.message)}</li>)}</ul></Disclosure>}
 {!ready&&(scienceDraft.pendingCount||task.workspaceChoice==='pending')&&<Notice compact severity="error"  >{t(scienceDraft.pendingCount?'科学参数仍有未保存的修改，请返回流程保存后复核。':'请先选择工作区或沿用草稿目录。')}</Notice>}
 {localNotice?.role==='alert'&&(localStatus.phase==='error'||!aiReady)&&<Notice compact severity="error" role="alert" data-testid="local-review-status">{t(localNotice.message)}{localNotice.error&&<p>{t(localNotice.error)}</p>}</Notice>}
 {localNotice?.role==='status'&&!aiReady&&<Disclosure className="deployment-check-details" summary={t('输入检查详情（可选）')}><Notice compact role="status" data-testid="local-review-status">{t(localNotice.message)}</Notice></Disclosure>}
 {!sourceUnavailable&&!aiReady&&<Notice compact className="deployment-check-summary"  data-testid="deployment-review-advisory">{t(task.review?.status==='ready'?'旧复核对应其他参数版本；可运行当前已保存输入。':'当前版本尚未复核；可直接运行，也可返回流程让 Agent 检查。')}</Notice>}{!!missing.length&&<Notice compact  >{t('流程检查提示')} · {missing.length}</Notice>}{!sourceUnavailable&&activeAttempt&&<Notice compact className="deployment-check-summary"  data-testid="deployment-active-attempt">{t('原作业仍在运行或待核对；可以编辑下一版草稿，核对原作业后再提交。')}</Notice>}
 {!sourceUnavailable&&connectionAction&&<Notice compact severity="warning" data-testid="deployment-auth-action"><p>{t(connectionAction==='update'?'此连接方式需要按原来源更新作业服务；不会自动更新或改用其它连接。':connectionAction==='auth_draft'?'请完成原连接的私有认证，再提交此草稿。':'需要人工认证；请打开私有认证界面，现有作业不会重提。')}</p>{['auth','auth_draft'].includes(connectionAction)&&onOpenConnections&&<Button disabled={busy} onClick={()=>onOpenConnections({taskId:task.id,...originalConnectionRunId?{runId:originalConnectionRunId}:{},clusterId:originalConnectionRunId?task.deployment.config.targetId:config.targetId})}>{t(originalConnectionRunId?'核对原作业连接':'打开集群连接')}</Button>}{connectionAction==='update'&&onReviewWorkerUpdate&&<Button disabled={busy||reconnecting} onClick={()=>void onReviewWorkerUpdate().catch(onError)}>{t('按原来源更新作业服务')}</Button>}</Notice>}
 {!contextReady&&<Notice compact severity="warning" data-testid="deployment-context-state"><strong>{t(sourceUnavailable?desktopTaskSourceNotice(sourceUnavailable):catalog.status==='loading'?'正在读取此流程的计算资源…':catalog.status==='error'?'暂时无法读取此流程的计算环境':restoring?'正在核对此流程的已有计算服务…':'尚未连接此流程的计算资源。')}</strong>{catalog.error&&<InlineDiagnostic error={catalog.error}/>}<div className="button-row">{!sourceUnavailable&&onReconnect&&<Button  disabled={reconnecting||restoring} onClick={()=>void reconnect().catch(onError)}>{t(reconnecting?'正在连接…':'恢复此流程的连接')}</Button>}{worker&&<Button  onClick={()=>void readContext()}>{t('重新读取')}</Button>}</div></Notice>}
 <fieldset className="card deployment-settings" disabled={busy||!contextReady}><legend>{t('计算目标与工作目录')}</legend><div className="form-row"><label>{t('计算位置')}<select aria-label={t('计算位置')} value={config.target} onChange={e=>{patch({target:e.target.value,maxSeconds:e.target.value==='cluster'?null:300,targetId:'',inputSource:'local',queueSelection:undefined,resources:clusterDeploymentChoice(config.resources,null).resources});}}><option value="cluster">SSH {t('集群')}</option><option value="local">{t(sourceUnavailable?'原作业服务（历史）':'当前 SSH 服务器')}</option></select></label><label>{t('计算环境')}<select aria-label={t('部署环境')} value={config.targetId} onChange={e=>{const target=targets.find(v=>v.id===e.target.value);patch({targetId:e.target.value,...clusterDeploymentChoice(config.resources,config.target==='cluster'?target:null)});}}><option value="">{t('请选择')}</option>{config.targetId&&!targets.some(target=>target.id===config.targetId)&&<option value={config.targetId} disabled>{config.targetId}</option>}{targets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
 {historicalRunIds.length>0&&<section data-testid="deployment-historical-run"><h2>{t('原作业记录')}</h2><ul>{historicalRunIds.map(id=><li key={id}><code>{id}</code></li>)}</ul></section>}
 {targetMissing&&<Notice compact>{t('所选计算目标已不在登记列表中，请重新选择。')}</Notice>}
 <div className="form-row">
  <div className="deployment-help-field"><div><label htmlFor="deployment-directory-name">{t('工作目录名')}</label><HelpTip label={t('目录细节')} content={t('在已授权的运行根目录中创建独立目录，不修改引擎仓库。')}/></div><input id="deployment-directory-name" aria-label={t('工作目录名')} value={config.directoryName} onChange={e=>patch({directoryName:e.target.value})}/></div>
  <label>{t('输入来源')}<select aria-label={t('输入来源')} value={config.inputSource} onChange={e=>patch({inputSource:e.target.value})}><option value="local">{t(sourceUnavailable?'原作业服务已登记输入':'当前服务器已登记输入')}</option>{config.target==='cluster'&&<option value="remote">{t('目标集群已有输入')}</option>}</select></label>
  <label>{t('时长上限')} · s<input aria-label={t('部署时长')} type="number" min={1} value={config.maxSeconds??''} placeholder={config.target==='cluster'?t('按站点规定'):undefined} onChange={e=>patch({maxSeconds:e.target.value===''&&config.target==='cluster'?null:Number(e.target.value)})}/></label>
 </div>
 {queueManaged&&<section className="queue-deployment-choice">
  <label>{t('队列与环境')}<select aria-label={t('部署队列环境')} value={config.queueSelection==='policy'?(config.resources.queue_target_id||''):'__manual__'} onChange={e=>{if(e.target.value!=='__manual__')patch({...clusterDeploymentChoice(config.resources,selectedCluster,e.target.value),paidConditions:undefined});}}>
   {config.queueSelection!=='policy'&&<option value="__manual__" disabled>{t('原手动队列')}{config.resources.queue&&' · '+config.resources.queue}</option>}
   <option value="">{t('按资源的队列顺序选择')}</option>{queueTargets.map((target:any)=><option key={target.id} value={target.id}>{target.queue} · {target.id}{target.usage_class==='paid'?' · '+t('付费'):''}</option>)}
  </select></label> {paidChoice&&<label>{t('本次付费说明（可选）')}<input aria-label={t('本次付费说明（可选）')} maxLength={2048} value={config.paidConditions||''} onChange={event=>patch({paidConditions:event.target.value})}/></label>}
  {queueIssue&&<Notice compact data-testid="deployment-queue-issue">{queueIssue}{queueSettings}</Notice>}
 </section>}
 {config.target==='cluster'?<div className="form-row">{!queueManaged&&<label>{t('队列')}<input aria-label={t('部署队列')} value={config.resources.queue||''} onChange={e=>resources('queue',e.target.value)}/></label>}{(['cpus','gpus','memory_mb'] as const).map(k=><label key={k}>{t(k==='cpus'?'CPU 数量':k==='gpus'?'GPU 数量':'内存 · MiB')}<input aria-label={k} type="number" min={k==='gpus'?0:1} value={config.resources[k]} onChange={e=>resources(k,Number(e.target.value))}/></label>)}{selectedCluster?.scheduler==='slurm'&&<label>{t('Slurm QoS（可选）')}<input aria-label="Slurm QoS" value={config.resources.qos||''} onChange={e=>resources('qos',e.target.value)}/></label>}{!queueManaged&&<label>{t('调度账户（可选）')}<input value={config.resources.account||''} onChange={e=>resources('account',e.target.value)}/></label>}</div>:<label>{t('GPU 编号')}<input aria-label={t('GPU 编号')} type="number" min={0} value={config.gpu} onChange={e=>patch({gpu:Number(e.target.value)})}/></label>}
 <Disclosure data-testid="deployment-more-actions" summary={t('更多运行操作')}>
  <div className="button-row">
   {!onSavedReturn&&<Button size="sm" data-testid="save-deployment" loading={busyAction==='save'} disabled={!canSave}
    onClick={()=>void save()}>{busyAction!=='save'&&<Save size={15}/>}
    {busyAction==='save'?busyLabel:t('仅保存运行设置')}</Button>}
   {!queueIssue&&queueSettings}
  </div>
 </Disclosure></fieldset>
 {contextReady&&configIssue&&<Notice compact  >{configIssue}</Notice>}
 {(draftError||outbox.error)&&<ErrorState data-testid="deployment-draft-error" title={t('部署草稿尚未保存')} retained={t('本机部署修改已保留；保存成功前不能执行。')} details={<InlineDiagnostic error={draftError||outbox.error}/>} action={<Button disabled={!contextReady||draftSaving} onClick={()=>void flushDraft(true,'deployment.retry-save').catch(()=>{})}>{t('重试保存')}</Button>}/>}
 <Notice compact className="muted"  data-testid="deployment-draft-status">{t(draftSaving?'正在保存部署草稿…':outbox.pending?'部署修改已保留在本机，等待保存。':task.deploymentDraft?'部署草稿已随流程保存。':'')}</Notice>
 {!sourceUnavailable&&consumerTarget&&!targetConfirmed&&<Notice compact className="deployment-check-summary"  data-testid="deployment-target-advisory">{t('消费端目标尚未人工核对；可继续运行，执行时检查实际产物和目标环境。')}</Notice>}
 {consumerHuman&&saved&&<ConsumerTargetReview taskId={task.id} revision={task.parameterRevision||0} deploymentRevision={task.deployment?.revision||0} workerReady={worker} disabled={compositionDirty||busy} language={getLanguage()} api={consumerTargetApi} onConfirmed={async()=>{await onRefresh();setTargetNonce(n=>n+1);}}/>}
 {compositionDirty&&<Notice compact   data-testid="deployment-dirty-composition">{t('当前流程有未保存的 CV/Bias 修改，请先返回并保存或放弃草稿。')}</Notice>}<p className="muted">{t('部署使用已保存的参数版本')} · {task.parameterRevision??0}</p>{run&&<section className="card"><h3>{t('输入快照')} · {run.status}</h3><dl className="submission-summary"><div><dt>{t('计算环境')}</dt><dd>{'cluster_id' in run?(clusters.find(value=>value.id===run.cluster_id)?.name||run.cluster_id):(environments.find(value=>value.id===run.environment_id)?.name||run.environment_id)}</dd></div><div><dt>{t('resources' in run?'GPU 数量':'GPU 编号')}</dt><dd>{'resources' in run?run.resources.gpus:run.gpu}</dd></div>{'local_resources' in run&&run.local_resources&&<><div><dt>{t('CPU 数量')}</dt><dd>{run.local_resources.cpus}</dd></div><div><dt>{t('内存 · MiB')}</dt><dd>{run.local_resources.memory_mb}</dd></div></>}{'resources' in run&&<><div><dt>{t('CPU 数量')}</dt><dd>{'resources' in run?run.resources.cpus:'—'}</dd></div><div><dt>{t('内存 · MiB')}</dt><dd>{'resources' in run?run.resources.memory_mb:'—'}</dd></div></>}<div><dt>{t('时长上限')} · s</dt><dd>{run.max_seconds??t('按站点规定')}</dd></div></dl>{'billing' in run&&billingSummary(run.billing,getLanguage()).map(line=><p key={line}>{line}</p>)}<Disclosure summary={<>{t('技术详情')}</>}><p>{run.engine} · {run.id}</p></Disclosure>{'queue_target_snapshot' in run&&!!run.queue_target_snapshot&&<p data-testid="deployment-resolved-queue"><strong>{t('队列与环境')}</strong> · {(run.queue_target_snapshot as any).queue} · {(run.queue_target_snapshot as any).id} · v{(run as any).queue_profile_version}</p>}{'script' in run&&<Disclosure summary={<>{t('将执行的提交脚本')}</>}><pre className="batch-script">{run.script}</pre></Disclosure>}<p>{t('程序完成与科学检查分别记录；执行时仍检查实际输入和目标环境。')}</p><p>{t('参数元数据不会自动改写脚本。请核对下面的实际输入；任意 Python 驱动的参数语义绑定尚未自动验证。')}</p><div className="input-snapshot-list">{(run as any).snapshots?.map((s:any)=><div className="snapshot-input-item" key={s.name}><button data-control="row" className="tool-card" disabled={busy||run.id!==task.deployment?.prepared?.artifactId} onClick={()=>void inspect(s.name)}><strong>{s.name}</strong><small>{String(s.name).includes('.')?String(s.name).split('.').at(-1)?.toUpperCase():'FILE'} · {t(preview?.studioPreviewRunId===run.id&&preview?.studioPreviewScope===current.current.scope&&preview?.name===s.name&&preview?.sha256===s.sha256?'当前查看':'打开查看')}</small></button><Disclosure className="snapshot-input-identity" summary={<>{t('实际文件身份')}</>}><code>{s.source||(run as any).inputs?.[s.name]||t('完整路径')+' · '+t('大小未记录')}</code><p>{Number.isSafeInteger(s.size)?s.size+' bytes':t('大小未记录')}</p><code>SHA256 {s.sha256}</code></Disclosure></div>)}</div>{preview&&<Disclosure open summary={<>{preview.name}</>}><p>SHA256 {preview.sha256}</p><pre className="batch-script">{preview.text||t('二进制或大文件，请核对文件哈希与来源。')}</pre></Disclosure>}<label className="check-label"><input data-testid="review-input-snapshots" type="checkbox" disabled={compositionDirty||busy||!prepared||!receipt} checked={!!receipt&&reviewedReceipt===receipt} onChange={e=>setReviewedReceipt(e.target.checked?receipt:null)}/>{t('已人工核对实际输入（可选）')}</label><Button  onClick={()=>onRun(run.id,'kind' in run?'cluster-run':'run')}>{t('查看任务记录')}</Button></section>}
 <DeploymentDiagnostics records={diagnostics.filter(record=>record.context?.taskId===task.id)} task={task} config={config} run={sourceUnavailable?null:run} onRepair={sourceUnavailable?undefined:onRepair}/>
 <div className="flow-actions">
  {onSavedReturn&&<Button data-testid="roadmap-save-return" disabled={!canSave} loading={busyAction==='save'}
   onClick={async()=>{if(await save())onSavedReturn(task.id);}}>{t('保存并返回流程图')}</Button>}
  <span>{t(saved?'运行设置已保存':'运行设置尚未保存')}</span>
  <Button data-testid="prepare-deployment" loading={busyAction==='prepare'} disabled={!canPrepare} onClick={()=>void prepare()}>
   {busyAction!=='prepare'&&<PackageCheck size={15}/>}
   {busyAction==='prepare'?busyLabel:t('准备输入快照')}</Button>
  {reconcileRunId&&<Button variant={reconcileFirst?'primary':'secondary'} data-testid="reconcile-deployment-run" loading={checkingRun}
   disabled={busy||!reconcileAvailable} onClick={()=>void load('deployment.reconcile')}>{!checkingRun&&<RefreshCw size={15}/>}
   {t(checkingRun?'正在核对运行状态…':'核对运行状态')}</Button>}
  <Button variant={reconcileFirst?'secondary':'primary'} data-testid="execute-deployment" loading={busyAction==='execute'}
   disabled={reconcileFirst||checkingRun||!canPrepare||!!draftError||!!outbox.error} onClick={()=>void execute()}>
   {busyAction!=='execute'&&<Play size={15}/>}
   {busyAction==='execute'?busyLabel:t('保存并运行')}</Button>
 </div></div>;
}
