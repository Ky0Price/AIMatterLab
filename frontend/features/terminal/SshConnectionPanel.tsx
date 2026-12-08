import {EmptyState,LoadingState} from '../../ui/States';
import Disclosure from '../../ui/Disclosure';
import Button from '../../ui/Button';
import TerminalTabs,{type TerminalTab} from './TerminalTabs';
import {connectionHasTerminal,hasAuthTerminal,managedTerminalKey,nextTerminalKey,shellForConnection,shellInScope} from './terminal-tabs.mjs';
import type {TerminalSurface} from './SharedTerminalPanel';
import Notice from '../../ui/Notice';
import {useEffect,useRef,useState,type FocusEvent,type KeyboardEvent} from 'react';
import {Check,Ellipsis,RefreshCw,Server,Settings2,TriangleAlert} from 'lucide-react';
import {useManagedResources} from '../compute/useManagedResources';
import {Terminal} from '@xterm/xterm';
import {createHumanInputWriter} from './human-input.mjs';
import {FitAddon} from '@xterm/addon-fit';
import {readTerminalAppearance} from './terminal-appearance';
import {serviceErrorMessage,serviceIdentityUnconfirmed,servicePhaseMessage,serviceRejectedCode,serviceTransfer} from './ssh-service-presentation';
import {invoke} from '../../api/studio';
import {markOperationError,operationErrorReference,type OperationId} from '../../api/operation-diagnostics';
import {managedSshServices} from '../../api/compute-resources';
import {t} from '../../ui/i18n';
import {useConfirm} from '../../ui/ConfirmDialog';
import {useToast} from '../../ui/Toast';
import type {PublishedSshResource} from '../../../contracts/dto/managed-compute';
import type {UpdateState} from '../../../contracts/dto/update';
import {operationErrorMessage} from '../../api/operation-diagnostics';
import type {ComputeResourceState,ManagedSshServiceStatus,ResourceWorkspaceReference,SharedTerminalResizeRequest} from '../../../contracts/dto/compute';
import type {AgentProvider,Conversation} from '../../../contracts/dto/agent';
import {verifiedSshConnection,verifiedSshService,sshConnectionCode,sshConnectionMessage,workspaceReceiptPending,workspaceRecoveryCode,sshActionLabel,sshStateLabel,type SshConnectionState,type IndependentSshService} from '../compute/ssh-connection-types';
import ResourceWorkspaceReview,{migrationActivationMessage,previewResourceWorkspace,sameWorkspaceTarget,workspaceFailureMessage,type ServiceRecovery,type WorkspacePreview} from '../compute/ResourceWorkspaceReview';
import {retryableUpdateReview,useServiceUpdateReview} from '../compute/useServiceUpdateReview';
import type {ServiceUpdateReview} from '../../../contracts/dto/compute';

type Shell={sessionId:string;serviceGrantPending?:boolean;conversationName?:string;humanInputSequence?:number;outputWait?:boolean;awaitingConversation?:boolean;conversationTerminal?:boolean;currentConversation?:boolean;connectionId?:string;resource?:{kind:string;connectionId?:string;profileId?:string;profileVersion?:number};name:string;owner:'human'|'agent';ownerEpoch:number;alive:boolean|null;expired?:boolean;output?:string;cursor?:number;dropped?:boolean};
type PendingAction='workspace'|'publish'|'terminal';
export type SshEnvironmentHelpTarget={id:string;version:number;name:string;connectionId?:string};
export type HandoffLessonStage='ssh-login'|'ssh-workspace'|'ssh-service-observe';
type Props={resourceScope?:string;activeResource?:ComputeResourceState|null;visible:boolean;request:{nonce:string;profileId?:string;version?:number;profileName?:string;connectionId?:string;sessionId?:string;exact?:true;tabSession?:true;reviewWorkspace?:'handoff'|'change';reviewServiceVersion?:true;operationId?:OperationId};canShare:boolean;provider?:AgentProvider;onError:(error:unknown)=>void;onConversationPrepared?:(conversation:Conversation)=>void;onResourceChange?:(state:ComputeResourceState,label?:string)=>void;onConfigureSsh?:(ref?:{profileId:string;profileVersion:number;section?:"service"|"environment"},connectionId?:string,sessionId?:string)=>void;onServiceEnvironmentHelp?:(target:SshEnvironmentHelpTarget)=>void;onHandoffLesson?:(stage:HandoffLessonStage,target:SshEnvironmentHelpTarget)=>void;onUseForWorkflow?:(ref:ResourceWorkspaceReference)=>Promise<unknown>;onPlainSsh?:()=>void;viewId?:string;onSurface?:(id:string,surface:TerminalSurface)=>void;onConnectionClosed?:(view:string,connectionId:string)=>void};
type ChannelInput={pending:Promise<void>;locked:boolean;observationEpoch:number};
type LoginState={status:'waiting_authentication'|'checking'|'complete'|'failed';phase?:'waiting_authentication'|'checking_authentication'|'opening_shell';code?:string};
type LoginResult={connection:SshConnectionState;shell?:Shell;login?:LoginState};
type LoginAttempt={completing:boolean;requiresContinue:boolean;completionResult:number};
type LoginFlow={requestId:string;connectionId:string;awaitingOpen?:boolean;handoffScope?:string;attempt:LoginAttempt;observing:boolean;canCheck:boolean;finished:boolean;restoreShell:boolean;automaticSuspended?:boolean;restoredAuthenticated?:boolean;originalShellId?:string;shellChosen?:boolean};
type InventoryRefresh={ticket:number;read:number;id:string;scope:string;owner?:AgentProvider;pending:boolean;servicePending:boolean};
type Diagnostic={code:string;action:string;message:string;connectionId:string;requestId:string;workflowScope?:string;reference?:string};
const workflowAction='compute.managed.useForWorkflow';
type ShellReadIdentity={connectionId:string;sessionId:string;ownerEpoch:number};
type ShellReadDiagnostic=ShellReadIdentity&{code:string;message:string};
type GeometryDiagnostic={connectionId:string;sessionId?:string;ownerEpoch?:number;code:string};
type ObservedService=IndependentSshService&ManagedSshServiceStatus;
async function sshInvoke<T=unknown>(method:string,data?:unknown):Promise<T>{try{return await invoke<T>(method,data);}catch(error){const code=sshConnectionCode(error)||'terminal_operation_failed';throw Object.assign(new Error(sshConnectionMessage({code})),{code,action:method});}}

function newLoginFlow(requestId:string):LoginFlow{
 return {requestId,connectionId:'',attempt:{completing:false,requiresContinue:false,completionResult:0},observing:false,canCheck:true,finished:false,restoreShell:false};
}

function sameTerminalRequest(a:Props['request'],b:Props['request']){
 return a.nonce===b.nonce&&a.profileId===b.profileId&&a.version===b.version&&a.connectionId===b.connectionId&&a.sessionId===b.sessionId&&a.exact===b.exact&&a.tabSession===b.tabSession;
}

function closeDisclosure(disclosure:HTMLDetailsElement|null,returnFocus=false){
 if(!disclosure?.open)return;
 disclosure.open=false;
 if(returnFocus)disclosure.querySelector('summary')?.focus();
}
function disclosureBlur(event:FocusEvent<HTMLDetailsElement>){
 if(!event.currentTarget.contains(event.relatedTarget))closeDisclosure(event.currentTarget);
}
function disclosureKeyDown(event:KeyboardEvent<HTMLDetailsElement>){
 if(event.key!=='Escape'||!event.currentTarget.open)return;
 event.stopPropagation();
 event.preventDefault();
 closeDisclosure(event.currentTarget,true);
}

function ChannelTerminal({connection,shell,visible,resourceScope='',onGeometry,inputState,onShell,onConnection,onError,onReadError,onReadSuccess}:{connection:SshConnectionState;shell?:Shell;visible:boolean;resourceScope?:string;onGeometry?:(value:GeometryDiagnostic|null)=>void;inputState:ChannelInput;onShell:(shell:Shell)=>void;onConnection:(connection:SshConnectionState)=>void;onError:(error:unknown)=>void;onReadError?:(error:unknown,identity:ShellReadIdentity)=>void;onReadSuccess?:(identity:ShellReadIdentity)=>void}){
 const host=useRef<HTMLDivElement>(null),view=useRef<Terminal|null>(null),syncSize=useRef<(()=>void)|null>(null),syncRead=useRef<(()=>void)|null>(null),displayEpoch=useRef(0),latest=useRef({connection,shell,visible,resourceScope,onGeometry,onConnection});
 const previous=latest.current;
 if(visible!==previous.visible||resourceScope!==previous.resourceScope||connection.profileId!==previous.connection.profileId||
    connection.profileVersion!==previous.connection.profileVersion||connection.loginRequestId!==previous.connection.loginRequestId)displayEpoch.current++;
 latest.current={connection,shell,visible,resourceScope,onGeometry,onConnection};
 useEffect(()=>{
  if(!host.current)return;let stopped=false,reading=false,cursor=0,inputs=Promise.resolve();const id=connection.connectionId,sessionId=shell?.sessionId;
  const writeInput=createHumanInputWriter();let followup:ReturnType<typeof setTimeout>|undefined;
  const term=new Terminal({...readTerminalAppearance(),fontFamily:'Cascadia Code, Consolas, monospace',scrollback:2000}),fit=new FitAddon();term.loadAddon(fit);term.open(host.current);view.current=term;
  const current=()=>!stopped&&latest.current.connection.connectionId===id&&latest.current.shell?.sessionId===sessionId;
  const editable=()=>current()&&latest.current.visible&&(sessionId?latest.current.connection.status==='authenticated'&&latest.current.connection.authentication==='verified'&&
    latest.current.shell?.owner==='human'&&!latest.current.shell.awaitingConversation&&latest.current.shell.alive===true&&!latest.current.shell.expired:
    latest.current.connection.status==='authenticating'&&latest.current.connection.authentication==='pending');
  const input=term.onData(data=>{
   if(inputState.locked||!editable())return;
   const ownerEpoch=latest.current.shell?.ownerEpoch,display=displayEpoch.current;
   const canSend=()=>editable()&&display===displayEpoch.current&&latest.current.shell?.ownerEpoch===ownerEpoch;
   const send=async()=>{
    for(const part of data.match(/[\s\S]{1,1024}/gu)||[]){
     if(!canSend())return;
     if(sessionId)await writeInput((payload:unknown)=>sshInvoke('sharedTerminal.input',payload),latest.current.shell!,crypto.randomUUID(),part);
     else await sshInvoke('compute.sshConnection.authInput',{connectionId:id,requestId:crypto.randomUUID(),data:part});
    }
   };
   inputs=inputs.then(send,send);inputState.pending=inputs;void inputs.catch(error=>{if(canSend())onError(error);});
  });
  let sizeRequest=0;
  const resize=()=>{
   if(!current()||!latest.current.visible||!host.current?.clientWidth||!host.current.clientHeight)return;
   fit.fit();const displayed=latest.current.shell;
   if(inputState.locked||displayed&&(displayed.awaitingConversation||displayed.alive!==true||displayed.expired)||
     !sessionId&&(latest.current.connection.status!=='authenticating'||latest.current.connection.authentication!=='pending'))return;
   const {cols,rows}=term;if(!Number.isInteger(cols)||cols<10||cols>500||!Number.isInteger(rows)||rows<2||rows>300)return;
   const request=++sizeRequest,ownerEpoch=displayed?.ownerEpoch,scope=latest.current.resourceScope,observation=inputState.observationEpoch,display=displayEpoch.current;
   const stillDisplayed=()=>current()&&request===sizeRequest&&display===displayEpoch.current&&latest.current.visible&&!inputState.locked&&observation===inputState.observationEpoch&&scope===latest.current.resourceScope&&
    (sessionId?ownerEpoch===latest.current.shell?.ownerEpoch&&!latest.current.shell?.awaitingConversation:
      latest.current.connection.status==='authenticating'&&latest.current.connection.authentication==='pending');
   const size=displayed?{sessionId:displayed.sessionId,ownerEpoch:displayed.ownerEpoch,cols,rows} satisfies SharedTerminalResizeRequest:{connectionId:id,cols,rows};
   void sshInvoke(displayed?'sharedTerminal.resize':'compute.sshConnection.authResize',size).then(()=>{
    if(stillDisplayed())latest.current.onGeometry?.(null);
   },error=>{
    if(!stillDisplayed())return;
    if(latest.current.onGeometry)latest.current.onGeometry({connectionId:id,sessionId,ownerEpoch,code:sshConnectionCode(error)||'terminal_operation_failed'});
    else onError(error);
   });
  };
  syncSize.current=resize;
  const appearance=()=>{
   if(!current())return;
   const next=readTerminalAppearance(),fontChanged=term.options.fontSize!==next.fontSize;
   term.options.theme=next.theme;
   if(fontChanged){term.options.fontSize=next.fontSize;resize();}
  };
  const observer=new ResizeObserver(resize);observer.observe(host.current);
  window.addEventListener('studio:appearance',appearance);
  const read=async()=>{if(reading||inputState.locked||!current()||!latest.current.visible)return;reading=true;const readEpoch=latest.current.shell?.ownerEpoch,observationEpoch=inputState.observationEpoch,display=displayEpoch.current,waiting=latest.current.shell?.awaitingConversation;
   // Handoff binds a conversation before returning its new owner epoch. Reads
   // started before that transition must not publish a stale result or error.
   const observationCurrent=()=>current()&&latest.current.visible&&display===displayEpoch.current&&waiting===latest.current.shell?.awaitingConversation&&!inputState.locked&&inputState.observationEpoch===observationEpoch&&latest.current.shell?.ownerEpoch===readEpoch;
   const replay=(output:string|undefined,end:number,dropped?:boolean)=>{
    if(dropped)term.write('\r\n['+t('较早输出已超出回放容量')+']\r\n');
    if(output)term.write(output);
    const advanced=end>cursor;cursor=end;
    if(advanced&&(output||dropped)){clearTimeout(followup);followup=setTimeout(()=>void read(),0);}
   };
   try{
    if(sessionId){
     const before=latest.current.shell!;
     const next=await sshInvoke<Shell>('sharedTerminal.read',{sessionId,ownerEpoch:before.ownerEpoch,cursor,maxBytes:65536,...before.outputWait?{waitMs:1000}:{}});
     if(!observationCurrent()||next.sessionId!==sessionId||next.ownerEpoch!==readEpoch||!shellForConnection(next,latest.current.connection))return;
     const end=next.cursor??cursor;
     if(!Number.isSafeInteger(end)||end<cursor)throw Error('terminal_unavailable');
     replay(next.output,end,next.dropped);onShell(next);
     if(next.alive===true&&!next.expired)onReadSuccess?.({connectionId:id,sessionId,ownerEpoch:before.ownerEpoch});
    }else{
     const next=await sshInvoke<{connectionId:string;state:SshConnectionState;output:string;cursor:number;dropped:boolean}>('compute.sshConnection.authRead',{connectionId:id,cursor,maxBytes:65536});
     if(!observationCurrent()||next.connectionId!==id)return;
     const expected=latest.current.connection;
     if(typeof next.output!=='string'||!Number.isSafeInteger(next.cursor)||next.cursor<cursor||!verifiedSshConnection(next.state)||next.state.connectionId!==id||next.state.profileId!==expected.profileId||next.state.profileVersion!==expected.profileVersion||expected.loginRequestId&&next.state.loginRequestId!==expected.loginRequestId)throw Error('terminal_unavailable');
     replay(next.output,next.cursor,next.dropped);latest.current.onConnection(next.state);
    }
   }catch(error){if(observationCurrent()&&!(waiting&&['terminal_owner_changed','terminal_context_changed'].includes(sshConnectionCode(error)))){if(sessionId&&typeof readEpoch==='number'&&onReadError)onReadError(error,{connectionId:id,sessionId,ownerEpoch:readEpoch});else onError(error);}}
   finally{
    reading=false;
    if(current()&&latest.current.visible&&display!==displayEpoch.current){clearTimeout(followup);followup=setTimeout(()=>void read(),0);}
   }
  };
  syncRead.current=()=>void read();return()=>{
   if(stopped)return;stopped=true;syncSize.current=null;syncRead.current=null;clearTimeout(followup);input.dispose();observer.disconnect();window.removeEventListener('studio:appearance',appearance);if(view.current===term)view.current=null;
   // xterm 5 queues viewport initialization during open(). Let it finish before
   // disposing its renderer, after all channel callbacks and visible DOM detach.
   term.element?.remove();setTimeout(()=>term.dispose(),0);
  };
 },[connection.connectionId,shell?.sessionId]);
 useEffect(()=>{if(!visible)return;syncSize.current?.();syncRead.current?.();},[connection.connectionId,connection.status,shell?.sessionId,shell?.ownerEpoch,shell?.awaitingConversation,resourceScope,visible]);
 useEffect(()=>{if(!visible)return;const timer=setInterval(()=>syncRead.current?.(),500);return()=>clearInterval(timer);},[visible]);
 const canType=visible&&(shell?connection.status==='authenticated'&&connection.authentication==='verified'&&shell.owner==='human'&&!shell.awaitingConversation&&shell.alive===true&&!shell.expired:
  connection.status==='authenticating'&&connection.authentication==='pending');
 useEffect(()=>{if(view.current)view.current.options.disableStdin=!canType;},[canType,connection.connectionId,shell?.sessionId]);
 return <div className="shared-terminal-host" hidden={!visible} data-terminal-paste={canType&&!inputState.locked?JSON.stringify([connection.connectionId,shell?.sessionId,shell?.ownerEpoch,resourceScope,inputState.observationEpoch]):undefined} data-guide-target={shell?'ssh-shell':'ssh-terminal'} tabIndex={-1} ref={host} role="region" aria-label={t(shell?'SSH 终端':'SSH 登录终端')} onPointerDown={()=>view.current?.focus()}/>;
}

export default function SshConnectionPanel({visible,request,provider,resourceScope='',activeResource,onError,onResourceChange,onConfigureSsh,onServiceEnvironmentHelp,onHandoffLesson,onUseForWorkflow,onPlainSsh,viewId,onSurface,onConnectionClosed}:Props){
 const [connections,setConnections]=useState<SshConnectionState[]>([]),[listedNonce,setListedNonce]=useState(''),[selected,setSelected]=useState(''),[shells,setShells]=useState<Shell[]>([]),[shellId,setShellId]=useState(''),[service,setService]=useState<ObservedService|null>(null),[pendingAction,setPendingAction]=useState<PendingAction|null>(null),[notice,setNotice]=useState(''),[diagnostic,setDiagnostic]=useState<Diagnostic|null>(null),[loginState,setLoginState]=useState<LoginState|null>(null),[loginBusy,setLoginBusy]=useState(false);
 const confirm=useConfirm(),toast=useToast(),askingToClose=useRef(false);
 const listed=listedNonce===request.nonce;
 const busy=pendingAction!==null;
 const [readDiagnostic,setReadDiagnostic]=useState<ShellReadDiagnostic|null>(null);
 const [geometry,setGeometry]=useState<GeometryDiagnostic|null>(null);
 const managed=useManagedResources();
 const [desktopUpdate,setDesktopUpdate]=useState<UpdateState['phase']|null>(null),[desktopUpdateDiagnostic,setDesktopUpdateDiagnostic]=useState('');
 const [publication,setPublication]=useState<PublishedSshResource|null>(null);
 const [workspaceReview,setWorkspaceReview]=useState<{target:ResourceWorkspaceReference;preview?:WorkspacePreview;initialError?:string;resumeHandoff?:boolean;scope:string;nonce:string;changing:boolean;serviceRecovery?:ServiceRecovery}|null>(null);
 const workspaceGuideOpened=useRef('');
 const [inventoryError,setInventoryError]=useState<{id:string;scope:string;code:string}|null>(null);
 const [serviceReadError,setServiceReadError]=useState<{id:string;scope:string;code:string}|null>(null);
 const moreDetails=useRef<HTMLDetailsElement>(null),statusDetails=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{closeDisclosure(moreDetails.current);closeDisclosure(statusDetails.current);},[visible,request.nonce]);
 const alive=useRef(true),flight=useRef(false),generation=useRef(0),operations=useRef(0),reads=useRef(0),lastError=useRef(''),startedRequest=useRef(''),authInput=useRef<ChannelInput>({pending:Promise.resolve(),locked:false,observationEpoch:0}),shellInput=useRef<ChannelInput>({pending:Promise.resolve(),locked:false,observationEpoch:0}),latest=useRef({selected,request,resourceScope,visible,provider});latest.current={selected,request,resourceScope,visible,provider};
 const shellOpening=useRef<{connectionId:string;requestId:string;pending:boolean}|undefined>(undefined);
 const [openingShell,setOpeningShell]=useState(false),[visitedShells,setVisitedShells]=useState<ReadonlySet<string>>(()=>new Set());
 const closingShells=useRef(new Set<string>());
 const [viewAuth,setViewAuth]=useState(false),[visitedAuth,setVisitedAuth]=useState('');
 const login=useRef(newLoginFlow(request.nonce));
 const loginAttempts=useRef(new Map<string,LoginAttempt>());
 const inventory=useRef<InventoryRefresh|null>(null);
 const viewRequest=useRef(request),boundConnection=useRef<{id:string;profileId:string;version:number}|null>(null);
 const exactShell=useRef<string|undefined>(undefined);
 const shellCatalogueScope=useRef({resourceScope,provider});
 const terminalNumbers=useRef(new Map<string,number>());
 function shellLabel(item:Shell){if(!terminalNumbers.current.has(item.sessionId))terminalNumbers.current.set(item.sessionId,terminalNumbers.current.size+1);const n=terminalNumbers.current.get(item.sessionId);return item.owner==='agent'||item.awaitingConversation?'Agent · '+(item.conversationName||t(item.awaitingConversation?'等待会话接管':'终端')+' '+n):t('我的终端')+' '+n;}
 const viewCurrent=sameTerminalRequest(viewRequest.current,request);
 const connection=viewCurrent?connections.find(value=>value.connectionId===selected&&value.profileId===request.profileId&&value.profileVersion===request.version):undefined;
 const canViewAuth=!!connection&&hasAuthTerminal(connection);
 const latestConnection=useRef(connection);latestConnection.current=connection;
 const selectableShells=shells.filter(item=>shellInScope(item)&&(!item.conversationTerminal||shellCatalogueScope.current.resourceScope===resourceScope&&shellCatalogueScope.current.provider===provider));
 const shell=selectableShells.find(value=>value.sessionId===shellId),ready=!!connection&&connection.status==='authenticated'&&connection.authentication==='verified'&&connection.capabilities.multiplex;
 const candidates=connections.filter(value=>value.profileId===request.profileId&&value.profileVersion===request.version&&connectionHasTerminal(value));
 const pendingExactShell=exactShell.current;
 const selectedShell=ready&&!viewAuth&&!pendingExactShell?shell:undefined;
 // A new exact view request may recheck the same master/version. Keep its xterms
 // suspended while that receipt is pending without exposing output under the old profile.
 const retained=boundConnection.current;
 const renderConnection=ready?connection:retained&&request.exact&&request.connectionId===retained.id&&request.profileId===retained.profileId?
  connections.find(item=>item.connectionId===retained.id&&item.status==='authenticated'&&item.authentication==='verified'):undefined;
 const showAuth=visible&&canViewAuth&&(connection?.status==='authenticating'||viewAuth||!selectedShell);
 useEffect(()=>{if(visible&&selectedShell){const id=selectedShell.sessionId;setVisitedShells(old=>old.has(id)?old:new Set([...old,id]));}},[visible,selectedShell?.sessionId]);
 useEffect(()=>{if(showAuth)setVisitedAuth(selected);},[showAuth,selected]);
 const observedConnection=useRef(connection);observedConnection.current=connection;
 const observedShell=useRef(selectedShell);observedShell.current=selectedShell;
 const observedService=useRef(service);observedService.current=service;
 const ownService=service?.connectionId===selected?service:null;
 const transfer=ownService?.status==='connecting'?serviceTransfer(ownService):null;
 const confirmed=managed.resources.find(r=>r.connectionId===selected&&r.profileId===connection?.profileId&&r.profileVersion===connection?.profileVersion);
 const hosted=confirmed||(ready&&publication?.connectionId===selected&&publication.profileId===connection.profileId&&publication.profileVersion===connection.profileVersion?publication:null);
 const hostedRef=useRef(hosted);hostedRef.current=hosted;
 const managedServiceRead=useRef(false);
 const serviceReadIssue=viewCurrent&&ready&&serviceReadError?.id===selected&&serviceReadError.scope===resourceScope?serviceReadError:null;
 const servicePending=hosted?.serviceStatus==='preparing'||ownService?.status==='connecting'||ownService?.status==='unknown'||ownService?.status==='connected'&&!ownService.workflowReady;
 useEffect(()=>{if(confirmed||!ready||publication?.connectionId!==selected)setPublication(null);},[confirmed,ready,selected,publication]);
 const serviceReady=!serviceReadIssue&&(ownService?ownService.status==='connected'&&ownService.workflowReady===true:hosted?.serviceReady&&managed.observation!=='pending');
 const workflowBound=!!(connection&&activeResource?.connectionId===connection.connectionId&&activeResource.capabilities?.service.workflowReady);
 const canUseForWorkflow=!!(onUseForWorkflow&&ready&&hosted?.serviceReady&&connection&&!workflowBound);
 useEffect(()=>{
  setDiagnostic(previous=>previous?.action===workflowAction&&(previous.workflowScope!==resourceScope||previous.connectionId!==selected||workflowBound)?null:previous);
 },[resourceScope,selected,workflowBound]);
 const lessonTarget=connection?{id:connection.profileId,version:connection.profileVersion,name:request.profileName||connection.profileId,connectionId:connection.connectionId}:null;
 function accept(value:SshConnectionState){if(!verifiedSshConnection(value))throw Error('Invalid SSH connection response');setConnections(old=>{const prior=old.find(item=>item.connectionId===value.connectionId);return prior&&prior.revision>value.revision?old:[value,...old.filter(item=>item.connectionId!==value.connectionId)];});}
 function report(error:unknown,fallbackAction='connection',edgeId?:OperationId){
  const action=error&&typeof error==='object'&&'action' in error&&typeof error.action==='string'?error.action:fallbackAction;
  const serviceCode=[workflowAction,'compute.managed.configureService','compute.managed.updateService'].includes(action)?serviceRejectedCode(error):'';
  const code=serviceCode||sshConnectionCode(error)||(action===workflowAction?'ssh_service_workflow_unconfirmed':'terminal_operation_failed');
  const message=t(serviceCode?serviceErrorMessage(serviceCode):action==='compute.managed.publish'&&code==='ssh_connection_changed'?'托管回执与当前 SSH 连接不匹配。请刷新并核对原连接。':sshConnectionMessage({code}));
  // Native SSH diagnostics use the safe code even when a failed receipt contains private login context.
  const scoped=edgeId?markOperationError(edgeId,Error(code)):undefined;
  const reference=scoped?operationErrorReference(scoped):undefined;
  setDiagnostic({code,action,message,reference,connectionId:login.current.connectionId,requestId:login.current.requestId,...action===workflowAction?{workflowScope:latest.current.resourceScope}:{}});
  const key=action+':'+code;
  if(lastError.current!==key){
   lastError.current=key;
   const presented=new Error(message);
   onError(Object.assign(scoped??presented,{message,stack:presented.stack,code,action,phase:action,...latest.current.visible?{presentation:'inline'}:{}}));
  }
 }
 const currentRead=(identity:ShellReadIdentity)=>alive.current&&latest.current.selected===identity.connectionId&&observedConnection.current?.connectionId===identity.connectionId&&observedShell.current?.sessionId===identity.sessionId&&observedShell.current.ownerEpoch===identity.ownerEpoch;
 function reportRead(error:unknown,identity:ShellReadIdentity){if(!currentRead(identity))return;const code=sshConnectionCode(error)||'terminal_operation_failed';setReadDiagnostic({...identity,code,message:t(sshConnectionMessage({code}))});}
 function confirmRead(identity:ShellReadIdentity){
  if(!currentRead(identity)||observedShell.current?.alive!==true||observedShell.current.expired)return;
  // Refreshing ownership is not evidence that terminal reading recovered. Only a
  // successful read of this exact current channel can retire its old read fault.
  setReadDiagnostic(previous=>previous?.connectionId===identity.connectionId&&previous.sessionId===identity.sessionId&&previous.ownerEpoch<=identity.ownerEpoch?null:previous);
 }
 async function refreshService(view:InventoryRefresh,current:()=>boolean){
  if(view.servicePending)return;
  view.servicePending=true;
  try{
   const exact=hostedRef.current,base=exact?.connectionId===view.id&&typeof exact.profileVersion==='number'?{connectionId:view.id,profileId:exact.profileId,profileVersion:exact.profileVersion}:null;
   const state=base?await managedSshServices.status(base):await invoke<ObservedService>('compute.sshService.status',{connectionId:view.id});
   if(!current())return;
   if(!verifiedSshService(state,view.id)||base&&(state.connectionId!==view.id||state.profileId!==base.profileId||state.profileVersion!==base.profileVersion))throw Error('ssh_service_status_unconfirmed');
   const previous=observedService.current;
   if(managedServiceRead.current===!!base&&previous?.connectionId===state.connectionId&&(previous?.revision??-1)>(state.revision??-1))return;
   managedServiceRead.current=!!base;
   setService(state);setServiceReadError(null);
  }catch(error){if(current())setServiceReadError({id:view.id,scope:view.scope,code:serviceRejectedCode(error)||sshConnectionCode(error)||'ssh_service_status_unconfirmed'});}
  finally{view.servicePending=false;}
 }
 async function refresh(){
  if(!latest.current.visible)return;
  const ticket=generation.current,read=reads.current,id=latest.current.selected,scope=latest.current.resourceScope,owner=latest.current.provider,requested=latest.current.request;
  const previous=inventory.current;
  const view=previous&&previous.ticket===ticket&&previous.read===read&&previous.id===id&&previous.scope===scope&&previous.owner===owner?previous:{ticket,read,id,scope,owner,pending:false,servicePending:false};
  if(view.pending)return;
  inventory.current=view;view.pending=true;
  const observingHandoff=shellInput.current.locked;
  const current=()=>alive.current&&latest.current.visible&&inventory.current===view&&ticket===generation.current&&read===reads.current&&id===latest.current.selected&&scope===latest.current.resourceScope&&owner===latest.current.provider&&sameTerminalRequest(requested,latest.current.request)&&sameTerminalRequest(requested,viewRequest.current);
  try{
   const listing=await sshInvoke<{connections:SshConnectionState[]}>('compute.sshConnection.list',{});
   if(!current())return;
   if(!Array.isArray(listing.connections)||!listing.connections.every(verifiedSshConnection))throw Error('Invalid connection listing');
   setListedNonce(requested.nonce);
   setConnections(old=>listing.connections.map(value=>{
    const prior=old.find(item=>item.connectionId===value.connectionId);
    return prior&&prior.revision>value.revision?prior:value;
   }));
   const opening=login.current;
   if(opening.awaitingOpen&&!flight.current&&!requested.exact){
    const match=listing.connections.find(value=>value.loginRequestId===opening.requestId&&value.profileId===requested.profileId&&value.profileVersion===requested.version);
    if(match){acceptOpen(opening,match);setInventoryError(null);return;}
   }
   const listedConnection=listing.connections.find(value=>value.connectionId===id&&value.profileId===requested.profileId&&value.profileVersion===requested.version);
   const known=observedConnection.current;
   const target=listedConnection&&known?.connectionId===id&&known.revision>listedConnection.revision?known:listedConnection;
   if(target?.status==='authenticated'&&target.authentication==='verified'){
    void refreshService(view,current);
    const sessions=await sshInvoke<{sessions:Shell[]}>('sharedTerminal.list',{});
    if(!current())return;
    if(!Array.isArray(sessions.sessions))throw Error('Invalid shell listing');
    const visibleShells=sessions.sessions.filter(item=>!closingShells.current.has(item.sessionId)&&shellForConnection(item,target)&&shellInScope(item));
    const liveShells=visibleShells.filter(item=>item.alive===true&&!item.expired);
    const catalogueIds=new Set(sessions.sessions.map(item=>item.sessionId));
    const missingFromCatalogue=(sessionId:string)=>!closingShells.current.has(sessionId)&&target.terminalSessionIds.includes(sessionId)&&!catalogueIds.has(sessionId);
    shellCatalogueScope.current={resourceScope:scope,provider:owner};
    const expected=exactShell.current;
    if(expected){
     const original=visibleShells.find(item=>item.sessionId===expected);
     if(original&&(requested.tabSession||original.owner==='human'&&original.alive===true&&!original.expired&&!original.awaitingConversation)){
       exactShell.current=undefined;setShellId(original.sessionId);setNotice('');
      }
     else if(!original&&!missingFromCatalogue(expected)||original&&(original.owner!=='human'||original.alive===false||original.expired||original.awaitingConversation)){
       setShellId('');setNotice(t('原终端当前不可用，请核对连接。'));
      }
     else setNotice('');
    }else{
     const flow=login.current;
     const restored=!flow.restoreShell?undefined:flow.originalShellId?liveShells.find(item=>item.sessionId===flow.originalShellId&&!item.awaitingConversation):liveShells.length===1?liveShells[0]:undefined;
     const preferred=restored?.sessionId===flow.originalShellId&&!flow.shellChosen?restored?.sessionId:undefined;
     if(restored||flow.originalShellId&&catalogueIds.has(flow.originalShellId)&&!visibleShells.some(item=>item.sessionId===flow.originalShellId))flow.restoreShell=false;
     const owned=liveShells.find(item=>item.currentConversation);
     const priorShell=observedShell.current;
     setShellId(prior=>{
      if(!requested.exact&&preferred)return preferred;
      const keepMissing=missingFromCatalogue(prior)&&!priorShell?.conversationTerminal&&(priorShell?.sessionId===prior||flow.originalShellId===prior);
      if(visibleShells.some(item=>item.sessionId===prior)||keepMissing)return prior;
      if(flow.shellChosen||requested.exact&&(requested.tabSession||requested.sessionId)&&!restored)return '';
       return restored?.sessionId||owned?.sessionId||'';
     });
    }
    setShells(old=>[
     ...visibleShells.map(item=>{
      const prior=old.find(value=>value.sessionId===item.sessionId);
      return prior&&prior.ownerEpoch>item.ownerEpoch?prior:item;
     }),
     // The login receipt can arrive before the separate session catalogue.
     ...old.filter(item=>!item.conversationTerminal&&missingFromCatalogue(item.sessionId)).map(item=>({...item,alive:null})),
    ]);
   }
   setInventoryError(null);
  }catch(error){
   if(current()&&!observingHandoff&&!shellInput.current.locked)setInventoryError({id,scope,code:sshConnectionCode(error)||'terminal_unavailable'});
  }finally{view.pending=false;}
 }
 async function action(run:(current:()=>boolean)=>Promise<void>,kind:PendingAction='terminal',edgeId?:OperationId,fallbackAction?:string){if(flight.current||!sameTerminalRequest(viewRequest.current,latest.current.request))return;flight.current=true;const operation=++operations.current;reads.current++;setPendingAction(kind);setNotice('');setDiagnostic(null);lastError.current='';const ticket=generation.current,id=latest.current.selected,requested=latest.current.request;const current=()=>alive.current&&ticket===generation.current&&latest.current.selected===id&&sameTerminalRequest(requested,latest.current.request);try{await run(current);}catch(error){if(current())report(error,fallbackAction,edgeId);}finally{if(operation===operations.current){flight.current=false;if(alive.current){setPendingAction(null);void refresh();}}}}
 function currentWorkspaceReview(review:NonNullable<typeof workspaceReview>){
  const observed=observedConnection.current,target=latest.current;
  return alive.current&&target.visible&&target.resourceScope===review.scope&&target.request.nonce===review.nonce&&!!observed&&observed.status==='authenticated'&&observed.authentication==='verified'&&sameWorkspaceTarget(observed,review.target);
 }
 async function publish(current:()=>boolean){
   if(!connection||!current())return;
   const result=await sshInvoke<PublishedSshResource>('compute.managed.publish',{connectionId:connection.connectionId,profileId:connection.profileId,profileVersion:connection.profileVersion});
   if(!current())return;
   if(result?.kind!=='ssh'||!result.resourceId||result.connectionId!==connection.connectionId||result.profileId!==connection.profileId||result.profileVersion!==connection.profileVersion)throw Object.assign(Error('ssh_connection_changed'),{action:'compute.managed.publish'});
   setPublication(result);
   if(lessonTarget)onHandoffLesson?.('ssh-service-observe',lessonTarget);
 }
 async function publishConnection(changing=false){
  if(!connection||!ready||!changing&&hosted)return;
  const review={target:connection,scope:resourceScope,nonce:request.nonce,changing};
  await action(async current=>{
   const live=()=>current()&&currentWorkspaceReview(review);
   let preview:WorkspacePreview|undefined;
   try{
    preview=await previewResourceWorkspace(connection);
    if(!live())return;
    if(!sameWorkspaceTarget(preview,connection))throw Error('ssh_workspace_changed');
    if(!changing&&preview.status==='confirmed'&&!preview.conflict){setPendingAction('publish');await publish(live);return;}
    setWorkspaceReview({...review,preview});
   }catch(error){
    if(!live())return;
    const code=sshConnectionCode(error);
    if(preview&&!code.startsWith('ssh_workspace_')&&!workspaceReceiptPending(error)&&!['ssh_exec_unavailable','ssh_channel_refused','ssh_remote_terminal_unavailable'].includes(code))throw error;
    const currentPreview=preview&&sameWorkspaceTarget(preview,connection)?preview:undefined;
    const handoff=!changing&&currentPreview?.status==='confirmed'&&!currentPreview.conflict;
    const initialError=workspaceFailureMessage(error,handoff?'handoff':'preview');
    setWorkspaceReview({...review,preview:currentPreview,initialError,resumeHandoff:handoff&&workspaceReceiptPending(error)});
   }
   if(!changing&&lessonTarget)onHandoffLesson?.('ssh-workspace',lessonTarget);
  },'workspace','terminal.ssh-publish','compute.managed.publish');
 }
 useEffect(()=>{
  const flow=login.current;
  if(flow.handoffScope!==undefined&&flow.handoffScope!==resourceScope)flow.handoffScope=undefined;
  if(!visible||!ready||busy)return;
  if(flow.connectionId===selected&&flow.handoffScope!==undefined){
   flow.handoffScope=undefined;
   workspaceGuideOpened.current=request.nonce;
   void publishConnection();
   return;
  }
  if(!request.reviewWorkspace||workspaceGuideOpened.current===request.nonce)return;
  workspaceGuideOpened.current=request.nonce;void publishConnection(request.reviewWorkspace==='change');
 },[request.nonce,request.reviewWorkspace,visible,ready,busy,hosted,selected,resourceScope]);
 useEffect(()=>{if(workspaceReview&&!currentWorkspaceReview(workspaceReview))setWorkspaceReview(null);},[visible,request.nonce,resourceScope,connection?.connectionId,connection?.status]);
 function bindLogin(flow:LoginFlow,value:SshConnectionState){
  flow.connectionId=value.connectionId;
  const key=value.connectionId+':'+flow.requestId;
  const attempt=loginAttempts.current.get(key);
  if(attempt)flow.attempt=attempt;
  else loginAttempts.current.set(key,flow.attempt);
 }
 function acceptOpen(flow:LoginFlow,value:SshConnectionState){
  flow.awaitingOpen=false;
  bindLogin(flow,value);accept(value);setSelected(value.connectionId);setShellId('');setShells([]);setViewAuth(false);
  setDiagnostic(previous=>previous?.action==='compute.sshConnection.open'&&previous.requestId===flow.requestId?null:previous);
 }
 async function open(explicit=false){
  const edgeId=explicit?(connection?.status==='closed'?'terminal.ssh-relogin':'terminal.ssh-retry'):request.operationId;
  const method='compute.sshConnection.open';
  await action(async current=>{
   if(!latest.current.visible||!current())return;
   if(!request.profileId||!request.version)throw Error('Saved SSH profile required');
   if(explicit&&!login.current.awaitingOpen){login.current=newLoginFlow(crypto.randomUUID());setLoginState(null);setLoginBusy(false);}
   const flow=login.current;
   flow.awaitingOpen=true;
   const value=await sshInvoke<SshConnectionState>(method,{profileId:request.profileId,profileVersion:request.version,requestId:flow.requestId});
   if(!current())return;
   if(!verifiedSshConnection(value)||value.profileId!==request.profileId||value.profileVersion!==request.version||value.loginRequestId!==undefined&&value.loginRequestId!==flow.requestId)throw Object.assign(Error('compute_profile_changed'),{action:'compute.sshConnection.open'});
   acceptOpen(flow,value);
   if(edgeId&&['unavailable','requires_review','unsupported'].includes(value.status)){
    const code=value.error?.code||(value.status==='unsupported'?'ssh_multiplex_unsupported':value.status==='requires_review'?'ssh_route_requires_review':'terminal_unavailable');
    report({code},method,edgeId);
   }
  },'terminal',edgeId,method);
 }
 function resumeConnection(value:SshConnectionState){
  const flow=newLoginFlow(value.loginRequestId||request.nonce);
  flow.finished=!value.loginRequestId||request.tabSession===true&&value.status==='authenticated';
  flow.canCheck=false;flow.restoreShell=!request.tabSession;flow.shellChosen=request.tabSession&&value.status!=='authenticating';flow.restoredAuthenticated=value.status==='authenticated';
  bindLogin(flow,value);login.current=flow;
  setSelected(value.connectionId);setViewAuth(false);
  setNotice(value.status!=='authenticated'&&!value.loginRequestId?t('原登录请求无法恢复，请查看原终端并刷新连接；不会另开登录。'):'');
 }
 useEffect(()=>{
  alive.current=true;generation.current++;viewRequest.current=request;
  const bound=boundConnection.current;
  const keep=!!(request.exact&&bound&&bound.id===request.connectionId&&bound.profileId===request.profileId);
  if(keep){
   startedRequest.current=request.nonce;
   exactShell.current=request.sessionId;
   if(request.sessionId)setViewAuth(false);
   setNotice('');setDiagnostic(null);
  }else{
   exactShell.current=request.exact?request.sessionId:undefined;login.current=newLoginFlow(request.nonce);
   setLoginState(null);setDiagnostic(null);setNotice('');setLoginBusy(false);setListedNonce('');setGeometry(null);
   setSelected('');setShellId('');setShells([]);setViewAuth(false);setService(null);setServiceReadError(null);
  }
  if(visible)void refresh();
  return()=>{alive.current=false;generation.current++;};
 },[request.nonce]);
 useEffect(()=>{
  if(viewCurrent)boundConnection.current=connection?{id:connection.connectionId,profileId:connection.profileId,version:connection.profileVersion}:null;
 },[viewCurrent,connection?.connectionId,connection?.profileId,connection?.profileVersion]);
 useEffect(()=>{
  if(!visible||!viewCurrent||!listed||selected||flight.current||startedRequest.current===request.nonce)return;
  const hinted=request.connectionId?candidates.find(value=>value.connectionId===request.connectionId):undefined;
  const exactCandidate=hinted||(!request.connectionId?candidates.find(value=>request.sessionId&&value.terminalSessionIds.includes(request.sessionId)):undefined);
  const existing=request.exact?exactCandidate:hinted||(candidates.length===1?candidates[0]:undefined);
  if(request.exact&&!existing){setNotice(t('原终端当前不可用，请核对连接。'));return;}
  startedRequest.current=request.nonce;
  if(existing)resumeConnection(existing);else if(candidates.length===0)void open();
 },[visible,viewCurrent,listed,selected,request.nonce,busy,connections]);
 useEffect(()=>{if(!visible){inventory.current=null;return;}void refresh();const timer=setInterval(()=>void refresh(),2000),off=window.studio?.onEvent(event=>{if(['studio/sshConnectionChanged','studio/sshServiceChanged','studio/conversationTerminalChanged','studio/managedActivity'].includes(event.method))void refresh();});return()=>{clearInterval(timer);off?.();};},[visible,selected,request.nonce,resourceScope,provider]);
 function loginContext(flow:LoginFlow){const ticket=generation.current,id=flow.connectionId;return()=>alive.current&&ticket===generation.current&&login.current===flow&&latest.current.selected===id&&sameTerminalRequest(request,latest.current.request)&&sameTerminalRequest(request,viewRequest.current);}
 function clearLoginDiagnostic(flow:LoginFlow,actions:string[]){
  setDiagnostic(previous=>previous?.connectionId===flow.connectionId&&previous.requestId===flow.requestId&&actions.includes(previous.action)?null:previous);
 }
 function acceptAuthObservation(value:SshConnectionState){
  accept(value);
  if(login.current.connectionId===value.connectionId)clearLoginDiagnostic(login.current,['compute.sshConnection.authRead']);
 }
 function receiveLogin(result:LoginResult,flow:LoginFlow,method:'compute.sshConnection.completeLogin'|'compute.sshConnection.loginStatus',edgeId?:OperationId){
  const value=result?.connection,next=result?.shell;
  if(!verifiedSshConnection(value)||value.connectionId!==flow.connectionId||value.profileId!==request.profileId||value.profileVersion!==request.version||value.loginRequestId!==undefined&&value.loginRequestId!==flow.requestId)throw Error('ssh_connection_changed');
  if(observedConnection.current?.connectionId===value.connectionId&&observedConnection.current.revision>value.revision)return;
  const state=result.login??{status:value.status==='authenticated'?'complete':'waiting_authentication'};
  if(!['waiting_authentication','checking','complete','failed'].includes(state.status)||state.phase!==undefined&&!['waiting_authentication','checking_authentication','opening_shell'].includes(state.phase)||state.code!==undefined&&(typeof state.code!=='string'||sshConnectionCode(state.code)!==state.code)||method==='compute.sshConnection.loginStatus'&&!result.login)throw Error('terminal_unavailable');
  if(state.status==='complete'&&(value.status!=='authenticated'||value.authentication!=='verified'||!value.capabilities.multiplex))throw Error('ssh_connection_changed');
  if(next&&(value.status!=='authenticated'||value.authentication!=='verified'||state.status!=='complete'||!next.sessionId||next.connectionId!==flow.connectionId||!shellForConnection(next,value)||!value.terminalSessionIds.includes(next.sessionId)||!['human','agent'].includes(next.owner)||!Number.isSafeInteger(next.ownerEpoch)||next.ownerEpoch<1))throw Error('ssh_control_identity_changed');
  if(method==='compute.sshConnection.loginStatus'&&flow.attempt.completing&&['waiting_authentication','failed'].includes(state.status))return;
  accept(value);setLoginState(state);flow.canCheck=state.status==='waiting_authentication';
  if(state.status==='failed'||state.code)flow.attempt.requiresContinue=true;
  if(state.code||edgeId&&state.status==='failed')report({code:state.code},method,edgeId);
  else if(state.status==='waiting_authentication')clearLoginDiagnostic(flow,['compute.sshConnection.loginStatus']);
  if(state.status==='complete'){
   flow.finished=true;
   setLoginBusy(false);
   clearLoginDiagnostic(flow,['compute.sshConnection.completeLogin','compute.sshConnection.loginStatus','compute.sshConnection.authRead']);
   if(next&&(!request.exact||request.sessionId===next.sessionId||request.tabSession&&!request.sessionId&&!flow.restoredAuthenticated)){
     flow.originalShellId=next.sessionId;flow.restoreShell=true;
    }
   // A receipt for a reattached authenticated master lacks conversation scope.
   // Its original shell can be selected once the scoped terminal listing admits it.
   if(next?.owner==='human'&&next.alive===true&&!next.expired&&!next.awaitingConversation&&!next.conversationTerminal&&!flow.restoredAuthenticated&&(!request.exact||request.sessionId===next.sessionId)){
    flow.restoreShell=false;
    if(exactShell.current===next.sessionId)exactShell.current=undefined;
    reads.current++;
    setShells(old=>[old.find(item=>item.sessionId===next.sessionId&&item.ownerEpoch>next.ownerEpoch)||next,...old.filter(item=>item.sessionId!==next.sessionId)]);
    if(!flow.shellChosen)setShellId(next.sessionId);
    setNotice('');
   }
   void refresh();
  }
 }
 async function requestLogin(flow:LoginFlow,method:'compute.sshConnection.completeLogin'|'compute.sshConnection.loginStatus',active:()=>boolean,userConfirmed=false,edgeId?:OperationId){
  const write=method==='compute.sshConnection.completeLogin',attempt=flow.attempt;
  if(flow.observing||flow.finished||!active()||write&&attempt.completing)return;
  const previousCompletion=attempt.completionResult;
  const current=()=>active()&&!flow.finished&&(write||attempt.completionResult===previousCompletion);
  if(write){attempt.completing=true;flow.canCheck=false;setLoginState({status:'checking'});}
  else flow.observing=true;
  setLoginBusy(true);
  try{
   const result=await sshInvoke<LoginResult>(method,{connectionId:flow.connectionId,requestId:flow.requestId,...userConfirmed?{userConfirmed:true}:{}});
   if(current())receiveLogin(result,flow,method,edgeId);
   if(write){attempt.completionResult++;if(result?.login?.status==='failed'||result?.login?.code)attempt.requiresContinue=true;}
  }catch(error){
   if(write)attempt.requiresContinue=true;
   if(current()&&(write||!attempt.completing)){flow.canCheck=false;report(error,method,edgeId);}
  }finally{
   if(write)attempt.completing=false;else flow.observing=false;
   if(active())setLoginBusy(!flow.finished&&(attempt.completing||flow.observing));
  }
 }
 async function observeOriginalLogin(){const flow=login.current,current=loginContext(flow);if(flow.connectionId&&current())await requestLogin(flow,'compute.sshConnection.loginStatus',current);}
 async function confirmHandoff(){
  const flow=login.current,active=loginContext(flow),input=authInput.current;
  if(!active()||flight.current||input.locked||flow.observing||flow.attempt.completing)return;
  flow.handoffScope=latest.current.resourceScope;
  flow.attempt.requiresContinue=false;
  input.locked=true;
  try{
   await input.pending.catch(()=>{});
   if(active()&&latest.current.visible)await requestLogin(flow,'compute.sshConnection.completeLogin',active,true,'terminal.ssh-confirm-login');
   else flow.handoffScope=undefined;
  }finally{
   input.locked=false;
  }
 }
 async function continueLogin(){
  const flow=login.current,current=loginContext(flow);
  if(!latest.current.visible||!current()||flight.current||flow.observing||flow.attempt.completing||!canContinue)return;
  flow.attempt.requiresContinue=false;
  setDiagnostic(null);lastError.current='';
  await requestLogin(flow,'compute.sshConnection.completeLogin',current,false,'terminal.ssh-continue-login');
 }
 useEffect(()=>{
  if(!visible){if(login.current.connectionId)login.current.automaticSuspended=true;return;}
  if(!selected||login.current.connectionId!==selected||login.current.finished)return;
  const flow=login.current,current=loginContext(flow);
  const poll=()=>{
   if(!latest.current.visible||flight.current||!current()||flow.finished)return;
   const value=observedConnection.current,status=value?.status,manual=value?.capabilities.manualHandoff;
   if(status&&['closed','unsupported','requires_review','unavailable'].includes(status))return;
   if(manual&&(flow.handoffScope===undefined||flow.attempt.completing))return;
   const canWrite=!request.exact&&!request.tabSession&&!manual&&!flow.automaticSuspended&&(status==='authenticating'||status==='authenticated')&&flow.canCheck&&!flow.attempt.requiresContinue&&!flow.attempt.completing;
   void requestLogin(flow,canWrite?'compute.sshConnection.completeLogin':'compute.sshConnection.loginStatus',current);
  };
  poll();const timer=setInterval(poll,700);return()=>clearInterval(timer);
 },[visible,selected,request.nonce,request.profileId,request.version]);
 async function openShell(){
  if(!connection||!ready||!latest.current.visible||flight.current)return;
  const {connectionId}=connection, original=shellOpening.current;
  if(original?.connectionId===connectionId&&original.pending)return;
  const attempt=original?.connectionId===connectionId?original:{connectionId,requestId:crypto.randomUUID(),pending:false};
  shellOpening.current=attempt;attempt.pending=true;setOpeningShell(true);
  const current=()=>alive.current&&latest.current.selected===connectionId&&sameTerminalRequest(request,latest.current.request);
  try{
   const value=await sshInvoke<Shell|{session:Shell}>('compute.sshConnection.openShell',{connectionId,requestId:attempt.requestId});
   if(!current())return;
   const next='session' in value?value.session:value;
   if(!next.sessionId||!shellForConnection(next,connection)||next.owner!=='human'||!Number.isSafeInteger(next.ownerEpoch)||next.ownerEpoch<1)throw Error('ssh_connection_changed');
   reads.current++;login.current.shellChosen=true;exactShell.current=undefined;
   setShells(old=>[...old.filter(item=>item.sessionId!==next.sessionId),next]);setShellId(next.sessionId);setViewAuth(false);
   setDiagnostic(old=>old?.action==='compute.sshConnection.openShell'?null:old);
   if(shellOpening.current===attempt)shellOpening.current=undefined;
  }catch(error){
   if(sshConnectionCode(error)!=='terminal_shell_open_unknown'&&shellOpening.current===attempt)shellOpening.current=undefined;
   if(current())report(error,'compute.sshConnection.openShell');
  }finally{attempt.pending=false;if(alive.current&&(!shellOpening.current||shellOpening.current===attempt))setOpeningShell(false);}
 }
 async function closeShell(){
  if(!selectedShell||!latest.current.visible)return;
  const id=selectedShell.sessionId;
  await action(async current=>{
   const result=await sshInvoke<{closed:boolean;sessionId?:string}>('sharedTerminal.close',{sessionId:id});
   if(!current())return;
   if(result?.closed!==true||result.sessionId!==undefined&&result.sessionId!==id)throw Error('terminal_unavailable');
   reads.current++;closingShells.current.add(id);
   const next=nextTerminalKey(selectableShells.map(item=>item.sessionId),id);
   login.current.restoreShell=false;login.current.shellChosen=true;exactShell.current=undefined;
   setShells(old=>old.filter(item=>item.sessionId!==id));
   setVisitedShells(old=>new Set([...old].filter(sessionId=>sessionId!==id)));
   setShellId(next||'');await refreshResource(current);
  });
 }
 async function refreshResource(current:()=>boolean){const value=await sshInvoke<ComputeResourceState>('compute.resource.status',{});if(current())onResourceChange?.(value,t('SSH 基础连接'));}
 async function closeConnection(){
  if(!connection||connection.status==='closed'||flight.current||askingToClose.current)return;
  const {connectionId}=connection,ticket=generation.current;
  askingToClose.current=true;
  try{
   if(!await confirm({title:t('断开 SSH 主连接'),target:request.profileName?request.profileName+' · '+connectionId:connectionId,
    consequence:t('此连接上的 Shell 和服务通道将关闭。远端已提交作业继续运行。'),confirmLabel:t('断开主连接'),tone:'danger',testId:'ssh-connection-close-confirm'}))return;
  }finally{askingToClose.current=false;}
  if(!alive.current||ticket!==generation.current||!latest.current.visible||latest.current.resourceScope!==resourceScope||latest.current.selected!==connectionId||!sameTerminalRequest(request,latest.current.request)||latestConnection.current?.connectionId!==connectionId||latestConnection.current.status==='closed')return;
  await action(async current=>{
   const value=await sshInvoke<SshConnectionState&{closed?:boolean}>('compute.sshConnection.close',{connectionId});
   if(!current())return;
   if(!verifiedSshConnection(value)||!sameWorkspaceTarget(value,connection))throw Error('ssh_connection_changed');
   accept(value);
   if(value.status!=='closed'||value.closed!==true){setNotice(t('连接关闭尚未确认，请刷新原连接。'));return;}
   setShells([]);setShellId('');setVisitedShells(new Set());setService(null);
   if(viewId)onConnectionClosed?.(viewId,connectionId);
   toast.show({message:t('SSH 连接已关闭')});
   await refreshResource(current);
  });
 }
 const sameLogin=connection?.connectionId===login.current.connectionId&&(connection.loginRequestId===undefined||connection.loginRequestId===login.current.requestId);
 // A failed original login can first reject completion, then publish its actual
 // startup failure. Keep that bound failure visible instead of its derivative
 // "connection changed" diagnostic; a foreign response still fails identity checks.
 const failedConnectionCode=sameLogin&&connection&&['unavailable','requires_review','unsupported'].includes(connection.status)?connection.error?.code:undefined;
 const failureReplacesDiagnostic=failedConnectionCode&&diagnostic&&diagnostic.connectionId===connection?.connectionId&&diagnostic.requestId===login.current.requestId&&['compute.sshConnection.completeLogin','compute.sshConnection.loginStatus'].includes(diagnostic.action)&&['ssh_connection_changed','ssh_authentication_unconfirmed'].includes(diagnostic.code);
 const workflowIssue=diagnostic?.action===workflowAction&&diagnostic.workflowScope===resourceScope&&diagnostic.connectionId===selected&&!workflowBound?diagnostic:null;
 const updateIssue=diagnostic?.action==='compute.managed.updateService'&&diagnostic.connectionId===selected&&diagnostic.requestId===login.current.requestId&&retryableUpdateReview(diagnostic.code)?diagnostic:null;
 const visibleDiagnostic=diagnostic?.action===workflowAction||updateIssue?null:failureReplacesDiagnostic?{...diagnostic,code:failedConnectionCode,message:t(sshConnectionMessage(failedConnectionCode))}:diagnostic;
 const openIssue=login.current.awaitingOpen&&visibleDiagnostic?.action==='compute.sshConnection.open'&&visibleDiagnostic.requestId===login.current.requestId?visibleDiagnostic:null;
 const error=visibleDiagnostic?.code||(sameLogin?connection?.error?.code:undefined);
 const privateLogin=!request.exact||!request.sessionId&&!!connection?.loginRequestId;
 const manualHandoff=privateLogin&&connection?.status==='authenticating'&&connection.capabilities.manualHandoff===true;
 const resumingFromTab=request.tabSession===true&&connection?.status==='authenticating'&&connection.authentication==='pending'&&!!connection.loginRequestId;
 const canContinue=!manualHandoff&&privateLogin&&!!connection&&['authenticating','authenticated'].includes(connection.status)&&!login.current.finished&&
  (resumingFromTab||login.current.automaticSuspended||login.current.attempt.requiresContinue)&&!!loginState&&['waiting_authentication','failed'].includes(loginState.status);
 const configure=(section?:'service'|'environment')=>{const profileId=connection?.profileId||request.profileId,profileVersion=connection?.profileVersion||request.version;if(profileId&&profileVersion)onConfigureSsh?.({profileId,profileVersion,...section?{section}:{}},connection?.connectionId,shell?.sessionId);};
 const visibleReadDiagnostic=readDiagnostic&&readDiagnostic.connectionId===selected&&readDiagnostic.sessionId===shell?.sessionId&&login.current.connectionId===selected?readDiagnostic:null;
 const visibleGeometry=geometry&&geometry.connectionId===selected&&geometry.sessionId===shell?.sessionId&&geometry.ownerEpoch===shell?.ownerEpoch?geometry:null;
 const visibleInventory=inventoryError?.id===selected&&inventoryError.scope===resourceScope?inventoryError:null;
 const connectionIssue=error||(sameLogin&&connection?.status==='unsupported'?'ssh_multiplex_unsupported':undefined);
 const timeoutInLogin=connectionIssue==='ssh_control_timeout';
 const serviceIssue=ready?ownService?.error?.code:undefined;
 const canRepairEnvironment=!!serviceIssue&&['python_start_failed','python_unsupported','sqlite_unavailable','environment_activation_failed','python_response_timeout'].includes(serviceIssue);
 const runtime=ownService?.runtimeComparison;
 const newerWorker=runtime?.release?.order==='remote_newer';
 const canUpdateService=serviceReady&&!servicePending&&!serviceReadIssue&&runtime?.status==='different'&&!!runtime.remoteRuntimeId&&!newerWorker;
 const updateReview=useServiceUpdateReview(visible&&ready&&hosted&&connection&&canUpdateService?JSON.stringify([resourceScope,request.nonce,connection.connectionId,connection.profileVersion,ownService?.serviceId,runtime?.remoteRuntimeId,runtime?.bundledRuntimeId]):'',request.profileName||connection?.profileId||'');
 const versionUnconfirmed=!!(ready&&hosted&&serviceReady&&ownService&&!serviceReadIssue&&(!runtime||runtime.status==='unconfirmed'));
 const managedServiceUnconfirmed=!!(ready&&hosted&&!serviceIssue&&ownService&&
  (ownService.status==='unknown'||ownService.status==='connected'&&!ownService.workflowReady));
 const reviewServiceSettings=onConfigureSsh&&<Button disabled={busy} onClick={()=>configure('service')}>{t('核对作业服务')}</Button>;
 async function checkDesktopUpdate(){
  setDesktopUpdate('checking');setDesktopUpdateDiagnostic('');
  const fail=(error:unknown)=>{
   if(!alive.current)return;
   setDesktopUpdate('error');
   setDesktopUpdateDiagnostic(operationErrorMessage('compute.check-desktop-update',error,t('检查或安装更新失败。')));
  };
  try{const result=await invoke<UpdateState>('updates.check',{});if(result.phase==='error')fail(Error('desktop_update_check_failed'));else if(alive.current)setDesktopUpdate(result.phase);}
  catch(error){fail(error);}
 }
 const desktopUpdateControl=<><Button data-testid="ssh-check-desktop-update" disabled={desktopUpdate==='checking'} onClick={()=>void checkDesktopUpdate()}>{t('检查本地桌面更新')}</Button>
  {desktopUpdate&&<span role="status">{desktopUpdateDiagnostic||t(desktopUpdate==='current'?'当前已是最新版本。':desktopUpdate==='available'||desktopUpdate==='ready'?'有新版本可用。':desktopUpdate==='checking'?'正在检查更新…':desktopUpdate==='disabled'?'安装到 Windows 工作区后可检查更新。':desktopUpdate==='unpublished'?'发布源暂未提供可访问的更新清单。':'请在设置的更新页查看进度。')}</span>}</>;
 async function maintainService(update=false){
  if(!connection||connection.connectionId!==latest.current.selected||!latest.current.visible||!ready||!hosted||update&&!canUpdateService)return;
  const serviceAction=update?'compute.managed.updateService':'compute.managed.configureService';
  await action(async active=>{
   const current=()=>active()&&latest.current.visible&&latest.current.resourceScope===resourceScope;
   const base={connectionId:connection.connectionId,profileId:connection.profileId,profileVersion:connection.profileVersion};
   let next:PublishedSshResource|undefined;
   if(update&&runtime?.remoteRuntimeId){
    const target={...base,expectedRuntimeId:runtime.remoteRuntimeId,bundledRuntimeId:runtime.bundledRuntimeId};
    next=await updateReview.reviewAndUpdate(current,
     ()=>invoke<ServiceUpdateReview>('compute.managed.reviewServiceUpdate',target),
     approvalId=>managedSshServices.update({...target,approvalId}));
    if(!next)return;
   }else next=await sshInvoke<PublishedSshResource>('compute.managed.configureService',base);
   if(!current())return;
   if(!next||!sameWorkspaceTarget(next,base))throw Error('ssh_service_status_unconfirmed');
   setPublication(next);
  },'terminal',update?'compute.managed-update-service':'compute.console-prepare-service',serviceAction);
 }
 const reviewService=!serviceReady&&serviceIdentityUnconfirmed(serviceIssue);
 const serviceWarning=ready&&serviceReady&&!!ownService?.warnings?.length;
 const serviceActionDiagnostic=visibleDiagnostic?.action==='compute.managed.configureService'||visibleDiagnostic?.action==='compute.managed.updateService';
 const canPrepareService=!!(ready&&hosted&&!serviceReady&&!servicePending&&!serviceReadIssue&&!serviceIssue&&ownService?.status!=='unknown');
 const showConnectionIssue=!!connectionIssue&&!(serviceActionDiagnostic&&serviceIssue&&connectionIssue===serviceIssue);
 const issues=[
  showConnectionIssue?{
   id:'ssh-login-error',
   summary:openIssue?openIssue.message:t(visibleDiagnostic?.action==='compute.managed.publish'?'托管结果待核对':
    visibleDiagnostic?.action==='compute.sshConnection.openShell'?'终端通道需要核对':
    serviceActionDiagnostic?'作业服务需要核对':'SSH 连接需要核对'),
   content:<>
    <p>{visibleDiagnostic?.message||t(sshConnectionMessage(connectionIssue))}</p>
    <div className="ssh-diagnostic-meta">
     {visibleDiagnostic&&<span data-testid="ssh-error-action">{t(sshActionLabel(visibleDiagnostic.action))}</span>}
      <code data-testid="ssh-error-code">{visibleDiagnostic?.code||sshConnectionCode(connectionIssue)}</code>
     {visibleDiagnostic?.reference&&<code data-testid="ssh-error-operation">{visibleDiagnostic.reference}</code>}
    </div>
    <div className="ssh-diagnostic-actions">
     {['worker_protocol_incompatible','ssh_service_desktop_update_available'].includes(connectionIssue||'')&&desktopUpdateControl}
      {onConfigureSsh&&<button type="button" className="button" data-testid="ssh-error-edit" onClick={()=>configure(serviceActionDiagnostic?'service':undefined)}>{t(serviceActionDiagnostic?'核对作业服务':'编辑此连接')}</button>}
     {connection?.status==='unsupported'&&onPlainSsh&&<button type="button" className="button" data-testid="ssh-use-plain" onClick={onPlainSsh}>{t('打开普通 SSH 终端')}</button>}
    </div>
   </>,
  }:null,
  workflowIssue?{
   id:'ssh-workflow-error',summary:t('当前流程的作业服务待接入'),
   content:<><p>{workflowIssue.message}</p><div className="ssh-diagnostic-meta"><span>{t('用于当前流程')}</span><code>{workflowIssue.code}</code></div></>,
  }:null,
  visibleReadDiagnostic&&!(timeoutInLogin&&visibleReadDiagnostic.code==='ssh_control_timeout')?{
   id:'ssh-read-observation',
   summary:t('终端输出读取失败'),
   content:<><p>{visibleReadDiagnostic.message}</p><code data-testid="ssh-read-error-code">{visibleReadDiagnostic.code}</code></>,
  }:null,
   serviceReadIssue||managedServiceUnconfirmed?{
   id:'ssh-service-status-pending',summary:t('作业服务状态待核对'),
    content:serviceReadIssue?<><p>{t('暂时无法获取最新状态；保留最近观测。')}</p><code data-testid="ssh-service-status-error-code">{serviceReadIssue.code}</code></>:
     <><p>{t('作业服务尚未就绪，请核对当前状态。')}</p>{reviewServiceSettings}</>,
  }:null,
  (serviceIssue||serviceWarning)?{
   id:serviceIssue?'ssh-worker-error':'ssh-worker-warning',
   summary:t(reviewService?'作业服务身份待核对':serviceIssue?'作业服务需要核对':'工具清单待核对'),
   content:<>
    {reviewService&&<p data-testid="ssh-service-identity-notice">{t(shell?.alive===true?'SSH 认证有效；作业服务身份尚未核对，当前终端保留。':'SSH 认证有效；作业服务身份尚未核对。')}</p>}
    {serviceIssue&&<p>{t(serviceErrorMessage(serviceIssue))}</p>}
    {workspaceRecoveryCode(serviceIssue)&&connection&&<button type="button" className="button" data-testid="ssh-service-review-workspace" disabled={busy}
     onClick={()=>setWorkspaceReview({target:connection,scope:resourceScope,nonce:request.nonce,changing:true,serviceRecovery:hosted?'terminal':'settings'})}>{t('核对原工作区与作业服务')}</button>}
    {!showConnectionIssue&&serviceActionDiagnostic&&serviceIssue===visibleDiagnostic?.code&&visibleDiagnostic?.reference&&<code data-testid="ssh-error-operation">{visibleDiagnostic.reference}</code>}
    {['worker_protocol_incompatible','ssh_service_desktop_update_available'].includes(serviceIssue||'')&&desktopUpdateControl}
    {serviceWarning&&<p>{t('工具清单待核对，可继续由 Agent 协助配置环境。')}</p>}
    {serviceIssue&&!canRepairEnvironment&&onServiceEnvironmentHelp&&lessonTarget&&<button type="button" className="button" data-testid="ssh-service-agent-help" data-guide-target="ssh-service-repair" onClick={()=>onServiceEnvironmentHelp(lessonTarget)}>{t('让 Agent 配置')}</button>}
    {serviceIssue&&onConfigureSsh&&<button type="button" className="button" data-testid="ssh-service-review" onClick={()=>configure('service')}>{t('核对作业服务')}</button>}
    {canRepairEnvironment&&onConfigureSsh&&<button type="button" className="button" data-testid="ssh-service-edit-environment" onClick={()=>configure('environment')}>{t('编辑作业服务 Python 环境')}</button>}
    {serviceIssue&&hosted&&ownService?.status!=='unknown'&&<button type="button" className="button" disabled={busy||servicePending||!!serviceReadIssue} data-testid="ssh-service-retry" onClick={()=>void maintainService()}>{t('重试作业服务')}</button>}
   </>,
  }:null,
  visibleInventory?{
   id:'ssh-inventory-observation',
   summary:t('终端列表暂未刷新。'),
   content:<code>{visibleInventory.code}</code>,
  }:null,
  visibleGeometry&&!(visibleGeometry.code==='ssh_control_timeout'&&(timeoutInLogin||visibleReadDiagnostic?.code==='ssh_control_timeout'))?{
   id:'ssh-resize-observation',
   summary:t('终端显示尺寸尚未同步。'),
   content:<code>{visibleGeometry.code}</code>,
  }:null,
 ].filter(issue=>issue!==null);
 const profileName=request.profileName||t('SSH 终端');
 const connectionStatus=openIssue?(openIssue.code==='terminal_open_unknown'?'unknown':'failed'):connection?.status||'connecting';
 const statusLabel=(openIssue?.code==='terminal_open_unknown'?t('等待登录回执'):t(sshStateLabel(connectionStatus)))+(connection&&connection.profileVersion!==request.version?' · '+t('原版本连接'):'');
 const canRelogin=!!openIssue&&!request.exact||!!connection&&['unavailable','closed','requires_review','unsupported'].includes(connection.status);
 const canClose=!!connection&&connection.status!=='closed';
 const chooseConnection=!request.exact&&viewCurrent&&!selected&&listed&&candidates.length>1;
 const publishing=pendingAction==='publish';
 const reviewingWorkspace=pendingAction==='workspace';
 const publicationLabel=t(reviewingWorkspace?'正在核对目录…':publishing?'正在托管…':manualHandoff?'登录完成，交由 AIMatterLab 管理':'交由 AIMatterLab 管理');
 const loginTip=loginState?.status==='failed'?t('原登录未完成，请核对提示后继续。'):loginState?.status==='checking'?t('正在检查原登录，请稍候。'):
  manualHandoff?t('请在私有终端完成验证，按网关提示选择资产和登录节点。看到节点的命令提示符后再交接。'):
  connectionStatus==='authenticating'?t('请在原终端完成密码或验证码输入。'):null;
 const serviceProgress=ready&&servicePending&&!serviceReadIssue?<div className="ssh-worker-preparing" data-testid="ssh-worker-preparing" data-guide-target="ssh-service-progress" role="status">
  <span>{t(ownService?.status==='unknown'?'作业服务接入结果待确认':ownService?.status==='connected'?'作业服务通道已连接，工具尚未就绪':servicePhaseMessage(ownService?.phase))}</span>
  {ownService?.status==='connecting'&&<progress max={transfer?.total??1} value={transfer?.completed} aria-label={t('正在准备作业服务…')}/>}
  {transfer&&<span title={transfer.completed.toLocaleString()+' / '+transfer.total.toLocaleString()+' B'}>{transfer.percent}%</span>}
 </div>:null;
 const statusMessage=notice||(chooseConnection?t('在底部标签选择已有终端。'):null);
 const parentLane=canViewAuth?'auth':'connection';
 const parentKey=connection?managedTerminalKey(connection.connectionId,parentLane):undefined;
 const managedShellKey=(item:Shell)=>managedTerminalKey(connection!.connectionId,'shell',item.sessionId);
 const localTabs:TerminalTab[]=connection&&!(connection.status==='closed'&&connection.closed===true)?[{
  key:parentKey!,label:profileName+' · '+t(canViewAuth?'SSH 登录终端':'SSH 基础连接')+' · '+connection.connectionId.slice(0,8),disabled:busy,
 },...(ready?selectableShells.map(item=>({key:managedShellKey(item),label:profileName+' · '+shellLabel(item),
  description:t(item.expired?'已过期':item.alive===true?'运行中':item.alive===null?'状态未知':'已结束'),conversationScoped:item.conversationTerminal===true,disabled:busy})):[])]:[];
 const connectionTabs=chooseConnection?candidates.map(value=>({
  key:managedTerminalKey(value.connectionId,value.status==='authenticating'||value.retainedAuthOutput?'auth':'connection'),
  label:profileName+' · '+value.connectionId.slice(0,8),description:t(sshStateLabel(value.status)),disabled:busy,
 })):[];
 const tabs=chooseConnection?connectionTabs:localTabs;
 const selectedKey=selectedShell?managedShellKey(selectedShell):parentKey;
 function selectTab(key:string){
  if(flight.current||!sameTerminalRequest(viewRequest.current,latest.current.request))return;
  if(chooseConnection){const index=connectionTabs.findIndex(tab=>tab.key===key);if(index>=0){generation.current++;resumeConnection(candidates[index]);}return;}
  if(!connection||!ready&&key!==parentKey)return;
  if(key===selectedKey)return;
  const next=selectableShells.find(item=>managedShellKey(item)===key);
  if(!next&&key!==parentKey)return;
  login.current.shellChosen=true;login.current.restoreShell=false;exactShell.current=undefined;
  setNotice('');setViewAuth(canViewAuth&&!next);setShellId(next?.sessionId||'');
 }
 const tabSignature=JSON.stringify(tabs);
 useEffect(()=>{if(viewId)onSurface?.(viewId,{tabs,selected:selectedKey,select:selectTab,connectionId:connection?.connectionId||request.connectionId,scope:resourceScope,provider});},
  [viewId,onSurface,tabSignature,selectedKey,resourceScope,provider,request.nonce,connection?.connectionId,canViewAuth,ready]);
 function menuAction(run:()=>void){
  closeDisclosure(moreDetails.current,true);
  run();
 }
 const useForWorkflow=()=>{
  if(!canUseForWorkflow||!onUseForWorkflow||!connection)return;
  const scope=resourceScope;
  void action(async current=>{
   if(!current()||latest.current.selected!==connection.connectionId)return;
   try{
    const receipt=await onUseForWorkflow({connectionId:connection.connectionId,profileId:connection.profileId,profileVersion:connection.profileVersion});
    if(receipt&&typeof receipt==='object'&&'status' in receipt&&receipt.status==='unconfirmed')throw Error('ssh_service_workflow_unconfirmed');
   }catch(error){if(current()&&latest.current.resourceScope===scope)report(error,workflowAction);}
  });
 };
 const panel=<section className="shared-terminal-panel ssh-connection-panel" data-testid="ssh-connection-panel" onPointerDown={event=>{
  if(!moreDetails.current?.contains(event.target as Node))closeDisclosure(moreDetails.current);
  if(!statusDetails.current?.contains(event.target as Node))closeDisclosure(statusDetails.current);
 }}>
  <div className="shared-terminal-toolbar ssh-connection-toolbar" role="group" aria-label={t('SSH 连接操作')}>
   <div className="ssh-connection-identity">
    <strong title={profileName}>{profileName}</strong>
    <span className="ssh-connection-state" data-state={connectionStatus} data-testid="ssh-connection-status" role="status" title={statusLabel}>{statusLabel}</span>
   </div>
    {(ready||manualHandoff)&&(hosted?<span className="ssh-managed-status" data-testid="ssh-managed-status" role="status" title={t('已由 AIMatterLab 管理')}><Check size={16} aria-hidden="true"/>{t('已托管')}</span>:
      <button type="button" className="button primary ssh-host-action" data-testid="ssh-publish-resource" data-guide-target={ready?'ssh-handoff':undefined} disabled={busy||loginBusy} aria-label={publicationLabel} aria-busy={reviewingWorkspace||publishing} onClick={()=>manualHandoff?void confirmHandoff():void publishConnection()}>
      {reviewingWorkspace||publishing?<RefreshCw size={15} aria-hidden="true"/>:<Server size={15} aria-hidden="true"/>}
     <span className="ssh-host-label" aria-hidden="true">{publicationLabel}</span>
       <span className="ssh-host-short-label" aria-hidden="true">{t(reviewingWorkspace?'正在核对':publishing?'正在托管…':manualHandoff?'交接':'托管')}</span>
    </button>)}
   {canContinue&&<button type="button" className="button ssh-recovery-action" data-testid="ssh-login-continue" data-guide-target="ssh-continue" disabled={busy||loginBusy} onClick={()=>void continueLogin()}>{t('继续原登录')}</button>}
   {canRelogin&&<button type="button" className="button ssh-recovery-action" data-testid="ssh-login-retry" disabled={busy} onClick={()=>void open(true)}>{t(openIssue?'重试':'重新登录')}</button>}
   <div className="ssh-toolbar-actions">
    <Button variant="icon" size="sm" className="icon-button ssh-toolbar-icon" data-testid="ssh-login-refresh" disabled={busy} aria-label={t('刷新')} onClick={()=>{void refresh();void observeOriginalLogin();}}><RefreshCw size={16} aria-hidden="true"/></Button>
    {onConfigureSsh&&<Button variant="icon" size="sm" className="icon-button ssh-toolbar-icon" data-testid="ssh-edit-connection" data-guide-target="ssh-edit" disabled={busy} aria-label={t('连接设置')} onClick={()=>configure()}><Settings2 size={16} aria-hidden="true"/></Button>}
    {(ready||canClose)&&<Disclosure className="ssh-disclosure" ref={moreDetails} onBlur={disclosureBlur} onKeyDown={disclosureKeyDown}
     summary={<Ellipsis size={18} aria-hidden="true"/>} summaryTooltip={t('更多')}
     summaryProps={{className:'icon-button ssh-toolbar-icon','data-testid':'ssh-more','aria-label':t('更多')}}>
     <div className="ssh-popover ssh-action-popover">
     {ready&&selectedShell&&<button type="button" className="button" data-testid="ssh-open-shell" disabled={busy||openingShell} onClick={()=>menuAction(()=>void openShell())}>{t('另开终端')}</button>}
      {ready&&selectedShell&&<button type="button" className="button danger" data-testid="ssh-shell-close" disabled={busy||openingShell} onClick={()=>menuAction(()=>void closeShell())}>{t('关闭终端')}</button>}
      {ready&&hosted&&<button type="button" className="button" data-testid="ssh-workspace-change" disabled={busy} onClick={()=>menuAction(()=>void publishConnection(true))}>{t('更换远端总工作区')}</button>}
      {canClose&&<button type="button" className="button danger" data-testid="ssh-connection-close" disabled={busy} onClick={()=>menuAction(()=>void closeConnection())}>{t('断开主连接')}</button>}
     </div>
    </Disclosure>}
   </div>
  </div>
  {issues.length>0?<div className="ssh-status-strip ssh-diagnostics" data-testid="ssh-diagnostics">
   <TriangleAlert size={15} aria-hidden="true"/>
   <span className="ssh-diagnostic-title" role={connectionIssue?'alert':'status'} title={issues[0].summary}>{issues[0].summary}</span>
   {issues.length>1&&<span className="ssh-diagnostic-count">+{issues.length-1}</span>}
   {(serviceReadIssue||managedServiceUnconfirmed)&&<button type="button" className="button ssh-details-toggle" data-testid="ssh-service-status-retry" disabled={busy} onClick={()=>void refresh()}>{t('重读服务状态')}</button>}
   {ready&&serviceReady&&<span data-testid="ssh-worker-ready" className="ssh-diagnostic-title" role="status">{t(serviceWarning?'作业服务已连接':'作业服务可用')}</span>}
   {workflowIssue&&canUseForWorkflow&&<button type="button" className="button ssh-details-toggle" data-testid="ssh-use-for-workflow" disabled={busy} onClick={useForWorkflow}>{t('用于当前流程')}</button>}
   {canRepairEnvironment&&onServiceEnvironmentHelp&&lessonTarget&&<button type="button" className="button ssh-details-toggle" data-testid="ssh-service-agent-help" data-guide-target="ssh-service-repair" onClick={()=>onServiceEnvironmentHelp(lessonTarget)}>{t('让 Agent 配置')}</button>}
   <Disclosure className="ssh-disclosure" ref={statusDetails} onBlur={disclosureBlur} onKeyDown={disclosureKeyDown}
    summary={t('详情')} summaryProps={{className:'button ssh-details-toggle','data-testid':'ssh-diagnostic-toggle'}}>
    <div className="ssh-popover ssh-diagnostic-popover">
     {issues.map(issue=><section key={issue.id} data-testid={issue.id}><strong>{issue.summary}</strong>{issue.content}</section>)}
     {statusMessage&&<p>{statusMessage}</p>}
     {serviceProgress}
    </div>
   </Disclosure>
  </div>:loginTip||statusMessage||serviceProgress||serviceReady||canPrepareService?<div className="ssh-status-strip" data-guide-target={serviceReady?'ssh-service-progress':undefined}>
   {statusMessage?<span role="status">{statusMessage}</span>:loginTip?<span data-testid="ssh-login-progress" role="status">
    <span>{loginTip}</span>
     {loginState?.phase&&loginState.phase!=='waiting_authentication'&&<> · {t(sshActionLabel(loginState.phase))}</>}
    {connectionStatus==='authenticating'&&loginState?.status!=='checking'&&<> {t('认证信息不会交给 Agent。')}</>}
   </span>:null}
   {serviceProgress}
   {ready&&serviceReady&&<span data-testid="ssh-worker-ready" role="status">{t(serviceWarning?'作业服务已连接':'作业服务可用')}</span>}
   {canPrepareService&&<button type="button" className="button ssh-details-toggle" data-testid="ssh-service-prepare" disabled={busy} onClick={()=>void maintainService()}>{t('准备作业服务')}</button>}
   {canUseForWorkflow&&<button type="button" className="button ssh-details-toggle" data-testid="ssh-use-for-workflow" data-guide-target="ssh-use-for-workflow" disabled={busy} onClick={useForWorkflow}>{t('用于当前流程')}</button>}
  </div>:null}
  {!connection&&!notice&&(!listed||busy)&&<LoadingState className="shared-terminal-empty" label={t('正在打开终端…')}/>}
  {connection&&canViewAuth&&(showAuth||visitedAuth===selected)&&<ChannelTerminal key={managedTerminalKey(selected,'auth')} connection={connection} visible={showAuth} resourceScope={resourceScope} onGeometry={setGeometry} inputState={authInput.current} onConnection={acceptAuthObservation} onShell={()=>{}} onError={report}/>}
  {renderConnection&&selectableShells.filter(item=>visible&&item.sessionId===selectedShell?.sessionId||visitedShells.has(item.sessionId)).map(item=>{
   const show=visible&&item.sessionId===selectedShell?.sessionId;
   return <ChannelTerminal key={managedTerminalKey(renderConnection.connectionId,'shell',item.sessionId)} connection={renderConnection} shell={item} visible={show} resourceScope={resourceScope} onGeometry={setGeometry} inputState={shellInput.current} onConnection={accept}
    onShell={next=>setShells(old=>old.map(item=>item.sessionId===next.sessionId&&item.ownerEpoch===next.ownerEpoch&&
     (item.alive!==next.alive||item.expired!==next.expired||item.owner!==next.owner||item.humanInputSequence!==next.humanInputSequence)?{...item,...next}:item))}
    onError={report} onReadError={reportRead} onReadSuccess={confirmRead}/>;
  })}
  {ready&&!selectedShell&&(!canViewAuth||!viewAuth)&&<EmptyState className="shared-terminal-empty" title="SSH 已登录。"
   body={connection.terminalSessionIds.length>0&&login.current.restoreShell?<LoadingState label={t('正在打开终端…')}/>:selectableShells.length?t('在底部标签选择已有终端。'):t('当前没有打开的终端。')}
   action={<Button data-testid="ssh-open-shell" disabled={busy||openingShell} onClick={()=>void openShell()}>{t('打开终端')}</Button>}/>}
  {versionUnconfirmed&&<Disclosure className="ssh-runtime-difference" data-testid="ssh-service-version-unconfirmed" data-guide-target="ssh-service-version" forceOpen={request.reviewServiceVersion===true} summary={t('作业服务实现版本尚未核对')}>
    <Button disabled={busy} onClick={()=>void refresh()}>{t('重读服务状态')}</Button>{reviewServiceSettings}
  </Disclosure>}
  {ready&&runtime?.status==='different'&&<Disclosure className="ssh-runtime-difference" data-testid="ssh-service-version-difference" data-guide-target="ssh-service-version" forceOpen={request.reviewServiceVersion===true} summary={t('作业服务版本不同')}>
   <p>{t('当前桌面已连接此版本。需要与远端版本配套的功能时，请更新本地桌面。')}</p>
   {newerWorker&&<p>{t('远端作业服务比本地桌面版本新')}</p>}
   <p>{t('远端版本')} · <code>{runtime.release?.remoteVersion||runtime.remoteRuntimeId}</code>{runtime.remoteManifestSha256&&<> · <code>{runtime.remoteManifestSha256}</code></>}</p>
   {!newerWorker&&runtime.jobRecordsCompatible===false&&<Notice severity="warning">{t('此次更新涉及作业记录格式变化，升级前将核对原任务的追踪情况。')}</Notice>}
   <p>{t('随包版本')} · <code>{runtime.release?.bundledVersion||runtime.bundledRuntimeId}</code>{runtime.bundledManifestSha256&&<> · <code>{runtime.bundledManifestSha256}</code></>}</p>
   {desktopUpdateControl}
   {updateIssue&&<Notice compact severity="warning" data-testid="service-update-review-failed">{updateIssue.message}{updateIssue.reference&&<> <code>{updateIssue.reference}</code></>}</Notice>}
    {!newerWorker&&<button type="button" className="button" data-testid="ssh-managed-service-update" disabled={busy||!canUpdateService} onClick={()=>void maintainService(true)}>{t(updateReview.retry?'重新核对托管任务':runtime.release?.order==='bundled_newer'?'更新此连接的作业服务':'切换到本地随包的服务构建')}</button>}
  </Disclosure>}
   {updateReview.dialog}
   {workspaceReview&&currentWorkspaceReview(workspaceReview)&&<ResourceWorkspaceReview key={workspaceReview.nonce+workspaceReview.target.connectionId} target={workspaceReview.target} resourceName={profileName} initial={workspaceReview.preview} initialError={workspaceReview.initialError} resumeHandoff={workspaceReview.resumeHandoff} changing={workspaceReview.changing} serviceRecovery={workspaceReview.serviceRecovery}
   isCurrent={()=>currentWorkspaceReview(workspaceReview)} onClose={()=>{setWorkspaceReview(null);if(!workspaceReview.changing&&lessonTarget)onHandoffLesson?.('ssh-login',lessonTarget);}} onConfirmed={async (receipt,action)=>{
    if(!workspaceReview.changing&&action!=='migration')await publish(()=>currentWorkspaceReview(workspaceReview));
    if(currentWorkspaceReview(workspaceReview)){
     setWorkspaceReview(null);
     setNotice(action==='migration'?migrationActivationMessage(receipt.migrationActivation):workspaceReview.serviceRecovery?t('工作区已确认。作业服务尚未启动或停止。'):t('远端总工作区')+' · '+receipt.root);
     void refresh();
    }
   }}/>}
 </section>;
 return viewId?panel:<TerminalTabs tabs={tabs} selected={selectedKey} onSelect={selectTab}>{panel}</TerminalTabs>;
}
