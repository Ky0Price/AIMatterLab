import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import {scrollInPane} from '../../ui/scrollInPane';
import {ChatFilePreview} from './ChatFiles';
import {readChatFile} from './read-chat-file';
import type {ChatAttachmentPreview,ChatAttachmentRef} from '../../../contracts/dto/chat-attachments';
import type {ChatEvidenceSelection} from '../../../contracts/dto/chat-evidence';
import {attachmentLimits} from '../../../contracts/agent/chat-attachments.mjs';
import {ChevronDown,ChevronUp,X} from 'lucide-react';
import Tooltip from "../../ui/Tooltip";
import {providerAccountState,authenticationError} from "./provider-account.mjs";
import {ACCOUNT_GUIDANCE} from "../../../contracts/agent/provider-account.mjs";
import {workspaceContextHeader} from '../../../contracts/agent/user-message.mjs';
import {attachmentPrompt,attachmentsAfterReplacement} from '../../../contracts/agent/chat-attachments.mjs';
import {isCodexVersion} from '../../../contracts/agent/codex-version.mjs';
import {redactTranscriptText} from '../../../contracts/agent/transcript-sanitizer.mjs';
import {API_PROVIDER_GROUPS} from '../../../contracts/agent/model-profiles.mjs';
import Notice from '../../ui/Notice';

import './agent.css';
import './codex-version-notice.css';
import {tr} from "../../ui/i18n";
import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type ReactNode,type RefObject} from 'react';
import {PencilLine,Square,Plus,Sparkles,Check,Shield,ShieldAlert,Settings2,History,PanelRightClose,ListTree,GitBranch} from 'lucide-react';
import {t} from "../../ui/i18n";
import {type ChatMessageActions,type ChatMessageValue} from './ChatMessage';
import ConversationMessages from './ConversationMessages';
import ConversationTurnActivity from './ConversationTurnActivity';
import type {ConversationActivity,ConversationAttentionTarget} from '../../../contracts/dto/conversation-activity';
import {resumedEffort,importedCodexSelection,readCodexDefaultsCatalog} from "./resume-effort.mjs";

import {updateObservedSubmission,type OriginalToolRun} from './tool-activity.mjs';
import type {SubmissionObservation} from '../../../contracts/compute/run-operation-receipt.mjs';
import {appendMessageDeltas,keepToolMessageReceipt,messageKey,upsertItemMessage,replayMessages,type MessageDelta} from './message-mapping.mjs';
import {captureHistoryPrepend,createReadingPositions,readingKey,restoreHistoryPrepend} from './reading-position.mjs';
import {elicitationHasEditableInput,elicitationToolArguments} from './elicitation-input.mjs';
import Composer,{ComposerNotice} from './Composer';
import ComposerModelMenu from './ComposerModelMenu';
import ComposerQuestion,{composerQuestionItems,initialQuestionProgress,type QuestionProgress} from './ComposerQuestion';

import TerminalWorkspaceApproval from './TerminalWorkspaceApproval';
import ConversationApprovals from './ConversationApprovals';

import ProviderLogin from "../settings/ProviderLogin";
import {ErrorState,LoadingState} from '../../ui/States';
import {useToast} from '../../ui/Toast';
import type {AgentConnectRequest,AgentConnectResult,AgentSteerRequest,AgentSteerResult,AgentToolsStatus,CodexCompatibility,NativeCodexDefaults} from "../../../contracts/dto/agent";
import {explicitNewWorkflow} from "./workflow-intent.mjs";

import {createComposerDrafts} from "./composer-drafts.mjs";
import {followUpKey,readLegacyFollowUps,forgetLegacyFollowUps,readQueueAdmission,rememberQueueAdmission,forgetQueueAdmission} from './follow-ups.mjs';
import type {AgentQueueAction,AgentQueueRequest,AgentQueueResult,AgentQueueView,QueuedMessage,QueueMessageInput} from '../../../contracts/dto/agent-queue';
import type {SessionSelection} from './useConversationSelection';

import type {ComputeResourceState} from '../../../contracts/dto/compute';
import {invoke} from '../../api/studio';
import {markOperationError,operationErrorMessage,type OperationId} from '../../api/operation-diagnostics';
import {conversationHistory,hasConversationHistory} from '../../api/conversation-history';
import type {ConversationAnchor,ConversationHistoryPage,ConversationHistoryTarget} from '../../../contracts/dto/conversation-history';
import MessageSelectionMenu from './MessageSelectionMenu';
import ConversationOutline from './ConversationOutline';
import {ConversationHistoryToolbar,OlderConversationPage} from './ConversationHistory';
import {recoverConversation} from '../../api/agent';
import {type RpcEvent,type AgentProvider,type Conversation,type ComposerSendSource} from '../../../contracts/dto/agent';
import {type AgentIntent,type DiagnosticAttachmentTag,type SkillAttachment,type MissingWorkflowToolQuestion} from './agent-types';
type ModelCall={requestId:string;provider:AgentProvider;model:string;threadId:string;turnId:string|null;output:boolean;status:string};
type Message=ChatMessageValue;
type DraftSnapshot=ReturnType<ReturnType<typeof createComposerDrafts>['capture']>;
type FollowUpAction='queue'|'steer';
type SendFlight={owner:symbol;provider:AgentProvider;threadId:string|null;turnId:string|null;acknowledgedTurnId?:string;operation?:OperationId;stopOperation?:OperationId;phase:'preparing'|'submitted';cancelled:boolean;interrupting:boolean;interruptSent:boolean;settled:boolean;draftAccepted:boolean;manual:boolean;current:()=>boolean;draft:DraftSnapshot;text:string};
type HistoryLoad={provider:AgentProvider;threadId:string;projectId?:string;status:'loading'|'failed';error?:string};
type HistoryPageOperation='older'|'latest'|'locate';
type SessionTurn={threadId:string;busy:boolean;turnId:string|null;requests?:RpcEvent[]};
const isUserInputRequest=(request:RpcEvent)=>composerQuestionItems(request).length>0;
const questionKey=(request:RpcEvent)=>JSON.stringify([request.provider||'codex',request.params?.threadId||null,String(request.id)]);
const questionStamp=(request:RpcEvent)=>JSON.stringify([request.method,request.params?.turnId,request.params?.itemId,composerQuestionItems(request)]);
type QuestionDraft={request:RpcEvent;stamp:string;progress:QuestionProgress;pending:boolean};
type CodexVersionWarning={provider:AgentProvider;installedVersion:string;baselineVersion:string};
const versionNoticeStorageKey=(provider:AgentProvider)=>provider==='codex'?'studio.codexVersionNotice.shown':`studio.${provider}VersionNotice.shown`;
const followUpEnterStorageKey='studio.follow-up-enter';
const versionNoticeSessions=new WeakMap<Storage,Set<AgentProvider>>();
const inaccessibleStorageNotices=new Set<AgentProvider>();
function claimVersionNotice(provider:AgentProvider){
 let storage:Storage;try{storage=localStorage;}catch{if(inaccessibleStorageNotices.has(provider))return false;inaccessibleStorageNotices.add(provider);return true;}
 const seen=versionNoticeSessions.get(storage);
 if(seen?.has(provider))return false;
 const key=versionNoticeStorageKey(provider);
 try{if(storage.getItem(key)==='1')return false;}catch{/* Keep the notice once per renderer when storage is unavailable. */}
 if(seen)seen.add(provider);else versionNoticeSessions.set(storage,new Set([provider]));
 try{storage.setItem(key,'1');}catch{/* A warning must never prevent connection. */}
 return true;
}
function cliVersionWarning(provider:AgentProvider,value:unknown):CodexVersionWarning|null {
 if(!value||typeof value!=='object')return null;
 const {installedVersion,baselineVersion,baselineMatch,status,versionWarning}=value as Partial<CodexCompatibility>;
 const expectedCode=provider==='codex'?'STUDIO_CODEX_VERSION_DIFFERENCE':'STUDIO_CLI_VERSION_DIFFERENCE';
 if(status!=='capabilities_verified'||baselineMatch!==false||versionWarning?.code!==expectedCode||versionWarning.severity!=='warning')return null;
 return isCodexVersion(installedVersion)&&isCodexVersion(baselineVersion)&&installedVersion!==baselineVersion?{provider,installedVersion,baselineVersion}:null;
}
function storedPreference(key:string){try{return localStorage.getItem(key);}catch{return null;}}
function storePreference(key:string,value:string){try{localStorage.setItem(key,value);}catch{/* Storage is optional for chat. */}}
function mergeResumedMessages(history:Message[],live:Message[]){
 const rows=new Map(history.map(message=>[messageKey(message),message]));
 for(const message of live){
  const key=messageKey(message),saved=rows.get(key);
  if(!saved||!message.deferredDetail&&!keepToolMessageReceipt(saved,message)&&(message.role!=='agent'||message.text.startsWith(saved.text)))rows.set(key,message);
 }
 return [...rows.values()];
}
function pageMessages(page:ConversationHistoryPage){
 return [...replayMessages([{items:page.recoveredSubmissions}]),...replayMessages(page.liveTurn?[...page.turns,page.liveTurn]:page.turns)];
}
function sshResourceReady(resource:ComputeResourceState|null|undefined,tools:AgentToolsStatus){
 if(resource?.kind==='ssh-connection'){
  if(resource.schemaVersion!==2||resource.status!=='selected'||resource.alive!==true||resource.authentication!=='verified'||tools.status!=='ready')return false;
  return tools.scope==='terminal-only'?resource.capabilities?.terminal.status==='ready'&&resource.capabilities.terminal.agentReady===true:resource.capabilities?.service.status==='connected'&&resource.capabilities.service.workflowReady===true&&resource.capabilities.service.agentReady===true;
 }
 if(resource?.kind!=='ssh-terminal'||resource.status!=='selected'||resource.alive!==true||resource.agentReady!==true||tools.status!=='ready')return false;
 const workflow=resource.workflowReady===true&&resource.managedRuns===true&&resource.authentication==='verified';
 return workflow?tools.scope!=='terminal-only':tools.scope==='terminal-only';
}
export default function Agent({onPrepareConversationApproval,approvalControl,terminalDraft,historyTarget,onOpenHistoryLocation,activity,attentionTarget,setupProviderChoice,onSetupReply,onOpenHistory,onCollapse,conversationGroupId,onOpenAccounts,planningMode,onPlanningModeChange,context,onError,skill:selectedSkill,width,onOpenRun,intent,projectId,onOpenTask,sessionSelection,selectedLocalConversation,isLocalConversationCurrent,onConversation,onBusyChange,onNewConversation,hidden,visibleWorkflowId,onProviderChange,onAttachmentConsumed,onAttachmentClear,computeConnected,onConnectCompute,showComputeConnectionAction=true,onReviewWorker,onReviewWorkerUpdate,onOpenCluster,onOpenOriginalRun,computeResource,planningPending,planningPreference,workspaceProfileId,onComputeResource,onReviewResourceTool,missingWorkflowToolQuestion}:{onPrepareConversationApproval?:(chat:Conversation)=>Promise<void>;approvalControl?:ReactNode;terminalDraft?:RefObject<((provider:AgentProvider)=>string|undefined)|null>;historyTarget?:ConversationHistoryTarget;onOpenHistoryLocation?:(target:ConversationAnchor)=>void;activity?:ConversationActivity;attentionTarget?:ConversationAttentionTarget;setupProviderChoice?:{provider:AgentProvider;nonce:string};onSetupReply?:(reply:{provider:AgentProvider;model:string}|null)=>void;onComputeResource?:(state:ComputeResourceState)=>void;onOpenHistory?:()=>void;onReviewResourceTool?:()=>void;missingWorkflowToolQuestion?:MissingWorkflowToolQuestion;planningPending?:boolean;planningPreference?:boolean;workspaceProfileId?:string;onCollapse?:()=>void;computeResource?:ComputeResourceState|null;onOpenOriginalRun?:(runId:string,ref?:OriginalToolRun,verifiedSourceId?:string)=>void;onOpenCluster?:()=>void;computeConnected?:boolean;onConnectCompute?:()=>void|Promise<void>;showComputeConnectionAction?:boolean;onReviewWorker?:()=>void|Promise<void>;onReviewWorkerUpdate?:()=>void|Promise<void>;conversationGroupId?:string|null;onOpenAccounts?:(provider:AgentProvider)=>void;planningMode:boolean;onPlanningModeChange:(value:boolean)=>void;projectId?:string;onOpenTask?:(id:string)=>void;intent?:AgentIntent;width?:number;context:string;onError:(e:unknown)=>void;skill?:SkillAttachment;onProviderChange?:(provider:AgentProvider)=>void;onAttachmentConsumed?:(attachmentId:string)=>void;onAttachmentClear?:()=>void;onOpenRun?:(id:string)=>void;sessionSelection?:SessionSelection;selectedLocalConversation?:Pick<Conversation,'provider'|'threadId'>|null;isLocalConversationCurrent?:()=>boolean;onConversation?:(value:Conversation|null,selectionNonce?:string,sentText?:string)=>void;onBusyChange?:(busy:boolean)=>void;onNewConversation?:()=>void;hidden?:boolean;visibleWorkflowId?:string|null}){
 const {show:showToast}=useToast();
 const draftsRef=useRef<ReturnType<typeof createComposerDrafts>|null>(null);if(!draftsRef.current){draftsRef.current=createComposerDrafts(()=>localStorage);const selected=sessionSelection?.conversation;if(selected)draftsRef.current.activate(selected.provider,selected.threadId);else if(sessionSelection?.new)draftsRef.current.activate(draftsRef.current.owner().provider,null,true);}const drafts=draftsRef.current;
 const draftGuide=useSyncExternalStore(drafts.subscribe,drafts.guide),skill=selectedSkill??draftGuide;
 const [needsAuth,setNeedsAuth]=useState(false);
 const [nativeDefaults,setNativeDefaults]=useState<NativeCodexDefaults|null>(null);
 const [defaultsReview,setDefaultsReview]=useState<'model'|'effort'|null>(null);
 function openAccounts(){if(onOpenAccounts)onOpenAccounts(providerRef.current);else setLogin(true);}
 const setupReplyRef=useRef(onSetupReply);setupReplyRef.current=onSetupReply;
 const pendingSetupProvider=useRef<AgentProvider|null>(null);
 const providerChangeRef=useRef(onProviderChange);providerChangeRef.current=onProviderChange;
 const attachmentClearRef=useRef(onAttachmentClear);attachmentClearRef.current=onAttachmentClear;
 const attachmentConsumedRef=useRef(onAttachmentConsumed);attachmentConsumedRef.current=onAttachmentConsumed;
 const [autoSkillStatus,setAutoSkillStatus]=useState<any>(null);
 const [tools,setTools]=useState<AgentToolsStatus>({status:'not_run',count:0});
 const [connected,setConnected]=useState(false),[connecting,setConnecting]=useState(false),[models,setModels]=useState<any[]>([]),[model,setModel]=useState('');
 const [versionWarning,setVersionWarning]=useState<CodexVersionWarning|null>(null);
 const [versionNotice,setVersionNotice]=useState<CodexVersionWarning|null>(null);
 const resourceRef=useRef(computeResource),lastResourceProp=useRef(computeResource),toolsRef=useRef(tools);
 if(lastResourceProp.current!==computeResource){resourceRef.current=computeResource;lastResourceProp.current=computeResource;}toolsRef.current=tools;
 const managedCompute=tools.managedCompute===true;
 const terminalSelected=!managedCompute&&(computeResource?.kind==='ssh-terminal'||connected&&computeResource?.kind==='ssh-connection');
 const managedToolState=terminalSelected?undefined:tools.managedTools;
 const managedToolsBlocked=connected&&managedToolState?.status==='blocked';
 const workflowResource=terminalSelected&&(computeResource.kind==='ssh-connection'?tools.scope!=='terminal-only'&&computeResource.capabilities?.service.workflowReady===true:computeResource.workflowReady===true&&computeResource.managedRuns===true)&&computeResource.authentication==='verified';
 const terminalGranted=terminalSelected&&(computeResource.kind==='ssh-connection'?(tools.scope==='terminal-only'?computeResource.capabilities?.terminal.agentReady===true:computeResource.capabilities?.service.agentReady===true):computeResource.agentReady===true),terminalReady=sshResourceReady(computeResource,tools);
 const canAcquireTerminal=terminalSelected&&computeResource.kind==='ssh-connection'&&computeResource.canAcquireConversationTerminal===true;
 const terminalPlanning=planningMode&&!workflowResource&&(terminalSelected||!managedCompute&&tools.scope==='terminal-only');
 const terminalNotice=computeResource?.kind==='ssh-connection'?computeResource.authentication!=='verified'?'此会话原先选择的 SSH 连接尚未就绪。':!terminalGranted?'当前会话尚未取得此连接的终端或作业服务通道。':'当前对话的工具尚未就绪，请核对终端或作业服务状态。':computeResource?.status!=='selected'||computeResource.alive!==true?'所选 SSH 终端不可用，请在终端核对或重新选择。':!terminalGranted?workflowResource?computeResource.operator==='agent'?'当前对话尚无此作业服务权限。请在终端接管后，再交给 Agent。':'SSH 作业服务已连接，请在终端点击“交给 Agent”，授权当前对话使用。':computeResource.operator==='agent'?'当前对话尚无此终端权限，请先接管，再交给 Agent。':'请在终端点击“交给 Agent”，再发送当前消息。':workflowResource?'SSH 作业服务已连接，请重新连接服务商以使用工作流工具。':'SSH 终端已交接，请连接或重新连接当前服务商。';
 const [provider,setProvider]=useState<AgentProvider>(drafts.owner().provider as AgentProvider),[login,setLogin]=useState(false);
 useEffect(()=>{if(!versionNotice)return;const timer=setTimeout(()=>setVersionNotice(null),8000);return()=>clearTimeout(timer);},[versionNotice]);
 useEffect(()=>{providerChangeRef.current?.(provider);},[provider]);
 const [workflowId,setWorkflowId]=useState<string|null>(null);
 const autoReconnectOnNew=useRef(false);
 const conversationRef=useRef(onConversation);conversationRef.current=onConversation;const consumedIntent=useRef(''),selectionSeq=useRef(0),selectionPending=useRef(false),connectionOwner=useRef<{provider:AgentProvider;seq:number;nonce:string|undefined;promise:Promise<boolean>}|null>(null),providerTouched=useRef(false),handledSelection=useRef<string|undefined>(undefined),sendOwner=useRef<symbol|null>(null);
 const handledDraftIntents=useRef(new Set<string>());
 const [followUpQueues,setFollowUpQueues]=useState<Record<string,AgentQueueView>>({});
 const queueAdmission=useRef(new Map<string,{draft:DraftSnapshot;fingerprint:string;id:string;pending:boolean}>());
 const [queueEdit,setQueueEdit]=useState<{owner:string;id:string;text:string}|null>(null);
 const queueOperations=useRef(new Set<string>());
 const [followUpEnter,setFollowUpEnter]=useState<FollowUpAction>(()=>storedPreference(followUpEnterStorageKey)==='steer'?'steer':'queue');
 const steering=useRef(new Set<string>());
 const [,redrawFollowUps]=useState(0);
 const refreshFollowUps=()=>redrawFollowUps(version=>version+1);
 function acceptQueue(view:AgentQueueView){
  if(!view||typeof view.threadId!=='string'||!Array.isArray(view.items))return;
  const key=followUpKey(view.provider,view.threadId);
  setFollowUpQueues(previous=>previous[key]?.revision>=view.revision?previous:{...previous,[key]:view});
 }
 const activeSend=useRef<SendFlight|null>(null),[stopStatus,setStopStatus]=useState<'waiting'|'stopping'|'unknown'|null>(null);
 const observedTurn=useRef<SessionTurn|null>(null),resolvedRequests=useRef(new Set<string>());
 const settledTurns=useRef(new Set<string>()),viewedStop=useRef<{threadId:string;turnId:string}|null>(null);
 const [historyLoad,setHistoryLoad]=useState<HistoryLoad|null>(null);
 const historyEnabled=hasConversationHistory();
 const [savedHistoryPage,setSavedHistoryPage]=useState<ConversationHistoryPage|null>(null);
 const [paging,setPaging]=useState<HistoryPageOperation|null>(null),[latestHistoryError,setLatestHistoryError]=useState('');
 const historyBottomButton=useRef<HTMLButtonElement>(null);
 const [historyJump,setHistoryJump]=useState<ConversationHistoryTarget & {align?:ScrollLogicalPosition}>();
 const readingFiles=useRef(new Set<unknown>()),previewRequest=useRef(0);
 const [,redrawFiles]=useState(0),[filePreview,setFilePreview]=useState<{scope:string;value:ChatAttachmentPreview}|null>(null);
 const refreshFiles=()=>redrawFiles(value=>value+1);
 async function showFile(file:ChatAttachmentRef){
  const scope=drafts.attachmentOwner(),key=JSON.stringify(scope),ticket=++previewRequest.current;
  try{const value=await invoke<ChatAttachmentPreview>('agent.attachments.preview',{...scope,id:file.id});
   if(mounted.current&&ticket===previewRequest.current&&key===JSON.stringify(drafts.attachmentOwner()))setFilePreview({scope:key,value});
  }catch(error){if(mounted.current&&key===JSON.stringify(drafts.attachmentOwner()))messageCallbacks.current.onError(markOperationError('chat.attachment-preview',error));}
 }
 async function importFiles(selection:File[]){
  const snapshot=drafts.capture(),scope=drafts.attachmentOwner();
  if(!selection.length||readingFiles.current.has(snapshot.entry)||historyHidden||composerUnbound||sessionPendingRef.current)return;
  if(selection.length+snapshot.files.length>attachmentLimits.count){setSendNotice(t('每条消息最多添加 8 个附件。'));return;}
  readingFiles.current.add(snapshot.entry);setSendNotice('');refreshFiles();
  try{
   const files=[];
   for(const file of selection)files.push(await readChatFile(file));
   if(!mounted.current)return;
   const refs=await invoke<ChatAttachmentRef[]>('agent.attachments.import',{...scope,files});
   if(mounted.current&&!drafts.addToSnapshot(snapshot,refs)&&snapshot.entry===drafts.capture().entry)setSendNotice(t('对话已变化。请重新选取附件。'));
  }catch(error){if(mounted.current&&snapshot.entry===drafts.capture().entry)setSendNotice(operationErrorMessage('chat.attachment-import',error));}
  finally{readingFiles.current.delete(snapshot.entry);if(mounted.current)refreshFiles();}
 }
 const historyOperation=useRef<{kind:HistoryPageOperation}|null>(null);
 const consumedHistoryCursors=useRef(new Set<string>());
 const jumpRead=useRef(''),historyTargetHandled=useRef(''),historyDetails=useRef(new Set<string>());
 const messageDetail=useRef(loadMessageDetail);messageDetail.current=loadMessageDetail;
 const [retrying,setRetrying]=useState<{threadId:string;turnId:string}|null>(null);
 const [promptProposal,setPromptProposal]=useState<{provider:string;threadId:string|null;text:string;skill?:AgentIntent['skill'];diagnosticAttachment?:DiagnosticAttachmentTag;files?:AgentIntent['files']}|null>(null);
 const [stagedDiagnostic,setStagedDiagnostic]=useState<DiagnosticAttachmentTag|null>(null);
 const messageCallbacks=useRef({onOpenTask,onOpenRun,onOpenOriginalRun,onOpenCluster,onReviewWorker,onReviewWorkerUpdate,onConnectCompute,onError});messageCallbacks.current={onOpenTask,onOpenRun,onOpenOriginalRun,onOpenCluster,onReviewWorker,onReviewWorkerUpdate,onConnectCompute,onError};
 const originalRunReads=useRef(new Map<string,symbol>());
 const messageActions=useRef<ChatMessageActions|null>(null);if(!messageActions.current)messageActions.current={workflow:id=>messageCallbacks.current.onOpenTask?.(id),run:id=>messageCallbacks.current.onOpenRun?.(id),originalRun:async(id,ref)=>{
  let verifiedSourceId:string|undefined,verifiedRunId:string|undefined;
  if(ref){
   const request=ref.toolCallId?{toolCallId:ref.toolCallId}:{attemptId:ref.attemptId};
   const ticket=Symbol(),revision=selectionSeq.current,ownerThread=threadRef.current,ownerProvider=providerRef.current;
   const current=()=>mounted.current&&revision===selectionSeq.current&&ownerThread===threadRef.current&&ownerProvider===providerRef.current&&originalRunReads.current.get(ref.attemptId)===ticket;
   originalRunReads.current.set(ref.attemptId,ticket);
   try{
    const receipt=await invoke<SubmissionObservation>('compute.managed.observeToolRun',request);
    if(!current())return;
    verifiedSourceId=receipt.observedSourceId;
    verifiedRunId=receipt.observedRunId;
    setMessages(previous=>previous.map(message=>{
     const activity=message.activity;
     return activity?.originalRun?.attemptId===ref.attemptId?{...message,activity:updateObservedSubmission(activity,receipt)}:message;
    }));
   }catch(error){if(current())messageCallbacks.current.onError(markOperationError('chat.open-original-run',error));return;}
   finally{if(originalRunReads.current.get(ref.attemptId)===ticket)originalRunReads.current.delete(ref.attemptId);}
  }
  if(!ref||verifiedSourceId)messageCallbacks.current.onOpenOriginalRun?.(verifiedRunId??id,ref,verifiedSourceId);
 },cluster:()=>messageCallbacks.current.onOpenCluster?.(),compute:()=>{void Promise.resolve().then(()=>{const cb=messageCallbacks.current;return (cb.onReviewWorkerUpdate||cb.onReviewWorker||cb.onConnectCompute)?.();}).catch(error=>messageCallbacks.current.onError(error));}};
 if(!messageActions.current.previewFile)messageActions.current.previewFile=showFile;
 if(historyEnabled&&!messageActions.current.detail)messageActions.current.detail=message=>void messageDetail.current(message);
 const loginRef=useRef(login);loginRef.current=login;
 const providerRef=useRef<AgentProvider>(provider);providerRef.current=provider;
 const projectSeen=useRef(''),accountSeq=useRef(0),externalSeq=useRef(0);
 const [externalThreads,setExternalThreads]=useState<any[]>([]),[importOpen,setImportOpen]=useState(false),[importLoading,setImportLoading]=useState(false);
 useEffect(()=>{
  if(hidden||!connected||!['codex','kimi','qwen'].includes(provider)){setVersionNotice(null);return;}
  if(versionWarning&&versionWarning.provider===provider&&claimVersionNotice(provider))setVersionNotice(versionWarning);
 },[versionWarning,provider,hidden,connected]);
 const [thread,setThread]=useState<string|null>(null),[threads,setThreads]=useState<any[]>([]),[messages,setMessages]=useState<Message[]>([]);
 const localApiThread=!!thread&&(API_PROVIDER_GROUPS.includes(provider)||historyEnabled&&provider==='deepseek');
 const historyConversationId=thread?provider+':'+thread:null;
 const historyPage=savedHistoryPage?.conversation.id===historyConversationId?savedHistoryPage:null;
 const onOlderHistoryPage=historyPage?.atLatest===false;
 const [recovery,setRecovery]=useState<{threadId:string;error?:string}|null>(null),pendingResume=useRef<string|null>(null);
 const resumeMetadata=useRef<Conversation|null>(null),viewMetadata=useRef<Conversation|null>(null);
 const [modelCall,setModelCall]=useState<ModelCall|null>(null),modelCallRef=useRef<ModelCall|null>(null),modelRef=useRef(model);modelRef.current=model;
 const [busy,setBusy]=useState(false),[turn,setTurn]=useState<string|null>(null),[account,setAccount]=useState<any>(null);
 const sendNotice=useRef<((notice:string)=>void)|null>(null);
 function setSendNotice(notice:string){sendNotice.current?.(notice);}
 function updatePrompt(text:string){providerTouched.current=true;setSendNotice('');drafts.edit(text);}
 function recoverDraft(provider:AgentProvider,previous:string,threadId:string,uploadsRetained?:boolean){
  const result=drafts.rekey(provider,previous,threadId,uploadsRetained);
  refreshFiles();
  if(result.attachmentReview)setSendNotice(t('对话已变化。请重新选取附件。'));
 }
 function selectDraft(value:AgentProvider,id:string|null=null,fresh=false){const old=drafts.owner();if(fresh||old.provider!==value||old.threadId!==id){saveReadingPosition();readingOwner.current=readingKey(value,id);readingReady.current=false;prependReading.current=null;wheelEnd.current=null;setPromptProposal(null);setStagedDiagnostic(null);}drafts.activate(value,id,fresh);}
 function proposePrompt(text:string,draftSkill?:AgentIntent['skill'],diagnosticAttachment?:DiagnosticAttachmentTag,files?:AgentIntent['files']){
  if(drafts.text()&&drafts.text()!==text){setPromptProposal({...drafts.owner(),text,skill:draftSkill,diagnosticAttachment,files});return;}
   if(files?.length){void stagePromptFiles(text,files,draftSkill);return;}
  setPromptProposal(null);updatePrompt(text);
  setStagedDiagnostic(diagnosticAttachment??null);
  if(draftSkill){drafts.setGuide(draftSkill);if(selectedSkill)attachmentClearRef.current?.();}
 }
 async function stagePromptFiles(text:string,files:NonNullable<AgentIntent['files']>,skill?:AgentIntent['skill']){
   const snapshot=drafts.capture(),scope=drafts.attachmentOwner();
   if(readingFiles.current.has(snapshot.entry))return setSendNotice(t('请等待当前附件读取完成后重试。'));
   if(snapshot.files.length+files.length>attachmentLimits.count)return setSendNotice(t('每条消息最多添加 8 个附件。'));
   readingFiles.current.add(snapshot.entry);refreshFiles();
   const current=()=>{const now=drafts.capture();return mounted.current&&drafts.attachmentOwner()===scope&&now.key===snapshot.key&&now.revision===snapshot.revision;};
   try{
    const refs=await invoke<ChatAttachmentRef[]>('agent.attachments.import',{...scope,files});
    if(!current()||!drafts.addToSnapshot(snapshot,refs))return;
    updatePrompt(text);setStagedDiagnostic(null);
    if(skill){drafts.setGuide(skill);if(selectedSkill)attachmentClearRef.current?.();}
   }catch(error){if(current())setSendNotice(operationErrorMessage('chat.attachment-import',error));}
   finally{readingFiles.current.delete(snapshot.entry);if(mounted.current)refreshFiles();}
  }
  function resolvePromptProposal(choice:'append'|'replace'|'cancel'){
  const proposal=promptProposal,owner=drafts.owner();setPromptProposal(null);
  if(!proposal||choice==='cancel'||proposal.provider!==owner.provider||proposal.threadId!==owner.threadId)return;
  const text=choice==='append'?[drafts.text(),proposal.text].filter(Boolean).join('\n\n'):proposal.text;
   if(proposal.files?.length){void stagePromptFiles(text,proposal.files,proposal.skill);return;}
   updatePrompt(text);
  if(proposal.diagnosticAttachment)setStagedDiagnostic(proposal.diagnosticAttachment);
  else if(choice==='replace')setStagedDiagnostic(null);
  if(proposal.skill){drafts.setGuide(proposal.skill);if(selectedSkill)attachmentClearRef.current?.();}
  else if(choice==='replace')drafts.setGuide(undefined);
 }
 function displayedTurnId(threadId:string){
  const flight=activeSend.current,observed=observedTurn.current;
  return (flight?.threadId===threadId?flight.turnId:null)||(observed?.threadId===threadId?observed.turnId:null);
 }
 function acceptDraft(flight:SendFlight){
  if(flight.draftAccepted||!flight.manual||!mounted.current)return;
  flight.draftAccepted=true;
  drafts.acknowledge(flight.draft);
  if(flight.draft.files.length)refreshFiles();
 }
 function releaseSend(flight:SendFlight){
  if(activeSend.current===flight)activeSend.current=null;
  if(sendOwner.current===flight.owner)sendOwner.current=null;
 }
 async function interruptFlight(flight:SendFlight){
  if(flight.phase!=='submitted'||flight.settled||!flight.cancelled||flight.interrupting||flight.interruptSent||!flight.threadId||!flight.turnId)return;
  const visible=()=>activeSend.current===flight&&providerRef.current===flight.provider&&threadRef.current===flight.threadId;
  flight.interrupting=true;if(visible())setStopStatus('stopping');
  try{await invoke('agent.rpc',{provider:flight.provider,method:'turn/interrupt',params:{threadId:flight.threadId,turnId:flight.turnId}});flight.interruptSent=true;}
  catch(error){if(visible()){setStopStatus('unknown');setSendNotice(t('停止结果尚未确认，可再次请求停止。'));messageCallbacks.current.onError(flight.stopOperation?markOperationError(flight.stopOperation,error):error);}}
  finally{flight.interrupting=false;}
 }
 async function stopViewedTurn(operation:OperationId){
  const threadId=threadRef.current,turnId=threadId&&displayedTurnId(threadId),selectedProvider=providerRef.current,seq=selectionSeq.current;
  if(!threadId||!turnId||viewedStop.current?.threadId===threadId&&viewedStop.current.turnId===turnId)return;
  const owner={threadId,turnId};
  viewedStop.current=owner;
  setStopStatus('stopping');
  try{await invoke('agent.rpc',{provider:selectedProvider,method:'turn/interrupt',params:{threadId,turnId}});}
  catch(error){
   if(viewedStop.current!==owner)return;
   viewedStop.current=null;
   if(seq===selectionSeq.current&&threadId===threadRef.current&&selectedProvider===providerRef.current&&displayedTurnId(threadId)===turnId){
    setStopStatus('unknown');setSendNotice(t('停止结果尚未确认，可再次请求停止。'));messageCallbacks.current.onError(markOperationError(operation,error));
   }
  }
 }
 function stopSend(operation:OperationId){
  const flight=activeSend.current;
  if(!flight){void stopViewedTurn(operation);return;}
  flight.cancelled=true;
  flight.stopOperation=operation;
  if(flight.phase==='preparing'){
   if(flight.current())drafts.retain(flight.draft,flight.text);
   releaseSend(flight);setBusy(false);setStopStatus(null);showToast({message:t('已取消发送准备，草稿已保留。')});return;
  }
  if(!flight.turnId){setStopStatus('waiting');return;}
  void interruptFlight(flight);
 }
 async function retryHistory(){
  if(!historyLoad||applying||connecting)return;
  const operation='chat.history-reload';
  const target=historyLoad,seq=++selectionSeq.current,different=target.provider!==providerRef.current;
  setHistoryLoad({...target,status:'loading',error:undefined});
  if(different&&!await selectProvider(target.provider,seq,true,operation)||!API_PROVIDER_GROUPS.includes(target.provider)&&!await connect(false,seq,false,target.threadId,operation)){
   if(seq===selectionSeq.current)setHistoryLoad({...target,status:'failed',error:t('连接尚未恢复，请连接服务商后重试。')});
   return;
  }
  if(seq===selectionSeq.current)await resume(target.threadId,seq,target.projectId,false,false,operation);
 }
 const [requests,applyRequests]=useState<RpcEvent[]>([]),[answers,setAnswers]=useState<Record<string,Record<string,{value:string;option:boolean}>>>({}),[responding,setResponding]=useState<Set<string>>(new Set());
 const [missingToolProgress,setMissingToolProgress]=useState<{id:string;value:QuestionProgress}|null>(null);
 const missingToolRef=useRef(missingWorkflowToolQuestion);missingToolRef.current=missingWorkflowToolQuestion;
 const answeredMissingTool=useRef<string|null>(null);
 const requestsRef=useRef(requests);
 const mounted=useRef(false);
 function setRequests(value:RpcEvent[]|((previous:RpcEvent[])=>RpcEvent[])){const next=typeof value==='function'?value(requestsRef.current):value;requestsRef.current=next;applyRequests(next);}
 const requestScopes=useRef(new WeakMap<RpcEvent,string>()),requestOwners=useRef(new WeakMap<RpcEvent,{sequence:number;nonce:string|undefined}>()),requestSerial=useRef(0),responseFlights=useRef(new Set<string>());
 const questionDrafts=useRef(new Map<string,QuestionDraft>()),[,redrawQuestions]=useState(0);
 function restoreQuestion(request:RpcEvent){
  const key=questionKey(request),stamp=questionStamp(request),previous=questionDrafts.current.get(key);
  if(previous?.stamp===stamp){previous.request=request;return previous;}
  const draft={request,stamp,progress:initialQuestionProgress,pending:false};questionDrafts.current.set(key,draft);return draft;
 }
 function forgetQuestions(provider:AgentProvider,threadId?:string,requestId?:string,turnId?:string){
  for(const [key,{request}] of questionDrafts.current)if((request.provider||'codex')===provider&&(!threadId||request.params?.threadId===threadId)&&(requestId===undefined||String(request.id)===requestId)&&(!turnId||request.params?.turnId===turnId))questionDrafts.current.delete(key);
 }
 function requestScope(request:RpcEvent){let key=requestScopes.current.get(request);if(!key){key=JSON.stringify([request.provider||providerRef.current,request.params?.threadId||threadRef.current,request.id,++requestSerial.current]);requestScopes.current.set(request,key);requestOwners.current.set(request,{sequence:selectionSeq.current,nonce:sessionNonceRef.current});}return key;}
 function answer(request:RpcEvent,id:string){return answers[requestScope(request)]?.[id]?.value||'';}
 function editAnswer(request:RpcEvent,id:string,value:string,option=false){if(!requestsRef.current.includes(request))return;const key=requestScope(request);setAnswers(previous=>({...previous,[key]:{...previous[key],[id]:{value,option}}}));}
 function clearAnswers(key:string){setAnswers(previous=>{if(!(key in previous))return previous;const next={...previous};delete next[key];return next;});}
 useEffect(()=>{const active=new Set(requests.map(requestScope));setAnswers(previous=>{const next=Object.fromEntries(Object.entries(previous).filter(([key])=>active.has(key)));return Object.keys(next).length===Object.keys(previous).length?previous:next;});setResponding(previous=>{const next=new Set([...previous].filter(key=>active.has(key)));return next.size===previous.size?previous:next;});},[requests]);
 const [effort,setEffort]=useState(storedPreference('studio.effort')||''),[contextWindow,setContextWindow]=useState(''),[compactLimit,setCompactLimit]=useState(''),[options,setOptions]=useState(false),[usage,setUsage]=useState<any>(null),[applyingSettings,setApplying]=useState(false);
 type ModelSelection={provider:AgentProvider;sequence:number;nonce:string|undefined};
 const modelChange=useRef<ModelSelection|null>(null),[changingModel,setChangingModel]=useState<ModelSelection|null>(null);
 const applying=applyingSettings||!!changingModel&&changingModel.provider===provider&&changingModel.sequence===selectionSeq.current&&changingModel.nonce===sessionSelection?.nonce;
 const effortRef=useRef(effort);effortRef.current=effort;
 const sessionNonceRef=useRef(sessionSelection?.nonce),sessionPendingRef=useRef(sessionSelection?.pending);sessionNonceRef.current=sessionSelection?.nonce;sessionPendingRef.current=sessionSelection?.pending;
 const planningRef=useRef(planningMode);planningRef.current=planningMode;
 const openTaskRef=useRef(onOpenTask);openTaskRef.current=onOpenTask;
 const openRunRef=useRef(onOpenRun);openRunRef.current=onOpenRun;
 const currentModel=models.find(m=>m.model===model),efforts=currentModel?.supportedReasoningEfforts||[];
 const modelRejectsImages=!!currentModel?.inputModalities&&!currentModel.inputModalities.includes('image');
 const pendingDefaults=provider==='codex'&&connected&&!thread&&!sessionSelection?.conversation&&!!nativeDefaults&&storedPreference('studio.codex.appliedDefaults')!==nativeDefaults.id;
 function acceptDefaults(value:string,level:string){
  if(!nativeDefaults||!value)return;
  storePreference('studio.model.codex',value);
  if(level)storePreference('studio.effort.codex.'+value,level);
  storePreference('studio.codex.appliedDefaults',nativeDefaults.id);
  setNativeDefaults(null);setDefaultsReview(null);
 }
 useEffect(()=>{
  if(!pendingDefaults||!nativeDefaults||!models.length||defaultsReview)return;
  const choice=importedCodexSelection(models,nativeDefaults);
  setModel(choice.model);setEffort(choice.effort);
  if(choice.reason)setDefaultsReview(choice.reason);
  else acceptDefaults(choice.model,choice.effort);
 },[pendingDefaults,nativeDefaults,models,defaultsReview]);
 useEffect(()=>{if(currentModel&&!efforts.some((e:any)=>e.reasoningEffort===effort))setEffort(currentModel.defaultReasoningEffort||'');},[model,models]);
 useEffect(()=>{onBusyChange?.(busy||connecting||applying);},[busy,connecting,applying]);
 useEffect(()=>{if(!projectId||sessionSelection?.conversation||busy||projectSeen.current===projectId)return;projectSeen.current=projectId;const seq=selectionSeq.current,draft=drafts.capture();void invoke('state').then(s=>{const latest=drafts.capture();if(seq!==selectionSeq.current||draft.entry!==latest.entry||draft.revision!==latest.revision)return;const preferred=s.settings.projectAgents?.[projectId];if(preferred&&preferred!==providerRef.current)void selectProvider(preferred);}).catch(onError);},[projectId,busy]);
 useEffect(()=>{if(pendingDefaults)return;if(model)storePreference('studio.model.'+provider,model);if(model&&effort&&efforts.some((value:any)=>value.reasoningEffort===effort))storePreference('studio.effort.'+provider+'.'+model,effort);},[model,effort,provider,models,pendingDefaults]);
 const scroll=useRef<HTMLDivElement>(null),threadRef=useRef<string|null>(null);threadRef.current=thread;
 useEffect(()=>{
  if(!terminalDraft)return;
  terminalDraft.current=provider=>{
   const owner=drafts.attachmentOwner();
   if(mounted.current&&owner.provider===provider&&providerRef.current===provider&&!owner.threadId&&
      !threadRef.current&&!selectionPending.current&&!sessionPendingRef.current&&!readingFiles.current.has(drafts.capture().entry))return owner.draftId;
  };
  return ()=>{terminalDraft.current=null;};
 },[terminalDraft]);
 const composerInput=useRef<HTMLTextAreaElement>(null);
 const pendingDeltas=useRef<MessageDelta[]>([]),deltaFrame=useRef<number|null>(null);
 const [toolGroupOpen,setToolGroupOpen]=useState<Record<string,boolean>>({});
 function clearPendingDeltas(){
  pendingDeltas.current.length=0;
  if(deltaFrame.current!==null&&typeof cancelAnimationFrame==='function'){cancelAnimationFrame(deltaFrame.current);deltaFrame.current=null;}
 }
 function flushPendingDeltas(){
  if(deltaFrame.current!==null&&typeof cancelAnimationFrame==='function'){cancelAnimationFrame(deltaFrame.current);deltaFrame.current=null;}
  if(!pendingDeltas.current.length)return;
  const batch=pendingDeltas.current.splice(0);
  setMessages(previous=>appendMessageDeltas(previous,batch));
 }
 function queueAgentDelta(id:string,turnId:string|undefined,delta:string){
  const last=pendingDeltas.current.at(-1);
  if(last&&last.id===id&&last.turnId===turnId)last.delta+=delta;
  else pendingDeltas.current.push({id,turnId,delta});
  if(typeof requestAnimationFrame!=='function'){flushPendingDeltas();return;}
  if(deltaFrame.current===null)deltaFrame.current=requestAnimationFrame(()=>{deltaFrame.current=null;flushPendingDeltas();});
 }
 const readingPositions=useRef<ReturnType<typeof createReadingPositions>|null>(null);if(!readingPositions.current)readingPositions.current=createReadingPositions(()=>localStorage);
 const readingOwner=useRef(readingKey(drafts.owner().provider,drafts.owner().threadId)),readingReady=useRef(false);
 const followScroll=useRef(true),[following,setFollowing]=useState(true),[hasNewMessages,setHasNewMessages]=useState(false);
 // Only a history prepend moves messages above the reader. Restoring the anchor
 // on each streamed token competes with Chromium's asynchronous native scrolling.
 const prependReading=useRef<{key:string;position:NonNullable<ReturnType<typeof captureHistoryPrepend>>}|null>(null);
 function saveReadingPosition(){const node=scroll.current;if(readingReady.current&&node&&node.clientHeight>0&&(typeof node.querySelector!=='function'||node.querySelector('[data-message-id]')))readingPositions.current?.save(readingOwner.current,node,followScroll.current);}
 function followLatest(){followScroll.current=true;setFollowing(true);setHasNewMessages(false);scroll.current?.scrollTo({top:scroll.current.scrollHeight,behavior:'auto'});saveReadingPosition();}
 // Record the user's reachable end at wheel time. A streamed block may grow
 // between the native wheel and scroll events, beyond the normal 64px threshold.
 const wheelEnd=useRef<{owner:string|null;top:number}|null>(null);
 function noteWheel(event:React.WheelEvent<HTMLDivElement>){
  const node=event.currentTarget;wheelEnd.current=null;
  if(event.defaultPrevented||event.ctrlKey||event.shiftKey||!event.deltaY||hidden||historyHidden||!readingReady.current||readingOwner.current!==readingKey(provider,thread)||onOlderHistoryPage)return;
  // Leave a scrollable tool result or code block in charge until it reaches its edge.
  for(let el=event.target as HTMLElement|null;el&&el!==node;el=el.parentElement){
   if(el.scrollHeight>el.clientHeight+1&&/^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)&&
    (event.deltaY<0?el.scrollTop>1:el.scrollTop+el.clientHeight<el.scrollHeight-1))return;
  }
  if(event.deltaY<0){
   if(node.scrollTop>0&&followScroll.current){followScroll.current=false;setFollowing(false);}
   return;
  }
  const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?node.clientHeight:1),end=node.scrollHeight-node.clientHeight;
  if(node.scrollTop+delta>=end-1){
   wheelEnd.current={owner:readingOwner.current,top:end};
   // The compositor may have hit the old end before the rendered stream grew.
   // Act on the end gesture without waiting for a now-unreachable offset.
   if(!followScroll.current)followLatest();
  }
 }
 function observeScroll(){
  const node=scroll.current;if(!node||hidden||historyHidden||!readingReady.current||readingOwner.current!==readingKey(provider,thread))return;
  const target=wheelEnd.current,reached=!!target&&target.owner===readingOwner.current&&node.scrollTop>=target.top-2;
  wheelEnd.current=null;
  const nearBottom=!onOlderHistoryPage&&node.scrollHeight-node.clientHeight-node.scrollTop<=64;
  if(reached&&!onOlderHistoryPage){followLatest();return;}
  followScroll.current=nearBottom;setFollowing(nearBottom);if(nearBottom)setHasNewMessages(false);saveReadingPosition();
 }
 function focusHistoryLog(){
  if(historyBottomButton.current&&document.activeElement===historyBottomButton.current)scroll.current?.focus({preventScroll:true});
 }
 function stopForOutlineJump(){
  historyOperation.current=null;setPaging(null);setHistoryJump(undefined);
  followScroll.current=false;setFollowing(false);setHasNewMessages(false);
 }
 function historyCurrent(){
  const seq=selectionSeq.current,owner=threadRef.current,scope=providerRef.current;
  return ()=>mounted.current&&seq===selectionSeq.current&&owner===threadRef.current&&scope===providerRef.current;
 }
 function historyAnchor(message:Message):Required<ConversationAnchor>|null{
  return historyConversationId&&message.turnId&&message.itemId?{conversationId:historyConversationId,turnId:message.turnId,itemId:message.itemId}:null;
 }
 function addSelectionToConversation(text:string){
  const owner=drafts.owner();
  if(!text.trim()||hidden||historyHidden||sessionPendingRef.current||owner.provider!==provider||owner.threadId!==thread)return;
  const current=historyCurrent(),quote=text.split(/\r?\n/).map(line=>'> '+line).join('\n');
  updatePrompt([drafts.text(),quote].filter(Boolean).join('\n\n')+'\n\n');
  requestAnimationFrame(()=>{if(current())scroll.current?.closest('.agent-panel')?.querySelector<HTMLTextAreaElement>('textarea[data-guide-target="composer"]')?.focus({preventScroll:true});});
 }
 async function loadMessageDetail(message:Message){
  const anchor=historyAnchor(message),key=JSON.stringify(anchor);
  if(!anchor||historyDetails.current.has(key))return;
  const current=historyCurrent();
  historyDetails.current.add(key);
  try{
   const item=await conversationHistory.detail(anchor);
   if(current()&&item?.id===anchor.itemId)setMessages(previous=>upsertItemMessage(previous,item,anchor.turnId));
  }catch(error){if(current())onError(error);}finally{historyDetails.current.delete(key);}
 }
 function openHistoryLocation(anchor:ConversationAnchor){
  if(anchor.conversationId!==historyConversationId){onOpenHistoryLocation?.(anchor);return;}
  setHistoryJump({...anchor,nonce:crypto.randomUUID()});
 }
 async function loadHistoryPage(kind:HistoryPageOperation,anchor?:ConversationAnchor,edge?:OperationId){
  if(!historyConversationId||kind==='older'&&!historyPage?.before||kind!=='locate'&&historyOperation.current)return;
  const operation={kind},current=historyCurrent();
  historyOperation.current=operation;
  const before=kind==='older'?historyPage?.before||undefined:undefined;
  const liveAtStart=kind==='locate'||kind==='latest'?new Map(messages.map(message=>[messageKey(message),message])):null;
  if(kind==='older'){followScroll.current=false;setFollowing(false);}
  setPaging(kind);setLatestHistoryError('');
  try{
   const next=anchor?await conversationHistory.locate(anchor):await conversationHistory.page({conversationId:historyConversationId,before});
   if(!current()||operation!==historyOperation.current)return;
   if(next.conversation.id!==historyConversationId)throw Error('History belongs to a different conversation');
   if(kind==='latest'&&!next.atLatest)throw Error('Latest history page was not returned');
   if(before&&next.before&&(next.before===before||consumedHistoryCursors.current.has(next.before)))throw Error('Invalid provider history cursor');
   const added=pageMessages(next),viewport=scroll.current;
   if(kind==='older'&&readingOwner.current===readingKey(provider,thread)&&readingOwner.current&&readingReady.current&&viewport?.clientHeight&&!followScroll.current){
    const position=captureHistoryPrepend(viewport);
     if(position)prependReading.current={key:readingOwner.current,position};
   }
   // Each successful older read consumes its input once in this visible history chain.
   if(before)consumedHistoryCursors.current.add(before);else consumedHistoryCursors.current.clear();
   if(kind==='latest')focusHistoryLog();
   setMessages(previous=>mergeResumedMessages(added,liveAtStart?previous.filter(message=>liveAtStart.get(messageKey(message))!==message):previous));
   setSavedHistoryPage(previous=>({...next,atLatest:kind==='older'?previous?.atLatest??true:next.atLatest}));
   if(kind==='latest')followLatest();
  }catch(error){
   if(current()&&operation===historyOperation.current){
    if(kind==='latest')setLatestHistoryError(edge?operationErrorMessage(edge,error,t('最新记录暂时无法读取。')):t('最新记录暂时无法读取。'));
    else{setHistoryJump(undefined);onError(edge?markOperationError(edge,error):error);}
   }
  }finally{
   if(operation===historyOperation.current){historyOperation.current=null;if(current())setPaging(null);}
  }
 }
 useEffect(()=>{
  if(!historyTarget||historyTargetHandled.current===historyTarget.nonce||historyTarget.conversationId!==historyConversationId)return;
  historyTargetHandled.current=historyTarget.nonce;setHistoryJump(historyTarget);
 },[historyTarget?.nonce,historyConversationId]);
 useLayoutEffect(()=>{
  const node=scroll.current;
  if(!historyJump||!node||historyLoad||hidden||sessionPendingRef.current||handledSelection.current!==sessionNonceRef.current||historyJump.conversationId!==historyConversationId)return;
  const rows=[...node.querySelectorAll<HTMLElement>('[data-turn-id]')];
  const row=rows.find(value=>value.dataset.turnId===historyJump.turnId&&(!historyJump.itemId||value.dataset.itemId===historyJump.itemId));
  if(row){
   if(historyOperation.current?.kind==='latest'){historyOperation.current=null;setPaging(null);}
   const group=row.closest<HTMLDetailsElement>('details:not([open])');if(group)group.open=true;
   node.querySelector('[data-located]')?.removeAttribute('data-located');row.setAttribute('data-located','true');
   followScroll.current=false;setFollowing(false);scrollInPane(row,node,{block:historyJump.align??'center',behavior:'instant'});
   readingOwner.current=readingKey(provider,thread);readingReady.current=true;saveReadingPosition();setHistoryJump(undefined);
   return;
  }
  if(jumpRead.current!==historyJump.nonce){
   jumpRead.current=historyJump.nonce;
   const {conversationId,turnId,itemId}=historyJump;
   void loadHistoryPage('locate',{conversationId,turnId,...itemId?{itemId}:{}});
  }else if(!paging){
   setHistoryJump(undefined);onError(t('此消息已无法定位。'));
  }
 },[historyJump?.nonce,historyConversationId,historyLoad,hidden,messages,paging]);
 useEffect(()=>()=>saveReadingPosition(),[]);
 useEffect(()=>{
  const initialSeq=selectionSeq.current;void invoke('state').then(state=>{if(initialSeq!==selectionSeq.current||providerTouched.current)return;const selected=(drafts.owner().threadId||drafts.text()?drafts.owner().provider:state.settings?.agentProvider||'codex') as AgentProvider;selectDraft(selected,drafts.owner().provider===selected?drafts.owner().threadId:null);setProvider(selected);providerRef.current=selected;setThreads([]);const a=selected==='codex'?state.settings?.agent||{}:state.settings?.agentProviders?.[selected]||{};setContextWindow(a.contextWindow?.toString()||'');setCompactLimit(a.compactLimit?.toString()||'');setEffort(storedPreference('studio.effort.'+selected)||a.effort||'');}).catch(()=>{});
  mounted.current=true;
  const unsubscribe=window.studio?.onEvent(event=>{
   if(event.method==='studio/chatEvidenceSelected'){
    const {provider,threadId,files,comment}=(event.params||{}) as Partial<ChatEvidenceSelection>;
    if(provider&&threadId&&Array.isArray(files)){try{drafts.appendToDraft(provider,threadId,comment||'',files);refreshFiles();}catch(error){messageCallbacks.current.onError(error);}}
    return;
   }
   const eventProvider=event.provider||'codex';
   const eventThread=event.params?.threadId,receipt=event.params?.turn;
   if(event.method==='studio/agentQueueChanged'){acceptQueue(event.params);return;}
   if(event.method==='studio/conversationDeleted'&&typeof eventThread==='string'){
    const deletedProvider=event.params.provider||eventProvider;
    const deletedKey=followUpKey(deletedProvider,eventThread);
    forgetLegacyFollowUps(()=>localStorage,deletedProvider,eventThread);
    forgetQueueAdmission(()=>localStorage,deletedKey);
    queueAdmission.current.delete(deletedKey);
    steering.current.delete(deletedKey);
    setFollowUpQueues(previous=>{if(!(deletedKey in previous))return previous;const next={...previous};delete next[deletedKey];return next;});
    setQueueEdit(previous=>previous?.owner===deletedKey?null:previous);
   }
   if(event.method==='studio/conversationDeleted')forgetQuestions(event.params.provider||eventProvider,event.params.threadId);
   if(event.method==='studio/conversationContextChanged')forgetQuestions(eventProvider,event.params.oldThreadId);
   if(event.method==='serverRequest/resolved')forgetQuestions(eventProvider,event.params?.threadId,String(event.params?.requestId));
   if(event.method==='studio/codexDisconnected')forgetQuestions(eventProvider,eventThread);
   if(event.method==='turn/completed'&&typeof receipt?.id==='string')forgetQuestions(eventProvider,eventThread,undefined,receipt.id);
   if(event.method==='studio/conversationDeleted'){readingPositions.current?.discard(readingKey(event.params.provider||event.provider||'codex',event.params.threadId));drafts.discard(event.params.provider||event.provider||'codex',event.params.threadId);}
   if(event.method==='studio/conversationContextChanged'){const p=event.params;recoverDraft(p.conversation.provider,p.oldThreadId,p.conversation.threadId,p.uploadsRetained===true);}
   if((event.provider||'codex')!==providerRef.current)return;
   if(event.method==='studio/skillsLoaded'){const call=modelCallRef.current,p=event.params||{};if(call&&p.requestId===call.requestId&&p.threadId===call.threadId&&p.threadId===threadRef.current&&(!p.turnId||!call.turnId||p.turnId===call.turnId))setAutoSkillStatus({...p,provider:event.provider||'codex'});return;}
   if(event.method==='studio/conversationContextChanged'){
    if(sessionPendingRef.current)return;const p=event.params,c=p.conversation;if(threadRef.current!==p.oldThreadId&&pendingResume.current!==p.oldThreadId)return;
    if(pendingResume.current===p.oldThreadId)pendingResume.current=c.threadId;
    threadRef.current=c.threadId;setThread(c.threadId);setWorkflowId(p.taskId);setTurn(null);observedTurn.current=null;settledTurns.current.clear();viewedStop.current=null;setUsage(null);setRequests([]);setAutoSkillStatus(null);
    const flight=activeSend.current;if(flight&&flight.threadId===p.oldThreadId){flight.threadId=c.threadId;flight.turnId=null;flight.acknowledgedTurnId=undefined;}
    setMessages(old=>old.filter(message=>message.role==='user').slice(-1).map(message=>({...message,files:attachmentsAfterReplacement(message.files,p.uploadsRetained===true)})));
    const call=modelCallRef.current;if(call&&call.threadId===p.oldThreadId){call.threadId=c.threadId;call.turnId=null;call.output=false;setModelCall({...call});}
    setThreads(old=>[{...c,id:c.threadId},...old.filter(row=>row.id!==p.oldThreadId&&row.id!==c.threadId)]);conversationRef.current?.(c,sessionNonceRef.current);return;
   }
   if(event.method==='studio/conversationDeleted'){setThreads(old=>old.filter(t=>t.id!==event.params.threadId));return;}
   if(event.method==='studio/conversationUpdated'){
    const c:Conversation|undefined=event.params.conversation;
    if(!c||c.provider!==eventProvider||c.id!==c.provider+':'+c.threadId)return;
    if(pendingResume.current===c.threadId){
     const previous=resumeMetadata.current;
     if(!previous||previous.id!==c.id||previous.updatedAt<=c.updatedAt)resumeMetadata.current=c;
    }
    if(!sessionPendingRef.current&&!selectionPending.current&&threadRef.current===c.threadId){
     const previous=viewMetadata.current;
     if(previous?.id===c.id&&previous.updatedAt>c.updatedAt)return;
     viewMetadata.current=c;setWorkflowId(c.taskId??null);
    }
    setThreads(old=>[{id:c.threadId,name:c.name},...old.filter(row=>row.id!==c.threadId)]);
    return;
   }
   const viewedThread=threadRef.current||pendingResume.current;
   if(event.method==='studio/toolsStatus'){if(event.params?.threadId&&event.params.threadId!==viewedThread)return;toolsRef.current=event.params;setTools(event.params);return;}
   if(event.params?.threadId&&event.params.threadId!==viewedThread)return;
   if(event.method==='studio/agentQueueDelivered'){
    const {id,text,turnId,files}=event.params;
    if(typeof id==='string'&&typeof text==='string')setMessages(previous=>previous.some(message=>message.id===id)?previous:[
     ...previous,{id,role:'user',text,turnId,clientUserMessageId:id,justSent:true,...(Array.isArray(files)?{files}:{})},
    ]);
    return;
   }
   if(event.method==='studio/agentQueueStopUnconfirmed'){
    if(event.params.turnId===displayedTurnId(viewedThread||'')){
     setStopStatus('unknown');setSendNotice(t('停止结果尚未确认，可再次请求停止。'));
    }
    return;
   }
   if(event.method==='studio/codexVersionWarning'){
    if(providerRef.current==='codex'&&!connectionOwner.current){const warning=cliVersionWarning('codex',event.params);if(warning)setVersionWarning(warning);}
    return;
   }
   if(event.method==='studio/toolsWarning'){setTools(previous=>({...previous,inventoryWarning:event.params?.warnings?.length?event.params.message:null}));return;}
   if(event.method==='studio/login'&&event.params?.phase==='completed'&&!loginRef.current)void connect();
   if(event.method==='studio/accountUpdated'){if(event.params?.credentialsChanged){autoReconnectOnNew.current=false;setupReplyRef.current?.(null);setConnected(false);setModels([]);setModel('');setNeedsAuth(false);void refreshAccount();}else void refreshAccount();}
   if(event.method==='studio/configUpdated'){const selectedProvider=providerRef.current,seq=selectionSeq.current;void invoke('agent.rpc',{provider:selectedProvider,method:'model/list'}).then(m=>{if(seq===selectionSeq.current&&selectedProvider===providerRef.current)setModels(m.data||[]);}).catch(error=>{if(seq===selectionSeq.current&&selectedProvider===providerRef.current)onError(error);});}

   const p=event.params||{};
   const currentTurn=viewedThread&&displayedTurnId(viewedThread);
   if(event.method==='studio/toolReceipt'&&p.item?.type==='mcpToolCall'&&p.turnId){
    setMessages(previous=>previous.some(m=>m.turnId===p.turnId&&m.itemId===p.item.id)?upsertItemMessage(previous,p.item,p.turnId):previous);return;
   }
   if(p.turnId&&(settledTurns.current.has(p.turnId)||currentTurn&&p.turnId!==currentTurn)&&
      (event.id!==undefined||event.method.startsWith('item/')||event.method==='error'))return;
   if(event.id!==undefined){
    questionDrafts.current.delete(questionKey(event));requestScope(event);
    if(isUserInputRequest(event))restoreQuestion(event);
    setRequests(prev=>[...prev.filter(r=>String(r.id)!==String(event.id)),event]);return;
   }
   if(event.method==='studio/serviceNotification'&&p.message){setMessages(old=>upsertItemMessage(old,p.message));return;}
   if(event.method==='studio/agentTurnState'){
    if(!p.threadId||p.turnId&&settledTurns.current.has(p.turnId)||currentTurn&&p.turnId!==currentTurn)return;
    observedTurn.current=p;
    if(p.busy||!activeSend.current){setBusy(p.busy);setTurn(p.turnId);}
    if(!p.busy&&!activeSend.current)setStopStatus(null);
    return;
   }
   if(event.method==='studio/sessionReady'&&p.threadId===threadRef.current&&!currentTurn){
    setSendNotice(t(p.status?p.message:'上一轮回复已收到原服务回执。'));
   }
   if(event.method==='serverRequest/resolved'){if(pendingResume.current)resolvedRequests.current.add(String(p.requestId));setRequests(prev=>prev.filter(r=>String(r.id)!==String(p.requestId)));}
   if(event.method==='item/agentMessage/delta'){const call=modelCallRef.current;if(call&&call.provider===providerRef.current&&call.model===modelRef.current&&call.threadId===p.threadId&&call.turnId===p.turnId&&p.delta?.trim())call.output=true;}
   if(event.method==='item/agentMessage/delta')setRetrying(null);
   if(event.method==='item/agentMessage/delta'){queueAgentDelta(p.itemId||'agent',p.turnId||currentTurn||undefined,p.delta||'');return;}
   if(pendingDeltas.current.length&&['item/started','item/completed','turn/started','turn/completed','studio/codexDisconnected','error'].includes(event.method))flushPendingDeltas();
   if(event.method==='thread/compacted'&&p.turnId===currentTurn&&currentTurn){
    const id='legacy-context-compaction:'+currentTurn;
    setMessages(previous=>previous.some(message=>message.role==='compaction'&&message.turnId===currentTurn)
     ?previous:upsertItemMessage(previous,{id,type:'contextCompaction'},currentTurn));
   }
   if(event.method==='item/completed'&&p.item?.type==='contextCompaction'){
    const id='legacy-context-compaction:'+p.turnId;
    setMessages(previous=>upsertItemMessage(previous.filter(message=>message.id!==id),{...p.item,turnId:p.turnId},p.turnId));
   }
   if(event.method==='item/completed'&&p.item?.type==='plan')setMessages(prev=>upsertItemMessage(prev,p.item,p.turnId||currentTurn||undefined));
   if(['item/started','item/completed'].includes(event.method)&&p.item&&['mcpToolCall','webSearch','commandExecution','fileChange','agentMessage'].includes(p.item.type))setMessages(prev=>upsertItemMessage(prev,{...p.item,status:p.item.status||(event.method==='item/completed'?'completed':'inProgress')},p.turnId||currentTurn||undefined));
   if(event.method==='thread/tokenUsage/updated')setUsage(p.tokenUsage);
   if(event.method==='turn/started'){
    const id=p.turn?.id;
    if(!p.threadId||typeof id!=='string'||settledTurns.current.has(id)||currentTurn&&currentTurn!==id)return;
    const flight=activeSend.current,call=modelCallRef.current;
    if(flight?.phase==='submitted'&&flight.threadId===p.threadId){
     flight.turnId=id;if(flight.cancelled)void interruptFlight(flight);
    }
    if(call?.status==='in_progress'&&call.threadId===p.threadId&&!call.turnId)call.turnId=id;
    observedTurn.current={threadId:p.threadId,busy:true,turnId:id};
    setBusy(true);setTurn(id);return;
   }
   if(event.method==='turn/completed'){
    const id=p.turn?.id;
    if(!p.threadId||typeof id!=='string'||id!==currentTurn||settledTurns.current.has(id))return;
    settledTurns.current.add(id);
    const interrupted=['interrupted','cancelled','canceled'].includes(p.turn.status),stillPreparing=p.studioTurnBusy===true;
    const flight=activeSend.current,call=modelCallRef.current;
    if(flight&&flight.threadId===p.threadId&&flight.turnId===id){
     flight.settled=true;
     if(interrupted||p.turn.status==='completed')acceptDraft(flight);
     releaseSend(flight);
    }
    const stopping=flight?.cancelled||viewedStop.current?.turnId===id;
    viewedStop.current=null;
    observedTurn.current={threadId:p.threadId,busy:stillPreparing,turnId:null};
    setStopStatus(null);setRetrying(null);setBusy(stillPreparing);setTurn(null);setRequests([]);
    forgetQuestions(eventProvider,p.threadId);
    if(call&&call.threadId===p.threadId&&call.turnId===id){
     call.status=interrupted?'interrupted':p.turn.status==='completed'&&!p.turn.error&&(call.output||p.turn.modelOutputReceived===true)?'passed':'failed';
     setModelCall({...call});if(call.status==='passed')setupReplyRef.current?.({provider:call.provider,model:call.model});
    }
    if(interrupted){setSendNotice('');showToast({message:t('已停止当前回复。')});}
    else if(stopping)setSendNotice('');
    if(!interrupted&&p.turn.error){
     const operation=!stopping&&flight?.provider===eventProvider&&flight.threadId===p.threadId&&flight.acknowledgedTurnId===id?flight.operation:undefined;
     const error=p.turn.error.message||p.turn.error;
     messageCallbacks.current.onError(operation?markOperationError(operation,error):error);
    }
    return;
   }
   if(event.method==='error'){
    const call=modelCallRef.current;
    if(p.willRetry===true){if(call&&call.threadId===p.threadId&&call.turnId===p.turnId)setRetrying({threadId:p.threadId,turnId:p.turnId});return;}
    setRetrying(null);
    if(call&&call.threadId===p.threadId&&call.turnId===p.turnId){call.status='failed';setModelCall({...call});}
    const flight=activeSend.current,operation=p.turnId&&flight?.provider===eventProvider&&!flight.cancelled&&flight.threadId===p.threadId&&flight.acknowledgedTurnId===p.turnId?flight.operation:undefined;
    const error=p.error?.message||JSON.stringify(p);
    onError(operation?markOperationError(operation,error):error);
   }
   if(event.method==='account/updated')void refreshAccount();
   if(event.method==='studio/codexDisconnected'){leaveDisplayedTurn();setRequests([]);modelCallRef.current=null;setModelCall(null);setConnected(false);setVersionWarning(null);const message=p.code==='STUDIO_CODEX_UNSCOPED_TOOL'?'AIMatterLab 隔离已阻止未授权工具'+(typeof p.tool==='string'&&/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(p.tool)?' · '+p.tool:'')+'；流程与草稿已保留，请显式重连并核对结果后再发送。':'Agent 连接已断开，请重新连接';setTools(previous=>({status:'blocked',count:0,message,...previous.managedTools?{managedCompute:true,managedTools:{status:'not_run',count:0}}:{}}));if(p.code==='STUDIO_CODEX_UNSCOPED_TOOL')messageCallbacks.current.onError(message);}
  });return()=>{mounted.current=false;clearPendingDeltas();selectionSeq.current++;unsubscribe?.();};
 },[]);
 useLayoutEffect(()=>{
  if(hidden||historyLoad||sessionPendingRef.current||handledSelection.current!==sessionNonceRef.current)return;
  const node=scroll.current,key=readingKey(provider,thread),prepend=prependReading.current;
  prependReading.current=null;
  if(!readingReady.current||readingOwner.current!==key){
   readingOwner.current=key;followScroll.current=readingPositions.current!.restore(key,node)&&!onOlderHistoryPage;
    wheelEnd.current=null;
   setFollowing(followScroll.current);setHasNewMessages(false);readingReady.current=true;
  }else if(followScroll.current)followLatest();
  else{
   if(prepend&&prepend.key===key){restoreHistoryPrepend(node,prepend.position);saveReadingPosition();}
   if(!prepend&&(messages.length||requests.length))setHasNewMessages(true);
  }
 },[messages,requests,hidden,historyLoad,thread,provider,sessionSelection?.nonce,onOlderHistoryPage]);
 async function refreshAccount(selectedProvider=providerRef.current,seq=selectionSeq.current,requireReadback=false){
  const request=++accountSeq.current,current=()=>request===accountSeq.current&&seq===selectionSeq.current&&selectedProvider===providerRef.current;
  try{const value=await invoke('agent.account',{provider:selectedProvider});if(current()){setAccount(value);setNeedsAuth(providerAccountState(selectedProvider,value)==='missing');}return value;}
  catch(error){if(current())setAccount({metadataUnavailable:true,modelAccess:'not_run'});if(requireReadback)throw error;return null;}
 }
 async function importExisting(){
  const selectedProvider=providerRef.current,seq=selectionSeq.current,request=++externalSeq.current;setImportOpen(true);setImportLoading(true);
  const current=()=>request===externalSeq.current&&seq===selectionSeq.current&&selectedProvider===providerRef.current;
  try{const result=await invoke('agent.rpc',{provider:selectedProvider,method:'thread/list',params:{limit:20}});if(current())setExternalThreads(result.data||[]);}catch(error){if(current())onError(markOperationError('chat.import-list',error));}finally{if(current())setImportLoading(false);}
 }
 function connect(repairTools:NonNullable<AgentConnectRequest['repairTools']>=false,seq=selectionSeq.current,showLogin=false,expectedThreadId=threadRef.current,operation?:OperationId):Promise<boolean>{
  const selectedProvider=providerRef.current,nonce=sessionNonceRef.current,current=()=>seq===selectionSeq.current&&selectedProvider===providerRef.current&&nonce===sessionNonceRef.current;
  const apiThread=API_PROVIDER_GROUPS.includes(selectedProvider)?expectedThreadId:null;
  const selectedRpc=(method:string,params?:any)=>invoke<any>('agent.rpc',{provider:selectedProvider,method,params});
  const existing=connectionOwner.current;if(existing&&existing.provider===selectedProvider&&existing.seq===seq&&existing.nonce===nonce)return existing.promise;
  const owner={provider:selectedProvider,seq,nonce,promise:Promise.resolve(false)};connectionOwner.current=owner;
  const promise=(async()=>{modelCallRef.current=null;setModelCall(null);providerTouched.current=true;setConnecting(true);setNeedsAuth(false);setVersionWarning(null);setVersionNotice(null);try{
   const connection=await invoke<AgentConnectResult>('agent.connect',{provider:selectedProvider,repairTools,...expectedThreadId?{threadId:expectedThreadId}:{}});if(!current())return false;
   if('loginRequired' in connection||'cliRequired' in connection){
    autoReconnectOnNew.current=false;
    setNeedsAuth(true);setConnected(false);
    if(showLogin&&'loginRequired' in connection&&connection.loginRequired===true&&connection.provider===selectedProvider)openAccounts();
    return false;
   }
   const resumed=apiThread?await selectedRpc('thread/resume',{threadId:apiThread}):null;
   if(!current())return false;
   if(resumed&&resumed.thread?.id!==apiThread)throw Error('恢复的会话与选中会话不匹配');
   const toolStatus=connection.tools||{status:'not_run',count:0};toolsRef.current=toolStatus;setTools(toolStatus);
   const modelCatalog=selectedProvider==='codex'&&connection.nativeCodexDefaults
    ?readCodexDefaultsCatalog(page=>selectedRpc('model/list',page),current):selectedRpc('model/list');
   const [a,m,conversations]=await Promise.all([refreshAccount(selectedProvider,seq,selectedProvider==='codex'),modelCatalog,invoke<Conversation[]>('conversation.list')]);if(!current())return false;
   if(providerAccountState(selectedProvider,a)==='missing'){
    autoReconnectOnNew.current=false;setNeedsAuth(true);setConnected(false);
    if(showLogin)openAccounts();
    return false;
   }
   setNeedsAuth(false);
   setDefaultsReview(null);setNativeDefaults(selectedProvider==='codex'?connection.nativeCodexDefaults??null:null);
   const list=m.data||[];
   const chosen=resumed?list.find((v:any)=>v.model===resumed.model):list.find((v:any)=>v.model===storedPreference('studio.model.'+selectedProvider))||list.find((v:any)=>v.isDefault)||list[0];
   if(resumed&&!chosen)throw Error('请选择此服务商已配置的模型');
   setModels(list);modelRef.current=chosen?.model||'';setModel(modelRef.current);
   effortRef.current=resumedEffort({provider:selectedProvider,model:chosen,preferences:{[selectedProvider]:storedPreference('studio.effort.'+selectedProvider+'.'+chosen?.model)||storedPreference('studio.effort.'+selectedProvider)},serverEffort:resumed?.reasoningEffort});setEffort(effortRef.current);
   if(['codex','kimi','qwen'].includes(selectedProvider))setVersionWarning(cliVersionWarning(selectedProvider,connection.studioCompatibility));
   setThreads(conversations.filter(value=>value.provider===selectedProvider).map(value=>({...value,id:value.threadId})));autoReconnectOnNew.current=true;setConnected(true);if(apiThread)setSendNotice('');
   return true;
  }catch(error){
   if(!current())return false;
   autoReconnectOnNew.current=false;setConnected(false);setModels([]);
   const authError=authenticationError(error);
   if(showLogin&&authError){
    const observed=await refreshAccount(selectedProvider,seq);
    if(!current())return false;
    if(providerAccountState(selectedProvider,observed)==='missing'){openAccounts();return false;}
   }
   if(apiThread){
    const message=redactTranscriptText(error instanceof Error?error.message:String(error));
    setSendNotice(operation?operationErrorMessage(operation,error,message):message);
   }else if(selectedProvider!=='codex'&&authError){
    if(operation)markOperationError(operation,error);
    setNeedsAuth(true);
   }else onError(operation?markOperationError(operation,error):error);
   return false;
  }finally{if(connectionOwner.current===owner){connectionOwner.current=null;setConnecting(false);}}
 })();owner.promise=promise;return promise;
 }
 useEffect(()=>{
  if(!connected)return;
  let active=true,checking=false;
  const check=async()=>{
   if(checking||selectionPending.current||connectionOwner.current||activeSend.current||observedTurn.current?.busy)return;
   const threadId=threadRef.current,seq=selectionSeq.current,nonce=sessionNonceRef.current,previous=toolsRef.current;
   const current=()=>active&&seq===selectionSeq.current&&nonce===sessionNonceRef.current&&provider===providerRef.current&&threadId===threadRef.current&&toolsRef.current===previous;
   checking=true;
   try{
    const result=await invoke<AgentToolsStatus>('agent.tools',{provider,...threadId?{threadId}:{}});
    if(current()){toolsRef.current=result;setTools(result);}
   }catch{/* A failed read or stale scope supplies no new readiness result. */}
   finally{checking=false;}
  };
  const timer=setInterval(()=>void check(),15000);
  return()=>{active=false;clearInterval(timer);};
 },[connected,provider]);
 function leaveDisplayedTurn(){clearPendingDeltas();activeSend.current=null;sendOwner.current=null;observedTurn.current=null;settledTurns.current.clear();viewedStop.current=null;resolvedRequests.current.clear();setBusy(false);setTurn(null);setStopStatus(null);setRetrying(null);}
 function resetConversation(invalidate=true){clearPendingDeltas();setToolGroupOpen({});setHistoryLoad(null);leaveDisplayedTurn();attachmentClearRef.current?.();modelCallRef.current=null;setModelCall(null);if(invalidate)selectionSeq.current++;setRecovery(null);pendingResume.current=null;setImportOpen(false);setImportLoading(false);externalSeq.current++;selectionPending.current=false;setAutoSkillStatus(null);selectDraft(providerRef.current,null,true);setAnswers({});setThread(null);threadRef.current=null;setMessages([]);setRequests([]);setUsage(null);setWorkflowId(null);conversationRef.current?.(null,sessionNonceRef.current);}
 useEffect(()=>{
  if(!setupProviderChoice)return;
  pendingSetupProvider.current=setupProviderChoice.provider;
  if(!selectedLocalConversation&&!sessionSelection?.conversation&&!threadRef.current&&!drafts.text()&&!busy&&!connecting&&!applying&&providerRef.current!==setupProviderChoice.provider)
   void selectProvider(setupProviderChoice.provider,undefined,false);
 },[setupProviderChoice?.nonce]);
 async function selectProvider(value:AgentProvider,selectedSeq?:number,persist=true,operation?:OperationId){
  const managed=selectedSeq!==undefined,seq=selectedSeq??++selectionSeq.current;
  if(!managed&&connecting)return false;providerTouched.current=true;
  setRecovery(null);pendingResume.current=null;
  const current=()=>seq===selectionSeq.current;
  setVersionWarning(null);
  try{setNeedsAuth(false);if(!managed)await invoke('conversation.select',{new:true,provider:value});if(!current())return false;if(persist&&!managed)await invoke('settings',{agentProvider:value});if(!current())return false;}catch(e){if(current())onError(operation?markOperationError(operation,e):e);return false;}
  leaveDisplayedTurn();
  autoReconnectOnNew.current=false;pendingSetupProvider.current=null;modelCallRef.current=null;setModelCall(null);if(!managed)selectDraft(value);providerRef.current=value;setProvider(value);attachmentClearRef.current?.();setAutoSkillStatus(null);setTurn(null);setAnswers({});setTools({status:'not_run',count:0});setConnected(false);setModels([]);setModel('');setThread(null);threadRef.current=null;setThreads([]);setMessages([]);if(!managed)setHistoryLoad(null);setRequests([]);setUsage(null);setAccount(null);setImportOpen(false);setExternalThreads([]);setImportLoading(false);externalSeq.current++;setOptions(false);setLogin(false);setEffort(storedPreference('studio.effort.'+value)||'');setWorkflowId(null);if(!managed)conversationRef.current?.(null,sessionNonceRef.current);return true;
 }
 async function selectModel(value:string,level?:string){
  const operation=level===undefined?'chat.model':'chat.effort';
  const entry=models.find(item=>item.model===value);
  const pending=modelChange.current;
  if(!entry||!connected||busy||connecting||applying||sessionPendingRef.current)return;
  if(pending&&pending.provider===providerRef.current&&pending.sequence===selectionSeq.current&&pending.nonce===sessionNonceRef.current)return;
  if(threadRef.current&&currentModel?.profileId&&entry.profileId!==currentModel.profileId){
   onError(markOperationError(operation,t('现有对话不能切换 API 服务商，请新建对话以保护历史记录。')));return;
  }
  if(level!==undefined&&!entry.supportedReasoningEfforts?.some((e:{reasoningEffort:string})=>e.reasoningEffort===level))return;
  const owner=providerRef.current,sequence=selectionSeq.current,nonce=sessionNonceRef.current;
  const current=()=>mounted.current&&providerRef.current===owner&&selectionSeq.current===sequence&&sessionNonceRef.current===nonce;
  const changed=value!==modelRef.current;
  const remoteChange=changed&&owner!=='codex';
  const ticket={provider:owner,sequence,nonce};
  modelChange.current=ticket;
  try{
   let confirmed=entry;
   if(remoteChange){
    setChangingModel(ticket);
    const catalog=await invoke('agent.rpc',{provider:owner,method:'model/select',params:{model:value}});
    if(!current())return;
    confirmed=catalog?.data?.find((item:{model:string})=>item.model===value);
    if(!confirmed)throw Error(t('服务商未确认所选模型。'));
    setModels(catalog.data);
   }
   const nextEffort=resumedEffort({provider:owner,model:confirmed,preferences:{[owner]:level??storedPreference('studio.effort.'+owner+'.'+value)}});
   if(changed){modelCallRef.current=null;setModelCall(null);}
   modelRef.current=value;effortRef.current=nextEffort;
   setModel(value);setEffort(nextEffort);
   if(level!==undefined&&nextEffort!==level){onError(markOperationError(operation,t('模型支持的推理强度已更新，请重新选择。')));return;}
   if(pendingDefaults)acceptDefaults(value,nextEffort);
  }catch(error){if(current())onError(markOperationError(operation,error));}
  finally{
   if(modelChange.current===ticket){modelChange.current=null;if(remoteChange&&mounted.current)setChangingModel(null);}
  }
 }
 async function resume(id:string,seq=++selectionSeq.current,selectedProject=projectId,rebuild=false,readOnly=false,operation?:OperationId){
  attachmentClearRef.current?.();const selectedProvider=providerRef.current,nonce=sessionNonceRef.current,current=()=>seq===selectionSeq.current&&selectedProvider===providerRef.current&&nonce===sessionNonceRef.current;
  const localApiStored=!rebuild&&(API_PROVIDER_GROUPS.includes(selectedProvider)||historyEnabled&&selectedProvider==='deepseek');
  const localHistory=localApiStored||!rebuild&&historyEnabled&&readOnly;
  if(localHistory){if(localApiStored)autoReconnectOnNew.current=true;setConnected(false);setModels([]);setModel('');setEffort('');setNeedsAuth(false);setTools({status:'not_run',count:0});}
  setSendNotice('');selectDraft(selectedProvider,id);setMessages([]);setWorkflowId(null);setHistoryLoad({provider:selectedProvider,threadId:id,projectId:selectedProject,status:'loading'});
  const selectedRpc=(method:string,params?:any)=>invoke<any>('agent.rpc',{provider:selectedProvider,method,params});
  modelCallRef.current=null;setModelCall(null);selectionPending.current=true;pendingResume.current=id;resumeMetadata.current=null;observedTurn.current=null;resolvedRequests.current.clear();setRecovery(null);threadRef.current=null;setThread(null);setApplying(true);setRequests([]);setAnswers({});setUsage(null);setAutoSkillStatus(null);setTurn(null);
  try{
   const originalId=id;
   if(rebuild){await invoke('conversation.select',{id:selectedProvider+':'+id});if(!current())return;}
   const r=localHistory?(historyEnabled?null:await selectedRpc('thread/read',{threadId:id,includeTurns:true})):rebuild?await recoverConversation({provider:selectedProvider,threadId:id,...model?{model}:{}}):await selectedRpc('thread/resume',{threadId:id,...historyEnabled&&selectedProvider==='codex'?{excludeTurns:true}:{}});if(!current())return;
   if(r?.studioRecovery?.status==='required'){setRecovery({threadId:id});setMessages([]);setHistoryLoad(null);return;}
   if(r?.studioRecovery?.status==='recovered'){
    const c=r.studioRecovery.conversation;if(r.studioRecovery.oldThreadId!==id||c?.provider!==selectedProvider||c?.threadId!==r.thread?.id||c?.id!==selectedProvider+':'+r.thread?.id)throw Error('恢复的会话与选中会话不匹配');recoverDraft(selectedProvider,id,c.threadId,r.studioRecovery.uploadsRetained===true);id=c.threadId;
   }
   if(r&&r.thread?.id!==id)throw Error('恢复的会话与选中会话不匹配');
   const saved=sessionSelection?.conversation;
   const conversationId=selectedProvider+':'+id;
   let page:ConversationHistoryPage|null=null,read;
   if(historyEnabled){
    if(!localHistory&&r&&!r.studioRecovery&&saved?.id!==conversationId){
     await invoke<Conversation>('conversation.remember',{provider:selectedProvider,threadId:id,projectId:selectedProject||null,name:r.thread.name||r.thread.preview||'对话'});if(!current())return;
    }
    page=await conversationHistory.page({conversationId});if(!current())return;
    if(page.conversation.id!==conversationId||page.conversation.provider!==selectedProvider||page.conversation.threadId!==id)throw Error('读取的会话与选中会话不匹配');
    const position=readingPositions.current?.read(readingKey(selectedProvider,id));
    const latest=page;
    if(position?.turnId&&!position.follow&&!page.turns.some(turn=>turn.id===position.turnId))try{
     const located=await conversationHistory.locate({conversationId,turnId:position.turnId});
     if(located.conversation.id===conversationId)page={...located,studioSession:latest.studioSession,liveTurn:latest.liveTurn};
    }catch{/* A stale reading anchor can restore to the latest retained page. */}
    if(!current())return;
   }else{
    read=localHistory?r:await selectedRpc('thread/read',{threadId:id,includeTurns:true});if(!current())return;
    if(read.thread?.id&&read.thread.id!==id||read.thread?.provider&&read.thread.provider!==selectedProvider)throw Error('读取的会话与选中会话不匹配');
   }
   const list:Message[]=page?pageMessages(page):replayMessages(read?.thread?.turns||[]);
   const remembered=page?.conversation??(localHistory&&saved?.provider===selectedProvider&&saved.threadId===id?saved:await invoke<Conversation>('conversation.remember',{provider:selectedProvider,threadId:id,projectId:selectedProject||null,name:r.thread.name||r.thread.preview||'对话'}));if(!current())return;
   if(!localHistory){
    const catalog=await selectedRpc('model/list');if(!current())return;if(!Array.isArray(catalog.data))throw Error('Invalid resumed model catalog');setModels(catalog.data);
    const resumedModel=r.model||modelRef.current||catalog.data.find((entry:any)=>entry.isDefault)?.model||catalog.data[0]?.model||'';
    setModel(resumedModel);setEffort(resumedEffort({provider:selectedProvider,preferences:{[selectedProvider]:storedPreference('studio.effort.'+selectedProvider+'.'+resumedModel)||storedPreference('studio.effort.'+selectedProvider)},model:catalog.data.find((entry:any)=>entry.model===resumedModel),serverEffort:r.reasoningEffort}));
   }
   // A background reply can rename this chat while its history or model list is loading.
   const latestRow=resumeMetadata.current as Conversation|null;
   const conversation=latestRow?.id===remembered.id?{...remembered,name:latestRow.name,...latestRow.updatedAt>=remembered.updatedAt?latestRow:{}}:remembered;
    viewMetadata.current=conversation;
   const receipt:SessionTurn|undefined=page?.studioSession??read?.studioSession,latest=observedTurn.current as SessionTurn|null,active=latest?.threadId===id?latest:receipt;
   if(active?.threadId===id){observedTurn.current=active;setBusy(active.busy);setTurn(active.turnId);}
   if(receipt?.requests&&active?.busy){
    const requests=[...new Map([...receipt.requests,...requestsRef.current].filter(request=>!resolvedRequests.current.has(String(request.id))).map(request=>[String(request.id),request])).values()];
    const activeKeys=new Set(requests.filter(isUserInputRequest).map(questionKey));
    for(const [key,{request}] of questionDrafts.current)if((request.provider||'codex')===selectedProvider&&request.params?.threadId===id&&!activeKeys.has(key))questionDrafts.current.delete(key);
    for(const request of requests)if(isUserInputRequest(request))restoreQuestion(request);
    setRequests(requests);
   }else if(!active?.busy)forgetQuestions(selectedProvider,id);
   consumedHistoryCursors.current.clear();
   setThread(id);threadRef.current=id;setSavedHistoryPage(page);setMessages(live=>mergeResumedMessages(list,live));setHistoryLoad(null);setWorkflowId(conversation.taskId);setThreads(old=>[{id, name:conversation.name},...old.filter(value=>value.id!==id&&value.id!==originalId)]);setImportOpen(false);conversationRef.current?.(conversation,nonce);
  }catch(e){if(current()){
   const message=redactTranscriptText(e instanceof Error?e.message:String(e));
   const error=operation?operationErrorMessage(operation,e,message):message;
   if(rebuild)setRecovery({threadId:pendingResume.current||id,error});else setHistoryLoad({provider:selectedProvider,threadId:id,projectId:selectedProject,status:'failed',error});
  }}finally{if(current()){pendingResume.current=null;selectionPending.current=false;setApplying(false);}}
 }
 useEffect(()=>{
  if(!sessionSelection||handledSelection.current===sessionSelection.nonce)return;handledSelection.current=sessionSelection.nonce;const seq=++selectionSeq.current;
  leaveDisplayedTurn();
  historyOperation.current=null;consumedHistoryCursors.current.clear();setSavedHistoryPage(null);setPaging(null);setLatestHistoryError('');setHistoryJump(undefined);
  if(sessionSelection.conversation){
   const selected=sessionSelection.conversation,owner=drafts.attachmentOwner();
   if(sessionSelection.adoptedDraftId&&owner.provider===selected.provider&&!owner.threadId&&owner.draftId===sessionSelection.adoptedDraftId)drafts.rebind(drafts.capture(),selected.threadId);
   selectDraft(selected.provider,selected.threadId);
  }
  selectionPending.current=true;threadRef.current=null;setThread(null);setMessages([]);setWorkflowId(null);setHistoryLoad(sessionSelection.conversation?{provider:sessionSelection.conversation.provider,threadId:sessionSelection.conversation.threadId,projectId:sessionSelection.conversation.projectId||'',status:'loading'}:null);setApplying(true);
  if(sessionSelection.pending){pendingResume.current=null;return;}
  const activate=async()=>{try{
   if(sessionSelection.new){const preferred=sessionSelection.provider||pendingSetupProvider.current;if(preferred&&preferred!==providerRef.current&&!await selectProvider(preferred,seq,false))return;if(seq!==selectionSeq.current)return;pendingSetupProvider.current=null;resetConversation(false);if(sessionSelection.initialPrompt!==undefined&&seq===selectionSeq.current&&sessionSelection.nonce===sessionNonceRef.current&&!sessionPendingRef.current)updatePrompt(sessionSelection.initialPrompt);if(sessionSelection.initialGuide)drafts.setGuide(sessionSelection.initialGuide);if(sessionSelection.reconnect!==false&&(connected||autoReconnectOnNew.current)&&(!preferred||preferred===providerRef.current))await connect(false,seq,false,null);return;}
   const selected=sessionSelection.conversation;if(!selected){resetConversation(false);return;}
   const different=selected.provider!==providerRef.current;if(different&&!await selectProvider(selected.provider,seq)){if(seq===selectionSeq.current)setHistoryLoad({provider:selected.provider,threadId:selected.threadId,projectId:selected.projectId||'',status:'failed',error:t('连接尚未恢复，请连接服务商后重试。')});return;}
   if(seq!==selectionSeq.current)return;
   const storedOnly=API_PROVIDER_GROUPS.includes(selected.provider)||historyEnabled&&selected.provider==='deepseek';
   const providerConnected=storedOnly||await connect(false,seq,false,selected.threadId);
   if(seq!==selectionSeq.current)return;
   if(!providerConnected&&!historyEnabled){setHistoryLoad({provider:selected.provider,threadId:selected.threadId,projectId:selected.projectId||'',status:'failed',error:t('连接尚未恢复，请连接服务商后重试。')});return;}
   await resume(selected.threadId,seq,selected.projectId||'',false,!providerConnected);
  }finally{if(seq===selectionSeq.current){selectionPending.current=false;setApplying(false);}}};void activate();
 },[sessionSelection?.nonce]);
 useEffect(()=>{
  if(!intent||intent.autoSend||handledDraftIntents.current.has(intent.id))return;
  if(intent.skill&&selectionPending.current)return;
  const owner=drafts.owner();
  if(intent.provider&&intent.provider!==owner.provider||intent.threadId!==undefined&&intent.threadId!==owner.threadId){const selected=sessionSelection?.conversation;if(!selected||intent.provider&&intent.provider!==selected.provider||intent.threadId!==undefined&&intent.threadId!==selected.threadId)handledDraftIntents.current.add(intent.id);return;}
  handledDraftIntents.current.add(intent.id);
  proposePrompt(intent.text,intent.skill,intent.diagnosticAttachment,intent.files);
 },[intent?.id,sessionSelection?.nonce,thread,provider,busy,applying]);
 useEffect(()=>{if(pendingDefaults||planningPending||!intent?.autoSend||consumedIntent.current===intent.id||busy||queueComposer||requestsRef.current.some(isUserInputRequest)||applying||connecting||!localApiThread&&(!connected||!models.length)||terminalSelected&&!terminalReady&&!canAcquireTerminal||(intent.threadId&&thread!==intent.threadId)||(intent.provider&&providerRef.current!==intent.provider))return;consumedIntent.current=intent.id;void send(intent.text,{reviewMode:intent.reviewMode,taskId:intent.taskId});},[intent?.id,connected,busy,applying,connecting,thread,localApiThread,models.length,terminalReady,canAcquireTerminal,pendingDefaults,planningPending,requests.length,followUpQueues]);
 async function send(textOverride?:string,action:{reviewMode?:boolean;taskId?:string}={}){
  if(pendingDefaults||planningPending||requestsRef.current.some(isUserInputRequest)||missingRequest)return;
  const reconnectHistory=localApiThread&&(!connected||!models.length);
  const draft=drafts.capture(),manual=textOverride===undefined,fileRefs=manual?draft.files:[];
  if(modelRejectsImages&&fileRefs.some(file=>file.kind==='image')){setSendNotice(t('当前模型仅支持文字，请更换模型或移除图片。'));return;}
  if(readingFiles.current.has(draft.entry))return;
  const text=textOverride??(draft.text.trim()?draft.text:attachmentPrompt(fileRefs));if(needsAuth&&!reconnectHistory){openAccounts();return;}if(!text.trim()||busy||observedTurn.current?.busy||requestsRef.current.some(isUserInputRequest)||sendOwner.current||activeSend.current)return;
  // Text can request a separate workflow only when one already exists.
  const fresh=!!workflowId&&explicitNewWorkflow(text);
  const source:ComposerSendSource|undefined=manual&&draft.text.trim()&&!action.reviewMode&&!fresh?{kind:'composer-send'}:undefined;
  const operation=manual?(fresh?'chat.send-new-workflow':'chat.send'):undefined;
  const turnPlanning=planningRef.current;
  if(applying||connecting||selectionPending.current||historyHidden||handledSelection.current!==sessionNonceRef.current){setSendNotice(t('正在恢复会话，请稍后发送。'));return;}
  if(recovery){setSendNotice(t('请先恢复当前对话，输入草稿已保留。'));return;}
  if(!reconnectHistory&&(!connected||!models.length)){setSendNotice(t('请先连接服务商并选择模型。'));return;}
  if(drafts.owner().provider!==providerRef.current||drafts.owner().threadId!==threadRef.current){setSendNotice(t('当前对话尚未恢复，输入草稿已保留。'));return;}
  let acquiring=false,turnTerminal=terminalSelected,turnWorkflowResource=workflowResource,waitingForConnection=reconnectHistory;
  function checkTurnResource(){
   const resource=resourceRef.current,state=toolsRef.current;
   acquiring=turnTerminal&&resource?.kind==='ssh-connection'&&resource.canAcquireConversationTerminal===true&&!sshResourceReady(resource,state);
   if(turnTerminal&&(resource?.status!=='selected'||resource.alive!==true)){setSendNotice(t('所选 SSH 终端不可用，请在终端核对或重新选择。'));return false;}
   if(turnTerminal&&!acquiring&&!sshResourceReady(resource,state)){setSendNotice(t(terminalNotice));return false;}
   if(!acquiring&&action.reviewMode&&state.status==='blocked'&&(state.managedCompute!==true||action.reviewMode)&&(!turnTerminal||turnWorkflowResource)){
    const message=t(state.message||'请先修复科学工具连接');
    setSendNotice(message);onError(operation?markOperationError(operation,message):message);return false;
   }
   return true;
  }
  if(!reconnectHistory&&!checkTurnResource())return;
  const requestId=crypto.randomUUID();
  if(source)window.studio?.reserveComposerSend?.(requestId);
  const attachment=manual?(selectedSkill??draft.guide):selectedSkill,selectedProvider=providerRef.current,seq=selectionSeq.current,nonce=sessionNonceRef.current,resourceSelection=resourceRef.current?.selectionId||null;
  let resourceWorkflow=resourceRef.current?.workflowReady===true,resourceGranted=resourceRef.current?.agentReady===true;
  let route=toolsRef.current.scope;const routeState=(resource:ComputeResourceState|null|undefined)=>resource?.kind==='ssh-connection'?JSON.stringify(route==='terminal-only'?resource.capabilities?.terminal:resource.capabilities?.service):null;let resourceRoute=routeState(resourceRef.current);
  const current=()=>seq===selectionSeq.current&&selectedProvider===providerRef.current&&nonce===sessionNonceRef.current&&resourceSelection===(resourceRef.current?.selectionId||null)&&(waitingForConnection||(resourceRef.current?.kind==='ssh-connection'?acquiring||route===toolsRef.current.scope&&resourceRoute===routeState(resourceRef.current):resourceWorkflow===(resourceRef.current?.workflowReady===true)&&resourceGranted===(resourceRef.current?.agentReady===true)));
  const selectedRpc=(method:string,params?:any)=>invoke<any>('agent.rpc',{provider:selectedProvider,method,params,...method==='turn/start'&&source?{source}:{}});
  const owner=Symbol(),flight:SendFlight={owner,provider:selectedProvider,threadId:threadRef.current,turnId:null,operation,phase:'preparing',cancelled:false,interrupting:false,interruptSent:false,settled:false,draftAccepted:false,manual,current,draft,text};
  sendOwner.current=owner;activeSend.current=flight;
  const preparing=()=>activeSend.current===flight&&current()&&!flight.cancelled;
  let acknowledged=false,optimisticId:string|null=null;
  setSendNotice('');setStopStatus(null);setRetrying(null);setBusy(true);
  const retainRequest=()=>{if(!manual)drafts.retain(draft,text);};
  try{
   let id=threadRef.current;
   let turnModel=model,turnEffort=effort;
   if(reconnectHistory){
    const ready=await connect(false,seq,false,id,operation);if(!preparing())return;
    if(!ready){retainRequest();return;}
    turnModel=modelRef.current;turnEffort=effortRef.current;
    const resource=resourceRef.current,state=toolsRef.current;
    turnTerminal=state.managedCompute!==true&&(resource?.kind==='ssh-terminal'||resource?.kind==='ssh-connection');
    turnWorkflowResource=turnTerminal&&resource?.authentication==='verified'&&(resource.kind==='ssh-connection'?state.scope!=='terminal-only'&&resource.capabilities?.service.workflowReady===true:resource.workflowReady===true&&resource.managedRuns===true);
    route=state.scope;resourceRoute=routeState(resource);resourceWorkflow=resource?.workflowReady===true;resourceGranted=resource?.agentReady===true;waitingForConnection=false;
    if(!checkTurnResource()){retainRequest();return;}
   }
   const shouldCreateWorkflow=()=> fresh&&!action.reviewMode&&(!turnTerminal||resourceRef.current?.workflowReady)&&(toolsRef.current.managedCompute===true||toolsRef.current.status!=='blocked'&&toolsRef.current.scope!=='terminal-only');
   if(!id){const r=await selectedRpc('thread/start',{model:turnModel||undefined,...source?{studioComposerRequestId:requestId}:{},...shouldCreateWorkflow()?{studioPlanningThread:true}:{},...fileRefs.length?{studioAttachmentDraftId:drafts.attachmentOwner().draftId}:{},...(turnTerminal && projectId ? {studioInitialProjectId:projectId} : {})});if(!preparing())return;id=r.thread.id;}
   else if(acquiring){const r=await selectedRpc('thread/resume',{threadId:id});if(!preparing())return;if(r.studioRecovery?.status==='required'){setRecovery({threadId:id});return;}id=r.thread.id;}
   flight.threadId=id;
   if(acquiring){
    const [state,toolsState]=await Promise.all([invoke<ComputeResourceState>('compute.resource.status',{}),invoke('agent.tools',{provider:selectedProvider})]);
    if(!preparing()||state.selectionId!==resourceSelection)return;
    if(!sshResourceReady(state,toolsState)){setSendNotice(t(terminalNotice));return;}
    resourceRef.current=state;onComputeResource?.(state);toolsRef.current=toolsState;route=toolsState.scope;resourceRoute=routeState(state);acquiring=false;setTools(toolsState);
   }
   const conversation=await invoke<Conversation>('conversation.remember',{provider:selectedProvider,threadId:id,projectId:projectId||null,groupId:conversationGroupId||null,intent:text,...(planningPreference!==undefined||turnPlanning)?{planningMode:turnPlanning}:{}});if(!preparing())return;viewMetadata.current=conversation;conversationRef.current?.(conversation,nonce,text);drafts.rebind(draft,id!);setThread(id);threadRef.current=id;setThreads(old=>[{id,name:conversation.name},...old.filter(value=>value.id!==id)]);
   await onPrepareConversationApproval?.(conversation);if(!preparing())return;
   if(turnTerminal&&!sshResourceReady(resourceRef.current,toolsRef.current)){setSendNotice(t(terminalNotice));return;}
   let taskId=action.taskId||conversation.taskId;
   if(shouldCreateWorkflow()&&(!taskId||fresh)){
    const task=await invoke('task.create',{workflowVersion:2,planningMode:true,newWorkflow:fresh,threadId:id,provider:selectedProvider,request:text,projectId:conversation.projectId??null});
    if(!preparing())return;taskId=task.id;openTaskRef.current?.(task.id);
   }
   if(turnTerminal&&!sshResourceReady(resourceRef.current,toolsRef.current)){setSendNotice(t(terminalNotice));return;}
   setWorkflowId(taskId||null);
    followLatest();setMessages(prev=>[...prev,{id:(optimisticId=crypto.randomUUID()),role:'user',text,...fileRefs.length?{files:fileRefs}:{},justSent:true}]);
   const input:any[]=[{type:'text',text},{type:'text',text:workspaceContextHeader+'\n'+context}];if(attachment&&'path' in attachment)input.push({type:'skill',name:attachment.name,path:attachment.path});
   const call:ModelCall={requestId,provider:selectedProvider,model:turnModel,threadId:id!,turnId:null,output:false,status:'in_progress'};modelCallRef.current=call;setModelCall({...call});
   if(!preparing())return;flight.phase='submitted';
   const r=await selectedRpc('turn/start',{studioTurnRequestId:call.requestId,...fileRefs.length?{studioAttachments:fileRefs.map(file=>file.id)}:{},...attachment&&'functionId' in attachment?{studioSkillId:attachment.functionId}:{},planningMode:turnPlanning,reviewMode:!!action.reviewMode,...taskId?{studioTaskId:taskId}:{},threadId:id,input,model:turnModel||undefined,effort:turnEffort||undefined});
   if(typeof r.turn?.id==='string'&&r.turn.id){
    if(flight.turnId&&flight.turnId!==r.turn.id)throw Error('Agent acknowledged a different turn');
    acknowledged=true;flight.turnId=r.turn.id;flight.acknowledgedTurnId=r.turn.id;acceptDraft(flight);setStagedDiagnostic(null);
    if(flight.cancelled)void interruptFlight(flight);
   }
   if(!current()||activeSend.current!==flight){
    if(acknowledged&&current()&&modelCallRef.current===call&&attachment)attachmentConsumedRef.current?.(attachment.attachmentId);
    return;
   }
   if(r.studioRecovery?.status==='required'){setRecovery({threadId:r.studioRecovery.oldThreadId});retainRequest();if(modelCallRef.current===call){call.status='failed';setModelCall({...call});}return;}
   if(!acknowledged)throw Error('Agent did not acknowledge the submitted message');
   if(modelCallRef.current===call){
    if(attachment)attachmentConsumedRef.current?.(attachment.attachmentId);
    call.turnId=r.turn.id;
   }
   observedTurn.current={threadId:flight.threadId!,busy:true,turnId:flight.turnId};
   setTurn(flight.turnId);
  }catch(error){
   if(!current()||activeSend.current!==flight)return;
   if(!flight.turnId){
    retainRequest();if(optimisticId)setMessages(prev=>prev.filter(message=>message.id!==optimisticId));
    const call=modelCallRef.current;
    if(call?.provider===selectedProvider&&call.threadId===flight.threadId){call.status='failed';setModelCall({...call});}
   }
   messageCallbacks.current.onError(operation?markOperationError(operation,error):error);
  }finally{
   if(sendOwner.current===owner)sendOwner.current=null;
   if(activeSend.current===flight&&!acknowledged&&!flight.turnId){releaseSend(flight);setBusy(false);setStopStatus(null);}
  }
 }
 async function applyOptions(){
  const selectedProvider=providerRef.current,seq=selectionSeq.current,draft=drafts.capture(),current=()=>seq===selectionSeq.current&&selectedProvider===providerRef.current;
  modelCallRef.current=null;setModelCall(null);
  setApplying(true);try{
   const preferences={contextWindow:contextWindow?Number(contextWindow):undefined,compactLimit:compactLimit?Number(compactLimit):undefined,effort};
   if(connected){const result=await invoke('agent.configure',{provider:selectedProvider,preferences,threadId:thread,model:model||undefined});if(!current())return;if(result.studioRecovery?.status==='required'){setRecovery({threadId:result.studioRecovery.oldThreadId});return;}if(result.thread){drafts.rebind(draft,result.thread.id);setThread(result.thread.id);threadRef.current=result.thread.id;}setConnected(true);}
   else await invoke('settings',{agent:preferences});
   if(!current())return;
   setUsage(null);showToast({message:t('已应用；实际窗口以服务回报为准')});
  }catch(e){if(current())onError(markOperationError('chat.context-settings',e));}finally{if(current())setApplying(false);}
 }
 function canRespond(request:RpcEvent){
  const key=requestScope(request),owner=requestOwners.current.get(request)!;
  return !sessionPendingRef.current&&!selectionPending.current&&owner.sequence===selectionSeq.current&&owner.nonce===sessionNonceRef.current&&!responseFlights.current.has(key)&&requestsRef.current.includes(request)&&(!request.provider||request.provider===providerRef.current)&&(!request.params?.threadId||request.params.threadId===threadRef.current);
 }
 function changeQuestion(request:RpcEvent,index:number,update:(current:QuestionProgress)=>QuestionProgress,submit=false){
  if(!canRespond(request)||requestsRef.current.find(isUserInputRequest)!==request)return;
  const draft=questionDrafts.current.get(questionKey(request));
  if(draft?.request!==request||draft.pending||draft.progress.index!==index)return;
  const next=update(draft.progress);
  if(!submit){draft.progress=next;redrawQuestions(value=>value+1);return;}
  const questions=composerQuestionItems(request),finished=(id:string)=>{
   const answer=next.answers[id];
   return answer&&(answer.kind==='skipped'||(answer.kind==='multiple'?answer.values.length>0:!!answer.value.trim()));
  };
  if(!finished(questions[index].id))return;
  const nextIndex=index<questions.length-1?index+1:questions.findIndex(question=>!finished(question.id));
  draft.progress=nextIndex<0?next:{...next,index:nextIndex,highlight:undefined};
  redrawQuestions(value=>value+1);
  if(nextIndex>=0)return;
  if(request.method==='studio/question'){
   const answer=next.answers[questions[0].id];void respond(request,answer.kind==='choice'?{optionId:answer.value}:{},'chat.question');return;
  }
  const answers=Object.fromEntries(questions.flatMap(({id})=>{
   const answer=next.answers[id];
   if(answer.kind==='skipped')return [];
   return [[id,{answers:answer.kind==='multiple'?answer.values:[answer.kind==='text'?answer.value.trim():answer.value]}]];
  }));
  void respond(request,{answers},'chat.question');
 }
 async function respond(request:RpcEvent,result:any,operation:OperationId){
   if(!canRespond(request))return;
   const key=requestScope(request),selectedProvider=providerRef.current,selectedThread=threadRef.current,seq=selectionSeq.current,nonce=sessionNonceRef.current;
   const questionId=questionKey(request),question=isUserInputRequest(request)?questionDrafts.current.get(questionId):undefined;
   if(question?.pending)return;
   if(question)question.pending=true;
   const current=()=>seq===selectionSeq.current&&nonce===sessionNonceRef.current&&selectedProvider===providerRef.current&&selectedThread===threadRef.current&&requestsRef.current.includes(request);
   responseFlights.current.add(key);setResponding(previous=>new Set(previous).add(key));
   try{
    await invoke('agent.respond',{provider:selectedProvider,threadId:selectedThread,id:request.id,result});
    if(question&&questionDrafts.current.get(questionId)===question){questionDrafts.current.delete(questionId);setRequests(prev=>prev.filter(r=>r!==question.request));}
    if(current()){clearAnswers(key);setRequests(prev=>prev.filter(r=>r!==request));}
   }catch(e){if(current())onError(markOperationError(operation,e));}finally{
    responseFlights.current.delete(key);
    if(question&&questionDrafts.current.get(questionId)===question){question.pending=false;redrawQuestions(value=>value+1);}
    if(seq===selectionSeq.current&&nonce===sessionNonceRef.current)setResponding(previous=>{const next=new Set(previous);next.delete(key);return next;});
   }
 }
 const providerLabel=provider==='codex'?'Codex':provider==='kimi'?'Kimi':provider==='deepseek'?'DeepSeek API':provider==='compatible'?t('自定义 API'):'Qwen';
 const optionSummary=[providerLabel,models.find(m=>m.model===model)?.displayName||model,effort].filter(Boolean).join(' · ');
 const composerOwner=useSyncExternalStore(drafts.subscribe,drafts.attachmentOwner);
 const composerUnbound=composerOwner.provider!==provider||composerOwner.threadId!==thread;
 const historyHidden=!!historyLoad||!!(sessionSelection&&handledSelection.current!==sessionSelection.nonce)||!!sessionSelection?.pending;
 const composerQuestions=historyHidden?[]:requests.filter(isUserInputRequest);
 const jumpRequest=attentionTarget?.provider===provider&&attentionTarget.threadId===thread&&'requestId' in attentionTarget.target
  &&attentionTarget.target.kind==='question'?attentionTarget.target:undefined;
 const composerQuestion=composerQuestions.find(request=>jumpRequest&&String(request.id)===jumpRequest.requestId&&
  (!request.params?.turnId||request.params.turnId===jumpRequest.turnId))||composerQuestions[0];
 const questionDraft=composerQuestion?questionDrafts.current.get(questionKey(composerQuestion)):undefined;

 const localConversation=sessionSelection?.pending?null:selectedLocalConversation===undefined?sessionSelection?.conversation||(thread?{provider,threadId:thread}:null):selectedLocalConversation;
 const localOwner=localConversation?JSON.stringify([localConversation.provider,localConversation.threadId,computeResource?.selectionId]):null;
 const localOwnerRef=useRef(localOwner);localOwnerRef.current=hidden?null:localOwner;
 const localNonce=sessionSelection?.nonce;
 const localCurrent=()=>!!localOwner&&localOwnerRef.current===localOwner&&localNonce===sessionNonceRef.current&&!sessionPendingRef.current&&isLocalConversationCurrent?.()!==false;
 const missingTool=!composerQuestion&&localConversation&&missingWorkflowToolQuestion?.provider===localConversation.provider&&missingWorkflowToolQuestion.threadId===localConversation.threadId?missingWorkflowToolQuestion:null;
 const setupToolLabel=t('让 Agent 配置');
 const missingRequest:RpcEvent|null=missingTool?{method:'item/tool/requestUserInput',id:missingTool.id,params:{questions:[{id:'action',question:t('流程缺少工具')+' · '+missingTool.tool,options:[{label:setupToolLabel},{label:t('稍后')}]}]}}:null;
 const questionVisible=!!(composerQuestion&&questionDraft||missingRequest);
 const queueKey=thread&&localConversation?.provider===provider&&localConversation.threadId===thread?followUpKey(provider,thread):null;
 const queue=queueKey?followUpQueues[queueKey]:undefined;
 const queueItems=queue?.items??[];
 const queueFlight=queueItems.some(item=>item.status==='preparing'||item.status==='submitting');
 const queueComposer=busy||(!queue?.pause&&queueItems.length>0);
 const followUpCurrent=()=>mounted.current&&!!queueKey&&localCurrent()&&threadRef.current===thread&&providerRef.current===provider
  &&handledSelection.current===sessionNonceRef.current&&!selectionPending.current&&!historyHidden&&!composerUnbound;
 const followUpControlsReady=followUpCurrent()&&!applying&&!connecting&&!pendingDefaults&&!recovery&&!stopStatus
  &&!requestsRef.current.some(isUserInputRequest)&&!missingRequest&&!sendOwner.current&&!steering.current.has(queueKey??'')
  &&!queueAdmission.current.get(queueKey??'')?.pending;
 const queueAllowed=followUpControlsReady&&(!!turn||queueItems.length>0);
 const canSteer=provider!=='kimi'&&(connected||localApiThread)&&followUpControlsReady&&busy&&!!turn
  &&!settledTurns.current.has(turn)&&!queueFlight;

 async function queueRpc(action:AgentQueueAction){
  if(!thread)throw Error('A saved conversation is required');
  const request:AgentQueueRequest={provider,threadId:thread,...action};
  const result=await invoke<AgentQueueResult>('agent.queue',request);
  if(!result?.queue||result.queue.provider!==provider||result.queue.threadId!==thread)throw Error('Follow-up receipt belongs to another conversation');
  if(mounted.current)acceptQueue(result.queue);
  return result;
 }
 function queueError(error:unknown,operation?:OperationId,existingMessage?:string){
  if(followUpCurrent()){
   const message=existingMessage??redactTranscriptText(error instanceof Error?error.message:String(error));
   setSendNotice(operation?operationErrorMessage(operation,error,message):message);
  }
 }
 function queueDraftFingerprint(draft:DraftSnapshot){
  const guide=selectedSkill??draft.guide;
  return JSON.stringify([draft.text,draft.files.map(file=>file.id),...guide?[guide.functionId??guide.attachmentId]:[]]);
 }
 useEffect(()=>{
  if(!queueKey||!thread||!followUpCurrent())return;
  const legacy=readLegacyFollowUps(()=>localStorage,provider,thread);
  const draft=drafts.capture(),fingerprint=queueDraftFingerprint(draft);
  const pendingId=readQueueAdmission(()=>localStorage,queueKey,fingerprint);
  void (async()=>{
   if(legacy.length){
    await queueRpc({action:'import',items:legacy});
    forgetLegacyFollowUps(()=>localStorage,provider,thread);
   }
   const result=await queueRpc({action:'read',...(pendingId?{pendingId}:{})});
   if(pendingId&&result.admitted&&mounted.current){
    drafts.acknowledge(draft);
    forgetQueueAdmission(()=>localStorage,queueKey,pendingId);
   }
  })().catch(queueError);
 },[queueKey,historyHidden,composerUnbound,hidden,sessionSelection?.nonce]);

 async function enqueuePrompt(){
  const draft=drafts.capture();
  if(modelRejectsImages&&draft.files.some(file=>file.kind==='image')){setSendNotice(t('当前模型仅支持文字，请更换模型或移除图片。'));return;}
  if(!queueKey||!queueAllowed||!followUpCurrent()||sendOwner.current||steering.current.has(queueKey)||queueAdmission.current.get(queueKey)?.pending)return;
  if(readingFiles.current.has(draft.entry))return;
  if(!draft.text.trim()&&!draft.files.length)return;
  const prior=queueAdmission.current.get(queueKey),fingerprint=queueDraftFingerprint(draft),attachment=selectedSkill??draft.guide;
  const previousId=prior&&prior.draft.entry===draft.entry&&prior.draft.revision===draft.revision&&prior.fingerprint===fingerprint?
   prior.id:readQueueAdmission(()=>localStorage,queueKey,fingerprint);
  const id=previousId??crypto.randomUUID();
  const item:QueueMessageInput={id,text:draft.text.trim()?draft.text:'',context,planningMode:planningRef.current,newWorkflow:false,
   ...(modelRef.current?{model:modelRef.current}:{}),...(effortRef.current?{effort:effortRef.current}:{}),
   ...(attachment?{skill:'path' in attachment?{name:attachment.name,path:attachment.path!}:{name:attachment.name,functionId:attachment.functionId}}:{}),
   ...(draft.files.length?{files:draft.files}:{}),
  };
  const admission={draft,id,pending:true,fingerprint};
  rememberQueueAdmission(()=>localStorage,queueKey,id,fingerprint);
  queueAdmission.current.set(queueKey,admission);refreshFollowUps();
  try{
   await queueRpc({action:'enqueue',after:turn,item});
   queueAdmission.current.delete(queueKey);
   if(!mounted.current)return;
   drafts.acknowledge(draft);
   forgetQueueAdmission(()=>localStorage,queueKey,id);
   if(attachment)attachmentConsumedRef.current?.(attachment.attachmentId);
   if(followUpCurrent()){
    setSendNotice('');
   }
  }catch(error){
   admission.pending=false;queueError(error,'chat.queue-enqueue');
  }finally{if(mounted.current)refreshFollowUps();}
 }

 async function steer(item?:QueuedMessage){
  if(provider==='kimi'||!queueKey||!thread||!followUpCurrent()||steering.current.has(queueKey))return;
  const draft=drafts.capture(),text=item?.text??draft.text;
  if(!item&&readingFiles.current.has(draft.entry))return;
  if(!text.trim()||(item?!item.steerable||item.status!=='queued':skill||draft.files.length))return;
  if(!canSteer||!turn||settledTurns.current.has(turn)){
   setSendNotice(t('当前回复无法接收引导，消息已保留。'));
   return;
  }
  const request:AgentSteerRequest={provider,method:'turn/steer',params:{threadId:thread,expectedTurnId:turn,clientUserMessageId:crypto.randomUUID(),
   input:[{type:'text',text}],planningMode:planningRef.current}};
  steering.current.add(queueKey);refreshFollowUps();setSendNotice('');
  try{
   const result=item?await queueRpc({action:'steer',id:item.id,turnId:turn}):await invoke<AgentSteerResult>('agent.rpc',request);
   if(result?.turnId!==turn)throw Error(t('当前回复未确认引导。'));
   if(!item&&mounted.current)drafts.acknowledge(draft);
   if(followUpCurrent()){
    followLatest();
    if(!item)setMessages(previous=>[...previous,{id:request.params.clientUserMessageId,role:'user',text,turnId:turn,
     clientUserMessageId:request.params.clientUserMessageId,justSent:true}]);
    showToast({message:t('引导已发送到当前回复。')});
   }
  }catch(error){
   if(followUpCurrent()){
    const message=t(settledTurns.current.has(turn)?'当前回复已结束，引导结果待核对，消息已保留。':'引导结果待核对，消息已保留。');
    setSendNotice(operationErrorMessage(item?'chat.queue-steer-item':'chat.queue-steer-draft',error,message));
   }
  }finally{
   steering.current.delete(queueKey);
   if(mounted.current)refreshFollowUps();
  }
 }

 async function queueAction(action:AgentQueueAction,operation:OperationId,id=queueKey,existingMessage?:string){
  if(!id||!followUpCurrent()||queueOperations.current.has(id))return;
  queueOperations.current.add(id);refreshFollowUps();
  try{return await queueRpc(action);}
  catch(error){queueError(error,operation,existingMessage);}
  finally{queueOperations.current.delete(id);if(mounted.current)refreshFollowUps();}
 }

 async function removeQueued(item:QueuedMessage,restoreText=false){
  if(!thread||!followUpCurrent()||queueOperations.current.has(item.id))return;
  const operation=item.status==='unconfirmed'?'chat.queue-remove-unconfirmed':'chat.queue-remove';
  if(restoreText){
   if(readingFiles.current.has(drafts.capture().entry))return;
   try{
    const queuedGuide=item.skillFunctionId&&item.skillName?{attachmentId:crypto.randomUUID(),name:item.skillName,functionId:item.skillFunctionId,fromDraft:true as const}:undefined;
    if(queuedGuide&&skill&&skill.functionId!==queuedGuide.functionId){setSendNotice(t('请先处理草稿中的指导，再移回排队消息。'));return;}
    drafts.appendToDraft(provider,thread,item.text,item.files??[],{requireStorage:true,guide:queuedGuide});
    refreshFiles();
   }catch(error){queueError(error,operation);return;}
  }
  const message=restoreText?t('草稿已保留。请核对队列中的原消息。'):undefined;
  const result=await queueAction({action:'remove',id:item.id},operation,item.id,message);
  if(restoreText&&result&&followUpCurrent())setSendNotice(item.attachmentReview?t('对话已变化。请重新选取附件。'):'');
 }
 async function saveQueueEdit(item:QueuedMessage){
  if(!queueEdit||queueEdit.owner!==queueKey||queueEdit.id!==item.id)return;
  const text=queueEdit.text.trim()?queueEdit.text:'';
  if(await queueAction({action:'edit',id:item.id,text},'chat.queue-edit',item.id))setQueueEdit(null);
 }
 async function checkQueuedDelivery(item:QueuedMessage){
  const result=await queueAction({action:'reconcile',id:item.id},'chat.queue-reconcile',item.id);
  if(result&&followUpCurrent())setSendNotice(t(result.turnId?'已在原对话找到此消息的回执。':'未找到可核对的投递回执，消息仍保留。'));
 }

 const queueNotice=queue?.pause==='changed'?t('发送环境已变化，可以把消息移回草稿。'):
  queue?.pause==='unconfirmed'?t('有消息的发送结果待核对，队列已暂停。'):
  queue?.pause==='restored'?t('队列已恢复，核对后可继续发送。'):
  queue?.pause?t('队列已暂停。'):queueFlight?t('正在发送排队消息…'):
  queue?.after?t('等待当前回复完成'):t('等待发送');
 const queueCanResume=!!queue?.pause&&!busy&&!queueFlight&&!queueItems.some(item=>item.status==='unconfirmed')&&followUpControlsReady;
 const draftFiles=drafts.files(),draftHasFiles=draftFiles.length>0,fileImportBusy=readingFiles.current.has(drafts.capture().entry);
 const draftImageMismatch=modelRejectsImages&&draftFiles.some(file=>file.kind==='image');
 const canSteerTextDraft=busy&&provider!=='kimi'&&!skill;
 const supportsDraftSteer=canSteerTextDraft&&!draftHasFiles;
 const queueHint=t(busy&&!turn?'回复开始后可以排队':!supportsDraftSteer?'Enter 排队 · Shift+Enter 换行':
  followUpEnter==='steer'?'Enter 引导 · Ctrl/Cmd+Enter 排队 · Shift+Enter 换行':'Enter 排队 · Ctrl/Cmd+Enter 引导 · Shift+Enter 换行');
 function sendFromComposer(alternate=false){
  if(questionVisible||requestsRef.current.some(isUserInputRequest))return;
  if(!queueComposer){void send();return;}
  const action=alternate?(followUpEnter==='queue'?'steer':'queue'):followUpEnter;
  if(action==='steer'&&canSteerTextDraft&&!drafts.files().length)void steer();
  else void enqueuePrompt();
 }
 function stopWithQueue(){
  const mainPreparing=queueFlight&&!activeSend.current&&!turn;
  if(queueItems.length)void queueAction({action:'pause',stop:mainPreparing},'chat.queue-stop');
  if(!mainPreparing){
   const operation=stopStatus==='unknown'?'chat.retry-stop':composerQuestion?'chat.stop-question':
    activeSend.current?.phase==='submitted'&&!activeSend.current.turnId?'chat.stop-preparing':'chat.stop';
   stopSend(operation);
  }
 }
 const stopTitle=t(stopStatus==='waiting'?'确认提交中':stopStatus==='stopping'?'等待停止确认':stopStatus==='unknown'?'再次请求停止':activeSend.current?.phase==='preparing'?'取消发送准备':'中断 Agent，计算作业继续');
 const pendingReason=t(busy?'等待当前回复完成':'正在恢复会话，请稍后发送。');
 const stopControl=busy||queueFlight?<Button variant="ghost" tooltip={stopTitle} type="button" data-control="danger" className="send agent-stop-action" data-testid="agent-stop" disabled={stopStatus==='waiting'||stopStatus==='stopping'||!activeSend.current&&!turn&&!queueFlight}
  disabledReason={stopStatus==='waiting'||stopStatus==='stopping'?stopTitle:t('正在准备消息…')} aria-label={stopTitle} onClick={stopWithQueue}>
  <Square size={13}/><span>{t(stopStatus==='waiting'?'确认提交中':stopStatus==='stopping'?'等待停止确认':stopStatus==='unknown'?'再次停止':activeSend.current?.phase==='preparing'?'取消准备':'停止')}</span>
 </Button>:null;
 const approvalRequests=requests.filter(request=>!isUserInputRequest(request));
 const proposalVisible=promptProposal&&promptProposal.provider===composerOwner.provider&&promptProposal.threadId===composerOwner.threadId;
 const sendBlockedReason=questionVisible?t('请在输入框上方选择或回答。'):planningPending?t('正在保存流程生成设置…'):pendingDefaults?t('请在输入框下方选择可用的模型和推理强度。'):
  recovery||composerUnbound?t('请先恢复当前对话，输入草稿已保留。'):
  applying||connecting||selectionPending.current||historyHidden?t('正在恢复会话，请稍后发送。'):
  !localApiThread&&(!connected||!models.length)?t('请先连接服务商并选择模型。'):
  terminalSelected&&!terminalReady&&!canAcquireTerminal?t(terminalNotice):undefined;
 const composerProminent=!questionVisible&&(!sendBlockedReason||queueComposer)&&!approvalRequests.length&&!proposalVisible;
 const showToolConnectionNotice=!terminalSelected&&!managedToolState&&(connected||computeResource?.kind!=='ssh-connection')&&
  (tools.status==='blocked'||computeConnected===false&&!managedCompute&&tools.scope!=='terminal-only');
 const toolRepairUsesChooser=computeConnected===false&&!!onConnectCompute;
 return <aside className="agent-panel" style={{width,display:hidden?'none':undefined}}>
  <div className={"agent-top-surface"+(options?" is-expanded":"")}>
   <div className="panel-heading agent-heading">
    <span className="agent-heading-title"><Sparkles size={16} aria-hidden="true"/><span>{threads.find(value=>value.id===thread)?.name||tr('科研助手')}</span></span>
    {!options&&<Tooltip content={optionSummary} className="agent-collapsed-summary"><span data-testid="agent-options-summary">{optionSummary}</span></Tooltip>}
    <div className="agent-header-actions">
     {onCollapse&&<Tooltip asChild content={t('收起助手')}><Button variant="icon" size="sm" tooltip={false}  aria-label={t('收起助手')} onClick={onCollapse}><PanelRightClose size={16}/></Button></Tooltip>}
     <Tooltip asChild content={t('Agent 选项')}><Button variant="icon" size="sm" tooltip={false}  data-testid="agent-options" aria-label={t('Agent 选项')} aria-expanded={options} aria-controls="agent-options-region" onClick={()=>setOptions(!options)}><Settings2 size={16}/></Button></Tooltip>
     {!onNewConversation&&<Button variant="icon" size="sm" data-testid="agent-new-conversation-fallback" aria-label={t('新会话')} onClick={()=>resetConversation()} disabled={busy||connecting||applying} disabledReason={pendingReason}><Plus size={17} aria-hidden="true"/></Button>}
    </div>
   </div>
  <div className="agent-configuration" data-testid="agent-configuration" hidden={!options&&connected&&(managedToolState?!managedToolsBlocked:tools.status!=='blocked')}>
   <div id="agent-options-region" role="region" aria-label={t("Agent 选项")} hidden={!options}>
   <div className="agent-primary">
    <div className="agent-provider"><label>{t("服务商")}<select data-testid="agent-provider" value={provider} disabled={busy||connecting||applying} onChange={e=>void selectProvider(e.target.value as AgentProvider,undefined,true,'chat.provider')}><option value="codex">Codex</option><option value="kimi">Kimi</option><option value="qwen">Qwen</option><option value="deepseek">DeepSeek API</option><option value="compatible">{t('自定义 API')}</option></select></label></div>
   </div>
   {options&&<div className="agent-options-content" id="agent-options-content" role="region" aria-label={t("Agent 选项")}>
    {thread&&<ConversationApprovals key={provider+':'+thread} provider={provider} threadId={thread}/>}
    {connected&&<section className="agent-option-section"><div className="agent-option-heading"><h4>{t('连接与调用状态')}</h4><button className="text-button" disabled={busy||connecting||applying} onClick={openAccounts}>{t('管理账号')}</button></div><div className="provider-account" data-testid="provider-access"><span>{t(modelCall?.status==='passed'&&modelCall.provider===provider&&modelCall.model===model&&modelCall.threadId===thread?'当前模型调用已验证':modelCall?.status==='failed'?'当前模型调用未通过':'当前模型调用尚未验证')}</span>{account?.modelAccess==='passed'&&<small>{t('此服务商曾成功回复')}</small>}<small>{t(account?.account?'账户信息可用':account?.credentialStored?'已保存凭据':'账户信息未返回')}</small><small>{t('会话已连接')}</small></div></section>}
    <section className="agent-option-section">
     <label className="agent-follow-up-preference"><span>{t('回复期间按 Enter')}</span>
      <select data-testid="agent-follow-up-enter-mode" value={followUpEnter} onChange={e=>{
       const action=e.target.value==='steer'?'steer':'queue';
       setFollowUpEnter(action);storePreference(followUpEnterStorageKey,action);
      }}><option value="queue">{t('排队')}</option><option value="steer">{t('引导')}</option></select>
     </label>
    </section>
    <section className="agent-option-section"><h4>{t('上下文设置')}</h4><div className="context-usage">{usage?t("上下文")+" "+(usage.last?.totalTokens?.toLocaleString()||t("未知"))+" / "+(usage.modelContextWindow?.toLocaleString()||t("未知"))+" tokens":t("上下文用量：等待服务回报")}</div>{provider==='codex'?<div className="context-options">
     <label>{t('上下文预算 · tokens')}<input type="number" min={1024} placeholder={t('模型默认')} value={contextWindow} disabled={busy||applying} onChange={e=>setContextWindow(e.target.value)}/></label>
     <label>{t('自动压缩阈值 · tokens')}<input type="number" min={1024} placeholder={t('模型默认')} value={compactLimit} disabled={busy||applying} onChange={e=>setCompactLimit(e.target.value)}/></label>
     <small>{t('预算不会扩大模型本身的最大容量。应用后恢复当前会话，计算作业继续运行。')}</small>
     <Button data-testid="agent-context-apply" disabled={busy||applying} disabledReason={applying?t('应用中…'):pendingReason} loading={applying} onClick={()=>void applyOptions()}>{t('应用上下文设置')}</Button>
    </div>:<p className="muted">{t('此提供方通过协议回报上下文，暂不支持修改预算')}</p>}</section>

    {connected&&<section className="agent-option-section external-session-import"><button className="text-button" data-testid="agent-import-existing" disabled={busy||applying||connecting||importLoading} onClick={()=>importOpen?setImportOpen(false):void importExisting()}>{t(importOpen?'收起会话导入':'导入已有 Agent 会话')}</button>{importOpen&&<div>{importLoading?<small>{t('读取会话目录中…')}</small>:<><small>{t('仅导入选中的会话，不修改外部记录。')}</small><select aria-label={t('选择外部会话导入')} value="" disabled={busy||applying} onChange={e=>{if(e.target.value)void resume(e.target.value,++selectionSeq.current,projectId,false,false,'chat.import-select');}}><option value="">{t('请选择')}</option>{externalThreads.filter(value=>!threads.some(known=>known.id===value.id)).map(value=><option key={value.id} value={value.id}>{value.name||value.preview?.slice(0,48)||value.id.slice(0,12)}</option>)}</select></>}</div>}</section>}
    <section className="agent-option-section"><h4>{t(terminalSelected?'当前计算资源':managedToolState?'托管计算工具':'科学工具连接')}</h4>
     {managedToolState?<div className="agent-tools-status" data-testid="agent-tools-status" data-status={managedToolState.status} data-scope="managed"><span><i className={'flow-dot '+(managedToolState.status==='ready'?'ready':'missing')}/>{t(managedToolState.status==='ready'?'托管计算工具通道已连接':managedToolState.status==='blocked'?'托管计算工具待修复':'托管计算工具待核对')}</span></div>:<div className="agent-tools-status" data-testid="agent-tools-status" data-status={terminalSelected&&!terminalReady?'blocked':tools.status} data-scope={tools.scope}><span><i className={'flow-dot '+((terminalSelected?terminalReady:tools.status==='ready')?'ready':'missing')}/>{t(terminalSelected?!terminalGranted?(workflowResource?'SSH 作业服务待交接':'SSH 终端待交接'):workflowResource?(terminalReady?'SSH 工作流工具已连接':'请重新连接服务商'):(terminalReady?'共享终端可用':'终端工具待连接'):tools.scope==='terminal-only'?'共享终端可用':tools.status==='ready'?'科学工具通道已连接':tools.status==='blocked'?'科学工具未就绪':'科学工具待连接')}</span>{tools.status==='blocked'&&<small>{t(tools.message||'')}</small>}</div>}
    </section>
    {managedToolState&&tools.workflowBound&&<section className="agent-option-section"><h4>{t('原流程作业服务')}</h4><div className="agent-tools-status" data-testid="agent-workflow-tools-status" data-status={tools.status} data-scope={tools.scope}><span><i className={'flow-dot '+(tools.status==='ready'?'ready':'missing')}/>{t(tools.scope==='definition-only'?'受限科学工具已连接':tools.scope!=='terminal-only'&&tools.status==='ready'?'流程工具已连接':'流程工具待核对')}</span>{tools.message&&<small>{t(tools.message)}</small>}{tools.status==='blocked'&&computeConnected===false&&onReviewWorker&&<button className="text-button" disabled={busy||connecting||applying} onClick={()=>void Promise.resolve().then(onReviewWorker).catch(error=>onError(markOperationError('chat.restore-worker',error)))}>{t('恢复原作业服务')}</button>}</div></section>}
   </div>}
   </div>
    {!connected&&<Button variant={!composerProminent&&!needsAuth&&!historyHidden&&!recovery?'primary':'secondary'} className="wide" data-testid="agent-connect" onClick={()=>void connect(false,selectionSeq.current,true,threadRef.current,'chat.connect')}
     disabled={connecting||applying||busy||historyHidden} disabledReason={connecting?t('正在连接服务商')+' · '+providerLabel:pendingReason}>{connecting?<LoadingState inline label={t('正在连接服务商')+' · '+providerLabel}/>:<><Sparkles size={15} aria-hidden="true"/>{t("连接")} {providerLabel}</>}</Button>}
   {terminalSelected&&!terminalReady&&!canAcquireTerminal&&(connected||computeResource.kind==='ssh-terminal')?
    <Notice compact severity="warning" className="agent-tool-alert" data-testid="agent-ssh-resource-notice">
     {t(terminalNotice)}
     {terminalGranted&&computeResource.status==='selected'&&computeResource.alive===true&&connected&&<Button variant="ghost" size="sm" className="text-button" data-testid="agent-ssh-reconnect" disabled={busy||connecting||applying} disabledReason={pendingReason} onClick={()=>void connect(false,selectionSeq.current,false,threadRef.current,'chat.reconnect')}>{t('重新连接服务商')}</Button>}
    </Notice>:
    showToolConnectionNotice&&
    <Notice compact severity="warning" className="agent-tool-alert">
     {t(tools.status==='blocked'?'科学工具未就绪':'科学工具待连接')}
     {(!toolRepairUsesChooser||showComputeConnectionAction)&&<Button size="sm" data-testid="agent-tool-repair" disabled={busy||connecting} disabledReason={pendingReason}
      onClick={()=>{if(toolRepairUsesChooser)void Promise.resolve().then(onConnectCompute).catch(error=>onError(markOperationError('chat.connect-worker',error)));else void connect(true,selectionSeq.current,false,threadRef.current,'chat.repair-tools');}}>{t(toolRepairUsesChooser?'连接计算资源':'修复工具连接')}</Button>}
    </Notice>}
   {managedToolsBlocked&&<Notice compact severity="warning" className="agent-tool-alert" data-testid="agent-managed-tools-notice">
    {t(managedToolState.message||'托管计算工具待修复')}
    <Button variant="ghost" size="sm" className="text-button" data-testid="agent-managed-tools-repair" disabled={busy||connecting||applying} disabledReason={pendingReason} onClick={()=>void connect('managed',selectionSeq.current,false,threadRef.current,'chat.repair-tools')}>{t('修复工具连接')}</Button>
   </Notice>}
  </div>
  {connected&&(tools.inventoryWarning||tools.warning&&(!managedToolState||tools.workflowBound))&&<Notice severity="warning" className="agent-tool-alert" data-testid="agent-tools-warning">{t(tools.inventoryWarning||tools.message||'工具清单待核对，可继续讨论并由 Agent 协助配置环境。')}</Notice>}
  {!hidden&&connected&&versionNotice&&versionNotice.provider===provider&&<Notice severity="warning" className="codex-version-notice" data-testid="codex-version-warning" action={<button className="text-button" aria-label={t('关闭版本提示')} onClick={()=>setVersionNotice(null)}>{t('关闭')}</button>}>
   <strong>{t(provider==='codex'?'Codex CLI 版本不同，仍可继续使用。':'CLI 版本与参考版本不同，仍可继续使用。')}</strong><small>{versionNotice.installedVersion} · {t('参考版本')} {versionNotice.baselineVersion}</small>
  </Notice>}
  </div>
  {recovery&&<Notice className="agent-recovery" severity={recovery.error?'error':'warning'} data-testid="conversation-recovery"><strong>{t('对话连接需要恢复')}</strong><p>{t('旧聊天历史目前无法读取。可为同一流程建立新的空白对话连接，本地流程和作业记录保留。')}</p><Button  disabled={applying||connecting||!connected} onClick={()=>void resume(recovery.threadId,++selectionSeq.current,projectId,true,false,'chat.history-rebuild')}>{t('重新建立对话连接')}</Button>{recovery.error&&<p>{recovery.error}</p>}</Notice>}
  {localApiThread&&!connected&&!historyHidden&&!busy&&<Notice severity="info" className="agent-history-state" data-testid="agent-local-history">{t('正在查看本地历史。发送时会核对原 API 配置。')}</Notice>}
  <ConversationTurnActivity activity={activity?.provider===provider&&activity.threadId===thread?activity:undefined}
   notice={attentionTarget?.provider===provider&&attentionTarget.threadId===thread?attentionTarget:undefined}
   scroll={scroll} rendered={messages}
   ownerCurrent={()=>!hidden&&!historyHidden&&localCurrent()&&threadRef.current===thread&&providerRef.current===provider}
   onJump={()=>{followScroll.current=false;setFollowing(false);saveReadingPosition();}}/>
  {historyEnabled&&historyConversationId&&!historyHidden&&<ConversationHistoryToolbar key={historyConversationId} conversationId={historyConversationId} source={historyPage?.conversation.source} onOpen={openHistoryLocation}/>}
  <div className="conversation-transcript">
   {!hidden&&!historyHidden&&<ConversationOutline key={JSON.stringify([provider,thread])} conversationId={historyEnabled?historyConversationId:null}
    messages={messages} scroll={scroll} onJump={stopForOutlineJump}
    onLocate={turnId=>{if(historyConversationId)setHistoryJump({conversationId:historyConversationId,turnId,nonce:crypto.randomUUID(),align:'start'});}}/>}
   <div className="chat-scroll" ref={scroll} role="log" tabIndex={-1} onWheel={noteWheel} onPointerDown={()=>{wheelEnd.current=null;}} onScroll={observeScroll}>
    {!historyHidden&&historyPage?.before&&<OlderConversationPage loading={paging==='older'} disabled={!!paging} onLoad={()=>void loadHistoryPage('older',undefined,'chat.history-older')}/>}
    {!historyHidden&&!busy&&!messages.length&&!requests.length&&<div className="agent-welcome">
     <div className="prompt-hints" role="group" aria-label={t('对话示例')}>
      {['检查我的计算环境','帮我设计一个 pyGAS bias','分析选中任务的运行日志'].map(example=><button data-control="row" key={example} onClick={()=>{
       const text=tr(example),fillDraft=!drafts.text()||drafts.text()===text;
       proposePrompt(text);
       if(fillDraft)composerInput.current?.focus();
      }}><span>{tr(example)}</span><PencilLine size={14} aria-hidden="true"/></button>)}
     </div>
    </div>}
   {historyHidden&&(historyLoad?.status==='failed'?
    <ErrorState className="agent-history-state" data-testid="agent-history-state"
     title={t('此会话暂时无法读取')} retained={t('输入草稿已保留。')} detailsTestId="agent-history-error-details" detailsSummary={t('查看错误详情')}
     details={historyLoad.error&&<pre>{historyLoad.error}</pre>}
     action={<Button variant="primary" data-testid="agent-history-retry" disabled={busy||applying||connecting} disabledReason={pendingReason} onClick={()=>void retryHistory()}>{t('重新读取会话')}</Button>}/>:
    <LoadingState className="agent-history-state" data-testid="agent-history-state" label={t('正在读取所选会话…')}/>)}
   {!historyHidden&&<ConversationMessages conversationId={historyEnabled?historyConversationId:null} messages={messages} language={t('你')} actions={messageActions.current!} disabled={busy||connecting||applying} canOriginalRun={!!onOpenOriginalRun} canCluster={!!onOpenCluster} canCompute={!!(onReviewWorkerUpdate||onReviewWorker||onConnectCompute)} toolGroupOpen={toolGroupOpen} onToolGroupToggle={(key,open)=>setToolGroupOpen(previous=>previous[key]===open?previous:{...previous,[key]:open})}/>}
   {!historyHidden&&approvalRequests.map((r,index)=>{const scope=requestScope(r),pending=responding.has(scope);
    const meta=r.params?._meta,isHighRisk=meta?.risk_level==='high';
    const approvalVariant=isHighRisk?'danger':index===0&&!composerQuestion&&!missingRequest?'primary':'secondary';
    const toolArguments=r.method==='mcpServer/elicitation/request'?elicitationToolArguments(r.params):null;
    const targetPath=typeof meta?.resolved_target==='string'?meta.resolved_target:'';
    const boundaryReason=typeof meta?.boundary_reason==='string'?meta.boundary_reason:'';
    const impactText=typeof meta?.impact==='string'?meta.impact:'';
    return <div key={scope} className={isHighRisk?'approval approval-high-risk':'approval'} role="alert" data-testid="agent-question-request" data-risk-level={isHighRisk?'high':'normal'} data-request-id={String(r.id)} data-request-turn-id={r.params?.turnId} aria-busy={pending}><div>{isHighRisk?<ShieldAlert size={15}/>:<Shield size={15}/>}{tr(isHighRisk?'高危操作审批':'需要你的决定')}</div><p>{r.params?.reason||r.params?.message||r.method}</p>{r.params?.command&&<pre>{r.params.command}</pre>}
    {isHighRisk&&(targetPath||boundaryReason||impactText)&&<dl className="approval-risk-meta" data-testid="approval-risk-meta">
     {targetPath&&<><dt>{t('目标路径')}</dt><dd>{targetPath}</dd></>}
     {boundaryReason&&<><dt>{t('触发原因')}</dt><dd>{boundaryReason}</dd></>}
     {impactText&&<><dt>{t('影响范围')}</dt><dd>{impactText}</dd></>}
    </dl>}
    {toolArguments&&<div className="approval-tool-input"><strong>{t('本次调用参数')}</strong><pre data-testid="approval-tool-input">{toolArguments}</pre></div>}
     {r.method==='studio/question'?<div className="button-row">{r.params.questionOptions?.map((o:any)=><Button  disabled={pending} key={o.optionId} onClick={()=>void respond(r,{optionId:o.optionId},'chat.approval-input')}>{o.name}</Button>)}<Button  disabled={pending} onClick={()=>void respond(r,{},'chat.approval-input')}>{t('取消')}</Button></div>:
      r.method==='mcpServer/elicitation/request'?<>{elicitationHasEditableInput(r.params)&&<textarea data-testid="agent-approval-arguments" aria-label={t('审批参数')} placeholder="JSON content" disabled={pending} value={answer(r,'elicitation')||'{}'} onChange={e=>editAnswer(r,'elicitation',e.target.value)}/>}<div className="button-row"><Button variant={approvalVariant} disabled={pending} loading={pending} disabledReason={t('正在处理…')} onClick={()=>{try{void respond(r,{action:'accept',content:JSON.parse(answer(r,'elicitation')||'{}')},'chat.approval-elicitation');}catch(e){onError(markOperationError('chat.approval-elicitation',e));}}}>{tr(isHighRisk?'确认执行高危操作':'接受')}</Button><Button disabled={pending} disabledReason={t('正在处理…')} onClick={()=>void respond(r,{action:'decline',content:null},'chat.approval-elicitation')}>{tr("拒绝")}</Button></div></>:
      r.method==='item/permissions/requestApproval'?<><pre>{JSON.stringify(r.params?.permissions,null,2)}</pre><div className="button-row"><Button variant={approvalVariant} disabled={pending} loading={pending} disabledReason={t('正在处理…')} onClick={()=>void respond(r,{permissions:r.params?.permissions,scope:"turn"},'chat.approval-permissions')}>{tr("本轮允许所示权限")}</Button><Button disabled={pending} disabledReason={t('正在处理…')} onClick={()=>void respond(r,{permissions:{},scope:"turn"},'chat.approval-permissions')}>{tr("拒绝权限请求")}</Button></div></>:
      ['item/commandExecution/requestApproval','item/fileChange/requestApproval','execCommandApproval','applyPatchApproval'].includes(r.method)?<div className="button-row"><Button variant={approvalVariant} disabled={pending} loading={pending} disabledReason={t('正在处理…')} onClick={()=>void respond(r,{decision:'accept'},'chat.approval-decision')}>{tr("允许一次")}</Button><Button disabled={pending} disabledReason={t('正在处理…')} onClick={()=>void respond(r,{decision:'acceptForSession'},'chat.approval-decision')}>{tr("会话内允许")}</Button><Button disabled={pending} disabledReason={t('正在处理…')} onClick={()=>void respond(r,{decision:'decline'},'chat.approval-decision')}>{tr("拒绝")}</Button></div>:
      <div className="button-row"><Button  disabled={pending} onClick={()=>void respond(r,{decision:'decline'},'chat.approval-decision')}>{tr("拒绝")}</Button></div>}
   </div>;})}
   {questionVisible&&<div className="agent-question-reminder" role="status" data-testid="agent-question-reminder">
    {t('需要你的决定')} · {t('请在输入框上方选择或回答。')}
   </div>}
   {busy&&(!composerQuestions.length||stopStatus)&&(stopStatus==='unknown'?
    <div className="thinking" data-testid="agent-work-state" role="status">{t('停止结果待确认')}</div>:
    <LoadingState className="thinking" data-testid="agent-work-state" inline label={t(stopStatus==='waiting'?'正在确认提交，随后停止…':stopStatus==='stopping'?'等待服务确认停止…':retrying?.threadId===thread?'正在重新连接模型服务…':activeSend.current?.phase==='preparing'?'正在准备消息…':'Agent 正在工作')}/>)}
  </div>
  </div>
  {!hidden&&!historyHidden&&!composerUnbound&&<MessageSelectionMenu key={JSON.stringify([provider,thread,sessionSelection?.nonce])} transcriptRef={scroll} onAdd={addSelectionToConversation}/>}
  {!historyHidden&&(onOlderHistoryPage||!following&&(messages.length>0||requests.length>0))&&<div className="agent-new-messages">
    {onOlderHistoryPage&&latestHistoryError&&<span role="alert">{latestHistoryError}</span>}
   <Button ref={historyBottomButton} type="button" data-testid="agent-new-messages" loading={paging==='latest'} disabled={!!paging&&paging!=='latest'}
     onClick={()=>{if(onOlderHistoryPage)void loadHistoryPage('latest',undefined,latestHistoryError?'chat.history-latest':'chat.history-return-latest');else{focusHistoryLog();followLatest();}}}>
     {t(onOlderHistoryPage?paging==='latest'?'正在读取最新记录…':latestHistoryError?'重试读取最新记录':'回到最新记录':hasNewMessages?'有新消息 · 回到底部':'回到底部')}
   </Button>
  </div>}
  {autoSkillStatus&&autoSkillStatus.threadId===thread&&autoSkillStatus.provider===provider&&<Disclosure className="agent-auto-skills" summary={<>{t(autoSkillStatus.status==='passed'?'本轮已载入任务指导':autoSkillStatus.status==='already_loaded'?'当前会话已有相同指导':autoSkillStatus.status==='permission_required'?'需要公开指导共享许可':autoSkillStatus.status==='prepared'?'指导已准备，等待服务接受':autoSkillStatus.status==='failed'?'指导发送未通过':autoSkillStatus.status==='unknown'?'指导接收状态未知':autoSkillStatus.status==='not_run'?'本轮未载入任务指导':'任务指导暂不可用')} · {(autoSkillStatus.names||[]).length}</>}>{(autoSkillStatus.names||[]).map((name:string)=><div key={name}>{name}</div>)}{autoSkillStatus.source&&<p>{autoSkillStatus.source}</p>}{autoSkillStatus.attachments?.map((a:any)=><p className="skill-loaded-file" key={a.name+a.sha256}>{a.name}<small>SHA256 · {a.sha256} · {a.bytes} bytes</small></p>)}{autoSkillStatus.message&&<p>{autoSkillStatus.message}</p>}</Disclosure>}
  {needsAuth&&<Notice className="account-login-guidance" severity="warning" data-testid="agent-login-required"><p>{t(ACCOUNT_GUIDANCE)}</p><Button  onClick={openAccounts}>{t('打开账号与 API')}</Button></Notice>}
  {pendingDefaults&&defaultsReview&&nativeDefaults&&<Notice compact severity="warning" className="account-login-guidance" data-testid="codex-model-defaults-review">
   <p>{t(defaultsReview==='model'?'当前账号的模型目录未列出本机默认模型。':'当前模型未列出本机默认推理强度。')} <strong>{defaultsReview==='model'?nativeDefaults.model:nativeDefaults.effort}</strong></p>
   <p>{t('请在输入框下方选择可用的模型和推理强度。')}</p>
  </Notice>}
  {sessionSelection?.pending&&sessionSelection.error&&<Notice compact severity="error" className="agent-selection-error" action={<Button onClick={()=>onNewConversation?.()}>{t("重试")}</Button>}>{sessionSelection.error}</Notice>}
  {connected&&composerUnbound&&!historyLoad&&!recovery&&!applying&&!connecting&&!sessionSelection?.pending&&<Notice compact className="agent-send-recovery" data-testid="agent-draft-unbound"
    action={composerOwner.provider===provider&&composerOwner.threadId&&<Button data-testid="agent-restore-draft" disabled={busy} disabledReason={pendingReason} onClick={()=>void resume(composerOwner.threadId!,++selectionSeq.current,projectId,false,false,'chat.history-restore-draft')}>{t('恢复当前对话')}</Button>}>
   {t('当前对话尚未恢复，输入草稿已保留。')}
  </Notice>}
  {promptProposal&&promptProposal.provider===composerOwner.provider&&promptProposal.threadId===composerOwner.threadId&&<section className="agent-prompt-proposal" data-testid="agent-prompt-proposal" role="region" aria-label={t('处理新的讨论内容')}><strong>{t('已有未发送草稿，请选择如何加入新内容。')}</strong><Disclosure open={promptProposal.text.length<=280} data-testid="agent-prompt-preview" summary={<>{t('查看待加入内容')}</>}><pre tabIndex={0}>{promptProposal.text}</pre></Disclosure><div className="button-row"><Button variant="primary"  data-testid="agent-prompt-append" onClick={()=>resolvePromptProposal('append')}>{t('追加到草稿')}</Button><Button  data-testid="agent-prompt-replace" onClick={()=>resolvePromptProposal('replace')}>{t('替换草稿')}</Button><Button  data-testid="agent-prompt-cancel" onClick={()=>resolvePromptProposal('cancel')}>{t('保留原稿')}</Button></div></section>}
  <ComposerNotice visible={!composerUnbound} handle={sendNotice}/>
  {!historyHidden&&queueItems.length>0&&<section className="agent-follow-up-queue" data-testid="agent-follow-up-queue" aria-label={t('待发送消息')}>
   <header><strong>{t('待发送消息')} · {queueItems.length}</strong><small role="status">{queueNotice}</small>
     {queueCanResume&&<button className="text-button" type="button" data-testid="agent-resume-queue" onClick={()=>void queueAction({action:'resume'},'chat.queue-resume')}>{t('继续发送队列')}</button>}
   </header>
   <ul>{queueItems.map((item,index)=>{
    const editing=item.status==='queued'&&queueEdit?.owner===queueKey&&queueEdit.id===item.id?queueEdit:null;
    const locked=item.status==='preparing'||item.status==='submitting'||queueOperations.current.has(item.id);
    return <li key={item.id} data-testid="agent-queued-message" data-status={item.status}>
     {editing?<textarea autoFocus className="agent-queued-editor" data-testid="agent-queued-editor" aria-label={t('编辑排队消息')}
      value={editing.text} onChange={event=>setQueueEdit({...editing,text:event.target.value})}/>:
      item.text&&<Tooltip asChild content={item.text}><div className="agent-queued-text" tabIndex={0}>{item.text}</div></Tooltip>}
     {item.skillName&&<small className="agent-queued-attachment">{item.skillName}</small>}
     {item.files?.map(file=><small className="agent-queued-attachment" key={file.id}>{file.name}</small>)}
     {item.status==='unconfirmed'&&<small className="agent-queued-attachment">{t('发送结果待核对')}</small>}
     {item.attachmentReview&&<small className="agent-queued-attachment">{t('对话已变化。请重新选取附件。')}</small>}
     <div className="agent-queue-actions">
      {editing?<><button type="button" className="text-button" data-testid="agent-queued-save" disabled={locked||!editing.text.trim()&&!item.files?.length} onClick={()=>void saveQueueEdit(item)}>{t('保存')}</button>
       <button type="button" className="text-button" onClick={()=>setQueueEdit(null)}>{t('取消')}</button></>:<>
       {canSteer&&item.status==='queued'&&item.steerable&&<button type="button" className="text-button" data-testid="agent-queued-steer" disabled={locked} onClick={()=>void steer(item)}>{t('引导当前回复')}</button>}
       {item.status==='queued'&&<>
        <Button variant="icon" size="sm" type="button" className="text-button queue-icon" aria-label={t('编辑排队消息')} data-testid="agent-queued-edit" disabled={locked} disabledReason={t('正在处理…')} onClick={()=>queueKey&&setQueueEdit({owner:queueKey,id:item.id,text:item.text})}><PencilLine size={14} aria-hidden="true"/></Button>
         {queueItems[index-1]?.status==='queued'&&<Button variant="icon" size="sm" type="button" className="text-button queue-icon" aria-label={t('上移')} data-testid="agent-queued-up" disabled={locked} disabledReason={t('正在处理…')} onClick={()=>void queueAction({action:'move',id:item.id,direction:'up'},'chat.queue-move',item.id)}><ChevronUp size={15} aria-hidden="true"/></Button>}
         {queueItems[index+1]?.status==='queued'&&<Button variant="icon" size="sm" type="button" className="text-button queue-icon" aria-label={t('下移')} data-testid="agent-queued-down" disabled={locked} disabledReason={t('正在处理…')} onClick={()=>void queueAction({action:'move',id:item.id,direction:'down'},'chat.queue-move',item.id)}><ChevronDown size={15} aria-hidden="true"/></Button>}
       </>}
       {item.status==='unconfirmed'&&<button type="button" className="text-button" data-testid="agent-queued-reconcile" disabled={locked} onClick={()=>void checkQueuedDelivery(item)}>{t('核对原回执')}</button>}
       <button type="button" className="text-button" data-testid="agent-queued-to-draft" disabled={locked||fileImportBusy} onClick={()=>void removeQueued(item,true)}>{t('移回草稿')}</button>
       <Button variant="icon" size="sm" type="button" className="text-button queue-icon" aria-label={t('取消排队')} data-testid="agent-queued-remove" disabled={locked} disabledReason={t('正在处理…')} onClick={()=>void removeQueued(item)}><X size={14} aria-hidden="true"/></Button>
      </>}
     </div>
    </li>;
   })}</ul>
  </section>}
  {terminalPlanning&&<Notice compact className="agent-tool-alert" data-testid="agent-planning-terminal-notice">
   {t('已开启生成计算流程。可以先保存草稿；核对计算输入和运行需要相应的作业服务。')}
    {onConnectCompute&&showComputeConnectionAction&&!(showToolConnectionNotice&&toolRepairUsesChooser)&&<Button size="sm" data-testid="agent-planning-connect-worker" disabled={busy||connecting||applying} disabledReason={pendingReason} onClick={()=>void Promise.resolve().then(onConnectCompute).catch(error=>onError(markOperationError('chat.connect-worker',error)))}>{t('连接计算资源')}</Button>}
  </Notice>}

  {!historyHidden&&onReviewResourceTool&&<div className="agent-tool-alert"><Button type="button"  data-testid="agent-resource-tool-review" data-guide-target="resource-tool-review" onClick={onReviewResourceTool}>{t('核对准备好的工具配置')}</Button></div>}
  <div className="composer" onDragOver={event=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();}} onDrop={event=>{
   if(event.dataTransfer.files.length){event.preventDefault();if(!composerQuestion&&!missingRequest)void importFiles(Array.from(event.dataTransfer.files));}
  }} data-state={questionVisible?'question':undefined}>
   {!historyHidden&&thread&&<TerminalWorkspaceApproval key={`${provider}:${thread}:${computeResource?.selectionId}`} provider={provider} threadId={thread} active={!hidden} selection={computeResource?.selectionId}
    isCurrent={()=>!sessionPendingRef.current&&!selectionPending.current&&providerRef.current===provider&&threadRef.current===thread&&resourceRef.current?.selectionId===computeResource?.selectionId}/>}
   {stagedDiagnostic&&<Disclosure className="composer-diagnostic-tag" data-testid="composer-diagnostic-tag" summary={<>{t('已附诊断证据')} · <code>{stagedDiagnostic.diagnosticId}</code></>}>{stagedDiagnostic.operationRef&&<small>{stagedDiagnostic.operationRef}</small>}<p>{stagedDiagnostic.summary}</p><Button type="button" size="sm" data-testid="composer-diagnostic-remove" onClick={()=>setStagedDiagnostic(null)}>{t('移除诊断附件')}</Button></Disclosure>}
   <Composer drafts={drafts} inputRef={composerInput} working={applying||connecting} onEdit={updatePrompt} onSend={sendFromComposer}
    question={composerQuestion&&questionDraft?<div className="agent-composer-questions">
    <ComposerQuestion key={requestScope(composerQuestion)} request={composerQuestion} questions={composerQuestionItems(composerQuestion)} progress={questionDraft.progress}
     pending={questionDraft.pending||stopStatus==='waiting'||stopStatus==='stopping'} active={!hidden}
      onDismiss={composerQuestion.provider==='kimi'&&composerQuestion.params?.canDismiss===true?()=>void respond(composerQuestion,{action:'cancel'},'chat.question'):undefined}
     stopControl={stopControl}
     onChange={(index,update)=>changeQuestion(composerQuestion,index,update)}
     onSubmit={(index,update)=>changeQuestion(composerQuestion,index,update||((current)=>current),true)}/>
   </div>:questionVisible&&missingRequest&&missingTool?<div className="agent-composer-questions" data-testid="agent-missing-tool-question">
    <ComposerQuestion key={missingTool.id} request={missingRequest} questions={composerQuestionItems(missingRequest)} progress={missingToolProgress?.id===missingTool.id?missingToolProgress.value:initialQuestionProgress} active={!hidden} pending={false} stopControl={stopControl}
     onChange={(_index,update)=>setMissingToolProgress(current=>({id:missingTool.id,value:update(current?.id===missingTool.id?current.value:initialQuestionProgress)}))}
     onSubmit={(_index,update)=>{
      if(!update||!localCurrent()||missingToolRef.current?.id!==missingTool.id||answeredMissingTool.current===missingTool.id)return;
      const answer=update(initialQuestionProgress).answers.action;
      if(answer?.kind==='choice'){answeredMissingTool.current=missingTool.id;missingTool.onAnswer(answer.value===setupToolLabel?'setup':'later');}
     }}/>
   </div>:null}
    sendDisabledReason={sendBlockedReason} prominent={composerProminent}
    skillName={skill?.name} onClearSkill={()=>{if(draftGuide)drafts.setGuide(undefined);if(selectedSkill)attachmentClearRef.current?.();}}
    attachments={{pickDisabled:historyHidden||composerUnbound,busy:fileImportBusy,imageMismatch:draftImageMismatch,
     onImport:files=>void importFiles(files),onPreview:showFile,onRemove:id=>{drafts.removeFile(id);refreshFiles();}}}
    followUp={queueComposer?{hint:queueHint,queueAllowed,onQueue:()=>void enqueuePrompt(),stopControl:questionVisible?null:stopControl,
     steer:provider!=='kimi'&&busy?{allowed:!fileImportBusy&&canSteer&&supportsDraftSteer,busy:steering.current.has(queueKey??''),
      title:t(draftHasFiles?'带文件的消息将在下一轮发送':skill?'带技能的消息将在下一轮发送':'将文字发送到当前回复'),onSteer:()=>void steer()}:undefined}:undefined}
    approvalControl={approvalControl}
    planningControl={<Tooltip asChild content={t(workflowId&&!planningMode?'此对话已绑定流程，可直接用自然语言调整':'生成可编辑的计算流程草稿，不会提交作业')}>
     <label className="composer-plan-toggle" data-active={planningMode||undefined}>
      <input data-testid="agent-planning-mode" aria-label={t('生成计算流程')} type="checkbox" checked={planningMode}
       disabled={busy||connecting||applying||historyHidden||planningPending} onChange={e=>onPlanningModeChange(e.target.checked)}/>
      <ListTree size={16} aria-hidden="true"/><span>{t('生成计算流程')}</span>
     </label>
    </Tooltip>}
    workflowControl={workflowId&&workflowId!==visibleWorkflowId&&<Button variant="icon" size="sm" data-testid="agent-current-workflow" aria-label={t('打开当前流程')}
     disabled={busy||applying} onClick={()=>openTaskRef.current?.(workflowId)}><GitBranch size={15} aria-hidden="true"/></Button>}
    modelControl={connected&&<ComposerModelMenu key={JSON.stringify([provider,thread,sessionSelection?.nonce])}
     models={models.map(entry=>({...entry,disabled:!!thread&&!!currentModel?.profileId&&entry.profileId!==currentModel.profileId}))}
     model={model} effort={effort} disabled={busy||applying||connecting||historyHidden} disabledReason={pendingReason}
     onSelect={(value,level)=>void selectModel(value,level)}/>}
   />
  </div>
  {filePreview&&filePreview.scope===JSON.stringify(drafts.attachmentOwner())&&<ChatFilePreview value={filePreview.value} close={()=>setFilePreview(null)}/>}
  {login&&<ProviderLogin provider={provider} onClose={()=>setLogin(false)} onConfigured={()=>{setLogin(false);void connect();}} onError={onError}/>}
 </aside>;
}
