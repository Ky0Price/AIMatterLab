import Button from '../../ui/Button';
import {LoadingState} from '../../ui/States';
import {useToast} from '../../ui/Toast';
import Disclosure from '../../ui/Disclosure';
import {useEffect,useRef,useState} from 'react';
import {ChevronLeft,RefreshCw} from 'lucide-react';
import {invoke} from '../../api/studio';
import type {ComputeResourceState,ServiceUpdateReview,SshComputeProfile,SshServiceRegistrationState} from '../../../contracts/dto/compute';
import type {UpdateState} from '../../../contracts/dto/update';
import {operationErrorMessage,type OperationId} from '../../api/operation-diagnostics';
import {verifiedSshConnection,verifiedSshService,sshConnectionMessage,sshStateLabel,type SshConnectionState,type IndependentSshService} from './ssh-connection-types';
import SshSchedulerSetup from './SshSchedulerSetup';
import SshServiceObservation from './SshServiceObservation';
import SshServiceWorkspaceRecovery from './SshServiceWorkspaceRecovery';
import {serviceErrorMessage,serviceIdentityUnconfirmed,serviceRejectedCode} from '../terminal/ssh-service-presentation';
import {t} from '../../ui/i18n';
import Notice from '../../ui/Notice';
import {retryableUpdateReview,useServiceUpdateReview} from './useServiceUpdateReview';
import {canReadBundledJobFormat} from '../../../contracts/compute/worker-job-format.mjs';

function serviceStopAction(state:IndependentSshService|null){
 if(!state?.attemptId)return;
 if(state.status==='connecting')return 'cancel';
 if(state.serviceActive===false)return;
 if(state.status==='connected')return 'close';
 if(state.status==='unknown'||state.status==='failed'&&(state.serviceActive===true||!!state.serviceId))return 'review';
}
const serviceStopLabels={cancel:'取消作业服务接入',close:'断开作业服务通道',review:'核对并关闭服务通道'} as const;
type ServiceOperation='setup'|'reuse'|'check'|'update'|'stop';
const serviceOperation={
 setup:'compute.ssh-service-setup',reuse:'compute.ssh-service-reuse',check:'compute.ssh-service-check',
 update:'compute.ssh-service-update',stop:'compute.ssh-service-disconnect',
} satisfies Record<ServiceOperation,OperationId>;

/** Explicit maintenance uses the authenticated master; active updates retain its verified original shell. */
export default function IndependentSshServiceSettings({profile,activeResource,initialConnectionId,requireConnectionChoice=false,onLogin,onClose,onChanged,onBusyChange,suggestedWorkfileRoot,onSchedulerSaved,connectionBusy=false}:{profile:SshComputeProfile;activeResource?:ComputeResourceState|null;initialConnectionId?:string;requireConnectionChoice?:boolean;onLogin:(profile:SshComputeProfile)=>void|Promise<void>;onClose:()=>void;onChanged?:()=>void;onBusyChange?:(busy:boolean)=>void;suggestedWorkfileRoot?:string;onSchedulerSaved?:(item:{id:string;name?:string})=>void;connectionBusy?:boolean}){
 const toast=useToast();
 const [registration,setRegistration]=useState<SshServiceRegistrationState|null>(null),[connections,setConnections]=useState<SshConnectionState[]>([]),[selected,setSelected]=useState(''),[service,setService]=useState<IndependentSshService|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[notice,setNotice]=useState('');
 const [desktopUpdateIssue,setDesktopUpdateIssue]=useState<{connectionId:string;code:string}|null>(null),[desktopUpdatePhase,setDesktopUpdatePhase]=useState<UpdateState['phase']|null>(null),[desktopUpdateDiagnostic,setDesktopUpdateDiagnostic]=useState('');
 const alive=useRef(false),flight=useRef(false),serial=useRef(0),selectedRef=useRef(selected),profileRef=useRef(profile),blocked=useRef(connectionBusy);selectedRef.current=selected;profileRef.current=profile;blocked.current=connectionBusy;
 const initialPreference=initialConnectionId??(requireConnectionChoice?'':undefined);
 const preferredConnection=useRef(initialPreference);
 const candidates=connections.filter(value=>value.profileId===profile.id&&value.profileVersion===profile.version),connection=candidates.find(value=>value.connectionId===selected),authenticated=connection?.status==='authenticated'&&connection.authentication==='verified'&&connection.capabilities.multiplex,ownService=service?.connectionId===selected?service:null,ready=ownService?.status==='connected'&&ownService.workflowReady===true;
 const currentConnection=activeResource?.kind==='ssh-connection'&&activeResource.status==='selected'&&activeResource.authentication==='verified'&&activeResource.connectionId===selected&&activeResource.profileId===profile.id&&activeResource.profileVersion===profile.version;
 const uncertainOriginal=currentConnection&&ownService?.status==='unknown'&&ownService.phase==='ready'&&ownService.serviceActive===true&&!!ownService.attemptId&&!!ownService.serviceId;
 const stopAction=serviceStopAction(ownService);
 const updateReview=useServiceUpdateReview(authenticated&&!connectionBusy?JSON.stringify([profile.id,profile.version,initialPreference,selected,registration?.registration?.runtimeId,ownService?.attemptId,ownService?.serviceId]):'',profile.name);
 const current=(ticket:number,own=profile)=>alive.current&&ticket===serial.current&&profileRef.current.id===own.id&&profileRef.current.version===own.version;
 function acceptServiceObservation(value:unknown,id:string,attemptId?:string){
  if(!verifiedSshService(value,id,attemptId))throw Error('ssh_connection_changed');
  setService(previous=>verifiedSshService(previous,id)&&(previous.revision??-1)>(value.revision??-1)?previous:value);
 }
 async function refresh(manual=false){
  if(flight.current)return;
  const ticket=++serial.current;setLoading(true);
  try{
   const [saved,listing]=await Promise.all([invoke<SshServiceRegistrationState>('compute.sshService.registration',{profileId:profile.id,profileVersion:profile.version}),invoke<{connections:SshConnectionState[]}>('compute.sshConnection.list',{})]);
   if(!current(ticket))return;
   if(saved.profileId!==profile.id||saved.profileVersion!==profile.version||!Array.isArray(listing.connections)||!listing.connections.every(verifiedSshConnection))throw Error('Changed connection');
   setRegistration(saved);setConnections(listing.connections);
   const available=listing.connections.filter(value=>value.profileId===profile.id&&value.profileVersion===profile.version&&value.status!=='closed');
   const preferred=preferredConnection.current;
   const fallback=available.some(value=>value.connectionId===selectedRef.current)?selectedRef.current:
    available.find(value=>activeResource?.kind==='ssh-connection'&&value.connectionId===activeResource.connectionId)?.connectionId??(available.length===1?available[0].connectionId:'');
   const id=preferred===undefined?fallback:available.some(value=>value.connectionId===preferred)?preferred:'';
   setSelected(id);
    if(!id){setService(null);return;}
    const state=await invoke<IndependentSshService>('compute.sshService.status',{connectionId:id});
    if(current(ticket))acceptServiceObservation(state,id);
  }catch(error){if(current(ticket)){
   const message=t(sshConnectionMessage(error));
   setNotice(manual?operationErrorMessage('compute.ssh-service-refresh',error,message):message);
  }}
  finally{if(current(ticket))setLoading(false);}
 }
 async function selectConnection(id:string){
  if(flight.current)return;
  const ticket=++serial.current;preferredConnection.current=id;setSelected(id);setService(null);setNotice('');
  if(!id){setLoading(false);return;}
  setLoading(true);
  try{
   const state=await invoke<IndependentSshService>('compute.sshService.status',{connectionId:id});
    if(current(ticket))acceptServiceObservation(state,id);
  }catch(error){if(current(ticket))setNotice(operationErrorMessage('compute.ssh-service-refresh',error,t(sshConnectionMessage(error))));}
  finally{if(current(ticket))setLoading(false);}
 }
 async function observeService(){const ticket=serial.current,id=selectedRef.current;if(!id)return;try{const next=await invoke<IndependentSshService>('compute.sshService.status',{connectionId:id});if(current(ticket)&&selectedRef.current===id)acceptServiceObservation(next,id);}catch{/* Keep the last verified state until the next observation. */}}
 useEffect(()=>{if(!selected)return;const timer=setInterval(()=>void observeService(),1000);return()=>clearInterval(timer);},[selected]);
 useEffect(()=>{alive.current=true;preferredConnection.current=initialPreference;void refresh();const off=window.studio?.onEvent(event=>{if(['studio/sshConnectionChanged','studio/sshServiceChanged'].includes(event.method)){if(flight.current)void observeService();else void refresh();}});return()=>{alive.current=false;serial.current++;off?.();onBusyChange?.(false);};},[profile.id,profile.version,initialPreference]);
 async function operate(mode:ServiceOperation){
  if(flight.current||blocked.current||!connection)return;if(mode==='setup'&&!canStart||mode==='update'&&!canUpdate||mode==='reuse'&&!canStart&&!canAttach||mode==='check'&&!canCheck||mode==='stop'&&!stopAction)return;flight.current=true;const ticket=++serial.current,own=profile,id=connection.connectionId;setBusy(true);onBusyChange?.(true);setNotice(mode==='update'?t('正在申请更新作业服务…'):'');
  const operation=serviceOperation[mode];
  let settled=false,resultFailed=false;
  try{const observed=await invoke<SshConnectionState>('compute.sshConnection.state',{connectionId:id});if(!current(ticket,own)||selectedRef.current!==id||blocked.current)return;if(!verifiedSshConnection(observed)||observed.connectionId!==id||observed.profileId!==own.id||observed.profileVersion!==own.version)throw Error('Connection changed');if(mode!=='stop'&&(observed.status!=='authenticated'||observed.authentication!=='verified'||!observed.capabilities.multiplex))throw Error('Authentication not verified');
   let result:IndependentSshService;
   if(mode==='stop'||mode==='check'&&(ready||uncertainOriginal)){
    const state=await invoke<IndependentSshService>('compute.sshService.status',{connectionId:id});
    if(!current(ticket,own)||selectedRef.current!==id||blocked.current)return;
    if(!verifiedSshService(state,id,ownService?.attemptId)||!state.attemptId||
      (mode==='stop'&&ownService?.serviceId||uncertainOriginal)&&state.serviceId!==ownService?.serviceId)throw Error('Service changed');
    if(mode==='stop'&&serviceStopAction(state)!==stopAction){
      acceptServiceObservation(state,id);setNotice(t('作业服务状态已变化，请核对后再操作。'));return;
    }
    result=await invoke(mode==='stop'?'compute.sshService.disconnect':'compute.sshService.check',{connectionId:id,attemptId:state.attemptId});
   }
   else {
    const base={connectionId:id,profileId:own.id,profileVersion:own.version};
    await invoke('compute.resource.activate',{kind:'ssh-connection',...base});
    const active=()=>current(ticket,own)&&selectedRef.current===id&&!blocked.current;
    if(!active())return;
    if(mode==='update'){
     const target={...base,...ready?{expectedAttemptId:ownService?.attemptId}:{}};
     const next=await updateReview.reviewAndUpdate(active,
      ()=>invoke<ServiceUpdateReview>('compute.sshService.reviewUpdate',target),
      async approvalId=>{
       const updated=await invoke<IndependentSshService>('compute.sshService.connect',{...target,requestId:crypto.randomUUID(),mode,approvalId});
       if(updated?.error?.code&&retryableUpdateReview(updated.error.code))throw Error(updated.error.code);
       return updated;
      });
     if(!next){if(active())setNotice('');return;}result=next;
    }else result=await invoke('compute.sshService.connect',{...base,requestId:crypto.randomUUID(),mode});
   }
    if(!current(ticket,own))return;acceptServiceObservation(result,id,mode==='stop'?ownService?.attemptId:undefined);
   settled=true;
   if(mode==='stop'?result.status==='disconnected'&&result.serviceActive!==true:result.workflowReady){
    toast.show({message:t(mode!=='stop'?'作业服务已连接，终端仍可使用。':stopAction==='cancel'?'已取消这次作业服务接入，SSH 终端仍可使用。':'此连接的作业服务通道已断开，SSH 终端仍可使用。')});
   }else{
    const message=mode==='stop'?t('服务停止尚未确认，请核对原连接；不会自动重试。'):
     result.status==='failed'&&mode==='setup'?t('作业服务启动失败。'):
     t('作业服务尚未就绪，请核对当前状态。');
    resultFailed=result.status==='failed'||result.status==='unknown'||!!result.error?.code;
    setNotice(resultFailed?operationErrorMessage(operation,Error(result.error?.code||message),message):message);
   }
   const [saved,next]=await Promise.all([invoke<SshServiceRegistrationState>('compute.sshService.registration',{profileId:own.id,profileVersion:own.version}),invoke<IndependentSshService>('compute.sshService.status',{connectionId:id})]);
    if(!current(ticket,own)||selectedRef.current!==id)return;if(saved.profileId!==own.id||saved.profileVersion!==own.version)throw Error('Connection changed');acceptServiceObservation(next,id);setRegistration(saved);onChanged?.();
  }catch(error){if(current(ticket,own)){
   const serviceCode=serviceRejectedCode(error);
   if(!settled&&(serviceCode==='ssh_service_desktop_update_available'||serviceCode==='worker_protocol_incompatible'))setDesktopUpdateIssue({connectionId:id,code:serviceCode});
   if(!resultFailed){
    const message=t(serviceCode?serviceErrorMessage(serviceCode):sshConnectionMessage(error));
    setNotice(operationErrorMessage(settled?'compute.ssh-service-refresh':operation,error,message));
   }
  }}finally{flight.current=false;if(alive.current){setBusy(false);onBusyChange?.(false);}}
 }
 const desktopUpdateCode=desktopUpdateIssue?.connectionId===selected?desktopUpdateIssue.code:ownService?.error?.code;
 const desktopUpdateRequired=!!selected&&['ssh_service_desktop_update_available','worker_protocol_incompatible'].includes(desktopUpdateCode||'');
 const desktopUpdateHint=serviceErrorMessage(desktopUpdateCode);
 async function checkDesktopUpdate(){
  if(desktopUpdatePhase==='checking')return;
  setDesktopUpdatePhase('checking');setDesktopUpdateDiagnostic('');
  const fail=(error:unknown)=>{
   if(!alive.current)return;
   setDesktopUpdatePhase('error');
   setDesktopUpdateDiagnostic(operationErrorMessage('compute.check-desktop-update',error,t('检查或安装更新失败。')));
  };
  try{const result=await invoke<UpdateState>('updates.check',{});if(result.phase==='error')fail(Error('desktop_update_check_failed'));else if(alive.current)setDesktopUpdatePhase(result.phase);}
  catch(error){fail(error);}
 }
 const canAttach=!!authenticated&&!loading&&!busy&&!connectionBusy&&ownService?.status==='connected'&&!ownService.workflowReady;
 const canStart=!!authenticated&&!loading&&!busy&&!connectionBusy&&!['connecting','connected','disconnecting','unknown'].includes(ownService?.status||'');
 const canCheck=!!authenticated&&!busy&&!connectionBusy&&(ready||uncertainOriginal||canStart||canAttach);
 const canUpdate=!desktopUpdateRequired&&(canStart||!!authenticated&&!loading&&!busy&&!connectionBusy&&ready&&!!ownService?.attemptId);
 return <section className="ssh-service-settings" data-testid="ssh-service-settings"><div className="compute-resource-editor-title"><Button variant="icon" size="sm" className="icon-button" aria-label={t('返回连接列表')} disabled={busy} onClick={onClose}><ChevronLeft size={18} aria-hidden="true"/></Button><strong>{profile.name} · {t('作业服务设置')}</strong><Button variant="icon" size="sm" className="icon-button" aria-label={t('刷新作业服务设置')} disabled={busy||loading} onClick={()=>void refresh(true)}><RefreshCw size={15} aria-hidden="true"/></Button></div>
  <LoadingState busy={loading&&!registration} label={t('正在读取')}/>
  {updateReview.dialog}
  {!desktopUpdateRequired&&registration?.registration&&!canReadBundledJobFormat(ownService?.health??registration.registration)&&<Notice severity="warning">{t('此次更新涉及作业记录格式变化，升级前将核对原任务的追踪情况。')}</Notice>}
  {registration&&<div className="ssh-service-registration">
   <span>{t('服务登记')}</span><strong data-testid="ssh-service-registration">{t(registration?.status==='configured'?'已登记':registration?.status==='maintenance_required'?'需要维护':'未登记')}</strong>
  </div>}
  {registration?.registration&&<Disclosure data-testid="ssh-service-locations" summary={t('已登记的位置')}>
   <dl>
    <dt>{t('作业服务目录')}</dt><dd><code>{registration.registration.root}</code></dd>
    <dt>{t('作业服务管理包')}</dt><dd><code>{registration.registration.runtime}</code></dd>
    {registration.registration.locations&&<>
     <dt>{t('登录目录')}</dt><dd><code>{registration.registration.locations.loginDirectory}</code></dd>
     <dt>{t('工作区（来自服务已登记项目）')}</dt>
     <dd><ul>{registration.registration.locations.workspaces.map(row=>
      <li key={row.path}><code>{row.path}</code> · {row.projectId} · {t(row.status==='observed'?'最近核对存在':'此前核对，当前未确认')}</li>
     )}</ul></dd>
     <dt>{t('远端集群技能目录')}</dt>
     <dd>{registration.registration.locations.skills.length?<ul>{registration.registration.locations.skills.map(row=>
      <li key={row.path}><code>{row.path}</code> · {t(row.status==='observed'?'最近核对存在':'此前核对，当前未确认')}</li>
     )}</ul>:t('尚未观测到远端集群技能。')}</dd>
    </>}
    {registration.localProjectSkillsRoot&&<>
     <dt>{t('本机项目技能目录')}</dt><dd><code>{registration.localProjectSkillsRoot}</code></dd>
    </>}
   </dl>
  </Disclosure>}
  <div className="ssh-service-login"><button className={authenticated?'button':'button primary'} data-testid="ssh-service-login" disabled={busy||connectionBusy} onClick={()=>void onLogin(profile)}>{t('打开登录终端')}</button><label>{t('已登录的连接')}<select data-testid="ssh-service-connection" value={selected} disabled={busy||loading} onChange={event=>void selectConnection(event.target.value)}><option value="">{t('请选择已登录的连接')}</option>{candidates.map((value,index)=><option key={value.connectionId} value={value.connectionId}>{t('终端')} {index+1} · v{value.profileVersion} · {t(sshStateLabel(value.status))} · {t(sshStateLabel(value.authentication))}</option>)}</select></label></div>
  {!loading&&preferredConnection.current&&!connection&&<Notice compact severity="warning" data-testid="ssh-service-original-unavailable">{t('找不到原 SSH 连接。请刷新连接列表并核对原终端。')}</Notice>}
  {!authenticated&&<Notice compact>{t('请先在终端完成此连接的登录。普通 SSH 模式仅提供终端操作。')}</Notice>}
  {authenticated&&serviceIdentityUnconfirmed(ownService?.error?.code)&&<Notice compact severity="warning" data-testid="ssh-service-identity-status">{t('SSH 认证有效；作业服务身份尚未核对。')}</Notice>}
  {desktopUpdateRequired&&<Notice compact action={<Button data-testid="ssh-service-check-desktop" disabled={desktopUpdatePhase==='checking'} onClick={()=>void checkDesktopUpdate()}>{t('检查本地桌面更新')}</Button>}>
   {desktopUpdateDiagnostic||t(!desktopUpdatePhase?desktopUpdateHint:desktopUpdatePhase==='checking'?'正在检查更新…':desktopUpdatePhase==='available'||desktopUpdatePhase==='ready'?'有新版本可用。':desktopUpdatePhase==='current'?'当前已是最新版本。':desktopUpdatePhase==='disabled'?'安装到 Windows 工作区后可检查更新。':'请在设置的更新页查看进度。')}
  </Notice>}
  <div className="button-row ssh-service-actions">{registration?.status==='unconfigured'&&<button className={authenticated?'button primary':'button'} data-testid="ssh-service-setup" disabled={!canStart} onClick={()=>void operate('setup')}>{t('首次设置并登记服务')}</button>}{registration?.status==='configured'&&<button className={authenticated&&!ready?'button primary':'button'} data-testid="ssh-service-reuse" disabled={!canStart&&!canAttach} onClick={()=>void operate('reuse')}>{t('连接已登记服务')}</button>}{registration?.registration&&<><button className="button" data-testid="ssh-service-check" disabled={!canCheck} onClick={()=>void operate('check')}>{t('检查作业服务')}</button><button className="button" data-testid="ssh-service-update" disabled={!canUpdate} onClick={()=>void operate('update')}>{t(updateReview.retry?'重新核对托管任务':'更新作业服务')}</button></>}{authenticated&&connection&&<SshServiceWorkspaceRecovery key={JSON.stringify([connection.connectionId,profile.id,profile.version])}
    target={{connectionId:connection.connectionId,profileId:profile.id,profileVersion:profile.version}} resourceName={profile.name}
    entry={registration?.status==='unconfigured'?'setup':'settings'} disabled={loading||busy||connectionBusy}
    onConfirmed={()=>{setNotice('');void refresh();}}/>}{stopAction&&<button className="button" data-testid="ssh-service-stop" disabled={busy||connectionBusy} onClick={()=>void operate('stop')}>{t(serviceStopLabels[stopAction])}</button>}</div>
  {ownService&&<Notice compact>{t('作业服务')}：{t(ownService.status==='failed'&&ownService.phase!=='stopping'&&ownService.phase!=='returning_terminal'?'????':sshStateLabel(ownService.status))}{ownService.status==='connected'&&ownService.workflowReady&&<> · {t(ownService.operator==='agent'?'Agent 使用服务':'服务未交给 Agent')}</>}</Notice>}<SshServiceObservation state={ownService}/>{notice&&<Notice compact severity={updateReview.retry?'warning':'info'} data-testid={updateReview.retry?'service-update-review-failed':undefined}>{notice}</Notice>}{ready&&<div className="ssh-service-scheduler"><SshSchedulerSetup key={selected+':'+ownService!.attemptId} connectionId={selected} attemptId={ownService!.attemptId!} suggestedWorkfileRoot={suggestedWorkfileRoot} onSaved={onSchedulerSaved} currentResource={activeResource?.kind==='ssh-connection'&&activeResource.connectionId===selected&&activeResource.status==='selected'&&activeResource.capabilities?.service.workflowReady===true}/></div>}
 </section>;
}
