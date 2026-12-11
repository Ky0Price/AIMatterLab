import {magusText,magusOperations,type MagusOperation} from '../ui/magus-text';
import MonitorAttention from '../features/runs/MonitorAttention';
import type {ComputeConsoleChannel,ComputeConsoleResource,ComputeConsoleTerminal,ManagedResource,MonitorNotice} from '../../contracts/dto/managed-compute';
import {NextConversationAttention,type AttentionValue} from '../features/conversations/ConversationAttention';
import {activityKey,nextConversationAttention,useConversationActivity} from '../features/conversations/useConversationActivity';
import type {ConversationAttentionTarget} from '../../contracts/dto/conversation-activity';
import {useManagedResources} from '../features/compute/useManagedResources';
import CodexEnvImportDialog from '../features/conversations/CodexEnvImportDialog';
import GuideSpotlight from '../features/onboarding/GuideSpotlight';
import SetupLesson,{type SetupLessonLocation} from '../features/onboarding/SetupLesson';
import type {StudioRequest,StudioResponse} from '../../contracts/dto/ipc';
import {engines} from '../ui/presentation/engines';
import type {SetupGuideInfo,SetupPage,SetupProgress,SetupProgressRequest} from '../../contracts/dto/setup-guide';
import type {ModelReply,SetupPreferences,SetupVisit} from '../features/onboarding/SetupAssistant';
import {CircleHelp,FileCode2} from 'lucide-react';
import product from "../../contracts/product.json";
import type {DeleteConversationGroupRequest,DeleteConversationGroupResult} from '../../contracts/dto/agent';
import {savedSshChoice,sshConnectionCode,sshStateLabel} from "../features/compute/ssh-connection-types";
import {desktopTaskSourceNotice} from '../features/compute/desktop-task-source';
import {unavailableDesktopTaskSource,isSshWorkerBinding,sameSshWorkerData,recoverableProjectDraft,taskWorkerSource,unboundWorkflow} from '../../contracts/compute/task-worker-binding.mjs';
import {preparedProjectId} from '../../contracts/compute/deployment.mjs';
import {diagnosticAttachmentPrompt,generalDiagnosticAttachmentPrompt,generalDiagnosticEvidence,type DiagnosticRepairRequest} from '../features/diagnostics/repair-request.mjs';
import {computeResources,resourceWorkspaces,sshConnections} from '../api/compute-resources';
import type {ComputeResourceState,ResourceWorkspaceReference,SshServiceState} from '../../contracts/dto/compute';
import type {ResourceToolRoute} from '../../contracts/dto/resource-tools';
import type {ResourceToolDiscussion} from '../features/tools/ResourceToolSetup';
import {offersPostprocessor} from '../features/workflows/roadmap-tool-evidence';
import {replaceClusterGuide,readClusterGuide,storeClusterGuide,type ClusterGuideProgress} from '../features/onboarding/cluster-guide-progress';
import {useToolWorkflowNavigation} from "../features/workflows/useToolWorkflowNavigation";
import type {ToolWorkflowRunLookup} from '../../contracts/dto/tool-workflows';
import {useConversationSelection,storedConversation,storeConversation} from "../features/conversations/useConversationSelection";

import ConversationCommands from "../features/conversations/ConversationCommands";
import ConversationMenu from "../features/conversations/ConversationMenu";
import ConversationRow,{type ConversationRowActions} from "../features/conversations/ConversationRow";
import {createConversationDeletionControls} from "../features/conversations/deletion-controls";
import {ConversationHistorySearch} from '../features/conversations/ConversationHistory';
import type {ConversationAnchor,ConversationHistoryTarget} from '../../contracts/dto/conversation-history';
import {conversationHistory,hasConversationHistory} from '../api/conversation-history';
import WorkbenchImageCommand from "../features/diagnostics/WorkbenchImageCommand";
import {type WorkbenchImageResult} from '../../contracts/dto/diagnostics';


import type {SshAuthenticationRequest} from "../features/cluster/SshConnectionGuide";
import {enqueueSshGuide,takeQueuedSshGuide} from './ssh-guide-queue.mjs';
import {computeConnectionCommandMatches} from "../features/compute/compute-connection-command.mjs";

import DiagnosticNotice from "../features/diagnostics/DiagnosticNotice";
import {DiagnosticRepairContext} from '../features/diagnostics/diagnostic-repair-context';
import {markOperationError,operationErrorMessage,operationErrorReference,type OperationId} from '../api/operation-diagnostics';
import {createDiagnostic,type UiDiagnostic} from "../features/diagnostics/ui-diagnostics.mjs";
import {ConfirmDialog,ConfirmProvider,useConfirm} from '../ui/ConfirmDialog';
import {ToastProvider,useToast} from '../ui/Toast';
import {statusLabel} from '../ui/StatusBadge';
import {recommendedMinimumFontSize} from '../features/settings/appearance-defaults';
import {shortcutLabel,workspaceShortcut,workspaceShortcuts,type WorkspaceShortcut} from './workspace-shortcuts';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import Disclosure from '../ui/Disclosure';
import Field from '../ui/Field';
import {EmptyState,LoadingState} from '../ui/States';

import {version as STUDIO_VERSION} from "../../package.json";
import './workspace-shortcuts.css';
import '../ui/tooltip.css';
import PaneDivider from "../ui/PaneDivider";
import Tooltip,{HelpTip} from "../ui/Tooltip";
import JobsPage,{type RecordObservation} from "../features/runs/JobsPage";
import {hostedRunServices,selectedRecordScope,matchesSelectedRecordService,readSelectedServiceRecords,recordDiagnosticMessage,type HostedRunService,type RecordServiceObservation,type RecordServiceDiagnostic} from '../features/runs/selected-service-records.mjs';
import {boundJobConversation,unifiedJobs,conversationMatches,computeProjectForSelection,toolGroups,type ClusterJob,type Job} from './workspace-shell.mjs';
import {followedProjectId} from './project-follow.mjs';
import ModuleIcon from "../ui/ModuleIcon";
import {workspaceModule,primaryDestination,workspaceSection} from './workspace-navigation.mjs';
import type {CustomCvInvoke} from "../features/custom-cv/custom-cv-contract";
import type {CompositionAssetImportResult} from "../features/pygas/CompositionAssetImport";
import "../features/workflows/task-flow.css";
import ViewBoundary from "../ui/ViewBoundary";
import {tr} from "../ui/i18n";
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Home,Clock,KeyRound,GitBranch,Activity,Atom,Folder,FlaskConical,GraduationCap,Database,Server,Terminal,BookOpen,Search,Plus,ArrowUpRight,Settings as SettingsIcon,Sun,Moon,Minus,Square,X,RefreshCw,PanelLeftClose,PanelLeftOpen,PanelRightOpen,Play,ChevronRight,Save,PlugZap,Check,MessageSquare,ChevronDown,ChevronUp} from 'lucide-react';
import {TaskCards,Relations,ToolPage,WorkflowPage} from "../features/workflows/Workflows";
import {tasks,tools} from "../features/workflows/workflow-catalog.mjs";
import {type Plan} from "../../contracts/workflows/plan.mjs";



import {deploymentApi} from "../api/deployment-client";


import Agent from "../features/conversations/Agent";
import ComposerApproval from '../features/conversations/ComposerApproval';
import {configuredApprovalMode,type ApprovalPatch} from '../features/settings/approval-options';




import {useWorkspaceLayout} from './useWorkspaceLayout';
import {readPreference,writePreference} from '../ui/preference-storage';
import {t,getLanguage,setLanguage} from "../ui/i18n";
import RunDetail from "../features/runs/RunDetail";
import RunReview from "../features/runs/RunReview";



import {CodeEditor} from "../ui/widgets";
import {EvidenceConversation,EvidenceSelection,type EvidenceLineRange} from '../features/conversations/EvidenceSelection';
import type {SharedTerminalRequest} from "../features/terminal/SharedTerminalPanel";
import type {HandoffLessonStage,SshEnvironmentHelpTarget} from "../features/terminal/SshConnectionPanel";
import {Modal,Badge} from "../ui/Dialogs";
import {api,readWorkerStatus,restoreWorker} from '../api/worker';
import {clearTaskDrafts} from '../features/workflows/task-drafts';
import {invoke} from '../api/studio';
import {type Project,type Environment,type ComputeProfile,type SshComputeProfile} from '../../contracts/dto/compute';
import type {ManagedRunReader,ManagedRunRecords,ManagedRunReadOperation,Run,ClusterRun} from '../../contracts/dto/runs';
import type {RoadmapHistoryRun} from '../../contracts/dto/roadmap-execution';
import {type Settings} from '../../contracts/dto/settings';
import {type Artifact} from '../../contracts/dto/assets';
import {type Conversation,type AgentProvider} from '../../contracts/dto/agent';
import {type AgentIntent,type SkillAttachment} from '../features/conversations/agent-types';
import {MagusAgentYaml,adoptMagusAgentYaml,magusAgentDraft,movePendingMagusDraft} from '../features/tools/magus-agent-yaml';
import {readSessionDraft as readMagusDraft} from '../ui/session-drafts';
import {draftKey as magusDraftKey,forJob as authoredMagusJob,type AuthorDraft,type JobInput} from '../features/tools/magus-authoring.mjs';

import {lazyPanel} from "../ui/lazy-panel";
import LoadingFeedback from "../ui/LoadingFeedback";
import CliRuntimeDialog from "../features/settings/CliRuntimeDialog";
import type {CliReadiness} from "../../contracts/dto/cli-runtime";
import type {FrontendFsmActionId,FrontendFsmTarget} from '../../contracts/dto/frontend-fsm';
import {useFrontendFsm} from '../features/ui-customization/useFrontendFsm';
import {baseFsmNode,CustomFsmButtons,CustomFsmEdges,CustomFsmSurface,fsmActions} from '../features/ui-customization/CustomFsmSurface';
const SetupAssistant=lazyPanel("SetupAssistant",()=>import("../features/onboarding/SetupAssistant"));
const ComputeConnectionChooser=lazyPanel("ComputeConnectionChooser",()=>import("../features/compute/ComputeConnectionChooser"));
const ComputeEnvironments=lazyPanel("ComputeEnvironments",()=>import("../features/compute/ComputeEnvironments"));
const DeploymentPanel=lazyPanel("DeploymentPanel",()=>import("../features/workflows/DeploymentPanel"));
const AgentTaskPage=lazyPanel("AgentTaskPage",()=>import("../features/workflows/AgentTaskPage"));
const AccountCenter=lazyPanel("AccountCenter",()=>import("../features/settings/AccountCenter"));
import {useWorkspaceUpdate,SoftwareUpdate,UpdateButton} from "../features/settings/SoftwareUpdate";
const SettingsPage=lazyPanel("SettingsPage",()=>import("../features/settings/SettingsPage"));
const SkillsWorkbench=lazyPanel("SkillsWorkbench",()=>import("../features/tools/SkillsWorkbench"));
const SharedTerminalPanel=lazyPanel("SharedTerminalPanel",()=>import("../features/terminal/SharedTerminalPanel"));
const ToolPackagesPanel=lazyPanel("ToolPackagesPanel",()=>import("../features/tools/ToolPackagesPanel"));
const PygasTaskComposer=lazyPanel("PygasTaskComposer",()=>import("../features/pygas/PygasTaskComposer"));
const StructureBuilder=lazyPanel("StructureBuilder",()=>import("../features/assets/StructureBuilder"));
const AssetInspector=lazyPanel("AssetInspector",()=>import("../features/assets/AssetInspector"));
const ClusterPage=lazyPanel("ClusterPage",()=>import("../features/cluster/ClusterPage"));
const ClusterRunPage=lazyPanel("ClusterRunPage",()=>import("../features/cluster/ClusterRunPage"));
const MaterialsProjectSearch=lazyPanel("MaterialsProjectSearch",async()=>{const module=await import("../features/assets/MaterialsProject");return {default:module.MaterialsProjectSearch};});
const SshConnectionGuide=lazyPanel("SshConnectionGuide",()=>import("../features/cluster/SshConnectionGuide"));
const ComputeResourceConsole=lazyPanel("ComputeResourceConsole",()=>import("../features/compute/ComputeResourceConsole"));
const ResourceToolSetup=lazyPanel("ResourceToolSetup",()=>import("../features/tools/ResourceToolSetup"));

const sections=[['home','工作区',Home],['extensions','第三方工具包',BookOpen],['relations','工具关系图',GitBranch],['runs','运行记录',Activity],['bias','Bias 实验室',FlaskConical],['training','模型与训练',GraduationCap],['assets','数据资产',Database],['compute-resources','计算资源',Server],['environments','计算环境',Server],['deployment','部署与执行',Play],['ssh','SSH 集群',Terminal],['skills','技能库',BookOpen]] as const;
const mainDestinations=[['home','工作区',Home],['runs','运行记录',Clock],['compute-resources','计算资源',Server]] as const;
const compactRailWidth=64;
const trainingDraftEngines={nep:['nep.train','nep.eval'],hotpp:['hotpp.train','hotpp.eval','hotpp.export']} as const;
type NativeDraftSpec=StudioRequest<'conversation.run.prepare'>['spec'];
type NativeDraftOwner={conversationId:string;threadId:string;taskId?:string|null;projectId?:string|null;epoch:number;sequence:number;section:string;engine:string;key:string};
function toolDraftInputs(engine:string):Record<string,string>{
 switch(engine){
  case 'hotham.datasets':return {'generate_dataset.py':''};
  case 'hotham.diagonalize':return {'diagonal.py':''};
  case 'hotham.train':case 'hotham.eval':case 'hotham.export':return {'hotham-input.yaml':''};
  case 'gpumd.md':case 'gpumd.neb':case 'gpumd.sampling':return {'run.in':'','model.xyz':''};
  case 'pydyn.md':case 'pydyn.sampling':return {'run.py':''};
  case 'nep.eval':return {'nep.in':'','train.xyz':'','nep.txt':''};
  case 'nep.train':return {'nep.in':'','train.xyz':'','test.xyz':''};
  case 'hotpp.train':return {'input.yaml':''};
  case 'pygas.build':return {'build_bias.py':''};
  default:return {};
 }
}
const initialSettings:Settings={distribution:'Ubuntu',workerRoot:'~/.local/state/gpu-sampling-studio',workerPort:8767,codexPath:'codex',cwd:'',skillRoots:[],theme:'dark'};
function isSshResource(value:ComputeResourceState|null|undefined):value is ComputeResourceState{return value?.kind==='ssh-terminal'||value?.kind==='ssh-connection';}
function isActiveSshResource(value:ComputeResourceState|null|undefined):boolean{return isSshResource(value)&&value.status==='selected'&&value.alive===true;}
function sshSummary(value:ComputeResourceState){
 if(!value.connectionStatus&&value.status==='unavailable')return t('上次选择的 SSH 连接已不可用');
 return 'SSH: '+t(sshStateLabel(value.connectionStatus||value.status))+' · '+t('终端')+': '+t(sshStateLabel(value.capabilities?.terminal.status))+' · '+t('当前流程作业服务')+': '+t(sshStateLabel(value.capabilities?.service.status));
}
function hostedSshSummary(resources:ManagedResource[],pending=false){
 if(!resources.length)return '';
 const names=resources.map(resource=>resources.length>1&&resource.verificationPending?resource.name+' ('+t('待核对')+')':resource.name).join(' · ');
 const summary='SSH · '+t('已托管')+' · '+names;
 if(pending)return summary+' · '+t('状态待核对');
 if(resources.length>1)return summary;
 const labels={ready:'可用',idle:'未连接',preparing:'准备中',configuration_required:'未配置',unavailable:'不可用'} as const;
 const {verificationPending,serviceStatus}=resources[0];
 return summary+' · '+t('作业服务')+' '+t(verificationPending?'待核对':serviceStatus?labels[serviceStatus]:'状态未知');
}
function shortTime(value:number){return new Date(value*1000).toLocaleString(getLanguage(),{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});}
function errorText(e:unknown){return e instanceof Error?e.message:String(e);}
function bounded(value:number|undefined,min:number,max:number,fallback:number){return typeof value==='number'&&Number.isFinite(value)&&value>0?Math.min(max,Math.max(min,value)):fallback;}
function RunTable({items,selected,onOpen,canOpen}:{items:Run[];selected:string|null;onOpen:(run:Run)=>void;canOpen:boolean}){
 return items.length?<div className="run-table"><div className="table-heading"><span>{tr("计算名称")}</span><span>{tr("状态")}</span><span>{tr("资源")}</span><span>{tr("创建时间")}</span></div>{items.map(r=><button data-control="row" key={r.id} className={'run-row '+(selected===r.id?'selected':'')} aria-current={selected===r.id?'true':undefined} disabled={!canOpen} onClick={()=>onOpen(r)}><span><span className="run-icon"><Atom size={17}/></span><span><strong>{r.name}</strong><small>{r.engine}</small></span></span><Badge status={r.status}/><span className="mono">GPU {r.gpu}</span><span className="muted">{shortTime(r.created_at)}</span></button>)}</div>:<EmptyState title="这里将记录你的计算" body="准备输入并提交任务，检查结果单独保留。所有状态来自作业服务。"/>;
}
type SshGuideState={request:SshAuthenticationRequest;taskId?:string;conversationId?:string;selectionSeq:number;standalone:boolean};
type ClusterLocation={clusterId:string;focusSection?:{section:'queues';nonce:string}};
const knownSourceId=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const runKind=(location:Job['location'])=>location==='cluster'?'cluster-run':'run';
const conversationRunOwner=(value:Conversation|null)=>JSON.stringify([value?.id,value?.provider,value?.threadId,value?.taskId,value?.projectId]);
function workflowRunOrigin(task:any,owner:Conversation|null,id:string,location:Job['location']){
 const sourceId=task?.workerSourceId;
 if(!task||!owner?.threadId||owner.taskId!==task.id||owner.provider!==task.provider||owner.threadId!==task.threadId||!knownSourceId(sourceId))return;
 const binding=taskWorkerSource(task)?.binding,retired=!isSshWorkerBinding(binding);
 if(retired&&!(binding&&(!binding.kind||binding.kind==='wsl')&&typeof binding.distribution==='string'&&binding.distribution&&
    typeof binding.root==='string'&&binding.root.startsWith('/')&&Number.isInteger(binding.port)&&binding.port>=1024&&binding.port<=65535))return;
 const artifacts=Array.isArray(task.artifacts)?task.artifacts.filter((entry:any)=>entry?.id===id&&entry.kind===runKind(location)):[];
 if(artifacts.length!==1)return;
 const artifact=artifacts[0],{prepared,config}=task.deployment??{};
 const preparedHere=prepared?.artifactId===id&&(config?.target?config.target===location:
  !task.artifacts.some((entry:any)=>entry?.id===id&&entry.kind!==runKind(location)));
 // The next deployment draft (or the authoring project) need not own this run.
 const projectId=artifact.projectId||(preparedHere?preparedProjectId(task):undefined)||
  (task.workflowVersion===1||!task.deployment?task.projectId:undefined);
 if(typeof projectId!=='string'||!projectId||preparedHere&&prepared.projectId&&artifact.projectId&&prepared.projectId!==artifact.projectId)return;
 return {taskId:String(task.id),sourceId,projectId,binding,
  stamp:JSON.stringify([task.id,sourceId,binding,projectId,artifact.kind,artifact.id,artifact.preparedRevision]),retired};
}
type WorkflowRunOrigin=NonNullable<ReturnType<typeof workflowRunOrigin>>;
type OriginalRunView={location:Job['location'];id:string;originalId:string;sourceId:string;projectId:string;selection:number;owner:string;
 task?:WorkflowRunOrigin;record?:Run|ClusterRun;scopeKey?:string;generation?:string;navigation:number;readOnly:boolean};
const runSection=(id:string,location:Job['location'])=>(location==='cluster'?'cluster-run:':'task:')+id;
function matchingJob(run:Run|ClusterRun,id:string,location:Job['location'],projectId:string){
 return run?.id===id&&run.project_id===projectId&&(location==='cluster'?'kind' in run&&run.kind==='cluster-run':!('kind' in run));
}
function archiveOf(run:Run|ClusterRun,id:string,location:Job['location']){
 const origin=run?.migration_origin;
 return /^migrated-[a-f0-9]{64}$/.test(run?.id)&&!!origin&&knownSourceId(origin.source_id)&&origin.run_id===id&&origin.kind===runKind(location);
}
const archiveIdentity=(origin:Run['migration_origin'])=>origin&&JSON.stringify([origin.source_id,origin.root,origin.hostname,origin.uid,origin.machineId,origin.run_id,origin.kind]);
function sameArchiveSource(run:Run|ClusterRun,task:WorkflowRunOrigin){
 const origin=run.migration_origin,host=task.binding.hostIdentity;
 return !task.retired&&!!origin&&origin.root===task.binding.root&&origin.hostname===host?.hostname&&origin.uid===host?.uid&&origin.machineId===host?.machineId;
}
type ComputeChooserEntry='general'|'connect-ssh'|'add-ssh';
type TemporaryTool={stepId:string;workerBinding:unknown;clusterId:string;description:string;base:import('../../contracts/workflows/roadmap.mjs').WorkflowRoadmap};
type ResourceToolLocation={magusOperation?:MagusOperation;magusInput?:JobInput;temporary?:TemporaryTool;profileId:string;profileVersion:number;name:string;route?:ResourceToolRoute;missing?:string;taskId?:string;conversationId?:string;newPlanAfter?:string[]};
type WorkflowToolQuestion={id:string;taskId:string;workflowRevision:string;provider:AgentProvider;threadId:string;profileId:string;profileVersion:number;tool:string};
const toolQuestionRevision=(task:any)=>JSON.stringify([task?.parameterRevision,task?.deployment?.revision,task?.roadmap]);
export default function AppRoot(){
 return <ToastProvider><ConfirmProvider><App/></ConfirmProvider></ToastProvider>;
}

const appliedResetKey='studio.appliedPreferenceResetId';

export function App(){
 const confirm=useConfirm(),{show:showToast,dismiss:dismissToast}=useToast();
 const frontendFsm=useFrontendFsm();
 const {snapshot:customFsmSnapshot}=frontendFsm;
 const [customFsmTrail,setCustomFsmTrail]=useState<string[]>([]);
 const [customFsmPending,setCustomFsmPending]=useState<string>();
 const [settingsCategory,setSettingsCategory]=useState<'appearance'|'customization'>('appearance');
 const customFsmRequest=useRef(false),promptedFsmVersions=useRef(new Set<string>());
 const currentFsmSnapshot=useRef(customFsmSnapshot);currentFsmSnapshot.current=customFsmSnapshot;
 const managed=useManagedResources();
 const managedPending=managed.observation==='pending';
 const [focusSchedule,setFocusSchedule]=useState<{sourceId:string;scheduleId:string;nonce:string}|null>(null);
 const openNoticeRef=useRef<(notice:Pick<MonitorNotice,'id'|'sourceId'|'scheduleId'>)=>void>(()=>{});
 function acknowledgeNotice(id:string){void invoke('compute.managed.acknowledgeNotice',{id}).catch(onError);}
 async function openNotice(notice:Pick<MonitorNotice,'id'|'sourceId'|'scheduleId'>){
  if(!await go('runs'))return;
  setPrimaryPanel('workspace');setFocusSchedule({sourceId:notice.sourceId,scheduleId:notice.scheduleId,nonce:crypto.randomUUID()});
  acknowledgeNotice(notice.id);
 }
 openNoticeRef.current=openNotice;
 const replying=(owner?:{provider?:string;threadId?:string}|null)=>!managedPending&&!!owner&&managed.conversations.some(c=>c.provider===owner.provider&&c.threadId===owner.threadId&&c.replying);
 const updates=useWorkspaceUpdate();
 const openUpdates=()=>setModal('updates');
 const updateVisible=['available','downloading','verifying','ready'].includes(updates.state.phase);
 const [guideInfo,setGuideInfo]=useState<SetupGuideInfo|null>(null),[guidePage,setGuidePage]=useState<SetupPage|null>(null);
 const [dismissedLesson,setDismissedLesson]=useState<SetupLessonLocation|null>(null);
 const [lesson,setLesson]=useState<SetupLessonLocation|null>(null),[guideKind,setGuideKind]=useState<'ssh'>();
 const [clusterGuide,setClusterGuide]=useState<ClusterGuideProgress|null>(readClusterGuide);
 const [toolSetup,setToolSetup]=useState<ResourceToolLocation|null>(null),[toolSetupReview,setToolSetupReview]=useState<(ResourceToolLocation&{selectionSeq:number;provider:AgentProvider})|null>(null);
 const [fileWorkspace,setFileWorkspace]=useState<{conversationId:string;epoch:number;project:Project}|null>(null);
 const [workspacePending,setWorkspacePending]=useState(false);
 const workspaceOpening=useRef(false);
 const [toolSetupRevision,setToolSetupRevision]=useState('');
 const [workflowToolQuestion,setWorkflowToolQuestion]=useState<WorkflowToolQuestion|null>(null);
 const [toolSetupReturn,setToolSetupReturn]=useState<{owner?:string;scope:string;opener:HTMLElement|null}|null>(null);
 const [toolSetupTargetDefaults,setToolSetupTargetDefaults]=useState<{profileId:string;profileVersion:number;root?:string}|null>(null);
 const [guideProvider,setGuideProvider]=useState<{provider:AgentProvider;nonce:string}>(),[guideReply,setGuideReply]=useState<ModelReply|null>(null);
 const guideShowing=guidePage!==null&&!lesson;
 const guideResetGeneration=useRef(0);
 const pendingPreferenceReset=useRef<{id:string;layout:boolean;cluster:boolean}|null>(null);
 const lessonOpener=useRef<HTMLElement|null>(null);
 const [computeChooser,setComputeChooser]=useState<ComputeChooserEntry|null>(null);
 const [computeChooserEdit,setComputeChooserEdit]=useState<{profileId:string;profileVersion:number;nonce:string;section?:'service'|'environment';connectionId?:string;sessionId?:string;requireConnectionChoice?:boolean}|undefined>();
 const [sshGuide,setSshGuide]=useState<SshGuideState|null>(null),[clusterLocation,setClusterLocation]=useState<ClusterLocation>();
 const pendingSshGuide=useRef<SshGuideState|null>(null);
 function buildSshGuide(request:SshAuthenticationRequest):SshGuideState{const conversation=selectedConversationRef.current,standalone=request.kind==='original-run'&&!request.taskId;return {request:{...request,owner:conversation?{provider:conversation.provider,threadId:conversation.threadId,taskId:conversation.taskId||null}:null},taskId:request.kind==='original-run'?request.taskId:conversation?.taskId||undefined,conversationId:conversation?.id,selectionSeq:conversationSelectionSeq.current,standalone};}
 function openSshGuide(request:SshAuthenticationRequest){const next=buildSshGuide(request);setSshGuide(current=>{const result=enqueueSshGuide(current,pendingSshGuide.current,next);pendingSshGuide.current=result.queued;return result.current;});}
 function closeSshGuide(){setSshGuide(null);}
 useEffect(()=>{if(sshGuide)return;const result=takeQueuedSshGuide(sshGuide,pendingSshGuide.current);pendingSshGuide.current=result.queued;if(result.current!==sshGuide)setSshGuide(result.current);},[sshGuide]);
 function runSourceTask(runId:string){
  const owner=selectedConversationRef.current,task=liveAgentTasks.current.find(row=>row.id===owner?.taskId);
  return workflowRunOrigin(task,owner,runId,'cluster')?task:undefined;
 }
 function openOriginalConnection(source:{runId?:string;taskId?:string;clusterId?:string},standalone=false){
  const owner=selectedConversationRef.current;
  const task=source.taskId?liveAgentTasks.current.find(row=>row.id===source.taskId):!standalone&&source.runId?runSourceTask(source.runId):null;
  if(source.taskId&&(!task||task.id!==owner?.taskId||task.provider!==owner?.provider||task.threadId!==owner?.threadId||
     source.runId&&!workflowRunOrigin(task,owner,source.runId,'cluster')))return;
  if(showOriginalSourceUnavailable(task))return;
  if(source.runId){
   const taskId=task?.id;
   openSshGuide({kind:'original-run',runId:source.runId,...taskId?{taskId}:{},owner:null});
  }
  else if(source.clusterId)void go('ssh',{clusterId:source.clusterId});
 }
 function openQueueSettings(clusterId:string){void go('ssh',{clusterId,focusSection:{section:'queues',nonce:crypto.randomUUID()}});}
 const workerHydrationEpoch=useRef(0),settingsRevision=useRef(0),explicitConnection=useRef<number|null>(null);
 const workerReady=useRef(false),mounted=useRef(true),initialSelectionReady=useRef(false),settingsKnown=useRef(false),settingsReady=useRef<Promise<void>|null>(null),finishSettings=useRef<()=>void>(()=>{}),settingsRef=useRef(initialSettings);
 if(!settingsReady.current)settingsReady.current=new Promise<void>(resolve=>{finishSettings.current=resolve;});
 const [workerRestoring,setWorkerRestoring]=useState(true),[runSourceEpoch,setRunSourceEpoch]=useState<number|null>(null),[clusterProfileSchema,setClusterProfileSchema]=useState<number>(),[serviceVersion,setServiceVersion]=useState<'current'|'different'|'unconfirmed'>('unconfirmed');
 const {sidebarVisible,setSidebarVisible,sidebarWidth,setSidebarWidth,agentVisible,setAgentVisible,agentWidth,setAgentWidth,
  overviewAgentWidth,setOverviewAgentWidth,bottomHeight,setBottomHeight,bottomExpanded,setBottomExpanded,windowWidth,persistLayout}=useWorkspaceLayout();
 const [chatGroups,setChatGroups]=useState<{id:string;name:string}[]>([]),[chatGroupId,setChatGroupId]=useState<string|null>(null),[groupName,setGroupName]=useState('');
 const [chatGroupFromSearch,setChatGroupFromSearch]=useState(false);
 const [collapsedChatGroups,setCollapsedChatGroups]=useState<string[]>([]);
 const [toolManagementOpen,setToolManagementOpen]=useState(true);
 const [pinnedToolIds,setPinnedToolIds]=useState<string[]>(()=>{
  try{
   const saved:unknown=JSON.parse(readPreference('studio.pinnedTools')||'[]');
   return Array.isArray(saved)?[...new Set(saved.filter((id):id is string=>tools.some(tool=>tool.id===id)))]:[];
  }catch{return [];}
 });
 function togglePinnedTool(id:string){
  const next=pinnedToolIds.includes(id)?pinnedToolIds.filter(pinned=>pinned!==id):[...pinnedToolIds,id];
  setPinnedToolIds(next);
  writePreference('studio.pinnedTools',JSON.stringify(next));
 }
 const pinnedTools=pinnedToolIds.map(id=>tools.find(tool=>tool.id===id)!);
 const [cliRequired,setCliRequired]=useState<CliReadiness|null>(null);
 const [accountsProvider,setAccountsProvider]=useState<AgentProvider>('codex'),[renameTarget,setRenameTarget]=useState<Conversation|null>(null),[conversationName,setConversationName]=useState(''),[renaming,setRenaming]=useState(false);
 const [groupDeleteTarget,setGroupDeleteTarget]=useState<{id:string;name:string}|null>(null),[groupDeleting,setGroupDeleting]=useState(false),groupDeletion=useRef(false);
 const [deleteTarget,setDeleteTarget]=useState<Conversation|null>(null),[deleting,setDeleting]=useState(false),conversationDeletion=useRef(false);
 const [deletionControls]=useState(createConversationDeletionControls);
 useLayoutEffect(()=>deletionControls.setPending(deleting),[deletionControls,deleting]);
 const [agentTasks,setAgentTasks]=useState<any[]>([]),[clusterDraft,setClusterDraft]=useState<any>();
 const liveAgentTasks=useRef(agentTasks);liveAgentTasks.current=agentTasks;
 const taskInventory=useRef<{loaded:boolean;changes:Map<string,any>|null;startedForJobsNavigation:boolean}>({loaded:false,changes:null,startedForJobsNavigation:false});
 function rememberTask(task:any){
  const changes=taskInventory.current.changes;
  if(changes){changes.delete(task.id);changes.set(task.id,task);}
  setAgentTasks(old=>[task,...old.filter(value=>value.id!==task.id)]);
 }
 const [plans,setPlans]=useState<Plan[]>([]),[agentIntent,setAgentIntent]=useState<AgentIntent>();
 const [section,setSection]=useState(()=>workspaceSection(readPreference('studio.section'))),[projects,setProjects]=useState<Project[]>([]),[environments,setEnvironments]=useState<Environment[]>([]),[runs,setRuns]=useState<Run[]>([]),[assets,setAssets]=useState<Artifact[]>([]);
 const sectionRef=useRef(section);sectionRef.current=section;
 const [originalRunView,setOriginalRunView]=useState<OriginalRunView>();
 const originalRunViewRef=useRef(originalRunView);
 useEffect(()=>{
  if(originalRunView&&originalRunViewRef.current===originalRunView&&section!==runSection(originalRunView.id,originalRunView.location))clearOriginalRun();
 },[section,originalRunView]);
 const [projectId,setProjectId]=useState(''),[settings,applySettings]=useState(initialSettings),[worker,setWorker]=useState(false),[connecting,setConnecting]=useState(false);
 const [workerSourceId,setWorkerSourceId]=useState(''),[workerNotice,setWorkerNotice]=useState('');
 function setSettings(value:Settings|((previous:Settings)=>Settings)){settingsRevision.current++;const next=typeof value==='function'?value(settingsRef.current):value;settingsRef.current=next;applySettings(next);}
 const [selected,setSelected]=useState<string|null>(null);
 const [primaryPanel,setPrimaryPanel]=useState<'agent'|'workspace'>(()=>readPreference('studio.conversation')?'agent':'workspace'),[conversationSearch,setConversationSearch]=useState('');
 const [compactPane,setCompactPane]=useState(false);
 const workspaceContent=useRef<HTMLDivElement>(null);
 const navigationToggle=useRef<HTMLButtonElement>(null);
 const dockToggle=useRef<HTMLButtonElement>(null);
 const workspaceScroll=useRef(new Map<string,number>()),workspacePage=useRef(section);
 const [clusterRuns,setClusterRuns]=useState<ClusterJob[]>([]),[recordObservations,setRecordObservations]=useState<{local:RecordObservation;cluster:RecordObservation}>({local:{at:null,stale:false,loaded:false},cluster:{at:null,stale:false,loaded:false}});
 const [recordService,setRecordService]=useState<RecordServiceObservation>({phase:'unavailable'}),recordServiceRef=useRef(recordService);recordServiceRef.current=recordService;
 const [recordDetailReceipt,setRecordDetailReceipt]=useState<{id:string;sourceId:string;scopeKey:string;generation?:string}|null>(null);
 const [recordChoice,setRecordChoice]=useState<HostedRunService|'foreground'|null>(null);
 const automaticRecordService=useRef<HostedRunService|null>(null);
 const selectedRecordRequest=useRef<string|null>(null);
 const verifiedRecordSource=useRef<string|null>(null),verifiedExecutionSource=useRef<string|null>(null);
 const recordReadSequence=useRef(0),recordReadPending=useRef<{key:string;promise:Promise<void>}|null>(null);
 const [imageSaving,setImageSaving]=useState(false),[imageReceipt,setImageReceipt]=useState<WorkbenchImageResult>(null);
 const settingsSavingRef=useRef(false),[settingsSaving,setSettingsSaving]=useState(false);
 const approvalSave=useRef<Promise<boolean>|null>(null),approvalRead=useRef(0);
 const [conversationApproval,setConversationApproval]=useState<{owner:string;value:ApprovalPatch}|null>(null);
 const pendingApproval=useRef<{owner:string;value:ApprovalPatch;conversationId?:string}|null>(null);
 const [modal,setModal]=useState(''),[error,setError]=useState<UiDiagnostic|null>(null),[command,setCommand]=useState(false),[busy,setBusy]=useState(false);
 const nativeDraftOwner=useRef<NativeDraftOwner|null>(null),nativeDraftFlight=useRef<NativeDraftOwner|null>(null);
 const [runDraft,setRunDraft]=useState<NativeDraftSpec>(),[runJson,setRunJson]=useState(''),[runJsonError,setRunJsonError]=useState(''),[nativeDraftSaving,setNativeDraftSaving]=useState(false);
 const shortcutHandler=useRef<(event:KeyboardEvent)=>void>(()=>{});
 const [editor,setEditor]=useState({name:'workflow.py',source:'# 打开输入文件，或在 Bias 实验室生成可检查的构建源码。\n',id:'',path:''});
 const [environmentDraft,setEnvironmentDraft]=useState('');
 const [environmentJsonError,setEnvironmentJsonError]=useState('');
 const environmentEditorRevision=useRef(0);
 const [terminalRequest,setTerminalRequest]=useState<SharedTerminalRequest>(),[skill,setSkill]=useState<SkillAttachment>(),[agentProvider,setAgentProvider]=useState<AgentProvider>('codex');
 const terminalDraft=useRef<((provider:AgentProvider)=>string|undefined)|null>(null);
 const terminalSettingsTarget=useRef<{profileId:string;profileVersion:number;connectionId:string;sessionId?:string;mode:SharedTerminalRequest['mode'];requestNonce?:string}|null>(null);
 const [terminalMounted,setTerminalMounted]=useState(false);
 function showTerminal(){setBottomExpanded(true);}
 const [computeResource,setComputeResource]=useState<ComputeResourceState|null>(null),[computeResourceLabel,setComputeResourceLabel]=useState('');
 const computeResourceRef=useRef(computeResource),resourceReadSequence=useRef(0),resourceScopeRef=useRef('');computeResourceRef.current=computeResource;
 function leavePreviousRun(){
  openSeq.current++;setRecordDetailReceipt(null);setSelected(null);
  invalidateRefresh();
  setRuns([]);setClusterRuns([]);
  setRecordObservations({local:{at:null,stale:false,loaded:false},cluster:{at:null,stale:false,loaded:false}});
  const pending=originalRunViewRef.current;
  setSection(page=>pending?.task&&!pending.record&&page===runSection(pending.id,pending.location)?page:
   page.startsWith('task:')||page.startsWith('cluster-run:')?'runs':page);
 }
 function acceptComputeResource(value:ComputeResourceState,label?:string){
  resourceReadSequence.current++;
  const previous=computeResourceRef.current;
  const next=selectedRecordScope(value,conversationSelectionSeq.current);
  if(selectedRecordScope(previous,0)?.key!==selectedRecordScope(value,0)?.key&&
     recordScopeRef.current?.key!==next?.key){
   recordReadSequence.current++;recordReadPending.current=null;leavePreviousRun();verifiedRecordSource.current=null;
   automaticRecordService.current=null;setRecordChoice(next?null:'foreground');
  }
  computeResourceRef.current=value;setComputeResource(value);
  if(label)setComputeResourceLabel(label);else if(previous?.sessionId!==value.sessionId)setComputeResourceLabel('');
 }
 async function refreshComputeResource(){const seq=++resourceReadSequence.current,scope=resourceScopeRef.current,selection=conversationSelectionSeq.current;try{const value=await computeResources.status();if(mounted.current&&seq===resourceReadSequence.current&&scope===resourceScopeRef.current&&selection===conversationSelectionSeq.current)acceptComputeResource(value);}catch{/* Unknown resource state must not replace the actual worker observation. */}}
 const [roadmapSetup,setRoadmapSetup]=useState<{taskId:string;section:string;focus?:string}>();
 useEffect(()=>{
  if(roadmapSetup&&roadmapSetup.section!==section)setRoadmapSetup(undefined);
 },[section,roadmapSetup]);
 function returnToRoadmap(taskId:string){
  if(sectionRef.current!=='deployment:'+taskId)return;
  const destination='agent-task:'+taskId;
  setRoadmapSetup({taskId,section:destination,focus:crypto.randomUUID()});
  setSection(destination);
 }
 const deploymentOpening=useRef<{taskId:string;promise:Promise<void>}|null>(null);
 const [gpuStatus,setGpuStatus]=useState<any[]>([]),[disconnected,setDisconnected]=useState(false);
 const editorSaving=useRef(false),editorOpening=useRef(false),editorLatest=useRef(editor);editorLatest.current=editor;
 const [editorSave,setEditorSave]=useState(''),[openingRun,setOpeningRun]=useState<{id:string;sequence:number}|null>(null),openingRunRef=useRef<{id:string;sequence:number}|null>(null);
 const [editorDirty,setEditorDirty]=useState(false),[paletteSearch,setPaletteSearch]=useState('');
 const editorDirtyRef=useRef(editorDirty);editorDirtyRef.current=editorDirty;
 const [editorLineRange,setEditorLineRange]=useState<EvidenceLineRange|null>(null);
 const [refreshFeedback,setRefreshFeedback]=useState<{seq:number;status:'loading'|'complete'|'partial'|'failed';at:number|null}|null>(null);
 const announcedRefresh=useRef<{seq:number;toast:number}|null>(null);
 useEffect(()=>{
  const previous=announcedRefresh.current;
  if(previous&&previous.seq!==refreshFeedback?.seq){dismissToast(previous.toast);announcedRefresh.current=null;}
  if(refreshFeedback?.status==='complete'&&previous?.seq!==refreshFeedback.seq){
   announcedRefresh.current={seq:refreshFeedback.seq,toast:showToast({severity:'success',message:t('记录已刷新'),testId:'manual-refresh-feedback'})};
  }
 },[refreshFeedback,showToast,dismissToast]);
 const refreshing=useRef(false),gpuLoading=useRef(false),sourceFailures=useRef(new Map<string,number>()),sourceGeneration=useRef(0);const [gpuStale,setGpuStale]=useState(false);
 const referenceReads=useRef(new Map<string,number>());
 const refreshSeq=useRef(0),latestRefresh=useRef<Promise<void>>(Promise.resolve()),openSeq=useRef(0),settingsBackup=useRef<Settings|null>(null),editorSource=useRef(editor.source);editorSource.current=editor.source;
 const onError=(e:unknown)=>{
  const reference=operationErrorReference(e),next=createDiagnostic(e,null,'error',reference);
  setError(previous=>previous?.raw===next.raw&&previous.operationReference===reference?previous:next);
 };
 const operationFailed=(id:OperationId,error:unknown)=>onError(markOperationError(id,error));
 const onRecordError=(error:unknown,operation?:OperationId)=>operation?operationFailed(operation,error):onError(error);
 useEffect(()=>{
  if(!error)return;
  const id=showToast({severity:'error',testId:'global-diagnostic-toast',message:<DiagnosticNotice record={error} announce={false} onRepair={()=>{dismissToast(id);void openDiagnosticRepair(error,'global-toast');}}/>,onDismiss:()=>setError(value=>value===error?null:value)});
  return()=>dismissToast(id);
 },[error,showToast,dismissToast]);
 const activityRows=useConversationActivity(),[attentionTarget,setAttentionTarget]=useState<ConversationAttentionTarget>();
 const [historyTarget,setHistoryTarget]=useState<ConversationHistoryTarget>(),[searchHistoryBody,setSearchHistoryBody]=useState(false);
 const historyEnabled=hasConversationHistory();
 const inputSequence=useRef(0);
 const composerFocusRequest=useRef<{selection:number;origin:Element|null;input:number}|undefined>(undefined);
 function captureComposerFocus(){
  composerFocusRequest.current={selection:conversationSelectionSeq.current+1,origin:document.activeElement,input:inputSequence.current};
 }
 const {conversations,setConversations,selectedConversationId,setSelectedConversationId,selectedConversationRef,conversationSelectionSeq,sessionSelection,setSessionSelection,freshSelectionPending,agentBusy,setAgentBusy,planningMode,planningPreference,planningPending,setPlanningMode,observeConversation,conversationChanged,acceptAgentConversation,chooseConversation,newConversation,retryNewConversation}=useConversationSelection({
  invoke,mounted,settingsReady,editorDirty,confirmReplace,language:settings.language,
  beforeSelection(){captureComposerFocus();openSeq.current++;deploymentOpening.current=null;setSkill(undefined);setAttentionTarget(undefined);setHistoryTarget(undefined);},
  clearIntent:()=>setAgentIntent(undefined),beginWorkerGate,observeWorker,
  onSelected:(selected,restoring)=>presentConversation(selected,{revealAgent:!restoring}),
  onFreshSelected(){setAgentVisible(true);setPrimaryPanel('agent');setSection('home');},
  onSelectionError(error){setWorkerRestoring(false);onError(error);},onError
 });
 const activityByConversation=useMemo(()=>new Map(activityRows.map(row=>[activityKey(row),row])),[activityRows]);
 const nextAttention=nextConversationAttention(activityRows,new Set(conversations.map(row=>row.id)),attentionTarget);
 async function openConversationAttention(owner:AttentionValue){
  if(deleting||modal&&modal!=='conversation-search')return;
  const id=activityKey(owner),selected=conversations.find(row=>row.id===id);
  if(!selected)return;
  if(modal==='conversation-search')closeConversationSearch();
  if(selectedConversationRef.current?.id!==id){
   const expected=conversationSelectionSeq.current+1;
   await chooseConversation(selected);
   if(!mounted.current||conversationSelectionSeq.current!==expected||selectedConversationRef.current?.id!==id)return;
  }
  setAgentVisible(true);setPrimaryPanel('agent');
  setAttentionTarget({...owner,nonce:crypto.randomUUID()});
  if(historyEnabled&&'receiptId' in owner.target)setHistoryTarget({conversationId:id,turnId:owner.target.turnId,...owner.target.itemId?{itemId:owner.target.itemId}:{},nonce:crypto.randomUUID()});
 }
 async function openHistoryLocation(target:ConversationAnchor){
  const conversation=conversations.find(row=>row.id===target.conversationId);
  if(!conversation){onError(t('此消息已无法定位。'));return;}
  if(modal==='conversation-search')closeConversationSearch();
  if(selectedConversationRef.current?.id!==conversation.id){
   const expected=conversationSelectionSeq.current+1;
   await chooseConversation(conversation);
   if(!mounted.current||conversationSelectionSeq.current!==expected||selectedConversationRef.current?.id!==conversation.id)return;
  }
  setAgentVisible(true);setPrimaryPanel('agent');setHistoryTarget({...target,nonce:crypto.randomUUID()});
 }
 async function archiveConversation(conversation:Conversation){
  try{
   const updated=await conversationHistory.archive({id:conversation.id,archived:!conversation.archived});
   setConversations(previous=>previous.map(value=>value.id===updated.id?updated:value));
  }catch(error){operationFailed(conversation.archived?'conversation.unarchive':'conversation.archive',error);}
 }
 const computeResourceScope=agentProvider+'|'+conversationSelectionSeq.current+'|'+(sessionSelection?.nonce||'')+'|'+(selectedConversationId||'');resourceScopeRef.current=computeResourceScope;
 const serviceChoices=hostedRunServices(managed.resources);
 const foregroundRecords=selectedRecordScope(computeResource,conversationSelectionSeq.current);
 const pinned=originalRunView&&section===runSection(originalRunView.id,originalRunView.location)?originalRunView:undefined;
 if(!pinned?.record&&recordChoice===null&&!foregroundRecords&&!worker&&!workerRestoring&&!automaticRecordService.current&&serviceChoices.length===1)
  automaticRecordService.current=serviceChoices[0];
 const automaticHosted=automaticRecordService.current;
 // Automatic Jobs selection must not replace a detail's verified transport on disconnect.
 const useAutomaticHosted=pinned?.record?!!pinned.scopeKey&&pinned.scopeKey===
  selectedRecordScope(null,conversationSelectionSeq.current,automaticHosted)?.key:!foregroundRecords&&!worker;
 const hostedRecords=recordChoice==='foreground'?null:recordChoice??(useAutomaticHosted?automaticHosted:null);
 const selectedRecords=selectedRecordScope(computeResource,conversationSelectionSeq.current,hostedRecords);
 const recordScopeRef=useRef(selectedRecords);recordScopeRef.current=selectedRecords;
 const hostedRecordService=serviceChoices.find(row=>row.connectionId===selectedRecords?.reference.connectionId&&
  row.profileId===selectedRecords.reference.profileId&&row.profileVersion===selectedRecords.reference.profileVersion);
 const recordPickerChoices=hostedRecords&&!hostedRecordService?[...serviceChoices,hostedRecords]:serviceChoices;
 const hostedRecordsReady=!!hostedRecordService?.ready;
 const hostedRecordsReadyRef=useRef(hostedRecordsReady);hostedRecordsReadyRef.current=hostedRecordsReady;
 function chooseRecordService(connectionId:string){
  const service=connectionId?serviceChoices.find(row=>row.connectionId===connectionId):null;
  if(connectionId&&!service){onRecordError(Error(t('所选作业服务已变化。')),'run.select-record-source');return;}
  const next=selectedRecordScope(computeResourceRef.current,conversationSelectionSeq.current,service);
  if(next?.key!==recordScopeRef.current?.key){
   recordReadSequence.current++;recordReadPending.current=null;leavePreviousRun();verifiedRecordSource.current=null;
   selectedRecordRequest.current=next?.key??null;
  }
  setRecordChoice(service??'foreground');
 }
 const activeFlow=agentTasks.find(task=>task.id===selectedConversationRef.current?.taskId);
 const flowWorker=taskWorkerSource(activeFlow)?.binding;
 const sshDraftTaskId=computeResource?.kind==='ssh-connection'&&computeResource.status==='selected'&&
  computeResource.authentication==='verified'&&computeResource.workflowReady&&
  (unboundWorkflow(activeFlow)||flowWorker?.kind==='ssh'&&computeResource.profileId===flowWorker.profileId&&computeResource.profileVersion===flowWorker.profileVersion)?activeFlow.id:undefined;
 useEffect(()=>{
  // The workflow may receive its draft binding after the first disconnected observation.
  if(sshDraftTaskId&&!agentBusy&&!workerReady.current&&initialSelectionReady.current)void observeWorker(sshDraftTaskId);
 },[sshDraftTaskId,selectedRecords?.key,JSON.stringify(flowWorker),agentBusy]);
 useEffect(()=>{
  recordReadSequence.current++;recordReadPending.current=null;
  if(selectedRecords)void refreshSelectedRecords();
  else if(workerReady.current)void refresh();
  return()=>{recordReadSequence.current++;};
 },[selectedRecords?.key,selectedRecords?.workerFallback,hostedRecordsReady,computeResource?.workflowReady,computeResource?.capabilities?.service?.status]);
 useEffect(()=>{void refreshComputeResource();return()=>{resourceReadSequence.current++;};},[computeResourceScope]);
 useEffect(()=>{
  if(!toolSetupReturn)return;
  const targetOpen=computeChooser;
  if(toolSetupReturn.owner!==(selectedConversationId||undefined)||toolSetupReturn.scope!==resourceScopeRef.current){
   if(targetOpen)setComputeChooser(null);
   setToolSetup(null);setToolSetupReturn(null);return;
  }
  if(!targetOpen){setToolSetupReturn(null);requestAnimationFrame(()=>{
   const opener=toolSetupReturn.opener;
   if(toolSetupReturn.scope!==resourceScopeRef.current)return;
   if(opener?.isConnected&&opener.getClientRects().length&&!opener.matches(':disabled'))opener.focus({preventScroll:true});
   else document.querySelector<HTMLElement>('.resource-tool-setup [aria-pressed="true"]')?.focus({preventScroll:true});
  });}
 },[toolSetupReturn,computeChooser,modal,selectedConversationId,computeResourceScope]);
 const historyEpoch=useRef(0),[historyRevision,setHistoryRevision]=useState(0);
 const workflowHistoryScope=JSON.stringify([computeResourceScope,selectedRecords?.key,workerSourceId,workerHydrationEpoch.current,historyRevision,recordService.phase,recordService.sourceId,recordService.generation]);
 const liveWorkflowHistoryScope=useRef(workflowHistoryScope);liveWorkflowHistoryScope.current=workflowHistoryScope;
 const [roadmapRun,setRoadmapRun]=useState<{request:RoadmapHistoryRun;record:Run|ClusterRun;scope:string;selection:number}>();
 const {focus:toolWorkflowFocus,open:openToolWorkflow}=useToolWorkflowNavigation({mounted,selected:selectedConversationRef,selectionSequence:conversationSelectionSeq,navigationSequence:openSeq,sourceEpoch:historyEpoch,sourceScope:liveWorkflowHistoryScope,busy:false,conversations,chooseConversation,onError:()=>onError(markOperationError('run.open-owning-workflow',Error(t('无法核对原作业记录。')))),onOpen:location=>{setPrimaryPanel('workspace');setSelected(null);sectionRef.current='agent-task:'+location.task_id;setSection(sectionRef.current);}});
 async function openRoadmapHistoryRun(request:RoadmapHistoryRun){
  if(sectionRef.current!=='agent-task:'+request.taskId)return;
  const scope=liveWorkflowHistoryScope.current,ticket=++openSeq.current,epoch=historyEpoch.current,selection=conversationSelectionSeq.current;
  const current=()=>mounted.current&&sectionRef.current==='agent-task:'+request.taskId&&openSeq.current===ticket&&conversationSelectionSeq.current===selection&&historyEpoch.current===epoch&&liveWorkflowHistoryScope.current===scope&&selectedConversationRef.current?.taskId===request.taskId;
  if(!current())return;
  try{
   const record=await invoke<Run|ClusterRun>('task.roadmap.run',request);
   if(!current())return;
   const binding=record.studio_workflow_binding;
   if(record.id!==request.runId||binding?.schema_version!==2||binding.workflow_id!==request.taskId||binding.execution_id!==request.executionId||binding.step_id!==request.stepId||binding.snapshot_sha256!==request.snapshotSha256||('kind' in record&&record.kind==='cluster-run')!==(request.origin.kind==='cluster'))throw Error('Original roadmap run does not match its frozen receipt');
   setRoadmapRun({request,record,scope,selection});setPrimaryPanel('workspace');setSelected(null);sectionRef.current='roadmap-history-run';setSection('roadmap-history-run');
  }catch{if(current())onError(markOperationError('run.open-original-roadmap-job',Error(t('无法核对原作业记录。'))));}
 }
 useEffect(()=>window.studio?.onEvent(event=>{
  if(!['studio/workerConnected','studio/computeResourceChanged','studio/conversationApprovalChanged','studio/resourceWorkspaceChanged','studio/sshServiceChanged','studio/sshConnectionChanged','studio/managedActivity'].includes(event.method))return;
  ++historyEpoch.current;setHistoryRevision(historyEpoch.current);
 }),[]);
 useEffect(()=>window.studio?.onEvent(event=>{
  if(event.method==='studio/openManagedAttention'&&event.params?.id&&event.params.sourceId&&event.params.scheduleId)openNoticeRef.current(event.params);
  if(event.method==='studio/cliRuntimeRequired'&&['kimi','qwen'].includes(event.provider||'')&&event.params?.provider===event.provider)setCliRequired(event.params);
  if(event.method==='studio/computeResourceChanged'||event.method==='studio/conversationTerminalChanged'||event.method==='studio/sshConnectionChanged'||event.method==='studio/toolsStatus'||event.method==='studio/sshServiceChanged')void refreshComputeResource();
  if(event.method==='studio/computeSetup'&&event.params.status!=='discovering')void refresh();
  if(event.method==='studio/workerConnected'&&explicitConnection.current===null){beginWorkerGate();if(initialSelectionReady.current)void observeWorker(selectedConversationRef.current?.taskId);}
  if(event.method==='studio/conversationContextChanged'){
   const p=event.params,c=p.conversation;setConversations(old=>[c,...old.filter(row=>!(row.provider===c.provider&&[p.oldThreadId,c.threadId].includes(row.threadId)))]);
   if(selectedConversationRef.current?.provider===c.provider&&selectedConversationRef.current?.threadId===p.oldThreadId){selectedConversationRef.current=c;setSelectedConversationId(c.id);storeConversation(c.id);}
  }
  if(event.method==='studio/conversationGroupDeleted')applyGroupDeletion(event.params);
  if(event.method==='studio/conversationDeleted')applyConversationDeletion(event.params);
  if(event.method==='studio/conversationUpdated'){
   const {conversation,titleOnly,organizationOnly,planningChanged}=event.params;
   const previous=selectedConversationRef.current;
   observeConversation(conversation,!!(titleOnly||organizationOnly||planningChanged));
   const committed=selectedConversationRef.current;
   if(previous&&committed&&previous.id===conversation.id&&committed.id===conversation.id){
    const bindingChanged=previous.taskId!==committed.taskId||previous.projectId!==committed.projectId;
    if(bindingChanged||(!titleOnly&&!organizationOnly&&!planningChanged)){
     setProjectId(current=>followedProjectId(current,previous.projectId,committed.projectId));
     if(bindingChanged)void observeWorker(committed.taskId,true);
     else void refresh();
    }
   }
  }
  if(event.method==='studio/taskUpdated'){
   const task=event.params.task,owner=selectedConversationRef.current;
   rememberTask(task);
   if(event.params.showFlow&&!freshSelectionPending.current&&owner&&owner.taskId===task.id&&owner.threadId===task.threadId&&owner.provider===task.provider)setSection('agent-task:'+task.id);
  }
 }),[]);
 const scopedRecords=!!selectedRecords&&recordService.scopeKey===selectedRecords.key;
 function showRecords(location:Job['location']){
  const observation=recordObservations[location];
  return selectedRecords?scopedRecords&&!!recordService.sourceId&&observation.sourceId===recordService.sourceId:
   observation.workerEpoch!==undefined;
 }
 const visibleRuns=showRecords('local')?runs:[],visibleClusterRuns=showRecords('cluster')?clusterRuns:[];
 const project=projects.find(p=>p.id===projectId),selectedRun=visibleRuns.find(r=>r.id===selected);
 const runProjectId=computeProjectForSelection(projectId,agentTasks.find(task=>task.id===selectedConversationRef.current?.taskId));
 const runProject=projects.find(p=>p.id===runProjectId);
 const trainingRuns=visibleRuns.filter(run=>(!runProjectId||run.project_id===runProjectId)&&/^(nep|hotpp)\./.test(run.engine));
 const magusScope=JSON.stringify([selectedConversationId||null]);
 const pendingMagusChat=useRef<{sequence:number;provider:AgentProvider;token:string}|null>(null);
 const selectedMagusResource=isSshResource(computeResource)&&computeResource.status==='selected'&&computeResource.profileId&&computeResource.profileVersion?{profileId:computeResource.profileId,profileVersion:computeResource.profileVersion,name:managed.resources.find(r=>r.profileId===computeResource.profileId&&r.profileVersion===computeResource.profileVersion)?.name||computeResource.profileId}:null;
 const fileProject=project??(!projectId&&fileWorkspace&&fileWorkspace.conversationId===selectedConversationId&&fileWorkspace.epoch===workerHydrationEpoch.current?fileWorkspace.project:null);
 const projectAssets=assets.filter(asset=>'project_id' in asset&&asset.project_id===fileProject?.id);
 async function openFileWorkspace(){
  const chat=selectedConversationRef.current,epoch=workerHydrationEpoch.current,sequence=conversationSelectionSeq.current;
  if(!chat){selectPanel('agent');return;}
  if(workspaceOpening.current||!workerReady.current)return;
  workspaceOpening.current=true;setWorkspacePending(true);
  const current=()=>mounted.current&&workerHydrationEpoch.current===epoch&&conversationSelectionSeq.current===sequence&&selectedConversationRef.current?.id===chat.id;
  try{
   const receipt=await invoke<{conversationId:string;project:Project}>('conversation.workspace.ensure',{conversationId:chat.id});
   if(!current())return;
   if(receipt.conversationId!==chat.id||!receipt.project?.id||chat.projectId&&receipt.project.id!==chat.projectId)throw Error(t('会话工作区回执已变化，请重新核对。'));
   setFileWorkspace({...receipt,epoch});void refresh();
  }catch(error){if(current())operationFailed('conversation.workspace-ensure',error);}
  finally{workspaceOpening.current=false;if(mounted.current)setWorkspacePending(false);}
 }
 const openFileWorkspaceControl=!fileProject&&<Button data-testid="use-conversation-workspace" loading={workspacePending} disabled={!worker||disconnected} disabledReason={t('作业服务未连接')} onClick={()=>void openFileWorkspace()}>{t(selectedConversationId?'使用会话工作区':'打开会话')}</Button>;
 const projectAssetList=useRef<HTMLElement|null>(null);
 function reviewProjectAssets(){
  const list=projectAssetList.current;
  if(!list)return;
  list.scrollIntoView({block:'start'});
  list.focus({preventScroll:true});
  void refresh();
 }
 useEffect(()=>{
   mounted.current=true;
  const interactiveFrame=requestAnimationFrame(()=>void invoke('diagnostics.performance',{phase:'renderer-interactive'}).catch(()=>{}));
  let disposed=false;const revision=settingsRevision.current,guideGeneration=guideResetGeneration.current;
  const restoreSequence=conversationSelectionSeq.current,list=invoke<Conversation[]>('conversation.list').then(values=>{if(!disposed)setConversations(values);return values;}).catch(error=>{if(!disposed)onError(error);return [];});
  void invoke<any[]>('conversation.groups').then(setChatGroups).catch(onError);
  void invoke<Plan[]>('workflow.list').then(setPlans).catch(()=>{});
  const state=invoke('state').then(state=>{if(disposed)return;if(state.setupGuide&&guideGeneration===guideResetGeneration.current){applyLocalPreferenceReset(state.setupGuide);setGuideInfo(state.setupGuide);if(state.setupGuide.page!=='complete')setGuidePage(state.setupGuide.page);}if(revision!==settingsRevision.current)return;setLanguage(state.settings.language||'zh-CN');settingsKnown.current=true;settingsRef.current=state.settings;applySettings(state.settings);}).catch(error=>{if(!disposed)onError(error);}).finally(()=>finishSettings.current());
  void Promise.all([list,state]).then(async([values])=>{if(disposed)return;initialSelectionReady.current=true;if(restoreSequence!==conversationSelectionSeq.current)return;const previous=values.find(c=>c.id===storedConversation());if(previous)await chooseConversation(previous,true);else if(revision===settingsRevision.current&&explicitConnection.current===null)await observeWorker(undefined,false,true);});
  const noteInput=()=>{inputSequence.current++;};
  const handle=(event:KeyboardEvent)=>{noteInput();shortcutHandler.current(event);};
  document.addEventListener('pointerdown',noteInput,true);
  document.addEventListener('keydown',handle,true);return()=>{cancelAnimationFrame(interactiveFrame);disposed=true;mounted.current=false;workerHydrationEpoch.current++;workerReady.current=false;finishSettings.current();document.removeEventListener('keydown',handle,true);document.removeEventListener('pointerdown',noteInput,true);};
 },[]);
 function requestTaskInventory(){
  const inventory=taskInventory.current;
  if(!mounted.current||inventory.loaded||inventory.changes)return;
  // Preserve changes made while the first view waits for the saved inventory.
  const changes=new Map<string,any>();
  inventory.changes=changes;
  void invoke<any[]|{rows:[id:string,json:string,workerSourceId?:string|null][]}>('task.list',{encoding:'catalog-json-v1'}).then(response=>{
   if(!mounted.current)return;
   const values=Array.isArray(response)?response:response.rows.map(([id,json,workerSourceId])=>({
    id,...JSON.parse(json),...workerSourceId===undefined?{}:{workerSourceId},
   }));
   const current=[...changes.values()].reverse().filter(Boolean);
   setAgentTasks([...current,...values.filter(task=>!changes.has(task.id))]);
   inventory.loaded=true;
  }).catch(()=>{}).finally(()=>{inventory.changes=null;});
 }
 const selectedTaskId=selectedConversationRef.current?.taskId;
 useEffect(()=>{
  const inventory=taskInventory.current;
  if(section===sectionRef.current&&inventory.startedForJobsNavigation){
   inventory.startedForJobsNavigation=false;
   if(section==='runs')return;
  }
  // An offline ordinary conversation needs no task inventory.
  if(section!=='home'||worker||selectedTaskId)requestTaskInventory();
 },[section,worker,selectedTaskId]);
 useEffect(()=>{
  document.documentElement.dataset.theme=settings.theme;
  document.documentElement.lang=settings.language||'zh-CN';
  const fonts:Record<string,string>={
   system:'-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif',
   sans:'"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif',
   serif:'Georgia, "Songti SC", "SimSun", serif',
  };
  const fontSize=bounded(settings.fontSize,12,24,18);
  document.documentElement.style.setProperty('--ui-font',fonts[settings.fontFamily||'system']||fonts.system);
  document.documentElement.style.setProperty('--ui-min-font',bounded(settings.minimumFontSize,11,18,recommendedMinimumFontSize)+'px');
  document.documentElement.style.setProperty('--chat-font-size',bounded(settings.chatFontSize||settings.fontSize,12,28,18)+'px');
  document.documentElement.style.setProperty('--ui-scale',String(fontSize/13));
  document.documentElement.style.setProperty('--editor-font-size',String(bounded(settings.editorFontSize,10,28,18)));
  document.documentElement.style.setProperty('--terminal-font-size',String(bounded(settings.terminalFontSize,10,24,17)));
  window.dispatchEvent(new Event('studio:appearance'));
 },[settings]);
 useEffect(()=>{
  // A pinned original entry is session state; do not persist its naked run ID.
  if(section!=='roadmap-history-run')writePreference('studio.section',originalRunView&&section===runSection(originalRunView.id,originalRunView.location)?'runs':section);
 },[section,originalRunView]);
 useEffect(()=>{if(!worker)return;let disposed=false;const refreshGpu=()=>{if(gpuLoading.current||(sourceFailures.current.get('/api/gpu')||0)>=3)return;gpuLoading.current=true;const generation=sourceGeneration.current;void api<any[]>('GET','/api/gpu').then(value=>{if(disposed||generation!==sourceGeneration.current)return;sourceFailures.current.delete('/api/gpu');setGpuStale(false);setGpuStatus(value);}).catch(()=>{if(!disposed&&generation===sourceGeneration.current){sourceFailures.current.set('/api/gpu',(sourceFailures.current.get('/api/gpu')||0)+1);setGpuStale(true);}}).finally(()=>{if(!disposed)gpuLoading.current=false;});};refreshGpu();const timer=setInterval(refreshGpu,5000);return()=>{disposed=true;gpuLoading.current=false;clearInterval(timer);};},[worker]);
 useEffect(()=>{if(section!=='home')setPrimaryPanel('workspace');},[section]);
 useEffect(()=>{
  const request=composerFocusRequest.current;
  if(!sessionSelection?.new||sessionSelection.error||!request)return;
  const frame=requestAnimationFrame(()=>{
   if(composerFocusRequest.current!==request||request.selection!==conversationSelectionSeq.current)return;
   const active=document.activeElement;
   // A dialog can restore its opener when the new-chat action unmounts it.
   if(active!==request.origin&&active!==document.body&&(request.origin?.isConnected||inputSequence.current!==request.input)){
    composerFocusRequest.current=undefined;return;
   }
   const composer=document.querySelector<HTMLTextAreaElement>('.agent-panel .composer textarea');
   if(composer&&active!==composer)composer.focus();
   if(composer&&document.activeElement===composer)request.origin=composer;
   if(!sessionSelection.pending)composerFocusRequest.current=undefined;
  });
  return()=>cancelAnimationFrame(frame);
 },[sessionSelection?.nonce]);
 function invalidateRefresh(){setRefreshFeedback(null);refreshSeq.current++;refreshing.current=false;latestRefresh.current=Promise.resolve();}
 function beginWorkerGate(){workerHydrationEpoch.current++;workerReady.current=false;setRunSourceEpoch(null);setWorkerSourceId('');setWorkerNotice('');setServiceVersion('unconfirmed');setClusterProfileSchema(undefined);setWorker(false);setWorkerRestoring(true);sourceGeneration.current++;referenceReads.current.clear();invalidateRefresh();return workerHydrationEpoch.current;}
 async function observeWorker(taskId?:string|null,explicit=false,global=false){
  const epoch=beginWorkerGate(),conversationId=!taskId&&!explicit?selectedConversationRef.current?.id:undefined,current=()=>mounted.current&&epoch===workerHydrationEpoch.current;
  await settingsReady.current;if(!current())return false;if(!settingsKnown.current){setWorkerRestoring(false);return true;}
  const read=()=>taskId?restoreWorker(taskId):conversationId?restoreWorker({conversationId}):global?restoreWorker({scope:'global'}):readWorkerStatus();
  try{let observed=await read();for(let retry=0;observed.status==='checking'&&retry<8&&current();retry++){await new Promise(resolve=>setTimeout(resolve,250));if(!current())return false;observed=await read();}if(!current())return false;workerReady.current=observed.status==='connected'&&(!taskId||observed.taskId===taskId)&&(!conversationId||observed.conversationId===conversationId);if(workerReady.current&&observed.sourceId){
   if(verifiedExecutionSource.current&&verifiedExecutionSource.current!==observed.sourceId&&!recordScopeRef.current)leavePreviousRun();
  }
  if(workerReady.current)verifiedExecutionSource.current=observed.sourceId||null;
  setWorker(workerReady.current);setClusterProfileSchema(workerReady.current?observed.clusterProfileSchema:undefined);setWorkerSourceId(workerReady.current?observed.sourceId||'':'');setServiceVersion(workerReady.current&&(observed.serviceVersion==='current'||observed.serviceVersion==='different')?observed.serviceVersion:'unconfirmed');setWorkerRestoring(false);if(workerReady.current){sourceFailures.current.clear();await refresh();}else if(observed.reason==='ssh_reconnect_required'||observed.reason==='ssh_service_unconfirmed'){setWorkerNotice('请恢复此流程原有的 SSH 连接，登录后接入作业服务。');}else if(observed.reason==='local_compute_retired'||observed.reason==='authoring_source_unverified'){setWorkerNotice(desktopTaskSourceNotice(observed.reason));}else if(observed.reason==='conversation_service_unbound'){setWorkerNotice('此会话尚未关联作业服务');const service=await readWorkerStatus();if(current()&&service.status==='connected')setWorkerNotice('服务已连接 · 此会话尚未关联作业服务');}else if(observed.reason==='project_missing'){setWorkerNotice('当前会话的原执行范围不可用');const service=await readWorkerStatus();if(current()&&service.status==='connected')setWorkerNotice('服务已连接 · 当前会话的原执行范围不可用');}}
  catch(error){if(current()){setWorkerRestoring(false);onError(error);}}
  return current();
 }
 function refresh(force=true,manual=false):Promise<void>{
  if(!workerReady.current)return Promise.resolve();
  if(refreshing.current&&(!force||manual)){if(manual)setRefreshFeedback({seq:refreshSeq.current,status:'loading',at:null});return latestRefresh.current;}
  if(force){sourceFailures.current.clear();sourceGeneration.current++;}
  const seq=++refreshSeq.current;if(manual)setRefreshFeedback({seq,status:'loading',at:null});else if(force)setRefreshFeedback(null);
  refreshing.current=true;const job=loadAll(seq,force).finally(()=>{if(seq===refreshSeq.current)refreshing.current=false;});latestRefresh.current=job;return job;
 }
 function refreshSelectedRecords(manual=false):Promise<void>{
  if(manual)managed.refreshSchedules();
  const scope=recordScopeRef.current;if(!scope)return refresh(true,manual);
  if(recordReadPending.current?.key===scope.key)return recordReadPending.current.promise;
  const selectedNow=selectedRecordRequest.current===scope.key;
  if(selectedNow)selectedRecordRequest.current=null;
  const operation=manual?'run.refresh-records':selectedNow?'run.select-record-source':undefined;
  const diagnostic=(error:unknown):RecordServiceDiagnostic|undefined=>{
   const reference=operation&&operationErrorReference(markOperationError(operation,error));
   return reference?{code:sshConnectionCode(error),reference}:undefined;
  };
  const seq=++recordReadSequence.current,current=()=>mounted.current&&seq===recordReadSequence.current&&recordScopeRef.current?.key===scope.key;
  setRecordService(old=>old.scopeKey===scope.key?(old.phase==='ready'?old:{...old,phase:'checking'}):{phase:'checking',scopeKey:scope.key});
  const promise=(async()=>{try{
   const result=await readSelectedServiceRecords({scope,current,readStatus:readWorkerStatus,
    read:(target,sourceId)=>api<any[]>('GET',target,undefined,undefined,sourceId),
    readHosted:hostedRecordsReadyRef.current||manual&&!!(hostedRecordService||hostedRecords)?
     ref=>invoke<ManagedRunRecords|null>('compute.managed.runRecords',ref):undefined});
   if(!current()||!result)return;
   if(result.phase!=='ready'){
    if(result.sourceChanged)clearChangedRecordSource(scope.key,diagnostic(Error('managed_compute_service_changed')));
    else markRecordServiceUnavailable(scope.key,diagnostic(Error('managed_compute_service_unavailable')));
    return;
   }
   if(verifiedRecordSource.current&&(verifiedRecordSource.current!==result.sourceId||recordServiceRef.current.scopeKey===scope.key&&recordServiceRef.current.generation!==result.generation))leavePreviousRun();
   verifiedRecordSource.current=result.sourceId;
   const indexDiagnostic=result.records.some(entry=>entry.status==='rejected')?diagnostic(Error('managed_compute_worker_request_failed')):undefined;
   setRecordService({phase:'ready',sourceId:result.sourceId,generation:result.generation,scopeKey:scope.key,serviceVersion:result.serviceVersion,release:result.release,diagnostic:indexDiagnostic});
   if(workerReady.current&&verifiedExecutionSource.current===result.sourceId)setDisconnected(false);
   for(const [index,key] of (['local','cluster'] as const).entries()){
    const observed=result.records[index];if(observed.status==='fulfilled'&&Array.isArray(observed.value)){
     if(key==='local')setRuns(observed.value);else setClusterRuns(observed.value);
     setRecordObservations(old=>({...old,[key]:{at:Date.now()/1000,loaded:true,stale:false,sourceId:result.sourceId,sourceChanged:false}}));
    }else setRecordObservations(old=>({...old,[key]:{...old[key],stale:true,sourceChanged:old[key].loaded&&old[key].sourceId!==result.sourceId}}));
   }
  }catch(error){if(current()){
   if(sshConnectionCode(error)==='ssh_workspace_changed')clearChangedRecordSource(scope.key,diagnostic(error));
   else markRecordServiceUnavailable(scope.key,diagnostic(error));
  }}finally{if(seq===recordReadSequence.current)recordReadPending.current=null;}})();
  recordReadPending.current={key:scope.key,promise};return promise;
 }
 function clearChangedRecordSource(scopeKey:string,diagnostic?:RecordServiceDiagnostic){
  recordReadSequence.current++;recordReadPending.current=null;
  verifiedRecordSource.current=null;leavePreviousRun();
  setRecordService({phase:'unavailable',scopeKey,diagnostic,sourceChanged:true});
 }
 function markRecordServiceUnavailable(scopeKey:string,diagnostic?:RecordServiceDiagnostic){
  setRecordService(old=>old.scopeKey===scopeKey?{...old,phase:'unavailable',diagnostic:diagnostic??old.diagnostic}:{phase:'unavailable',scopeKey,diagnostic});
  setRecordObservations(old=>({
   local:{...old.local,stale:true},
   cluster:{...old.cluster,stale:true}
  }));
 }
 async function loadAll(seq:number,force:boolean):Promise<void>{
  const paths=['/api/projects','/api/environments','/api/runs','/api/assets','/api/cluster-runs'],epoch=workerHydrationEpoch.current,generation=sourceGeneration.current;
  const current=()=>mounted.current&&seq===refreshSeq.current&&epoch===workerHydrationEpoch.current&&generation===sourceGeneration.current;
  const now=Date.now(),requested=paths.map(path=>{
   if(recordScopeRef.current&&(path==='/api/runs'||path==='/api/cluster-runs'))return false;
   if((sourceFailures.current.get(path)||0)>=3)return false;
   if(path==='/api/assets')return section==='assets';
   if(path==='/api/projects'||path==='/api/environments')return force||!referenceReads.current.has(path)||now-referenceReads.current.get(path)!>=30000;
   return true;
  });
  const results=await Promise.allSettled(paths.map(async(path,index)=>{
   if(!requested[index])return;
   if(index<2)referenceReads.current.set(path,now);
   const isRecord=index===2||index===4;
   const sourceId=isRecord?verifiedExecutionSource.current??undefined:undefined;
   const ownsResult=()=>current()&&(!isRecord||!recordScopeRef.current&&sourceId===(verifiedExecutionSource.current??undefined));
   try{
    const value=await api<any[]>('GET',path,undefined,undefined,sourceId);if(!ownsResult())return;
    sourceFailures.current.delete(path);
    if(index===0)setProjects(value);
    if(index===1)setEnvironments(value);
    if(index===2){setRuns(value);setRunSourceEpoch(epoch);setDisconnected(false);}
    if(index===3)setAssets(value);
    if(index===4)setClusterRuns(value);
    const key=index===2?'local':index===4?'cluster':null;
    if(key)setRecordObservations(previous=>({...previous,[key]:{at:Date.now()/1000,stale:false,loaded:true,workerEpoch:epoch,sourceId}}));
   }catch(error){
    if(ownsResult()){
     const failures=(sourceFailures.current.get(path)||0)+1;sourceFailures.current.set(path,failures);
     if(index===2)setDisconnected(true);
     const key=index===2?'local':index===4?'cluster':null;
     if(key)setRecordObservations(previous=>({...previous,[key]:{...previous[key],stale:true,paused:failures>=3}}));
    }
    throw error;
   }
  }));
  if(!current())return;
  const scored=results.filter((_result,index)=>requested[index]);
  if(results[2].status==='fulfilled'&&requested[2]&&results[4].status==='fulfilled'&&requested[4])void invoke('diagnostics.performance',{phase:'workspace-observed'}).catch(()=>{});
  setRefreshFeedback(previous=>previous?.seq===seq?{seq,status:scored.every(result=>result.status==='fulfilled')?'complete':scored.some(result=>result.status==='fulfilled')?'partial':'failed',at:Date.now()}:previous);
 }
 useEffect(()=>{if(!worker)return;void refresh(false);const timer=setInterval(()=>void refresh(false),2500);return()=>clearInterval(timer);},[worker,projectId,section]);
 function showOriginalSourceUnavailable(task:any){
  const reason=unavailableDesktopTaskSource(task);
  if(!reason)return false;
  const notice=desktopTaskSourceNotice(reason);setWorkerNotice(notice);onError(Error(t(notice)));
  return true;
 }
 function reuseSelectedTerminal(resource:ComputeResourceState){
  setPrimaryPanel('workspace');
  if(resource.kind==='ssh-connection'&&resource.connectionId&&resource.profileId&&resource.profileVersion){
   const shell=resource.sessionId??(resource.terminalSessionIds?.length===1?resource.terminalSessionIds[0]:undefined);
   setTerminalRequest({nonce:crypto.randomUUID(),kind:'ssh',mode:'interactive',connectionMode:'managed',exact:true,connectionId:resource.connectionId,profileId:resource.profileId,version:resource.profileVersion,sessionId:shell});
  }else if(resource.kind==='ssh-terminal'&&resource.sessionId){
   setTerminalRequest({nonce:crypto.randomUUID(),kind:'ssh',mode:'interactive',connectionMode:'plain',exact:true,sessionId:resource.sessionId,profileId:resource.profileId||undefined,version:resource.profileVersion||undefined});
  }
  showTerminal();
 }
 async function connectWorker(taskId=selectedConversationRef.current?.taskId){
  const sequence=conversationSelectionSeq.current,conversation=selectedConversationRef.current;
  const current=()=>mounted.current&&sequence===conversationSelectionSeq.current&&conversation?.id===selectedConversationRef.current?.id;
  try{
   const pending=freshSelectionPending.current;
   if(pending?.sequence===sequence){await pending.promise;if(!current())return;taskId=selectedConversationRef.current?.taskId;}
   const task=taskId?agentTasks.find(row=>row.id===taskId):null;
   if(showOriginalSourceUnavailable(task))return;
   const binding=taskWorkerSource(task)?.binding,resource=computeResourceRef.current;
   if(binding?.kind==='ssh'){
    setWorkerNotice('请恢复此流程原有的 SSH 连接，登录后接入作业服务。');
    if(isSshResource(resource)&&isActiveSshResource(resource)&&resource.profileId===binding.profileId&&resource.profileVersion===binding.profileVersion)reuseSelectedTerminal(resource);
    else configureTerminalSsh({profileId:binding.profileId,profileVersion:binding.profileVersion,section:'service',requireConnectionChoice:true});
   }else if(!taskId||unboundWorkflow(task)){
    if(isSshResource(resource)&&isActiveSshResource(resource))reuseSelectedTerminal(resource);
    else openComputeResources();
   }else throw Error(t('此流程保存的作业服务来源尚待核对。'));
  }catch(error){if(current())onError(error);}
 }
 async function reviewOriginalWorkerUpdate(taskId=selectedConversationRef.current?.taskId,ownsAction=()=>true){
  if(!ownsAction()||taskId!==selectedConversationRef.current?.taskId)return;
  const task=taskId?liveAgentTasks.current.find(task=>task.id===taskId):null;
  const binding=taskWorkerSource(task)?.binding;
  const resource=computeResourceRef.current;
  if(binding?.kind==='ssh'){
   const {profileId,profileVersion}=binding;
   if(!profileId||!profileVersion)return;
   const scope=recordScopeRef.current,recorded=recordServiceRef.current,sourceId=task?.workerSourceId;
   const matches=(value:{profileId?:string;profileVersion?:number})=>value.profileId===profileId&&value.profileVersion===profileVersion;
   let connectionId=sourceId&&scope&&recorded.phase==='ready'&&recorded.scopeKey===scope.key&&recorded.sourceId===sourceId&&matches(scope.reference)?scope.reference.connectionId:undefined;
   if(connectionId&&scope&&recorded.generation){reviewHostedRecordService(scope.reference);return;}
   if(sourceId&&!connectionId){
    const seq=conversationSelectionSeq.current,epoch=historyEpoch.current;
    const observed=await readWorkerStatus().catch(()=>null);
    const latest=liveAgentTasks.current.find(row=>row.id===taskId);
    if(!mounted.current||!ownsAction()||seq!==conversationSelectionSeq.current||epoch!==historyEpoch.current||taskId!==selectedConversationRef.current?.taskId||
       latest?.workerSourceId!==sourceId||!sameSshWorkerData(taskWorkerSource(latest)?.binding,binding))return;
    if(observed?.status==='connected'&&observed.sourceKind==='ssh'&&observed.sourceId===sourceId&&matches(observed))connectionId=observed.connectionId;
   }
   configureTerminalSsh({profileId,profileVersion,section:'service',requireConnectionChoice:!connectionId},connectionId);
   return;
  }
  if(!taskId&&isSshResource(resource)&&isActiveSshResource(resource)&&resource.profileId&&resource.profileVersion){
   configureTerminalSsh({profileId:resource.profileId,profileVersion:resource.profileVersion,section:'service',requireConnectionChoice:!resource.connectionId},resource.connectionId||undefined);
   return;
  }
  await connectWorker(taskId);
 }
 async function connectAndBindDraft(taskId:string){
  const conversation=selectedConversationRef.current;if(agentBusy||conversation?.taskId!==taskId)return;
  if(explicitConnection.current!==null||showOriginalSourceUnavailable(agentTasks.find(task=>task.id===taskId)))return;
  const sequence=conversationSelectionSeq.current,resource=computeResourceRef.current;
  if(resource?.kind!=='ssh-connection'||!isActiveSshResource(resource)||resource.authentication!=='verified'||!resource.workflowReady||!resource.connectionId||!resource.profileId||!resource.profileVersion){
   openComputeResources();return;
  }
  const sameSsh=(value:{connectionId?:string|null;profileId?:string|null;profileVersion?:number|null}|null)=>!!value&&
   value.connectionId===resource.connectionId&&value.profileId===resource.profileId&&value.profileVersion===resource.profileVersion;
  const epoch=beginWorkerGate();explicitConnection.current=epoch;setConnecting(true);
  const ownsSelection=()=>mounted.current&&sequence===conversationSelectionSeq.current&&selectedConversationRef.current?.id===conversation.id&&selectedConversationRef.current.taskId===taskId;
  const current=()=>ownsSelection()&&epoch===workerHydrationEpoch.current&&sameSsh(computeResourceRef.current);
  try{
   const status=await readWorkerStatus();if(!current())return;
   if(status.status!=='connected'||status.sourceKind!=='ssh'||!sameSsh(status)){
    setWorkerRestoring(false);reuseSelectedTerminal(resource);return;
   }
   const task=await invoke('task.authoring.bindWorker',{taskId});
   if(!current())return;
   rememberTask(task);
   if(await observeWorker(taskId)&&ownsSelection())setSessionSelection({nonce:crypto.randomUUID(),conversation:selectedConversationRef.current!});
  }
  catch(error){if(current()){setWorkerRestoring(false);operationFailed('compute.bind-draft',error);}}
  finally{if(explicitConnection.current===epoch){explicitConnection.current=null;setConnecting(false);}}
 }
 function newEnvironment(){
  environmentEditorRevision.current++;
  setEnvironmentDraft(JSON.stringify({name:'',executables:{python:'/usr/bin/python3'},repositories:{},variables:{}},null,2));setEnvironmentJsonError('');setModal('environment');
 }
 async function saveEnvironment(){
  if(busy)return;
  let spec:unknown;
  try{spec=JSON.parse(environmentDraft);}catch{setEnvironmentJsonError(operationErrorMessage('environment.save-json',t('JSON 语法有误。')));return;}
  const revision=environmentEditorRevision.current,epoch=workerHydrationEpoch.current;
  setBusy(true);
  try{
   const saved=await api<Environment>('POST','/api/environments',spec);
   if(!mounted.current||workerHydrationEpoch.current!==epoch)return;
   if(environmentEditorRevision.current===revision)setModal(current=>current==='environment'?'':current);
   void refresh();
   if(saved?.id)showToast({severity:'success',message:t('计算环境已登记。')});
  }catch(error){if(mounted.current&&workerHydrationEpoch.current===epoch)operationFailed('environment.save-json',error);}
  finally{if(mounted.current)setBusy(false);}
 }
 const nativeDraftSelectionPending=!!sessionSelection?.pending||freshSelectionPending.current||!!deploymentOpening.current;
 const nativeDraftReady=worker&&!workerRestoring&&!disconnected&&!nativeDraftSelectionPending;
 const nativeDraftUnavailable=!nativeDraftReady?t('作业服务未连接'):!selectedConversationRef.current?.threadId?t('请先打开此草稿所属的会话。'):undefined;
 const liveNativeDraftReady=useRef(nativeDraftReady);liveNativeDraftReady.current=nativeDraftReady;
 function nativeDraftIsCurrent(owner:NativeDraftOwner){
  const conversation=selectedConversationRef.current;
  return mounted.current&&nativeDraftOwner.current===owner&&liveNativeDraftReady.current&&workerReady.current&&
   !freshSelectionPending.current&&owner.conversationId===conversation?.id&&owner.threadId===conversation.threadId&&
   owner.taskId===conversation.taskId&&owner.projectId===conversation.projectId&&owner.sequence===conversationSelectionSeq.current&&
   owner.epoch===workerHydrationEpoch.current&&owner.section===sectionRef.current;
 }
 function openToolDraft(engine:string){
  const chat=selectedConversationRef.current,origin=sectionRef.current;
  // No fallback engine, navigation shortcut, or implicit conversation/task creation.
  const allowed=origin==='training'?Object.values(trainingDraftEngines).some(ids=>ids.some(id=>id===engine)):
   origin.startsWith('tool:')&&tools.some(tool=>tool.id===origin.slice(5)&&tool.engines.includes(engine));
  if(!allowed||!chat?.threadId||nativeDraftUnavailable||!workerReady.current||nativeDraftFlight.current)return;
  const key=crypto.randomUUID(),allowedProject=chat.projectId?projects.find(row=>row.id===chat.projectId):undefined;
  nativeDraftOwner.current={conversationId:chat.id,threadId:chat.threadId,taskId:chat.taskId,projectId:chat.projectId,
   epoch:workerHydrationEpoch.current,sequence:conversationSelectionSeq.current,section:origin,engine,key};
  const draft:NativeDraftSpec={name:engines.find(row=>row[0]===engine)?.[1]||engine,engine,
   ...chat.projectId?{project_id:chat.projectId}:{},environment_id:allowedProject?.policy.environments[0]||environments[0]?.id||'',
   gpu:allowedProject?.policy.gpus[0]??0,max_seconds:Math.min(3600,allowedProject?.policy.max_seconds??3600),
   idempotency_key:key,inputs:toolDraftInputs(engine),parameters:{}};
  setRunDraft(draft);setRunJson(JSON.stringify(draft,null,2));setRunJsonError('');setModal('run');
 }
 function closeToolDraft(){if(!nativeDraftFlight.current){nativeDraftOwner.current=null;setModal('');}}
 const runDirty=modal==='run'&&runDraft!==undefined&&runJson!==JSON.stringify(runDraft,null,2);
 function updateRunDraft(draft:NativeDraftSpec){setRunDraft(draft);setRunJson(JSON.stringify(draft,null,2));setRunJsonError('');}
 function applyRunJson(){
  const owner=nativeDraftOwner.current;
  if(!owner||!nativeDraftIsCurrent(owner)||nativeDraftFlight.current)return;
  let value:NativeDraftSpec;
  try{value=JSON.parse(runJson);}catch{setRunJsonError('JSON 语法有误。');return;}
  if(!value||typeof value!=='object'||Array.isArray(value)){setRunJsonError('请填写 JSON 对象。');return;}
  if(value.engine!==owner.engine||(value.project_id||null)!==(owner.projectId||null)||value.idempotency_key!==owner.key){
   setRunJsonError('不能在草稿中更改所选引擎、会话项目或请求标识。');return;
  }
  updateRunDraft(value);
 }
 async function prepareNativeDraft(){
  const owner=nativeDraftOwner.current;
  if(!owner||!runDraft||runDirty||!nativeDraftIsCurrent(owner)||nativeDraftFlight.current)return;
  nativeDraftFlight.current=owner;setNativeDraftSaving(true);
  try{
   const run=await invoke<Run>('conversation.run.prepare',{conversationId:owner.conversationId,spec:runDraft} satisfies StudioRequest<'conversation.run.prepare'>);
   if(nativeDraftIsCurrent(owner)){nativeDraftOwner.current=null;setModal('');void openTask(run.id,'run.create-native-draft');}
  }catch(error){if(nativeDraftIsCurrent(owner))operationFailed('run.create-native-draft',error);}
  finally{if(nativeDraftFlight.current===owner){nativeDraftFlight.current=null;if(mounted.current)setNativeDraftSaving(false);}}
 }
 const nativeDraftStale=modal==='run'&&(!nativeDraftOwner.current||!nativeDraftIsCurrent(nativeDraftOwner.current));
 async function confirmReplace(replacing=false){
  if(!editorDirtyRef.current)return true;
  const snapshot=editorLatest.current,sequence=openSeq.current,previousSection=sectionRef.current;
  const accepted=await confirm({
   title:t(replacing?'替换编辑器内容':'离开编辑器'),
   target:snapshot.path||snapshot.name||t('未保存的源码'),
   consequence:t(replacing?'打开另一个文件会替换编辑器中未保存的内容。':'离开前的修改尚未写入文件。'),
   confirmLabel:t(replacing?'替换内容':'离开'),
   testId:'confirm-editor-replace',
  });
  return accepted&&mounted.current&&editorLatest.current===snapshot&&openSeq.current===sequence&&sectionRef.current===previousSection;
 }
 async function openEditorFile(){
  if(editorOpening.current)return;
  editorOpening.current=true;
  const sequence=openSeq.current,previousSection=sectionRef.current;
  const current=()=>mounted.current&&openSeq.current===sequence&&sectionRef.current===previousSection;
  try{
   const file=await invoke('file.open');
   if(!file||!current()||!await confirmReplace(true)||!current())return;
   setEditor({...file,source:file.content});setEditorLineRange(null);setEditorDirty(false);setSection('editor');
  }catch(error){if(current())operationFailed('editor.open-source',error);}
  finally{editorOpening.current=false;}
 }
 async function saveInput(mode:'project'|'windows'='project'){
  if(editorSaving.current)return;editorSaving.current=true;setEditorSave(mode);
  const snapshot=editorLatest.current,epoch=workerHydrationEpoch.current,selectedProject=fileProject?.id,owner=selectedConversationId;
  const current=()=>mounted.current&&editorLatest.current.id===snapshot.id&&editorLatest.current.name===snapshot.name&&editorLatest.current.source===snapshot.source;
  try{
   if(mode==='windows'){
    const result=await invoke('file.save',{id:snapshot.id,content:snapshot.source,name:snapshot.name});
    if(result&&current()){
     setEditor(previous=>({...previous,...result}));setEditorDirty(false);
     if(result.path)showToast({severity:'success',message:t('文件已保存。'),testId:'editor-save-feedback'});
    }
    return result?.path;
   }
   if(!selectedProject)throw Error(t('请先打开会话工作区。'));
   const result=await api('POST','/api/workspace/write',{project_id:selectedProject,name:snapshot.name,content:snapshot.source});
   if(current()&&epoch===workerHydrationEpoch.current&&selectedConversationRef.current?.id===owner){
    setEditor(previous=>({...previous,id:result.evidenceId||'',path:result.path}));setEditorDirty(false);
    if(result.path)showToast({severity:'success',message:t('文件已保存。'),testId:'editor-save-feedback'});
   }
   return result.path;
  }finally{editorSaving.current=false;if(mounted.current)setEditorSave('');}
 }
 function startClusterTerminal(clusterId:string,mode:'interactive'|'key'='interactive',version?:number){
  setPrimaryPanel('workspace');setTerminalRequest({nonce:crypto.randomUUID(),kind:'ssh',mode,clusterId,version});showTerminal();
 }
 function presentConversation(conversation:Conversation,{focusAgent=false,revealAgent=true}={}){
  setChatGroupId(conversation.groupId||null);setProjectId(conversation.projectId||'');
  if(revealAgent)setAgentVisible(true);
  if(focusAgent||!conversation.taskId)setPrimaryPanel('agent');
  setSection(conversation.taskId?'agent-task:'+conversation.taskId:'home');
 }
 function draftForTerminalHandoff(provider:AgentProvider){
  if(!mounted.current||freshSelectionPending.current||selectedConversationRef.current?.threadId)return undefined;
  return terminalDraft.current?.(provider);
 }
 function terminalConversationPrepared(conversation:Conversation,adoptedDraftId?:string){
  if(!mounted.current||freshSelectionPending.current||selectedConversationRef.current?.threadId)return;
  conversationSelectionSeq.current++;openSeq.current++;deploymentOpening.current=null;setSkill(undefined);setAgentIntent(undefined);beginWorkerGate();
  conversationChanged(conversation);setAgentProvider(conversation.provider);presentConversation(conversation,{focusAgent:true});
  setSessionSelection({nonce:crypto.randomUUID(),conversation,...adoptedDraftId?{adoptedDraftId}:{}});void observeWorker(conversation.taskId);
 }
 const legacyRunDraftScope=JSON.stringify(selectedConversationRef.current?.taskId?['task-source',selectedConversationRef.current.provider,selectedConversationRef.current.id,selectedConversationRef.current.taskId]:['global-source',settings.distribution,settings.workerRoot,settings.workerPort]);
 const runDraftScope=workerSourceId?JSON.stringify(['worker-source',workerSourceId]):legacyRunDraftScope;
 const active=visibleRuns.filter(r=>r.status==='running'),allJobs=unifiedJobs(visibleRuns,visibleClusterRuns);
 const context=JSON.stringify({workflow:section.startsWith('plan:')?plans.find(p=>p.id===section.slice(5)):section.startsWith('workflow:')?tasks.find(t=>t.id===section.slice(9)):null,clusters:project?.policy.clusters||[],project:project?{id:project.id,name:project.name,policy:project.policy}:null,selectedRun:selectedRun?{id:selectedRun.id,engine:selectedRun.engine,status:selectedRun.status}:null,environments:environments.map(e=>({id:e.id,name:e.name}))});
 async function openTask(id:string,operation?:OperationId){
  if(openingRunRef.current?.id===id&&openingRunRef.current.sequence===openSeq.current)return;
  const sequence=++openSeq.current,ticket={id,sequence};openingRunRef.current=ticket;setOpeningRun(ticket);
  const scope=recordScopeRef.current,{sourceId,generation}=recordServiceRef.current,epoch=workerHydrationEpoch.current,history=historyEpoch.current,action=originalRunAction();
  const current=()=>sequence===openSeq.current&&action.current()&&history===historyEpoch.current&&recordScopeRef.current?.key===scope?.key&&
   (scope?recordServiceRef.current.phase==='ready'&&recordServiceRef.current.sourceId===sourceId&&recordServiceRef.current.generation===generation:workerHydrationEpoch.current===epoch);
  try{
   if(scope&&!generation&&!await verifyRecordSource(scope,sourceId,current))return;
   const run=scope&&sourceId&&generation?
    await readManagedRunFor<Run>(scope,sourceId,generation,{runId:id,kind:'local',operation:'status'},current):
    await api<Run>('POST','/api/run/status',{run_id:id},undefined,scope?sourceId:verifiedExecutionSource.current??undefined);
   if(!current()||scope&&!generation&&!await verifyRecordSource(scope,sourceId,current))return;
   if(run.id!==id||'kind' in run||run.migration_origin)throw Error(t('作业服务返回的记录与所选作业不一致。'));
   if(scope){recordReadSequence.current++;recordReadPending.current=null;}
   clearOriginalRun();invalidateRefresh();setRuns(old=>[run,...old.filter(r=>r.id!==run.id)]);if(scope&&sourceId)setRecordDetailReceipt({id,sourceId,scopeKey:scope.key,generation});setPrimaryPanel('workspace');setSelected(id);sectionRef.current='task:'+id;setSection(sectionRef.current);if(!scope)void refresh();
  }catch(error){if(current())onRecordError(error,operation);}finally{if(openingRunRef.current===ticket){openingRunRef.current=null;if(mounted.current)setOpeningRun(null);}}
 }
 async function verifyRecordSource(scope:NonNullable<ReturnType<typeof selectedRecordScope>>,sourceId:string|undefined,current:()=>boolean){
  const status=await readWorkerStatus();if(!current())return false;
  if(matchesSelectedRecordService(status,scope)){
   if(status.sourceId===sourceId)return true;
   clearChangedRecordSource(scope.key);
  }else markRecordServiceUnavailable(scope.key);
  return false;
 }
 async function readManagedRunFor<T>(scope:NonNullable<ReturnType<typeof selectedRecordScope>>,sourceId:string,generation:string,operation:ManagedRunReadOperation,ownsRead=()=>true){
  const current=()=>ownsRead()&&mounted.current&&recordScopeRef.current?.key===scope.key&&recordServiceRef.current.scopeKey===scope.key&&
   recordServiceRef.current.phase==='ready'&&recordServiceRef.current.sourceId===sourceId&&recordServiceRef.current.generation===generation;
  if(!current())throw Error('managed_compute_service_changed');
  try{
   const result=await invoke<T>('compute.managed.readRun',{...operation,...scope.reference,sourceId,generation});
   if(!current())throw Error('managed_compute_service_changed');
   return result;
  }catch(error){
   if(current()&&sshConnectionCode(error)==='ssh_workspace_changed')clearChangedRecordSource(scope.key);
   throw error;
  }
 }
 function replaceTask(run:Run){openSeq.current++;clearOriginalRun();invalidateRefresh();setRuns(old=>[run,...old.filter(r=>r.id!==run.id)]);setSelected(run.id);sectionRef.current='task:'+run.id;setSection(sectionRef.current);}
 function openWorkflow(id:string){openSeq.current++;setSection('workflow:'+id);setSelected(null);}
 function rememberWorkspaceScroll(){
  const content=workspaceContent.current,previousSection=workspacePage.current;
  if(workspacePanelVisible&&content&&previousSection===sectionRef.current)workspaceScroll.current.set(previousSection,content.scrollTop);
 }
 async function go(destination:string,cluster?:ClusterLocation){
  const id=workspaceSection(destination);
  if(sectionRef.current==='editor'&&id!=='editor'&&editorDirtyRef.current&&!await confirmReplace())return false;
  const changingPage=id!==sectionRef.current;
  if(changingPage){rememberWorkspaceScroll();workspacePage.current='';taskInventory.current.startedForJobsNavigation=false;}
  setClusterLocation(id==='ssh'?cluster:undefined);
  conversationSelectionSeq.current++;deploymentOpening.current=null;setPrimaryPanel('workspace');openSeq.current++;sectionRef.current=id;setSection(id);setSelected(id.startsWith('task:')?id.slice(5):null);
  if(id==='runs'&&changingPage&&mounted.current){
   // The accepted navigation and the inventory read can progress together.
   taskInventory.current.startedForJobsNavigation=true;
   requestTaskInventory();
  }
  return true;
 }
 async function openClusterDraft(id:string){
  try{
   const values=await api<any[]>('GET','/api/cluster-drafts');
   if(await go('ssh'))setClusterDraft(values.find(value=>value.id===id));
  }catch(error){onError(error);}
 }
 async function guideProgress(page:SetupProgress){
  const generation=guideResetGeneration.current;
  const info=await invoke<SetupGuideInfo>('onboarding.progress',{page} satisfies SetupProgressRequest);
  if(generation!==guideResetGeneration.current)return;
  if(!info||page==='complete'&&info.page!=='complete')throw Error(t('引导进度未保存，请重试。'));
  setGuideInfo(info);setGuidePage(page==='complete'?null:page);setLesson(null);
 }
 async function guidePreferences(patch:SetupPreferences){
  const generation=guideResetGeneration.current;
  const saved=await invoke<Settings>('settings',patch);
  if(generation!==guideResetGeneration.current)return;
  if(!saved)throw Error(t('设置未保存，请重试。'));
  setLanguage(saved.language||'zh-CN');setSettings(saved);
  if(patch.agentProvider){setGuideReply(null);setGuideProvider({provider:patch.agentProvider,nonce:crypto.randomUUID()});}
 }
 function openSetupGuide(){
  setLesson(null);if(lesson?.destination==='resource-tools')setToolSetup(null);if(!guidePage)setGuidePage('welcome');else requestAnimationFrame(()=>{const anchor=lessonOpener.current;
   (anchor?.isConnected&&anchor.getClientRects().length?anchor:document.getElementById('setup-heading'))?.focus({preventScroll:true});lessonOpener.current=null;
  });
  const revision=settingsRevision.current;
  void invoke<{settings:Settings}>('state').then(state=>{
   if(!mounted.current||revision!==settingsRevision.current||!state?.settings)return;
   setLanguage(state.settings.language||'zh-CN');setSettings(state.settings);
  }).catch(onError);
 }
 function connectFromGuide(){
  lessonOpener.current=document.activeElement as HTMLElement|null;
  setGuideKind('ssh');setComputeChooserEdit(undefined);setComputeChooser('general');
 }
 function rememberCluster(target:Pick<ClusterGuideProgress,'profileId'|'profileVersion'|'name'>,step:ClusterGuideProgress['step'],route?:ResourceToolRoute){
  const pending=pendingPreferenceReset.current;
  const previous=pending?.cluster
   ?(clusterGuide?.profileId===target.profileId&&clusterGuide.profileVersion===target.profileVersion?clusterGuide:null)
   :readClusterGuide(target);
  const value={profileId:target.profileId,profileVersion:target.profileVersion,name:target.name,step,route:route||previous?.route};
  if(pending?.cluster)pending.cluster=!replaceClusterGuide(value);
  else storeClusterGuide(value);
  setClusterGuide(value);return value;
 }
 function guideTarget(){
  if(guidePage&&clusterGuide)return clusterGuide;
  const selected=computeResourceRef.current;
  if(selected?.kind==='ssh-connection'&&selected.profileId&&selected.profileVersion){
   const resource=managed.resources.find(row=>row.profileId===selected.profileId&&row.profileVersion===selected.profileVersion);
   return {profileId:selected.profileId,profileVersion:selected.profileVersion,name:resource?.name||selected.profileId};
  }
  if(terminalRequest?.kind==='ssh'&&terminalRequest.profileId&&terminalRequest.version)return {profileId:terminalRequest.profileId,profileVersion:terminalRequest.version,name:terminalRequest.profileName||terminalRequest.profileId};
  return clusterGuide;
 }
 async function visitFromGuide(destination:SetupVisit,shortCase?:string,source?:SetupLessonLocation['source']){
  lessonOpener.current=document.activeElement as HTMLElement|null;
  const english=settings.language==='en',provider=settingsRef.current.agentProvider||'codex';
  switch(destination){
   case 'model-test': {
    const message=english?'Reply with OK to test this model connection.':'请回复 OK，测试这条模型连接。';
    if(await newConversation(false,message,provider))setLesson({destination});
    break;
   }
   case 'tour-goal': {
    const target=guideTarget();if(target)rememberCluster(target,'tour-goal');
    const goal=english?'I want to run a short molecular dynamics simulation of FCC copper and inspect its temperature and trajectory. List the structure, potential and compute environment I need, then draft a workflow for me to review.':
      '我想对面心立方铜做一次分子动力学短试算，观察温度和轨迹。请先列出需要的结构、势模型和计算环境，再给我一份待核对的流程草稿。';
    if(await newConversation(true,goal,provider))setLesson({destination,...source?{source}:{}});
    break;
   }
   case 'resource-tools': {
    const target=guideTarget();
    if(target){rememberCluster(target,destination);setLesson({destination});setToolSetup({profileId:target.profileId,profileVersion:target.profileVersion,name:target.name});}
    else if(await go('compute-resources'))setLesson({destination});
    break;
   }
   case 'ssh-terminal-practice': {
    const target=guideTarget();
    if(!target){connectFromGuide();break;}
    rememberCluster(target,destination);setLesson({destination});
    const text=english?`Use resource ssh:${target.profileId} (${target.name}, saved version ${target.profileVersion}). Verify its registered workspace and list the workfile directory. If authorized, write a new practice note named aimatterlab-guide-${crypto.randomUUID().slice(0,8)}.txt under workfile and report its actual absolute path. Use the existing connection. Do not submit a job.`:
     `请使用资源 ssh:${target.profileId}（${target.name}，已保存版本 ${target.profileVersion}）。核对已登记的总工作区并列出 workfile 目录。若有此权限，请在 workfile 下写一个新的练习笔记 aimatterlab-guide-${crypto.randomUUID().slice(0,8)}.txt，报告实际绝对路径。沿用原连接，不提交作业。`;
    askAgent(text);break;
   }
   case 'resume-cluster': {
    if(!clusterGuide){connectFromGuide();break;}
    const target=clusterGuide;
    if(target.step==='resource-tools'){setLesson({destination:target.step});setToolSetup({profileId:target.profileId,profileVersion:target.profileVersion,name:target.name,route:target.route});}
    else if(target.step==='ssh-service'){configureTerminalSsh({profileId:target.profileId,profileVersion:target.profileVersion,section:'service'});}
    else if(target.step==='ssh-login'){connectFromGuide();}
    else {await visitFromGuide(target.step);}
    break;
   }
   case 'short-check': {
    const check=english?`Use studio-install-readiness to prepare the installation check ${shortCase}. Use the selected resource and registered environment. Show me the inputs and resources before running.`:
      `请按 studio-install-readiness 准备安装短例 ${shortCase}。沿用所选计算资源和已登记环境，先给我看输入和资源，再决定执行。`;
    if(await newConversation(true,check,provider,setupGuidance('installation.readiness',t('安装与就绪检查'))))setLesson({destination,shortCase});
    break;
   }
   default: if(await go(destination))setLesson({destination,...source?{source}:{}});
  }
 }
 const approvalEdges={manual:'chat.approval-mode-manual',auto:'chat.approval-mode-auto',full:'chat.approval-mode-full'} satisfies Record<ApprovalPatch['agentApprovalMode'],OperationId>;
 const draftApprovalKey=JSON.stringify([agentProvider,conversationSelectionSeq.current,sessionSelection?.nonce]);
 const approvalOwner=selectedConversationId||draftApprovalKey;
 useEffect(()=>{
  const sequence=++approvalRead.current,chat=selectedConversationRef.current;
  if(!chat||chat.id!==selectedConversationId)return;
  const {provider,threadId}=chat;
  void invoke<ApprovalPatch>('conversation.approvalMode.read',{provider,threadId}).then(value=>{
   if(mounted.current&&sequence===approvalRead.current&&value?.agentApprovalMode)setConversationApproval({owner:chat.id,value});
  }).catch(error=>{if(mounted.current&&sequence===approvalRead.current)onError(error);});
  return ()=>{approvalRead.current++;};
 },[selectedConversationId,settings.agentApprovalMode,settings.developerComputeWorkspaceId]);
 async function persistConversationApproval(chat:Conversation,value:ApprovalPatch){
  ++approvalRead.current;
  const saved=await invoke<ApprovalPatch>('conversation.approvalMode.save',{provider:chat.provider,threadId:chat.threadId,...value});
  if(saved?.agentApprovalMode!==value.agentApprovalMode||saved.developerComputeWorkspaceId!==value.developerComputeWorkspaceId)throw Error(t('保存结果尚未确认，请刷新已有配置核对后再操作。'));
  if(mounted.current&&selectedConversationRef.current?.id===chat.id){++approvalRead.current;setConversationApproval({owner:chat.id,value:saved});}
 }
 async function applyDraftApproval(chat:Conversation){
  const pending=pendingApproval.current;
  if(!pending||pending.owner!==draftApprovalKey||pending.conversationId&&pending.conversationId!==chat.id)return;
  pending.conversationId=chat.id;
  await persistConversationApproval(chat,pending.value);
  if(pendingApproval.current===pending)pendingApproval.current=null;
 }
 function saveApproval(value:ApprovalPatch){
  if(approvalSave.current||settingsBackup.current||!settingsKnown.current)return Promise.resolve(false);
  const chat=selectedConversationRef.current;
  if(!chat){
   pendingApproval.current={owner:draftApprovalKey,value};
   setConversationApproval({owner:draftApprovalKey,value});return Promise.resolve(true);
  }
  const saving=persistConversationApproval(chat,value).then(()=>true).catch(async error=>{
   if(!mounted.current||selectedConversationRef.current?.id!==chat.id)return false;
   operationFailed(approvalEdges[value.agentApprovalMode],error);
   const actual=await invoke<ApprovalPatch>('conversation.approvalMode.read',{provider:chat.provider,threadId:chat.threadId}).catch(()=>null);
   if(actual?.agentApprovalMode&&mounted.current&&selectedConversationRef.current?.id===chat.id)setConversationApproval({owner:chat.id,value:actual});
   return false;
  }).finally(()=>{approvalSave.current=null;});
  approvalSave.current=saving;
  return saving;
 }
 function openSettings(){showSettings('appearance');}
 function showSettings(category:'appearance'|'customization'){
  if(settingsBackup.current)return;
  if(approvalSave.current){
   void approvalSave.current.then(()=>{if(mounted.current&&!hasOpenDialog())showSettings(category);});
   return;
  }
  settingsBackup.current=settingsRef.current;setSettingsCategory(category);setModal('settings');
 }
 function openAccounts(provider:AgentProvider=agentProvider){setAccountsProvider(provider);setModal('accounts');}
 function closeConversationSearch(){setSearchHistoryBody(false);setModal('');}
 function openConversationSearch(){setSearchHistoryBody(false);setModal('conversation-search');}
 async function renameConversation(){if(!renameTarget||renaming)return;setRenaming(true);try{const value=await invoke<Conversation>('conversation.rename',{id:renameTarget.id,name:conversationName});setConversations(old=>old.map(c=>c.id===value.id?value:c));setRenameTarget(null);}catch(error){operationFailed('conversation.rename',error);}finally{setRenaming(false);}}
 function openResourceChooser(entry:ComputeChooserEntry){
  if(modal==='settings'){if(settingsSavingRef.current)return;closeSettings();}
  setGuideKind(undefined);setComputeChooserEdit(undefined);setComputeChooser(entry);
 }
 function openComputeResources(){openResourceChooser('general');}
 async function openComputeConsole(){
  if(modal==='settings'&&settingsSavingRef.current||!await go('compute-resources'))return;
  if(modal==='settings')closeSettings();
  setGuideKind(undefined);setComputeChooser(null);setComputeChooserEdit(undefined);
 }
 function connectConsoleSsh(resource:ComputeConsoleResource){
  // A recovery click can explicitly start a new login; viewing a live master uses openConsoleTerminal instead.
  setPrimaryPanel('workspace');setTerminalRequest({nonce:crypto.randomUUID(),kind:'ssh',mode:resource.mode||'interactive',
    profileId:resource.profileId,version:resource.profileVersion,profileName:resource.name,connectionMode:'managed',operationId:resource.connectionId?'compute.console-view-ssh':'compute.console-connect-ssh'});showTerminal();
 }
 function openConsoleTerminal(resource:ComputeConsoleResource|null,terminal?:ComputeConsoleTerminal){
  if(!resource?.connectionId&&!terminal)return;
  const profileId=resource?.profileId??terminal?.profileId,version=resource?.profileVersion??terminal?.profileVersion;
  setPrimaryPanel('workspace');setTerminalRequest({nonce:crypto.randomUUID(),kind:terminal?.kind||'ssh',
    mode:terminal?.mode||resource?.mode||'interactive',profileId,version,profileName:resource?.name,
    connectionId:resource?.connectionId||undefined,sessionId:terminal?.sessionId,connectionMode:resource?.connectionId?'managed':'plain',exact:true,...resource?.connectionId?{}:{operationId:'compute.console-open-terminal'}});showTerminal();
 }
 function openConsoleWorkspace(resource:ComputeConsoleResource,mode:'handoff'|'change'){
  if(!resource.connectionId)return;
  const observed=resource.terminals.filter(value=>value.owner==='human'&&value.status==='online');
  const sessionId=terminalRequest?.connectionId===resource.connectionId?terminalRequest.sessionId:observed.length===1?observed[0].sessionId:undefined;
  setPrimaryPanel('workspace');setTerminalRequest({nonce:crypto.randomUUID(),kind:'ssh',mode:resource.mode||'interactive',profileId:resource.profileId,version:resource.profileVersion,profileName:resource.name,connectionId:resource.connectionId,sessionId,connectionMode:'managed',exact:true,reviewWorkspace:mode});showTerminal();
 }
 async function usePublishedWorkflow(ref:ResourceWorkspaceReference){
  const owner=selectedConversationRef.current,sequence=conversationSelectionSeq.current,task=agentTasks.find(row=>row.id===owner?.taskId),prior=taskWorkerSource(task)?.binding;
  const unavailable=unavailableDesktopTaskSource(task);if(unavailable)throw Error(t(desktopTaskSourceNotice(unavailable)));
  if(prior&&!recoverableProjectDraft(task)&&(prior.kind!=='ssh'||prior.profileId!==ref.profileId||prior.profileVersion!==ref.profileVersion))throw Object.assign(Error(t('此流程已绑定其他计算资源。请打开原资源，或为此资源新建流程。')),{code:'ssh_service_workflow_target_changed'});
  const result=await invoke<SshServiceState>('compute.managed.useForWorkflow',ref);
  const current=()=>mounted.current&&sequence===conversationSelectionSeq.current&&selectedConversationRef.current?.id===owner?.id;
  if(!current())return {status:'unconfirmed' as const};
  if(result?.connectionId!==ref.connectionId||result.profileId!==ref.profileId||result.profileVersion!==ref.profileVersion)throw Error('ssh_service_workflow_unconfirmed');
  if(result.status!=='connected'||result.workflowReady!==true)throw Error(result.error?.code||'ssh_service_workflow_unconfirmed');
  const selected=await computeResources.status();
  if(!current()||selected.status!=='selected'||selected.connectionId!==ref.connectionId||selected.profileId!==ref.profileId||selected.profileVersion!==ref.profileVersion)return {status:'unconfirmed' as const};
  acceptComputeResource(selected);await observeWorker(owner?.taskId,true);
  return result;
 }
 function openResourceTools(resource:ComputeConsoleResource){
  if(lesson?.destination==='resource-tools')rememberCluster(resource,'resource-tools');
  setToolSetup({profileId:resource.profileId,profileVersion:resource.profileVersion,name:resource.name,conversationId:selectedConversationRef.current?.id});
 }
 function openResourceGuide(resource:ComputeConsoleResource){
  const previous=readClusterGuide(resource);
  rememberCluster(resource,previous?.step||(resource.service.status==='online'?'resource-tools':resource.managedId?'ssh-service':'ssh-login'));
  setLesson(null);setGuidePage('compute');
 }
 function openMissingResourceTool(task:any,tool:string,temporaryStep?:string){
  const binding=taskWorkerSource(task)?.binding,chat=selectedConversationRef.current;
  if(binding?.kind!=='ssh'||!chat||chat.taskId!==task.id||chat.provider!==task.provider||chat.threadId!==task.threadId)return;
  const resource=managed.resources.find(row=>row.profileId===binding.profileId&&row.profileVersion===binding.profileVersion);
  setWorkflowToolQuestion(previous=>previous?.taskId===task.id?null:previous);
  const config=task.deployment?.config,step=temporaryStep&&task.roadmap?.steps.find((item:{id:string})=>item.id===temporaryStep);
  if(temporaryStep&&(!step||step.tool!==tool||!offersPostprocessor(task.roadmap,step)||config?.target!=='cluster'||!config.targetId))return;
  const temporary=step?{stepId:step.id,workerBinding:structuredClone(binding),clusterId:config.targetId,base:structuredClone(task.roadmap),
   description:[t('流程临时后处理工具'),task.id,step.id].join(' · ')}:undefined;
  setToolSetup({profileId:binding.profileId,profileVersion:binding.profileVersion,name:resource?.name||binding.profileId,
   missing:temporary?'private.workflow-'+crypto.randomUUID():tool,...temporary?{route:'custom',temporary}:{},taskId:task.id,conversationId:chat.id});
 }
 async function bindTemporaryTool(tool:string){
  const setup=toolSetup,temporary=setup?.temporary,chat=selectedConversationRef.current;
  if(!temporary||!setup.taskId||setup.conversationId!==chat?.id||chat?.taskId!==setup.taskId)throw Error(t('流程的计算目标已变化，请重新核对。'));
  const task=agentTasks.find(item=>item.id===setup.taskId),config=task?.deployment?.config,binding=taskWorkerSource(task)?.binding;
  if(config?.target!=='cluster'||config.targetId!==temporary.clusterId||binding?.kind!=='ssh'||
     isSshWorkerBinding(temporary.workerBinding)&&!sameSshWorkerData(temporary.workerBinding,binding)||
     binding?.profileId!==setup.profileId||binding?.profileVersion!==setup.profileVersion)throw Error(t('流程的计算目标已变化，请重新核对。'));
  await invoke('task.roadmap.edit',{taskId:setup.taskId,stepId:temporary.stepId,base:temporary.base,tool});
  await refresh();closeResourceTools(true);
 }
 function askAboutMissingWorkflowTool(task:any,tool?:string){
  const binding=taskWorkerSource(task)?.binding,chat=selectedConversationRef.current;
  if(binding?.kind!=='ssh'||!chat||chat.provider!==task.provider||chat.threadId!==task.threadId||chat.taskId!==task.id)return;
  if(!tool){setWorkflowToolQuestion(previous=>previous?.taskId===task.id?null:previous);return;}
  setWorkflowToolQuestion({id:crypto.randomUUID(),taskId:task.id,workflowRevision:toolQuestionRevision(task),provider:chat.provider,threadId:chat.threadId,profileId:binding.profileId,profileVersion:binding.profileVersion,tool});
  setAgentVisible(true);if(singlePanel)setPrimaryPanel('agent');
 }
 function closeResourceTools(activated=false){
  setToolSetup(null);
  if(activated&&toolSetup?.taskId&&toolSetup.conversationId===selectedConversationRef.current?.id){setToolSetupRevision(crypto.randomUUID());void refresh();}
 }
 function configureResourceToolTarget(){
  if(!toolSetup)return;
  const exact={profileId:toolSetup.profileId,profileVersion:toolSetup.profileVersion};
  setToolSetupReturn({owner:selectedConversationRef.current?.id,scope:resourceScopeRef.current,opener:document.activeElement as HTMLElement|null});
  setToolSetupTargetDefaults(old=>old?.profileId===exact.profileId&&old.profileVersion===exact.profileVersion?old:exact);
  void resourceWorkspaces.read(exact).then(value=>{
   if(mounted.current&&value.status==='confirmed'&&value.profileId===exact.profileId&&value.profileVersion===exact.profileVersion)setToolSetupTargetDefaults(old=>old?.profileId===exact.profileId&&old.profileVersion===exact.profileVersion?{...old,root:value.directories[0]}:old);
  }).catch(()=>{});
  configureTerminalSsh({...exact,section:'service'});
 }

 function discussResourceTool({route,tool,directory,candidate,target:queue,paidConditions,description,source,setupIds}:ResourceToolDiscussion){
  if(!toolSetup)return;
  const instructions={fresh:'Prepare a pinned acquisition and minimal test for a new tool.',existing:'Use discover_resource_tool_scripts for a read-only scan and representative-script review when the directory is supplied. I will choose the script.',custom:'Prepare a private manifest for my program with its source, environment, execution interface, input/output and minimal test.'};
  const zh={fresh:'为新工具准备指定版本的获取方案与最小测试。',existing:'在已知目录时用 discover_resource_tool_scripts 只读分类扫描已有脚本，由我核对并选择代表脚本。',custom:'为我的程序准备私有清单，涵盖来源、环境、运行接口、输入输出和最小测试。'};
  const target=`${toolSetup.name} · ssh:${toolSetup.profileId} · v${toolSetup.profileVersion}`;
  const queueDetails=queue&&{cluster_id:queue.cluster_id,environment_id:queue.environment_id,queue_target_id:queue.queue_target_id,queue:queue.queue,scheduler:queue.scheduler,usage_class:queue.usage_class,limits:queue.limits,account:queue.account};
  const details=JSON.stringify({tool,directory,candidate,queue:queueDetails,paid_conditions:paidConditions,description,source,...toolSetup.temporary?{manifest:{description:toolSetup.temporary.description},cluster_id:toolSetup.temporary.clusterId}:{}},null,2);
  const text=settings.language==='en'?`Use this exact compute resource: ${target}. ${instructions[route]} Read the resource tool setup guidance, use list_resource_tools for available targets, and save a reviewed draft through plan_resource_tool_setup for route ${route}. Show the draft in this conversation. When I ask to start, call start_resource_tool_setup with its exact revision and plan digest.\n${details}`:
   `使用这个计算资源 ${target}。${zh[route]}请读工具配置指导，用 list_resource_tools 核对可用的测试目标，再按 ${route} 路线用 plan_resource_tool_setup 保存待核对草稿。在本会话展示草稿，我要求开始时，用草稿的修订号和摘要调用 start_resource_tool_setup。\n${details}`;
  setToolSetupReview({...toolSetup,route,newPlanAfter:setupIds,conversationId:selectedConversationRef.current?.id,selectionSeq:conversationSelectionSeq.current,provider:agentProvider});
  closeResourceTools();askAgent(text,toolSetup.taskId,setupGuidance('cluster.resource-tools',t('配置资源工具')));
 }
 function acceptConversationWithToolPlan(value:Conversation|null,nonce?:string,sentText?:string){
  const previous=selectedConversationRef.current?.id;
   acceptAgentConversation(value,nonce);
   const pending=pendingMagusChat.current;
   if(value&&!previous&&selectedConversationRef.current?.id===value.id&&pending){
    pendingMagusChat.current=null;
    if(pending.sequence===conversationSelectionSeq.current&&pending.provider===value.provider&&sentText?.includes('```yaml magus-draft:'+pending.token+'\n'))movePendingMagusDraft(JSON.stringify([null]),JSON.stringify([value.id]),pending.token);
   }
  if(value)setToolSetupReview(previous=>previous&&!previous.conversationId&&previous.provider===value.provider&&previous.selectionSeq===conversationSelectionSeq.current?{...previous,conversationId:value.id}:previous);
 }
 async function openConsoleConversation(channel:ComputeConsoleChannel){
  const sequence=openSeq.current;
  try{
   const values=await invoke<Conversation[]>('conversation.list');
   if(!mounted.current||sequence!==openSeq.current)return;
   const chat=values.find(row=>row.id===channel.conversationId&&row.provider===channel.provider&&row.threadId===channel.threadId);
   if(!chat)throw Error(t('资源或会话已变化，请刷新后重试。'));
   await chooseConversation(chat);
  }catch(error){if(mounted.current&&sequence===openSeq.current)onError(error);}
 }
 function connectSavedSsh(profile:SshComputeProfile,options?:{plain?:boolean;operationId?:OperationId}){
  if(guideShowing){rememberCluster({profileId:profile.id,profileVersion:profile.version,name:profile.name},'ssh-login');setLesson({destination:'ssh-login'});}
  setGuideKind(undefined);setComputeChooser(null);setComputeChooserEdit(undefined);setPrimaryPanel('workspace');
  const connectionId=options?.plain?undefined:savedSshChoice(profile,computeResourceRef.current,managed.resources,managedPending).connectionId;
  setTerminalRequest({nonce:crypto.randomUUID(),kind:'ssh',mode:profile.mode,profileId:profile.id,version:profile.version,profileName:profile.name,
   ...(connectionId?{connectionId}:{}),connectionMode:options?.plain?'plain':'managed',operationId:options?.operationId??'compute.profile-connect'});
  showTerminal();
 }
 function configureTerminalSsh(ref?:{profileId:string;profileVersion:number;section?:'service'|'environment';requireConnectionChoice?:boolean},connectionId?:string,sessionId?:string){terminalSettingsTarget.current=null;setComputeChooserEdit(ref?{...ref,connectionId,sessionId,nonce:crypto.randomUUID()}:undefined);setComputeChooser('general');}
 function configureDockSsh(ref?:{profileId:string;profileVersion:number;section?:'service'|'environment'},connectionId?:string,sessionId?:string,mode:SharedTerminalRequest['mode']=terminalRequest?.mode||'interactive'){
  configureTerminalSsh(ref,connectionId,sessionId);
  terminalSettingsTarget.current=ref&&connectionId?{...ref,connectionId,sessionId,mode:mode||'interactive',requestNonce:terminalRequest?.nonce}:null;
 }
 function observeSavedSshProfile(profile:ComputeProfile,previousVersion:number){
  const edit=computeChooserEdit,origin=terminalSettingsTarget.current;
  if(profile.kind!=='ssh'||profile.version===previousVersion||edit?.profileId!==profile.id||edit.profileVersion!==previousVersion||
   !origin||!edit.connectionId||origin.connectionId!==edit.connectionId||origin.profileId!==profile.id||origin.profileVersion!==previousVersion)return;
  const {connectionId,sessionId}=origin;
  void sshConnections.state({connectionId}).then(value=>{
   if(!mounted.current||terminalSettingsTarget.current!==origin||value.connectionId!==connectionId||value.status!=='authenticated'||value.authentication!=='verified'||value.profileId!==profile.id||value.profileVersion!==profile.version)return;
   setTerminalRequest(current=>current?.nonce===origin.requestNonce?{nonce:crypto.randomUUID(),kind:'ssh',mode:origin.mode,connectionId,sessionId,
    profileId:profile.id,version:profile.version,profileName:profile.name,connectionMode:'managed',exact:true}:current);
  }).catch(onError);
 }
 function reviewHostedRecordService(ref:ResourceWorkspaceReference){
  setPrimaryPanel('workspace');
  setTerminalRequest({nonce:crypto.randomUUID(),kind:'ssh',mode:'interactive',profileId:ref.profileId,version:ref.profileVersion,
   connectionId:ref.connectionId,connectionMode:'managed',profileName:serviceChoices.find(row=>row.connectionId===ref.connectionId&&row.profileId===ref.profileId&&row.profileVersion===ref.profileVersion)?.name,exact:true,reviewServiceVersion:true});
  showTerminal();
 }
 function openCurrentServiceUpdate(expected:NonNullable<ReturnType<typeof selectedRecordScope>>){
  const observed=recordServiceRef.current,{connectionId,profileId,profileVersion}=expected.reference;
  if(observed.phase!=='ready'||observed.serviceVersion!=='different'||observed.scopeKey!==expected.key||recordScopeRef.current?.key!==expected.key)return;
  if(observed.release?.order==='remote_newer')return;
  if(observed.generation)reviewHostedRecordService(expected.reference);
  else configureTerminalSsh({profileId,profileVersion,section:'service'},connectionId);
 }
 async function openSshConfiguration(){setGuideKind(undefined);if(modal==='settings'){if(settingsSavingRef.current)return;closeSettings();}setComputeChooser(null);if(await go('ssh')&&guideShowing)setLesson({destination:'ssh-settings'});}
 function closeSettings(){if(settingsSavingRef.current)return;const backup=settingsBackup.current;settingsBackup.current=null;if(backup){setSettings(backup);setLanguage(backup.language||'zh-CN');}setModal('');}
 function openDeployment(taskId:string,fromRoadmap=false):Promise<void>{
  if(deploymentOpening.current?.taskId===taskId)return deploymentOpening.current.promise;
  setRoadmapSetup(fromRoadmap?{taskId,section:'deployment:'+taskId}:undefined);
  const sequence=++conversationSelectionSeq.current;beginWorkerGate();openSeq.current++;setPrimaryPanel('workspace');setAgentIntent(undefined);setSection('deployment:'+taskId);
  const promise=(async()=>{try{const value=await deploymentApi.open(taskId);if(sequence!==conversationSelectionSeq.current)return;const conversation=value.conversation;if(conversation.taskId!==taskId)throw Error(t('此流程的会话绑定已变化，请重新打开该流程。'));const changed=selectedConversationRef.current?.id!==conversation.id;if(changed){setSkill(undefined);conversationChanged(conversation);}if(conversation.projectId)setProjectId(conversation.projectId);rememberTask(value.task);setSection('deployment:'+taskId);if(!await observeWorker(taskId)||sequence!==conversationSelectionSeq.current)return;if(changed)setSessionSelection({nonce:crypto.randomUUID(),conversation});}catch(error){if(sequence===conversationSelectionSeq.current){setWorkerRestoring(false);operationFailed('deployment.open',error);}}})().finally(()=>{if(deploymentOpening.current?.promise===promise)deploymentOpening.current=null;});
  deploymentOpening.current={taskId,promise};return promise;
 }
 function applyConversationDeletion(value:{id:string;taskIds:string[]}){
  const deleted=new Set(value.taskIds);setConversations(old=>old.filter(c=>c.id!==value.id));setAgentTasks(old=>old.filter(t=>!deleted.has(t.id)));
  const pendingTasks=taskInventory.current.changes;
  if(pendingTasks)for(const id of deleted)pendingTasks.set(id,null);
  for(const id of deleted)clearTaskDrafts(id);
  const removed=(id:string)=>(id.startsWith('agent-task:')&&deleted.has(id.slice(11)))||(id.startsWith('deployment:')&&deleted.has(id.slice(11)));
  setSection(old=>removed(old)?'home':old);
  setAttentionTarget(old=>old&&old.provider+':'+old.threadId===value.id?undefined:old);
  setHistoryTarget(old=>old?.conversationId===value.id?undefined:old);
  setToolSetupReview(old=>old&&(old.conversationId===value.id||old.taskId&&deleted.has(old.taskId))?null:old);
  setWorkflowToolQuestion(old=>old&&(old.provider+':'+old.threadId===value.id||deleted.has(old.taskId))?null:old);
  setToolSetup(old=>old&&(old.conversationId===value.id||old.taskId&&deleted.has(old.taskId))?null:old);
  setRenameTarget(old=>old?.id===value.id?null:old);
  setDeleteTarget(old=>old?.id===value.id?null:old);
  if(pendingSshGuide.current&&(pendingSshGuide.current.conversationId===value.id||pendingSshGuide.current.taskId&&deleted.has(pendingSshGuide.current.taskId)))pendingSshGuide.current=null;
  setSshGuide(old=>old&&(old.conversationId===value.id||old.taskId&&deleted.has(old.taskId))?null:old);
  if(deploymentOpening.current&&deleted.has(deploymentOpening.current.taskId))deploymentOpening.current=null;
  if(selectedConversationRef.current?.id===value.id){captureComposerFocus();conversationSelectionSeq.current++;beginWorkerGate();setSkill(undefined);conversationChanged(null);setAgentIntent(undefined);setSessionSelection({nonce:crypto.randomUUID(),new:true,reconnect:false});void observeWorker();}
 }
 async function deleteConversation(){
  if(!deleteTarget||conversationDeletion.current||replying(deleteTarget))return;
  conversationDeletion.current=true;setDeleting(true);
  try{
   const result=await invoke<{id:string;taskIds:string[]}>('conversation.delete',{id:deleteTarget.id});
   applyConversationDeletion(result);setDeleteTarget(null);
  }catch(error){operationFailed('conversation.delete',error);}
  finally{conversationDeletion.current=false;setDeleting(false);}
 }
 function applyGroupDeletion(value:DeleteConversationGroupResult){
  setChatGroups(old=>old.filter(group=>group.id!==value.id));
  setCollapsedChatGroups(old=>old.filter(id=>id!==value.id));
  setChatGroupId(old=>old===value.id?null:old);
  setConversations(old=>old.map(row=>row.groupId===value.id?{...row,groupId:null}:row));
  const selected=selectedConversationRef.current;if(selected?.groupId===value.id)selectedConversationRef.current={...selected,groupId:null};
 }
 async function deleteConversationGroup(){
  if(!groupDeleteTarget||groupDeletion.current)return;
  const request:DeleteConversationGroupRequest={id:groupDeleteTarget.id};groupDeletion.current=true;setGroupDeleting(true);
  try{const value=await invoke<DeleteConversationGroupResult>('conversation.deleteGroup',request);if(value.id!==request.id)throw Error(t('分组删除结果未能确认，请重新读取分组列表。'));applyGroupDeletion(value);setGroupDeleteTarget(null);}catch(error){operationFailed('conversation.group-delete',error);}finally{groupDeletion.current=false;setGroupDeleting(false);}
 }
 async function organizeConversation(c:Conversation,pinned:boolean,targetGroupId?:string|null){
  const groupId=targetGroupId===undefined?c.groupId||null:targetGroupId;
  try{const value=await invoke<Conversation>('conversation.organize',{id:c.id,pinned,groupId});setConversations(old=>old.map(row=>row.id===value.id?value:row));if(selectedConversationRef.current?.id===value.id)setChatGroupId(groupId);}
  catch(error){operationFailed(targetGroupId===undefined?'conversation.pin':'conversation.move',error);}
 }
 function openChatGroup(fromSearch=false){
  setGroupName('');setChatGroupFromSearch(fromSearch);setModal('chat-project');
 }
 function closeChatGroup(){setModal(chatGroupFromSearch?'conversation-search':'');}
 function startGroupConversation(groupId:string|null,fromSearch=false){
  if(fromSearch)closeConversationSearch();
  setChatGroupId(groupId);void newConversation();
 }
 async function createChatGroup(){
  if(!groupName.trim()||busy)return;
  setBusy(true);
  try{
   const group=await invoke<{id:string;name:string}>('conversation.createGroup',{name:groupName.trim()});
   setChatGroups(old=>[...old,group]);
   if(!chatGroupFromSearch)setModal('');
   startGroupConversation(group.id,chatGroupFromSearch);
  }catch(error){operationFailed('conversation.group-create',error);}
  finally{setBusy(false);}
 }
 const rowActions:ConversationRowActions={
  open(conversation){if(modal==='conversation-search')closeConversationSearch();void chooseConversation(conversation);},
  attention:value=>void openConversationAttention(value),archive:conversation=>void archiveConversation(conversation),
  organize:(conversation,pinned,groupId)=>void organizeConversation(conversation,pinned,groupId),
  rename(conversation){setRenameTarget(conversation);setConversationName(conversation.name);},
  remove:setDeleteTarget,
 };
 const conversationRowActions=useRef(rowActions);
 useLayoutEffect(()=>{
  // Reused rows still dispatch through the handlers from the latest committed view.
  conversationRowActions.current=rowActions;
 });
 function conversationRow(c:Conversation){
  const activity=managed.conversations.find(item=>item.threadId===c.threadId&&item.provider===c.provider);
  return <ConversationRow key={c.id} conversation={c} groups={chatGroups} activity={activity} attention={activityByConversation.get(c.id)}
   pending={managedPending} selected={selectedConversationId===c.id} deletion={deletionControls} historyEnabled={historyEnabled}
   motion={settings.resourceBadgeMotion} language={conversationLanguage} actions={conversationRowActions}/>;
 }
 async function reviewWorkflow(task:any){if(replying(task))return;const seq=++conversationSelectionSeq.current;beginWorkerGate();setAgentIntent(undefined);try{await settingsReady.current;if(seq!==conversationSelectionSeq.current)return;const conversation=await invoke<Conversation>('conversation.select',{id:task.provider+':'+task.threadId});if(seq!==conversationSelectionSeq.current)return;const changed=selectedConversationRef.current?.id!==conversation.id;if(changed){setSkill(undefined);conversationChanged(conversation);if(conversation.projectId)setProjectId(conversation.projectId);}if(!await observeWorker(conversation.taskId)||seq!==conversationSelectionSeq.current)return;if(changed){setSessionSelection({nonce:crypto.randomUUID(),conversation});setSection(conversation.taskId?'agent-task:'+conversation.taskId:'home');}setAgentVisible(true);setAgentIntent({id:crypto.randomUUID(),autoSend:true,reviewMode:true,threadId:task.threadId,provider:task.provider,taskId:task.id,text:t('复核当前计算流程 {id} 的手工参数与文件。请直接读取本轮提供的最新流程，检查科学条件和执行所需输入，更新同一流程并准备匹配当前参数的实际模块草稿。不要执行计算；请明确指出仍缺的信息。').replace('{id}',task.id)});}catch(e){onError(e);}}
 const customCvInvoke:CustomCvInvoke=(method,request)=>invoke(method,request);
 const importCompositionAsset=(request:{taskId:string})=>invoke<CompositionAssetImportResult>('task.pygas.importAsset',request);
 async function discussCustomCv(request:{taskId:string;reason:'formula'|'stable_phase';includePrivate:boolean;entryId?:string}){
  const task=agentTasks.find(value=>value.id===request.taskId);if(replying(task))return;if(!task?.threadId)return onError(new Error('请先选择此流程绑定的会话'));
  const seq=++conversationSelectionSeq.current;beginWorkerGate();setAgentIntent(undefined);
  try{await settingsReady.current;if(seq!==conversationSelectionSeq.current)return;const conversation=await invoke<Conversation>('conversation.select',{id:task.provider+':'+task.threadId});if(seq!==conversationSelectionSeq.current||conversation.taskId!==task.id)return;
   const changed=selectedConversationRef.current?.id!==conversation.id;if(changed){setSkill(undefined);conversationChanged(conversation);if(conversation.projectId)setProjectId(conversation.projectId);}if(!await observeWorker(conversation.taskId)||seq!==conversationSelectionSeq.current)return;if(changed)setSessionSelection({nonce:crypto.randomUUID(),conversation});
   setSection('agent-task:'+task.id);setAgentVisible(true);
   const text=request.reason==='stable_phase'?t('请在当前流程中讨论这个 CV 的物理适用性，以及如何选择稳态相或独立参考验证。区分公式数值一致性、物理判别力和实际引擎验证；先给我可审阅方案，不执行计算。'):t('请先查当前 pyGAS CV/Bias 类库和可核对的官方示例，优先用已有组合表达我的需求。确实缺少等价定义时，先讨论并展示公式、符号、单位、定义域、奇点和参数，再保存到本会话的自定义 CV 草稿供我审阅；不要直接生成代码或执行。');
   setAgentIntent({id:crypto.randomUUID(),threadId:task.threadId,provider:task.provider,taskId:task.id,text:text+(request.includePrivate?t(' 已共享的私有定义请按页面中明确选择的本服务商共享范围读取。'):t(' 私有库内容尚未授权共享时不要读取或附加正文。'))});
  }catch(error){onError(error);}
 }
 async function openDiagnosticRepair(record:UiDiagnostic,surface='global-diagnostic'){
  const active=selectedConversationRef.current;
  const targetTaskId=active?.taskId??null;
  const targetProvider=active?.provider??settings.agentProvider;
  const targetThreadId=active?.threadId??null;
  const evidence=generalDiagnosticEvidence(record,surface);
  let diagnosticAttachment:AgentIntent['diagnosticAttachment']|undefined;
  let promptText=generalDiagnosticAttachmentPrompt(record,null);
  try{
   const created=await invoke<{diagnostic_id?:string}>('diagnostics.create',{operationRef:record.operationReference??null,surface,summary:record.raw.slice(0,240),details:evidence,scope:{provider:targetProvider,threadId:targetThreadId,taskId:targetTaskId}});
   if(!mounted.current)return;
   if(created?.diagnostic_id){
    promptText=generalDiagnosticAttachmentPrompt(record,created.diagnostic_id);
    diagnosticAttachment={diagnosticId:created.diagnostic_id,operationRef:record.operationReference??null,summary:record.raw.slice(0,160),surface};
   }
  }catch{/* Keep concise diagnostic prompt if attachment creation is unavailable. */}
  setAgentVisible(true);
  setPrimaryPanel('agent');
  setAgentIntent({id:crypto.randomUUID(),provider:targetProvider,threadId:targetThreadId,...(targetTaskId?{taskId:targetTaskId}:{}),text:promptText,diagnosticAttachment});
 }
 async function openWorkflowDiscussion({taskId,provider,threadId,text,skill,evidence,operationRef,summary}:DiagnosticRepairRequest & Pick<AgentIntent,'skill'>){
  const task=agentTasks.find(value=>value.id===taskId);
  if(!task||task.provider!==provider||task.threadId!==threadId)return;
  const id=provider+':'+threadId,seq=++conversationSelectionSeq.current;
  const current=()=>seq===conversationSelectionSeq.current&&mounted.current;
  setAgentIntent(undefined);
  try{
   await settingsReady.current;
   if(!current())return;
   const conversation=await invoke<Conversation>('conversation.select',{id});
   if(!current())return;
   if(conversation.id!==id||conversation.provider!==provider||conversation.threadId!==threadId||conversation.taskId!==taskId)throw Error(t('此流程的会话绑定已变化，请重新打开该流程。'));
   let promptText=text;
   let diagnosticAttachment:AgentIntent['diagnosticAttachment']|undefined;
   if(evidence){
    try{
     const created=await invoke<{diagnostic_id?:string}>('diagnostics.create',{operationRef:operationRef??null,surface:'workflow-deployment',summary:summary||'Workflow diagnostic',details:evidence,scope:{provider,threadId,taskId}});
     if(!current())return;
     if(created?.diagnostic_id){
      promptText=diagnosticAttachmentPrompt({operationReference:operationRef,context:{operation:evidence?.diagnostic?.context?.operation},resolution:evidence?.diagnostic?.resolution},task,created.diagnostic_id);
      diagnosticAttachment={diagnosticId:created.diagnostic_id,operationRef:operationRef??null,summary:summary||'Workflow diagnostic',surface:'workflow-deployment'};
     }
    }catch{/* Keep bounded inline diagnostic draft if attachment creation is unavailable. */}
   }
   if(selectedConversationRef.current?.id!==conversation.id){
    beginWorkerGate();
    setSkill(undefined);
    conversationChanged(conversation);
    setProjectId(conversation.projectId||'');
    setSessionSelection({nonce:crypto.randomUUID(),conversation});
    void observeWorker(conversation.taskId);
   }
   setAgentVisible(true);
   setPrimaryPanel('agent');
   setAgentIntent({id:crypto.randomUUID(),taskId,provider,threadId,text:promptText,skill,diagnosticAttachment});
  }catch(error){if(current())onError(error);}
 }
 function openAgentDraft(intent:Omit<AgentIntent,'id'>){
  setPrimaryPanel('agent');setAgentVisible(true);setAgentIntent({...intent,id:crypto.randomUUID()});
 }
 function setupGuidance(functionId:string,name:string):NonNullable<AgentIntent['skill']>{
  return {attachmentId:crypto.randomUUID(),name,functionId,fromDraft:true};
 }
 function askAgent(text:string,taskId?:string,skill?:AgentIntent['skill']){
  if(taskId){
   const task=agentTasks.find(value=>value.id===taskId);
   if(!task?.provider||!task.threadId)return onError(new Error(t('此流程的会话绑定已变化，请重新打开该流程。')));
   void openWorkflowDiscussion({taskId,provider:task.provider,threadId:task.threadId,text,skill});
   return;
  }
  const conversation=selectedConversationRef.current;
  openAgentDraft(skill?{text,provider:conversation?.provider??agentProvider,threadId:conversation?.threadId??null,skill}:{text});
 }
 async function openAgentMagusYaml(token:string,text:string){
   const scope=magusScope,owner=selectedConversationRef.current?.id,source=magusAgentDraft(scope,token);if(!source)return;
   if((source.draft.editing??source.draft.text).trim()&&!await confirm({title:magusText('author.agentOpen'),target:'MAGUS',consequence:magusText('author.agentReplace'),confirmLabel:magusText('author.agentOpen')}))return;
   if(owner!==selectedConversationRef.current?.id||magusAgentDraft(scope,token)?.draft!==source.draft)return;
   if(adoptMagusAgentYaml(scope,token,text)){setSection('tool:magus');setPrimaryPanel('workspace');}else onError(Error(magusText('author.agentInvalid')));
  }
  function helpWithSshServiceEnvironment(profile:SshEnvironmentHelpTarget){
  if(guidePage){rememberCluster({profileId:profile.id,profileVersion:profile.version,name:profile.name},'ssh-service');setLesson({destination:'ssh-service'});}
  setComputeChooser(null);
  const text=settings.language==='en'?
   `Please use "${profile.name}" to inspect its AIMatterLab SSH job-service environment. The saved profile ID is ${profile.id}, version ${profile.version}${profile.connectionId?`, and the open connection is ${profile.connectionId}`:''}. Read cluster.connection-setup and environment.probe. Check the exact connection with list_compute_resources and use one selector with acquire_compute_resource. If there is already a manual share, use the terminal only when it matches this connection. Reuse this authenticated connection to inspect a Conda, venv or module environment and verify Python and sqlite3. Report the interpreter path and required activation commands for me to save. If the resource or permission is unavailable, report its actual state. Do not start another SSH login, handle credentials, install software, change project permissions or submit jobs. Claim service readiness only with a verified receipt.`:
   `请使用「${profile.name}」检查 AIMatterLab 的 SSH 作业服务环境。保存的配置 ID 为 ${profile.id}，版本 ${profile.version}${profile.connectionId?`，原连接为 ${profile.connectionId}`:''}。读取 cluster.connection-setup 和 environment.probe。用 list_compute_resources 核对原连接，再用一个选择参数调用 acquire_compute_resource。已有人工共享时，请核对共享终端与原连接相符后使用。复用这条已认证连接查找已有 Conda、venv 或 module 环境，核对 Python 和 sqlite3，给出解释器路径和所需激活命令，由我保存。资源或权限不可用时，报告实际状态。不要新建 SSH 登录、代输认证信息、安装软件、更改项目授权或提交作业。拿到服务核验回执后才能报告服务就绪。`;
  askAgent(text,undefined,setupGuidance('cluster.connection-setup',t('集群连接与环境配置')));
 }
 function moveHandoffLesson(stage:HandoffLessonStage,profile:SshEnvironmentHelpTarget){
  if(!guidePage||!lesson||!['ssh-login','ssh-workspace','ssh-service-observe'].includes(lesson.destination))return;
  if(clusterGuide?.profileId!==profile.id||clusterGuide.profileVersion!==profile.version)return;
  rememberCluster({profileId:profile.id,profileVersion:profile.version,name:profile.name},stage==='ssh-service-observe'?'ssh-service':'ssh-login');
  setLesson({destination:stage});
 }
 const entityMissing=section==='roadmap-history-run'?false:section.startsWith('deployment:')?!agentTasks.some(t=>t.id===section.slice(11)):section.startsWith('agent-task:')?!agentTasks.some(k=>k.id===section.slice(11)):section.startsWith('plan:')?!plans.some(p=>p.id===section.slice(5)&&tasks.some(k=>k.id===p.taskId)):section.startsWith('workflow:')?!tasks.some(k=>k.id===section.slice(9)):section.startsWith('tool:')?!tools.some(k=>k.id===section.slice(5)):section.startsWith('task:')?false:section.startsWith('cluster-run:')?false:!(sections.some(s=>s[0]===section)||section==='editor');
 function jobConversationLink(location:Job['location'],id:string){
  if(pinned?.record?.migration_origin)return null;
  const observed=recordObservations[location];
  if(!observed.loaded||observed.sourceChanged||pinned&&observed.sourceId!==pinned.sourceId)return null;
  const run=(location==='cluster'?visibleClusterRuns:visibleRuns).find(row=>row.id===id)??{id};
  const conversation=boundJobConversation({location,run},agentTasks,conversations,observed.sourceId,managedPending?undefined:managed.runConversations);
  return conversation?<Button data-testid="detail-origin-conversation" onClick={()=>{if(currentRunAction())void chooseConversation(conversation);}}><MessageSquare size={15}/>{t('返回会话')} · {conversation.name}</Button>:null;
 }
 const retainedTask=agentTasks.find(task=>task.id===selectedConversationRef.current?.taskId);
 const selectedRecordsReady=!!selectedRecords&&recordService.phase==='ready'&&recordService.scopeKey===selectedRecords.key;
 const failure=scopedRecords?recordService.diagnostic:undefined;
 const recordDiagnostic=failure?`${t(recordDiagnosticMessage(failure.code,managedPending?undefined:hostedRecordService,recordService.phase))} [${failure.reference}]`:undefined;
 const recordsConnected=selectedRecords?selectedRecordsReady:worker&&!disconnected;
 const recordsExecutionAllowed=worker&&!disconnected&&(!selectedRecords||selectedRecords.workerFallback&&selectedRecordsReady&&recordService.sourceId===workerSourceId);
 const displayedServiceVersion=selectedRecords?recordService.serviceVersion||'unconfirmed':serviceVersion;
 const remoteServiceNewer=selectedRecordsReady&&recordService.release?.order==='remote_newer';
 function canOpenRecord(location:Job['location']){
  const observed=recordObservations[location];
  if(!recordsConnected||!observed.loaded||observed.sourceChanged)return false;
  return selectedRecords?observed.sourceId===recordService.sourceId:observed.workerEpoch===workerHydrationEpoch.current&&
    (observed.sourceId??null)===verifiedExecutionSource.current;
 }
 const {sourceId:managedRecordSource,generation:managedRecordGeneration}=recordService;
 const readManagedRun:ManagedRunReader|undefined=selectedRecords&&scopedRecords&&managedRecordSource&&managedRecordGeneration?
  operation=>{
   const epoch=historyEpoch.current,navigation=openSeq.current;
   return readManagedRunFor(selectedRecords,managedRecordSource,managedRecordGeneration,operation,
    ()=>runAction.current()&&workspaceVisibleRef.current&&epoch===historyEpoch.current&&navigation===openSeq.current);
  }:undefined;
 const original=pinned?.task?workflowRunOrigin(retainedTask,selectedConversationRef.current,pinned.originalId,pinned.location):undefined;
 const ownsPinned=!!pinned&&ownsOriginalRunView(pinned);
 const pinnedTransport=!!pinned&&pinned.scopeKey===selectedRecords?.key&&
  (selectedRecords?scopedRecords&&pinned.sourceId===managedRecordSource&&pinned.generation===managedRecordGeneration&&!recordService.sourceChanged:
   pinned.sourceId===verifiedExecutionSource.current);
 const pinnedRecord=ownsPinned&&pinnedTransport?pinned?.record:undefined;
 const pinnedReady=!!pinnedRecord&&!!pinned&&(!selectedRecords||selectedRecordsReady)&&
  (!!pinned.generation||worker&&!disconnected&&verifiedExecutionSource.current===pinned.sourceId);
 const pinnedReadOnly=!!pinned&&(!pinnedReady||pinned.readOnly||!recordsExecutionAllowed||pinned.location==='local'&&recordObservations.local.stale);
 const readyOriginalRun=useRef<OriginalRunView|undefined>(undefined);readyOriginalRun.current=pinnedReady?pinned:undefined;

 const pinnedKey=pinned&&JSON.stringify([pinned.location,pinned.id,pinned.projectId,pinned.sourceId,pinned.scopeKey,pinned.generation,pinned.selection,pinned.owner,pinned.task?.stamp,pinned.navigation]);
 const readPinnedRun:ManagedRunReader|undefined=pinned?.record?operation=>readOriginalRunRecord(pinned,operation):undefined;
 const workspaceVisibleRef=useRef(false);
 // ClusterRunPage scopes writable child revisions to the same expectedSourceId;
 // this reader is for the original record and its read-only projections.
 const localRecordRetained=!pinned&&!!selectedRecords&&recordDetailReceipt?.id===section.slice(5)&&recordDetailReceipt.sourceId===recordService.sourceId&&
  recordDetailReceipt.scopeKey===selectedRecords.key&&recordDetailReceipt.generation===recordService.generation&&!recordObservations.local.sourceChanged;
 const runSourceReady=pinned?pinnedReady:selectedRecords?canOpenRecord('local')&&(!recordObservations.local.stale||localRecordRetained):
  worker&&!disconnected&&recordObservations.local.loaded&&!recordObservations.local.stale&&runSourceEpoch===workerHydrationEpoch.current;
 const pinnedLocal=pinnedRecord&&!('kind' in pinnedRecord)?pinnedRecord:undefined;
 const latestPinnedLocal=pinnedLocal&&pinned&&recordObservations.local.sourceId===pinned.sourceId&&visibleRuns.find(row=>matchingJob(row,pinned.id,'local',pinned.projectId)&&
  row.directory===pinnedLocal.directory&&row.environment_id===pinnedLocal.environment_id&&archiveIdentity(row.migration_origin)===archiveIdentity(pinnedLocal.migration_origin));
 const openRunRecord=section.startsWith('task:')?(pinned?latestPinnedLocal||pinnedLocal:
  runSourceReady||localRecordRetained?visibleRuns.find(run=>run.id===section.slice(5)):undefined):undefined;
 const localWorkflowSource=pinned?(pinnedReady?pinned.sourceId:undefined):localRecordRetained?recordDetailReceipt?.sourceId:recordObservations.local.sourceId;
 const localWorkflowGeneration=pinned?pinned.generation:selectedRecords?managedRecordGeneration:undefined;
 const localWorkflowOrigin=localWorkflowSource?{sourceId:localWorkflowSource,...localWorkflowGeneration?{generation:localWorkflowGeneration}:{}}:undefined;
 const clusterSettingsSource=workerSourceId||verifiedExecutionSource.current||'';
 const clusterRecordSource=pinned?.sourceId??(selectedRecords?recordObservations.cluster.sourceId:clusterSettingsSource);
 const clusterSourceReady=pinned?pinnedReady:canOpenRecord('cluster');
 const clusterRecordRetained=pinned?!!pinnedRecord:!!clusterRecordSource&&recordObservations.cluster.loaded&&!recordObservations.cluster.sourceChanged&&
  recordObservations.cluster.sourceId===clusterRecordSource&&clusterRecordSource===(selectedRecords?verifiedRecordSource.current:verifiedExecutionSource.current);
 // Opening the recovery view did not read a job. Recheck only when its own index
 // can actually be read, and never try another service for this automatic step.
 useEffect(()=>{
  if(!pinned||!ownsPinned||!original||pinned.record||original.retired||!canOpenRecord(pinned.location)||
     recordObservations[pinned.location].sourceId!==pinned.sourceId)return;
  const index=pinned.location==='cluster'?visibleClusterRuns:visibleRuns;
  if(!index.some(row=>matchingJob(row,pinned.id,pinned.location,pinned.projectId)&&!row.migration_origin))return;
  void openWorkflowRun(pinned.originalId,pinned.location,retainedTask);
 },[pinned,ownsPinned,original?.stamp,recordObservations,recordService.phase,managedRecordGeneration,worker,disconnected]);
 function restoreOriginalRun(task:any,id:string,location:Job['location']){
  const expected=workflowRunOrigin(task,selectedConversationRef.current,id,location),action=originalRunAction(),view=originalRunViewRef.current,scope=liveWorkflowHistoryScope.current,epoch=historyEpoch.current;
  if(!expected||expected.retired)return;
  return ()=>{
   if(!action.current()||!workspaceVisibleRef.current||epoch!==historyEpoch.current||scope!==liveWorkflowHistoryScope.current||view!==originalRunViewRef.current||
      (view&&readyOriginalRun.current===view)||workflowRunOrigin(liveAgentTasks.current.find(row=>row.id===expected.taskId),selectedConversationRef.current,id,location)?.stamp!==expected.stamp)return;
   const {profileId,profileVersion}=expected.binding;
   setWorkerNotice('请恢复此流程原有的 SSH 连接，登录后接入作业服务。');
   // The recovery view does not prove that an existing login is the original service.
   configureTerminalSsh({profileId,profileVersion,section:'service',requireConnectionChoice:true});
  };
 }
 const runAction=originalRunAction(),runActionEpoch=historyEpoch.current,detailScope=workflowHistoryScope;
 const pinnedViewIsCurrent=()=>pinned?ownsOriginalRunView(pinned):!originalRunViewRef.current;
 const currentRunAction=()=>runAction.current()&&runActionEpoch===historyEpoch.current&&liveWorkflowHistoryScope.current===detailScope;
 const workflowDetail=section.startsWith('task:')||section.startsWith('cluster-run:');
 function openVisibleWorkflow(value:ToolWorkflowRunLookup){
  if(!currentRunAction())return;
  if(!workspaceVisibleRef.current||workflowDetail&&!pinnedViewIsCurrent())return;
  if(workflowDetail&&pinned&&(readyOriginalRun.current!==pinned||pinned.record?.migration_origin||
     value.origin.sourceId!==pinned.sourceId||value.origin.generation!==pinned.generation))return;
  void openToolWorkflow(value);
 }
 function runRecordConnection(source:{runId:string}){
  if(!currentRunAction()||!workspaceVisibleRef.current||recordScopeRef.current?.key!==selectedRecords?.key||!pinnedViewIsCurrent())return;
  if(pinned&&(readyOriginalRun.current!==pinned||pinned.record?.migration_origin))return;
  if(selectedRecords){
   const live=recordServiceRef.current;
   if(live.phase!=='ready'||live.generation!==managedRecordGeneration||live.sourceId!==clusterRecordSource)return;
   if(managedRecordGeneration&&(pinned?pinnedReadOnly:!recordsExecutionAllowed)){reviewHostedRecordService(selectedRecords.reference);return;}
  }
  if(pinned?.task&&source.runId===pinned.id){openOriginalConnection({...source,taskId:pinned.task.taskId});return;}
  const owner=selectedConversationRef.current;
  const proof=!pinned&&workflowRunOrigin(liveAgentTasks.current.find(row=>row.id===owner?.taskId),owner,source.runId,'cluster');
  const indexed=visibleClusterRuns.find(row=>row.id===source.runId);
  openOriginalConnection(source,!proof||proof.sourceId!==clusterRecordSource||indexed?.project_id!==proof.projectId||!!indexed?.migration_origin);
 }
 const statusKnown=canOpenRecord('local')&&canOpenRecord('cluster')&&!recordObservations.local.stale&&!recordObservations.cluster.stale;
 const conversationWorkspace=section==='home'||section.startsWith('agent-task:')||section.startsWith('deployment:');
 const sidebarExpanded=sidebarVisible&&windowWidth>=1180;
 const availableWidth=windowWidth-(sidebarExpanded?sidebarWidth+7:compactRailWidth);
 const layoutKey=conversationWorkspace?'agentLayout':'overviewAgentLayout';
 const centerLayout=settings[layoutKey]==='center';
 const offerCompactPanes=windowWidth<=1024&&availableWidth>=620;
 const singlePanel=availableWidth<620||offerCompactPanes&&compactPane;
 const paneMax=Math.max(260,conversationWorkspace||centerLayout?availableWidth-290:Math.min(600,Math.floor(availableWidth*.45)));
 const savedPaneWidth=conversationWorkspace?agentWidth:overviewAgentWidth;
 const defaultPaneWidth=centerLayout?Math.round(availableWidth*.60):340;
 const displayAgentWidth=Math.min(paneMax,Math.max(260,savedPaneWidth||defaultPaneWidth));
 const agentPanelVisible=agentVisible&&(!singlePanel||primaryPanel==='agent');
 const workspacePanelVisible=!agentVisible||!singlePanel||primaryPanel==='workspace';workspaceVisibleRef.current=workspacePanelVisible;
 const terminalPanelVisible=bottomExpanded&&workspacePanelVisible;
 useEffect(()=>{if(terminalPanelVisible)setTerminalMounted(true);},[terminalPanelVisible]);
 const recordSurfaceVisible=workspacePanelVisible&&(section==='home'||section==='runs'||section.startsWith('task:')||
  section.startsWith('cluster-run:'));
 useEffect(()=>{
  if(!selectedRecords||!recordSurfaceVisible)return;
  const refreshVisible=()=>{if(document.visibilityState!=='hidden')void refreshSelectedRecords();};
  refreshVisible();
  const timer=setInterval(refreshVisible,10000);
  window.addEventListener('focus',refreshVisible);
  document.addEventListener('visibilitychange',refreshVisible);
  return()=>{clearInterval(timer);window.removeEventListener('focus',refreshVisible);document.removeEventListener('visibilitychange',refreshVisible);};
 },[selectedRecords?.key,recordSurfaceVisible,section]);
 // A saved run or service keeps its exact selection. Describe newly hosted
 // connections separately without rebinding the old run to another SSH instance.
 const showHosted=computeResource?.kind==='ssh-connection'
  ?computeResource.status!=='selected'||computeResource.alive!==true
  :!isSshResource(computeResource)&&(!worker||disconnected);
 const hostedResources=showHosted?managed.resources.filter(row=>row.kind==='ssh'&&row.connectionId):[];
 const hostedSummary=hostedSshSummary(hostedResources,managedPending)||(managedPending&&showHosted&&!isSshResource(computeResource)?t('托管资源状态待核对'):'');
 const resourceOnline=hostedResources.length?!managedPending&&hostedResources.some(row=>!row.verificationPending):isSshResource(computeResource)?computeResource.alive===true:statusKnown;
 const homeVisible=section==='home'&&workspacePanelVisible;
 const homeSshService=computeResource?.kind==='ssh-connection'&&computeResource.status==='selected'&&computeResource.authentication==='verified'&&
  computeResource.profileId&&computeResource.profileVersion&&computeResource.connectionId&&(!flowWorker||flowWorker.kind==='ssh'&&
   flowWorker.profileId===computeResource.profileId&&flowWorker.profileVersion===computeResource.profileVersion)
  ?{profileId:computeResource.profileId,profileVersion:computeResource.profileVersion,connectionId:computeResource.connectionId}:null;
 const homeDeployment=retainedTask?.deployment?.config;
 const homeQueueTarget=worker&&!disconnected&&workerSourceId&&retainedTask?.workerSourceId===workerSourceId&&
  homeDeployment?.target==='cluster'&&homeDeployment.targetId;
 const destination=primaryDestination(section);
 function newConversationEntry(compact:boolean){
  return <Tooltip asChild placement={compact?'right':'vertical'} content={t('新对话')+' · '+shortcutLabel('conversation')}>
   <button type="button" data-control={compact?'icon':'secondary'} className="sidebar-new-conversation" data-testid="new-conversation" aria-label={t('新对话')} aria-keyshortcuts="Control+N" onClick={()=>newConversation()}>
    <Plus size={18} aria-hidden="true"/>{!compact&&<span>{t('新对话')}</span>}
   </button>
  </Tooltip>;
 }
 function conversationSearchEntry(compact:boolean){
  const shortcut=compact&&windowWidth<1180;
  return <Tooltip asChild placement={compact?'right':'vertical'} content={t('搜索会话')+(shortcut?' · '+shortcutLabel('sidebar'):'')}>
   <button type="button" data-control={compact?'icon':'secondary'} className="sidebar-conversation-search" data-testid="open-conversation-search" aria-label={t('搜索会话')} aria-haspopup="dialog" aria-keyshortcuts={shortcut?'Control+B':undefined} onClick={openConversationSearch}>
    <Search size={17} aria-hidden="true"/>{!compact&&<span>{t('搜索会话')}</span>}
   </button>
  </Tooltip>;
 }
 function navigationEntries(placement:'sidebar'|'rail'){
  const compact=placement==='rail';
  return mainDestinations.map(([id,label,Icon])=>{
   const overridden=customOverrides.has(`builtin.${placement}.${id}`);
   if(overridden&&id!=='compute-resources')return null;
   // The canonical connection chooser stays reachable even if the page link is customized.
   const entry=overridden?null:<button type="button" data-control="navigation" data-testid={'navigate-'+id} aria-label={t(label)} aria-current={destination===id?'page':undefined} onClick={()=>id==='compute-resources'?openComputeConsole():go(id)}>
    <Icon size={compact?20:18} aria-hidden="true"/>{!compact&&<span>{t(label)}</span>}
   </button>;
   const link=compact&&entry?<Tooltip asChild placement="right" content={t(label)}>{entry}</Tooltip>:entry;
   return id==='compute-resources'?<div key={id} className="compute-navigation-entry">
    {link}
    <Tooltip asChild placement={compact?'right':'vertical'} content={t('连接计算资源')}>
     <button type="button" data-control="icon" className="compute-navigation-plug" data-testid="unified-compute-entry" aria-label={t('连接计算资源')} aria-haspopup="dialog" onClick={openComputeResources}><PlugZap size={16} aria-hidden="true"/></button>
    </Tooltip>
   </div>:<div key={id} className="navigation-entry">{link}</div>;
  });
 }
 function onTerminalError(error:unknown) {
  if(terminalPanelVisible&&error instanceof Error&&'presentation' in error&&error.presentation==='inline')return;
  onError(error);
 }
 const needsPanelSelection=singlePanel||offerCompactPanes;
 const closePalette=()=>{setCommand(false);setPaletteSearch('');};
 const commandQuery=paletteSearch.trim().toLocaleLowerCase();
 const matchesCommand=(...labels:string[])=>labels.some(label=>label.toLocaleLowerCase().includes(commandQuery));
 const projectNames=new Map(projects.map(project=>[project.id,project.name] as const));
 const conversationMatchesQuery=(conversation:Conversation,query:string)=>conversationMatches(conversation,query,conversation.projectId?projectNames.get(conversation.projectId):undefined);
 const paletteBlocked=deleting||renaming||busy||imageSaving||!!modal||!!deleteTarget||!!renameTarget||!!groupDeleteTarget;
 function openCommandPalette(){
  if(settingsSavingRef.current||imageSaving)return;
  if(modal==='settings')closeSettings();
  setPaletteSearch('');setCommand(true);
 }
 const hasOpenDialog=()=>!!document.querySelector('[role="dialog"]:not(dialog:not([open]))');
 const customActions=fsmActions(customFsmSnapshot);
 const customOverrides=new Set(customActions.buttons.map(button=>button.id));
 const customNodeId=customFsmTrail.at(-1);
 const customNode=customFsmSnapshot?.nodes.find(node=>node.id===customNodeId);
 const fsmUpgradePending=customFsmSnapshot?.previousBaseRevision!==null&&customFsmSnapshot?.previousBaseRevision!==undefined&&
  customFsmSnapshot.previousBaseRevision!==customFsmSnapshot.baseRevision&&
  (customFsmSnapshot.buttons.length+customFsmSnapshot.nodes.length+customFsmSnapshot.edges.length)>0;
 const fsmUpgradeKey=fsmUpgradePending?`${customFsmSnapshot.previousBaseRevision}:${customFsmSnapshot.baseRevision}`:'';
 useEffect(()=>{
  if(!fsmUpgradeKey){if(modal==='custom-fsm-upgrade')setModal('');return;}
  if(!settingsKnown.current||guideShowing||modal||command||computeChooser||sshGuide||toolSetup||hasOpenDialog()||promptedFsmVersions.current.has(fsmUpgradeKey))return;
  promptedFsmVersions.current.add(fsmUpgradeKey);setModal('custom-fsm-upgrade');
 },[fsmUpgradeKey,settings,guideShowing,modal,command,computeChooser,sshGuide,toolSetup,deleteTarget,renameTarget]);
 useEffect(()=>{
  if(modal!=='custom-fsm'||!customFsmSnapshot||customNode)return;
  const retained=customFsmTrail.filter(id=>customFsmSnapshot.nodes.some(node=>node.id===id));
  setCustomFsmTrail(retained);
  if(!retained.length)setModal('');
 },[modal,customFsmSnapshot,customNode,customFsmTrail]);

 function closeCustomFsm(){setCustomFsmTrail([]);setModal('');}
 function leaveCustomFsmOrigin(){
  if(modal==='settings')closeSettings();
  else if(modal==='custom-fsm')closeCustomFsm();
  else if(modal==='conversation-search')closeConversationSearch();
  else if(modal)setModal('');
  if(command)closePalette();
  if(computeChooser){setComputeChooser(null);setComputeChooserEdit(undefined);setGuideKind(undefined);}
 }
 async function openCustomFsmDraft(prompt:string){
  if(sessionSelection?.pending)throw Error(t('请等待当前会话切换完成。'));
  if(selectedConversationRef.current?.taskId)return !!await newConversation(false,prompt);
  const conversation=selectedConversationRef.current;
  setPlanningMode(false);
  openAgentDraft({text:prompt,provider:conversation?.provider??agentProvider,threadId:conversation?.threadId??null});
  return true;
 }
 async function requestCustomFsmRepair(){
  const prompt=settings.language==='en'?
   'Merge my custom interface settings into the current application version and repair broken buttons and connections. Keep my unaffected settings. If several replacements are plausible and my intent is unclear, ask me to choose. Acknowledge this version after the merge is complete and report what you changed.':
   '请把我的自定义界面设置合并到当前软件版本，修复失效的按钮和连线，保留未受影响的个人设置。如果有多个合理的替代选项且原意不明确，请让我选择。合并完成后确认当前版本，并告诉我改了哪些配置。';
  try{if(await openCustomFsmDraft(prompt))leaveCustomFsmOrigin();}
  catch(error){operationFailed('ui-customization.ask-agent',error);}
 }
 async function runCustomFsmTarget(target:FrontendFsmTarget){
  if(target.kind==='draft'){
   if(await openCustomFsmDraft(target.prompt))leaveCustomFsmOrigin();
   return;
  }
  if(target.kind==='navigate'&&target.target.startsWith('user.')){
   const node=currentFsmSnapshot.current?.nodes.find(value=>value.id===target.target);
   if(!node)throw Error(t('目标节点已变化，请重新选择。'));
   if(modal!=='custom-fsm')leaveCustomFsmOrigin();
   setCustomFsmTrail(previous=>modal==='custom-fsm'&&previous.at(-1)===node.id?previous:modal==='custom-fsm'?[...previous,node.id]:[node.id]);
   setModal('custom-fsm');return;
  }
  const action:FrontendFsmActionId|undefined=target.kind==='action'?target.id:currentFsmSnapshot.current?.catalog.nodes.find(node=>node.id===target.target)?.action;
  if(!action)throw Error(t('目标节点已变化，请重新选择。'));
  switch(action){
   case 'settings':if(modal!=='settings'){leaveCustomFsmOrigin();openSettings();}return;
   case 'history':leaveCustomFsmOrigin();openConversationSearch();return;

   case 'software-updates':leaveCustomFsmOrigin();openUpdates();return;
   case 'search':if(!command&&!settingsSavingRef.current){if(modal!=='settings')leaveCustomFsmOrigin();openCommandPalette();}return;
   case 'connect-compute':leaveCustomFsmOrigin();openComputeResources();return;
   case 'new-conversation':if(await newConversation())leaveCustomFsmOrigin();return;
   default:if(await go(action))leaveCustomFsmOrigin();
  }
 }

 async function activateCustomFsm(kind:'button'|'edge',id:string,control:HTMLButtonElement,from?:string){
  const snapshot=currentFsmSnapshot.current;
  if(!snapshot||customFsmRequest.current)return;
  const origin={section:sectionRef.current,selection:conversationSelectionSeq.current};
  const operation=kind==='edge'?'ui-customization.follow-transition':'ui-customization.activate-button';
  function sourceVisible(){
   if(sectionRef.current!==origin.section||conversationSelectionSeq.current!==origin.selection)return false;
   const dialogs=[...document.querySelectorAll('[role="dialog"]:not(dialog:not([open]))')].filter(dialog=>!dialog.closest('[hidden]'));
   return control.isConnected&&control.getClientRects().length>0&&!control.closest('[inert]')&&dialogs.at(-1)=== (control.closest('[role="dialog"]')??undefined);
  }
  if(!sourceVisible())return;
  customFsmRequest.current=true;setCustomFsmPending(id);
  try{
   const result=await frontendFsm.activate({expectedRevision:snapshot.revision,kind,id,...from?{from}:{}});
   if(!mounted.current||!sourceVisible())return;
   if(result.status!=='ready'||currentFsmSnapshot.current?.revision!==snapshot.revision){
    operationFailed(operation,t('此自定义控件已变化，请使用最新配置。'));return;
   }
   await runCustomFsmTarget(result.target);
  }catch(error){if(mounted.current&&sourceVisible())operationFailed(operation,error);}
  finally{customFsmRequest.current=false;if(mounted.current)setCustomFsmPending(undefined);}
 }
 function fsmEdgesFrom(from?:string){return <CustomFsmEdges from={from} edges={customActions.edges} activate={(...args)=>void activateCustomFsm(...args)} pendingId={customFsmPending}/>;}
 function fsmEdgesFor(action:FrontendFsmActionId){return fsmEdgesFrom(baseFsmNode(customFsmSnapshot,action));}
 function fsmButtons(placement:Parameters<typeof CustomFsmButtons>[0]['placement']){
  return <CustomFsmButtons buttons={customActions.buttons} placement={placement} activate={(...args)=>void activateCustomFsm(...args)} pendingId={customFsmPending}/>;
 }
 function toggleSidebar(){
  if(windowWidth<1180){
   if(modal==='conversation-search')closeConversationSearch();else openConversationSearch();
   return;
  }
  if(document.activeElement?.closest('.sidebar,.navigation-rail,.sidebar + .pane-divider')){
   navigationToggle.current?.focus({preventScroll:true});
  }
  setSidebarVisible(value=>!value);
 }
 function observeChatGroup(id:string,open:boolean){
  setCollapsedChatGroups(old=>old.includes(id)===!open?old:open?old.filter(group=>group!==id):[...old,id]);
 }
 function toggleBottomPanel(){
  if(!workspacePanelVisible){
   setPrimaryPanel('workspace');setBottomExpanded(true);
   requestAnimationFrame(()=>dockToggle.current?.focus({preventScroll:true}));
   return;
  }
  if(bottomExpanded&&document.activeElement?.closest('.bottom-panel,.bottom-resize')){
   dockToggle.current?.focus({preventScroll:true});
  }
  setBottomExpanded(value=>!value);
 }
 useLayoutEffect(()=>{
  const content=workspaceContent.current;
  if(!workspacePanelVisible||!content||workspacePage.current!==section)return;
  const top=workspaceScroll.current.get(section);
  if(top!==undefined)content.scrollTop=top;
 },[workspacePanelVisible,section]);
 const shortcutActions:Record<WorkspaceShortcut,()=>void>={
  search:()=>{if(command)closePalette();else openCommandPalette();},
  conversation:()=>{if(!paletteBlocked)void newConversation();},
  sidebar:toggleSidebar,
  bottom:toggleBottomPanel,
  settings:openSettings,
  help:()=>setModal('shortcuts'),
 };
 shortcutHandler.current=event=>{
  const id=workspaceShortcut(event);
  if(!id)return;
  if(guideShowing){event.preventDefault();return;}
  if(hasOpenDialog()){
    const top=[...document.querySelectorAll('[role="dialog"]:not(dialog:not([open]))')].filter(dialog=>!dialog.closest('[hidden]')).at(-1);
    if(!(id==='search'&&(top?.querySelector('[data-testid="workspace-command-search"]')||modal==='settings'&&top?.querySelector('.settings-layout')))&&
       !(id==='sidebar'&&windowWidth<1180&&modal==='conversation-search'&&top?.querySelector('[data-testid="conversation-search-surface"]')))return;
   }
  event.preventDefault();
  event.stopPropagation();
  shortcutActions[id]();
 };
 useLayoutEffect(()=>{
  const content=workspaceContent.current;
  if(!content||section===workspacePage.current||!workspacePanelVisible||guideShowing||modal||command||!!computeChooser||sshGuide)return;
  if(section==='ssh'&&clusterLocation?.focusSection){workspacePage.current=section;return;}
  const opener=document.activeElement,lastScroll=workspaceScroll.current.get(section)||0;
   // New chat owns the composer. Do not move focus to the home heading when
   // its background route replaces a saved workflow during the same selection.
   if(section==='home'&&composerFocusRequest.current?.selection===conversationSelectionSeq.current){workspacePage.current=section;content.scrollTop=lastScroll;return;}
  let observer:MutationObserver|undefined;
  const finish=(target:HTMLElement)=>{
   workspacePage.current=section;
   content.scrollTop=lastScroll;
   if((document.activeElement===opener||document.activeElement===document.body)&&!hasOpenDialog()){
    target.tabIndex=-1;
    target.focus({preventScroll:true});
   }
   observer?.disconnect();
  };
  const focusHeading=()=>{
   const visible=(selector:string)=>[...content.querySelectorAll<HTMLElement>(selector)].find(node=>node.getClientRects().length);
   const heading=visible('h1')||visible('.page-heading h2');
   if(heading)finish(heading);
   return !!heading;
  };
  if(focusHeading())return;
  observer=new MutationObserver(focusHeading);
  observer.observe(content,{childList:true,subtree:true});
  const timeout=setTimeout(()=>{if(workspacePage.current!==section&&!focusHeading())finish(content);},800);
  return()=>{clearTimeout(timeout);observer?.disconnect();};
 },[section,workspacePanelVisible,guideShowing,modal,command,computeChooser,sshGuide,clusterLocation?.focusSection]);
 const shownConversations=useMemo(()=>conversations.filter(conversation=>!conversation.archived),[conversations]);
 const matchingConversations=conversations.filter(conversation=>conversationMatchesQuery(conversation,conversationSearch));
 const conversationSearchResults=matchingConversations.filter(conversation=>!conversation.archived),archivedConversations=matchingConversations.filter(conversation=>conversation.archived);
 const conversationLanguage=getLanguage();
 const conversationRows=useMemo(()=>{
  const pinned:ReturnType<typeof conversationRow>[]=[],ungrouped:ReturnType<typeof conversationRow>[]=[];
  const grouped=new Map<string,ReturnType<typeof conversationRow>[]>();
  const byId=new Map(shownConversations.map(conversation=>{
   const row=conversationRow(conversation);
   if(conversation.pinned)pinned.push(row);
   else{
    if(!conversation.groupId)ungrouped.push(row);
    if(conversation.groupId!=null){
     const group=grouped.get(conversation.groupId);
     if(group)group.push(row);else grouped.set(conversation.groupId,[row]);
    }
   }
   return [conversation.id,row] as const;
  }));
  return {byId,pinned,grouped,ungrouped};
 },[shownConversations,managed.conversations,managedPending,activityByConversation,chatGroups,selectedConversationId,deletionControls,settings.resourceBadgeMotion,historyEnabled,conversationLanguage]);
 const recentConversations=conversations.filter(conversation=>!conversation.archived&&(!retainedTask||conversation.taskId!==retainedTask.id)).slice(0,4);
 const openChatGroups=new Set(chatGroups.filter(group=>!collapsedChatGroups.includes(group.id)).map(group=>group.id));
 const sidebarConversationIds=new Set(sidebarExpanded&&!deleting?shownConversations.filter(conversation=>
  conversation.pinned||!conversation.groupId||openChatGroups.has(conversation.groupId)).map(conversation=>conversation.id):[]);
 const assetWorkerScope=JSON.stringify([workerSourceId,workerHydrationEpoch.current]);
 function originalRunAction(){
  const selection=conversationSelectionSeq.current,owner=conversationRunOwner(selectedConversationRef.current),section=sectionRef.current;
  return {selection,owner,current:()=>mounted.current&&conversationSelectionSeq.current===selection&&
   conversationRunOwner(selectedConversationRef.current)===owner&&sectionRef.current===section};
 }
 function clearOriginalRun(){originalRunViewRef.current=undefined;setOriginalRunView(undefined);}
 function ownsOriginalRunView(view:OriginalRunView){
  return mounted.current&&originalRunViewRef.current===view&&sectionRef.current===runSection(view.id,view.location)&&
   conversationSelectionSeq.current===view.selection&&conversationRunOwner(selectedConversationRef.current)===view.owner&&
   (!view.task||workflowRunOrigin(liveAgentTasks.current.find(row=>row.id===view.task?.taskId),selectedConversationRef.current,view.originalId,view.location)?.stamp===view.task.stamp);
 }
 async function readOriginalRunRecord<T>(view:OriginalRunView,operation:ManagedRunReadOperation):Promise<T>{
  const scope=recordScopeRef.current,epoch=workerHydrationEpoch.current,history=historyEpoch.current,navigation=openSeq.current;
  const current=()=>readyOriginalRun.current===view&&ownsOriginalRunView(view)&&workspaceVisibleRef.current&&epoch===workerHydrationEpoch.current&&history===historyEpoch.current&&navigation===openSeq.current&&scope?.key===view.scopeKey&&scope?.key===recordScopeRef.current?.key&&
   (!scope||recordServiceRef.current.phase==='ready'&&recordServiceRef.current.scopeKey===scope.key&&recordServiceRef.current.sourceId===view.sourceId&&recordServiceRef.current.generation===view.generation)&&
    (!!view.generation||workerReady.current&&verifiedExecutionSource.current===view.sourceId);
  const unavailable=()=>Error(t('无法核对原作业记录。'));
  if(!current()||operation.kind!==view.location||operation.runId!==view.id||operation.originalSourceId)throw unavailable();
  const registered=operation.operation==='registeredFile'||operation.operation==='registeredFiles';
  if(registered&&(operation.projectId!==view.projectId||!(view.record&&'kind' in view.record)||operation.clusterId!==view.record.cluster_id))throw unavailable();
  const route=operation.operation==='artifacts'?'collect':operation.operation==='inspect'?'status':registered?'result':operation.operation;
  const args=registered?{project_id:operation.projectId,cluster_id:operation.clusterId,...operation.operation==='registeredFile'?{name:operation.name}:{list:true}}:
   operation.operation==='file'?{name:operation.name}:operation.kind==='local'&&operation.operation==='log'?{offset:operation.offset}:{};
  // The resolved alias and destination are now pinned; never look up the original ID unscoped.
  const result=scope&&view.generation?await readManagedRunFor<T>(scope,view.sourceId,view.generation,operation,current):
   await api<T>('POST','/api/'+(operation.kind==='local'?'run':'cluster')+'/'+route,{run_id:view.id,...args},undefined,view.sourceId).catch(async error=>{
    if(view.record?.migration_origin||!current()||operation.operation!=='observation'||!/unknown route|not found|404|unsupported.*route/i.test(String(error)))throw error;
    const rows=await api<ClusterRun[]>('GET','/api/cluster-runs',undefined,undefined,view.sourceId);
    const row=Array.isArray(rows)&&rows.find(value=>matchingJob(value,view.id,view.location,view.projectId));if(!row)throw error;
    return row as T;
   });
  if(!current())throw unavailable();
  if(operation.operation==='status'||operation.operation==='inspect'||operation.operation==='observation'){
   const run=result as Run|ClusterRun;
   if(!matchingJob(run,view.id,view.location,view.projectId)||run.directory!==view.record?.directory||
       archiveIdentity(run.migration_origin)!==archiveIdentity(view.record?.migration_origin))throw unavailable();
  }
  return result;
 }
 function showOriginalRun(value:Omit<OriginalRunView,'navigation'>){
  const view={...value,navigation:openSeq.current},destination=runSection(view.id,view.location);
  rememberWorkspaceScroll();originalRunViewRef.current=view;setOriginalRunView(view);
  setPrimaryPanel('workspace');setSelected(null);sectionRef.current=destination;setSection(destination);
 }
 function showRecoveryRun(task:WorkflowRunOrigin,id:string,location:Job['location'],{selection,owner}:ReturnType<typeof originalRunAction>){
  const view=originalRunViewRef.current;
  // Reopening the same entry offline must not replace its last verified observation.
  if(view?.record&&view.originalId===id&&view.location===location&&view.task?.stamp===task.stamp&&ownsOriginalRunView(view))return;
  showOriginalRun({location,id,originalId:id,sourceId:task.sourceId,projectId:task.projectId,selection,owner,task,readOnly:true});
 }
 async function openChatOriginalRun(id:string,ref?:import('../features/conversations/tool-activity.mjs').OriginalToolRun,verifiedSourceId?:string){
  if(!currentRunAction())return;
  if(!ref){await openWorkflowRun(id,'cluster',liveAgentTasks.current.find(task=>task.id===selectedConversationRef.current?.taskId),'chat.open-original-run');return;}
  // Agent has reconciled the typed reference in its original conversation.
  // Only the exact observed record may be opened, independently of task artifacts.
  const sourceId=verifiedSourceId;
  if(!knownSourceId(sourceId)||!knownSourceId(ref.sourceId)||!ref.projectId||!['run','cluster-run'].includes(ref.kind)||
     id!==ref.runId&&!/^migrated-[a-f0-9]{64}$/.test(id)){
   operationFailed('chat.open-original-run',Error(t('无法核对原作业记录。')));return;
  }
  await openIndexedRun(ref.runId,ref.kind==='cluster-run'?'cluster':'local',ref.sourceId,ref.projectId,'chat.open-original-run',undefined,{id,sourceId});
 }
 async function openIndexedRun(id:string,location:Job['location'],sourceId:string,projectId:string,operation:OperationId|undefined,
  task?:WorkflowRunOrigin,observed?:{id:string;sourceId:string}){
  const action=originalRunAction(),ticket=++openSeq.current,epoch=workerHydrationEpoch.current,history=historyEpoch.current,scopeAtClick=liveWorkflowHistoryScope.current;
  const scope=recordScopeRef.current,service=recordServiceRef.current,activeSourceId=recordObservations[location].sourceId;
  const current=()=>action.current()&&ticket===openSeq.current&&epoch===workerHydrationEpoch.current&&history===historyEpoch.current&&scopeAtClick===liveWorkflowHistoryScope.current&&
   (!task||workflowRunOrigin(liveAgentTasks.current.find(row=>row.id===task.taskId),selectedConversationRef.current,id,location)?.stamp===task.stamp)&&
   scope?.key===recordScopeRef.current?.key&&(scope?service.generation===recordServiceRef.current.generation&&
    service.sourceId===recordServiceRef.current.sourceId&&service.phase===recordServiceRef.current.phase:
     workerReady.current&&verifiedExecutionSource.current===activeSourceId);
  const unavailable=()=>Error(t('请先连接此作业的原计算服务并刷新作业记录。'));
  try{
   if(!knownSourceId(activeSourceId)||!canOpenRecord(location)||observed&&observed.sourceId!==activeSourceId)throw unavailable();
   if(sectionRef.current==='editor'&&editorDirtyRef.current&&!await confirmReplace())return;
   if(!current())return;
   const generation=scope?service.generation:undefined;
   function recover(){
    if(task)showRecoveryRun(task,id,location,action);
   }
   async function observedForeground(){
    const status=await readWorkerStatus();
    if(!current())return false;
    if(status.status!=='connected'&&task){recover();return false;}
    if(status.status!=='connected'||status.sourceId!==activeSourceId||scope&&!matchesSelectedRecordService(status,scope))throw unavailable();
    return true;
   }
   if(!generation&&!await observedForeground())return;
   const read:ManagedRunReadOperation=location==='cluster'?{kind:'cluster',operation:'observation',runId:id}:
    {kind:'local',operation:'status',runId:id};
   const indexed=allJobs.find(job=>job.location===location&&job.run.id===(observed?.id??id))?.run;
   const differentSource=sourceId!==activeSourceId;
   // A typed independent receipt may verify a same-ID runtime replacement in Agent.
   // A bare task artifact cannot do that: it needs a verified migration alias.
   const exact=(!differentSource||observed?.id===id)&&indexed&&matchingJob(indexed,id,location,projectId)&&!indexed.migration_origin;
   if((!differentSource||observed?.id===id)&&!exact){
    if(task&&!indexed){recover();return;}
    throw unavailable();
   }
   // Do not send an original-ID lookup to a different worker just because it has
   // a job with that ID. The destination must advertise an archive candidate,
   // and the read below still has to resolve it from the original source.
   const archiveCandidates=exact?[]:allJobs.filter(job=>job.location===location&&matchingJob(job.run,job.run.id,location,projectId)&&archiveOf(job.run,id,location)&&
      (!observed||job.run.id===observed.id)&&(!task||sameArchiveSource(job.run,task)));
   if(!exact&&!archiveCandidates.length){
     if(task&&!indexed){recover();return;}
     throw unavailable();
    }
   const expectedSource=exact?activeSourceId:sourceId;
   const endpoint=location==='cluster'?'/api/cluster/observation':'/api/run/status';
   // Let ClusterRunPage report authentication/update recovery on its own first read.
   const record=exact&&location==='cluster'&&indexed?indexed:scope&&generation?
    await readManagedRunFor<Run|ClusterRun>(scope,activeSourceId,generation,{...read,...expectedSource!==activeSourceId?{originalSourceId:sourceId}:{}},current):
    await api<Run|ClusterRun>('POST',endpoint,{run_id:id},undefined,expectedSource);
   if(!current()||!generation&&!(exact&&location==='cluster')&&!await observedForeground())return;
   const migrated=!exact&&archiveOf(record,id,location);
   if(!matchingJob(record,migrated?record.id:id,location,projectId)||(!exact?!migrated:!!record.migration_origin)||
      exact&&location==='local'&&record.directory!==indexed?.directory||observed&&record.id!==observed.id)throw unavailable();
   if(migrated&&!archiveCandidates.some(job=>matchingJob(job.run,record.id,location,projectId)&&
      archiveIdentity(job.run.migration_origin)===archiveIdentity(record.migration_origin)))throw unavailable();
   showOriginalRun({location,id:record.id,originalId:id,projectId,sourceId:activeSourceId,selection:action.selection,owner:action.owner,
    task,record,scopeKey:scope?.key,generation,readOnly:!!migrated||differentSource||task?.retired===true});
  }catch{if(current())onRecordError(unavailable(),operation);}
 }
 async function openWorkflowRun(id:string,location:Job['location'],task:any,operation?:OperationId){
  const owner=selectedConversationRef.current,original=workflowRunOrigin(task,owner,id,location);
  if(!original){onRecordError(Error(t('此作业记录的原服务尚待核对；不会改用当前连接。')),operation);return;}
  if(canOpenRecord(location)&&knownSourceId(recordObservations[location].sourceId)&&
     (!original.retired||recordObservations[location].sourceId!==original.sourceId)){
   await openIndexedRun(id,location,original.sourceId,original.projectId,operation,original);return;
  }
  const action=originalRunAction(),ticket=++openSeq.current,epoch=historyEpoch.current,scope=liveWorkflowHistoryScope.current;
  if(sectionRef.current==='editor'&&editorDirtyRef.current&&!await confirmReplace())return;
  if(!action.current()||openSeq.current!==ticket||epoch!==historyEpoch.current||liveWorkflowHistoryScope.current!==scope||
     workflowRunOrigin(liveAgentTasks.current.find(row=>row.id===original.taskId),selectedConversationRef.current,id,location)?.stamp!==original.stamp)return;
  showRecoveryRun(original,id,location,action);
 }
 const recordOperations={
  records:{local:'run.open-local-record',cluster:'run.open-cluster-record'},
  commands:{local:'run.command-local-record',cluster:'run.command-cluster-record'}
 } satisfies Record<string,Record<Job['location'],OperationId>>;
 async function openJob(job:Job,origin?:keyof typeof recordOperations){
  if(!currentRunAction())return;
  const operation=origin?recordOperations[origin][job.location]:undefined;
  const scope=recordScopeRef.current,observation=recordObservations[job.location],{sourceId,generation}=recordServiceRef.current;
  const action=originalRunAction(),epoch=workerHydrationEpoch.current,history=historyEpoch.current,sequence=++openSeq.current;
  const current=()=>action.current()&&sequence===openSeq.current&&history===historyEpoch.current&&epoch===workerHydrationEpoch.current&&
   scope?.key===recordScopeRef.current?.key&&(!scope||recordServiceRef.current.phase==='ready'&&recordServiceRef.current.sourceId===sourceId&&recordServiceRef.current.generation===generation);
  if(scope?.key!==selectedRecords?.key||!canOpenRecord(job.location)||!current())return;
  if(scope&&(observation.sourceChanged||observation.sourceId!==sourceId))return;
  if(scope&&job.location==='cluster'&&!generation){
   const ticket={id:job.run.id,sequence};openingRunRef.current=ticket;setOpeningRun(ticket);
   try{if(!await verifyRecordSource(scope,sourceId,current))return;}catch(error){if(current())onRecordError(error,operation);return;}finally{if(openingRunRef.current===ticket){openingRunRef.current=null;if(mounted.current)setOpeningRun(null);}}
  }
  if(!current())return;
  if(sectionRef.current==='editor'&&editorDirtyRef.current&&!await confirmReplace())return;
  if(!current())return;
  if(job.run.migration_origin){
    const archivedSource=observation.sourceId;
    if(!knownSourceId(archivedSource)||!archiveOf(job.run,job.run.migration_origin.run_id,job.location)||
       !matchingJob(job.run,job.run.id,job.location,job.run.project_id))return;
    showOriginalRun({location:job.location,id:job.run.id,originalId:job.run.migration_origin.run_id,sourceId:archivedSource,
     projectId:job.run.project_id,selection:action.selection,owner:action.owner,scopeKey:scope?.key,generation:scope?generation:undefined,record:job.run,readOnly:true});
    return;
   }
   if(job.location==='cluster'){
   const owner=selectedConversationRef.current;
   const task=workflowRunOrigin(liveAgentTasks.current.find(row=>row.id===owner?.taskId),owner,job.run.id,'cluster');
   if(task&&task.sourceId===observation.sourceId&&matchingJob(job.run,job.run.id,'cluster',task.projectId)){
    showOriginalRun({location:'cluster',id:job.run.id,originalId:job.run.id,sourceId:task.sourceId,projectId:task.projectId,task,
     selection:action.selection,owner:action.owner,scopeKey:scope?.key,generation:scope?generation:undefined,record:job.run,readOnly:task.retired});
    return;
   }
   clearOriginalRun();rememberWorkspaceScroll();setPrimaryPanel('workspace');setSelected(null);sectionRef.current=runSection(job.run.id,'cluster');setSection(sectionRef.current);
  }else void openTask(job.run.id,operation);
 }
 const layoutMenu=useRef<HTMLDetailsElement>(null),expandAgent=useRef<HTMLButtonElement>(null);
 const panelFocus=useRef<Partial<Record<'workspace'|'agent',{scope:string;element:HTMLElement}>>>({});
 function rememberPanelFocus(event:React.FocusEvent<HTMLDivElement>){
  const element=event.target;
  if(!(element instanceof HTMLElement)||element.closest('[role="dialog"]'))return;
  const panel=element.closest('.main-column')?'workspace':element.closest('.agent-panel')?'agent':null;
  if(panel)panelFocus.current[panel]={scope:panel==='workspace'?section:selectedConversationId||'',element};
 }
 function selectPanel(panel:'workspace'|'agent'){
  const trigger=document.activeElement;
  if(panel==='agent')rememberWorkspaceScroll();
  if(offerCompactPanes)setCompactPane(true);
  if(panel==='agent')setAgentVisible(true);
  setPrimaryPanel(panel);
  requestAnimationFrame(()=>{
   if(document.activeElement!==trigger&&document.activeElement!==document.body)return;
   const pane=document.querySelector<HTMLElement>(panel==='workspace'?'.workspace-panels>.main-column':'.workspace-panels>.agent-panel');
   if(!pane?.getClientRects().length||pane.closest('[inert]'))return;
   const last=panelFocus.current[panel],scope=panel==='workspace'?section:selectedConversationId||'';
   const target=last?.scope===scope&&pane.contains(last.element)&&last.element.getClientRects().length&&!last.element.matches(':disabled,[aria-disabled=true]')?last.element:
    panel==='workspace'?pane:pane.querySelector<HTMLElement>('.composer textarea');
   target?.focus({preventScroll:true});
  });
 }
 function collapseAgent(){
  const trigger=document.activeElement;
  setAgentVisible(false);
  requestAnimationFrame(()=>{if(document.activeElement===trigger||document.activeElement===document.body)expandAgent.current?.focus();});
 }
 function revealLayout(layout:'right'|'center',changed:boolean){
  const chatFirst=layout==='center';
  if(chatFirst)setAgentVisible(true);
  setPrimaryPanel(chatFirst?'agent':'workspace');
  // Size the new arrangement against the actual split when both panes are visible.
  if(changed)(conversationWorkspace?setAgentWidth:setOverviewAgentWidth)(0);
 }
 function switchPriority(layout:'right'|'center'){
  const menu=layoutMenu.current;
  if(menu){menu.open=false;menu.querySelector('summary')?.focus();}
  revealLayout(layout,(settings[layoutKey]||'right')!==layout);
  setSettings(previous=>({...previous,[layoutKey]:layout}));
  void invoke('settings',{[layoutKey]:layout}).catch(error=>operationFailed(layout==='center'?'workbench.layout-chat':'workbench.layout-workflow',error));
 }
 function flushPreferenceReset(mode:'defaults'|'current',progress:ClusterGuideProgress|null){
  const pending=pendingPreferenceReset.current;
  if(!pending)return;
  if(pending.layout)pending.layout=!persistLayout(mode);
  if(pending.cluster)pending.cluster=!replaceClusterGuide(progress);
  if(!pending.layout&&!pending.cluster&&writePreference(appliedResetKey,pending.id))pendingPreferenceReset.current=null;
 }
 function applyLocalPreferenceReset({preferenceResetId}:SetupGuideInfo){
  if(!preferenceResetId||readPreference(appliedResetKey)===preferenceResetId||pendingPreferenceReset.current?.id===preferenceResetId)return;
  pendingPreferenceReset.current={id:preferenceResetId,layout:true,cluster:true};
  flushPreferenceReset('defaults',null);
  setCompactPane(false);setPrimaryPanel('workspace');setClusterGuide(null);
 }
 // Retry only unfinished writes. Once the user has edited the layout or progressed in the guide, those values own the retry.
 useEffect(()=>{
  if(pendingPreferenceReset.current&&guideInfo?.preferenceResetId===pendingPreferenceReset.current.id)flushPreferenceReset('current',clusterGuide);
 },[guideInfo?.preferenceResetId,clusterGuide,sidebarVisible,sidebarWidth,agentVisible,agentWidth,overviewAgentWidth,bottomHeight,bottomExpanded]);
 function acceptPreferenceReset({settings:saved,setupGuide}:StudioResponse<'onboarding.resetPreferences'>){
  guideResetGeneration.current++;
  settingsBackup.current=null;settingsSavingRef.current=false;setSettingsSaving(false);
  settingsKnown.current=true;setLanguage(saved.language||'zh-CN');setSettings(saved);
  applyLocalPreferenceReset(setupGuide);setGuideInfo(setupGuide);setGuidePage('welcome');
  setGuideKind(undefined);setGuideProvider(undefined);setGuideReply(null);setLesson(null);setDismissedLesson(null);lessonOpener.current=null;
  if(lesson?.destination==='resource-tools')setToolSetup(null);
  setModal('');
 }
 function rememberSavedSettings(saved:Settings){
  if(settingsBackup.current&&(settingsBackup.current[layoutKey]||'right')!==(saved[layoutKey]||'right')&&saved[layoutKey]===settingsRef.current[layoutKey]){
   revealLayout(saved[layoutKey]||'right',true);
  }
  settingsBackup.current=saved;
 }
 function selectToolSkill(value:SkillAttachment){setSkill(value);setAgentVisible(true);}
 const lessonControls=lesson&&guidePage&&!modal&&!command&&!computeChooser&&!sshGuide
  ? <SetupLesson lesson={lesson} page={guidePage} english={settings.language==='en'} showFocus={dismissedLesson!==lesson}
    onDismiss={()=>setDismissedLesson(lesson)} onRehighlight={()=>setDismissedLesson(null)} onReturn={openSetupGuide}/> : null;
 const canReviewToolSetup=toolSetupReview&&!sessionSelection?.pending&&(toolSetupReview.conversationId?selectedConversationId===toolSetupReview.conversationId:!selectedConversationId&&agentProvider===toolSetupReview.provider&&toolSetupReview.selectionSeq===conversationSelectionSeq.current);
 const pendingWorkflowTool=workflowToolQuestion&&activeFlow?.id===workflowToolQuestion.taskId&&toolQuestionRevision(activeFlow)===workflowToolQuestion.workflowRevision&&flowWorker?.kind==='ssh'&&flowWorker.profileId===workflowToolQuestion.profileId&&flowWorker.profileVersion===workflowToolQuestion.profileVersion?workflowToolQuestion:null;
 const selectedLocalConversation=workerRestoring?null:selectedConversationRef.current,localSelectionSeq=conversationSelectionSeq.current;
 const savedApprovalSettings=conversationApproval?.owner===approvalOwner?conversationApproval.value:selectedConversationId?undefined:settingsBackup.current??settings;
 const approvalControl=<ComposerApproval key={approvalOwner} mode={settingsKnown.current&&savedApprovalSettings?configuredApprovalMode(savedApprovalSettings):undefined} workspaceId={savedApprovalSettings?.developerComputeWorkspaceId}
  resources={managed.resources} observation={managed.observation} blocked={!!sessionSelection?.pending||!agentPanelVisible||!!modal||command||guideShowing||!!computeChooser||!!sshGuide}
  onSave={saveApproval} onOpenComputeResources={openComputeResources} onRetryResources={managed.retry}/>;
 const localConversationProps={onPrepareConversationApproval:applyDraftApproval,selectedLocalConversation,historyTarget,terminalDraft,approvalControl,onOpenHistoryLocation:(anchor:ConversationAnchor)=>void openHistoryLocation(anchor),isLocalConversationCurrent:()=>!!selectedLocalConversation&&
  mounted.current&&localSelectionSeq===conversationSelectionSeq.current&&selectedLocalConversation.id===selectedConversationRef.current?.id};
 const toolSchedulerDefaults=computeChooserEdit&&toolSetupTargetDefaults&&toolSetupTargetDefaults.profileId===computeChooserEdit.profileId&&toolSetupTargetDefaults.profileVersion===computeChooserEdit.profileVersion?toolSetupTargetDefaults:null;
 return <DiagnosticRepairContext.Provider value={(record,surface)=>{void openDiagnosticRepair(record,surface);}}><EvidenceConversation.Provider value={selectedLocalConversation&&!sessionSelection?.pending?selectedLocalConversation:null}><div className={guideShowing?"application showing-setup":"application"}>
  <MonitorAttention notices={managed.notices||[]} onOpen={openNotice} onDismiss={acknowledgeNotice}/>
   <header className="titlebar">
    {windowWidth>=1180&&!guideShowing&&<Button ref={navigationToggle} variant="icon" className="navigation-toggle" data-testid="toggle-navigation"
     aria-label={t(sidebarExpanded?'收起导航':'展开导航')} aria-expanded={sidebarExpanded} aria-controls="workspace-sidebar" aria-keyshortcuts="Control+B"
     tooltip={t(sidebarExpanded?'收起导航':'展开导航')+' · '+shortcutLabel('sidebar')} onClick={toggleSidebar}>
     {sidebarExpanded?<PanelLeftClose size={18} aria-hidden="true"/>:<PanelLeftOpen size={18} aria-hidden="true"/>}
    </Button>}
    <div className="brand"><span className="brand-mark"><Atom size={18}/></span><strong>{product.name}{window.studio?.sourceDev ? ' [DEV]' : ''}</strong><Tooltip asChild content={t('软件更新')}><button data-control="quiet" className={'version'+(updateVisible?' has-update':'')} aria-label={t('软件更新')} onClick={()=>setModal('updates')}>{updateVisible?t('软件更新')+' '+updates.state.version:STUDIO_VERSION}</button></Tooltip></div>
    {lessonControls}
    {guideInfo&&!guidePage&&<Tooltip asChild content={t('新手引导')}><button data-control="quiet" className="setup-help" data-testid="open-setup-guide" aria-label={t('新手引导')} disabled={!!modal||!!computeChooser||!!sshGuide} onClick={openSetupGuide}><CircleHelp size={16}/><span>{t('新手引导')}</span></button></Tooltip>}
    <div className="window-buttons">
     <Tooltip asChild content={t('最小化')}><button aria-label={t('最小化')} onClick={()=>void invoke('window',{action:'minimize'}).catch(()=>{})}><Minus size={13}/></button></Tooltip>
     <Tooltip asChild content={t('最大化或还原')}><button aria-label={t('最大化或还原')} onClick={()=>void invoke('window',{action:'maximize'}).catch(()=>{})}><Square size={11}/></button></Tooltip>
     <Tooltip asChild content={t('关闭')}><button className="close" aria-label={t('关闭')} onClick={()=>void invoke('window',{action:'close'}).catch(()=>{})}><X size={14}/></button></Tooltip>
    </div>
   </header>
  <div inert={guideShowing||undefined} className={"shell workspace-shell "+(centerLayout?'agent-center ':'')+(singlePanel?'single-panel':'')} style={{'--agent-width':displayAgentWidth+'px','--conversation-width':sidebarWidth+'px','--navigation-rail-width':compactRailWidth+'px'} as React.CSSProperties} data-primary-panel={agentVisible?primaryPanel:'workspace'}>
    <nav hidden={sidebarExpanded} className="navigation-rail" aria-label={t('主导航')}>
     {!sidebarExpanded&&newConversationEntry(true)}
     <div className="rail-destinations">{!sidebarExpanded&&<>{navigationEntries('rail')}{fsmButtons('rail')}</>}</div>
     {!sidebarExpanded&&conversationSearchEntry(true)}
     <span className="rail-spacer"/>
     <div className="rail-settings-actions">
      {!homeVisible&&<Tooltip asChild placement="right" content={t('账号与 API')}><button data-control="icon" aria-haspopup="dialog" data-testid={sidebarExpanded?undefined:'open-accounts'} aria-label={t('账号与 API')} onClick={()=>openAccounts()}><KeyRound size={17}/></button></Tooltip>}
      {!customOverrides.has('builtin.rail.settings')&&<Tooltip asChild placement="right" content={t('设置')+' · '+shortcutLabel('settings')}><button data-control="icon" aria-haspopup="dialog" aria-label={t('设置')} aria-keyshortcuts="Control+," onClick={openSettings}><SettingsIcon size={18}/></button></Tooltip>}
      <UpdateButton {...updates} open={openUpdates} compact/>
     </div>
    </nav>
    <nav id="workspace-sidebar" className="sidebar" aria-label={t('工作台导航')} hidden={!sidebarExpanded}>
     <div className="sidebar-title">
      {sidebarExpanded&&newConversationEntry(false)}
      {!homeVisible&&<Tooltip asChild content={t('账号与 API')}><button data-control="icon" aria-haspopup="dialog" className="icon-button sidebar-accounts" data-testid={sidebarExpanded?'open-accounts':undefined} aria-label={t('账号与 API')} onClick={()=>openAccounts()}><KeyRound size={17}/></button></Tooltip>}
     </div>
     <div className="primary-navigation">{sidebarExpanded&&navigationEntries('sidebar')}</div>
     {sidebarExpanded&&nextAttention&&<NextConversationAttention onSelect={()=>void openConversationAttention(nextAttention)}/>}
     {sidebarExpanded&&conversationSearchEntry(false)}
     <div className="sidebar-scroll conversation-sidebar" data-testid="conversation-sidebar">
     {sidebarExpanded&&fsmButtons('sidebar')}
     {!!pinnedTools.length&&!homeVisible&&<div className="pinned-tool-links" data-testid="sidebar-pinned-tools">
      <span className="nav-label">{t('常用工具')}</span>
      {pinnedTools.map(tool=><button type="button" data-control="navigation" aria-current={section==='tool:'+tool.id?'page':undefined} className="text-button" key={tool.id} onClick={()=>go('tool:'+tool.id)}>{tool.id==='magus'?magusText('overview.title'):t(tool.name)}</button>)}
     </div>}
     {!!conversationRows.pinned.length&&<><div className="nav-label">{t('置顶')}</div>{conversationRows.pinned}</>}
     <div className="chat-group-header"><span className="nav-label">{t('会话分组')}</span>
      <Button variant="icon" size="sm" aria-label={t('新建会话分组')} onClick={()=>openChatGroup()}><Plus size={15} aria-hidden="true"/></Button>
     </div>
     {chatGroups.map(group=><Disclosure className={'conversation-project '+(chatGroupId===group.id?'active':'')} key={group.id}
      open={!collapsedChatGroups.includes(group.id)} onToggle={event=>observeChatGroup(group.id,event.currentTarget.open)} variant="section" summary={<>
      <span>{group.name}</span>
      <Button variant="icon" size="sm" aria-label={t('在分组中新建对话')+' · '+group.name} onClick={e=>{e.preventDefault();startGroupConversation(group.id);}}><Plus size={14} aria-hidden="true"/></Button>
      <ConversationMenu group={group} disabled={groupDeleting} onDelete={()=>setGroupDeleteTarget(group)}/>
     </>}>{conversationRows.grouped.get(group.id)}</Disclosure>)}
     <div className="chat-group-header"><span className="nav-label">{t('未分组会话')}</span>
      <Button variant="icon" size="sm" aria-label={t('新建未分组会话')} onClick={()=>startGroupConversation(null)}><Plus size={14} aria-hidden="true"/></Button>
     </div>
     {conversationRows.ungrouped}
      </div>
    <div className="sidebar-bottom">{sidebarExpanded&&<div className="resource-mini" data-testid="sidebar-compute-status">
     <i className={resourceOnline?'online':''} aria-hidden="true"/>
     <span><strong>{t('计算资源状态')}</strong>{hostedSummary?<small data-testid="active-ssh-resource">{hostedSummary}</small>:isSshResource(computeResource)?<small data-testid="active-ssh-resource">{computeResource.kind==='ssh-connection'?sshSummary(computeResource):<>{computeResourceLabel||t(computeResource.workflowReady?'SSH 作业服务':'SSH 终端')} · {t(computeResource.workflowReady?'工作流服务已连接':computeResource.status!=='selected'?'资源需重新选择':computeResource.processStatus==='exited'?'终端进程已退出':computeResource.processStatus==='expired'?'访问已过期':computeResource.processStatus!=='running'?'终端状态未知':computeResource.operator==='agent'?computeResource.agentReady?'由 Agent 操作':'Agent 访问待核对':computeResource.operator==='human'?'由你操作':'操作权限待核对')}</>}</small>:<small>{tr(workerNotice||(disconnected?'连接中断 · 状态未知':worker?(serviceVersion==='different'?tr('已连接 · 服务版本不同'):serviceVersion==='unconfirmed'?tr('已连接 · 服务版本未核对'):gpuStale?tr('GPU 记录待核对'):gpuStatus[0]?gpuStatus[0].memory_used+' / '+gpuStatus[0].memory_total+' MiB':active.length+' '+tr('个运行任务')):'作业服务未连接'))}</small>}</span>
     </div>}
      <div className="sidebar-tools">
       {!customOverrides.has('builtin.sidebar.settings')&&<Tooltip asChild content={t('设置')+' · '+shortcutLabel('settings')}><button data-control="icon" aria-haspopup="dialog" className="sidebar-settings" aria-label={t('设置')} aria-keyshortcuts="Control+," onClick={openSettings}><SettingsIcon size={17}/></button></Tooltip>}
       <UpdateButton {...updates} open={openUpdates} compact/>
       <Tooltip asChild content={t('切换主题')}><button data-control="icon" aria-label={t('切换主题')} onClick={()=>{const theme=settings.theme==='dark'?'light':'dark';setSettings({...settings,theme});void invoke('settings',{theme}).catch(error=>operationFailed('workbench.switch-theme',error));}}>{settings.theme==='dark'?<Sun size={17}/>:<Moon size={17}/>}</button></Tooltip>
      </div>
     </div>
   </nav>{sidebarExpanded&&<PaneDivider pane="conversation" label={t('调整会话列表宽度')} value={sidebarWidth} min={170} max={Math.min(420,windowWidth-360)} onChange={setSidebarWidth}/>}
   <section className="workspace-stage">
    <div className="workspace-toolbar" data-testid="workspace-modebar">
      <div className="workspace-current-title">
        <strong className="title-path">{selectedConversationRef.current?.name||t('工作区')}</strong>
      </div>
       {needsPanelSelection&&<div className="panel-selection" role="group" aria-label={t('工作区布局')}>
        <button data-control="choice" data-testid="show-workspace" aria-pressed={workspacePanelVisible&&!agentPanelVisible} onClick={()=>selectPanel('workspace')}>{t('工作区')}</button>
        <button data-control="choice" data-testid="show-agent" aria-pressed={agentPanelVisible&&!workspacePanelVisible} onClick={()=>selectPanel('agent')}>{t('对话')}</button>
        {offerCompactPanes&&<button data-control="choice" data-testid="show-split-panels" aria-pressed={workspacePanelVisible&&agentPanelVisible} onClick={()=>{setAgentVisible(true);setCompactPane(false);}}>{t('并排显示')}</button>}
       </div>}
      <div className="toolbar-actions">
       <Button variant="icon" className="icon-button" aria-label={t('刷新')} loading={refreshFeedback?.status==='loading'}
        disabled={!worker&&!selectedRecords} disabledReason={t(!worker&&!selectedRecords?'作业服务未连接':'正在同步记录…')} onClick={()=>void (selectedRecords?refreshSelectedRecords(true):refresh(true,true))}><RefreshCw size={16} aria-hidden="true"/></Button>
       <Disclosure className="workspace-layout-menu" summary={t('布局')} ref={layoutMenu} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;}} onKeyDown={event=>{
      if(event.key==='Escape'&&event.currentTarget.open){event.preventDefault();event.stopPropagation();event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus();}
       }}><div>
        <button data-control="choice" data-testid="priority-chat" aria-pressed={centerLayout} onClick={()=>switchPriority('center')}><Check size={15} aria-hidden="true"/>{t('对话优先')}</button>
        <button data-control="choice" data-testid="priority-workflow" aria-pressed={!centerLayout} onClick={()=>switchPriority('right')}><Check size={15} aria-hidden="true"/>{t('流程优先')}</button>
       </div></Disclosure>
       {!needsPanelSelection&&!agentVisible&&<Button ref={expandAgent} variant="icon" className="icon-button agent-panel-toggle" data-testid="expand-assistant" aria-label={t('展开助手')} onClick={()=>selectPanel('agent')}><PanelRightOpen size={17} aria-hidden="true"/></Button>}
      </div>
    </div>
    {(customActions.buttons.some(button=>button.placement==='workspace-header')||workspacePanelVisible&&customActions.edges.some(edge=>edge.from===baseFsmNode(customFsmSnapshot,section as FrontendFsmActionId)))&&<div className="custom-fsm-workspace-entries">
     {fsmButtons('workspace-header')}
     {workspacePanelVisible&&fsmEdgesFor(section as FrontendFsmActionId)}
    </div>}
    <div className="workspace-panels" onFocusCapture={rememberPanelFocus}><main className="main-column" tabIndex={-1}>
    <div className="workspace-content" ref={workspaceContent} onScroll={event=>{if(workspacePanelVisible&&workspacePage.current===section)workspaceScroll.current.set(section,event.currentTarget.scrollTop);}}>
     <LoadingFeedback busy={!!openingRun&&openingRun.sequence===openSeq.current} label={tr('正在读取运行记录…')}/>
     {recordsConnected&&displayedServiceVersion!=='current'&&<Disclosure className="service-version-notice" role="status" data-testid="worker-service-version" data-version={displayedServiceVersion}
      summaryProps={{'data-testid':'worker-service-version-summary'}} summary={<><span>{tr(remoteServiceNewer?'远端作业服务比本地桌面版本新':displayedServiceVersion==='different'?'作业服务与当前软件版本不同':'作业服务实现版本尚未核对')}</span>
      {remoteServiceNewer?<button className="button service-version-upgrade" data-testid="worker-check-desktop-update" disabled={updates.state.phase==='checking'} onClick={event=>{
       event.preventDefault();event.stopPropagation();openUpdates();void updates.act('updates.check','compute.check-desktop-update');
      }}>{t('检查本地桌面更新')}</button>:selectedRecords&&displayedServiceVersion==='different'&&<button className="button service-version-upgrade" data-testid="worker-service-upgrade" onClick={event=>{
       event.preventDefault();event.stopPropagation();openCurrentServiceUpdate(selectedRecords);
      }}>{t('更新作业服务…')}</button>}</>}>
      <p>{tr(remoteServiceNewer?'当前服务可以继续读取记录。需要新版功能时，请更新本地桌面。':selectedRecords?displayedServiceVersion==='different'?'当前服务可继续使用已有工具和提交获准的任务。选择「更新作业服务」可核对原连接和升级对任务追踪的影响。':'当前服务已响应，实现版本尚未核对；可查看记录，工具与任务操作使用实际可用接口及会话权限。请在当前连接设置中核对作业服务。':'历史记录可继续读取。需要更新时，请从“原 SSH 连接的作业服务设置”核对原服务及更新计划。兼容更新会接管已有作业，格式不兼容时请等任务完成后再更新。')}</p>
     </Disclosure>}
     <div hidden={section!=='runs'}><ViewBoundary onHome={()=>go('home')}><JobsPage managed={managed} managedPending={managedPending} managedScheduleRefreshFailed={managed.scheduleRefreshFailed} focusSchedule={focusSchedule} local={visibleRuns} cluster={visibleClusterRuns} observations={recordObservations} tasks={agentTasks} conversations={conversations} worker={recordsConnected} servicePhase={selectedRecords?(scopedRecords?recordService.phase:'checking'):undefined} serviceSourceChanged={scopedRecords&&recordService.sourceChanged} recordDiagnostic={recordDiagnostic} serviceSelection={{services:recordPickerChoices,connectionId:hostedRecordService?.connectionId||hostedRecords?.connectionId||'',onSelect:chooseRecordService,onUse:hostedRecordsReady&&selectedRecords&&(!flowWorker||flowWorker.kind==='ssh'&&flowWorker.profileId===selectedRecords.reference.profileId&&flowWorker.profileVersion===selectedRecords.reference.profileVersion)?()=>void usePublishedWorkflow(selectedRecords.reference).catch(onError):undefined}} readOnly={!!selectedRecords&&!recordsExecutionAllowed} canRefresh={selectedRecords?recordService.phase!=='checking':worker} canOpen={canOpenRecord} busy={false} onRefresh={()=>void refreshSelectedRecords(true)} onOpen={job=>void openJob(job,'records')} onConversation={conversation=>void chooseConversation(conversation)}/></ViewBoundary></div>
    <div hidden={!retainedTask||section!=='agent-task:'+retainedTask.id}>{retainedTask&&<ViewBoundary key={retainedTask.id} onHome={()=>go('home')}><AgentTaskPage runSourceScope={runDraftScope} projectSource={isSshResource(computeResource)?JSON.stringify([computeResource?.connectionId,computeResource?.selectionId,computeResource?.capabilities?.service.workflowReady,workerSourceId]):undefined} onProjectRecovered={()=>{void observeWorker(selectedConversationRef.current?.taskId,true);}} viewActive={workspacePanelVisible&&section==='agent-task:'+retainedTask.id} onOpenWorkflow={openVisibleWorkflow} onRoadmapRun={value=>{if(currentRunAction())void openRoadmapHistoryRun(value);}} historyScope={workflowHistoryScope} toolWorkflowFocus={selectedConversationRef.current?.taskId===toolWorkflowFocus?.task_id?toolWorkflowFocus:undefined} onBindDraft={connectAndBindDraft} onDeploy={openDeployment} roadmapReturnFocus={roadmapSetup?.section===section?roadmapSetup.focus:undefined} navigationBusy={false} key={retainedTask.id} worker={worker&&!disconnected} onReconnect={connectWorker} task={retainedTask} environments={environments} theme={settings.theme} onError={onError} onRun={id=>{if(currentRunAction()&&sectionRef.current==='agent-task:'+retainedTask.id)void openWorkflowRun(id,'local',retainedTask);}} onCluster={id=>{if(currentRunAction()&&sectionRef.current==='agent-task:'+retainedTask.id)void openWorkflowRun(id,'cluster',retainedTask);}} onSetup={id=>void openClusterDraft(id)} onAgent={text=>askAgent(text,retainedTask.id)} onReview={task=>void reviewWorkflow(task)} onReplace={replaceTask} onRefresh={()=>refresh()} customCvInvoke={customCvInvoke} customProvider={agentProvider} onCustomDiscussion={request=>void discussCustomCv(request)} importAsset={importCompositionAsset} onMissingTool={openMissingResourceTool} onMissingToolQuestion={askAboutMissingWorkflowTool} toolSetupRevision={toolSetupRevision}/></ViewBoundary>}</div><ViewBoundary key={section} onHome={()=>go('home')}>
     {section==='deployment'&&<div className="page"><div className="page-heading"><div><h1>{tr('部署与执行')}</h1></div></div><div className="task-cards">{agentTasks.filter(t=>t.workflowVersion===2).map(task=><button data-control="row" key={task.id} className="card" onClick={()=>void openDeployment(task.id)}><strong>{task.name}</strong><p>{tr(task.review?.status==='ready'?'科学参数已复核':'等待科学参数复核')}</p></button>)}</div></div>}
     {section.startsWith('deployment:')&&agentTasks.find(t=>t.id===section.slice(11))&&<DeploymentPanel onSavedReturn={roadmapSetup?.section===section?returnToRoadmap:undefined} onRepair={request=>void openWorkflowDiscussion(request)} onOpenConnections={source=>{if(currentRunAction())openOriginalConnection(source);}} onQueueSettings={openQueueSettings} key={section} task={agentTasks.find(t=>t.id===section.slice(11))} worker={worker&&!disconnected} restoring={workerRestoring} onAutomaticRestore={()=>observeWorker(section.slice(11))} environments={environments} onTask={id=>setSection('agent-task:'+id)} onRun={(id,kind)=>{if(currentRunAction())void openWorkflowRun(id,kind==='cluster-run'?'cluster':'local',liveAgentTasks.current.find(task=>task.id===section.slice(11)));}} onError={onError} onRefresh={()=>refresh()} onReconnect={()=>connectWorker(section.slice(11))} onReviewWorkerUpdate={()=>reviewOriginalWorkerUpdate(section.slice(11))}/>}
     {section.startsWith('agent-task:')&&section!=='agent-task:'+retainedTask?.id&&agentTasks.find(t=>t.id===section.slice(11))&&<AgentTaskPage runSourceScope={runDraftScope} projectSource={isSshResource(computeResource)?JSON.stringify([computeResource?.connectionId,computeResource?.selectionId,computeResource?.capabilities?.service.workflowReady,workerSourceId]):undefined} onProjectRecovered={()=>{void observeWorker(selectedConversationRef.current?.taskId,true);}} viewActive={workspacePanelVisible} onOpenWorkflow={openVisibleWorkflow} onRoadmapRun={value=>{if(currentRunAction())void openRoadmapHistoryRun(value);}} historyScope={workflowHistoryScope} toolWorkflowFocus={selectedConversationRef.current?.taskId===toolWorkflowFocus?.task_id?toolWorkflowFocus:undefined} onBindDraft={connectAndBindDraft} onDeploy={openDeployment} roadmapReturnFocus={roadmapSetup?.section===section?roadmapSetup.focus:undefined} navigationBusy={false} key={section} worker={worker&&!disconnected} onReconnect={connectWorker} task={agentTasks.find(t=>t.id===section.slice(11))} environments={environments} theme={settings.theme} onError={onError} onRun={id=>{if(currentRunAction())void openWorkflowRun(id,'local',liveAgentTasks.current.find(task=>task.id===section.slice(11)));}} onCluster={id=>{if(currentRunAction())void openWorkflowRun(id,'cluster',liveAgentTasks.current.find(task=>task.id===section.slice(11)));}} onSetup={id=>void openClusterDraft(id)} onAgent={text=>askAgent(text,section.slice(11))} onReview={task=>void reviewWorkflow(task)} onReplace={replaceTask} onRefresh={()=>refresh()} customCvInvoke={customCvInvoke} customProvider={agentProvider} onCustomDiscussion={request=>void discussCustomCv(request)} importAsset={importCompositionAsset} onMissingTool={openMissingResourceTool} onMissingToolQuestion={askAboutMissingWorkflowTool} toolSetupRevision={toolSetupRevision}/>}
     {section.startsWith('cluster-run:')&&<>
      {!clusterSourceReady&&(()=>{
        const original=pinned?(ownsPinned&&pinned.task?retainedTask:null):runSourceTask(section.slice(12)),unavailable=unavailableDesktopTaskSource(original);
         const restore=original&&restoreOriginalRun(original,pinned?.originalId??section.slice(12),'cluster');
        return <div className="page"><div className="connect-banner"><Server size={24}/><strong>{tr(unavailable?'计算连接暂不可用':'连接作业服务')}</strong>{unavailable?<p>{tr(desktopTaskSourceNotice(unavailable))}</p>:restore?<button className="button" onClick={restore}>{tr('恢复原作业服务')}</button>:<p>{tr('请先明确连接保存此作业的原服务；不会改用当前聊天或默认来源。')}</p>}</div></div>;
       })()}
      {(clusterSourceReady||clusterRecordRetained)&&<ClusterRunPage onOpenWorkflow={pinned?.record?.migration_origin?undefined:openVisibleWorkflow} historyGeneration={pinned?pinned.generation:managedRecordGeneration}
        conversationLink={pinned&&!pinnedReady?undefined:id=>jobConversationLink('cluster',id)} readOnly={pinned?pinnedReadOnly:!recordsExecutionAllowed} readRun={pinned?readPinnedRun:readManagedRun}
        onOpenConnections={clusterSourceReady&&!pinned?.record?.migration_origin?runRecordConnection:undefined} key={pinnedKey??JSON.stringify([selectedRecords?.key,clusterRecordSource,recordService.generation,section])} id={section.slice(12)} sourceId={clusterRecordSource} workerGeneration={workerHydrationEpoch.current} connected={clusterSourceReady} visible={workspacePanelVisible} onError={onError} onAgent={askAgent}/>}
     </>}

     {section.startsWith('workflow:')&&tasks.some(k=>k.id===section.slice(9))&&<WorkflowPage key={section} taskId={section.slice(9)} onSaved={(plan,options)=>{setPlans(old=>[plan,...old.filter(p=>p.id!==plan.id)]);if(options.navigate)setSection(current=>current==='workflow:'+plan.taskId?'plan:'+plan.id:current);}} onAgent={askAgent} onTool={id=>setSection('tool:'+id)} onError={onError}/>}
     {section.startsWith('plan:')&&plans.find(p=>p.id===section.slice(5))&&tasks.some(k=>k.id===plans.find(p=>p.id===section.slice(5))!.taskId)&&<WorkflowPage key={section} taskId={plans.find(p=>p.id===section.slice(5))!.taskId} initial={plans.find(p=>p.id===section.slice(5))} onSaved={plan=>setPlans(old=>[plan,...old.filter(p=>p.id!==plan.id)])} onAgent={askAgent} onTool={id=>setSection('tool:'+id)} onError={onError}/>}
     {section==='relations'&&<div className="page"><div className="page-heading"><div><h1>{t('工具关系图')}</h1></div></div><Relations onTask={openWorkflow} onTool={id=>setSection('tool:'+id)}/></div>}
     {section.startsWith('tool:')&&tools.some(k=>k.id===section.slice(5))&&<ToolPage id={section.slice(5)} pinned={pinnedToolIds.includes(section.slice(5))} onTogglePin={togglePinnedTool} onTask={openWorkflow} onNavigate={id=>void go(id)} onPrepare={openToolDraft} magusScope={magusScope} onMagusAgent={(text,op,token,files)=>{const conversation=selectedConversationRef.current;if(!conversation)pendingMagusChat.current={sequence:conversationSelectionSeq.current,provider:agentProvider,token};openAgentDraft({text,files,provider:conversation?.provider??agentProvider,threadId:conversation?.threadId??null,skill:setupGuidance('magus.'+op,'MAGUS')});}} remoteResource={selectedMagusResource?{name:selectedMagusResource.name,ref:{resource_id:'ssh:'+selectedMagusResource.profileId,profile_version:selectedMagusResource.profileVersion},open:operation=>{const draft=operation?readMagusDraft<AuthorDraft>(magusDraftKey(magusScope,operation))?.value:undefined;setToolSetup({...selectedMagusResource,magusOperation:operation,magusInput:draft&&operation?authoredMagusJob(draft,operation):undefined,conversationId:selectedConversationRef.current?.id});}}:undefined} prepareUnavailable={nativeDraftUnavailable}/>}

     {openRunRecord&&(pinnedReadOnly||selectedRecords&&!recordsExecutionAllowed
      ?<RunDetail conversationLink={runSourceReady?id=>jobConversationLink('local',id):undefined} sourceScope={pinned?JSON.stringify(['worker-source',pinned.sourceId]):JSON.stringify(['worker-source',managedRecordSource,managedRecordGeneration])} readOnly readRun={pinned?readPinnedRun:readManagedRun} connected={runSourceReady} viewActive={workspacePanelVisible} key={pinnedKey??JSON.stringify([selectedRecords?.key,managedRecordSource,managedRecordGeneration,section])} run={openRunRecord} onOpenWorkflow={openVisibleWorkflow} workflowOrigin={localWorkflowOrigin} onRefresh={()=>refreshSelectedRecords()} onError={onError}/>
      :<RunReview conversationLink={id=>jobConversationLink('local',id)} viewActive={workspacePanelVisible} draftScope={pinned?JSON.stringify(['worker-source',pinned.sourceId]):runDraftScope} legacyDraftScopes={workerSourceId?[legacyRunDraftScope]:[]} onOpenWorkflow={openVisibleWorkflow} workflowOrigin={localWorkflowOrigin} connected={worker&&!disconnected} key={pinnedKey??section} run={openRunRecord} environments={environments} onRefresh={()=>selectedRecords?refreshSelectedRecords():refresh()} onError={onError} onReplace={run=>{if(currentRunAction()&&pinnedViewIsCurrent())replaceTask(run);}} theme={settings.theme}/>)}

     {section==='roadmap-history-run'&&(roadmapRun&&roadmapRun.scope===workflowHistoryScope&&roadmapRun.selection===conversationSelectionSeq.current&&selectedConversationRef.current?.taskId===roadmapRun.request.taskId?(()=>{
       const {record,request}=roadmapRun,{origin}=request,binding=record.studio_workflow_binding;
       return <section className="page" data-testid="original-roadmap-run"><header className="page-heading"><div><h1>{record.name}</h1><p>{record.engine} · {record.id} · {record.status}</p></div>
        {binding&&<Button data-testid="open-tool-workflow-step" onClick={()=>{if(currentRunAction()&&liveWorkflowHistoryScope.current===roadmapRun.scope&&roadmapRun.selection===conversationSelectionSeq.current&&sectionRef.current==='roadmap-history-run')void openToolWorkflow({run_id:record.id,kind:origin.kind,origin:{sourceId:origin.sourceId,...(origin.generation?{generation:origin.generation}:{})},binding});}}>{t('返回计算流程')}</Button>}
       </header>{'kind' in record&&record.job_id&&<p>{t('作业编号')} · {record.job_id}</p>}<p>{t('原作业回执（只读）')} · <code>{record.directory}</code></p></section>;
      })():<EmptyState title={t('无法核对原作业记录。')} body={t('请返回原会话，在执行记录中重新核对。')}/>)}

      {section==='home'&&<div className="home-page">
      <div className="page-heading"><h1>{tr('计算工作区')}</h1></div>
      {retainedTask&&<section className="continue-work">
       <h2>{t('继续工作')}</h2>
       <button data-control="row" className="home-row" aria-label={t('打开当前计算流程')+' · '+retainedTask.name} onClick={()=>go('agent-task:'+retainedTask.id)}>
        <GitBranch size={19} aria-hidden="true"/><span><strong>{retainedTask.name}</strong><small>{t(retainedTask.review?.status==='ready'?'参数已复核，等待运行设置':'流程草稿，等待完善与复核')}</small></span><ArrowUpRight size={16} aria-hidden="true"/>
       </button>
      </section>}
      <section className="home-section home-preparation" aria-labelledby="home-preparation-title">
       <div className="section-heading"><h2 id="home-preparation-title">{t('计算准备')}</h2></div>
       <div className="home-actions">
        <Button data-testid="home-connect-ssh" aria-haspopup="dialog" onClick={()=>openResourceChooser('connect-ssh')}><Terminal size={16} aria-hidden="true"/>{t('连接集群')}</Button>
        <Button data-testid="home-configure-ssh" aria-haspopup="dialog" onClick={()=>openResourceChooser('add-ssh')}><Plus size={16} aria-hidden="true"/>{t('添加 SSH 集群')}</Button>
        {homeVisible&&<Button data-testid="open-accounts" aria-haspopup="dialog" onClick={()=>openAccounts()}><KeyRound size={16} aria-hidden="true"/>{t('账号与 API')}</Button>}
        {homeSshService&&<Button data-testid="home-ssh-service" aria-haspopup="dialog" onClick={()=>configureTerminalSsh({...homeSshService,section:'service'},homeSshService.connectionId)}><Server size={16} aria-hidden="true"/>{t('SSH 作业服务设置')}</Button>}
        {worker&&!disconnected&&<>
         <Button data-testid="home-environments" onClick={()=>void go('environments')}>{t('计算环境')}</Button>
         {homeQueueTarget&&<Button data-testid="home-queue-settings" onClick={()=>openQueueSettings(homeQueueTarget)}>{t('队列设置')}</Button>}
        </>}
       </div>
      </section>
      {recentConversations.length>0&&<section className="home-section">
       <div className="section-heading"><h2>{t('最近会话')}</h2></div>
       <div className="recent-conversations">{recentConversations.map(conversation=>{
        const listedInSidebar=sidebarConversationIds.has(conversation.id),Row=listedInSidebar?'div':'button';
        return <Row className="home-row" key={conversation.id} {...listedInSidebar?{}:{type:'button' as const,'data-control':'row',disabled:deleting,onClick:()=>void chooseConversation(conversation)}}>
         <MessageSquare size={16} aria-hidden="true"/><span>{conversation.name}</span>{!listedInSidebar&&<ChevronRight size={14} aria-hidden="true"/>}
        </Row>;
       })}</div>
      </section>}
      <section className="home-section">
       <div className="section-heading"><h2>{t('最近运行')}</h2></div>
       <div className="recent-runs">{allJobs.slice(0,5).map(job=><button type="button" className="home-row" data-control="row" key={job.key} data-job-key={job.key} disabled={!canOpenRecord(job.location)} onClick={()=>void openJob(job,'records')}>
         <Activity size={16} aria-hidden="true"/><span>{job.run.name}<small>{t(job.location==='cluster'?'集群':'本地')} · {job.run.engine}{(recordObservations[job.location].stale||recordObservations[job.location].sourceChanged)&&' · '+t('运行状态待核对')}</small></span><Badge status={job.run.status}/>
        </button>)}{!allJobs.length&&<p className="muted">{t(recordObservations.local.loaded&&recordObservations.cluster.loaded?'尚无运行记录':'尚未读取运行记录')}</p>}</div>
      </section>
      <Disclosure className="home-disclosure" variant="section" summary={t('按任务开始')}><TaskCards onOpen={openWorkflow}/>{plans.length>0&&<div className="saved-plans">{plans.map(plan=><button data-control="row" key={plan.id} onClick={()=>go('plan:'+plan.id)}><GitBranch size={15}/>{plan.name}<small>{t('草稿 · 尚未执行')}</small></button>)}</div>}</Disclosure>
      <Disclosure className="home-disclosure" variant="section" summary={t('运行统计')}>
       <div className="home-statistics">
        {!statusKnown&&<span className="muted" id="home-stat-observation">{t('运行状态待核对')}</span>}
        <HelpTip label={t('运行统计')} content={t('统计包含当前作业服务已读取的本地与集群记录；连接中断时保留上次记录。')}/>
        <dl className="stat-grid" aria-describedby={statusKnown?undefined:'home-stat-observation'}>{['running','queued','succeeded','unknown'].map(status=><div className="stat" key={status}><dt>{statusLabel(status)}</dt><dd><strong>{statusKnown?allJobs.filter(job=>job.run.status===status).length:'—'}</strong></dd></div>)}</dl>
       </div>
      </Disclosure>
      <section className="home-section tools-directory" data-testid="tools-directory" aria-labelledby="workspace-tools-title">
       <div className="section-heading"><h2 id="workspace-tools-title">{t('工具与资源')}</h2></div>
       {[{id:'pinned',label:'常用工具',tools:pinnedToolIds,pages:[],collapsible:false},...toolGroups].map(group=>{
        const pinned=group.id==='pinned';
        const visibleTools=pinned?group.tools:group.tools.filter(id=>!pinnedToolIds.includes(id));
        if(!visibleTools.length&&!group.pages.length)return null;
        const links=<div className="tool-directory-grid">
         {visibleTools.map(id=>{const tool=tools.find(value=>value.id===id)!;return <Tooltip asChild key={id} content={id==='magus'?magusText('overview.description'):t(tool.description)}>
          <button type="button" data-control="row" data-testid={'open-tool-'+id} onClick={()=>go('tool:'+id)}><ModuleIcon module={id}/><strong>{tool.id==='magus'?magusText('overview.title'):t(tool.name)}</strong><ChevronRight size={16} aria-hidden="true"/></button>
         </Tooltip>;})}
         {group.pages.map(id=><button type="button" data-control="row" key={id} data-testid={'open-directory-'+id} onClick={()=>go(id)}><ModuleIcon module={workspaceModule(id)}/><strong>{t(sections.find(value=>value[0]===id)?.[1]||id)}</strong><ChevronRight size={16} aria-hidden="true"/></button>)}
        </div>;
        return group.collapsible?<Disclosure className="tool-directory-group" key={group.id} data-testid={'tool-directory-'+group.id} variant="section"
         summary={t(group.label)} open={toolManagementOpen} onToggle={event=>setToolManagementOpen(event.currentTarget.open)}>{links}</Disclosure>:
         <section className="tool-directory-group" key={group.id} data-testid={pinned?'directory-pinned-tools':undefined}><h3>{t(group.label)}</h3>{links}</section>;
       })}
      </section>
     </div>}
     {section==='bias'&&<div className="page"><div className="page-heading"><h1>{tr('Bias 实验室')}</h1></div>{(()=>{const current=agentTasks.find(task=>task.id===selectedConversationRef.current?.taskId);return current?<><button className="button" onClick={()=>setSection('agent-task:'+current.id)}>{tr('返回当前计算流程')}</button><PygasTaskComposer key={current.id+':'+(current.composition?.graphPath||'auto')} task={current} worker={worker} language={settings.language||'zh-CN'} onSaved={()=>refresh()} onError={onError} onDiscussion={askAgent} customCvInvoke={customCvInvoke} customProvider={agentProvider} onCustomDiscussion={request=>void discussCustomCv(request)} importAsset={importCompositionAsset}/></>:<div className="button-row"><button className="button primary" onClick={()=>{setAgentVisible(true);setPlanningMode(true);askAgent(tr('请基于我的实际体系准备 pyGAS CV/Bias 组合流程，使用已登记类库，展示参数供审阅；不构建、不运行。'));}}>{tr('生成计算流程')}</button></div>;})()}</div>}
     {section==='training'&&<div className="page training-page">
      <div className="page-heading"><h1>{tr('模型与训练')}</h1></div>
       <div className="model-grid">{Object.entries(trainingDraftEngines).map(([id,engineIds])=><section className="card" key={id}>
        <h2>{id==='nep'?'NEP':'HotPP'}</h2>
        <div className="button-row">{engineIds.map(engine=><Button key={engine} data-testid={'prepare-engine-'+engine} disabled={!!nativeDraftUnavailable} disabledReason={nativeDraftUnavailable} onClick={()=>openToolDraft(engine)}>{t(engine.endsWith('.train')?'训练':engine.endsWith('.eval')?'独立测试':'导出')}</Button>)}</div>
       </section>)}</div>
       <p className="muted">{t('如需准备训练、评估或导出，请在对话中向助手说明数据、模型和目标。')}</p>
      <RunTable items={trainingRuns} selected={selected} canOpen={canOpenRecord('local')} onOpen={run=>void openJob({key:'local:'+run.id,location:'local',run})}/>
     </div>}
     {section==='editor'&&<div className="editor-workspace">
      <div className="toolbar">
       <input value={editor.name} aria-label={tr('文件路径')} onChange={e=>setEditor({...editor,name:e.target.value})}/>
       {openFileWorkspaceControl}<button className="button" disabled={!worker||!fileProject||!!editorSave} onClick={()=>void saveInput().catch(error=>operationFailed('editor.save-project-input',error))}><Save size={14}/>{tr('保存到项目输入')}</button>
       <button className="button" disabled={!!editorSave} onClick={()=>void saveInput('windows').catch(error=>operationFailed('editor.save-windows',error))}>{tr('另存到 Windows')}</button>
       <LoadingFeedback busy={!!editorSave} label={tr('正在保存输入文件…')}/>
       <HelpTip label={tr('打开源码')} content={tr('Python 源码不会在前端执行')}/>
      </div>
      <CodeEditor onLineSelection={setEditorLineRange} value={editor.source} onChange={v=>{if(v===editorSource.current)return;setEditor(old=>({...old,source:v}));setEditorDirty(true);}} theme={settings.theme}/>
      {editor.id&&!editorDirty&&<EvidenceSelection comparable range={editorLineRange} source={{kind:'editor',id:editor.id}} text={editor.source}/>}
      <div className="editor-path">{editor.path||t('未保存')}{editor.path&&editorDirty&&<span>{t('未保存')}</span>}</div>
     </div>}
     {section==='assets'&&<div className="page">{openFileWorkspaceControl}
      <AssetInspector projectId={fileProject?.id||''} environments={environments} worker={worker&&!disconnected} workerScope={assetWorkerScope} onSaved={()=>void refresh()} onReviewAssets={reviewProjectAssets}/>
      <section ref={projectAssetList} tabIndex={-1} aria-label={t('已登记的项目资产')} data-testid="registered-project-assets">
      {projectAssets.length>0&&<ul className="asset-list registered-assets">
       {projectAssets.map(asset=><li className="asset-row" key={asset.id}>
        <Database size={17} aria-hidden="true"/><div><strong>{asset.name}</strong><small>{asset.path}</small></div><span className="tag">{asset.kind}</span><span className="mono">{asset.sha256.slice(0,12)}</span>
       </li>)}
      </ul>}</section>
      <StructureBuilder projectId={fileProject?.id||''} environments={environments} worker={worker&&!disconnected} workerScope={assetWorkerScope} onSaved={()=>void refresh()}/>
      <MaterialsProjectSearch projectId={fileProject?.id||''} environments={environments} worker={worker&&!disconnected} workerScope={assetWorkerScope} onSaved={()=>void refresh()} onReviewAssets={reviewProjectAssets}/>
     </div>}
     {section==='environments'&&<ComputeEnvironments worker={worker&&!disconnected} workerGeneration={workerHydrationEpoch.current} environments={environments} onRefresh={()=>refresh()} onConnect={openComputeResources} onManual={newEnvironment} onAgent={text=>askAgent(text,undefined,setupGuidance('environment.probe',t('计算环境探测')))} onCluster={openComputeResources} onError={onError}/>}
     {section==='compute-resources'&&<ComputeResourceConsole onConnections={openComputeResources} onConnectSsh={connectConsoleSsh} onOpenTerminal={openConsoleTerminal} onOpenConversation={channel=>void openConsoleConversation(channel)} onWorkspace={openConsoleWorkspace} onUseForWorkflow={resource=>usePublishedWorkflow({connectionId:resource.connectionId!,profileId:resource.profileId,profileVersion:resource.profileVersion})} onTools={openResourceTools} onGuide={openResourceGuide} onConfigure={(resource,section)=>configureTerminalSsh({profileId:resource.profileId,profileVersion:resource.profileVersion,section},resource.connectionId||undefined)}/>}
     {section==='ssh'&&<ClusterPage conversationId={selectedConversationId||undefined} onOpenConversation={()=>selectPanel('agent')} clusterProfileSchema={clusterProfileSchema} key={clusterSettingsSource||workerHydrationEpoch.current} sourceId={clusterSettingsSource} workerGeneration={workerHydrationEpoch.current} visible={workspacePanelVisible} selectedClusterId={clusterLocation?.clusterId} focusSection={clusterLocation?.focusSection} serviceVersion={serviceVersion} onAuthenticate={openSshGuide} onConnectCompute={connectWorker} onReviewWorkerUpdate={reviewOriginalWorkerUpdate} worker={worker&&!disconnected} project={project} settings={settings} draft={clusterDraft} onQueueTest={text=>{const chat=selectedConversationRef.current;openAgentDraft({text,provider:chat?.provider??agentProvider,threadId:chat?.threadId??null});}} onError={onError} onRefresh={()=>void refresh()} onAgent={askAgent} onRun={id=>{if(!currentRunAction())return;const run=visibleClusterRuns.find(row=>row.id===id);if(run&&recordObservations.cluster.sourceId===clusterSettingsSource)void openJob({key:'cluster:'+id,location:'cluster',run});else onError(Error(t('请先连接此作业的原计算服务并刷新作业记录。')));}} onTerminal={startClusterTerminal}/>}
     {section==='extensions'&&<div className="page"><ToolPackagesPanel onOpenConversation={()=>selectPanel('agent')} key={selectedConversationId||agentProvider} provider={agentProvider} onSelect={selectToolSkill}/></div>}
     {section==='skills'&&<><div className="skill-navigation"><Button size="sm" onClick={()=>go('relations')}>{t('工具关系图')}</Button></div><SkillsWorkbench conversationId={selectedConversationId||undefined} onOpenConversation={()=>selectPanel('agent')} provider={agentProvider} settings={settings} onSaved={setSettings} selected={skill} onSelect={selectToolSkill} onError={onError}/></>}
     {section.startsWith('task:')&&!runSourceReady&&pinned&&(()=>{
       const restore=ownsPinned&&pinned.task&&restoreOriginalRun(retainedTask,pinned.originalId,'local');
       return <div className="page" data-testid="run-record-unavailable" data-observed="unconfirmed"><EmptyState title={t('运行记录尚待核对')}
        body={t(original?.retired?desktopTaskSourceNotice('local_compute_retired'):'请核对原作业服务；此记录不会改用当前连接。')} action={restore&&<Button onClick={restore}>{tr('恢复原作业服务')}</Button>}/></div>;
      })()}
      {section.startsWith('task:')&&!openRunRecord&&!pinned&&<div className="page" data-testid="run-record-unavailable" data-observed={runSourceReady?'current':'unconfirmed'}><EmptyState title={runSourceReady?'当前连接未返回此记录':'运行记录尚待核对'} body={runSourceReady?'当前连接已读取运行列表，但未返回此记录。请核对原作业服务；此提示不代表记录已被删除。':'尚未取得当前服务的运行记录。恢复原作业服务后再核对，当前页面将保留。'} action={<Button disabled={connecting} disabledReason={t('处理中…')} onClick={()=>selectedRecords||worker?void refreshSelectedRecords():void connectWorker()}>{tr(selectedRecords||worker?'同步记录':'恢复原作业服务')}</Button>}/></div>}
     {entityMissing&&<div className="page"><EmptyState title="找不到该页面" body="内容尚未加载或已不存在。" action={<Button onClick={()=>go('home')}>{tr('返回工作台')}</Button>}/></div>}
    </ViewBoundary></div>
    {bottomExpanded&&<PaneDivider pane="bottom" className="bottom-resize" label={t('调整终端高度')} orientation="horizontal" value={bottomHeight} min={90} max={380} reverse onChange={setBottomHeight}/>}
    <div className={"bottom-panel "+(bottomExpanded?'':'is-collapsed')} data-testid="bottom-panel" style={bottomExpanded?{'--bottom-height':bottomHeight+'px'} as React.CSSProperties:undefined}>
     <div className="bottom-tabs">
      <Button ref={dockToggle} variant="ghost" className="bottom-collapse" data-testid="toggle-bottom-panel" aria-expanded={bottomExpanded} aria-controls="workspace-terminal"
       aria-keyshortcuts="Control+J" tooltip={t(bottomExpanded?'收起':'展开')+' · '+shortcutLabel('bottom')} onClick={toggleBottomPanel}>
       <Terminal size={15} aria-hidden="true"/>{t('终端')}{bottomExpanded?<ChevronDown size={14} aria-hidden="true"/>:<ChevronUp size={14} aria-hidden="true"/>}
      </Button>
     </div>
     <div id="workspace-terminal" className="terminal-holder" hidden={!bottomExpanded}>
       {(terminalMounted||terminalPanelVisible)&&<ViewBoundary title={t('共享终端面板暂时无法显示')}>
        <SharedTerminalPanel activeResource={computeResource} activeResourceLabel={computeResourceLabel} connectionLabels={Object.fromEntries(managed.resources.flatMap(row=>row.kind==='ssh'&&row.connectionId?[[row.connectionId,row.name]]:[]))} visible={terminalPanelVisible} request={terminalRequest} canShare={!agentBusy&&!sessionSelection?.pending} provider={agentProvider} draftForHandoff={draftForTerminalHandoff} onConversationPrepared={terminalConversationPrepared} onConfigureSsh={configureDockSsh} onServiceEnvironmentHelp={helpWithSshServiceEnvironment} onHandoffLesson={moveHandoffLesson} onUseForWorkflow={usePublishedWorkflow} onConnectResources={openComputeResources} resourceScope={computeResourceScope} onResourceChange={acceptComputeResource} onError={onTerminalError}/>
       </ViewBoundary>}
      </div>
     </div>
    <footer className="statusbar">
     {managedPending&&<span role="status" data-testid="managed-resources-pending">{t('托管资源状态待核对')}</span>}
     {refreshFeedback?.status==='loading'&&<LoadingState inline label={t('正在同步记录…')} data-testid="manual-refresh-feedback"/>}
     {refreshFeedback&&(refreshFeedback.status==='partial'||refreshFeedback.status==='failed')&&
      <span role="status" data-testid="manual-refresh-feedback">{t(refreshFeedback.status==='partial'?'部分记录未刷新':'记录刷新失败')}{refreshFeedback.at&&' · '+new Date(refreshFeedback.at).toLocaleTimeString()}</span>}
     <span data-testid="current-compute-resource-status"><i className={resourceOnline?'online':''}/>{hostedSummary|| (isSshResource(computeResource)?computeResource.kind==='ssh-connection'?sshSummary(computeResource):<>{tr(computeResource.workflowReady?'SSH 作业服务已连接':computeResource.processStatus==='exited'?'SSH 终端已退出':computeResource.processStatus==='expired'?'SSH 终端访问已过期':computeResource.processStatus==='running'&&computeResource.alive===true?'SSH 终端已打开':'SSH 终端状态未知')}{computeResource.alive===true&&' · '+tr(computeResource.operator==='human'?'由你操作':computeResource.operator==='agent'?'由 Agent 操作':'操作权限待核对')}</>:tr(workerNotice||(disconnected?'连接中断 · 状态未知':worker?(serviceVersion==='current'?'作业服务已连接':serviceVersion==='different'?'作业服务已连接 · 服务版本不同':'作业服务已连接 · 服务版本未核对'):'作业服务未连接')))}</span>
     {runProject?.authoring_only&&<span>{tr('草稿工作区')}</span>}
    </footer>
   </main>
   {<>{agentVisible&&<PaneDivider pane="agent" className="agent-divider" label={t('调整对话与内容比例')} value={displayAgentWidth} min={260} max={paneMax} reverse={!centerLayout} onChange={conversationWorkspace?setAgentWidth:setOverviewAgentWidth}/>} <ViewBoundary title={t('Agent 对话面板暂时无法显示')}><MagusAgentYaml.Provider value={{canAdopt:token=>!!magusAgentDraft(magusScope,token),adopt:(token,text)=>void openAgentMagusYaml(token,text)}}><Agent {...localConversationProps} attentionTarget={!modal&&!command&&!guideShowing?attentionTarget:undefined} activity={selectedLocalConversation&&!modal&&!command&&!guideShowing?activityByConversation.get(selectedLocalConversation.id):undefined} setupProviderChoice={guideProvider} onSetupReply={setGuideReply} onCollapse={needsPanelSelection?undefined:collapseAgent} visibleWorkflowId={workspacePanelVisible&&section.startsWith('agent-task:')&&agentTasks.some(task=>task.id===section.slice(11))?section.slice(11):null} onOpenOriginalRun={openChatOriginalRun} onOpenCluster={()=>void go('ssh')} computeConnected={worker&&!disconnected} computeResource={computeResource} workspaceProfileId={flowWorker?.kind==="ssh"?flowWorker.profileId:undefined} planningPending={planningPending} planningPreference={planningPreference} onComputeResource={acceptComputeResource} onConnectCompute={openComputeResources} showComputeConnectionAction={false} onReviewWorker={connectWorker} onReviewWorkerUpdate={reviewOriginalWorkerUpdate} conversationGroupId={chatGroupId} onOpenAccounts={openAccounts} onProviderChange={setAgentProvider} onAttachmentClear={()=>setSkill(undefined)} onAttachmentConsumed={id=>setSkill(current=>current?.attachmentId===id?undefined:current)} onNewConversation={retryNewConversation} hidden={!agentPanelVisible} sessionSelection={sessionSelection} onConversation={acceptConversationWithToolPlan} onReviewResourceTool={canReviewToolSetup?()=>setToolSetup(toolSetupReview):undefined} missingWorkflowToolQuestion={pendingWorkflowTool?{...pendingWorkflowTool,onAnswer:action=>{setWorkflowToolQuestion(previous=>previous?.id===pendingWorkflowTool.id?null:previous);if(action==='setup')openMissingResourceTool(activeFlow,pendingWorkflowTool.tool);}}:undefined} onBusyChange={setAgentBusy} planningMode={planningMode} onPlanningModeChange={setPlanningMode} projectId={projectId} onOpenTask={id=>{setSection('agent-task:'+id);setAgentVisible(true);}} intent={agentIntent} context={context} onError={onError} skill={skill} width={displayAgentWidth} onOpenRun={id=>openWorkflowRun(id,'local',activeFlow)}/></MagusAgentYaml.Provider></ViewBoundary></>}
  </div></section></div>
  {guidePage&&guideInfo&&<div className="setup-layer" hidden={!!lesson}><SetupAssistant key={guideResetGeneration.current} info={guideInfo} page={guidePage} settings={settings} resource={computeResource} clusterGuide={clusterGuide} agentBusy={agentBusy} reply={guideReply} onReply={setGuideReply} onPreferences={guidePreferences} onProgress={guideProgress} onConnect={connectFromGuide} onVisit={visitFromGuide}/></div>}
  {toolSetup&&(!toolSetup.conversationId||selectedConversationId===toolSetup.conversationId)&&<div hidden={!!toolSetupReturn}><Modal title={t('配置资源工具')} wide onClose={()=>closeResourceTools()}>
   <ResourceToolSetup conversationId={selectedConversationId||undefined} key={`${toolSetup.profileId}:${toolSetup.profileVersion}:${toolSetup.taskId||''}`} resourceId={'ssh:'+toolSetup.profileId} profileVersion={toolSetup.profileVersion} resourceName={toolSetup.name} initialRoute={toolSetup.route} initialMagusOperation={toolSetup.magusOperation} magusInput={toolSetup.magusInput} temporary={toolSetup.temporary} onBindTemporary={toolSetup.temporary?bindTemporaryTool:undefined} missingTool={toolSetup.missing} newPlanAfter={toolSetup.newPlanAfter} suspended={!!toolSetupReturn} onClose={()=>closeResourceTools(true)} onDiscuss={discussResourceTool} onConfigureTarget={configureResourceToolTarget} onRoute={route=>{setToolSetup(old=>old?.profileId===toolSetup.profileId&&old.profileVersion===toolSetup.profileVersion?{...old,route}:old);if(guidePage&&lesson?.destination==='resource-tools')rememberCluster(toolSetup,'resource-tools',route);}}/>
  </Modal></div>}
  {deleteTarget&&<ConfirmDialog title={t('删除对话')} target={deleteTarget.name}
   consequence={t('删除此会话及附带流程页面。已提交作业和计算文件保留。')} confirmLabel={t('确认删除')} tone="danger"
   pending={deleting} disabled={replying(deleteTarget)} onConfirm={()=>void deleteConversation()} onCancel={()=>{if(!conversationDeletion.current)setDeleteTarget(null);}}/>}
  {(modal==='conversation-search'||modal==='chat-project'&&chatGroupFromSearch)&&<Modal title={t('搜索会话')} onClose={closeConversationSearch}>
    <div data-testid="conversation-search-surface">
     {historyEnabled&&<button className="text-button" type="button" aria-expanded={searchHistoryBody} onClick={()=>setSearchHistoryBody(previous=>!previous)}>{t(searchHistoryBody?'搜索会话':'搜索聊天正文')}</button>}
     {historyEnabled&&searchHistoryBody?<><p className="muted">{project?.name||t('未绑定项目')}</p><ConversationHistorySearch scope={{projectId:projectId||null}} conversations={conversations} onOpen={anchor=>void openHistoryLocation(anchor)}/></>:<>
      <label className="conversation-search"><Search size={16} aria-hidden="true"/><input autoFocus data-testid="conversation-search-input" aria-label={t('搜索会话')} placeholder={t('搜索会话')} value={conversationSearch} onChange={event=>setConversationSearch(event.target.value)}/></label>
      <div className="history-conversations conversation-sidebar" data-testid="conversation-search-results">
       {conversationSearchResults.map(conversation=>conversationRows.byId.get(conversation.id))}
       {!conversationSearchResults.length&&!archivedConversations.length&&<p className="muted">{t('没有匹配的会话')}</p>}
       {!!archivedConversations.length&&<Disclosure variant="section" summary={t('已归档会话')}>{archivedConversations.map(conversationRow)}</Disclosure>}
      </div>
     </>}
     {!!chatGroups.length&&<Disclosure variant="section" summary={t('会话分组')}>
      <div className="history-conversations">{chatGroups.map(group=><Button key={group.id} size="sm" onClick={()=>startGroupConversation(group.id,true)}>
       {t('在分组中新建对话')+' · '+group.name}
      </Button>)}</div>
     </Disclosure>}
     <Button onClick={()=>openChatGroup(true)}><Plus size={16} aria-hidden="true"/>{t('新建会话分组')}</Button>
     {fsmEdgesFor('history')}
    </div>
   </Modal>}
  {groupDeleteTarget&&<ConfirmDialog title={t('删除会话分组')} target={groupDeleteTarget.name}
   consequence={t('组内会话将保留在“未分组会话”中，计算流程与运行记录保留。')} confirmLabel={t('删除分组')} tone="danger"
   pending={groupDeleting} onConfirm={()=>void deleteConversationGroup()} onCancel={()=>{if(!groupDeletion.current)setGroupDeleteTarget(null);}}/>}
  {modal==='chat-project'&&<Modal title={t('新建会话分组')} onClose={closeChatGroup} closeDisabled={busy}><label>{t('分组名称')}<input autoFocus aria-label={t('会话分组名称')} value={groupName} onChange={e=>setGroupName(e.target.value)} maxLength={60}/></label><p className="muted">{t('分组仅用于整理会话；计算项目负责执行范围与授权。')}</p><button className="button primary" disabled={busy||!groupName.trim()} onClick={()=>void createChatGroup()}>{t('创建分组')}</button></Modal>}
  {command&&<Modal title={t('搜索与命令')} onClose={closePalette}>
    <input autoFocus data-testid="workspace-command-search" aria-label={t('搜索页面、引擎或任务…')} placeholder={t('搜索页面、引擎或任务…')} value={paletteSearch} onChange={event=>setPaletteSearch(event.target.value)}/>
    <div className="command-list">
     {computeConnectionCommandMatches(paletteSearch)&&<button type="button" data-control="row" disabled={paletteBlocked} onClick={()=>{closePalette();openComputeResources();}}><PlugZap size={17} aria-hidden="true"/>{t('连接计算资源…')}<ChevronRight size={13} aria-hidden="true"/></button>}
     <ConversationCommands query={paletteSearch} blocked={paletteBlocked} onDismiss={closePalette} onNewConversation={newConversation} onShowConversations={openConversationSearch}/>
      {matchesCommand('打开源码',t('打开源码'),'editor','source')&&<button type="button" data-control="row" aria-label={t('打开源码')} disabled={paletteBlocked} onClick={()=>{closePalette();void openEditorFile();}}><FileCode2 size={17} aria-hidden="true"/>{t('打开源码')}</button>}
     {(['sidebar','bottom','settings','help'] as const).filter(id=>
       (id!=='sidebar'||windowWidth>=1180)&&matchesCommand(workspaceShortcuts[id].label,t(workspaceShortcuts[id].label),shortcutLabel(id))
      ).map(id=><button type="button" data-control="row" key={id} disabled={paletteBlocked} onClick={()=>{closePalette();shortcutActions[id]();}}>
       {t(workspaceShortcuts[id].label)}<kbd aria-hidden="true">{shortcutLabel(id)}</kbd>
      </button>)}
     {sections.filter(([id,label])=>matchesCommand(id,label,t(label),...(id==='home'?['tools','tools & resources',t('工具与资源'),'工具与资源']:[]))).map(([id,label,Icon])=><button type="button" data-control="row" key={id} disabled={paletteBlocked} onClick={async()=>{if(await go(id))closePalette();}}><Icon size={17} aria-hidden="true"/>{t(label)}<ChevronRight size={13} aria-hidden="true"/></button>)}
     {allJobs.filter(job=>matchesCommand(job.run.name)).slice(0,8).map(job=><button type="button" data-control="row" key={job.key} disabled={paletteBlocked||!canOpenRecord(job.location)} onClick={()=>{closePalette();void openJob(job,'commands');}}><Activity size={17} aria-hidden="true"/>{job.run.name}<Badge status={job.run.status}/></button>)}
     {conversations.filter(conversation=>conversationMatchesQuery(conversation,paletteSearch)).slice(0,8).map(conversation=><button type="button" data-control="row" key={'conversation:'+conversation.id} disabled={paletteBlocked} onClick={()=>{closePalette();void chooseConversation(conversation);}}><MessageSquare size={17} aria-hidden="true"/>{conversation.name}<ChevronRight size={13} aria-hidden="true"/></button>)}
     {tools.filter(tool=>matchesCommand(tool.id,tool.name,t(tool.name),...tool.engines)).map(tool=><button type="button" data-control="row" key={'tool:'+tool.id} disabled={paletteBlocked} onClick={async()=>{if(await go('tool:'+tool.id))closePalette();}}><ModuleIcon module={tool.id}/>{tool.id==='magus'?magusText('overview.title'):t(tool.name)}<ChevronRight size={13} aria-hidden="true"/></button>)}
     <WorkbenchImageCommand query={paletteSearch} busy={imageSaving} onDismiss={closePalette} onBusy={setImageSaving} onSaved={setImageReceipt} onError={onError}/>
    </div>{!imageSaving&&fsmEdgesFor('search')}
   </Modal>}
  {modal==='shortcuts'&&<Modal title={t('键盘快捷键')} onClose={()=>setModal('')}>
   <dl className="workspace-shortcut-list" data-testid="workspace-shortcuts">
    {(Object.keys(workspaceShortcuts) as WorkspaceShortcut[]).map(id=><div key={id}>
     <dt>{t(id==='sidebar'&&windowWidth<1180?'搜索会话':workspaceShortcuts[id].label)}</dt><dd><kbd>{shortcutLabel(id)}</kbd></dd>
    </div>)}
    <div><dt>{t('关闭当前浮层')}</dt><dd><kbd>Esc</kbd></dd></div>
   </dl>
  </Modal>}
  {imageReceipt?.status==='saved'&&<Modal title={t('工作台图像已保存')} onClose={()=>setImageReceipt(null)}><p>PNG · {imageReceipt.width} × {imageReceipt.height} · {imageReceipt.bytes} bytes</p><p className="mono">{imageReceipt.path}</p><small className="mono">SHA256 · {imageReceipt.sha256}</small><button className="button" onClick={()=>setImageReceipt(null)}>{t('关闭')}</button></Modal>}
  {cliRequired&&<CliRuntimeDialog provider={cliRequired.provider} readiness={cliRequired} onClose={()=>setCliRequired(null)} onReady={()=>{const provider=cliRequired.provider;setCliRequired(null);openAccounts(provider);}}/>}
  {modal==='accounts'&&<Modal title={t('账号与 API')} onClose={()=>setModal('')}><AccountCenter provider={accountsProvider} busy={agentBusy} onError={onError}/></Modal>}
  {renameTarget&&<Modal title={t('重命名会话')} onClose={()=>{if(!renaming)setRenameTarget(null);}}><label>{t('会话简称')}<input autoFocus data-testid="conversation-name" maxLength={60} value={conversationName} disabled={renaming} onChange={e=>setConversationName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)void renameConversation();}}/></label><div className="button-row"><button className="button" disabled={renaming} onClick={()=>setRenameTarget(null)}>{t('取消')}</button><button className="button primary" disabled={renaming||!conversationName.trim()} onClick={()=>void renameConversation()}>{t('保存名称')}</button></div></Modal>}
  {modal==='environment'&&<Modal title={tr("注册独立科学环境")} wide onClose={()=>setModal('')}>
   <p className="muted">{tr("填写 Linux 绝对路径。executables 支持 python、gpumd、gpu-sampling、nep、hotpp、pygas；repositories 支持 pydyn、pygas、hotpp。")}</p>
   <Field label={t('高级 JSON 配置')} error={environmentJsonError}>
    {props=><textarea {...props} className="json-input" value={environmentDraft} onChange={e=>{setEnvironmentDraft(e.target.value);setEnvironmentJsonError('');}}/>}
   </Field>
   <Button variant="primary" loading={busy} disabledReason={t('处理中…')} onClick={()=>void saveEnvironment()}>{tr("保存环境")}</Button>
  </Modal>}
  {modal==='custom-fsm'&&customNode&&<CustomFsmSurface node={customNode} onClose={closeCustomFsm} onBack={customFsmTrail.length>1?()=>setCustomFsmTrail(previous=>previous.slice(0,-1)):undefined}>{fsmEdgesFrom(customNode.id)}</CustomFsmSurface>}
  {modal==='run'&&runDraft&&<Modal title={tr('高级：原生计算草稿')} wide closeDisabled={nativeDraftSaving} onClose={closeToolDraft}>
   <div data-testid="tool-native-draft">
    {nativeDraftStale&&<Notice compact severity="warning">{t('会话或作业服务已变化，请重新打开草稿。')}</Notice>}
    <div className="form-row">
     <label>{tr('计算名称')}<input disabled={runDirty||nativeDraftSaving||nativeDraftStale} value={runDraft.name||''} onChange={e=>updateRunDraft({...runDraft,name:e.target.value})}/></label>
     <label>{tr('引擎')}<input readOnly value={runDraft.engine}/></label>
    </div>
    <div className="form-row">
     <label>{tr('计算环境')}<select disabled={runDirty||nativeDraftSaving||nativeDraftStale} value={runDraft.environment_id||''} onChange={e=>updateRunDraft({...runDraft,environment_id:e.target.value})}><option value="">{tr('选择环境')}</option>{environments.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
     <label>{t('GPU 编号')}<input disabled={runDirty||nativeDraftSaving||nativeDraftStale} type="number" min={0} value={runDraft.gpu??''} onChange={e=>updateRunDraft({...runDraft,gpu:Number(e.target.value)})}/></label>
     <label>{tr('时长上限 · s')}<input disabled={runDirty||nativeDraftSaving||nativeDraftStale} type="number" min={1} value={runDraft.max_seconds??''} onChange={e=>updateRunDraft({...runDraft,max_seconds:Number(e.target.value)})}/></label>
    </div>
    <Field label={tr('完整任务描述 · inputs 是运行目录文件名 → 已授权源文件路径')} error={runJsonError&&t(runJsonError)}>
     {props=><textarea {...props} className="json-input" disabled={nativeDraftSaving} value={runJson} onChange={e=>{setRunJson(e.target.value);setRunJsonError('');}}/>}
    </Field>
    {runDirty&&<div className="button-row"><Button variant="primary" disabled={nativeDraftStale||nativeDraftSaving} onClick={applyRunJson}>{tr('应用 JSON')}</Button><span className="muted">{tr('存在未应用的 JSON 修改')}</span></div>}
    {runDraft.engine.startsWith('hotham.')&&<p className="muted">{tr('在 inputs 中填写本次 HotHam 作业的已授权源文件路径，包括脚本或配置引用的数据文件。')}</p>}
    <p className="muted">{tr('仅创建输入快照与草稿，不会提交作业。')}{' '}{tr('检查结果单独记录，可在授权范围内提交。')}</p>
    <Button data-testid="confirm-native-draft" variant={runDirty?'secondary':'primary'} loading={nativeDraftSaving} disabled={nativeDraftStale||runDirty} disabledReason={runDirty?t('存在未应用的 JSON 修改'):undefined} onClick={()=>void prepareNativeDraft()}>{tr('创建输入快照与草稿')}</Button>
   </div>
  </Modal>}
  {modal==='custom-fsm-upgrade'&&fsmUpgradePending&&<Modal title={t('软件前端已更新，自定义前端修改需重新加载。')} onClose={()=>setModal('')}>
   <div data-testid="custom-fsm-upgrade">
    <p>{t('已保留你的自定义按钮、节点和连线。你可以核对变化并确认当前版本。')}</p>
    <div className="custom-fsm-upgrade-actions">
     <Button data-testid="custom-fsm-upgrade-later" onClick={()=>setModal('')}>{t('稍后')}</Button>
     <Button data-testid="custom-fsm-upgrade-agent" onClick={requestCustomFsmRepair}>{t('请 Agent 协助修复')}</Button>
     <Button variant="primary" data-testid="custom-fsm-upgrade-differences" onClick={()=>{setModal('');showSettings('customization');}}>{t('查看差异')}</Button>
    </div>
   </div>
  </Modal>}
  {modal==='updates'&&<Modal title={t('软件更新')} onClose={()=>setModal('')}><SoftwareUpdate {...updates}/>{fsmEdgesFor('software-updates')}</Modal>}
  {modal==='settings'&&<Modal title={t('工作台设置')} wide closeDisabled={settingsSaving} onClose={closeSettings}><SettingsPage layoutKey={layoutKey} initialCategory={settingsCategory} frontendFsm={frontendFsm} onAskFsmRepair={requestCustomFsmRepair} updates={updates} onOpenComputeResources={openComputeConsole} onOpenCommands={openCommandPalette} onOpenSshCompute={openSshConfiguration} onOpenSkills={()=>{if(settingsSavingRef.current)return;closeSettings();setSection('skills');}} settings={settings} onChange={setSettings} onClose={closeSettings} onSavingChange={saving=>{settingsSavingRef.current=saving;setSettingsSaving(saving);}} onSaved={rememberSavedSettings} onPreferencesReset={acceptPreferenceReset} onError={onError}/>{!settingsSaving&&fsmEdgesFor('settings')}</Modal>}
  {guideShowing&&computeChooser&&guideKind&&<GuideSpotlight key={'choose-'+guideKind} step="choose-ssh" english={settings.language==='en'}/>}
  {computeChooser&&<ComputeConnectionChooser customNavigation={guideShowing?undefined:fsmEdgesFor('connect-compute')} initialCreate={computeChooser==='add-ssh'?'ssh':undefined} initialEdit={computeChooserEdit} suggestedWorkfileRoot={toolSchedulerDefaults?.root} activeResource={computeResource} managedResources={managed.resources} managedPending={managedPending} onSsh={connectSavedSsh} onManageSsh={openSshConfiguration} onOpenResourceConsole={guideShowing?undefined:openComputeConsole} onServiceChange={()=>void refreshComputeResource()} onProfileSaved={observeSavedSshProfile} onServiceEnvironmentHelp={helpWithSshServiceEnvironment} onClose={()=>{setComputeChooser(null);setComputeChooserEdit(undefined);setGuideKind(undefined);}}/>}
  {sshGuide&&<SshConnectionGuide request={sshGuide.request} language={settings.language} onClose={()=>closeSshGuide()} onReviewResources={sshGuide.standalone?openComputeConsole:undefined} onWorkerUpdate={sshGuide.standalone?undefined:()=>{if(conversationSelectionSeq.current!==sshGuide.selectionSeq||selectedConversationRef.current?.id!==sshGuide.conversationId)return;return reviewOriginalWorkerUpdate(sshGuide.taskId,()=>currentRunAction()&&(!pinned||ownsOriginalRunView(pinned)));}}/>}


  <CodexEnvImportDialog/>
 </div></EvidenceConversation.Provider></DiagnosticRepairContext.Provider>;
}
