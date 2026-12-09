import {useToast} from '../../ui/Toast';
import {useCallback,useEffect,useRef,useState} from 'react';
import TerminalTabs,{type TerminalTab} from './TerminalTabs';
import {connectionHasTerminal,hasAuthTerminal,managedTerminalKey,nextTerminalKey,orderTerminalKeys,sharedTerminalKey,shellForConnection,shellInScope,standaloneTerminal} from './terminal-tabs.mjs';
import {verifiedSshConnection,sshStateLabel} from '../compute/ssh-connection-types';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import Notice from '../../ui/Notice';
import Tooltip from '../../ui/Tooltip';
import {EmptyState,LoadingState} from '../../ui/States';
import {Terminal} from '@xterm/xterm';
import {createHumanInputWriter} from './human-input.mjs';
import {FitAddon} from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {readTerminalAppearance} from './terminal-appearance';
import {invoke} from '../../api/studio';
import {markOperationError,operationErrorMessage,operationErrorReference,type OperationId} from '../../api/operation-diagnostics';
import {computeResources,sshService} from '../../api/compute-resources';
import type {ComputeResourceState,ResourceWorkspaceReference,SharedTerminalResizeRequest,SharedTerminalSession,SshConnectionState,SshServiceState} from '../../../contracts/dto/compute';
import type {AgentProvider,Conversation} from '../../../contracts/dto/agent';
import type {TypedInvoke} from '../../../contracts/dto/ipc';
import {t} from "../../ui/i18n";
import './shared-terminal.css';
import {serviceDuration,serviceErrorMessage,servicePhaseMessage,serviceRejectedMessage,serviceTransfer,serviceVersion} from './ssh-service-presentation';
import SshConnectionPanel,{type HandoffLessonStage,type SshEnvironmentHelpTarget} from './SshConnectionPanel';

export type SharedTerminalRequest={nonce:string;kind:'local'|'ssh';mode:'interactive'|'key';clusterId?:string;profileId?:string;version?:number;profileName?:string;connectionId?:string;connectionMode?:'plain'|'managed';sessionId?:string;exact?:true;tabSession?:true;reviewServiceVersion?:true;reviewWorkspace?:'handoff'|'change';operationId?:OperationId};
type OpenTarget=Pick<SharedTerminalRequest,'kind'|'mode'|'clusterId'|'profileId'|'version'>;
const isManagedRequest=(request?:SharedTerminalRequest)=>request?.kind==='ssh'&&!!request.profileId&&request.connectionMode!=='plain';
type OpenRecovery={target:OpenTarget;scope:string;nonce?:string;provider?:AgentProvider;requestId:string;message:string};
type Session=SharedTerminalSession&{conversationTerminal?:boolean;currentConversation?:boolean;awaitingConversation?:boolean};
const invokeTyped:TypedInvoke=invoke;
type ReadResult=Session&{output:string;cursor:number;dropped:boolean};
function matchesResource(session:Session,resource?:ComputeResourceState|null){
 const ref=session.resource;
 return ref?.kind==='ssh-terminal'&&resource?.kind==='ssh-terminal'&&resource.status==='selected'&&resource.sessionId===session.sessionId&&
  resource.profileId===ref.profileId&&resource.profileVersion===ref.profileVersion;
}
const terminalCode=(error:unknown)=>String(error).slice(0,4096).match(/terminal_[a-z_]+/)?.[0];
function terminalMessage(error:unknown){
 const code=terminalCode(error);
 const messages:Record<string,string>={
  terminal_encryption_unavailable:'系统凭据存储暂不可用，无法创建共享终端。',
  terminal_context_changed:'会话或计算资源已切换，请重新附加终端。',
  terminal_scope_denied:'会话或计算资源已切换，请重新附加终端。',
  terminal_saved_connection_changed:'请先保存并重新选择此 SSH 连接。',
  terminal_client_namespace_required:'请核对 SSH 客户端与密钥所在的 Windows 或 WSL 环境。',
  terminal_route_review_required:'请先核对并保存 SSH 路由设置。',
  terminal_recovery_required:'原连接的状态尚未确认，原会话已保留。请先刷新会话列表，或明确另开新连接。',
  terminal_unavailable:'终端暂不可用，请检查会话状态；不会自动重开连接。',
  terminal_runtime_unavailable:'终端运行文件暂不可用，原会话已保留。请重新打开软件后核对会话。',
  terminal_start_failed:'终端启动未完成，原会话已保留。请刷新会话列表后重试。',
  terminal_session_limit:'终端会话数量已达上限。请核对已有会话后再打开。',
  terminal_session_exited:'终端进程已退出，请核对已有输出和退出状态。',
  terminal_owner_changed:'终端操作权已变化，请刷新会话状态后重试。',
  terminal_human_owned:'终端操作权已变化，请刷新会话状态后重试。',
  terminal_operation_failed:'终端操作未完成，连接记录仍保留。请刷新会话状态后重试。',
 };
 return t(messages[code||'']||'终端操作未完成，请刷新会话状态后重试。');
}
const inputErrorCodes=new Set(['terminal_input_unconfirmed','terminal_owner_changed','terminal_context_changed','terminal_scope_denied',
 'terminal_human_owned','terminal_session_exited','terminal_unavailable','terminal_invalid_request','terminal_service_active']);

type PanelProps={activeResource?:ComputeResourceState|null;activeResourceLabel?:string;connectionLabels?:Readonly<Record<string,string>>;provider?:AgentProvider;draftForHandoff?:(provider:AgentProvider)=>string|undefined;onConversationPrepared?:(conversation:Conversation,adoptedDraftId?:string)=>void;resourceScope?:string;onResourceChange?:(state:ComputeResourceState,label?:string)=>void;visible:boolean;request?:SharedTerminalRequest;canShare:boolean;onError:(error:unknown)=>void;onConfigureSsh?:(ref?:{profileId:string;profileVersion:number;section?:"service"|"environment"},connectionId?:string,sessionId?:string,mode?:SharedTerminalRequest['mode'])=>void;onServiceEnvironmentHelp?:(target:SshEnvironmentHelpTarget)=>void;onHandoffLesson?:(stage:HandoffLessonStage,target:SshEnvironmentHelpTarget)=>void;onUseForWorkflow?:(ref:ResourceWorkspaceReference)=>Promise<unknown>;onConnectResources?:()=>void;onPlainSsh?:()=>void};
export type TerminalSurface={tabs:TerminalTab[];selected?:string;select:(key:string,isCurrent?:()=>boolean)=>void;connectionId?:string;scope?:string;provider?:AgentProvider};
const legacyView='shared';
const managedView=(connectionId:string)=>JSON.stringify(['connection',connectionId]);
const initialRoute=(key:string):SharedTerminalRequest=>({nonce:key,kind:'ssh',mode:'interactive',connectionMode:'managed',exact:true,tabSession:true});
const terminalTarget=(request:SharedTerminalRequest)=>JSON.stringify([request.profileId,request.version]);
type DockTab=TerminalTab&{view:string;request?:SharedTerminalRequest};

export default function SharedTerminalPanel(props:PanelProps){
 const {visible,request,resourceScope,provider}=props;
 const [activeView,setActiveView]=useState(legacyView),[legacyRequest,setLegacyRequest]=useState<SharedTerminalRequest>();
 const transition=useRef(0);
 const [managedViews,setManagedViews]=useState<Record<string,SharedTerminalRequest>>({});
 const [surfaces,setSurfaces]=useState<Record<string,TerminalSurface>>({});
 const [knownConnections,setKnownConnections]=useState<SshConnectionState[]>([]),[connectionsListed,setConnectionsListed]=useState(false),[connectionsStale,setConnectionsStale]=useState(false);
 const [closedMasterIds,setClosedMasterIds]=useState<ReadonlySet<string>>(()=>new Set());
 const [catalogue,setCatalogue]=useState<{sessions:Session[];scope?:string;provider?:AgentProvider}>({sessions:[]});
 const connectionProfiles=useRef(new Map<string,string>());
 const listCurrent=useRef({visible,resourceScope,provider});listCurrent.current={visible,resourceScope,provider};
 const inventoryFlight=useRef<{scope?:string;provider?:AgentProvider;again:boolean}|null>(null);
 const mounted=useRef(false),lastIntent=useRef('');
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;inventoryFlight.current=null;};},[]);
 const refreshConnections=useCallback(async()=>{
  const {visible,resourceScope:scope,provider}=listCurrent.current;
  if(!visible||!mounted.current)return;
  const pending=inventoryFlight.current;
  if(pending&&pending.scope===scope&&pending.provider===provider){pending.again=true;return;}
  const ticket={scope,provider,again:false};inventoryFlight.current=ticket;
  const viewCurrent=()=>mounted.current&&listCurrent.current.visible&&listCurrent.current.resourceScope===scope&&listCurrent.current.provider===provider;
  const current=()=>inventoryFlight.current===ticket&&viewCurrent();
  try{
   const value=await invoke<{connections:SshConnectionState[]}>('compute.sshConnection.list',{});
   if(!current())return;
   if(!Array.isArray(value?.connections)||!value.connections.every(verifiedSshConnection))throw Error('terminal_unavailable');
   setKnownConnections(previous=>value.connections.map(connection=>{
     const prior=previous.find(item=>item.connectionId===connection.connectionId);
     return prior&&prior.revision>connection.revision?prior:connection;
    }));setConnectionsStale(false);
  }catch{if(current())setConnectionsStale(true);}
  finally{
   if(current())setConnectionsListed(true);
   if(inventoryFlight.current===ticket){inventoryFlight.current=null;if(ticket.again&&viewCurrent())void refreshConnections();}
  }
 },[]);
 useEffect(()=>{
  if(!visible){inventoryFlight.current=null;return;}
  void refreshConnections();
  const off=window.studio?.onEvent(event=>{if(event.method==='studio/sshConnectionChanged')void refreshConnections();});
  return ()=>off?.();
 },[visible,resourceScope,provider,refreshConnections]);
 const profileLabel=(connection:SshConnectionState)=>connectionProfiles.current.get(connection.profileId)||props.connectionLabels?.[connection.connectionId]||
  (props.activeResource?.connectionId===connection.connectionId?props.activeResourceLabel:undefined)||connection.profileId;
 const parentTab=(connection:SshConnectionState):TerminalTab=>{
  const auth=hasAuthTerminal(connection);
  const key=managedTerminalKey(connection.connectionId,auth?'auth':'connection');
  const label=profileLabel(connection)+' · '+(auth?t('SSH 登录终端'):t('SSH 基础连接'))+' · '+connection.connectionId.slice(0,8);
  return {key,label,description:label+' · '+t(sshStateLabel(connection.status))};
 };
 const reportSurface=useCallback((view:string,surface:TerminalSurface)=>{
  setSurfaces(previous=>({...previous,[view]:surface}));
 },[]);
 const intent=request;
 // The outer request is an explicit user entry, not the value of the tab selector.
 // Once consumed, changing tabs or collapsing the pane cannot replay it.
 useEffect(()=>{
  if(!visible||!intent||lastIntent.current===intent.nonce)return;
  if(intent.profileId&&intent.profileName)connectionProfiles.current.set(intent.profileId,intent.profileName);
  if(!isManagedRequest(intent)){
   if(intent.kind==='local'&&!intent.exact){lastIntent.current=intent.nonce;return;}
   transition.current++;
   lastIntent.current=intent.nonce;setLegacyRequest(intent);setActiveView(legacyView);return;
  }
  if(!connectionsListed)return;
  const compatible=knownConnections.filter(connection=>!closedMasterIds.has(connection.connectionId)&&connection.profileId===intent.profileId&&connection.profileVersion===intent.version&&connectionHasTerminal(connection));
  const hinted=compatible.find(connection=>connection.connectionId===intent.connectionId||!intent.connectionId&&intent.sessionId&&connection.terminalSessionIds.includes(intent.sessionId));
  const match=hinted||(!intent.exact&&!intent.connectionId&&!intent.sessionId&&compatible.length===1?compatible[0]:undefined);
  const exactId=match?.connectionId||intent.connectionId;
  const existing=exactId&&Object.keys(managedViews).find(key=>(surfaces[key]?.connectionId||managedViews[key].connectionId)===exactId);
  const pending=!intent.exact&&!match&&Object.keys(managedViews).find(key=>!surfaces[key]?.connectionId&&terminalTarget(managedViews[key])===terminalTarget(intent)&&!managedViews[key].exact);
  const key=existing||(match?managedView(match.connectionId):pending||JSON.stringify(['request',intent.nonce]));
  const anotherAction=intent.exact||intent.reviewWorkspace||intent.reviewServiceVersion||!managedViews[key];
  transition.current++;
  lastIntent.current=intent.nonce;
  if(anotherAction){
   // A failed catalogue read is not evidence that a second login is needed.
   const next=match?{...intent,connectionId:match.connectionId}:
    intent.exact||!connectionsStale&&!intent.connectionId&&!intent.sessionId?intent:{...intent,exact:true as const};
   setManagedViews(previous=>({...previous,[key]:next}));
  }
  setActiveView(key);
 },[visible,intent?.nonce,connectionsListed,connectionsStale,knownConnections]);
 const tabs:DockTab[]=(surfaces[legacyView]?.tabs||[]).map(tab=>({...tab,view:legacyView}));
 const managedTabs:DockTab[]=[];
 const represented=new Map<string,string>(),representedTabs=new Set<string>();
 for(const [view,viewRequest] of Object.entries(managedViews)){
  const surface=surfaces[view],connectionId=surface?.connectionId||viewRequest.connectionId;
  if(connectionId&&!represented.has(connectionId))represented.set(connectionId,view);
  const observation=knownConnections.find(connection=>connection.connectionId===connectionId);
  if(observation?.status==='closed'&&observation.closed===true)continue;
  for(const tab of surface?.tabs??[]){
   if(tab.conversationScoped&&(surface?.scope!==resourceScope||surface?.provider!==provider))continue;
   if(!representedTabs.has(tab.key)){managedTabs.push({...tab,view});representedTabs.add(tab.key);}
  }
 }
 for(const connection of knownConnections){
  if(closedMasterIds.has(connection.connectionId)||!connectionHasTerminal(connection))continue;
  const knownView=represented.get(connection.connectionId);
  if(knownView&&surfaces[knownView]?.tabs.length)continue;
  const tab=parentTab(connection),view=knownView||managedView(connection.connectionId);
  const route={...initialRoute(view),profileId:connection.profileId,version:connection.profileVersion,profileName:profileLabel(connection),connectionId:connection.connectionId};
  if(!representedTabs.has(tab.key))managedTabs.push({...tab,view,request:route});
  if(connection.status==='authenticated'&&connection.authentication==='verified')for(const session of catalogue.sessions){
   if(!session.sessionId||!shellForConnection(session,connection)||!shellInScope(session)||session.conversationTerminal&&(catalogue.scope!==resourceScope||catalogue.provider!==provider))continue;
   const key=managedTerminalKey(connection.connectionId,'shell',session.sessionId);
   managedTabs.push({key,view,label:profileLabel(connection)+' · '+(session.owner==='agent'||session.awaitingConversation?'Agent · '+t('终端'):t('我的终端'))+' · '+session.sessionId.slice(0,8),
    description:session.name,request:{...route,sessionId:session.sessionId}});
  }
 }
 const order=useRef<string[]>([]);
 const byKey=new Map([...tabs,...managedTabs].map(tab=>[tab.key,tab]));
 const ordered=orderTerminalKeys(order.current,byKey.keys());
 const available=ordered.map(key=>byKey.get(key)!);
 useEffect(()=>{order.current=ordered;},[ordered]);
 const active=surfaces[activeView];
 const onSelect=(key:string)=>{
  if(!listCurrent.current.visible)return;
  const tab=available.find(tab=>tab.key===key);
  if(!tab||tab.disabled)return;
  const ticket=++transition.current;
  if(tab.view===legacyView){
   if(activeView!==legacyView)setActiveView(legacyView);
   // If main refuses rebinding, preserve the prior shared terminal and show its diagnostic.
   surfaces[legacyView]?.select(key,()=>transition.current===ticket&&listCurrent.current.visible);
   return;
  }
  if(tab.request){
   const next={...tab.request,nonce:crypto.randomUUID()};
   setManagedViews(previous=>({...previous,[tab.view]:next}));
  }else surfaces[tab.view]?.select(key);
  setActiveView(tab.view);
 };
 const activeViewRef=useRef(activeView);activeViewRef.current=activeView;
 const choices=useRef(available);choices.current=available;
 const selectTab=useRef(onSelect);selectTab.current=onSelect;
 const closeConnectionView=useCallback((view:string,connectionId:string)=>{
  const current=choices.current;
  const first=current.findIndex(tab=>tab.view===view);
  const next=current.slice(first+1).find(tab=>tab.view!==view&&!tab.disabled)||
   current.slice(0,Math.max(0,first)).reverse().find(tab=>tab.view!==view&&!tab.disabled);
  setClosedMasterIds(old=>new Set([...old,connectionId]));
  setManagedViews(old=>Object.fromEntries(Object.entries(old).filter(([id])=>id!==view)));
  setSurfaces(old=>Object.fromEntries(Object.entries(old).filter(([id])=>id!==view)));
  if(activeViewRef.current!==view)return;
  setActiveView(legacyView);
  if(next)selectTab.current(next.key);
 },[]);
 useEffect(()=>{
  for(const [view,viewRequest] of Object.entries(managedViews)){
   const id=surfaces[view]?.connectionId||viewRequest.connectionId;
   if(id&&knownConnections.some(connection=>connection.connectionId===id&&connection.status==='closed'&&connection.closed===true))closeConnectionView(view,id);
  }
 },[knownConnections,managedViews,surfaces,closeConnectionView]);
 const showLegacy=useCallback(()=>setActiveView(legacyView),[]);
 const showRemainingManaged=useCallback(()=>{
  if(activeViewRef.current!==legacyView||!listCurrent.current.visible)return;
  const next=choices.current.find(tab=>tab.view!==legacyView&&!tab.disabled);
  if(next)selectTab.current(next.key);
 },[]);
 return <TerminalTabs tabs={available} selected={active?.selected} onSelect={onSelect}>
  <div className="terminal-view" hidden={activeView!==legacyView}>
   <LegacySharedTerminalPanel {...props} visible={visible&&activeView===legacyView} request={legacyRequest} tabbed managedTerminalCount={managedTabs.length}
    onShow={showLegacy} catalogueVisible={visible} onSurface={reportSurface} onNoSharedSession={showRemainingManaged} onCatalogue={setCatalogue} onRefreshConnections={refreshConnections} connectionsPending={!connectionsListed} connectionsStale={connectionsStale}/>
  </div>
  {Object.entries(managedViews).map(([view,viewRequest])=><div className="terminal-view" hidden={activeView!==view} key={view}>
   <SshConnectionPanel {...props} visible={visible&&activeView===view} request={viewRequest} viewId={view} onSurface={reportSurface} onConnectionClosed={closeConnectionView}
    onConfigureSsh={props.onConfigureSsh&&((ref,connectionId,sessionId)=>props.onConfigureSsh?.(ref,connectionId,sessionId,viewRequest.mode))}
    onPlainSsh={props.onPlainSsh??(()=>{transition.current++;setLegacyRequest({nonce:crypto.randomUUID(),kind:'ssh',mode:viewRequest.mode,profileId:viewRequest.profileId,version:viewRequest.version,
     profileName:viewRequest.profileName,connectionMode:'plain',operationId:'terminal.ssh-fallback-plain'});showLegacy();})}/>
  </div>)}
 </TerminalTabs>;
}
type LegacyProps=PanelProps&{tabbed?:boolean;catalogueVisible?:boolean;managedTerminalCount?:number;onShow?:()=>void;
 onSurface?:(id:string,surface:TerminalSurface)=>void;onNoSharedSession?:()=>void;onCatalogue?:(catalogue:{sessions:Session[];scope?:string;provider?:AgentProvider})=>void;onRefreshConnections?:()=>void;connectionsPending?:boolean;connectionsStale?:boolean};

type SharedView={view:Terminal;host:HTMLDivElement;cursor:number;resize:()=>void;stop:()=>void};
export function LegacySharedTerminalPanel({activeResource,visible,request,canShare,onError,resourceScope='',onResourceChange,provider,draftForHandoff,onConversationPrepared,
 tabbed=false,catalogueVisible=visible,managedTerminalCount=0,onShow,onSurface,onNoSharedSession,onCatalogue,onRefreshConnections,connectionsPending=false,connectionsStale=false,onConnectResources}:LegacyProps){
 const [busyLabel,setBusyLabel]=useState('');
 const toast=useToast();
 const [sessions,setSessions]=useState<Session[]>([]),[active,setActive]=useState<Session|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[recovery,setRecovery]=useState<OpenRecovery|null>(null);
 const [service,setService]=useState<SshServiceState|null>(null),serviceRef=useRef(service),[serviceIssue,setServiceIssue]=useState(''),[serviceChecking,setServiceChecking]=useState(false),[serviceNow,setServiceNow]=useState(Date.now());
 const serviceRevision=useRef(0),sessionRefreshingRef=useRef(false),[sessionRefreshing,setSessionRefreshing]=useState(false),serviceRead=useRef<{key:string;promise:Promise<SshServiceState|null>;edgeId?:OperationId}|null>(null);
 const activeRef=useRef(active),busyRef=useRef(false),drainingInputRef=useRef(false),lastRequest=useRef(''),host=useRef<HTMLDivElement>(null),views=useRef(new Map<string,SharedView>()),generation=useRef(0),exposure=useRef(0),mounted=useRef(false),inputQueue=useRef(Promise.resolve()),menu=useRef<HTMLDetailsElement>(null);
 const [listed,setListed]=useState(false),[listIssue,setListIssue]=useState(false);
 const rememberedModes=useRef(new Map<string,boolean>()),closedSessions=useRef(new Set<string>());
 const activatedResource=useRef<ComputeResourceState|null>(null);
 const requestOwner=useRef(request?.nonce);if(requestOwner.current!==request?.nonce)exposure.current++;requestOwner.current=request?.nonce;
 const providerOwner=useRef(provider),visibleOwner=useRef(visible),catalogueOwner=useRef(catalogueVisible),recoveryRef=useRef(recovery),listSequence=useRef(0),readNotice=useRef('');
 if(visibleOwner.current!==visible||providerOwner.current!==provider)exposure.current++;
 providerOwner.current=provider;visibleOwner.current=visible;catalogueOwner.current=catalogueVisible;recoveryRef.current=recovery;
 const resourceOwner=useRef(resourceScope),resourceSequence=useRef(0),resourceChange=useRef(onResourceChange);if(resourceOwner.current!==resourceScope){resourceOwner.current=resourceScope;resourceSequence.current++;exposure.current++;}resourceChange.current=onResourceChange;
 activeRef.current=active;
 const isPlain=(value:Session|null)=>value?.kind==='ssh'&&(rememberedModes.current.get(value.sessionId)??(tabbed?!value.serviceActive:request?.connectionMode==='plain'));
 const plainSsh=isPlain(active);
 const visibleService=!plainSsh&&service?.sessionId===active?.sessionId?service:null;
 const laneReserved=(value:Session|null)=>value?.serviceActive===true||!!(value&&serviceRef.current?.sessionId===value.sessionId&&(serviceRef.current.terminalAccess==='reserved'||serviceRef.current.terminalAccess==='unknown'||['connecting','connected','disconnecting','unknown'].includes(serviceRef.current.status)));
 const serviceReady=visibleService?.status==='connected'&&visibleService.workflowReady===true&&visibleService.terminalAccess!=='unknown';
 const effectiveOwner=serviceReady?visibleService.operator||'human':active?.owner;
 const serviceReserved=laneReserved(active);
 const editable=visible&&!busy&&!serviceReserved&&active?.owner==='human'&&active?.alive===true&&!active?.expired;
 const focusNewTerminal=useRef<string|undefined>(undefined);
 const selectedResource=activeResource===undefined?activatedResource.current:activeResource;
 const resourceMatches=!active||!active.resource||matchesResource(active,selectedResource);
 const canHandoff=canShare&&(!tabbed||resourceMatches||serviceReady);
 const contextCurrent=(value:{scope:string;nonce?:string;provider?:AgentProvider})=>mounted.current&&value.scope===resourceOwner.current&&value.nonce===requestOwner.current&&value.provider===providerOwner.current;
 useEffect(()=>{setRecovery(null);setNotice('');setServiceIssue('');},[resourceScope,request?.nonce,provider]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current++;views.current.forEach(value=>value.stop());views.current.clear();};},[]);
 async function refreshResource(edgeId?:OperationId){const seq=++resourceSequence.current,scope=resourceOwner.current;try{const value=await computeResources.status();if(mounted.current&&seq===resourceSequence.current&&scope===resourceOwner.current){activatedResource.current=value;resourceChange.current?.(value,value.sessionId===activeRef.current?.sessionId?activeRef.current?.name:undefined);}}catch(error){if(mounted.current&&seq===resourceSequence.current&&scope===resourceOwner.current)report(error,edgeId);}}
 function acceptService(value:SshServiceState,selected:Session){
  if(!value||!['idle','connecting','connected','disconnecting','disconnected','failed','unknown'].includes(value.status)||activeRef.current?.sessionId!==selected.sessionId)return false;
  if(!value.sessionId){if(!['idle','disconnected'].includes(value.status)||selected.serviceActive)return false;serviceRef.current=null;setService(null);return true;}
  if(value.sessionId!==selected.sessionId||value.profileId!==undefined&&value.profileId!==selected.resource?.profileId||value.profileVersion!==undefined&&value.profileVersion!==selected.resource?.profileVersion)return false;
  if(Number.isSafeInteger(value.revision)){const revision=value.revision!;if(revision<serviceRevision.current)return false;serviceRevision.current=revision;}
  serviceRef.current=value;setService(value);
  if(value.error||value.workflowReady===true||value.status==='disconnected'&&value.terminalAccess==='available')setServiceIssue('');
  return true;
 }
 async function refreshService(edgeId?:OperationId){
  const selected=activeRef.current,context={scope:resourceOwner.current,nonce:requestOwner.current,provider:providerOwner.current};if(!visibleOwner.current||plainSsh||selected?.kind!=='ssh')return null;
  const display=exposure.current,key=JSON.stringify([selected.sessionId,context,display]);if(serviceRead.current?.key===key){if(edgeId)serviceRead.current.edgeId=edgeId;return serviceRead.current.promise;}
  const current=()=>visibleOwner.current&&display===exposure.current&&contextCurrent(context)&&activeRef.current?.sessionId===selected.sessionId;
  const promise=(async()=>{try{
   const value=await sshService.status();if(!current())return null;
   const prior=serviceRef.current,matching=!value.sessionId||value.sessionId===selected.sessionId&&(value.profileId===undefined||value.profileId===selected.resource?.profileId)&&(value.profileVersion===undefined||value.profileVersion===selected.resource?.profileVersion),freshRevision=!Number.isSafeInteger(value.revision)||value.revision!>=serviceRevision.current;
   const available=matching&&freshRevision&&(value.status==='idle'||value.status==='disconnected'||value.status==='failed')&&value.terminalAccess!=='unknown'&&value.terminalAccess!=='reserved';
   if(available&&(selected.serviceActive===true||!!prior&&prior.sessionId===selected.sessionId&&laneReserved(selected))){
    sessionRefreshingRef.current=true;setSessionRefreshing(true);
    try{await list();if(!current())return null;acceptService(value,activeRef.current!);}
    finally{sessionRefreshingRef.current=false;if(mounted.current)setSessionRefreshing(false);}
   }else acceptService(value,activeRef.current!);
   return value;
  }catch(error){if(current()){const operation=serviceRead.current?.key===key?serviceRead.current.edgeId:edgeId;setServiceIssue(serviceIssueText(error,operation));}return null;}})();serviceRead.current={key,promise,edgeId};
  try{return await promise;}finally{if(serviceRead.current?.promise===promise)serviceRead.current=null;}
 }
 useEffect(()=>{
  if(plainSsh||!visible||active?.kind!=='ssh')return;let stopped=false;
  const read=()=>{if(!stopped)void refreshService();};read();
  const unsubscribe=window.studio?.onEvent(event=>{if(event.method==='studio/sshServiceChanged')read();});
  const timer=setInterval(()=>{if(laneReserved(activeRef.current))read();if(!stopped)setServiceNow(Date.now());},1000);
  return()=>{stopped=true;clearInterval(timer);unsubscribe?.();};
 },[visible,active?.sessionId,resourceScope,request?.nonce,provider]);
 function serviceIssueText(error:unknown,edgeId?:OperationId){const message=serviceRejectedMessage(error);return edgeId?operationErrorMessage(edgeId,error,t(message)):message;}
 async function checkService(){if(serviceChecking)return;const context={scope:resourceOwner.current,nonce:requestOwner.current,provider:providerOwner.current},edgeId='terminal.recheck-service';setServiceChecking(true);try{await list();await refreshService(edgeId);await refreshResource(edgeId);}catch(error){if(contextCurrent(context))setServiceIssue(serviceIssueText(error,edgeId));}finally{if(mounted.current)setServiceChecking(false);}}
 const serviceSwitchNotice=()=>t('请先在连接计算资源中停止当前作业服务，再切换计算资源。');
 async function serviceAllowsSelection(sessionId?:string,edgeId?:OperationId,targetPlain=plainSsh){
  if(sessionId&&sessionId===activeRef.current?.sessionId)return true;
  const active=activeRef.current;if((laneReserved(active))&&sessionId!==active?.sessionId){setNotice(serviceSwitchNotice());return false;}
  if(targetPlain)return true;
  try{const state=await sshService.status();if(state.status!=='disconnected'&&state.status!=='idle'&&state.sessionId!==sessionId){setNotice(serviceSwitchNotice());return false;}return true;}catch(error){const message=t('无法核对作业服务通道，请刷新原连接后再切换。');setNotice(edgeId?operationErrorMessage(edgeId,error,message):message);return false;}
 }
 async function activateResource(session:Session,edgeId?:OperationId,stillCurrent=()=>true){if(session.kind!=='ssh'||session.resource?.kind!=='ssh-terminal')return true;const seq=++resourceSequence.current,scope=resourceOwner.current,requestNonce=requestOwner.current,previousId=activeRef.current?.sessionId,reference={kind:'ssh-terminal' as const,profileId:session.resource.profileId,profileVersion:session.resource.profileVersion,sessionId:session.sessionId};const current=()=>stillCurrent()&&mounted.current&&seq===resourceSequence.current&&scope===resourceOwner.current&&requestNonce===requestOwner.current&&activeRef.current?.sessionId===previousId;try{if(!current())return false;const value=await computeResources.activate(reference);if(!current())return false;if(!matchesResource(session,value))throw Error(t('计算资源绑定响应与当前终端不匹配。'));activatedResource.current=value;resourceChange.current?.(value,session.name);return true;}catch(error){if(current()){setNotice(String(error).includes('返回交互终端')?serviceSwitchNotice():t('计算资源绑定未完成，请重新附加或核对终端。'));report(error,edgeId);}return false;}}

 function attach(value:Session){if(activeRef.current?.sessionId!==value.sessionId){generation.current++;exposure.current++;serviceRef.current=null;setService(null);setServiceIssue('');}activeRef.current=value;setNotice('');setActive(value);onShow?.();}
 function clearActive(){generation.current++;exposure.current++;serviceRef.current=null;setService(null);setServiceIssue('');activeRef.current=null;setActive(null);}
 function releaseView(sessionId:string){views.current.get(sessionId)?.stop();views.current.delete(sessionId);rememberedModes.current.delete(sessionId);}
 async function list(){
  const selectedAtStart=activeRef.current,sequence=++listSequence.current,context={scope:resourceOwner.current,nonce:requestOwner.current,provider:providerOwner.current};
  const current=()=>contextCurrent(context)&&sequence===listSequence.current&&catalogueOwner.current;
  try{
   const value=await invoke<{sessions:Session[]}>('sharedTerminal.list');
   if(!current())return [];
   if(!Array.isArray(value?.sessions))throw Error(t('终端列表响应无效'));
   const compatible=value.sessions.filter(item=>standaloneTerminal(item)&&(!tabbed||item.kind==='ssh')&&shellInScope(item)&&!closedSessions.current.has(item.sessionId)),ids=new Set(compatible.map(item=>item.sessionId));
   onCatalogue?.({sessions:value.sessions,scope:context.scope,provider:context.provider});
   setListed(true);setListIssue(false);setSessions(compatible);
   for(const id of views.current.keys())if(!ids.has(id)&&activeRef.current?.sessionId!==id)releaseView(id);
   if(activeRef.current===selectedAtStart&&selectedAtStart){
    const selected=compatible.find(item=>item.sessionId===selectedAtStart.sessionId);
    if(selected&&selected.ownerEpoch>=selectedAtStart.ownerEpoch){activeRef.current=selected;setActive(selected);}
    else if(!selected&&!laneReserved(selectedAtStart)){clearActive();releaseView(selectedAtStart.sessionId);}
   }
   return compatible;
  }catch(error){if(!current())return [];setListed(true);setListIssue(true);throw error;}
 }
 function report(error:unknown,edgeId?:OperationId,message=terminalMessage(error)){
  const display=new Error(message);
  const diagnostic=edgeId?markOperationError(edgeId,error):display;
  diagnostic.message=display.message;
  diagnostic.stack=display.stack;
  onError(diagnostic);
  const reference=operationErrorReference(diagnostic);
  return reference?message+' ['+reference+']':message;
 }
 async function action(edgeId:OperationId|undefined,run:()=>Promise<void>,current=()=>mounted.current,label=t('正在处理终端会话…')){if(busyRef.current)return;busyRef.current=true;setBusyLabel(label);setBusy(true);setNotice('');try{await run();}catch(error){if(current())report(error,edgeId);}finally{busyRef.current=false;if(mounted.current)setBusy(false);}}
 async function open(value:OpenTarget,edgeId?:OperationId,explicit?:{newConnection:true;requestId:string},targetPlain=request?.connectionMode==='plain'){const context={scope:resourceOwner.current,nonce:requestOwner.current,provider:providerOwner.current},current=()=>contextCurrent(context);await action(edgeId,async()=>{
  if(!await serviceAllowsSelection(undefined,edgeId,targetPlain)||!current())return;
  if(!visibleOwner.current)return;
  let session:Session;
  try{session=await invoke<Session>('sharedTerminal.open',{...value,...explicit});}
  catch(error){if(!current())return;const message=report(error,edgeId);if(/terminal_(?:recovery_required|unavailable)\b/.test(String(error))){setRecovery({...context,target:{...value},requestId:explicit?.requestId||crypto.randomUUID(),message});}else setNotice(message);return;}
  if(!current())return;
  if(!standaloneTerminal(session))throw Error('terminal_unavailable');
  rememberedModes.current.set(session.sessionId,targetPlain);
  setSessions(old=>[...old.filter(item=>item.sessionId!==session.sessionId),session]);
  if(visibleOwner.current&&await activateResource(session,edgeId,()=>current()&&visibleOwner.current)&&current()&&visibleOwner.current){focusNewTerminal.current=session.sessionId;setRecovery(null);attach(session);}
  else if(current()&&!visibleOwner.current&&!activeRef.current){activeRef.current=session;setActive(session);}
  void list().catch(error=>{if(current())report(error,edgeId);});
 },current,t('正在打开终端…'));}
 async function newConnection(){const value=recoveryRef.current;if(!value||!contextCurrent(value)||!visibleOwner.current||busyRef.current)return;await open(value.target,'terminal.open-replacement',{newConnection:true,requestId:value.requestId});}
 async function refreshSessions(){const context={scope:resourceOwner.current,nonce:requestOwner.current,provider:providerOwner.current};await action('terminal.refresh-list',async()=>{onRefreshConnections?.();await list();},()=>contextCurrent(context));}
 useEffect(()=>{if(!visible||tabbed&&!activeRef.current)return;void refreshResource();},[visible,resourceScope]);
 useEffect(()=>{
  if(!catalogueVisible)return;
  const refresh=()=>{if(catalogueOwner.current&&!busyRef.current)void list().catch(()=>{});};
  refresh();
  const off=window.studio?.onEvent(event=>{if(['studio/computeResourceChanged','studio/conversationTerminalChanged'].includes(event.method))refresh();});
  return()=>{listSequence.current++;off?.();};
 },[catalogueVisible,resourceScope,provider]);
 useEffect(()=>{
  if(!visible||!request||lastRequest.current===request.nonce||busyRef.current)return;
  lastRequest.current=request.nonce;
  const {nonce,kind,mode,clusterId,profileId,version,connectionMode,sessionId,exact,operationId}=request;
  const targetPlain=connectionMode==='plain';
  if(!exact){
   void open({kind,mode,...clusterId?{clusterId}:{},...profileId?{profileId}:{},...version!==undefined?{version}:{}},operationId,undefined,targetPlain);return;
  }
  const context={scope:resourceOwner.current,nonce,provider:providerOwner.current},current=()=>contextCurrent(context);
  void action(operationId,async()=>{
   const sessions=await list();if(!current())return;
   if(!visibleOwner.current){lastRequest.current='';return;}
   const original=sessions.find(item=>item.sessionId===sessionId&&item.kind===kind&&(!profileId||item.resource?.profileId===profileId&&item.resource?.profileVersion===version));
   if(original?.owner==='human'&&original.alive===true&&!original.expired&&!original.awaitingConversation){
    rememberedModes.current.set(original.sessionId,targetPlain);attach(original);return;
   }
   const message=t('原终端当前不可用，请核对连接。');
   setNotice(operationId?operationErrorMessage(operationId,Error('terminal_unavailable'),message):message);
  },current);
 },[visible,request?.nonce,busy]);

 useEffect(()=>{
  const surface=host.current,id=active?.sessionId;
  if(!visible||!id||!surface)return;
  let instance=views.current.get(id);
  if(!instance){
   // Keep the same xterm DOM, parser, scrollback and cursor when revisiting a tab.
   // Detached terminals have no visibility and cannot send input or resize IPC.
   const child=document.createElement('div');child.className='shared-terminal-buffer';surface.appendChild(child);
   let stopped=false;
   const writeInput=createHumanInputWriter(),view=new Terminal({...readTerminalAppearance(),fontFamily:'Cascadia Code, Consolas, monospace',scrollback:5000,convertEol:false,disableStdin:true});
   const addon=new FitAddon();view.loadAddon(addon);view.open(child);
   const displayed=()=>!stopped&&visibleOwner.current&&activeRef.current?.sessionId===id;
   const resize=()=>{
    if(!displayed()||!child.clientWidth||!child.clientHeight)return;
    addon.fit();const owner=activeRef.current!,{cols,rows}=view;
    if(owner.alive!==true||owner.expired||laneReserved(owner)||!Number.isInteger(cols)||cols<10||cols>500||!Number.isInteger(rows)||rows<2||rows>300)return;
    const epoch=exposure.current,{ownerEpoch}=owner;
    void invoke('sharedTerminal.resize',{sessionId:id,ownerEpoch,cols,rows} satisfies SharedTerminalResizeRequest).catch(error=>{
     if(displayed()&&epoch===exposure.current&&activeRef.current?.ownerEpoch===ownerEpoch)setNotice(terminalMessage(error));
    });
   };
   const appearance=()=>{
    const next=readTerminalAppearance(),fontChanged=view.options.fontSize!==next.fontSize;
    view.options.theme=next.theme;
    if(fontChanged){view.options.fontSize=next.fontSize;resize();}
   };
   const observer=new ResizeObserver(resize);observer.observe(child);
   const input=view.onData(data=>{
    const owner=activeRef.current;
    if(!displayed()||busyRef.current||laneReserved(owner)||owner?.owner!=='human'||owner.alive!==true||owner.expired)return;
    const epoch=exposure.current,{ownerEpoch}=owner,requestId=crypto.randomUUID();
    inputQueue.current=inputQueue.current.then(async()=>{
     const latest=activeRef.current;
     if(!displayed()||epoch!==exposure.current||busyRef.current&&!drainingInputRef.current||laneReserved(latest)||latest?.ownerEpoch!==ownerEpoch||latest.owner!=='human'||latest.alive!==true||latest.expired)return;
     await writeInput((payload:unknown)=>invoke('sharedTerminal.input',payload),latest,requestId,data);
    }).catch(error=>{
     if(!displayed()||epoch!==exposure.current||activeRef.current?.ownerEpoch!==ownerEpoch)return;
     const code=terminalCode(error)||'';
     report(Error(inputErrorCodes.has(code)?code:'terminal_operation_failed'),'terminal.write-input',terminalMessage(error));
    });
   });
   window.addEventListener('studio:appearance',appearance);
   const stop=()=>{
    if(stopped)return;stopped=true;input.dispose();observer.disconnect();window.removeEventListener('studio:appearance',appearance);
    // xterm 5 queues viewport initialization; detach before disposing its renderer.
    view.element?.remove();child.remove();setTimeout(()=>view.dispose(),0);
   };
   instance={view,host:child,cursor:0,resize,stop};views.current.set(id,instance);
  }else surface.appendChild(instance.host);
  instance.resize();
  const shown=instance;
  return()=>{shown.view.options.disableStdin=true;shown.host.remove();};
 },[visible,active?.sessionId]);
 useEffect(()=>{
  const view=active&&views.current.get(active.sessionId)?.view;
  if(!view)return;
  view.options.disableStdin=!editable;view.options.cursorBlink=!!editable;
  if(editable&&focusNewTerminal.current===active?.sessionId){focusNewTerminal.current=undefined;view.focus();}
 },[editable,active?.sessionId]);
 useEffect(()=>{
  if(!visible||!active?.sessionId)return;const id=active.sessionId,epoch=++generation.current,context={scope:resourceScope,nonce:request?.nonce,provider};let reading=false,stopped=false,followup:ReturnType<typeof setTimeout>|undefined;
  const read=async()=>{if(reading||stopped||!visibleOwner.current)return;const current=activeRef.current,instance=views.current.get(id);if(!instance||current?.sessionId!==id||current.expired||current.alive===null)return;reading=true;
   const currentRead=()=>!stopped&&generation.current===epoch&&visibleOwner.current&&contextCurrent(context)&&activeRef.current?.sessionId===id&&activeRef.current.ownerEpoch===current.ownerEpoch;
   try{const result=await invoke<ReadResult>('sharedTerminal.read',{sessionId:id,ownerEpoch:current.ownerEpoch,cursor:instance.cursor,maxBytes:65536,...current.outputWait?{waitMs:1000}:{}});if(!currentRead())return;
    if(result.sessionId!==id||result.ownerEpoch!==current.ownerEpoch||!Number.isSafeInteger(result.cursor)||result.cursor<instance.cursor)throw Error('terminal_unavailable');
    if(result.dropped)instance.view.write('\r\n['+t('较早输出已超出回放容量')+']\r\n');
    if(result.output)instance.view.write(result.output);
    if(result.owner!==current.owner||result.alive!==current.alive||result.expired!==current.expired||result.serviceActive!==current.serviceActive||result.serviceStatus!==current.serviceStatus)void refreshResource();
    instance.cursor=result.cursor;
    if(result.outputWait&&result.alive===true){clearTimeout(followup);followup=setTimeout(()=>void read(),0);}
    const {output,cursor,dropped,...state}=result;
    if(Object.keys(state).some(key=>!Object.is(state[key as keyof Session],current[key as keyof Session])&&key!=='resource')||JSON.stringify(state.resource)!==JSON.stringify(current.resource)){
     activeRef.current=state;setActive(state);setSessions(old=>old.map(item=>item.sessionId===id?state:item));
    }
    const priorReadNotice=readNotice.current;readNotice.current='';if(priorReadNotice)setNotice(old=>old===priorReadNotice?'':old);
   }catch(error){if(currentRead()){readNotice.current=terminalMessage(error);setNotice(readNotice.current);if(activeRef.current?.status!=='unknown')await list().catch(()=>{});}}
   finally{reading=false;}
  };void read();const timer=setInterval(()=>void read(),500);return()=>{stopped=true;clearInterval(timer);clearTimeout(followup);};
 },[visible,active?.sessionId,resourceScope,request?.nonce,provider]);

 async function ownership(){
  const value=activeRef.current,context={scope:resourceOwner.current,nonce:requestOwner.current,provider:providerOwner.current};
  if(!visibleOwner.current||!value||sessionRefreshingRef.current||effectiveOwner==='human'&&!canHandoff)return;
  const legacyHandoff=activeResource?.kind!=='ssh-connection'&&value.resource?.kind!=='ssh-connection';
  const draftId=context.provider&&value.owner==='human'&&legacyHandoff?draftForHandoff?.(context.provider):undefined;
  const current=()=>contextCurrent(context)&&activeRef.current?.sessionId===value.sessionId;
  const edgeId:OperationId=effectiveOwner==='agent'?'terminal.take-over':plainSsh&&value.kind==='ssh'?'terminal.handoff-plain':'terminal.handoff';
  await action(edgeId,async()=>{
   drainingInputRef.current=true;try{await inputQueue.current;}finally{drainingInputRef.current=false;}if(!current()||!visibleOwner.current)return;
   if(value.kind==='ssh'){await list();if(!current()||!visibleOwner.current)return;}
   const selected=activeRef.current!,state=serviceRef.current,serviceMode=!plainSsh&&state?.sessionId===selected.sessionId&&state.status==='connected'&&state.workflowReady===true&&state.terminalAccess!=='unknown';
   if(laneReserved(selected)&&!serviceMode){setNotice(t('作业服务通道尚未就绪，请先核对当前连接。'));return;}
   const owner=serviceMode?state.operator||'human':selected.owner,target=owner==='human'?'agent':'human';
   if(owner!==effectiveOwner){setNotice(terminalMessage(Error('terminal_owner_changed')));return;}
   const identity={sessionId:selected.sessionId,ownerEpoch:selected.ownerEpoch};
   const next=await invokeTyped('sharedTerminal.owner',target==='human'?{...identity,owner:'human'}:{...identity,owner:'agent',
    ...provider?(draftId?{provider,attachmentDraftId:draftId}:{provider}):{}});
   if(!current())return;
   if(next?.sessionId!==identity.sessionId||!Number.isSafeInteger(next.ownerEpoch)||next.ownerEpoch<identity.ownerEpoch)throw Error('terminal_owner_changed');
   activeRef.current=next;setActive(next);setSessions(old=>old.map(item=>item.sessionId===next.sessionId?next:item));
   if(next.handoffKind==='service'&&next.serviceOwner&&serviceRef.current?.sessionId===next.sessionId){serviceRef.current={...serviceRef.current,operator:next.serviceOwner};setService(serviceRef.current);}
   if(next.conversation)onConversationPrepared?.(next.conversation,next.adoptedDraftId===draftId&&next.conversation.provider===context.provider?draftId:undefined);
   await list();await refreshService();await refreshResource();
  },current,t('正在交接计算资源…'));
 }
 async function end(){
  const value=activeRef.current;if(!visibleOwner.current||!value)return;
  const edgeId:OperationId=value.kind==='ssh'&&serviceFailure&&serviceReserved?'terminal.close-service':
   value.alive!==true||value.expired?'terminal.close-unavailable':effectiveOwner==='agent'?'terminal.close-agent':'terminal.close';
  const context={scope:resourceOwner.current,nonce:requestOwner.current,provider:providerOwner.current},current=()=>contextCurrent(context);
  await action(edgeId,async()=>{
   const receipt=await invoke<{closed:boolean;sessionId?:string}>('sharedTerminal.close',{sessionId:value.sessionId});
   if(receipt?.closed!==true||receipt.sessionId!==undefined&&receipt.sessionId!==value.sessionId)throw Error('terminal_unavailable');
   if(!mounted.current)return;
   listSequence.current++;closedSessions.current.add(value.sessionId);
   releaseView(value.sessionId);
   setSessions(old=>old.filter(item=>item.sessionId!==value.sessionId));
   if(activeRef.current?.sessionId!==value.sessionId)return;
   clearActive();toast.show({message:t('会话已结束')});
   const remaining=await list();
   if(!current()||!visibleOwner.current)return;
   const adjacent=nextTerminalKey(sessions.map(item=>item.sessionId),value.sessionId);
   const next=remaining.find(item=>item.sessionId===adjacent)||remaining[0];
   if(tabbed&&next)await attachSession(next,current,'terminal.attach');
   else if(tabbed)onNoSharedSession?.();
   await refreshResource(edgeId);
  },current);
 }
 function detach(){if(laneReserved(activeRef.current)){setNotice(serviceSwitchNotice());return;}resourceSequence.current++;clearActive();setNotice('');toast.show({message:t('视图已分离，会话继续运行')});}
 async function attachSession(found:Session,current:()=>boolean,edgeId:OperationId){
  if(!await serviceAllowsSelection(found.sessionId,edgeId,isPlain(found))||!current())return;
  // A tab only changes the displayed session. Binding a workflow resource is an
  // independent action; rebinding here can invalidate an existing Agent grant.
  if(current())attach(found);
 }
 function selectSession(key:string,isCurrent=()=>true){
  const found=sessions.find(item=>sharedTerminalKey(item.sessionId)===key);
  if(!found||!catalogueOwner.current)return;
  const edgeId='terminal.attach',context={scope:resourceOwner.current,nonce:requestOwner.current,provider:providerOwner.current},current=()=>contextCurrent(context)&&catalogueOwner.current&&isCurrent();
  if(found.sessionId===activeRef.current?.sessionId&&(!tabbed||found.resource?.kind!=='ssh-terminal'||resourceMatches||serviceReserved)){onShow?.();return;}
  void action(edgeId,async()=>{
   const refreshed=await list();if(!current())return;
   const target=refreshed.find(item=>item.sessionId===found.sessionId);
   if(!target){setNotice(t('原终端当前不可用，请核对连接。'));return;}
   await attachSession(target,current,edgeId);
  },current);
 }
 const tabs=sessions.map(item=>{
  const label=(item.name?.trim()||(item.kind==='ssh'?t('SSH 终端'):t('本地终端')))+' · '+item.sessionId.slice(0,8);
  return {key:sharedTerminalKey(item.sessionId),label,description:(item.name||label)+' · '+t(item.expired?'已过期':item.alive===true?'运行中':item.alive===null?'状态未知':'已结束'),
   disabled:busy||serviceReserved&&item.sessionId!==active?.sessionId};
 });
 const selectedKey=active?sharedTerminalKey(active.sessionId):undefined;
 const selectShared=useRef(selectSession);selectShared.current=selectSession;
 const tabSignature=JSON.stringify(tabs);
 useEffect(()=>{onSurface?.(legacyView,{tabs,selected:selectedKey,select:(key,isCurrent)=>selectShared.current(key,isCurrent)});},[tabSignature,selectedKey,onSurface]);
 const visibleRecovery=recovery&&recovery.scope===resourceScope&&recovery.nonce===request?.nonce&&recovery.provider===provider?recovery:null;
 const serviceInProgress=visibleService?.status==='connecting'||visibleService?.status==='disconnecting';
 const transfer=serviceTransfer(visibleService),phaseSeconds=serviceInProgress?serviceDuration(visibleService?.phaseStartedAt,serviceNow):null,totalSeconds=serviceDuration(visibleService?.startedAt,serviceInProgress?serviceNow:visibleService?.updatedAt||serviceNow);
 const serviceFailure=visibleService?.error?serviceErrorMessage(visibleService.error.code):serviceIssue||(['failed','unknown'].includes(visibleService?.status||'')?serviceErrorMessage(null):'');
 const serviceUnconfirmed=visibleService?.terminalAccess==='unknown';
 const pythonVersion=serviceVersion(visibleService?.error?.python),sqliteVersion=serviceVersion(visibleService?.error?.sqlite);
 const panel=<section className="shared-terminal-panel" data-testid="shared-terminal-panel">
  {active&&<div className="shared-terminal-toolbar">
   {active?.kind==='ssh'&&plainSsh&&<span className="shared-terminal-mode">{t('普通 SSH 终端')}</span>}
   {active&&<><span className={'shared-terminal-owner '+(effectiveOwner==='agent'?'is-agent':'')}>{t(serviceReady?effectiveOwner==='agent'?'Agent 使用作业服务':'作业服务由你操作':effectiveOwner==='human'?'由你操作':'由 Agent 操作')}</span><Tooltip asChild content={t(serviceReady?'交接当前对话的作业服务使用权，终端保持只读。':effectiveOwner==='human'?'确认登录完成后，仅共享交接后的输出。':'立即停止 Agent 读写并由你操作')}><button className="button" data-testid="shared-terminal-handoff" disabled={busy||sessionRefreshing||serviceReserved&&!serviceReady||active.alive!==true||active.expired||(effectiveOwner==='human'&&!canHandoff)} onClick={()=>void ownership()}>{t(effectiveOwner==='human'?active.kind==='ssh'&&!serviceReady?'登录完成，交给 Agent':'交给 Agent':'我来操作')}</button></Tooltip></>}
   {active&&<Tooltip asChild content={t('关闭当前终端，保留已保存连接和其他会话')}><button data-control="danger" className="button shared-terminal-disconnect" data-testid="shared-terminal-disconnect" disabled={busy} onClick={()=>void end()}>{t(active.kind==='ssh'?serviceFailure&&serviceReserved?'结束此 SSH 会话':'关闭当前 SSH 终端':'关闭终端')}</button></Tooltip>}
   <Disclosure className="shared-terminal-menu" ref={menu} summary={<span aria-hidden="true">⋯</span>}
    summaryTooltip={t('会话操作')} summaryProps={{'aria-label':t('会话操作')}}>
    <div>
     <div className="shared-terminal-menu-actions" onClick={()=>{if(menu.current)menu.current.open=false;}}>
      <button type="button" className="button" disabled={busy} onClick={()=>void refreshSessions()}>{t('刷新会话列表')}</button>
      {active&&<button className="button" disabled={busy||serviceReserved} onClick={detach}>{t('分离视图')}</button>}
     </div>
     {active?.kind==='ssh'&&<p className="shared-terminal-scope" data-testid="ssh-resource-scope">{t(plainSsh?'普通 SSH 模式仅提供终端操作。需要作业服务时，请在连接设置中使用受支持的登录方式；不会自动另开连接。':'作业服务设置、检查和更新位于连接计算资源。交接只作用于当前对话。')}</p>}
    </div>
   </Disclosure>
  </div>}
  <LoadingState busy={busy} label={busyLabel}/>
  <LoadingState busy={serviceInProgress} label={t('正在接入作业服务…')} phase={t(servicePhaseMessage(visibleService?.phase))} startedAt={visibleService?.startedAt}/>
  {visibleRecovery&&<Notice severity="error" className="shared-terminal-confirm" data-testid="shared-terminal-recovery" action={<><button className="button" data-testid="shared-terminal-recovery-refresh" disabled={busy} onClick={()=>void refreshSessions()}>{t('刷新会话列表')}</button><button className="button" data-testid="shared-terminal-recovery-new" disabled={busy||!visible} onClick={()=>void newConnection()}>{t(visibleRecovery.target.kind==='ssh'?'保留原会话，另开新连接':'保留原会话，另开新终端')}</button></>}>{visibleRecovery.message}</Notice>}
  {active?.kind==='ssh'&&(visibleService?.phase||serviceFailure||serviceReserved)&&<div className="ssh-service-status" data-testid="ssh-service-status">
   <div className="ssh-service-status-heading"><strong role="status" data-testid="ssh-service-phase">{t(servicePhaseMessage(visibleService?.phase))}</strong><button className="button" data-testid="ssh-service-refresh" disabled={serviceChecking} onClick={()=>void checkService()}>{t(serviceChecking?'正在核对…':'重新核对状态')}</button></div>
   {(phaseSeconds!==null||totalSeconds!==null)&&<p className="ssh-service-timing" data-testid="ssh-service-timing">{phaseSeconds!==null&&<span>{t('本阶段已用时')} {phaseSeconds} {t('秒')}</span>}{totalSeconds!==null&&<span>{t('本次接入已用时')} {totalSeconds} {t('秒')}</span>}</p>}
   {transfer&&<div data-testid="ssh-service-transfer"><progress aria-label={t('当前阶段已确认传输')} value={transfer.completed} max={transfer.total}/><span>{t('已确认传输')} {transfer.completed.toLocaleString()} / {transfer.total.toLocaleString()} B · {transfer.percent}%</span></div>}
   {serviceFailure&&<Notice severity="error" compact data-testid="ssh-service-error">{visibleService?.error?.phase&&<strong>{t('失败阶段')}：{t(servicePhaseMessage(visibleService.error.phase))}。 </strong>}{t(serviceFailure)}</Notice>}
   {(pythonVersion||sqliteVersion)&&<p data-testid="ssh-service-versions">{pythonVersion&&<span>Python {pythonVersion}</span>}{pythonVersion&&sqliteVersion?' · ':''}{sqliteVersion&&<span>SQLite {sqliteVersion}</span>}</p>}
   {serviceUnconfirmed&&<Notice severity="warning" compact data-testid="ssh-service-unknown">{t('通道恢复尚未确认，终端保持只读。可重新核对状态，或明确结束此 SSH 会话；不会自动重连或重发请求。')}</Notice>}
  </div>}
  {serviceReserved&&<Notice className="shared-terminal-notice" compact data-testid="ssh-service-reserved">{t(serviceReady?'作业服务使用此通道。Agent 可通过服务工具操作，终端保持只读。':'正在核对作业服务通道，终端暂时只读。')}</Notice>}
  {notice&&<Notice className="shared-terminal-notice" compact>{notice}</Notice>}
  {active?.alive===false&&<Notice className="shared-terminal-notice" compact severity="warning">{t(active.kind==='ssh'?'SSH 进程已退出，此会话不可输入。':'终端进程已退出，此会话不可输入。')}{typeof active.exitCode==='number'?' '+t('退出码')+' '+active.exitCode:''}</Notice>}
  {active?<><div className="shared-terminal-host" data-terminal-paste={editable?JSON.stringify([active.sessionId,active.ownerEpoch,resourceScope]):undefined} data-guide-target={active.kind==='ssh'?'ssh-terminal':undefined} ref={host} tabIndex={-1} role="region" aria-label={t('交互终端')} onPointerDown={()=>{const current=activeRef.current;if(visibleOwner.current&&!busyRef.current&&!laneReserved(current)&&current?.owner==='human'&&current.alive===true&&!current.expired)views.current.get(current.sessionId)?.view.focus();}}/><div className="shared-terminal-caption"><span>{t(active.kind==='local'?'本地会话':active.mode==='key'?'密钥自动登录':'交互式登录')} · {active.sessionId.slice(0,8)}</span><span>{active.expired?t('访问已过期，请结束此会话后重新打开。'):active.alive===true?t('终端进程运行中'):active.alive===null?t('状态未知'):t('终端进程已结束')}{typeof active.exitCode==='number'?' · '+active.exitCode:''}</span></div></>:!busy&&(!listed||connectionsPending&&!sessions.length&&!managedTerminalCount&&!listIssue?<LoadingState className="shared-terminal-empty" label={t('刷新会话列表')}/>:<EmptyState className="shared-terminal-empty" data-testid="terminal-empty" title={sessions.length||managedTerminalCount?'选择终端':'当前没有打开的终端。'}
   body={listIssue||connectionsStale?'终端列表待核对。':sessions.length||managedTerminalCount?'在底部标签选择已有终端。':'在计算资源中打开 SSH 终端。'}
   action={listIssue||connectionsStale?<Button data-testid="terminal-refresh-list" onClick={()=>void refreshSessions()}>{t('刷新会话列表')}</Button>:
    !sessions.length&&!managedTerminalCount&&onConnectResources?<Button data-testid="terminal-connect-resources" aria-haspopup="dialog" onClick={onConnectResources}>{t('连接计算资源')}</Button>:undefined}/> )}
 </section>;
 return tabbed?panel:<TerminalTabs tabs={tabs} selected={selectedKey} onSelect={selectSession}>{panel}</TerminalTabs>;
}
