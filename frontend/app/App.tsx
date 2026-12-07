import {magusCpu} from '../features/tools/MagusMatterSim';
import MonitorAttention from '../features/runs/MonitorAttention';
import type {ComputeConsoleChannel,ComputeConsoleResource,ComputeConsoleTerminal,ManagedResource,MonitorNotice} from '../../contracts/dto/managed-compute';
import {NextConversationAttention,type AttentionValue} from '../features/conversations/ConversationAttention';
import {activityKey,nextConversationAttention,useConversationActivity} from '../features/conversations/useConversationActivity';
import type {ConversationAttentionTarget} from '../../contracts/dto/conversation-activity';
import {useManagedResources} from '../features/compute/useManagedResources';
import CodexEnvImportDialog from '../features/conversations/CodexEnvImportDialog';
import GuideSpotlight from '../features/onboarding/GuideSpotlight';
import SetupLesson,{type SetupLessonLocation} from '../features/onboarding/SetupLesson';
import type {StudioResponse} from '../../contracts/dto/ipc';
import type {SetupGuideInfo,SetupPage,SetupProgress,SetupProgressRequest} from '../../contracts/dto/setup-guide';
import type {ModelReply,SetupPreferences,SetupVisit} from '../features/onboarding/SetupAssistant';
import {CircleHelp} from 'lucide-react';
import product from "../../contracts/product.json";
import type {DeleteConversationGroupRequest,DeleteConversationGroupResult} from '../../contracts/dto/agent';
import {savedSshChoice,sshConnectionCode,sshStateLabel} from "../features/compute/ssh-connection-types";
import {taskWorkerSource,unboundWorkflow} from '../../contracts/compute/task-worker-binding.mjs';
import type {DiagnosticRepairRequest} from '../features/diagnostics/repair-request.mjs';
import {computeResources,resourceWorkspaces,sshConnections} from '../api/compute-resources';
import type {ComputeResourceState,ResourceWorkspaceReference,SshServiceState} from '../../contracts/dto/compute';
import type {ResourceToolRoute} from '../../contracts/dto/resource-tools';
import type {ResourceToolDiscussion} from '../features/tools/ResourceToolSetup';
import {SmfrOption} from '../features/tools/MagusSmfr';
import {ParallelSearchOptions} from '../features/tools/MagusParallelSearch';
import {TernaryOptions} from '../features/tools/MagusTernary';
import {KimOptions} from '../features/tools/MagusKim';
import {GenerateInputs,GenerateOptions} from '../features/tools/MagusGenerateOptions';
import MagusDraftInputs from '../features/tools/MagusDraftInputs';
import MagusProjectManifest from '../features/tools/MagusProjectManifest';
import MagusNativeOptions,{nativeInputs} from '../features/tools/MagusNativeOptions';
import MagusExternalOptions,{datasetInputs,fitInputs,mtpDraftInputs} from '../features/tools/MagusExternalOptions';
import {StageEditor,defaultChain,stageFiles} from '../features/tools/MagusStageChain';
import {UpdateOptions} from '../features/tools/MagusUpdate';
import {SuiteSelector} from '../features/tools/MagusSelfTest';
import {analysisFiles} from '../features/tools/MagusAnalysis';
import {DftbInputs} from '../features/tools/MagusDftb';
import {PressureOptions} from '../features/tools/MagusPressure';
import MagusValidateOptions from '../features/tools/MagusValidateOptions';
import MagusStructureOptions from '../features/tools/MagusStructureOptions';
import {offersPostprocessor} from '../features/workflows/roadmap-tool-evidence';
import {replaceClusterGuide,readClusterGuide,storeClusterGuide,type ClusterGuideProgress} from '../features/onboarding/cluster-guide-progress';
import {useToolWorkflowNavigation} from "../features/workflows/useToolWorkflowNavigation";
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
import {workspaceModule,primaryDestination} from './workspace-navigation.mjs';
import type {CustomCvInvoke} from "../features/custom-cv/custom-cv-contract";
import type {CompositionAssetImportResult} from "../features/pygas/CompositionAssetImport";
import "../features/workflows/task-flow.css";
import ViewBoundary from "../ui/ViewBoundary";
import {tr} from "../ui/i18n";
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Home,Clock,History,KeyRound,GitBranch,Activity,Atom,Box,FileCode2,Folder,Layers3,FlaskConical,GraduationCap,Database,Server,Terminal,BookOpen,Search,Plus,ArrowUpRight,Settings as SettingsIcon,Sun,Moon,Minus,Square,X,RefreshCw,PanelLeftClose,PanelLeftOpen,PanelRightOpen,Play,ChevronRight,Save,PlugZap,Check,CheckCircle2,MessageSquare,ChevronDown,ChevronUp} from 'lucide-react';
import {TaskCards,Relations,ToolPage,WorkflowPage} from "../features/workflows/Workflows";
import {tasks,tools} from "../features/workflows/workflow-catalog.mjs";
import {type Plan} from "../../contracts/workflows/plan.mjs";



import {deploymentApi} from "../api/deployment-client";

import ProjectAuthorizationForm,{type ProjectAuthorizationSpec} from "../features/compute/ProjectAuthorizationForm";
import {createProjectPolicyEditor,type ProjectPolicyEditor} from "../features/compute/project-policy-edit.mjs";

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
import {engines} from '../ui/presentation/engines';
import {type Project,type Environment,type ComputeProfile,type WslComputeProfile,type SshComputeProfile} from '../../contracts/dto/compute';
import type {ManagedRunReader,ManagedRunRecords,ManagedRunReadOperation,Run} from '../../contracts/dto/runs';
import {type Settings} from '../../contracts/dto/settings';
import {type Artifact} from '../../contracts/dto/assets';
import {type Conversation,type AgentProvider} from '../../contracts/dto/agent';
import {type AgentIntent,type SkillAttachment} from '../features/conversations/agent-types';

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
const ComputeConnectionGuide=lazyPanel("ComputeConnectionGuide",()=>import("../features/compute/ComputeConnectionGuide"));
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

const sections=[['home','工作区',Layers3],['tools','工具与资源',Layers3],['extensions','第三方工具包',BookOpen],['relations','工具关系图',GitBranch],['runs','运行记录',Activity],['bias','Bias 实验室',FlaskConical],['training','模型与训练',GraduationCap],['assets','数据资产',Database],['compute-resources','计算资源',Server],['environments','计算环境',Server],['deployment','部署与执行',Play],['ssh','SSH 集群',Terminal],['skills','技能库',BookOpen]] as const;
const mainDestinations=[['home','工作区',Home],['runs','运行记录',Clock],['tools','工具与资源',Layers3],['compute-resources','计算资源',Server]] as const;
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
function RunTable({items,selected,onOpen,canOpen,canPrepare,onPrepare}:{items:Run[];selected:string|null;onOpen:(run:Run)=>void;canOpen:boolean;canPrepare:boolean;onPrepare:()=>void}){
 return items.length?<div className="run-table"><div className="table-heading"><span>{tr("计算名称")}</span><span>{tr("状态")}</span><span>{tr("资源")}</span><span>{tr("创建时间")}</span></div>{items.map(r=><button data-control="row" key={r.id} className={'run-row '+(selected===r.id?'selected':'')} aria-current={selected===r.id?'true':undefined} disabled={!canOpen} onClick={()=>onOpen(r)}><span><span className="run-icon"><Atom size={17}/></span><span><strong>{r.name}</strong><small>{r.engine}</small></span></span><Badge status={r.status}/><span className="mono">GPU {r.gpu}</span><span className="muted">{shortTime(r.created_at)}</span></button>)}</div>:<EmptyState title="这里将记录你的计算" body="准备输入并提交任务，检查结果单独保留。所有状态来自作业服务。" action={<Button onClick={onPrepare} disabled={!canPrepare} disabledReason={t('连接作业服务并选择计算项目后继续。')}><Plus size={14} aria-hidden="true"/>{tr("准备第一个计算")}</Button>}/>;
}
type SshGuideState={request:SshAuthenticationRequest;taskId?:string;conversationId?:string;selectionSeq:number;standalone:boolean};
type ClusterLocation={clusterId:string;focusSection?:{section:'queues';nonce:string}};
type ComputeChooserEntry='general'|'connect-ssh'|'add-ssh';
type TemporaryTool={stepId:string;projectId:string;clusterId:string;description:string;base:import('../../contracts/workflows/roadmap.mjs').WorkflowRoadmap};
type ResourceToolLocation={temporary?:TemporaryTool;profileId:string;profileVersion:number;name:string;route?:ResourceToolRoute;missing?:string;taskId?:string;conversationId?:string;newPlanAfter?:string[]};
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
 const [lesson,setLesson]=useState<SetupLessonLocation|null>(null),[guideKind,setGuideKind]=useState<'wsl'|'ssh'>();
 const [clusterGuide,setClusterGuide]=useState<ClusterGuideProgress|null>(readClusterGuide);
 const [toolSetup,setToolSetup]=useState<ResourceToolLocation|null>(null),[toolSetupReview,setToolSetupReview]=useState<(ResourceToolLocation&{selectionSeq:number;provider:AgentProvider})|null>(null);
 const [toolSetupRevision,setToolSetupRevision]=useState('');
 const [workflowToolQuestion,setWorkflowToolQuestion]=useState<WorkflowToolQuestion|null>(null);
 const [toolSetupReturn,setToolSetupReturn]=useState<{destination:'scheduler'|'project';owner?:string;scope:string;opener:HTMLElement|null;workerScope?:ResourceWorkspaceReference}|null>(null);
 const [toolSetupTargetDefaults,setToolSetupTargetDefaults]=useState<{profileId:string;profileVersion:number;root?:string;schedulerId?:string}|null>(null);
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
 function runSourceTask(runId:string){return agentTasks.find(task=>task.id===selectedConversationRef.current?.taskId&&task.artifacts?.some((artifact:any)=>artifact.kind==='cluster-run'&&artifact.id===runId));}
 function openOriginalConnection(source:{runId?:string;taskId?:string;clusterId?:string}){
  if(source.runId){
   const taskId=source.taskId||runSourceTask(source.runId)?.id;
   openSshGuide({kind:'original-run',runId:source.runId,...taskId?{taskId}:{},owner:null});
  }
  else if(source.clusterId)void go('ssh',{clusterId:source.clusterId});
 }
 function openQueueSettings(clusterId:string){void go('ssh',{clusterId,focusSection:{section:'queues',nonce:crypto.randomUUID()}});}
 const workerHydrationEpoch=useRef(0),settingsRevision=useRef(0);
 const explicitConnection=useRef<number|null>(null);
 const [computeGuide,setComputeGuide]=useState<{id:string;taskId?:string;profile?:{id:string;version:number}}|null>(null),computeGuideRequest=useRef<{id:string;promise:Promise<boolean>;resolve:(connected:boolean)=>void}|null>(null);
 useEffect(()=>()=>{computeGuideRequest.current?.resolve(false);computeGuideRequest.current=null;},[]);
 const workerReady=useRef(false),mounted=useRef(true),initialSelectionReady=useRef(false),settingsKnown=useRef(false),settingsReady=useRef<Promise<void>|null>(null),finishSettings=useRef<()=>void>(()=>{}),settingsRef=useRef(initialSettings);
 if(!settingsReady.current)settingsReady.current=new Promise<void>(resolve=>{finishSettings.current=resolve;});
 const [workerRestoring,setWorkerRestoring]=useState(true),[runSourceEpoch,setRunSourceEpoch]=useState<number|null>(null),[serviceVersion,setServiceVersion]=useState<'current'|'different'|'unconfirmed'>('unconfirmed');
 const {sidebarVisible,setSidebarVisible,sidebarWidth,setSidebarWidth,agentVisible,setAgentVisible,agentWidth,setAgentWidth,
  overviewAgentWidth,setOverviewAgentWidth,bottomHeight,setBottomHeight,bottomExpanded,setBottomExpanded,windowWidth,persistLayout}=useWorkspaceLayout();
 const [chatGroups,setChatGroups]=useState<{id:string;name:string}[]>([]),[chatGroupId,setChatGroupId]=useState<string|null>(null),[groupName,setGroupName]=useState('');
 const [chatGroupFromHistory,setChatGroupFromHistory]=useState(false);
 const [collapsedChatGroups,setCollapsedChatGroups]=useState<string[]>([]);
 const [toolManagementOpen,setToolManagementOpen]=useState(false);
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
 const taskInventory=useRef<{loaded:boolean;changes:Map<string,any>|null;startedForJobsNavigation:boolean}>({loaded:false,changes:null,startedForJobsNavigation:false});
 function rememberTask(task:any){
  const changes=taskInventory.current.changes;
  if(changes){changes.delete(task.id);changes.set(task.id,task);}
  setAgentTasks(old=>[task,...old.filter(value=>value.id!==task.id)]);
 }
 const [plans,setPlans]=useState<Plan[]>([]),[agentIntent,setAgentIntent]=useState<AgentIntent>();
 const [section,setSection]=useState(()=>readPreference('studio.section')||'home'),[projects,setProjects]=useState<Project[]>([]),[environments,setEnvironments]=useState<Environment[]>([]),[runs,setRuns]=useState<Run[]>([]),[assets,setAssets]=useState<Artifact[]>([]);
 const sectionRef=useRef(section);sectionRef.current=section;
 const [projectId,setProjectId]=useState(''),[settings,applySettings]=useState(initialSettings),[worker,setWorker]=useState(false),[connecting,setConnecting]=useState(false);
 const [workerSourceId,setWorkerSourceId]=useState(''),[workerNotice,setWorkerNotice]=useState('');
 function setSettings(value:Settings|((previous:Settings)=>Settings)){settingsRevision.current++;const next=typeof value==='function'?value(settingsRef.current):value,previous=settingsRef.current;settingsRef.current=next;applySettings(next);if([next.distribution,next.workerRoot,next.workerPort].join('\n')!==[previous.distribution,previous.workerRoot,previous.workerPort].join('\n')){beginWorkerGate();setWorkerRestoring(false);}}
 const [selected,setSelected]=useState<string|null>(null);
 const [primaryPanel,setPrimaryPanel]=useState<'agent'|'workspace'>(()=>readPreference('studio.conversation')?'agent':'workspace'),[conversationSearch,setConversationSearch]=useState('');
 const [compactPane,setCompactPane]=useState(false);
 const workspaceContent=useRef<HTMLDivElement>(null);
 const navigationToggle=useRef<HTMLButtonElement>(null);
 const dockToggle=useRef<HTMLButtonElement>(null);
 const workspaceScroll=useRef(new Map<string,number>()),workspacePage=useRef(section);
 const [clusterRuns,setClusterRuns]=useState<ClusterJob[]>([]),[recordObservations,setRecordObservations]=useState<{local:RecordObservation;cluster:RecordObservation}>({local:{at:null,stale:false,loaded:false},cluster:{at:null,stale:false,loaded:false}});
 const [recordService,setRecordService]=useState<RecordServiceObservation>({phase:'unavailable'}),recordServiceRef=useRef(recordService);recordServiceRef.current=recordService;
 const [recordDetailReceipt,setRecordDetailReceipt]=useState<{id:string;sourceId:string;scopeKey:string}|null>(null);
 const [recordChoice,setRecordChoice]=useState<HostedRunService|'foreground'|null>(null);
 const automaticRecordService=useRef<HostedRunService|null>(null);
 const selectedRecordRequest=useRef<string|null>(null);
 const verifiedRecordSource=useRef<string|null>(null),verifiedExecutionSource=useRef<string|null>(null);
 const recordReadSequence=useRef(0),recordReadPending=useRef<{key:string;promise:Promise<void>}|null>(null);
 const [projectPolicyEdit,setProjectPolicyEdit]=useState<ProjectPolicyEditor|null>(null),[projectPolicyInitial,setProjectPolicyInitial]=useState<ProjectAuthorizationSpec|null>(null),[projectPolicyId,setProjectPolicyId]=useState(''),[projectPolicyError,setProjectPolicyError]=useState('');
 const projectPolicySeq=useRef(0),projectPolicyWorkerEpoch=useRef(0),projectPolicyOwner=useRef<any>({});
 const [imageSaving,setImageSaving]=useState(false),[imageReceipt,setImageReceipt]=useState<WorkbenchImageResult>(null);
 const settingsSavingRef=useRef(false),[settingsSaving,setSettingsSaving]=useState(false);
 const approvalSave=useRef<Promise<boolean>|null>(null);
 const [modal,setModal]=useState(''),[error,setError]=useState<UiDiagnostic|null>(null),[command,setCommand]=useState(false),[busy,setBusy]=useState(false);
 const shortcutHandler=useRef<(event:KeyboardEvent)=>void>(()=>{});
 const [editor,setEditor]=useState({name:'workflow.py',source:'# 打开输入文件，或在 Bias 实验室生成可检查的构建源码。\n',id:'',path:''});
 const [environmentDraft,setEnvironmentDraft]=useState(''),[runDraft,setRunDraft]=useState<any>({}),[runJson,setRunJson]=useState('{}');
 const [environmentJsonError,setEnvironmentJsonError]=useState('');
 const environmentEditorRevision=useRef(0);
 const [runJsonError,setRunJsonError]=useState('');
 const [terminalRequest,setTerminalRequest]=useState<SharedTerminalRequest>(),[bottomTab,setBottomTab]=useState('queue'),[skill,setSkill]=useState<SkillAttachment>(),[agentProvider,setAgentProvider]=useState<AgentProvider>('codex');
 const terminalDraft=useRef<((provider:AgentProvider)=>string|undefined)|null>(null);
 const [terminalOpened,setTerminalOpened]=useState(false);
 function showTerminal(){setTerminalOpened(true);setBottomTab('terminal');setBottomExpanded(true);setBottomHeight(old=>Math.max(old,300));}
 const [computeResource,setComputeResource]=useState<ComputeResourceState|null>(null),[computeResourceLabel,setComputeResourceLabel]=useState('');
 const computeResourceRef=useRef(computeResource),resourceReadSequence=useRef(0),resourceScopeRef=useRef('');computeResourceRef.current=computeResource;
 function leavePreviousRun(){
  openSeq.current++;setRecordDetailReceipt(null);setSelected(null);
  invalidateRefresh();
  setRuns([]);setClusterRuns([]);
  setRecordObservations({local:{at:null,stale:false,loaded:false},cluster:{at:null,stale:false,loaded:false}});
  setSection(page=>page.startsWith('task:')||page.startsWith('cluster-run:')?'runs':page);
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
 const refreshSeq=useRef(0),latestRefresh=useRef<Promise<void>>(Promise.resolve()),openSeq=useRef(0),settingsBackup=useRef<Settings|null>(null),settingsWorkerReady=useRef(false),editorSource=useRef(editor.source);editorSource.current=editor.source;
 const onError=(e:unknown)=>{
  const reference=operationErrorReference(e),next=createDiagnostic(e,null,'error',reference);
  setError(previous=>previous?.raw===next.raw&&previous.operationReference===reference?previous:next);
 };
 const operationFailed=(id:OperationId,error:unknown)=>onError(markOperationError(id,error));
 const onRecordError=(error:unknown,operation?:OperationId)=>operation?operationFailed(operation,error):onError(error);
 useEffect(()=>{
  if(!error)return;
  const id=showToast({severity:'error',testId:'global-diagnostic-toast',message:<DiagnosticNotice record={error} announce={false}/>,onDismiss:()=>setError(value=>value===error?null:value)});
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
 const {conversations,setConversations,selectedConversationId,setSelectedConversationId,selectedConversationRef,conversationSelectionSeq,sessionSelection,setSessionSelection,freshSelectionPending,agentBusy,setAgentBusy,planningMode,setPlanningMode,conversationChanged,acceptAgentConversation,chooseConversation,newConversation,retryNewConversation}=useConversationSelection({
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
  if(deleting||modal&&modal!=='history')return;
  const id=activityKey(owner),selected=conversations.find(row=>row.id===id);
  if(!selected)return;
  if(modal==='history')setModal('');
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
  if(modal==='history'){setModal('');setSearchHistoryBody(false);}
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
 if(recordChoice===null&&!foregroundRecords&&!worker&&!workerRestoring&&!automaticRecordService.current&&serviceChoices.length===1)
  automaticRecordService.current=serviceChoices[0];
 const hostedRecords=recordChoice==='foreground'?null:recordChoice??(!foregroundRecords&&!worker?automaticRecordService.current:null);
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
 const projectToolResource=flowWorker?.kind==='ssh'?{profileId:flowWorker.profileId,profileVersion:flowWorker.profileVersion}:
  computeResource?.kind==='ssh-connection'&&computeResource.profileId&&computeResource.profileVersion?{profileId:computeResource.profileId,profileVersion:computeResource.profileVersion}:undefined;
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
  const targetOpen=toolSetupReturn.destination==='scheduler'?computeChooser:['projects','project','project-edit'].includes(modal);
  if(toolSetupReturn.owner!==(selectedConversationId||undefined)||toolSetupReturn.scope!==resourceScopeRef.current){
   if(targetOpen){if(toolSetupReturn.destination==='scheduler')setComputeChooser(null);else setModal('');}
   setToolSetup(null);setToolSetupReturn(null);return;
  }
  if(!targetOpen){setToolSetupReturn(null);requestAnimationFrame(()=>{
   const opener=toolSetupReturn.opener;
   if(toolSetupReturn.scope!==resourceScopeRef.current)return;
   if(opener?.isConnected&&opener.getClientRects().length&&!opener.matches(':disabled'))opener.focus({preventScroll:true});
   else document.querySelector<HTMLElement>('.resource-tool-setup [aria-pressed="true"]')?.focus({preventScroll:true});
  });}
 },[toolSetupReturn,computeChooser,modal,selectedConversationId,computeResourceScope]);
 const {focus:toolWorkflowFocus,open:openToolWorkflow}=useToolWorkflowNavigation({mounted,selected:selectedConversationRef,selectionSequence:conversationSelectionSeq,navigationSequence:openSeq,busy:false,conversations,chooseConversation,onError,onOpen:location=>{setPrimaryPanel('workspace');setSelected(null);setSection('agent-task:'+location.task_id);}});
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
   const {conversation,titleOnly,organizationOnly}=event.params;
   setConversations(old=>(titleOnly||organizationOnly)&&old.some(c=>c.id===conversation.id)?old.map(c=>c.id===conversation.id?conversation:c):[conversation,...old.filter(c=>c.id!==conversation.id)]);
   const previous=selectedConversationRef.current;
   if(previous&&previous.id===conversation.id){
    selectedConversationRef.current=conversation;
    if(!titleOnly&&!organizationOnly){setProjectId(current=>followedProjectId(current,previous.projectId,conversation.projectId));void refresh();}
   }
  }
  if(event.method==='studio/taskUpdated'){const task=event.params.task;rememberTask(task);if(event.params.showFlow&&task.threadId===selectedConversationRef.current?.threadId&&task.provider===selectedConversationRef.current?.provider)setSection('agent-task:'+task.id);}
 }),[]);
 projectPolicyOwner.current={worker:worker&&!disconnected,projectId,selection:conversationSelectionSeq.current,modal,saving:busy};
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
 const selectedMagusResource=isSshResource(computeResource)&&computeResource.status==='selected'&&computeResource.profileId&&computeResource.profileVersion?{profileId:computeResource.profileId,profileVersion:computeResource.profileVersion,name:managed.resources.find(r=>r.profileId===computeResource.profileId&&r.profileVersion===computeResource.profileVersion)?.name||computeResource.profileId}:null;
 const projectAssets=assets.filter(asset=>'project_id' in asset&&asset.project_id===projectId);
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
 useEffect(()=>{setRunJson(JSON.stringify(runDraft,null,2));},[runDraft]);
 useEffect(()=>{writePreference('studio.section',section);},[section]);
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
 function beginWorkerGate(){workerHydrationEpoch.current++;workerReady.current=false;setRunSourceEpoch(null);setWorkerSourceId('');setWorkerNotice('');setServiceVersion('unconfirmed');setWorker(false);setWorkerRestoring(true);sourceGeneration.current++;referenceReads.current.clear();projectPolicyWorkerEpoch.current++;invalidateRefresh();return workerHydrationEpoch.current;}
 async function observeWorker(taskId?:string|null,explicit=false,global=false){
  const epoch=beginWorkerGate(),conversationId=!taskId&&!explicit?selectedConversationRef.current?.id:undefined,current=()=>mounted.current&&epoch===workerHydrationEpoch.current;
  await settingsReady.current;if(!current())return false;if(!settingsKnown.current){setWorkerRestoring(false);return true;}
  const read=()=>taskId?restoreWorker(taskId):conversationId?restoreWorker({conversationId}):global?restoreWorker({scope:'global'}):readWorkerStatus();
  try{let observed=await read();for(let retry=0;observed.status==='checking'&&retry<8&&current();retry++){await new Promise(resolve=>setTimeout(resolve,250));if(!current())return false;observed=await read();}if(!current())return false;workerReady.current=observed.status==='connected'&&(!taskId||observed.taskId===taskId)&&(!conversationId||observed.conversationId===conversationId);if(workerReady.current&&observed.sourceId){
   if(verifiedExecutionSource.current&&verifiedExecutionSource.current!==observed.sourceId&&!recordScopeRef.current)leavePreviousRun();
  }
  if(workerReady.current)verifiedExecutionSource.current=observed.sourceId||null;
  setWorker(workerReady.current);setWorkerSourceId(workerReady.current?observed.sourceId||'':'');setServiceVersion(workerReady.current&&(observed.serviceVersion==='current'||observed.serviceVersion==='different')?observed.serviceVersion:'unconfirmed');setWorkerRestoring(false);if(workerReady.current){sourceFailures.current.clear();await refresh();}else if(observed.reason==='ssh_reconnect_required'||observed.reason==='ssh_service_unconfirmed'){setWorkerNotice('请恢复此流程原有的 SSH 连接，登录后接入作业服务。');}else if(observed.reason==='wsl_access_denied'){setWorkerNotice('当前账户无法访问 WSL，请检查 Windows 用户与发行版权限后重试。');}else if(observed.reason==='project_missing'){setWorkerNotice('当前会话未绑定计算项目');const service=await readWorkerStatus();if(current()&&service.status==='connected')setWorkerNotice('服务已连接 · 当前会话未绑定计算项目');}}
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
   if(verifiedRecordSource.current&&verifiedRecordSource.current!==result.sourceId)leavePreviousRun();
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
   const ownsResult=()=>current()&&(!isRecord||!recordScopeRef.current);
   try{
    const value=await api<any[]>('GET',path);if(!ownsResult())return;
    sourceFailures.current.delete(path);
    if(index===0)setProjects(value);
    if(index===1)setEnvironments(value);
    if(index===2){setRuns(value);setRunSourceEpoch(epoch);setDisconnected(false);}
    if(index===3)setAssets(value);
    if(index===4)setClusterRuns(value);
    const key=index===2?'local':index===4?'cluster':null;
    if(key)setRecordObservations(previous=>({...previous,[key]:{at:Date.now()/1000,stale:false,loaded:true,workerEpoch:epoch,sourceId:verifiedExecutionSource.current||undefined}}));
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
 function openComputeGuide(taskId=selectedConversationRef.current?.taskId,profile?:{id:string;version:number}):Promise<boolean>{if(computeGuideRequest.current)return computeGuideRequest.current.promise;const id=crypto.randomUUID();let resolve!:(connected:boolean)=>void;const promise=new Promise<boolean>(done=>{resolve=done;});computeGuideRequest.current={id,promise,resolve};setConnecting(true);setComputeGuide({id,...profile?{profile}:taskId?{taskId}:{}});return promise;}
 function closeComputeGuide(id:string,connected:boolean){if(computeGuideRequest.current?.id!==id)return;const request=computeGuideRequest.current;computeGuideRequest.current=null;setComputeGuide(null);setConnecting(false);request.resolve(connected);}
 async function connectWorker(taskId=selectedConversationRef.current?.taskId){const binding=taskWorkerSource(agentTasks.find(task=>task.id===taskId))?.binding,resource=computeResourceRef.current;if(binding?.kind==='ssh'||!binding&&isActiveSshResource(resource)){setWorkerNotice('请恢复此流程原有的 SSH 连接，登录后接入作业服务。');setPrimaryPanel('workspace');showTerminal();if(isActiveSshResource(resource)&&(!binding||resource?.profileId===binding.profileId&&resource?.profileVersion===binding.profileVersion)){/* Reuse the already-open terminal; never open another authentication process. */}else setComputeChooser('general');return;}const sequence=conversationSelectionSeq.current,conversation=selectedConversationRef.current,current=()=>mounted.current&&sequence===conversationSelectionSeq.current&&conversation?.id===selectedConversationRef.current?.id;try{const pending=freshSelectionPending.current;if(pending?.sequence===sequence){await pending.promise;if(!current())return;taskId=selectedConversationRef.current?.taskId;}if(!binding&&resource?.selectionId&&!isActiveSshResource(resource)){await computeResources.clear(resource.selectionId).then(cleared=>{if(current())acceptComputeResource(cleared);}).catch(()=>{});if(!current())return;}const connected=await openComputeGuide(taskId);if(!connected||!current())return;const state=await invoke<{settings:Settings}>('state');if(!current())return;setSettings(state.settings);settingsKnown.current=true;await observeWorker(taskId,true);}catch(error){if(current())onError(error);}}
 async function reviewOriginalWorkerUpdate(taskId=selectedConversationRef.current?.taskId){
  if(taskId!==selectedConversationRef.current?.taskId)return;
  const task=taskId?agentTasks.find(task=>task.id===taskId):null;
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
    const seq=conversationSelectionSeq.current;
    const observed=await readWorkerStatus().catch(()=>null);
    if(!mounted.current||seq!==conversationSelectionSeq.current||taskId!==selectedConversationRef.current?.taskId)return;
    if(observed?.status==='connected'&&observed.sourceKind==='ssh'&&observed.sourceId===sourceId&&matches(observed))connectionId=observed.connectionId;
   }
   configureTerminalSsh({profileId,profileVersion,section:'service',requireConnectionChoice:!connectionId},connectionId);
   return;
  }
  if(!taskId&&isSshResource(resource)&&isActiveSshResource(resource)&&resource.profileId&&resource.profileVersion){
   configureTerminalSsh({profileId:resource.profileId,profileVersion:resource.profileVersion,section:'service',requireConnectionChoice:!resource.connectionId},resource.connectionId||undefined);
   return;
  }
  if(taskId&&!binding){await openComputeGuide(taskId);return;}
  await connectWorker(taskId);
 }
 async function connectAndBindDraft(taskId:string){
  const conversation=selectedConversationRef.current;if(agentBusy||conversation?.taskId!==taskId)return;
  const sequence=conversationSelectionSeq.current,epoch=beginWorkerGate();explicitConnection.current=epoch;setConnecting(true);
  const current=()=>mounted.current&&epoch===workerHydrationEpoch.current&&sequence===conversationSelectionSeq.current&&selectedConversationRef.current?.id===conversation.id;
  try{const status=await readWorkerStatus();if(!current())return;if(status.status!=='connected'){if(!await openComputeGuide(taskId)||!current())return;}settingsKnown.current=true;const task=await invoke('task.authoring.bindWorker',{taskId});if(!current())return;rememberTask(task);if(!await observeWorker(taskId)||selectedConversationRef.current?.id!==conversation.id)return;setSessionSelection({nonce:crypto.randomUUID(),conversation});}
  catch(error){if(current()){setWorkerRestoring(false);operationFailed('compute.bind-draft',error);}}
  finally{if(explicitConnection.current===epoch){explicitConnection.current=null;setConnecting(false);}}
 }
 function newProject(){setModal('project');}
 async function toolProjectRequest<T>(method:'GET'|'POST',data?:unknown){
  const access=toolSetupReturn,expected=access?.workerScope;
  if(expected){
   const selected=computeResourceRef.current;
   if(!mounted.current||access.scope!==resourceScopeRef.current||!workerReady.current||selected?.kind!=='ssh-connection'||selected.status!=='selected'||
    selected.connectionId!==expected.connectionId||selected.profileId!==expected.profileId||selected.profileVersion!==expected.profileVersion)throw Error('project_edit_unavailable');
  }
  return api<T>(method,'/api/projects',data,expected);
 }
 function policyError(value:unknown){const code=errorText(value),messages:Record<string,string>={project_edit_authoring_only:'草稿工作区不能通过此入口升级计算授权。',project_edit_unavailable:'项目、会话或计算连接已变化，请关闭后重新打开。',project_edit_record_invalid:'无法读取此计算项目的完整记录。',project_edit_conflict:'项目记录已变化，请关闭后重新打开并检查最新授权。',project_edit_invalid_fields:'授权字段无效，请检查表单。',project_edit_no_changes:'尚无变更',project_edit_busy:'保存中，请稍候。',project_edit_save_mismatch:'保存返回与原项目不一致，请重新读取实际项目状态。',project_edit_save_unconfirmed:'保存结果未能确认，可能已写入；请关闭后核对实际项目，不要假定已撤销。'};return t(messages[code]||code);}
 function closeProjectPolicy(){if(projectPolicyOwner.current.saving)return;projectPolicySeq.current++;projectPolicyEdit?.cancel();setProjectPolicyEdit(null);setProjectPolicyInitial(null);setProjectPolicyError('');setModal('');}
 async function editProjectPolicy(record:Project){
  if(!worker||disconnected||record.authoring_only){operationFailed('project.authorization-open',t('草稿工作区不能通过此入口升级计算授权。'));return;}
  const seq=++projectPolicySeq.current,selectedProject=projectId,selection=conversationSelectionSeq.current,epoch=projectPolicyWorkerEpoch.current;
  projectPolicyEdit?.cancel();setProjectPolicyInitial(null);setProjectPolicyError('');setProjectPolicyId(record.id);setModal('project-edit');projectPolicyOwner.current={...projectPolicyOwner.current,modal:'project-edit'};
  const current=()=>{const owner=projectPolicyOwner.current;return seq===projectPolicySeq.current&&owner.worker&&owner.modal==='project-edit'&&owner.projectId===selectedProject&&owner.selection===selection&&projectPolicyWorkerEpoch.current===epoch;};
  const editor=createProjectPolicyEditor({projectId:record.id,engines:engines.map(([id])=>id),current,read:()=>toolProjectRequest<Project[]>('GET'),write:value=>toolProjectRequest<Project>('POST',value)});setProjectPolicyEdit(editor);
  try{const opened=await editor.open();if(current())setProjectPolicyInitial(opened.spec);}catch(error){if(seq===projectPolicySeq.current)setProjectPolicyError(operationErrorMessage('project.authorization-open',error,policyError(error)));}
 }
 async function saveProjectPolicy(spec:ProjectAuthorizationSpec){
  if(!projectPolicyEdit)return;setBusy(true);projectPolicyOwner.current={...projectPolicyOwner.current,saving:true};
  try{const saved=await projectPolicyEdit.save(spec);setProjects(old=>old.map(project=>project.id===saved.id?saved:project));setProjectPolicyEdit(null);setProjectPolicyInitial(null);setModal('projects');}
  catch(error){throw Error(operationErrorMessage('project.authorization-save',error,policyError(error)));}finally{projectPolicyOwner.current={...projectPolicyOwner.current,saving:false};setBusy(false);}
 }

 function projectLabel(value:Project){return value.authoring_only?(agentTasks.find(task=>task.id===value.authoring_task_id)?.name||value.name):value.name;}
 function newEnvironment(){
  environmentEditorRevision.current++;
  setEnvironmentDraft(JSON.stringify({name:'WSL 科学环境',executables:{python:'/usr/bin/python3'},repositories:{},variables:{}},null,2));setEnvironmentJsonError('');setModal('environment');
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
 function makeRun(engine:string){
  const magusFiles:Record<string,Record<string,string>>={'magus.generate':{'config.yaml':''},'magus.calculate':{'config.yaml':'','structures.traj':'','inputFold/EMT/emt.yaml':''},'magus.search':{'config.yaml':'','inputFold/EMT/emt.yaml':''},'magus.validate':{'config.yaml':''},'magus.doctor':{},'magus.explain-error':{'log.txt':''},'magus.prepare':{},'magus.summary':{'structures.traj':''},'magus.checkpack':{},'magus.clean':{},'magus.mutate':{'config.yaml':'','structures.traj':''},'magus.tool':{'Ref/inputslab.vasp':''}};
  const inputs=engine in magusFiles?magusFiles[engine]:engine==='hotham.datasets'?{'generate_dataset.py':''}:engine==='hotham.diagonalize'?{'diagonal.py':''}:engine.startsWith('hotham.')?{'hotham-input.yaml':''}:engine.startsWith('gpumd')?{'run.in':'','model.xyz':''}:engine.startsWith('pydyn')?{'run.py':''}:engine==='nep.eval'?{'nep.in':'','train.xyz':'','nep.txt':''}:engine==='nep.train'?{'nep.in':'','train.xyz':'','test.xyz':''}:engine==='hotpp.train'?{'input.yaml':''}:engine==='pygas.build'?{'build_bias.py':''}:{};
  return {name:engines.find(e=>e[0]===engine)?.[1],engine,project_id:projectId,environment_id:project?.policy.environments[0]||environments[0]?.id||'',gpu:engine.startsWith('magus.')?0:project?.policy.gpus[0]??0,max_seconds:Math.min(3600,project?.policy.max_seconds??3600),idempotency_key:crypto.randomUUID(),inputs,parameters:engine==='magus.update'?{force:true,user:false}:engine==='magus.test'?{totest:'formula_pool'}:engine==='magus.validate'?{target:'generate'}:engine==='magus.mutate'?{operators:'rattle',number:2}:engine==='magus.tool'?{mode:'inputslab',slices:'0,0.5,1'}:{}};
 }
 function newRun(engine='gpumd.md',calculator?:'nep-noselect'|'vasp'|'ml-nep'|'train-nep'|'qe'|'qe-relax'|'qe-training'|'qe-training-relax'|'tblite'|'xtb'|'binary-emt'|'mattersim-noselect'|'mattersim-relax'|'kim'|'chgnet'|'chgnet-relax'|'lammps'|'lammps-eam'|'ternary-summary'|'quip'|'gap'|'ani'|'pressure'|'dftb'){
  setRunJsonError('');
  const draft=makeRun(engine);
  if(calculator==='dftb'){setRunDraft({...draft,parameters:{mode:'scf'},inputs:{'config.yaml':'','structures.traj':'',...Object.fromEntries(['dftb.yaml','C-C.skf','H-H.skf','H-C.skf','C-H.skf'].map(n=>['inputFold/TB/'+n,'']))}});setModal('run');return;}
  if(calculator==='pressure'){setRunDraft({...draft,parameters:{mode:'scf',pressure_report:true}});setModal('run');return;}
  if(calculator==='ani'){setRunDraft({...draft,inputs:{'config.yaml':'','structures.traj':'','inputFold/ANI/ani.yaml':''},parameters:{mode:'scf'}});setModal('run');return;}
  if(calculator==='quip'||calculator==='gap'){setRunDraft({...draft,inputs:{'config.yaml':'','structures.traj':'','inputFold/QP/quip.yaml':'',[calculator==='gap'?'inputFold/QP/gap.xml':'inputFold/QP/potential.xml']:''},parameters:{mode:'scf'}});setModal('run');return;}
  if(calculator==='ternary-summary'){setRunDraft({...draft,inputs:{'structures.traj':''},parameters:{ternary_hull:true,var:true,boundary:['Cu','Ag','Au'],show_number:20,save:true}});setModal('run');return;}
  if(calculator==='lammps'||calculator==='lammps-eam'){setRunDraft({...draft,inputs:{'config.yaml':'','structures.traj':'','inputFold/LM/in.scf':'',...(calculator==='lammps-eam'?{'inputFold/LM/potential.eam.alloy':''}:{})},parameters:{mode:'scf'}});setModal('run');return;}
  if(calculator==='chgnet'||calculator==='chgnet-relax'){setRunDraft({...draft,inputs:{'config.yaml':'','structures.traj':''},parameters:{mode:calculator==='chgnet-relax'?'relax':'scf',chgnet_device:'cpu'}});setModal('run');return;}
  if(calculator==='kim'){setRunDraft(engine==='magus.search'?{...draft,inputs:{'config.yaml':''},parameters:{kim_model:''}}:{...draft,inputs:{'config.yaml':'','structures.traj':''},parameters:{mode:'scf',kim_model:''}});setModal('run');return;}
  if(calculator==='mattersim-noselect'||calculator==='mattersim-relax'){draft.inputs={'config.yaml':'','structures.traj':'','inputFold/MS/mattersim_setting.yaml':'','inputFold/MS/msim_pot.pth':''};}
  else if(calculator==='binary-emt'){draft.inputs={...draft.inputs,'formula-pool.txt':''};}
  else if(calculator&&['magus.search','magus.calculate'].includes(engine)){
   const inputs:Record<string,string>={...draft.inputs};delete inputs['inputFold/EMT/emt.yaml'];if(calculator==='qe'||calculator==='qe-relax'||calculator==='qe-training'||calculator==='qe-training-relax'){if(calculator==='qe-training-relax')inputs['inputFold/QE/pw.relax']='';inputs[calculator!=='qe-relax'?'inputFold/QE/pw.scf':'inputFold/QE/pw.relax']='';inputs['inputFold/QE/species.UPF']='';}else inputs[calculator==='xtb'?'inputFold/XTB/xtb.yaml':calculator==='tblite'?'inputFold/TB/tblite.yaml':calculator==='vasp'?'inputFold/VASP/INCAR':'inputFold/NEP/nep.txt']='';draft.inputs=inputs;
  }
  setRunDraft(calculator==='mattersim-noselect'||calculator==='mattersim-relax'?{...draft,gpu:project?.policy.gpus[0]??0,parameters:{mode:calculator==='mattersim-relax'?'relax':'scf'}}:calculator==='binary-emt'?{...draft,parameters:{binary_hull:true}}:(calculator==='tblite'||calculator==='xtb')&&engine==='magus.calculate'?{...draft,parameters:{mode:'scf'}}:calculator==='qe'||calculator==='qe-relax'?{...draft,parameters:engine==='magus.search'?{}:{mode:calculator==='qe'?'scf':'relax'}}:calculator==='train-nep'||calculator==='qe-training'||calculator==='qe-training-relax'?{...draft,gpu:project?.policy.gpus[0]??0,inputs:{...draft.inputs,'inputFold/ML/train.xyz':''},parameters:{use_ml:true,train_nep:true}}:calculator==='ml-nep'?{...draft,inputs:{...draft.inputs,'inputFold/ML/nep.txt':''},parameters:{use_ml:true}}:draft);setModal('run');
 }
 function changeEngine(engine:string){
  setRunDraft((old:any)=>({...makeRun(engine),environment_id:old.environment_id,gpu:engine.startsWith('magus.')?0:old.gpu,max_seconds:old.max_seconds}));
 }
 const originalMagusInputs=useRef<Record<string,string>>({});
 const beforeStageChain=useRef<{key:string;inputs:Record<string,string>;parameters:Record<string,unknown>;gpu:number}|null>(null);
 function selectStageChain(chain:string|undefined,mode='relax',pool=Boolean(runDraft.parameters?.stage_pool),seedNames?:string[]){
  const calculate=runDraft.engine==='magus.calculate';const old=runDraft.input_manifest===undefined?runDraft.inputs:originalMagusInputs.current;
  const key=JSON.stringify([runDraft.engine,runDraft.idempotency_key]);
  if(chain!==undefined&&!runDraft.parameters?.stage_chain)beforeStageChain.current={key,inputs:{...old},parameters:{...runDraft.parameters},gpu:runDraft.gpu};
  const saved=beforeStageChain.current?.key===key?beforeStageChain.current:null;
  const inputs=chain===undefined?(saved?.inputs??makeRun(runDraft.engine).inputs):stageFiles(chain,calculate,old||{},!calculate&&pool,seedNames);
  if(runDraft.input_manifest!==undefined)originalMagusInputs.current=inputs;
  setRunDraft({...runDraft,gpu:chain===undefined?(saved?.gpu??0):0,parameters:chain===undefined?(saved?.parameters??{}):{stage_chain:chain,...(calculate?{mode}:pool?{stage_pool:true}:{})},inputs:runDraft.input_manifest===undefined?inputs:{}});
 }
 function setProjectInputManifest(value:string|undefined){
  const next={...runDraft};
  if(value===undefined){delete next.input_manifest;next.inputs=next.parameters?.native_plugin?nativeInputs(next.engine==='magus.calculate',originalMagusInputs.current):next.engine==='magus.calculate'&&next.parameters?.fit_plugin?fitInputs(String(next.parameters.fit_plugin),originalMagusInputs.current):next.engine==='magus.calculate'&&next.parameters?.dataset_plugin?datasetInputs(next.parameters.dataset_previous===true,originalMagusInputs.current,String(next.parameters.dataset_plugin)):next.engine==='magus.calculate'&&typeof next.parameters?.mtp_shared==='string'?mtpDraftInputs(next.parameters.mtp_shared,originalMagusInputs.current):originalMagusInputs.current;}
  else {if(next.input_manifest===undefined)originalMagusInputs.current={...next.inputs};next.input_manifest=value;next.inputs={};}
  setRunDraft(next);
 }
 const runDirty=modal==='run'&&runJson!==JSON.stringify(runDraft,null,2);
 function applyRunJson(){
  let value:unknown;
  try{value=JSON.parse(runJson);}catch{setRunJsonError('JSON 语法有误。');return;}
  if(!value||typeof value!=='object'||Array.isArray(value)){setRunJsonError('请填写 JSON 对象。');return;}
  setRunDraft(value);setRunJson(JSON.stringify(value,null,2));setRunJsonError('');
 }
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
  const snapshot=editorLatest.current,epoch=workerHydrationEpoch.current,selectedProject=projectId;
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
   if(!project)throw Error('先选择或创建项目');
   const result=await api('POST','/api/workspace/write',{project_id:selectedProject,name:snapshot.name,content:snapshot.source});
   if(current()&&epoch===workerHydrationEpoch.current&&projectPolicyOwner.current.projectId===selectedProject){
    setEditor(previous=>({...previous,id:result.evidenceId||'',path:result.path}));setEditorDirty(false);
    if(result.path)showToast({severity:'success',message:t('文件已保存。'),testId:'editor-save-feedback'});
   }
   return result.path;
  }finally{editorSaving.current=false;if(mounted.current)setEditorSave('');}
 }
 function startTerminal(){
  setPrimaryPanel('workspace');setTerminalRequest({nonce:crypto.randomUUID(),kind:'local',mode:'interactive',operationId:'terminal.open-local-from-queue'});showTerminal();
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
 const queueItems=allJobs.filter(job=>['queued','running','unknown'].includes(job.run.status));
 const context=JSON.stringify({workflow:section.startsWith('plan:')?plans.find(p=>p.id===section.slice(5)):section.startsWith('workflow:')?tasks.find(t=>t.id===section.slice(9)):null,clusters:project?.policy.clusters||[],project:project?{id:project.id,name:project.name,policy:project.policy}:null,selectedRun:selectedRun?{id:selectedRun.id,engine:selectedRun.engine,status:selectedRun.status}:null,environments:environments.map(e=>({id:e.id,name:e.name}))});
 async function openTask(id:string,operation?:OperationId){
  if(openingRunRef.current?.id===id&&openingRunRef.current.sequence===openSeq.current)return;
  const sequence=++openSeq.current,ticket={id,sequence};openingRunRef.current=ticket;setOpeningRun(ticket);
  const scope=recordScopeRef.current,{sourceId,generation}=recordServiceRef.current,epoch=workerHydrationEpoch.current;
  const current=()=>sequence===openSeq.current&&mounted.current&&recordScopeRef.current?.key===scope?.key&&
   (scope?recordServiceRef.current.phase==='ready'&&recordServiceRef.current.sourceId===sourceId&&recordServiceRef.current.generation===generation:workerHydrationEpoch.current===epoch);
  try{
   if(scope&&!generation&&!await verifyRecordSource(scope,sourceId,current))return;
   const run=scope&&sourceId&&generation?
    await readManagedRunFor<Run>(scope,sourceId,generation,{runId:id,kind:'local',operation:'status'}):
    await api<Run>('POST','/api/run/status',{run_id:id},undefined,scope?sourceId:verifiedExecutionSource.current??undefined);
   if(!current()||scope&&!generation&&!await verifyRecordSource(scope,sourceId,current))return;
   if(run.id!==id)throw Error(t('作业服务返回的记录与所选作业不一致。'));
   if(scope){recordReadSequence.current++;recordReadPending.current=null;}
   invalidateRefresh();setRuns(old=>[run,...old.filter(r=>r.id!==run.id)]);if(scope&&sourceId)setRecordDetailReceipt({id,sourceId,scopeKey:scope.key});setPrimaryPanel('workspace');setSelected(id);setSection('task:'+id);if(!scope)void refresh();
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
 async function readManagedRunFor<T>(scope:NonNullable<ReturnType<typeof selectedRecordScope>>,sourceId:string,generation:string,operation:ManagedRunReadOperation){
  const current=()=>mounted.current&&recordScopeRef.current?.key===scope.key&&recordServiceRef.current.scopeKey===scope.key&&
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
 function replaceTask(run:Run){openSeq.current++;invalidateRefresh();setRuns(old=>[run,...old.filter(r=>r.id!==run.id)]);setSelected(run.id);setSection('task:'+run.id);}
 function openWorkflow(id:string){openSeq.current++;setSection('workflow:'+id);setSelected(null);}
 function rememberWorkspaceScroll(){
  const content=workspaceContent.current,previousSection=workspacePage.current;
  if(workspacePanelVisible&&content&&previousSection===sectionRef.current)workspaceScroll.current.set(previousSection,content.scrollTop);
 }
 async function go(id:string,cluster?:ClusterLocation){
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
 function connectFromGuide(kind:'wsl'|'ssh'){
  if(kind==='wsl'&&!isActiveSshResource(computeResource)&&!selectedConversationRef.current?.taskId){openLocalCompute();return;}
  lessonOpener.current=document.activeElement as HTMLElement|null;
  setGuideKind(kind);setComputeChooserEdit(undefined);setComputeChooser('general');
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
    if(!target){connectFromGuide('ssh');break;}
    rememberCluster(target,destination);setLesson({destination});
    const text=english?`Use resource ssh:${target.profileId} (${target.name}, saved version ${target.profileVersion}). Verify its registered workspace and list the workfile directory. If authorized, write a new practice note named aimatterlab-guide-${crypto.randomUUID().slice(0,8)}.txt under workfile and report its actual absolute path. Use the existing connection. Do not submit a job.`:
     `请使用资源 ssh:${target.profileId}（${target.name}，已保存版本 ${target.profileVersion}）。核对已登记的总工作区并列出 workfile 目录。若有此权限，请在 workfile 下写一个新的练习笔记 aimatterlab-guide-${crypto.randomUUID().slice(0,8)}.txt，报告实际绝对路径。沿用原连接，不提交作业。`;
    askAgent(text);break;
   }
   case 'resume-cluster': {
    if(!clusterGuide){connectFromGuide('ssh');break;}
    const target=clusterGuide;
    if(target.step==='resource-tools'){setLesson({destination:target.step});setToolSetup({profileId:target.profileId,profileVersion:target.profileVersion,name:target.name,route:target.route});}
    else if(target.step==='ssh-service'){configureTerminalSsh({profileId:target.profileId,profileVersion:target.profileVersion,section:'service'});}
    else if(target.step==='ssh-login'){connectFromGuide('ssh');}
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
 function acceptSavedApproval({agentApprovalMode,developerComputeWorkspaceId}:Settings){
  if(mounted.current)setSettings(previous=>({...previous,agentApprovalMode,developerComputeWorkspaceId}));
 }
 const approvalEdges={manual:'chat.approval-mode-manual',auto:'chat.approval-mode-auto',full:'chat.approval-mode-full'} satisfies Record<ApprovalPatch['agentApprovalMode'],OperationId>;
 function saveApproval(patch:ApprovalPatch){
  if(approvalSave.current||settingsBackup.current||!settingsKnown.current)return Promise.resolve(false);
  const saving=invoke<Settings>('settings',patch).then(saved=>{
   if(saved?.agentApprovalMode!==patch.agentApprovalMode||saved.developerComputeWorkspaceId!==patch.developerComputeWorkspaceId){
    throw Error(t('保存结果尚未确认，请刷新已有配置核对后再操作。'));
   }
   acceptSavedApproval(saved);
   return true;
  }).catch(async error=>{
   if(!mounted.current)return false;
   operationFailed(approvalEdges[patch.agentApprovalMode],error);
   const state=await invoke<{settings:Settings}>('state').catch(()=>null);
   if(state?.settings)acceptSavedApproval(state.settings);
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
  settingsBackup.current=settingsRef.current;settingsWorkerReady.current=workerReady.current;setSettingsCategory(category);setModal('settings');
 }
 function openAccounts(provider:AgentProvider=agentProvider){setAccountsProvider(provider);setModal('accounts');}
 function openHistory(){setSearchHistoryBody(false);setModal('history');}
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
  const owner=selectedConversationRef.current,sequence=conversationSelectionSeq.current,prior=taskWorkerSource(owner?.taskId?agentTasks.find(task=>task.id===owner.taskId):undefined)?.binding;
  if(prior&&(prior.kind!=='ssh'||prior.profileId!==ref.profileId||prior.profileVersion!==ref.profileVersion))throw Object.assign(Error(t('此流程已绑定其他计算资源。请打开原资源，或为此资源新建流程。')),{code:'ssh_service_workflow_target_changed'});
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
  setToolSetup({profileId:resource.profileId,profileVersion:resource.profileVersion,name:resource.name});
 }
 function openResourceGuide(resource:ComputeConsoleResource){
  const previous=readClusterGuide(resource);
  rememberCluster(resource,previous?.step||(resource.service.status==='online'?'resource-tools':resource.managedId?'ssh-service':'ssh-login'));
  setLesson(null);setGuidePage('compute');
 }
 function openMissingResourceTool(task:any,tool:string,temporaryStep?:string){
  const binding=taskWorkerSource(task)?.binding,chat=selectedConversationRef.current;
  if(binding?.kind!=='ssh'||!chat||chat.provider!==task.provider||chat.threadId!==task.threadId)return;
  const resource=managed.resources.find(row=>row.profileId===binding.profileId&&row.profileVersion===binding.profileVersion);
  setWorkflowToolQuestion(previous=>previous?.taskId===task.id?null:previous);
  const config=task.deployment?.config,step=temporaryStep&&task.roadmap?.steps.find((item:{id:string})=>item.id===temporaryStep);
  if(temporaryStep&&(!step||step.tool!==tool||!offersPostprocessor(task.roadmap,step)||!config?.projectId||!config.targetId))return;
  const temporary=step?{stepId:step.id,projectId:config.projectId,clusterId:config.targetId,base:structuredClone(task.roadmap),
   description:[t('流程临时后处理工具'),task.id,step.id].join(' · ')}:undefined;
  setToolSetup({profileId:binding.profileId,profileVersion:binding.profileVersion,name:resource?.name||binding.profileId,
   missing:temporary?'private.workflow-'+crypto.randomUUID():tool,...temporary?{route:'custom',temporary}:{},taskId:task.id,conversationId:chat.id});
 }
 async function bindTemporaryTool(tool:string){
  const setup=toolSetup,temporary=setup?.temporary,chat=selectedConversationRef.current;
  if(!temporary||!setup.taskId||setup.conversationId!==chat?.id||chat?.taskId!==setup.taskId)return;
  const task=agentTasks.find(item=>item.id===setup.taskId),config=task?.deployment?.config,binding=taskWorkerSource(task)?.binding;
  if(config?.target!=='cluster'||config.projectId!==temporary.projectId||config.targetId!==temporary.clusterId||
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
 function configureResourceToolTarget(kind:'scheduler'|'project'){
  if(!toolSetup)return;
  const target=toolSetup,selected=computeResourceRef.current;
  const original=taskWorkerSource(activeFlow)?.binding;
  const exact={profileId:target.profileId,profileVersion:target.profileVersion};
  const workerScope=kind==='project'&&selected?.kind==='ssh-connection'&&selected.status==='selected'&&selected.authentication==='verified'&&
   selected.profileId===target.profileId&&selected.profileVersion===target.profileVersion&&selected.connectionId&&workerReady.current&&
   (!original||original.kind==='ssh'&&original.profileId===target.profileId&&original.profileVersion===target.profileVersion)?{...exact,connectionId:selected.connectionId}:undefined;
  setToolSetupReturn({destination:workerScope?'project':'scheduler',owner:selectedConversationRef.current?.id,scope:resourceScopeRef.current,opener:document.activeElement as HTMLElement|null,workerScope});
  setToolSetupTargetDefaults(old=>old?.profileId===exact.profileId&&old.profileVersion===exact.profileVersion?old:exact);
  void resourceWorkspaces.read(exact).then(value=>{
   if(mounted.current&&value.status==='confirmed'&&value.profileId===exact.profileId&&value.profileVersion===exact.profileVersion)setToolSetupTargetDefaults(old=>old?.profileId===exact.profileId&&old.profileVersion===exact.profileVersion?{...old,root:value.directories[0]}:old);
  }).catch(()=>{});
  if(workerScope){openProjects();return;}
  configureTerminalSsh({...exact,section:'service'});
 }
 function rememberToolScheduler(value:{id:string}){
  const edit=computeChooserEdit;
  if(edit)setToolSetupTargetDefaults(old=>old?.profileId===edit.profileId&&old.profileVersion===edit.profileVersion?{...old,schedulerId:value.id}:old);
 }
 function discussResourceTool({route,tool,directory,candidate,target:queue,description,source,setupIds}:ResourceToolDiscussion){
  if(!toolSetup)return;
  const instructions={fresh:'Prepare a pinned acquisition and minimal test for a new tool.',existing:'Use discover_resource_tool_scripts for a read-only scan and representative-script review when the directory is supplied. I will choose the script.',custom:'Prepare a private manifest for my program with its source, environment, execution interface, input/output and minimal test.'};
  const zh={fresh:'为新工具准备指定版本的获取方案与最小测试。',existing:'在已知目录时用 discover_resource_tool_scripts 只读分类扫描已有脚本，由我核对并选择代表脚本。',custom:'为我的程序准备私有清单，涵盖来源、环境、运行接口、输入输出和最小测试。'};
  const target=`${toolSetup.name} · ssh:${toolSetup.profileId} · v${toolSetup.profileVersion}`;
  const details=JSON.stringify({tool,directory,candidate,queue,description,source,...toolSetup.temporary?{manifest:{description:toolSetup.temporary.description},project_id:toolSetup.temporary.projectId,cluster_id:toolSetup.temporary.clusterId}:{}},null,2);
  const text=settings.language==='en'?`Use this exact compute resource: ${target}. ${instructions[route]} Read the resource tool setup guidance, use list_resource_tools for available targets, and save a reviewed draft through plan_resource_tool_setup for route ${route}. I will review it in tool setup before any installation or test.\n${details}`:
   `使用这个计算资源 ${target}。${zh[route]}请读工具配置指导，用 list_resource_tools 核对可用的测试目标，再按 ${route} 路线用 plan_resource_tool_setup 保存待核对草稿。回到工具配置由我审阅后再安装或测试。\n${details}`;
  setToolSetupReview({...toolSetup,route,newPlanAfter:setupIds,conversationId:selectedConversationRef.current?.id,selectionSeq:conversationSelectionSeq.current,provider:agentProvider});
  closeResourceTools();askAgent(text,toolSetup.taskId,setupGuidance('cluster.resource-tools',t('配置资源工具')));
 }
 function acceptConversationWithToolPlan(value:Conversation|null,nonce?:string){
  acceptAgentConversation(value,nonce);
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
 async function connectSavedLocal(profile:WslComputeProfile){
  if(explicitConnection.current!==null)return;
  const sequence=conversationSelectionSeq.current,token=Date.now(),initialSelection=computeResourceRef.current?.selectionId??null;
  explicitConnection.current=token;setComputeChooser(null);
  const current=()=>mounted.current&&sequence===conversationSelectionSeq.current;
  try{
   const originalResource=await computeResources.status();
   if(!current()||(computeResourceRef.current?.selectionId??null)!==initialSelection)return;
   acceptComputeResource(originalResource);
   if(originalResource.selectionId){
    const cleared=await computeResources.clear(originalResource.selectionId);
    if(!current())return;
    const selected=computeResourceRef.current?.selectionId??null;
    if(selected!==null&&selected!==originalResource.selectionId)return;
    if(cleared.selectionId!==null||cleared.kind!==null||cleared.status!=='none')throw Error(t('操作结果尚未确认，请刷新原连接；不会自动重连或重发。'));
    acceptComputeResource(cleared);
   }
   const connected=await openComputeGuide(undefined,{id:profile.id,version:profile.version});
   if(!current()||!connected||computeResourceRef.current?.selectionId)return;
   const state=await invoke<{settings:Settings}>('state');
   if(!current()||computeResourceRef.current?.selectionId)return;
   setSettings(state.settings);settingsKnown.current=true;await observeWorker(null,true);
   if(current()&&!computeResourceRef.current?.selectionId)setComputeChooser('general');
  }catch(e){operationFailed('compute.profile-connect-wsl',e);}finally{if(explicitConnection.current===token)explicitConnection.current=null;}
 }

 function connectSavedSsh(profile:SshComputeProfile,options?:{plain?:boolean;operationId?:OperationId}){
  if(guideShowing){rememberCluster({profileId:profile.id,profileVersion:profile.version,name:profile.name},'ssh-login');setLesson({destination:'ssh-login'});}
  setGuideKind(undefined);setComputeChooser(null);setComputeChooserEdit(undefined);setPrimaryPanel('workspace');
  const connectionId=options?.plain?undefined:savedSshChoice(profile,computeResourceRef.current,managed.resources,managedPending).connectionId;
  setTerminalRequest({nonce:crypto.randomUUID(),kind:'ssh',mode:profile.mode,profileId:profile.id,version:profile.version,profileName:profile.name,
   ...(connectionId?{connectionId}:{}),connectionMode:options?.plain?'plain':'managed',operationId:options?.operationId??'compute.profile-connect'});
  showTerminal();
 }
 function configureTerminalSsh(ref?:{profileId:string;profileVersion:number;section?:'service'|'environment';requireConnectionChoice?:boolean},connectionId?:string,sessionId?:string){setComputeChooserEdit(ref?{...ref,connectionId,sessionId,nonce:crypto.randomUUID()}:undefined);setComputeChooser('general');}
 function observeSavedSshProfile(profile:ComputeProfile,previousVersion:number){
  const origin=terminalRequest,edit=computeChooserEdit;
  if(profile.kind!=='ssh'||profile.version===previousVersion||edit?.profileId!==profile.id||edit.profileVersion!==previousVersion||!edit.connectionId||origin?.profileId!==profile.id||origin.version!==previousVersion)return;
  const connectionId=edit.connectionId;
  void sshConnections.state({connectionId}).then(value=>{
   if(!mounted.current||value.connectionId!==connectionId||value.status!=='authenticated'||value.authentication!=='verified'||value.profileId!==profile.id||value.profileVersion!==profile.version)return;
   const sessionId=edit.sessionId||origin.sessionId;
   setTerminalRequest(current=>current?.nonce===origin.nonce?{...current,nonce:crypto.randomUUID(),connectionId,sessionId,version:profile.version,profileName:profile.name,reviewWorkspace:undefined,exact:true}:current);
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
 function openLocalCompute(){if(modal==='settings'){if(settingsSavingRef.current)return;closeSettings();}setComputeChooser(null);void connectWorker();}
 async function openSshConfiguration(){setGuideKind(undefined);if(modal==='settings'){if(settingsSavingRef.current)return;closeSettings();}setComputeChooser(null);if(await go('ssh')&&guideShowing)setLesson({destination:'ssh-settings'});}
 function openProjects(){if(modal==='settings'){if(settingsSavingRef.current)return;closeSettings();}setModal('projects');}
 function closeSettings(){if(settingsSavingRef.current)return;const backup=settingsBackup.current,wasReady=settingsWorkerReady.current;settingsBackup.current=null;settingsWorkerReady.current=false;if(backup){setSettings(backup);setLanguage(backup.language||'zh-CN');}setModal('');if(wasReady&&!workerReady.current)void observeWorker();}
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
  if(selectedConversationRef.current?.id===value.id){captureComposerFocus();conversationSelectionSeq.current++;beginWorkerGate();setSkill(undefined);conversationChanged(null);setAgentIntent(undefined);setPlanningMode(false);setSessionSelection({nonce:crypto.randomUUID(),new:true,reconnect:false});void observeWorker();}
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
 function openChatGroup(fromHistory=false){
  setGroupName('');setChatGroupFromHistory(fromHistory);setModal('chat-project');
 }
 function closeChatGroup(){setModal(chatGroupFromHistory?'history':'');}
 function startGroupConversation(groupId:string|null,fromHistory=false){
  if(fromHistory){setModal('');setSearchHistoryBody(false);}
  setChatGroupId(groupId);void newConversation();
 }
 async function createChatGroup(){
  if(!groupName.trim()||busy)return;
  setBusy(true);
  try{
   const group=await invoke<{id:string;name:string}>('conversation.createGroup',{name:groupName.trim()});
   setChatGroups(old=>[...old,group]);
   if(!chatGroupFromHistory)setModal('');
   startGroupConversation(group.id,chatGroupFromHistory);
  }catch(error){operationFailed('conversation.group-create',error);}
  finally{setBusy(false);}
 }
 const rowActions:ConversationRowActions={
  open(conversation){if(modal==='history')setModal('');void chooseConversation(conversation);},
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
 async function openWorkflowDiscussion({taskId,provider,threadId,text,skill}:DiagnosticRepairRequest & Pick<AgentIntent,'skill'>){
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
   setAgentIntent({id:crypto.randomUUID(),taskId,provider,threadId,text,skill});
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
 const entityMissing=section.startsWith('deployment:')?!agentTasks.some(t=>t.id===section.slice(11)):section.startsWith('agent-task:')?!agentTasks.some(k=>k.id===section.slice(11)):section.startsWith('plan:')?!plans.some(p=>p.id===section.slice(5)&&tasks.some(k=>k.id===p.taskId)):section.startsWith('workflow:')?!tasks.some(k=>k.id===section.slice(9)):section.startsWith('tool:')?!tools.some(k=>k.id===section.slice(5)):section.startsWith('task:')?false:section.startsWith('cluster-run:')?false:!(sections.some(s=>s[0]===section)||section==='editor');
 function jobConversationLink(location:Job['location'],id:string){
  const observed=recordObservations[location];
  if(!observed.loaded||observed.sourceChanged)return null;
  const run=(location==='cluster'?visibleClusterRuns:visibleRuns).find(row=>row.id===id)??{id};
  const conversation=boundJobConversation({location,run},agentTasks,conversations,observed.sourceId,managedPending?undefined:managed.runConversations);
  return conversation?<Button data-testid="detail-origin-conversation" onClick={()=>void chooseConversation(conversation)}><MessageSquare size={15}/>{t('返回会话')} · {conversation.name}</Button>:null;
 }
 const retainedTask=agentTasks.find(task=>task.id===selectedConversationRef.current?.taskId);
 const selectedRecordsReady=!!selectedRecords&&recordService.phase==='ready'&&recordService.scopeKey===selectedRecords.key;
 const failure=scopedRecords?recordService.diagnostic:undefined;
 const recordDiagnostic=failure?`${t(recordDiagnosticMessage(failure.code,managedPending?undefined:hostedRecordService,recordService.phase))} [${failure.reference}]`:undefined;
 const recordsConnected=selectedRecords?selectedRecordsReady:worker&&!disconnected;
 const recordsExecutionAllowed=worker&&!disconnected&&(!selectedRecords||selectedRecords.workerFallback&&selectedRecordsReady&&recordService.sourceId===workerSourceId);
 const displayedServiceVersion=selectedRecords?recordService.serviceVersion||'unconfirmed':serviceVersion;
 const remoteServiceNewer=selectedRecordsReady&&recordService.release?.order==='remote_newer';
 const localRecordRetained=!!selectedRecords&&recordDetailReceipt?.id===section.slice(5)&&recordDetailReceipt.sourceId===recordService.sourceId&&
  recordDetailReceipt.scopeKey===selectedRecords.key&&!recordObservations.local.sourceChanged;
 const runSourceReady=selectedRecords?canOpenRecord('local')&&(!recordObservations.local.stale||localRecordRetained):
  worker&&!disconnected&&recordObservations.local.loaded&&!recordObservations.local.stale&&runSourceEpoch===workerHydrationEpoch.current;
 const openRunRecord=section.startsWith('task:')&&(runSourceReady||localRecordRetained)?visibleRuns.find(run=>run.id===section.slice(5)):undefined;
 function canOpenRecord(location:Job['location']){
  const observed=recordObservations[location];
  if(!recordsConnected||!observed.loaded||observed.sourceChanged)return false;
  return selectedRecords?observed.sourceId===recordService.sourceId:observed.workerEpoch===workerHydrationEpoch.current;
 }
 const clusterSourceReady=canOpenRecord('cluster');
 const clusterSettingsSource=workerSourceId||verifiedExecutionSource.current||'';
 const clusterRecordSource=selectedRecords?recordObservations.cluster.sourceId:clusterSettingsSource;
 const clusterRecordRetained=!!clusterRecordSource&&recordObservations.cluster.loaded&&!recordObservations.cluster.sourceChanged&&
  recordObservations.cluster.sourceId===clusterRecordSource&&clusterRecordSource===(selectedRecords?verifiedRecordSource.current:verifiedExecutionSource.current);
 const {sourceId:managedRecordSource,generation:managedRecordGeneration}=recordService;
 const readManagedRun:ManagedRunReader|undefined=selectedRecords&&scopedRecords&&managedRecordSource&&managedRecordGeneration?
  operation=>readManagedRunFor(selectedRecords,managedRecordSource,managedRecordGeneration,operation):undefined;
 const statusKnown=canOpenRecord('local')&&clusterSourceReady&&!recordObservations.local.stale&&!recordObservations.cluster.stale;
 const conversationWorkspace=section==='home'||section.startsWith('agent-task:')||section.startsWith('deployment:');
 const sidebarExpanded=sidebarVisible&&windowWidth>=1180;
 const availableWidth=windowWidth-(sidebarExpanded?sidebarWidth+7:56);
 const layoutKey=conversationWorkspace?'agentLayout':'overviewAgentLayout';
 const centerLayout=settings[layoutKey]==='center';
 const offerCompactPanes=windowWidth<=1024&&availableWidth>=620;
 const singlePanel=availableWidth<620||offerCompactPanes&&compactPane;
 const paneMax=Math.max(260,conversationWorkspace||centerLayout?availableWidth-290:Math.min(600,Math.floor(availableWidth*.45)));
 const savedPaneWidth=conversationWorkspace?agentWidth:overviewAgentWidth;
 const defaultPaneWidth=centerLayout?Math.round(availableWidth*.60):340;
 const displayAgentWidth=Math.min(paneMax,Math.max(260,savedPaneWidth||defaultPaneWidth));
 const agentPanelVisible=agentVisible&&(!singlePanel||primaryPanel==='agent');
 const workspacePanelVisible=!agentVisible||!singlePanel||primaryPanel==='workspace';
 const terminalPanelVisible=bottomTab==='terminal'&&bottomExpanded&&workspacePanelVisible;
 const recordSurfaceVisible=workspacePanelVisible&&(section==='home'||section==='runs'||section.startsWith('task:')||
  section.startsWith('cluster-run:')||bottomExpanded&&bottomTab==='queue');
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
 const homeNeedsCompute=section==='home'&&!hostedSummary&&!recordsConnected&&!(isSshResource(computeResource)&&computeResource.status==='selected'&&computeResource.processStatus==='running'&&computeResource.alive===true);
 const workspaceComputeEntry=workspacePanelVisible&&(homeNeedsCompute||section==='compute-resources'||section==='environments');
 const homeSshService=computeResource?.kind==='ssh-connection'&&computeResource.status==='selected'&&computeResource.authentication==='verified'&&
  computeResource.profileId&&computeResource.profileVersion&&computeResource.connectionId&&(!flowWorker||flowWorker.kind==='ssh'&&
   flowWorker.profileId===computeResource.profileId&&flowWorker.profileVersion===computeResource.profileVersion)
  ?{profileId:computeResource.profileId,profileVersion:computeResource.profileVersion,connectionId:computeResource.connectionId}:null;
 const homeDeployment=retainedTask?.deployment?.config;
 const homeQueueTarget=worker&&!disconnected&&workerSourceId&&retainedTask?.workerSourceId===workerSourceId&&
  homeDeployment?.target==='cluster'&&homeDeployment.targetId;
 const SidebarResource=workspaceComputeEntry?'div':'button';
 const queueStatusKnown=statusKnown&&!(managedPending&&showHosted);
 function onTerminalError(error:unknown) {
  if(terminalPanelVisible&&error instanceof Error&&'presentation' in error&&error.presentation==='inline')return;
  onError(error);
 }
 const needsPanelSelection=singlePanel||offerCompactPanes;
 const closePalette=()=>{setCommand(false);setPaletteSearch('');};
 const paletteBlocked=deleting||renaming||busy||imageSaving||!!modal||!!deleteTarget||!!renameTarget;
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
  if(!settingsKnown.current||guideShowing||modal||command||computeChooser||computeGuide||sshGuide||toolSetup||hasOpenDialog()||promptedFsmVersions.current.has(fsmUpgradeKey))return;
  promptedFsmVersions.current.add(fsmUpgradeKey);setModal('custom-fsm-upgrade');
 },[fsmUpgradeKey,settings,guideShowing,modal,command,computeChooser,computeGuide,sshGuide,toolSetup,deleteTarget,renameTarget]);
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
  else if(modal==='history'){setSearchHistoryBody(false);setModal('');}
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
   case 'history':leaveCustomFsmOrigin();openHistory();return;
   case 'projects':leaveCustomFsmOrigin();openProjects();return;
   case 'software-updates':leaveCustomFsmOrigin();openUpdates();return;
   case 'search':leaveCustomFsmOrigin();setCommand(true);return;
   case 'connect-compute':leaveCustomFsmOrigin();openComputeResources();return;
   case 'new-conversation':case 'new-computation':if(await newConversation(action==='new-computation'))leaveCustomFsmOrigin();return;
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
   if(modal==='history'){setModal('');setSearchHistoryBody(false);}else openHistory();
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
  search:()=>{if(command)closePalette();else setCommand(true);},
  conversation:()=>{if(!paletteBlocked)void newConversation();},
  sidebar:toggleSidebar,
  bottom:toggleBottomPanel,
  settings:openSettings,
  help:()=>setModal('shortcuts'),
 };
 shortcutHandler.current=event=>{
  const id=workspaceShortcut(event);
  if(!id)return;
  if(guideShowing||projectPolicyOwner.current.modal==='project-edit'&&projectPolicyOwner.current.saving){event.preventDefault();return;}
  if(hasOpenDialog()&&!(id==='search'&&command)&&!(id==='sidebar'&&modal==='history'))return;
  event.preventDefault();
  event.stopPropagation();
  shortcutActions[id]();
 };
 useLayoutEffect(()=>{
  const content=workspaceContent.current;
  if(!content||section===workspacePage.current||!workspacePanelVisible||guideShowing||modal||command||!!computeChooser||sshGuide||computeGuide)return;
  if(section==='ssh'&&clusterLocation?.focusSection){workspacePage.current=section;return;}
  const opener=document.activeElement,lastScroll=workspaceScroll.current.get(section)||0;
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
 },[section,workspacePanelVisible,guideShowing,modal,command,computeChooser,sshGuide,computeGuide,clusterLocation?.focusSection]);
 const {shownConversations,archivedConversations}=useMemo(()=>{
  const matches=conversations.filter(conversation=>conversationMatches(conversation,conversationSearch,projects.find(project=>project.id===conversation.projectId)?.name||''));
  return {shownConversations:matches.filter(conversation=>!conversation.archived),archivedConversations:matches.filter(conversation=>conversation.archived)};
 },[conversations,conversationSearch,projects]);
 const conversationLanguage=getLanguage();
 const conversationRows=useMemo(()=>{
  const pinned:ReturnType<typeof conversationRow>[]=[],ungrouped:ReturnType<typeof conversationRow>[]=[];
  const grouped=new Map<string,ReturnType<typeof conversationRow>[]>();
  const all=shownConversations.map(conversation=>{
   const row=conversationRow(conversation);
   if(conversation.pinned)pinned.push(row);
   else{
    if(!conversation.groupId)ungrouped.push(row);
    if(conversation.groupId!=null){
     const group=grouped.get(conversation.groupId);
     if(group)group.push(row);else grouped.set(conversation.groupId,[row]);
    }
   }
   return row;
  });
  return {all,pinned,grouped,ungrouped};
 },[shownConversations,managed.conversations,managedPending,activityByConversation,chatGroups,selectedConversationId,deletionControls,settings.resourceBadgeMotion,historyEnabled,conversationLanguage]);
 const recentConversations=conversations.filter(conversation=>!conversation.archived&&(!retainedTask||conversation.taskId!==retainedTask.id)).slice(0,4);
 const openChatGroups=new Set(chatGroups.filter(group=>!collapsedChatGroups.includes(group.id)).map(group=>group.id));
 const sidebarConversationIds=new Set(sidebarExpanded&&!deleting?shownConversations.filter(conversation=>
  conversation.pinned||!conversation.groupId||openChatGroups.has(conversation.groupId)).map(conversation=>conversation.id):[]);
 const visibleQueueKeys=new Set(workspacePanelVisible&&bottomExpanded&&bottomTab==='queue'?queueItems
  .filter(job=>canOpenRecord(job.location)).map(job=>job.key):[]);
 const assetWorkerScope=JSON.stringify([settings.distribution,settings.workerRoot,settings.workerPort,workerHydrationEpoch.current]);
 async function openChatOriginalRun(id:string,ref?:import('../features/conversations/tool-activity.mjs').OriginalToolRun,verifiedSourceId?:string){
  if(!ref){openWorkflowRun(id,'cluster',activeFlow);return;}
  await openIndexedRun(id,ref.kind==='cluster-run'?'cluster':'local',ref.toolCallId?verifiedSourceId:ref.sourceId,ref.projectId);
 }
 async function openIndexedRun(id:string,location:Job['location'],sourceId:string|undefined,projectId:string){
  const epoch=workerHydrationEpoch.current,selection=conversationSelectionSeq.current;
  const scope=recordScopeRef.current,service=recordServiceRef.current,activeSourceId=recordObservations[location].sourceId;
  const current=()=>mounted.current&&epoch===workerHydrationEpoch.current&&selection===conversationSelectionSeq.current&&
   scope?.key===recordScopeRef.current?.key&&(!scope||service.generation===recordServiceRef.current.generation&&
    service.sourceId===recordServiceRef.current.sourceId&&service.phase===recordServiceRef.current.phase);
  try{
   const unavailable=()=>Error(t('请先连接此作业的原计算服务并刷新作业记录。'));
   if(!sourceId||!activeSourceId||!projectId||!canOpenRecord(location))throw unavailable();
   if(scope&&service.generation){
    if(service.phase!=='ready'||service.scopeKey!==scope.key||service.sourceId!==activeSourceId)throw unavailable();
   }else{
    const status=await readWorkerStatus();
    if(!current())return;
    if(status.status!=='connected'||status.sourceId!==activeSourceId)throw unavailable();
   }
   let recordId=id;
   if(sourceId!==activeSourceId){
    const request:ManagedRunReadOperation=location==='cluster'?{kind:'cluster',operation:'observation',runId:id,originalSourceId:sourceId}:
     {kind:'local',operation:'status',runId:id,originalSourceId:sourceId};
    const migrated=scope&&service.generation?await readManagedRunFor<Run|ClusterJob>(scope,activeSourceId,service.generation,request):
     await api<Run|ClusterJob>('POST',location==='cluster'?'/api/cluster/observation':'/api/run/status',{run_id:id},undefined,sourceId);
    if(!current())return;
    if(migrated?.migration_origin?.run_id!==id||migrated.project_id!==projectId)throw unavailable();
    recordId=migrated.id;
   }
   const record=allJobs.find(job=>job.location===location&&job.run.id===recordId&&job.run.project_id===projectId);
   if(!current())return;
   if(!record)throw unavailable();
   await openJob(record,'chat');
  }catch(error){if(current())onRecordError(error,'chat.open-original-run');}
 }
 function openWorkflowRun(id:string,location:Job['location'],task:any){
  if(task?.workerSourceId&&task.workerSourceId!==recordObservations[location].sourceId&&canOpenRecord(location)){
   const projectId=task.deployment?.config?.projectId||task.deploymentDraft?.config?.projectId||task.projectId;
   void openIndexedRun(id,location,task.workerSourceId,projectId);
   return;
  }
  if(selectedRecords){
   if(!selectedRecordsReady||!task||task.workerSourceId!==recordService.sourceId){go('runs');return;}
   if(!recordsExecutionAllowed){
    const record=allJobs.find(job=>job.location===location&&job.run.id===id);
    if(record&&canOpenRecord(location))void openJob(record);else go('runs');
    return;
   }
  }
  if(location==='cluster')go('cluster-run:'+id);else void openTask(id);
 }
 const recordOperations={
  records:{local:'run.open-local-record',cluster:'run.open-cluster-record'},
  chat:{local:'chat.open-original-run',cluster:'chat.open-original-run'},
  queue:{local:'run.queue-local-record',cluster:'run.queue-cluster-record'},
  commands:{local:'run.command-local-record',cluster:'run.command-cluster-record'}
 } satisfies Record<string,Record<Job['location'],OperationId>>;
 async function openJob(job:Job,origin?:keyof typeof recordOperations){
  const operation=origin?recordOperations[origin][job.location]:undefined;
  const scope=recordScopeRef.current,observation=recordObservations[job.location],{sourceId,generation}=recordServiceRef.current;
  if(scope?.key!==selectedRecords?.key||!canOpenRecord(job.location))return;
  if(scope){const current=()=>mounted.current&&recordScopeRef.current?.key===scope.key&&recordServiceRef.current.phase==='ready'&&recordServiceRef.current.sourceId===sourceId&&recordServiceRef.current.generation===generation;if(!current()||observation.sourceChanged||observation.sourceId!==sourceId)return;if(job.location==='cluster'&&!generation){
   const ticket={id:job.run.id,sequence:++openSeq.current};openingRunRef.current=ticket;setOpeningRun(ticket);
   try{if(!await verifyRecordSource(scope,sourceId,()=>current()&&ticket.sequence===openSeq.current))return;}catch(error){if(current()&&ticket.sequence===openSeq.current)onRecordError(error,operation);return;}finally{if(openingRunRef.current===ticket){openingRunRef.current=null;if(mounted.current)setOpeningRun(null);}}
  }}
  if(job.location==='cluster'){setPrimaryPanel('workspace');setSelected(null);setSection('cluster-run:'+job.run.id);}else void openTask(job.run.id,operation);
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
  const wasReady=settingsWorkerReady.current;
  settingsBackup.current=null;settingsWorkerReady.current=false;settingsSavingRef.current=false;setSettingsSaving(false);
  settingsKnown.current=true;setLanguage(saved.language||'zh-CN');setSettings(saved);
  applyLocalPreferenceReset(setupGuide);setGuideInfo(setupGuide);setGuidePage('welcome');
  setGuideKind(undefined);setGuideProvider(undefined);setGuideReply(null);setLesson(null);setDismissedLesson(null);lessonOpener.current=null;
  if(lesson?.destination==='resource-tools')setToolSetup(null);
  setModal('');
  if(wasReady&&!workerReady.current)void observeWorker();
 }
 function rememberSavedSettings(saved:Settings){
  if(settingsBackup.current&&(settingsBackup.current[layoutKey]||'right')!==(saved[layoutKey]||'right')&&saved[layoutKey]===settingsRef.current[layoutKey]){
   revealLayout(saved[layoutKey]||'right',true);
  }
  settingsBackup.current=saved;
 }
 function selectToolSkill(value:SkillAttachment){setSkill(value);setAgentVisible(true);}
 const lessonControls=lesson&&guidePage&&!modal&&!command&&!computeChooser&&!computeGuide&&!sshGuide
  ? <SetupLesson lesson={lesson} page={guidePage} english={settings.language==='en'} showFocus={dismissedLesson!==lesson}
    onDismiss={()=>setDismissedLesson(lesson)} onRehighlight={()=>setDismissedLesson(null)} onReturn={openSetupGuide}/> : null;
 const canReviewToolSetup=toolSetupReview&&!sessionSelection?.pending&&(toolSetupReview.conversationId?selectedConversationId===toolSetupReview.conversationId:!selectedConversationId&&agentProvider===toolSetupReview.provider&&toolSetupReview.selectionSeq===conversationSelectionSeq.current);
 const pendingWorkflowTool=workflowToolQuestion&&activeFlow?.id===workflowToolQuestion.taskId&&toolQuestionRevision(activeFlow)===workflowToolQuestion.workflowRevision&&flowWorker?.kind==='ssh'&&flowWorker.profileId===workflowToolQuestion.profileId&&flowWorker.profileVersion===workflowToolQuestion.profileVersion?workflowToolQuestion:null;
 const selectedLocalConversation=workerRestoring?null:selectedConversationRef.current,localSelectionSeq=conversationSelectionSeq.current;
 const savedApprovalSettings=settingsBackup.current??settings;
 const approvalControl=<ComposerApproval mode={settingsKnown.current?configuredApprovalMode(savedApprovalSettings):undefined} workspaceId={savedApprovalSettings.developerComputeWorkspaceId}
  resources={managed.resources} observation={managed.observation} blocked={!agentPanelVisible||!!modal||command||guideShowing||!!computeChooser||!!computeGuide||!!sshGuide}
  onSave={saveApproval} onOpenComputeResources={openComputeResources} onRetryResources={managed.retry}/>;
 const localConversationProps={selectedLocalConversation,historyTarget,terminalDraft,approvalControl,onOpenHistoryLocation:(anchor:ConversationAnchor)=>void openHistoryLocation(anchor),isLocalConversationCurrent:()=>!!selectedLocalConversation&&
  mounted.current&&localSelectionSeq===conversationSelectionSeq.current&&selectedLocalConversation.id===selectedConversationRef.current?.id};
 const toolProjectDefaults=projectToolResource&&toolSetupTargetDefaults&&toolSetupTargetDefaults.profileId===projectToolResource.profileId&&toolSetupTargetDefaults.profileVersion===projectToolResource.profileVersion?toolSetupTargetDefaults:null;
 const toolSchedulerDefaults=computeChooserEdit&&toolSetupTargetDefaults&&toolSetupTargetDefaults.profileId===computeChooserEdit.profileId&&toolSetupTargetDefaults.profileVersion===computeChooserEdit.profileVersion?toolSetupTargetDefaults:null;
 return <EvidenceConversation.Provider value={selectedLocalConversation&&!sessionSelection?.pending?selectedLocalConversation:null}><div className={guideShowing?"application showing-setup":"application"}>
  <MonitorAttention notices={managed.notices||[]} onOpen={openNotice} onDismiss={acknowledgeNotice}/>
   <header className="titlebar">
    {windowWidth>=1180&&!guideShowing&&<Button ref={navigationToggle} variant="icon" className="navigation-toggle" data-testid="toggle-navigation"
     aria-label={t(sidebarExpanded?'收起导航':'展开导航')} aria-expanded={sidebarExpanded} aria-controls="workspace-sidebar" aria-keyshortcuts="Control+B"
     tooltip={t(sidebarExpanded?'收起导航':'展开导航')+' · '+shortcutLabel('sidebar')} onClick={toggleSidebar}>
     {sidebarExpanded?<PanelLeftClose size={18} aria-hidden="true"/>:<PanelLeftOpen size={18} aria-hidden="true"/>}
    </Button>}
    <div className="brand"><span className="brand-mark"><Atom size={18}/></span><strong>{product.name}</strong><Tooltip asChild content={t('软件更新')}><button data-control="quiet" className={'version'+(updateVisible?' has-update':'')} aria-label={t('软件更新')} onClick={()=>setModal('updates')}>{updateVisible?t('软件更新')+' '+updates.state.version:STUDIO_VERSION}</button></Tooltip></div>
    {lessonControls}
    {guideInfo&&!guidePage&&<Tooltip asChild content={t('新手引导')}><button data-control="quiet" className="setup-help" data-testid="open-setup-guide" aria-label={t('新手引导')} disabled={!!modal||!!computeChooser||!!computeGuide||!!sshGuide} onClick={openSetupGuide}><CircleHelp size={16}/><span>{t('新手引导')}</span></button></Tooltip>}
    <div className="window-buttons">
     <Tooltip asChild content={t('最小化')}><button aria-label={t('最小化')} onClick={()=>void invoke('window',{action:'minimize'}).catch(()=>{})}><Minus size={13}/></button></Tooltip>
     <Tooltip asChild content={t('最大化或还原')}><button aria-label={t('最大化或还原')} onClick={()=>void invoke('window',{action:'maximize'}).catch(()=>{})}><Square size={11}/></button></Tooltip>
     <Tooltip asChild content={t('关闭')}><button className="close" aria-label={t('关闭')} onClick={()=>void invoke('window',{action:'close'}).catch(()=>{})}><X size={14}/></button></Tooltip>
    </div>
   </header>
  <div inert={guideShowing||undefined} className={"shell workspace-shell "+(centerLayout?'agent-center ':'')+(singlePanel?'single-panel':'')} style={{'--agent-width':displayAgentWidth+'px','--conversation-width':sidebarWidth+'px'} as React.CSSProperties} data-primary-panel={agentVisible?primaryPanel:'workspace'}>
    <nav hidden={sidebarExpanded} className="navigation-rail" aria-label={t('主导航')}>
     {!customOverrides.has('builtin.rail.search')&&<Tooltip asChild placement="right" content={t('搜索与命令')+' · '+shortcutLabel('search')}><button data-control="icon" aria-label={t('搜索与命令')} aria-keyshortcuts="Control+K" onClick={()=>setCommand(true)}><Search size={20}/></button></Tooltip>}
     <div className="rail-destinations">{mainDestinations.filter(([id])=>!customOverrides.has('builtin.rail.'+id)).map(([id,label,Icon])=><Tooltip key={id} asChild placement="right" content={t(label)}>
      <button data-control="navigation" data-testid={sidebarExpanded?undefined:'navigate-'+id} aria-label={t(label)} aria-current={primaryDestination(section)===id?'page':undefined} onClick={()=>id==='compute-resources'?openComputeConsole():go(id)}><Icon size={20}/></button>
     </Tooltip>)}{!sidebarExpanded&&fsmButtons('rail')}</div>
     {!homeVisible&&<Tooltip asChild placement="right" content={t('新对话')+' · '+shortcutLabel('conversation')}><button data-control="icon" data-testid={sidebarExpanded?undefined:'new-conversation'} aria-label={t('新对话')} aria-keyshortcuts="Control+N" onClick={()=>void newConversation()}><Plus size={19}/></button></Tooltip>}
     {!sidebarExpanded&&!homeVisible&&<Tooltip asChild placement="right" content={t('新建计算')}><button type="button" data-control="icon" className="rail-new-computation" data-testid="new-computation" aria-label={t('新建计算')} onClick={()=>newConversation(true)}><GitBranch size={19}/></button></Tooltip>}
     {!customOverrides.has('builtin.rail.history')&&<Tooltip asChild placement="right" content={t('历史会话')+(windowWidth<1180?' · '+shortcutLabel('sidebar'):'')}><button data-control="icon" aria-haspopup="dialog" data-testid={sidebarExpanded?undefined:'open-conversation-history'} aria-label={t('历史会话')} aria-keyshortcuts={windowWidth<1180?'Control+B':undefined} onClick={openHistory}><History size={19} aria-hidden="true"/></button></Tooltip>}
     <span className="rail-spacer"/>
     <div className="rail-settings-actions">
      {!sidebarExpanded&&!workspaceComputeEntry&&<Tooltip asChild placement="right" content={t('连接计算资源')}><button type="button" data-control="icon" data-testid="rail-connect-compute" aria-label={t('连接计算资源')} aria-haspopup="dialog" onClick={openComputeResources}><PlugZap size={17} aria-hidden="true"/></button></Tooltip>}
      {!homeVisible&&<Tooltip asChild placement="right" content={t('账号与 API')}><button data-control="icon" aria-haspopup="dialog" data-testid={sidebarExpanded?undefined:'open-accounts'} aria-label={t('账号与 API')} onClick={()=>openAccounts()}><KeyRound size={17}/></button></Tooltip>}
      {!customOverrides.has('builtin.rail.settings')&&<Tooltip asChild placement="right" content={t('设置')+' · '+shortcutLabel('settings')}><button data-control="icon" aria-haspopup="dialog" aria-label={t('设置')} aria-keyshortcuts="Control+," onClick={openSettings}><SettingsIcon size={18}/></button></Tooltip>}
      <UpdateButton {...updates} open={openUpdates} compact/>
     </div>
    </nav>
    <nav id="workspace-sidebar" className="sidebar" aria-label={t('工作台导航')} hidden={!sidebarExpanded}>
     <div className="sidebar-title">
      {!customOverrides.has('builtin.sidebar.search')&&<Tooltip asChild content={t('搜索与命令')+' · '+shortcutLabel('search')}><button className="quick-search" aria-label={t('搜索与命令')} data-control="quiet" aria-keyshortcuts="Control+K" onClick={()=>setCommand(true)}><Search size={16}/><span>{t('搜索与命令')}</span><kbd aria-hidden="true">{shortcutLabel('search')}</kbd></button></Tooltip>}
      {!homeVisible&&<Tooltip asChild content={t('账号与 API')}><button data-control="icon" aria-haspopup="dialog" className="icon-button sidebar-accounts" data-testid={sidebarExpanded?'open-accounts':undefined} aria-label={t('账号与 API')} onClick={()=>openAccounts()}><KeyRound size={17}/></button></Tooltip>}
     </div>
     <div className="primary-navigation">{mainDestinations.filter(([id])=>!customOverrides.has('builtin.sidebar.'+id)).map(([id,label,Icon])=><button key={id} data-control="navigation" data-testid={sidebarExpanded?'navigate-'+id:undefined} aria-current={primaryDestination(section)===id?'page':undefined} onClick={()=>id==='compute-resources'?openComputeConsole():go(id)}><Icon size={18}/><span>{t(label)}</span></button>)}</div>

    {!homeVisible&&<Tooltip asChild content={t('新对话')+' · '+shortcutLabel('conversation')}><button data-control="secondary" className="new-conversation-button sidebar-new-conversation" data-testid={sidebarExpanded?'new-conversation':undefined} aria-label={t('新对话')} aria-keyshortcuts="Control+N" onClick={()=>void newConversation()}><Plus size={16}/><span>{t('新对话')}</span></button></Tooltip>}
    {!homeVisible&&<button data-control="secondary" className="new-conversation-button sidebar-new-conversation" data-testid={sidebarExpanded?'new-computation':undefined} onClick={()=>newConversation(true)}><GitBranch size={16}/>{t('新建计算')}</button>}

    {sidebarExpanded&&nextAttention&&<NextConversationAttention onSelect={()=>void openConversationAttention(nextAttention)}/>}
    <label className="conversation-search"><Search size={14}/><input aria-label={t('搜索会话')} placeholder={t('搜索会话')} value={conversationSearch} onChange={event=>setConversationSearch(event.target.value)}/></label>
    {!customOverrides.has('builtin.sidebar.history')&&<Button size="sm" aria-haspopup="dialog" className="conversation-history-search-open" data-testid={sidebarExpanded?'open-conversation-history':undefined} onClick={openHistory}><History size={14} aria-hidden="true"/>{t('历史会话')}</Button>}
    <div className="sidebar-scroll conversation-sidebar" data-testid="conversation-sidebar">
     {sidebarExpanded&&fsmButtons('sidebar')}
     {!!pinnedTools.length&&(section!=='tools'||!workspacePanelVisible)&&<div className="pinned-tool-links" data-testid="sidebar-pinned-tools">
      <span className="nav-label">{t('常用工具')}</span>
      {pinnedTools.map(tool=><button type="button" data-control="navigation" aria-current={section==='tool:'+tool.id?'page':undefined} className="text-button" key={tool.id} onClick={()=>go('tool:'+tool.id)}>{t(tool.name)}</button>)}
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
     {!shownConversations.length&&conversationSearch.trim()&&<span className="muted">{t('没有匹配的会话')}</span>}</div>
    <div className="sidebar-bottom"><SidebarResource className={'resource-mini'+(workspaceComputeEntry?'':' compute-resource-entry')}
     {...workspaceComputeEntry?{'data-testid':'sidebar-compute-status'}:{type:'button' as const,'data-control':'secondary','data-testid':sidebarExpanded?'unified-compute-entry':undefined,'aria-label':t('连接计算资源'),onClick:openComputeResources}}>
     <i className={resourceOnline?'online':''} aria-hidden="true"/>
     <span><strong>{t(workspaceComputeEntry?'计算资源状态':'连接计算资源')}</strong>{hostedSummary?<small data-testid="active-ssh-resource">{hostedSummary}</small>:isSshResource(computeResource)?<small data-testid="active-ssh-resource">{computeResource.kind==='ssh-connection'?sshSummary(computeResource):<>{computeResourceLabel||t(computeResource.workflowReady?'SSH 作业服务':'SSH 终端')} · {t(computeResource.workflowReady?'工作流服务已连接':computeResource.status!=='selected'?'资源需重新选择':computeResource.processStatus==='exited'?'终端进程已退出':computeResource.processStatus==='expired'?'访问已过期':computeResource.processStatus!=='running'?'终端状态未知':computeResource.operator==='agent'?computeResource.agentReady?'由 Agent 操作':'Agent 访问待核对':computeResource.operator==='human'?'由你操作':'操作权限待核对')}</>}</small>:<small>{settings.distribution} · {tr(workerNotice||(disconnected?'连接中断 · 状态未知':worker?(serviceVersion==='different'?tr('已连接 · 服务版本不同'):serviceVersion==='unconfirmed'?tr('已连接 · 服务版本未核对'):gpuStale?tr('GPU 记录待核对'):gpuStatus[0]?gpuStatus[0].memory_used+' / '+gpuStatus[0].memory_total+' MiB':active.length+' '+tr('个运行任务')):'本地作业服务未连接'))}</small>}</span>
     {!workspaceComputeEntry&&<PlugZap size={16} aria-hidden="true"/>}
    </SidebarResource>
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
        <button type="button" data-control="disclosure" className="workspace-project-trigger" data-testid="open-project-selector" aria-haspopup="dialog" aria-label={t('选择计算项目')+' · '+(project?projectLabel(project):t('尚未选择项目'))} onClick={openProjects}>
         <Folder size={16} aria-hidden="true"/><strong><span className="title-path">{project?projectLabel(project):t('尚未选择项目')}</span></strong><ChevronDown size={13} aria-hidden="true"/>
        </button>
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
      <p>{tr(remoteServiceNewer?'当前服务可以继续读取记录。需要新版功能时，请更新本地桌面。':selectedRecords?displayedServiceVersion==='different'?'当前服务可继续使用已有工具和提交获准的任务。选择「更新作业服务」可核对原连接和升级对任务追踪的影响。':'当前服务已响应，实现版本尚未核对；可查看记录，工具与任务操作以实际可用接口及项目授权为准。请在当前连接设置中核对作业服务。':'历史记录可继续读取。需要更新时，请从“连接计算资源 → 本地 WSL”核对原服务及更新计划。兼容更新会接管已有作业，格式不兼容时请等任务完成后再更新。')}</p>
     </Disclosure>}
     <div hidden={section!=='runs'}><ViewBoundary onHome={()=>go('home')}><JobsPage managed={managed} managedPending={managedPending} managedScheduleRefreshFailed={managed.scheduleRefreshFailed} focusSchedule={focusSchedule} local={visibleRuns} cluster={visibleClusterRuns} observations={recordObservations} projects={projects} projectId={runProjectId} tasks={agentTasks} conversations={conversations} worker={recordsConnected} servicePhase={selectedRecords?(scopedRecords?recordService.phase:'checking'):undefined} serviceSourceChanged={scopedRecords&&recordService.sourceChanged} recordDiagnostic={recordDiagnostic} serviceSelection={{services:recordPickerChoices,connectionId:hostedRecordService?.connectionId||hostedRecords?.connectionId||'',onSelect:chooseRecordService,onUse:hostedRecordsReady&&selectedRecords&&(!flowWorker||flowWorker.kind==='ssh'&&flowWorker.profileId===selectedRecords.reference.profileId&&flowWorker.profileVersion===selectedRecords.reference.profileVersion)?()=>void usePublishedWorkflow(selectedRecords.reference).catch(onError):undefined}} readOnly={!!selectedRecords&&!recordsExecutionAllowed} canRefresh={selectedRecords?recordService.phase!=='checking':worker} canOpen={canOpenRecord} busy={false} onRefresh={()=>void refreshSelectedRecords(true)} onOpen={job=>void openJob(job,'records')} onConversation={conversation=>void chooseConversation(conversation)}/></ViewBoundary></div>
    <div hidden={!retainedTask||section!=='agent-task:'+retainedTask.id}>{retainedTask&&<ViewBoundary key={retainedTask.id} onHome={()=>go('home')}><AgentTaskPage runSourceScope={runDraftScope} viewActive={workspacePanelVisible&&section==='agent-task:'+retainedTask.id} onOpenWorkflow={id=>void openToolWorkflow(id)} toolWorkflowFocus={toolWorkflowFocus} onBindDraft={connectAndBindDraft} onDeploy={openDeployment} roadmapReturnFocus={roadmapSetup?.section===section?roadmapSetup.focus:undefined} navigationBusy={false} key={retainedTask.id} worker={worker&&!disconnected} onReconnect={connectWorker} task={retainedTask} environments={environments} theme={settings.theme} onError={onError} onRun={id=>openWorkflowRun(id,'local',retainedTask)} onCluster={id=>openWorkflowRun(id,'cluster',retainedTask)} onSetup={id=>void openClusterDraft(id)} onAgent={text=>askAgent(text,retainedTask.id)} onReview={task=>void reviewWorkflow(task)} onReplace={replaceTask} onRefresh={()=>refresh()} customCvInvoke={customCvInvoke} customProvider={agentProvider} onCustomDiscussion={request=>void discussCustomCv(request)} importAsset={importCompositionAsset} onMissingTool={openMissingResourceTool} onMissingToolQuestion={askAboutMissingWorkflowTool} toolSetupRevision={toolSetupRevision}/></ViewBoundary>}</div><ViewBoundary key={section} onHome={()=>go('home')}>
     {section==='deployment'&&<div className="page"><div className="page-heading"><div><h1>{tr('部署与执行')}</h1></div></div><div className="task-cards">{agentTasks.filter(t=>t.workflowVersion===2).map(task=><button data-control="row" key={task.id} className="card" onClick={()=>void openDeployment(task.id)}><strong>{task.name}</strong><p>{tr(task.review?.status==='ready'?'科学参数已复核':'等待科学参数复核')}</p></button>)}</div></div>}
     {section.startsWith('deployment:')&&agentTasks.find(t=>t.id===section.slice(11))&&<DeploymentPanel onSavedReturn={roadmapSetup?.section===section?returnToRoadmap:undefined} onProjectSettings={project=>void editProjectPolicy(project)} onRepair={request=>void openWorkflowDiscussion(request)} onOpenConnections={openOriginalConnection} onQueueSettings={openQueueSettings} key={section} task={agentTasks.find(t=>t.id===section.slice(11))} worker={worker&&!disconnected} restoring={workerRestoring} onAutomaticRestore={()=>observeWorker(section.slice(11))} projects={projects} environments={environments} onTask={id=>setSection('agent-task:'+id)} onRun={(id,kind)=>openWorkflowRun(id,kind==='cluster-run'?'cluster':'local',agentTasks.find(task=>task.id===section.slice(11)))} onError={onError} onRefresh={()=>refresh()} onReconnect={()=>connectWorker(section.slice(11))} onReviewWorkerUpdate={()=>reviewOriginalWorkerUpdate(section.slice(11))}/>}
     {section.startsWith('agent-task:')&&section!=='agent-task:'+retainedTask?.id&&agentTasks.find(t=>t.id===section.slice(11))&&<AgentTaskPage runSourceScope={runDraftScope} viewActive={workspacePanelVisible} onOpenWorkflow={id=>void openToolWorkflow(id)} toolWorkflowFocus={toolWorkflowFocus} onBindDraft={connectAndBindDraft} onDeploy={openDeployment} roadmapReturnFocus={roadmapSetup?.section===section?roadmapSetup.focus:undefined} navigationBusy={false} key={section} worker={worker&&!disconnected} onReconnect={connectWorker} task={agentTasks.find(t=>t.id===section.slice(11))} environments={environments} theme={settings.theme} onError={onError} onRun={id=>openWorkflowRun(id,'local',agentTasks.find(task=>task.id===section.slice(11)))} onCluster={id=>openWorkflowRun(id,'cluster',agentTasks.find(task=>task.id===section.slice(11)))} onSetup={id=>void openClusterDraft(id)} onAgent={text=>askAgent(text,section.slice(11))} onReview={task=>void reviewWorkflow(task)} onReplace={replaceTask} onRefresh={()=>refresh()} customCvInvoke={customCvInvoke} customProvider={agentProvider} onCustomDiscussion={request=>void discussCustomCv(request)} importAsset={importCompositionAsset} onMissingTool={openMissingResourceTool} onMissingToolQuestion={askAboutMissingWorkflowTool} toolSetupRevision={toolSetupRevision}/>}
     {section.startsWith('cluster-run:')&&<>
      {!clusterSourceReady&&<div className="page"><div className="connect-banner"><Server size={24}/><strong>{tr('连接作业服务')}</strong>{runSourceTask(section.slice(12))?<button className="button" disabled={connecting} onClick={()=>{const original=runSourceTask(section.slice(12));if(original)void connectWorker(original.id);}}>{tr('恢复原作业服务')}</button>:<p>{tr('请先明确连接保存此作业的原服务；不会改用当前聊天或默认来源。')}</p>}</div></div>}
      {(clusterSourceReady||clusterRecordRetained)&&<ClusterRunPage conversationLink={id=>jobConversationLink('cluster',id)} readOnly={!recordsExecutionAllowed} readRun={readManagedRun} onOpenConnections={readManagedRun&&!recordsExecutionAllowed&&selectedRecords?()=>{if(recordScopeRef.current?.key===selectedRecords.key&&recordServiceRef.current.generation===managedRecordGeneration)reviewHostedRecordService(selectedRecords.reference);}:openOriginalConnection} key={JSON.stringify([selectedRecords?.key,clusterRecordSource,recordService.generation,section])} id={section.slice(12)} sourceId={clusterRecordSource} workerGeneration={workerHydrationEpoch.current} connected={clusterSourceReady} visible={workspacePanelVisible} onError={onError} onAgent={askAgent}/>}
     </>}

     {section.startsWith('workflow:')&&tasks.some(k=>k.id===section.slice(9))&&<WorkflowPage key={section} taskId={section.slice(9)} onSaved={(plan,options)=>{setPlans(old=>[plan,...old.filter(p=>p.id!==plan.id)]);if(options.navigate)setSection(current=>current==='workflow:'+plan.taskId?'plan:'+plan.id:current);}} onAgent={askAgent} onTool={id=>setSection('tool:'+id)} onError={onError}/>}
     {section.startsWith('plan:')&&plans.find(p=>p.id===section.slice(5))&&tasks.some(k=>k.id===plans.find(p=>p.id===section.slice(5))!.taskId)&&<WorkflowPage key={section} taskId={plans.find(p=>p.id===section.slice(5))!.taskId} initial={plans.find(p=>p.id===section.slice(5))} onSaved={plan=>setPlans(old=>[plan,...old.filter(p=>p.id!==plan.id)])} onAgent={askAgent} onTool={id=>setSection('tool:'+id)} onError={onError}/>}
     {section==='relations'&&<div className="page"><div className="page-heading"><div><h1>{t('工具关系图')}</h1></div></div><Relations onTask={openWorkflow} onTool={id=>setSection('tool:'+id)}/></div>}
     {section.startsWith('tool:')&&tools.some(k=>k.id===section.slice(5))&&<ToolPage id={section.slice(5)} pinned={pinnedToolIds.includes(section.slice(5))} onTogglePin={togglePinnedTool} onTask={openWorkflow} onNavigate={setSection} onPrepare={newRun} remoteResource={selectedMagusResource?{name:selectedMagusResource.name,open:()=>setToolSetup({...selectedMagusResource})}:undefined} canPrepare={worker&&!!project&&(section!=='tool:magus'||!isSshResource(computeResource)&&!disconnected&&!project.authoring_only)}/>}

     {openRunRecord&&(selectedRecords&&!recordsExecutionAllowed
      ?<RunDetail conversationLink={id=>jobConversationLink('local',id)} sourceScope={JSON.stringify(['worker-source',recordService.sourceId,recordService.generation])} readOnly readRun={readManagedRun} connected={runSourceReady} viewActive={workspacePanelVisible} key={JSON.stringify([selectedRecords.key,recordService.sourceId,recordService.generation,section])} run={openRunRecord} onRefresh={()=>refreshSelectedRecords()} onError={onError}/>
      :<RunReview conversationLink={id=>jobConversationLink('local',id)} viewActive={workspacePanelVisible} draftScope={runDraftScope} legacyDraftScopes={workerSourceId?[legacyRunDraftScope]:[]} onOpenWorkflow={id=>void openToolWorkflow(id)} connected={worker&&!disconnected} key={section} run={openRunRecord} environments={environments} onRefresh={()=>selectedRecords?refreshSelectedRecords():refresh()} onError={onError} onReplace={replaceTask} theme={settings.theme}/>)}

     {section==='home'&&<div className="home-page">
      <div className="page-heading">
       <h1>{tr('计算工作区')}</h1>
       {homeVisible&&<div className="home-actions">
        <Button variant={retainedTask?'secondary':'primary'} data-testid="new-conversation" aria-keyshortcuts="Control+N" onClick={()=>newConversation()}><Plus size={16} aria-hidden="true"/>{t('新对话')}</Button>
        <Button className="home-new-computation" data-testid="new-computation" onClick={()=>newConversation(true)}><GitBranch size={16} aria-hidden="true"/>{t('新建计算')}</Button>
       </div>}
      </div>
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
        {homeNeedsCompute&&<Button data-testid={homeVisible?'unified-compute-entry':undefined} aria-haspopup="dialog" onClick={openComputeResources} loading={connecting}><Server size={16} aria-hidden="true"/>{t('连接计算资源')}</Button>}
        {homeSshService&&<Button data-testid="home-ssh-service" aria-haspopup="dialog" onClick={()=>configureTerminalSsh({...homeSshService,section:'service'},homeSshService.connectionId)}><Server size={16} aria-hidden="true"/>{t('SSH 作业服务设置')}</Button>}
        {worker&&!disconnected&&<>
         {project&&!project.authoring_only?<Button data-testid="home-project-authorization" aria-haspopup="dialog" disabled={busy} onClick={()=>void editProjectPolicy(project)}>{t('计算权限设置')}</Button>
          :<Button data-testid="home-new-project" aria-haspopup="dialog" disabled={busy} onClick={newProject}>{t('新建计算项目')}</Button>}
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
       <div className="recent-runs">{allJobs.slice(0,5).map(job=>{
        const listedInQueue=visibleQueueKeys.has(job.key),Row=listedInQueue?'div':'button';
        return <Row className="home-row" key={job.key} data-job-key={job.key} {...listedInQueue?{}:{type:'button' as const,'data-control':'row',disabled:!canOpenRecord(job.location),onClick:()=>void openJob(job)}}>
         <Activity size={16} aria-hidden="true"/><span>{job.run.name}<small>{t(job.location==='cluster'?'集群':'本地')} · {job.run.engine}{(recordObservations[job.location].stale||recordObservations[job.location].sourceChanged)&&' · '+t('运行状态待核对')}</small></span><Badge status={job.run.status}/>
        </Row>;
       })}{!allJobs.length&&<p className="muted">{t(recordObservations.local.loaded&&recordObservations.cluster.loaded?'尚无运行记录':'尚未读取运行记录')}</p>}</div>
      </section>
      <Disclosure className="home-disclosure" variant="section" summary={t('按任务开始')}><TaskCards onOpen={openWorkflow}/><button className="text-button" onClick={()=>go('relations')}>{t('查看工具关系')}</button>{plans.length>0&&<div className="saved-plans">{plans.map(plan=><button data-control="row" key={plan.id} onClick={()=>go('plan:'+plan.id)}><GitBranch size={15}/>{plan.name}<small>{t('草稿 · 尚未执行')}</small></button>)}</div>}</Disclosure>
      <Disclosure className="home-disclosure" variant="section" summary={t('记录统计与高级入口')}>
       <div className="home-statistics">
        {!statusKnown&&<span className="muted" id="home-stat-observation">{t('运行状态待核对')}</span>}
        <HelpTip label={t('记录统计与高级入口')} content={t('统计包含当前作业服务已读取的本地与集群记录；连接中断时保留上次记录。')}/>
        <dl className="stat-grid" aria-describedby={statusKnown?undefined:'home-stat-observation'}>{['running','queued','succeeded','unknown'].map(status=><div className="stat" key={status}><dt>{statusLabel(status)}</dt><dd><strong>{statusKnown?allJobs.filter(job=>job.run.status===status).length:'—'}</strong></dd></div>)}</dl>
       </div>
       <Button disabled={!worker||!project} disabledReason={t(!worker?'作业服务未连接':'先选择或创建项目')} onClick={()=>newRun()}>{t('高级：原生计算草稿')}</Button>
      </Disclosure>
     </div>}
     {section==='tools'&&<div className="page tools-directory" data-testid="tools-directory">
      <div className="page-heading"><h1>{t('工具与资源')}</h1></div>
      {[{id:'pinned',label:'常用工具',tools:pinnedToolIds,pages:[],collapsible:false},...toolGroups].map(group=>{
       const pinned=group.id==='pinned';
       const visibleTools=pinned?group.tools:group.tools.filter(id=>!pinnedToolIds.includes(id));
       if(!visibleTools.length&&!group.pages.length)return null;
       const links=<div className="tool-directory-grid">
        {visibleTools.map(id=>{const tool=tools.find(value=>value.id===id)!;return <Tooltip asChild key={id} content={t(tool.description)}>
         <button type="button" data-control="row" data-testid={'open-tool-'+id} onClick={()=>go('tool:'+id)}><ModuleIcon module={id}/><strong>{t(tool.name)}</strong><ChevronRight size={16} aria-hidden="true"/></button>
        </Tooltip>;})}
        {group.pages.map(id=><button type="button" data-control="row" key={id} onClick={()=>go(id)}><ModuleIcon module={workspaceModule(id)}/><strong>{t(sections.find(value=>value[0]===id)?.[1]||id)}</strong><ChevronRight size={16} aria-hidden="true"/></button>)}
       </div>;
       return group.collapsible?<Disclosure className="tool-directory-group" key={group.id} data-testid={'tool-directory-'+group.id} variant="section"
        summary={t(group.label)} open={toolManagementOpen} summaryProps={{onClick:event=>{event.preventDefault();setToolManagementOpen(open=>!open);}}}>{links}</Disclosure>:
        <section className="tool-directory-group" key={group.id} data-testid={pinned?'directory-pinned-tools':undefined}><h2>{t(group.label)}</h2>{links}</section>;
      })}
     </div>}
     {section==='bias'&&<div className="page"><div className="page-heading"><h1>{tr('Bias 实验室')}</h1></div>{(()=>{const current=agentTasks.find(task=>task.id===selectedConversationRef.current?.taskId);return current?<><button className="button" onClick={()=>setSection('agent-task:'+current.id)}>{tr('返回当前计算流程')}</button><PygasTaskComposer key={current.id+':'+(current.composition?.graphPath||'auto')} task={current} worker={worker} language={settings.language||'zh-CN'} onSaved={()=>refresh()} onError={onError} onDiscussion={askAgent} customCvInvoke={customCvInvoke} customProvider={agentProvider} onCustomDiscussion={request=>void discussCustomCv(request)} importAsset={importCompositionAsset}/></>:<div className="button-row"><button className="button primary" onClick={()=>{setAgentVisible(true);setPlanningMode(true);askAgent(tr('请基于我的实际体系准备 pyGAS CV/Bias 组合流程，使用已登记类库，展示参数供审阅；不构建、不运行。'));}}>{tr('开启任务规划')}</button></div>;})()}</div>}
     {section==='training'&&<div className="page training-page">
      <div className="page-heading"><h1>{tr('模型与训练')}</h1></div>
      <div className="model-grid">{['nep','hotpp'].map(engine=><section className="card" key={engine}>
       <h2>{engine==='nep'?<Atom size={21}/>:<Box size={21}/>} {engine==='nep'?'NEP':'HotPP'}</h2>
       <div className="button-row">
        <button className="button" disabled={!worker||!project} onClick={()=>newRun(engine+'.train')}>{t('训练')}</button>
        <button className="button" disabled={!worker||!project} onClick={()=>newRun(engine+'.eval')}>{t('独立测试')}</button>
        {engine==='hotpp'&&<span className="export-action"><button className="button" disabled={!worker||!project} onClick={()=>newRun('hotpp.export')}>{t('导出')}</button><HelpTip label={t('导出')} content={t('PyDyn 使用 HotPP 的 ase-* 导出格式。')}/></span>}
       </div>
      </section>)}</div>
      <RunTable items={trainingRuns} selected={selected} canOpen={canOpenRecord('local')} onOpen={run=>void openJob({key:'local:'+run.id,location:'local',run})} canPrepare={worker&&!!project} onPrepare={()=>newRun()}/>
     </div>}
     {section==='editor'&&<div className="editor-workspace">
      <div className="toolbar">
       <input value={editor.name} aria-label={tr('文件路径')} onChange={e=>setEditor({...editor,name:e.target.value})}/>
       <button className="button" disabled={!worker||!project||!!editorSave} onClick={()=>void saveInput().catch(error=>operationFailed('editor.save-project-input',error))}><Save size={14}/>{tr('保存到项目输入')}</button>
       <button className="button" disabled={!!editorSave} onClick={()=>void saveInput('windows').catch(error=>operationFailed('editor.save-windows',error))}>{tr('另存到 Windows')}</button>
       <LoadingFeedback busy={!!editorSave} label={tr('正在保存输入文件…')}/>
       <HelpTip label={tr('打开源码')} content={tr('Python 源码不会在前端执行')}/>
      </div>
      <CodeEditor onLineSelection={setEditorLineRange} value={editor.source} onChange={v=>{if(v===editorSource.current)return;setEditor(old=>({...old,source:v}));setEditorDirty(true);}} theme={settings.theme}/>
      {editor.id&&!editorDirty&&<EvidenceSelection comparable range={editorLineRange} source={{kind:'editor',id:editor.id}} text={editor.source}/>}
      <div className="editor-path">{editor.path||t('未保存')}{editor.path&&editorDirty&&<span>{t('未保存')}</span>}</div>
     </div>}
     {section==='assets'&&<div className="page">
      <AssetInspector projectId={project?.id||''} environments={environments} worker={worker&&!disconnected} workerScope={assetWorkerScope} onSaved={()=>void refresh()} onReviewAssets={reviewProjectAssets}/>
      <section ref={projectAssetList} tabIndex={-1} aria-label={t('已登记的项目资产')} data-testid="registered-project-assets">
      {projectAssets.length>0&&<ul className="asset-list registered-assets">
       {projectAssets.map(asset=><li className="asset-row" key={asset.id}>
        <Database size={17} aria-hidden="true"/><div><strong>{asset.name}</strong><small>{asset.path}</small></div><span className="tag">{asset.kind}</span><span className="mono">{asset.sha256.slice(0,12)}</span>
       </li>)}
      </ul>}</section>
      <StructureBuilder projectId={project?.id||''} environments={environments} worker={worker&&!disconnected} workerScope={assetWorkerScope} onSaved={()=>void refresh()}/>
      <MaterialsProjectSearch projectId={project?.id||''} environments={environments} worker={worker&&!disconnected} workerScope={assetWorkerScope} onSaved={()=>void refresh()} onReviewAssets={reviewProjectAssets}/>
     </div>}
     {section==='environments'&&<ComputeEnvironments worker={worker&&!disconnected} workerGeneration={workerHydrationEpoch.current} environments={environments} onRefresh={()=>refresh()} onConnect={openComputeResources} onManual={newEnvironment} onAgent={text=>askAgent(text,undefined,setupGuidance('environment.probe',t('计算环境探测')))} onCluster={openComputeResources} onError={onError}/>}
     {section==='compute-resources'&&<ComputeResourceConsole projectId={projectId} onConnections={openComputeResources} onConnectSsh={connectConsoleSsh} onOpenTerminal={openConsoleTerminal} onOpenConversation={channel=>void openConsoleConversation(channel)} onWorkspace={openConsoleWorkspace} onUseForWorkflow={resource=>usePublishedWorkflow({connectionId:resource.connectionId!,profileId:resource.profileId,profileVersion:resource.profileVersion})} onTools={openResourceTools} onGuide={openResourceGuide} onConfigure={(resource,section)=>configureTerminalSsh({profileId:resource.profileId,profileVersion:resource.profileVersion,section},resource.connectionId||undefined)}/>}
     {section==='ssh'&&<ClusterPage key={clusterSettingsSource||workerHydrationEpoch.current} sourceId={clusterSettingsSource} workerGeneration={workerHydrationEpoch.current} visible={workspacePanelVisible} selectedClusterId={clusterLocation?.clusterId} focusSection={clusterLocation?.focusSection} serviceVersion={serviceVersion} onAuthenticate={openSshGuide} onConnectCompute={connectWorker} onReviewWorkerUpdate={reviewOriginalWorkerUpdate} worker={worker&&!disconnected} project={project} settings={settings} draft={clusterDraft} onQueueTest={async text=>{await newConversation(true,text);}} onError={onError} onRefresh={()=>void refresh()} onAgent={askAgent} onRun={id=>setSection('cluster-run:'+id)} onTerminal={startClusterTerminal}/>}
     {section==='extensions'&&<div className="page"><ToolPackagesPanel provider={agentProvider} onSelect={selectToolSkill}/></div>}
     {section==='skills'&&<><div className="skill-navigation"><Button size="sm" onClick={()=>go('relations')}>{t('工具关系图')}</Button></div><SkillsWorkbench provider={agentProvider} settings={settings} onSaved={setSettings} selected={skill} onSelect={selectToolSkill} onError={onError}/></>}
     {section.startsWith('task:')&&!openRunRecord&&<div className="page" data-testid="run-record-unavailable" data-observed={runSourceReady?'current':'unconfirmed'}><EmptyState title={runSourceReady?'当前连接未返回此记录':'运行记录尚待核对'} body={runSourceReady?'当前连接已读取运行列表，但未返回此记录。请核对原作业服务；此提示不代表记录已被删除。':'尚未取得当前服务的运行记录。恢复原作业服务后再核对，当前页面将保留。'} action={<Button disabled={connecting} disabledReason={t('处理中…')} onClick={()=>selectedRecords||worker?void refreshSelectedRecords():void connectWorker()}>{tr(selectedRecords||worker?'同步记录':'连接 WSL')}</Button>}/></div>}
     {entityMissing&&<div className="page"><EmptyState title="找不到该页面" body="内容尚未加载或已不存在。" action={<Button onClick={()=>go('home')}>{tr('返回工作台')}</Button>}/></div>}
    </ViewBoundary></div>
    {bottomExpanded&&<PaneDivider pane="bottom" className="bottom-resize" label={t('调整终端与队列高度')} orientation="horizontal" value={bottomHeight} min={90} max={380} reverse onChange={setBottomHeight}/>}
    <div className={"bottom-panel "+(bottomExpanded?'':'is-collapsed')} data-testid="bottom-panel" style={bottomExpanded?{'--bottom-height':bottomHeight+'px'} as React.CSSProperties:undefined}>
     <div className="bottom-tabs">
      <div className="dock-actions">
       <button data-control="tab" aria-pressed={bottomExpanded&&bottomTab==='queue'} aria-controls="workspace-queue" onClick={()=>{setBottomTab('queue');setBottomExpanded(true);}}>
        <Activity size={13} aria-hidden="true"/>{tr("运行队列")}<span>{queueStatusKnown?queueItems.length:'?'}</span>
       </button>
       <button data-control="tab" aria-pressed={bottomExpanded&&bottomTab==='terminal'} aria-controls="workspace-terminal" onClick={()=>{setTerminalOpened(true);setBottomTab('terminal');setBottomExpanded(true);}}>
        <Terminal size={13} aria-hidden="true"/>{tr("终端")}
       </button>
       <button data-control="secondary" className="dock-new-terminal" hidden={!bottomExpanded} onClick={()=>void startTerminal()}><Plus size={13} aria-hidden="true"/>{t('本地终端')}</button>
       <Tooltip asChild content={t('打开源码')}><button data-control="icon" hidden={!bottomExpanded} aria-label={t('打开源码')} onClick={()=>void openEditorFile()}><FileCode2 size={14} aria-hidden="true"/></button></Tooltip>
      </div>
      <Button ref={dockToggle} variant="icon" className="bottom-collapse" data-testid="toggle-bottom-panel" aria-expanded={bottomExpanded} aria-controls="workspace-queue workspace-terminal"
       aria-label={t('切换底部任务与终端面板')} aria-keyshortcuts="Control+J" tooltip={t(bottomExpanded?'收起':'展开')+' · '+shortcutLabel('bottom')} onClick={toggleBottomPanel}>
       {bottomExpanded?<ChevronDown size={16} aria-hidden="true"/>:<ChevronUp size={16} aria-hidden="true"/>}
      </Button>
     </div>
     <div id="workspace-queue" className={bottomTab==='queue'?'queue-strip':'hidden'}>{queueItems.length?queueItems.map(job=><button data-control="row" key={job.key} disabled={!canOpenRecord(job.location)} onClick={()=>void openJob(job,'queue')}><span className="queue-pulse"/><strong>{job.run.name}</strong><Badge status={job.run.status}/><span>{job.location==='cluster'?t('集群'):'GPU '+job.run.gpu}</span><ChevronRight size={13}/></button>):<div className="queue-empty">{queueStatusKnown?<CheckCircle2 size={18}/>:<Activity size={18}/>}<span>{tr(queueStatusKnown?'队列空闲':'状态未知')}</span><small>{hostedSummary?t('在计算资源中核对托管作业服务'):tr(workerNotice||(disconnected?'连接中断 · 状态未知':worker?'准备并验证输入后开始计算':'连接 WSL 作业服务以读取队列'))}</small></div>}</div><div id="workspace-terminal" className={bottomTab==='terminal'?'terminal-holder':'hidden'}>{terminalOpened&&<ViewBoundary title={t('共享终端面板暂时无法显示')}><SharedTerminalPanel activeResource={computeResource} visible={terminalPanelVisible} request={terminalRequest} canShare={!agentBusy&&!sessionSelection?.pending} provider={agentProvider} draftForHandoff={draftForTerminalHandoff} onConversationPrepared={terminalConversationPrepared} onConfigureSsh={configureTerminalSsh} onServiceEnvironmentHelp={helpWithSshServiceEnvironment} onHandoffLesson={moveHandoffLesson} onUseForWorkflow={usePublishedWorkflow} onPlainSsh={()=>setTerminalRequest(old=>old?{...old,nonce:crypto.randomUUID(),connectionMode:"plain",operationId:"terminal.ssh-fallback-plain"}:old)} resourceScope={computeResourceScope} onResourceChange={acceptComputeResource} onError={onTerminalError}/></ViewBoundary>}</div></div>
    <footer className="statusbar">
     {managedPending&&<span role="status" data-testid="managed-resources-pending">{t('托管资源状态待核对')} <button type="button" className="text-button" onClick={managed.retry}>{t('重试')}</button></span>}
     {refreshFeedback?.status==='loading'&&<LoadingState inline label={t('正在同步记录…')} data-testid="manual-refresh-feedback"/>}
     {refreshFeedback&&(refreshFeedback.status==='partial'||refreshFeedback.status==='failed')&&
      <span role="status" data-testid="manual-refresh-feedback">{t(refreshFeedback.status==='partial'?'部分记录未刷新':'记录刷新失败')}{refreshFeedback.at&&' · '+new Date(refreshFeedback.at).toLocaleTimeString()}</span>}
     <span data-testid="current-compute-resource-status"><i className={resourceOnline?'online':''}/>{hostedSummary|| (isSshResource(computeResource)?computeResource.kind==='ssh-connection'?sshSummary(computeResource):<>{tr(computeResource.workflowReady?'SSH 作业服务已连接':computeResource.processStatus==='exited'?'SSH 终端已退出':computeResource.processStatus==='expired'?'SSH 终端访问已过期':computeResource.processStatus==='running'&&computeResource.alive===true?'SSH 终端已打开':'SSH 终端状态未知')}{computeResource.alive===true&&' · '+tr(computeResource.operator==='human'?'由你操作':computeResource.operator==='agent'?'由 Agent 操作':'操作权限待核对')}</>:tr(workerNotice||(disconnected?'连接中断 · 状态未知':worker?(serviceVersion==='current'?'WSL 已连接':serviceVersion==='different'?'WSL 已连接 · 服务版本不同':'WSL 已连接 · 服务版本未核对'):'WSL 未连接')))}</span>
     {runProject&&<span>{runProject.authoring_only?tr('草稿工作区 · 执行需选择计算项目'):runProject.policy.gpus.map(g=>'GPU '+g).join(', ')+' · '+tr('项目授权')}</span>}
    </footer>
   </main>
   {<>{agentVisible&&<PaneDivider pane="agent" className="agent-divider" label={t('调整对话与内容比例')} value={displayAgentWidth} min={260} max={paneMax} reverse={!centerLayout} onChange={conversationWorkspace?setAgentWidth:setOverviewAgentWidth}/>} <ViewBoundary title={t('Agent 对话面板暂时无法显示')}><Agent {...localConversationProps} attentionTarget={!modal&&!command&&!guideShowing?attentionTarget:undefined} activity={selectedLocalConversation&&!modal&&!command&&!guideShowing?activityByConversation.get(selectedLocalConversation.id):undefined} setupProviderChoice={guideProvider} onSetupReply={setGuideReply} onCollapse={needsPanelSelection?undefined:collapseAgent} visibleWorkflowId={workspacePanelVisible&&section.startsWith('agent-task:')&&agentTasks.some(task=>task.id===section.slice(11))?section.slice(11):null} onOpenOriginalRun={openChatOriginalRun} onOpenCluster={()=>void go('ssh')} computeConnected={worker&&!disconnected} computeResource={computeResource} workspaceProfileId={flowWorker?.kind==="ssh"?flowWorker.profileId:undefined} onComputeResource={acceptComputeResource} onConnectCompute={openComputeResources} showComputeConnectionAction={false} onReviewWorker={connectWorker} onReviewWorkerUpdate={reviewOriginalWorkerUpdate} conversationGroupId={chatGroupId} onOpenAccounts={openAccounts} onProviderChange={setAgentProvider} onAttachmentClear={()=>setSkill(undefined)} onAttachmentConsumed={id=>setSkill(current=>current?.attachmentId===id?undefined:current)} onNewConversation={retryNewConversation} hidden={!agentPanelVisible} sessionSelection={sessionSelection} onConversation={acceptConversationWithToolPlan} onReviewResourceTool={canReviewToolSetup?()=>setToolSetup(toolSetupReview):undefined} missingWorkflowToolQuestion={pendingWorkflowTool?{...pendingWorkflowTool,onAnswer:action=>{setWorkflowToolQuestion(previous=>previous?.id===pendingWorkflowTool.id?null:previous);if(action==='setup')openMissingResourceTool(activeFlow,pendingWorkflowTool.tool);}}:undefined} onBusyChange={setAgentBusy} planningMode={planningMode} onPlanningModeChange={setPlanningMode} projectId={projectId} onOpenTask={id=>{setSection('agent-task:'+id);setAgentVisible(true);}} intent={agentIntent} context={context} onError={onError} skill={skill} width={displayAgentWidth} onOpenRun={id=>openWorkflowRun(id,'local',activeFlow)}/></ViewBoundary></>}
  </div></section></div>
  {guidePage&&guideInfo&&<div className="setup-layer" hidden={!!lesson}><SetupAssistant key={guideResetGeneration.current} info={guideInfo} page={guidePage} settings={settings} localConnected={!isSshResource(computeResource)&&worker&&!disconnected} resource={computeResource} clusterGuide={clusterGuide} agentBusy={agentBusy} reply={guideReply} onReply={setGuideReply} onPreferences={guidePreferences} onProgress={guideProgress} onConnect={connectFromGuide} onVisit={visitFromGuide}/></div>}
  {toolSetup&&(!toolSetup.conversationId||selectedConversationId===toolSetup.conversationId)&&<div hidden={!!toolSetupReturn}><Modal title={t('配置资源工具')} wide onClose={()=>closeResourceTools()}>
   <ResourceToolSetup key={`${toolSetup.profileId}:${toolSetup.profileVersion}:${toolSetup.taskId||''}`} resourceId={'ssh:'+toolSetup.profileId} profileVersion={toolSetup.profileVersion} resourceName={toolSetup.name} initialRoute={toolSetup.route} temporary={toolSetup.temporary} onBindTemporary={toolSetup.temporary?bindTemporaryTool:undefined} missingTool={toolSetup.missing} newPlanAfter={toolSetup.newPlanAfter} suspended={!!toolSetupReturn} onClose={()=>closeResourceTools(true)} onDiscuss={discussResourceTool} onConfigureTarget={configureResourceToolTarget} onRoute={route=>{setToolSetup(old=>old?.profileId===toolSetup.profileId&&old.profileVersion===toolSetup.profileVersion?{...old,route}:old);if(guidePage&&lesson?.destination==='resource-tools')rememberCluster(toolSetup,'resource-tools',route);}}/>
  </Modal></div>}
  {deleteTarget&&<ConfirmDialog title={t('删除对话')} target={deleteTarget.name}
   consequence={t('删除此会话及附带流程页面。已提交作业和计算文件保留。')} confirmLabel={t('确认删除')} tone="danger"
   pending={deleting} disabled={replying(deleteTarget)} onConfirm={()=>void deleteConversation()} onCancel={()=>{if(!conversationDeletion.current)setDeleteTarget(null);}}/>}
  {(modal==='history'||modal==='chat-project'&&chatGroupFromHistory)&&<Modal title={t('历史会话')} onClose={()=>{setModal('');setSearchHistoryBody(false);}}>
   {historyEnabled&&<button className="text-button" type="button" aria-expanded={searchHistoryBody} onClick={()=>setSearchHistoryBody(previous=>!previous)}>{t(searchHistoryBody?'搜索会话':'搜索聊天正文')}</button>}
   {historyEnabled&&searchHistoryBody?<><p className="muted">{project?.name||t('未绑定项目')}</p><ConversationHistorySearch scope={{projectId:projectId||null}} conversations={conversations} onOpen={anchor=>void openHistoryLocation(anchor)}/></>:<>
    <label className="conversation-search"><Search size={16}/><input autoFocus aria-label={t('搜索历史会话')} placeholder={t('搜索会话')} value={conversationSearch} onChange={event=>setConversationSearch(event.target.value)}/></label>
    <div className="history-conversations conversation-sidebar">{conversationRows.all}{!shownConversations.length&&!archivedConversations.length&&<p className="muted">{t('没有匹配的会话')}</p>}{!!archivedConversations.length&&<Disclosure variant="section" summary={t('已归档会话')}>{archivedConversations.map(conversationRow)}</Disclosure>}</div>
   </>}
   {!!chatGroups.length&&<Disclosure variant="section" summary={t('会话分组')}>
    <div className="history-conversations">{chatGroups.map(group=><Button key={group.id} size="sm" onClick={()=>startGroupConversation(group.id,true)}>
     {t('在分组中新建对话')+' · '+group.name}
    </Button>)}</div>
   </Disclosure>}
   <button className="button" onClick={()=>{setModal('');setSearchHistoryBody(false);newConversation();}}><Plus size={16} aria-hidden="true"/>{t('新对话')}</button>
   <Button onClick={()=>openChatGroup(true)}><Plus size={16} aria-hidden="true"/>{t('新建会话分组')}</Button>
   {fsmEdgesFor('history')}
  </Modal>}
  {groupDeleteTarget&&<ConfirmDialog title={t('删除会话分组')} target={groupDeleteTarget.name}
   consequence={t('组内会话将保留在“未分组会话”中，计算流程与运行记录保留。')} confirmLabel={t('删除分组')} tone="danger"
   pending={groupDeleting} onConfirm={()=>void deleteConversationGroup()} onCancel={()=>{if(!groupDeletion.current)setGroupDeleteTarget(null);}}/>}
  {modal==='chat-project'&&<Modal title={t('新建会话分组')} onClose={closeChatGroup} closeDisabled={busy}><label>{t('分组名称')}<input autoFocus aria-label={t('会话分组名称')} value={groupName} onChange={e=>setGroupName(e.target.value)} maxLength={60}/></label><p className="muted">{t('分组仅用于整理会话；计算项目负责执行范围与授权。')}</p><button className="button primary" disabled={busy||!groupName.trim()} onClick={()=>void createChatGroup()}>{t('创建分组')}</button></Modal>}
  {command&&<Modal title={tr("搜索与命令")} onClose={closePalette}><input autoFocus aria-label={tr("搜索页面、引擎或任务…")} placeholder={tr("搜索页面、引擎或任务…")} value={paletteSearch} onChange={e=>setPaletteSearch(e.target.value)}/><div className="command-list">{computeConnectionCommandMatches(paletteSearch)&&<button data-control="row" disabled={connecting} onClick={()=>{setCommand(false);setPaletteSearch('');setComputeChooser('general');}}><Server size={17}/>{settings.language==='en'?'Connect compute resources…':t('连接计算资源…')}<ChevronRight size={13}/></button>}<ConversationCommands query={paletteSearch} blocked={paletteBlocked} onDismiss={closePalette} onNewConversation={newConversation} onShowConversations={()=>{setModal('history');}}/>
    {(['sidebar','bottom','settings','help'] as const).filter(id=>
     [workspaceShortcuts[id].label,t(workspaceShortcuts[id].label),shortcutLabel(id)].some(label=>label.toLowerCase().includes(paletteSearch.trim().toLowerCase()))
    ).map(id=><button data-control="row" key={id} disabled={paletteBlocked} onClick={()=>{closePalette();shortcutActions[id]();}}>
     {t(workspaceShortcuts[id].label)}<kbd aria-hidden="true">{shortcutLabel(id)}</kbd>
    </button>)}
{sections.filter(s=>tr(s[1]).toLowerCase().includes(paletteSearch.toLowerCase())||s[0].includes(paletteSearch.toLowerCase())).map(([id,label,Icon])=><button data-control="row" key={id} onClick={async()=>{if(await go(id))closePalette();}}><Icon size={17}/>{tr(label)}<ChevronRight size={13}/></button>)}{allJobs.filter(job=>job.run.name.toLowerCase().includes(paletteSearch.toLowerCase())).slice(0,8).map(job=><button data-control="row" key={job.key} disabled={!canOpenRecord(job.location)} onClick={()=>{void openJob(job,'commands');setCommand(false);setPaletteSearch('');}}><Activity size={17}/>{job.run.name}<Badge status={job.run.status}/></button>)}{conversations.filter(conversation=>conversationMatches(conversation,paletteSearch)).slice(0,8).map(conversation=><button data-control="row" key={'conversation:'+conversation.id} onClick={()=>{void chooseConversation(conversation);setCommand(false);setPaletteSearch('');}}><MessageSquare size={17}/>{conversation.name}<ChevronRight size={13}/></button>)}{tools.filter(tool=>t(tool.name).toLocaleLowerCase().includes(paletteSearch.toLocaleLowerCase())).map(tool=><button data-control="row" key={'tool:'+tool.id} onClick={async()=>{if(await go('tool:'+tool.id))closePalette();}}><ModuleIcon module={tool.id}/>{t(tool.name)}<ChevronRight size={13}/></button>)}<WorkbenchImageCommand query={paletteSearch} busy={imageSaving} onDismiss={closePalette} onBusy={setImageSaving} onSaved={setImageReceipt} onError={onError}/></div>{!imageSaving&&fsmEdgesFor('search')}</Modal>}
  {modal==='shortcuts'&&<Modal title={t('键盘快捷键')} onClose={()=>setModal('')}>
   <dl className="workspace-shortcut-list" data-testid="workspace-shortcuts">
    {(Object.keys(workspaceShortcuts) as WorkspaceShortcut[]).map(id=><div key={id}>
     <dt>{t(workspaceShortcuts[id].label)}</dt><dd><kbd>{shortcutLabel(id)}</kbd></dd>
    </div>)}
    <div><dt>{t('关闭当前浮层')}</dt><dd><kbd>Esc</kbd></dd></div>
   </dl>
  </Modal>}
  {imageReceipt?.status==='saved'&&<Modal title={t('工作台图像已保存')} onClose={()=>setImageReceipt(null)}><p>PNG · {imageReceipt.width} × {imageReceipt.height} · {imageReceipt.bytes} bytes</p><p className="mono">{imageReceipt.path}</p><small className="mono">SHA256 · {imageReceipt.sha256}</small><button className="button" onClick={()=>setImageReceipt(null)}>{t('关闭')}</button></Modal>}
  {cliRequired&&<CliRuntimeDialog provider={cliRequired.provider} readiness={cliRequired} onClose={()=>setCliRequired(null)} onReady={()=>{const provider=cliRequired.provider;setCliRequired(null);openAccounts(provider);}}/>}
  {modal==='accounts'&&<Modal title={t('账号与 API')} onClose={()=>setModal('')}><AccountCenter provider={accountsProvider} busy={agentBusy} onError={onError}/></Modal>}
  {renameTarget&&<Modal title={t('重命名会话')} onClose={()=>{if(!renaming)setRenameTarget(null);}}><label>{t('会话简称')}<input autoFocus data-testid="conversation-name" maxLength={60} value={conversationName} disabled={renaming} onChange={e=>setConversationName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)void renameConversation();}}/></label><div className="button-row"><button className="button" disabled={renaming} onClick={()=>setRenameTarget(null)}>{t('取消')}</button><button className="button primary" disabled={renaming||!conversationName.trim()} onClick={()=>void renameConversation()}>{t('保存名称')}</button></div></Modal>}
  {modal==='projects'&&<Modal title={t('计算项目')} onClose={()=>setModal('')}><section data-testid="project-management"><div className="project-management-actions"><button className="button primary" data-testid="new-project" onClick={newProject} disabled={!worker||disconnected||busy}><Plus size={15}/>{t('新建计算项目')}</button><button className="button" data-testid="project-compute-resources" onClick={()=>{setModal('');openComputeConsole();}}><Server size={15}/>{t('计算资源')}</button></div><div className="project-management-list">{projects.map(p=><div key={p.id} className={'project-management-row '+(projectId===p.id?'current-project':'')}><button data-control="row" className="project-management-select" aria-current={projectId===p.id?true:undefined} aria-label={projectLabel(p)} onClick={()=>{setSkill(undefined);setProjectId(p.id);setModal('');}}><ModuleIcon module="project"/><span><strong>{projectLabel(p)}</strong><small>{t(p.authoring_only?'草稿工作区':'计算项目')}{projectId===p.id?' · '+t('当前项目'):''}</small></span></button>{!p.authoring_only&&<button className="button" aria-label={t('计算权限设置')+' · '+p.name} disabled={!worker||disconnected||busy} onClick={()=>void editProjectPolicy(p)}><SettingsIcon size={15}/>{t('计算权限设置')}</button>}</div>)}{!projects.length&&<p className="project-management-empty">{t('尚无项目')}</p>}</div></section>{fsmEdgesFor('projects')}</Modal>}
  {modal==='project-edit'&&<Modal title={t('计算权限设置')} wide onClose={closeProjectPolicy}><Disclosure className="project-technical-id" summary={t('项目标识')}><code>{projectPolicyId}</code></Disclosure>{projectPolicyError?<Notice severity="error">{projectPolicyError}</Notice>:projectPolicyInitial?<ProjectAuthorizationForm key={projectPolicyId} resource={projectToolResource} suggestedInputRoot={toolProjectDefaults?.root} suggestedSchedulerId={toolProjectDefaults?.schedulerId} environments={environments} busy={busy} initialSpec={projectPolicyInitial} onCancel={closeProjectPolicy} onSubmit={saveProjectPolicy}/>:<LoadingFeedback busy label={t('正在读取当前项目授权…')}/>}</Modal>}
  {modal==='project'&&<Modal title={t('新建计算项目')} wide closeDisabled={busy} onClose={()=>setModal('projects')}><ProjectAuthorizationForm resource={projectToolResource} environments={environments} busy={busy} onCancel={()=>setModal('projects')} suggestedEnvironmentId={agentTasks.find(task=>task.id===selectedConversationRef.current?.taskId)?.authoring?.environmentId} suggestedInputRoot={toolProjectDefaults?.root||agentTasks.find(task=>task.id===selectedConversationRef.current?.taskId)?.authoring?.inputRoot} suggestedSchedulerId={toolProjectDefaults?.schedulerId} onSubmit={async spec=>{setBusy(true);try{const value=await toolProjectRequest<Project>('POST',spec);setProjectId(value.id);setModal('');await refresh();}catch(error){throw Error(operationErrorMessage('project.create',error,policyError(error)));}finally{setBusy(false);}}}/></Modal>}
  {modal==='environment'&&<Modal title={tr("注册独立科学环境")} wide onClose={()=>setModal('')}>
   <p className="muted">{tr("填写 Linux 绝对路径。executables 支持 python、gpumd、gpu-sampling、nep、hotpp、pygas；repositories 支持 pydyn、pygas、hotpp。")}</p>
   <Field label={t('高级 JSON 配置')} error={environmentJsonError}>
    {props=><textarea {...props} className="json-input" value={environmentDraft} onChange={e=>{setEnvironmentDraft(e.target.value);setEnvironmentJsonError('');}}/>}
   </Field>
   <Button variant="primary" loading={busy} disabledReason={t('处理中…')} onClick={()=>void saveEnvironment()}>{tr("保存环境")}</Button>
  </Modal>}
  {modal==='run'&&<Modal title={tr("高级：原生计算草稿")} wide onClose={()=>setModal('')}>
   <div className="form-row"><label>{tr("计算名称")}<input disabled={runDirty} value={runDraft.name||''} onChange={e=>setRunDraft({...runDraft,name:e.target.value})}/></label><label>{tr("引擎")}<select aria-label={tr("引擎")} disabled={runDirty} value={runDraft.engine||''} onChange={e=>changeEngine(e.target.value)}>{engines.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label></div><div className="form-row"><label>{tr("计算环境")}<select disabled={runDirty} value={runDraft.environment_id||''} onChange={e=>setRunDraft({...runDraft,environment_id:e.target.value})}><option value="">{tr("选择环境")}</option>{environments.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label><label>{magusCpu(runDraft)?'CPU':t('GPU 编号')}<input disabled={runDirty||(magusCpu(runDraft))} type="number" min={0} value={runDraft.gpu??''} onChange={e=>setRunDraft({...runDraft,gpu:Number(e.target.value)})}/></label><label>{tr("时长上限 · s")}<input disabled={runDirty} type="number" min={1} value={runDraft.max_seconds??''} onChange={e=>setRunDraft({...runDraft,max_seconds:Number(e.target.value)})}/></label></div>{runDraft.engine==='magus.validate'&&<MagusValidateOptions params={runDraft.parameters||{}} inputs={runDraft.inputs||{}} disabled={runDirty} manifestInputs={runDraft.input_manifest!==undefined} change={(parameters,inputs)=>setRunDraft({...runDraft,parameters,inputs:runDraft.input_manifest===undefined?inputs:{}})}/>} {['magus.calculate','magus.search'].includes(runDraft.engine)&&<fieldset disabled={runDirty}><MagusNativeOptions calculate={runDraft.engine==='magus.calculate'} params={runDraft.parameters||{}} inputs={runDraft.inputs||{}} manifest={runDraft.input_manifest!==undefined} change={(parameters,inputs)=>setRunDraft({...runDraft,parameters,inputs,gpu:parameters.model_device==='cuda'?runDraft.gpu:0})}/><div hidden={!!runDraft.parameters?.native_plugin}><label><input type="checkbox" checked={!!runDraft.parameters?.stage_chain} onChange={e=>selectStageChain(e.target.checked?defaultChain:undefined)}/>{t('原生多阶段计算')} · naive</label>{runDraft.parameters?.stage_chain&&<StageEditor seeds={Object.keys(runDraft.inputs||{}).filter(k=>k.startsWith('Seeds/'))} manifest={runDraft.input_manifest!==undefined} setSeeds={s=>selectStageChain(runDraft.parameters.stage_chain,'relax',!!runDraft.parameters.stage_pool,s)} pool={!!runDraft.parameters.stage_pool} togglePool={pool=>selectStageChain(runDraft.parameters.stage_chain,'relax',pool)} chain={runDraft.parameters.stage_chain} mode={String(runDraft.parameters.mode??'relax')} calculate={runDraft.engine==='magus.calculate'} onChange={selectStageChain}/>}</div></fieldset>} {runDraft.engine==='magus.calculate'&&!runDraft.parameters?.stage_chain&&<MagusExternalOptions draft={{...runDraft,inputs:runDraft.input_manifest===undefined?runDraft.inputs:originalMagusInputs.current}} disabled={runDirty} change={patch=>{if(patch.inputs&&runDraft.input_manifest!==undefined)originalMagusInputs.current=patch.inputs;setRunDraft({...runDraft,...patch,...(runDraft.input_manifest===undefined?{}:{inputs:{}}),gpu:0});}}/>} {runDraft.input_manifest===undefined&&!runDraft.parameters?.native_plugin&&!runDraft.parameters?.external_backend&&!runDraft.parameters?.mtp_shared&&!runDraft.parameters?.stage_chain&&<>{runDraft.engine==='magus.calculate'&&<DftbInputs native={!!runDraft.parameters?.native_plugin} inputs={runDraft.inputs||{}} disabled={runDirty} change={inputs=>setRunDraft({...runDraft,inputs})}/>} {runDraft.engine==='magus.calculate'&&runDraft.parameters?.pressure_report&&<PressureOptions params={runDraft.parameters} inputs={runDraft.inputs} disabled={runDirty} change={(inputs,parameters)=>setRunDraft({...runDraft,inputs,parameters})}/>} {runDraft.engine==='magus.summary'&&(runDraft.parameters?.ternary_hull||runDraft.parameters?.phase_hull)&&<TernaryOptions manifest={runDraft.input_manifest!==undefined} params={runDraft.parameters} inputs={runDraft.inputs} bind={inputs=>setRunDraft({...runDraft,inputs})} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters})}/>}{runDraft.engine==='magus.calculate'&&runDraft.parameters?.chgnet_device&&runDraft.parameters.mode==='relax'&&<p>CHGNet · MainCalculator · <code>relaxLattice: false</code> ({t('定胞弛豫')}) / <code>relaxLattice: true</code> ({t('变胞弛豫')})</p>}{runDraft.engine==='magus.calculate'&&runDraft.parameters?.chgnet_device&&<label>CHGNet · {tr('计算设备')}<select aria-label="CHGNet device" disabled={runDirty} value={runDraft.parameters.chgnet_device} onChange={e=>{const device=e.currentTarget.value;setRunDraft({...runDraft,gpu:device==='cuda'?(project?.policy.gpus[0]??0):0,parameters:{...runDraft.parameters,chgnet_device:device}});}}><option value="cpu">CPU</option><option value="cuda" disabled={!project?.policy.gpus.length}>CUDA</option></select></label>}{['magus.search','magus.calculate'].includes(runDraft.engine)&&Object.hasOwn(runDraft.parameters||{},'kim_model')&&<KimOptions search={runDraft.engine==='magus.search'} params={runDraft.parameters} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters})}/>}{runDraft.engine==='magus.search'&&!runDraft.parameters?.native_plugin&&!Object.hasOwn(runDraft.parameters||{},'kim_model')&&!runDraft.parameters?.use_ml&&!Object.hasOwn(runDraft.inputs||{},'inputFold/VASP/INCAR')&&!Object.keys(runDraft.inputs||{}).some(n=>n.endsWith('/pw.relax'))&&<><SmfrOption native={!!runDraft.parameters?.native_plugin} active={!!runDraft.parameters?.use_smfr} disabled={runDirty||!!runDraft.parameters?.use_parallel} change={on=>{const parameters={...runDraft.parameters},inputs={...runDraft.inputs};if(on){parameters.use_smfr=true;inputs['formula-pool.txt']??='';}else{delete parameters.use_smfr;if(!inputs['formula-pool.txt'])delete inputs['formula-pool.txt'];}setRunDraft({...runDraft,parameters,inputs});}}/><ParallelSearchOptions params={runDraft.parameters||{}} disabled={runDirty||!!runDraft.parameters?.use_smfr} change={parameters=>setRunDraft({...runDraft,parameters})}/></>} {runDraft.engine==='magus.generate'&&<><GenerateOptions params={runDraft.parameters||{}} disabled={runDirty} seed={Object.hasOwn(runDraft.inputs||{},'seed.vasp')} change={parameters=>setRunDraft({...runDraft,parameters})}/><GenerateInputs inputs={runDraft.inputs||{}} disabled={runDirty} change={inputs=>{const parameters={...runDraft.parameters};if('seed.vasp' in inputs)delete parameters.chunk_size;setRunDraft({...runDraft,inputs,parameters});}}/></>}{runDraft.engine==='magus.update'&&<UpdateOptions params={runDraft.parameters||{}} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters})}/>} {runDraft.engine==='magus.test'&&<SuiteSelector value={String(runDraft.parameters?.totest??'*')} disabled={runDirty} change={totest=>setRunDraft({...runDraft,parameters:{totest}})}/>} {['magus.mutate','magus.tool'].includes(runDraft.engine)&&<MagusStructureOptions kind={runDraft.engine==='magus.mutate'?'mutate':'tool'} selectTool={mode=>setRunDraft({...runDraft,inputs:mode==='analyze'?analysisFiles(1):mode==='getslab'?{'input.yaml':'','Ref/layerslices.traj':'','Ref/refslab.traj':''}:mode==='mine-substrate'?{'Ref/layerslices.traj':''}:{'Ref/inputslab.vasp':''},parameters:mode==='analyze'?{mode,generations:1,plot:false,excel:false,labels:''}:mode==='inputslab'?{mode,slices:'0,0.5,1'}:{mode}})} params={runDraft.parameters||{}} disabled={runDirty} change={parameters=>setRunDraft({...runDraft,parameters,...(parameters.mode==='analyze'?{inputs:analysisFiles(parameters.generations,runDraft.inputs)}:{})})}/>}</>} {runDraft.engine?.startsWith('magus.')&&(Object.keys(runDraft.inputs||{}).length>0||runDraft.input_manifest!==undefined)&&<MagusProjectManifest disabled={runDirty} value={runDraft.input_manifest} change={setProjectInputManifest}/>}{runDraft.engine?.startsWith('magus.')&&runDraft.input_manifest===undefined&&runDraft.inputs&&<MagusDraftInputs inputs={runDraft.inputs} assets={projectAssets} disabled={runDirty} change={(name,path)=>setRunDraft({...runDraft,inputs:{...runDraft.inputs,[name]:path}})}/>}<Field label={tr("完整任务描述 · inputs 是运行目录文件名 → 已授权源文件路径")} error={runJsonError&&t(runJsonError)}>
    {props=><textarea {...props} className="json-input" value={runJson} onChange={e=>{setRunJson(e.target.value);setRunJsonError('');}}/>}
   </Field>
   {runDirty&&<div className="button-row"><Button variant="primary" onClick={applyRunJson}>{tr('应用 JSON')}</Button><span className="muted">{tr('存在未应用的 JSON 修改')}</span></div>}
   <p className="muted">{typeof runDraft.engine==='string'&&runDraft.engine.startsWith('hotham.')?tr('在 inputs 中填写本次 HotHam 作业的已授权源文件路径，包括脚本或配置引用的数据文件。'):tr("采样任务需 bias_file、structure_file、cv_size、cutoff 和 mode。输入复制到独立目录；检查结果单独记录，可在授权范围内提交。")}</p>
   <Button variant={runDirty?'secondary':'primary'} disabled={busy||runDirty}
    disabledReason={t(runDirty?'存在未应用的 JSON 修改':'正在创建输入快照…')}
    onClick={async()=>{setBusy(true);try{const r=await api('POST','/api/runs/prepare',{spec:runDraft});void openTask(r.id,'run.create-native-draft');setModal('');await refresh();}catch(e){operationFailed('run.create-native-draft',e);}finally{setBusy(false);}}}>
    {tr("创建输入快照与草稿")}
   </Button>
  </Modal>}
  {modal==='custom-fsm'&&customNode&&<CustomFsmSurface node={customNode} onClose={closeCustomFsm} onBack={customFsmTrail.length>1?()=>setCustomFsmTrail(previous=>previous.slice(0,-1)):undefined}>{fsmEdgesFrom(customNode.id)}</CustomFsmSurface>}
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
  {modal==='settings'&&<Modal title={t('工作台设置')} wide closeDisabled={settingsSaving} onClose={closeSettings}><SettingsPage layoutKey={layoutKey} initialCategory={settingsCategory} frontendFsm={frontendFsm} onAskFsmRepair={requestCustomFsmRepair} updates={updates} onOpenComputeResources={openComputeConsole} onOpenLocalCompute={openLocalCompute} onOpenSshCompute={openSshConfiguration} onOpenProjects={openProjects} onOpenSkills={()=>{if(settingsSavingRef.current)return;closeSettings();setSection('skills');}} settings={settings} onChange={setSettings} onClose={closeSettings} onSavingChange={saving=>{settingsSavingRef.current=saving;setSettingsSaving(saving);}} onSaved={rememberSavedSettings} onPreferencesReset={acceptPreferenceReset} onError={onError}/>{!settingsSaving&&fsmEdgesFor('settings')}</Modal>}
  {guideShowing&&computeChooser&&guideKind&&<GuideSpotlight key={'choose-'+guideKind} step={guideKind==='ssh'?'choose-ssh':'choose-wsl'} english={settings.language==='en'}/>}
  {guideShowing&&computeGuide&&<GuideSpotlight key={computeGuide.id} step="wsl" english={settings.language==='en'}/>}
  {computeChooser&&<ComputeConnectionChooser customNavigation={guideShowing?undefined:fsmEdgesFor('connect-compute')} preferredKind={guideShowing?guideKind:computeChooser==='general'?undefined:'ssh'} initialCreate={computeChooser==='add-ssh'?'ssh':undefined} initialEdit={computeChooserEdit} suggestedWorkfileRoot={toolSchedulerDefaults?.root} onSchedulerSaved={rememberToolScheduler} activeResource={computeResource} managedResources={managed.resources} managedPending={managedPending} connectionBusy={connecting} onLocal={connectSavedLocal} onSsh={connectSavedSsh} onManageSsh={openSshConfiguration} onOpenResourceConsole={guideShowing?undefined:openComputeConsole} onServiceChange={()=>void refreshComputeResource()} onProfileSaved={observeSavedSshProfile} onServiceEnvironmentHelp={helpWithSshServiceEnvironment} onClose={()=>{setComputeChooser(null);setComputeChooserEdit(undefined);setGuideKind(undefined);}} localConnected={worker&&!disconnected}/>}
  {sshGuide&&<SshConnectionGuide request={sshGuide.request} language={settings.language} onClose={()=>closeSshGuide()} onReviewResources={sshGuide.standalone?openComputeConsole:undefined} onWorkerUpdate={sshGuide.standalone?undefined:()=>{if(conversationSelectionSeq.current!==sshGuide.selectionSeq||selectedConversationRef.current?.id!==sshGuide.conversationId)return;return reviewOriginalWorkerUpdate(sshGuide.taskId);}}/>}
  {computeGuide&&<ComputeConnectionGuide key={computeGuide.id} taskId={computeGuide.taskId} profile={computeGuide.profile} language={settings.language} onConnectStart={()=>{if(computeGuideRequest.current?.id===computeGuide.id){beginWorkerGate();setWorkerRestoring(false);}}} onClose={connected=>closeComputeGuide(computeGuide.id,connected)}/>}

  <CodexEnvImportDialog/>
 </div></EvidenceConversation.Provider>;
}
