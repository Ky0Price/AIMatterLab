import Notice from '../../ui/Notice';
import Button from '../../ui/Button';
import {useEffect,useRef,useState} from 'react';
import {resourceWorkspaces} from '../../api/compute-resources';
import {operationErrorMessage,type OperationId} from '../../api/operation-diagnostics';
import type {ResourceWorkspacePreview,ResourceWorkspaceReference} from '../../../contracts/dto/compute';
import {Modal} from '../../ui/Dialogs';
import {t} from '../../ui/i18n';
import {sshConnectionCode,sshWorkspaceMessage} from './ssh-connection-types';
import './resource-workspace.css';

type Target=ResourceWorkspaceReference;
export type ServiceRecovery='prepare'|'setup'|'settings'|'terminal';
type Stage='preview'|'confirm'|'handoff';
const workspaceOperation={
 preview:'compute.workspace-preview',
 confirm:'compute.workspace-confirm',
 handoff:'terminal.ssh-publish',
} satisfies Record<Stage,OperationId>;
type Failure={stage:Stage;input:string;message:string};
export type WorkspacePreview=ResourceWorkspacePreview;
export function sameWorkspaceTarget(a:Target,b:Target){return a.connectionId===b.connectionId&&a.profileId===b.profileId&&a.profileVersion===b.profileVersion;}
export function previewResourceWorkspace(target:Target,directory?:string){return resourceWorkspaces.preview({connectionId:target.connectionId,profileId:target.profileId,profileVersion:target.profileVersion,...directory===undefined?{}:{directory}});}
export function workspaceFailureMessage(error:unknown,stage:Stage){
 const code=sshConnectionCode(error);
 const original=error instanceof Error?error.message:String(error);
 const diagnostic=code&&!original.includes(code)?`${code} ${original}`:error;
 return operationErrorMessage(workspaceOperation[stage],diagnostic,t(sshWorkspaceMessage(error,stage)));
}

export default function ResourceWorkspaceReview({target,resourceName,initial,initialError,resumeHandoff=false,isCurrent,onClose,onConfirmed,changing=false,serviceRecovery}:{target:Target;resourceName:string;initial?:WorkspacePreview;initialError?:string;resumeHandoff?:boolean;isCurrent:()=>boolean;onClose:()=>void;onConfirmed:(receipt:WorkspacePreview)=>void|Promise<void>;changing?:boolean;serviceRecovery?:ServiceRecovery}){
 const [preview,setPreview]=useState(initial),[directory,setDirectory]=useState(initial?.root??''),[reviewedInput,setReviewedInput]=useState(initialError&&!resumeHandoff?null:initial?.root??null);
 const [pending,setPending]=useState<Stage|null>(null);
 const [failure,setFailure]=useState<Failure|null>(initialError?{stage:resumeHandoff?'handoff':'preview',input:initial?.root??'',message:initialError}:null);
 const flight=useRef(false);
 const matchedPreview=directory===reviewedInput?preview:undefined;
 const ready=!!matchedPreview&&!matchedPreview.conflict&&(matchedPreview.status==='confirmed'||!!matchedPreview.confirmationId);
 const discovery=matchedPreview?.serviceDiscovery;
 const verifiedDiscovery=discovery==='existing'||discovery==='offline'||discovery==='new';
 const canConfirm=ready&&(!serviceRecovery||matchedPreview.status!=='confirmed'&&verifiedDiscovery);
 const currentFailure=failure?.input===directory?failure:null;
 const canPreview=!ready||((changing||matchedPreview.status!=='confirmed')&&currentFailure?.stage!=='confirm'&&pending!=='confirm');
 async function act(confirm:boolean){
  if(flight.current||!isCurrent()||confirm&&(!canConfirm||!preview))return;
  let stage:Stage=confirm?'confirm':'preview';
  flight.current=true;setPending(stage);setFailure(null);
  try{
   if(!confirm||!preview){
    const next=await previewResourceWorkspace(target,directory.trim()||undefined);
    if(!isCurrent())return;
    if(!sameWorkspaceTarget(next,target)||preview&&(next.account!==preview.account||next.hostname!==preview.hostname))throw Error(t('当前资源已变化，请重新核对。'));
    setPreview(next);setReviewedInput(next.root);setDirectory(next.root);
   }else{
    const next=preview.status==='confirmed'?preview:await resourceWorkspaces.confirm({
     connectionId:target.connectionId,profileId:target.profileId,profileVersion:target.profileVersion,confirmationId:preview.confirmationId!
    });
    if(!isCurrent())return;
    if(!sameWorkspaceTarget(next,target)||next.root!==preview.root||next.account!==preview.account||next.hostname!==preview.hostname)throw Error(t('工作区确认回执与当前资源不一致。'));
    if(next.conflict){setPreview(next);return;}
    if(next.status!=='confirmed')throw Error(t('工作区确认回执与当前资源不一致。'));
    setPreview(next);
    if(!changing){stage='handoff';setPending(stage);}
    await onConfirmed(next);
   }
  }catch(error){
   if(isCurrent()){
    if(stage==='preview'||['ssh_workspace_changed','ssh_workspace_confirmation_required'].includes(sshConnectionCode(error)))setReviewedInput(null);
    setFailure({stage,input:directory,message:workspaceFailureMessage(error,stage)});
   }
  }
  finally{flight.current=false;if(isCurrent())setPending(null);}
 }
 useEffect(()=>{if(serviceRecovery)void act(false);},[]);
 function dismiss(){
  if(preview?.confirmationId&&isCurrent())void resourceWorkspaces.cancel({connectionId:target.connectionId,profileId:target.profileId,profileVersion:target.profileVersion,confirmationId:preview.confirmationId}).catch(()=>{});
  onClose();
 }
 const busy=pending!==null;
 const previewLabel=pending==='preview'?'正在核对目录…':ready?'重新核对':currentFailure?'重试核对目录':'核对目录';
 const confirmLabel=pending==='handoff'?'正在交接…':pending==='confirm'?'正在确认目录…':currentFailure?.stage==='confirm'?'重试确认':changing?'确认更换工作区':matchedPreview?.status==='confirmed'?'继续交接':'确认并交接';
 return <Modal title={t(serviceRecovery?'核对原工作区与作业服务':changing?'更换远端总工作区':'交接前确认远端总工作区')} onClose={dismiss} closeDisabled={busy}>
  <section className="resource-workspace-review" data-testid="resource-workspace-review">
   <dl><dt>{t('计算资源')}</dt><dd>{preview?.resourceName??resourceName}</dd>{preview&&<><dt>{t('远端账号')}</dt><dd><code>{preview.account}@{preview.hostname}</code></dd></>}</dl>
   <form onSubmit={event=>{event.preventDefault();if(canPreview)void act(false);}}>
    <label>{t('远端总工作区')}<input data-testid="resource-workspace-path" data-guide-target={ready?undefined:'ssh-workspace-path'} placeholder="~/AIMatterLab" value={directory} onChange={event=>setDirectory(event.currentTarget.value)} readOnly={busy}/></label>
    {canPreview&&<Button type="submit" variant={ready?'secondary':'primary'} data-testid="resource-workspace-preview" data-guide-target={ready?undefined:'ssh-workspace-preview'} loading={pending==='preview'} disabled={pending==='confirm'||pending==='handoff'}>{t(previewLabel)}</Button>}
   </form>
   {matchedPreview?<>
    <div className="resource-workspace-tree"><code dir="ltr" data-testid="resource-workspace-resolved">{matchedPreview.root}</code>
     <ul><li><code>workfile/</code> · {t('按日期保管会话的计算输入与结果')}</li><li><code>software/</code> · {t('存放从零配置的工具和版本记录')}</li></ul>
    </div>
    <p className="muted">{t(changing?'已绑定的会话继续使用原工作目录。':'可以使用已有目录，原有内容会保留。')}</p>
    {matchedPreview.existingServiceRoot&&<p>{t(serviceRecovery?'核对到的作业服务目录':'将接入此远端作业服务')} · <code>{matchedPreview.existingServiceRoot}</code></p>}
    {serviceRecovery&&<ServiceDiscoveryResult status={discovery} reason={matchedPreview.serviceDiscoveryReason} confirmed={matchedPreview.status==='confirmed'} recovery={serviceRecovery}/>}
    {matchedPreview.conflict&&<Notice severity="error" compact>{t('目录项冲突')} · <code>{matchedPreview.conflict}</code></Notice>}
   </>:!currentFailure&&<Notice compact>{t('先核对这个路径及远端解析结果。')}</Notice>}
   {ready&&matchedPreview.status==='confirmed'&&(!changing||serviceRecovery)&&<p>{t('目录已确认')}</p>}
   {currentFailure&&<Notice severity="error"><strong>{t(currentFailure.stage==='preview'?'远端工作区需要核对':currentFailure.stage==='confirm'?'目录确认待核对':'托管交接需要核对')}</strong><p>{currentFailure.message}</p></Notice>}
   <div className="button-row"><Button disabled={busy} onClick={dismiss}>{t(serviceRecovery?'返回作业服务':changing?'取消':'稍后交接')}</Button>
    {canConfirm&&<Button variant="primary" data-testid="resource-workspace-confirm" data-guide-target="ssh-workspace-confirm" loading={pending==='confirm'||pending==='handoff'} disabled={pending==='preview'} onClick={()=>void act(true)}>{t(confirmLabel)}</Button>}</div>
  </section>
 </Modal>;
}

const discoveryMessages={
 existing:'已核对到此工作区的在线作业服务。此次核对只读取状态。',
 offline:'已找到原作业服务目录，尚未观测到运行中的原服务。请在原终端核对服务状态后重试。',
 new:'此工作区未发现已有作业服务。若曾在其他目录使用作业服务，请先核对此前的工作区。',
 unknown:'尚无法核对这个目录的作业服务。请核对远端账号、原工作区路径及访问权限，然后重新核对。',
 ambiguous:'找到多个可能的原作业服务。可输入已知的原工作区重新核对。若同一目录仍有多个候选，请回原终端核对；此处仅查看状态。',
} as const;
const discoveryReasons={
 layout_unverified:'工作区布局或访问权限尚未核对。',
 scan_limit:'目录中的记录超出本次核对范围。',
 receipt_unverified:'已有服务的身份记录尚未通过核对。',
 database_unreadable:'无法读取原服务的登记数据。',
 unbound_offline:'发现尚未关联到此工作区的离线服务。',
 unbound_workspace_unconfirmed:'找到可能的旧服务，但当前目录尚未和该服务关联。',
 process_unverified:'尚无法核对原服务进程。',
 probe_unavailable:'尚未收到完整的远端核对结果。',
 identity_mismatch:'远端账号、服务身份或保存的记录与上次核对不一致。',
} as const;
const followUpMessages={
 prepare:'返回后可在原连接上选择「准备作业服务」。',
 setup:'返回后可在原连接上选择「首次设置并登记服务」。',
 settings:'返回后可在同一登录的作业服务设置继续核对。',
 terminal:'返回 SSH 连接后，可选择「重试作业服务」。',
} as const;
function ServiceDiscoveryResult({status,reason,confirmed,recovery}:{status:WorkspacePreview['serviceDiscovery'];reason:WorkspacePreview['serviceDiscoveryReason'];confirmed:boolean;recovery:ServiceRecovery}){
 return <Notice severity={status==='unknown'||status==='ambiguous'||status==='offline'?'warning':'info'} data-testid="ssh-service-workspace-discovery" data-status={status}>
  <p>{t(status?discoveryMessages[status]:'未取得作业服务的核对结果。可重新核对此路径。')}</p>
  {status==='unknown'&&reason&&<p>{t(discoveryReasons[reason])}</p>}
  {confirmed&&status==='existing'&&<p>{t(followUpMessages[recovery])}</p>}
 </Notice>;
}
