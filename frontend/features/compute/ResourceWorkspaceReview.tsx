import Notice from '../../ui/Notice';
import Button from '../../ui/Button';
import Disclosure from '../../ui/Disclosure';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {resourceWorkspaces} from '../../api/compute-resources';
import {operationErrorMessage,type OperationId} from '../../api/operation-diagnostics';
import type {ResourceServiceMigrationReview,ResourceWorkspacePreview,ResourceWorkspaceReference} from '../../../contracts/dto/compute';
import {Modal} from '../../ui/Dialogs';
import {ConfirmDialog} from '../../ui/ConfirmDialog';
import {t} from '../../ui/i18n';
import {sshConnectionCode,sshWorkspaceMessage} from './ssh-connection-types';
import WorkspaceMigrationHistory from './WorkspaceMigrationHistory';
import './resource-workspace.css';

type Target=ResourceWorkspaceReference;
export type ServiceRecovery='prepare'|'setup'|'settings'|'terminal';
type WorkspaceStage='preview'|'confirm'|'handoff';
type MigrationStage='migration-review'|'migration';
type Stage=WorkspaceStage|MigrationStage;
const workspaceOperation={
 preview:'compute.workspace-preview',
 confirm:'compute.workspace-confirm',
 'migration-review':'compute.workspace-review-migration',
 migration:'compute.workspace-migrate',
 handoff:'terminal.ssh-publish',
} satisfies Record<Stage,OperationId>;
type Failure={stage:Stage;input:string;message:string;stale?:boolean};
type Migration={workspace:WorkspacePreview;review:ResourceServiceMigrationReview};
export type WorkspacePreview=ResourceWorkspacePreview;
export function sameWorkspaceTarget(a:Target,b:Target){return a.connectionId===b.connectionId&&a.profileId===b.profileId&&a.profileVersion===b.profileVersion;}
export function previewResourceWorkspace(target:Target,directory?:string){return resourceWorkspaces.preview({connectionId:target.connectionId,profileId:target.profileId,profileVersion:target.profileVersion,...directory===undefined?{}:{directory}});}
export function workspaceFailureMessage(error:unknown,stage:WorkspaceStage){
 const code=sshConnectionCode(error);
 const original=error instanceof Error?error.message:String(error);
 const diagnostic=code&&!original.includes(code)?`${code} ${original}`:error;
 return operationErrorMessage(workspaceOperation[stage],diagnostic,t(sshWorkspaceMessage(error,stage)));
}
export function migrationActivationMessage(activation:WorkspacePreview['migrationActivation']){
 return t(activation==='ready'?'旧作业服务已退役，目标作业服务已启动并核对。':'旧作业服务已退役，原记录已保留。请在原 SSH 连接上重试接入目标作业服务。');
}

const migrationChanged='workspace_migration_review_changed';
const migrationUnavailable='workspace_migration_unavailable';
const migrationBlockedMessages=new Map([
 ['workspace_migration_shared_service','旧服务也管理其他工作区。当前版本无法单独收回它对这个工作区的写权，原服务继续运行。'],
 ['workspace_migration_source_unverified','旧记录指向这个工作区，但原作业归属或服务写权尚未核实。请在原连接查看作业记录。'],
 ['workspace_migration_project_conflict','旧服务对同一项目的授权登记不一致，暂时无法接管。'],
 ['workspace_migration_environment_conflict','旧服务对正式计算环境的登记不一致，暂时无法接管。'],
 ['workspace_migration_cluster_conflict','旧服务的队列目标或派发政策存在冲突，暂时无法接管。'],
 ['workspace_migration_configuration_unverified','尚无法核对原项目、环境或队列配置，暂时无法接管。'],
]);
function migrationErrorCode(error:unknown){
 const value=error as {code?:unknown;message?:unknown}|null;
 for(const candidate of [value?.code,value?.message,String(error)]){
  const code=String(candidate??'').slice(0,4096).match(/\bworkspace_migration_(?:review_changed|unavailable)\b/)?.[0];
  if(code)return code;
 }
}
function migrationFailureMessage(error:unknown,stage:MigrationStage){
 const code=migrationErrorCode(error);
 const message=code===migrationChanged?'工作区、旧服务或任务清单已变化。请查看重新核对的结果。':
  stage==='migration-review'?'未能核对旧服务的写权与任务清单。请重新核对原工作区。':'旧服务接管结果待核对。请重新核对原工作区。';
 return operationErrorMessage(workspaceOperation[stage],Error(code||migrationUnavailable),t(message));
}
function verifiedMigration(workspace:WorkspacePreview,review:ResourceServiceMigrationReview){
 const count=(value:number)=>Number.isSafeInteger(value)&&value>=0;
 if(!review||review.root!==workspace.root||!Array.isArray(review.sources)||
    ![review.totalCount,review.unfinishedCount,review.lossCount].every(count)||
    review.unfinishedCount>review.totalCount||review.lossCount>review.totalCount)throw Error(migrationUnavailable);
 if(review.level==='blocked')return review;
 if(review.level!==(review.lossCount?'danger':review.unfinishedCount?'warning':'ready')||
    typeof review.approvalId!=='string'||!review.approvalId||typeof review.targetRoot!=='string'||!review.targetRoot.startsWith('/'))throw Error(migrationUnavailable);
 const originals=workspace.serviceMigration?.sources??[];
 const uniqueSources=new Set(review.sources.map(source=>JSON.stringify([source.hostname,source.root])));
 if(!originals.length||workspace.serviceMigration?.sourceCount!==originals.length||originals.length!==review.sources.length||uniqueSources.size!==review.sources.length||
    originals.some(source=>!uniqueSources.has(JSON.stringify([source.hostname,source.root]))))throw Error(migrationChanged);
 return review;
}

export default function ResourceWorkspaceReview({target,resourceName,initial,initialError,resumeHandoff=false,isCurrent,onClose,onConfirmed,changing=false,serviceRecovery}:{target:Target;resourceName:string;initial?:WorkspacePreview;initialError?:string;resumeHandoff?:boolean;isCurrent:()=>boolean;onClose:()=>void;onConfirmed:(receipt:WorkspacePreview,action?:'migration')=>void|Promise<void>;changing?:boolean;serviceRecovery?:ServiceRecovery}){
 const [preview,setPreview]=useState(initial),[directory,setDirectory]=useState(initial?.root??''),[reviewedInput,setReviewedInput]=useState(initialError&&!resumeHandoff?null:initial?.root??null);
 const [pending,setPending]=useState<Stage|null>(null);
 const [failure,setFailure]=useState<Failure|null>(initialError?{stage:resumeHandoff?'handoff':'preview',input:initial?.root??'',message:initialError}:null);
 const [migration,setMigration]=useState<Migration|null>(null),[confirmation,setConfirmation]=useState<Migration|null>(null),[migrated,setMigrated]=useState<WorkspacePreview|null>(null);
 const flight=useRef(false);
 const matchedPreview=directory===reviewedInput?preview:undefined;
 const ready=!!matchedPreview&&!matchedPreview.conflict&&(matchedPreview.status==='confirmed'||!!matchedPreview.confirmationId);
 const discovery=matchedPreview?.serviceDiscovery;
 const verifiedDiscovery=discovery==='existing'||discovery==='offline'||discovery==='new';
 const canConfirm=ready&&!matchedPreview.serviceMigration&&(!migrated||!changing&&!serviceRecovery)&&(!serviceRecovery||matchedPreview.status!=='confirmed'&&verifiedDiscovery);
 const currentMigration=migration?.workspace===matchedPreview?migration:null;
 const approvedMigration=confirmation===currentMigration?confirmation:null;
 const latestMigration=useRef(currentMigration);latestMigration.current=currentMigration;
 const currentFailure=failure?.input===directory?failure:null;
 const canPreview=!migrated&&(!ready||((changing||matchedPreview.status!=='confirmed')&&currentFailure?.stage!=='confirm'&&pending!=='confirm'));
 async function act(confirm:boolean,previous?:WorkspacePreview,keepFailure=false){
  if(flight.current||!isCurrent()||confirm&&(!canConfirm||!preview))return;
  const operation:{stage:WorkspaceStage|'migration-review';input:string}={stage:confirm?'confirm':'preview',input:directory};
  async function readMigration(workspace:WorkspacePreview){
   if(!workspace.serviceMigration||workspace.conflict)return;
   operation.stage='migration-review';setPending(operation.stage);
   const review=await resourceWorkspaces.reviewMigration({connectionId:target.connectionId,profileId:target.profileId,profileVersion:target.profileVersion,directory:workspace.root});
   if(isCurrent())setMigration({workspace,review:verifiedMigration(workspace,review)});
  }
  flight.current=true;setPending(operation.stage);if(!keepFailure)setFailure(null);
  try{
   if(!confirm||!preview){
    setMigration(null);setConfirmation(null);
    const next=previous??await previewResourceWorkspace(target,directory.trim()||undefined);
    if(!isCurrent())return;
    if(!sameWorkspaceTarget(next,target)||preview&&(next.account!==preview.account||next.hostname!==preview.hostname))throw Error(t('当前资源已变化，请重新核对。'));
    operation.input=next.root;
    setPreview(next);setReviewedInput(next.root);setDirectory(next.root);
    await readMigration(next);
   }else{
    const next=preview.status==='confirmed'?preview:await resourceWorkspaces.confirm({
     connectionId:target.connectionId,profileId:target.profileId,profileVersion:target.profileVersion,confirmationId:preview.confirmationId!
    });
    if(!isCurrent())return;
    if(!sameWorkspaceTarget(next,target)||next.root!==preview.root||next.account!==preview.account||next.hostname!==preview.hostname)throw Error(t('工作区确认回执与当前资源不一致。'));
    setPreview(next);
    if(next.status!=='confirmed'){await readMigration(next);return;}
    if(!changing){operation.stage='handoff';setPending(operation.stage);}
    await onConfirmed(next);
   }
  }catch(error){
   if(isCurrent()){
    const {stage,input}=operation;
    if(stage==='preview'||['ssh_workspace_changed','ssh_workspace_confirmation_required'].includes(sshConnectionCode(error)))setReviewedInput(null);
    setFailure({stage,input,message:stage==='migration-review'?migrationFailureMessage(error,stage):workspaceFailureMessage(error,stage)});
   }
  }
  finally{flight.current=false;if(isCurrent())setPending(null);}
 }
 useEffect(()=>{
  if(serviceRecovery)void act(false);
  else if(initial?.serviceMigration&&!initialError)void act(false,initial);
 },[]);
 async function executeMigration(selected:Migration){
  const {workspace,review}=selected;
  if(flight.current||!isCurrent()||latestMigration.current!==selected||!review.approvalId||review.level==='blocked')return;
  flight.current=true;latestMigration.current=null;setConfirmation(null);setMigration(null);setPending('migration');setFailure(null);
  let refresh=false;
  try{
   const next=await resourceWorkspaces.migrate({connectionId:target.connectionId,profileId:target.profileId,profileVersion:target.profileVersion,approvalId:review.approvalId});
   if(!isCurrent())return;
   if(!next||!sameWorkspaceTarget(next,target)||next.status!=='confirmed'||next.root!==workspace.root||
      next.account!==workspace.account||next.hostname!==workspace.hostname||next.conflict||next.serviceMigration||
      next.existingServiceRoot&&next.existingServiceRoot!==review.targetRoot)throw Error(migrationUnavailable);
   setPreview(next);setMigrated(next);
  }catch(error){
   if(isCurrent()){
    refresh=migrationErrorCode(error)===migrationChanged;
    setFailure({stage:'migration',input:workspace.root,message:migrationFailureMessage(error,'migration'),stale:refresh});
   }
  }finally{flight.current=false;if(isCurrent())setPending(null);}
  if(refresh&&isCurrent())await act(false,undefined,true);
 }
 function requestMigration(selected:Migration){
  if(flight.current||!isCurrent()||latestMigration.current!==selected||!selected.review.approvalId)return;
  if(selected.review.level==='ready')void executeMigration(selected);
  else if(selected.review.level!=='blocked')setConfirmation(selected);
 }
 function dismiss(){
  if(migrated&&(changing||serviceRecovery)&&isCurrent()){
   void onConfirmed(migrated,'migration');return;
  }
  if(preview?.confirmationId&&isCurrent())void resourceWorkspaces.cancel({connectionId:target.connectionId,profileId:target.profileId,profileVersion:target.profileVersion,confirmationId:preview.confirmationId}).catch(()=>{});
  onClose();
 }
 const busy=pending!==null||approvedMigration!==null;
 const previewLabel=pending==='preview'?'正在核对目录…':ready||matchedPreview?.serviceMigration||matchedPreview?.serviceOwnerHostname?'重新核对':currentFailure?'重试核对目录':'核对目录';
 const confirmLabel=pending==='handoff'?'正在交接…':pending==='confirm'?'正在确认目录…':currentFailure?.stage==='confirm'?'重试确认':changing?'确认更换工作区':matchedPreview?.status==='confirmed'?'继续交接':'确认并交接';
 const migrationView=!!(matchedPreview?.serviceMigration||migrated);
 const reviewDialog=<Modal title={t(serviceRecovery?'核对原工作区与作业服务':changing?'更换远端总工作区':'交接前确认远端总工作区')} onClose={dismiss} wide={migrationView} dismissOnBackdrop={!migrationView} closeDisabled={busy}>
  <section className="resource-workspace-review" data-testid="resource-workspace-review">
   <dl><dt>{t('计算资源')}</dt><dd>{preview?.resourceName??resourceName}</dd>{preview&&<><dt>{t('远端账号')}</dt><dd><code>{preview.account}@{preview.hostname}</code></dd></>}</dl>
   <form onSubmit={event=>{event.preventDefault();if(canPreview&&!busy)void act(false);}}>
    <label>{t('远端总工作区')}<input data-testid="resource-workspace-path" data-guide-target={ready?undefined:'ssh-workspace-path'} placeholder="~/AIMatterLab" value={directory} onChange={event=>setDirectory(event.currentTarget.value)} readOnly={busy||!!migrated}/></label>
    {canPreview&&<Button type="submit" variant={ready?'secondary':'primary'} data-testid="resource-workspace-preview" data-guide-target={ready?undefined:'ssh-workspace-preview'} loading={pending==='preview'||pending==='migration-review'} disabled={busy}>{t(previewLabel)}</Button>}
   </form>
   {matchedPreview?<>
    <div className="resource-workspace-tree"><code dir="ltr" data-testid="resource-workspace-resolved">{matchedPreview.root}</code>
     <ul><li><code>workfile/</code> · {t('按日期保管会话的计算输入与结果')}</li><li><code>software/</code> · {t('存放从零配置的工具和版本记录')}</li></ul>
    </div>
    <p className="muted">{t(changing?'已绑定的会话继续使用原工作目录。':'可以使用已有目录，原有内容会保留。')}</p>
    {matchedPreview.existingServiceRoot&&<p>{t(serviceRecovery||matchedPreview.serviceOwnerHostname?'核对到的作业服务目录':'将接入此远端作业服务')} · <code>{matchedPreview.existingServiceRoot}</code></p>}
    {!migrated&&(serviceRecovery||matchedPreview.serviceMigration||matchedPreview.serviceOwnerHostname)&&<ServiceDiscoveryResult preview={matchedPreview} recovery={serviceRecovery} migrationAvailable={!!currentMigration&&currentMigration.review.level!=='blocked'}/>}
    {pending==='migration-review'&&<Notice compact>{t('正在核对旧服务的写权与任务清单…')}</Notice>}
    {currentMigration&&<WorkspaceMigrationDetails review={currentMigration.review}/>}
    {!!matchedPreview.retiredSourceCount&&<WorkspaceMigrationHistory key={JSON.stringify([target.connectionId,target.profileId,target.profileVersion,matchedPreview.workspaceId,matchedPreview.root])}
     target={target} root={matchedPreview.root} isCurrent={isCurrent}/>}
    {matchedPreview.conflict&&<Notice severity="error" compact>{t('目录项冲突')} · <code>{matchedPreview.conflict}</code></Notice>}
   </>:!currentFailure&&<Notice compact>{t('先核对这个路径及远端解析结果。')}</Notice>}
   {ready&&matchedPreview.status==='confirmed'&&(!changing||serviceRecovery)&&<p>{t('目录已确认')}</p>}
   {migrated&&migrated===matchedPreview&&<Notice severity={migrated.migrationActivation==='ready'?'success':'warning'} compact data-testid="workspace-migration-complete">
    <p>{migrationActivationMessage(migrated.migrationActivation)}</p>
    {migrated.migrationActivation!=='ready'&&serviceRecovery&&<p>{t(serviceRecovery==='settings'?'返回同一连接后，可选择「连接已登记服务」。':followUpMessages[serviceRecovery])}</p>}
   </Notice>}
   {currentFailure&&<Notice severity={currentFailure.stale?'warning':'error'} data-testid={currentFailure.stage.startsWith('migration')?'workspace-migration-diagnostic':undefined}>
    <strong>{t(currentFailure.stage==='preview'?'远端工作区需要核对':currentFailure.stage==='confirm'?'目录确认待核对':currentFailure.stage==='handoff'?'托管交接需要核对':'旧作业服务接管待核对')}</strong><p>{currentFailure.message}</p>
   </Notice>}
   <div className="button-row"><Button disabled={busy} data-testid="resource-workspace-return" onClick={dismiss}>{t(serviceRecovery||migrated&&changing?'返回作业服务':changing?'取消':'稍后交接')}</Button>
    {canConfirm&&<Button variant="primary" data-testid="resource-workspace-confirm" data-guide-target="ssh-workspace-confirm" loading={pending==='confirm'||pending==='handoff'} disabled={busy} onClick={()=>void act(true)}>{t(confirmLabel)}</Button>}
    {currentMigration&&currentMigration.review.level!=='blocked'&&<Button variant="primary" data-testid="workspace-migration-start" disabled={busy} onClick={()=>requestMigration(currentMigration)}>{t('接管并退役旧服务')}</Button>}
    {pending==='migration'&&<Button variant="primary" loading disabled>{t('正在接管并退役旧服务…')}</Button>}
   </div>
  </section>
 </Modal>;
 return <>{typeof document==='undefined'?reviewDialog:createPortal(reviewDialog,document.body)}
 {approvedMigration&&<WorkspaceMigrationConfirmation migration={approvedMigration} onCancel={()=>setConfirmation(null)} onConfirm={()=>void executeMigration(approvedMigration)}/>}
 </>;
}

const discoveryMessages={
 existing:'已核对到此工作区的在线作业服务。此次核对只读取状态。',
 offline:'已找到原作业服务目录，尚未观测到运行中的原服务。请在原终端核对服务状态后重试。',
 new:'此工作区尚无作业服务。确认目录后，可在此工作区创建服务。',
 unknown:'尚无法核对这个目录的作业服务。请核对远端账号、原工作区路径及访问权限，然后重新核对。',
 ambiguous:'此工作区的旧服务归属仍待核对。请在原终端检查此目录的登记后重试。',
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
 owner_host_unavailable:'作业服务登记在登录节点 {host}。请在该节点重新认证后核对原服务。',
 competing_service_bindings:'有 {count} 个旧作业服务登记在此工作区。本桌面已暂停派发，旧服务写入权限待核对。',
} as const;
const followUpMessages={
 prepare:'返回后可在原连接上选择「准备作业服务」。',
 setup:'返回后可在原连接上选择「首次设置并登记服务」。',
 settings:'返回后可在同一登录的作业服务设置继续核对。',
 terminal:'返回 SSH 连接后，可选择「重试作业服务」。',
} as const;
function ServiceDiscoveryResult({preview,recovery,migrationAvailable}:{preview:WorkspacePreview;recovery?:ServiceRecovery;migrationAvailable:boolean}){
 const {serviceDiscovery:status,serviceDiscoveryReason:reason,serviceMigration,serviceOwnerHostname}=preview;
 const detail=reason&&discoveryReasons[reason],hasSpecificScope=reason==='owner_host_unavailable'||reason==='competing_service_bindings';
 return <Notice severity={status==='unknown'||status==='ambiguous'||status==='offline'?'warning':'info'} data-testid="ssh-service-workspace-discovery" data-status={status}>
  <p>{t(migrationAvailable?'已核对 {count} 个旧作业服务的来源及接管条件。':hasSpecificScope&&detail?detail:status?discoveryMessages[status]:'未取得作业服务的核对结果。可重新核对此路径。',
   {values:{host:serviceOwnerHostname??'',count:serviceMigration?.sourceCount??0}})}</p>
  {!hasSpecificScope&&detail&&<p>{t(detail)}</p>}
  {serviceMigration&&<ul>{serviceMigration.sources.map(source=><li key={source.root}><code>{source.hostname} · {source.root}</code></li>)}</ul>}
  {preview.status==='confirmed'&&status==='existing'&&recovery&&<p>{t(followUpMessages[recovery])}</p>}
 </Notice>;
}

function WorkspaceMigrationDetails({review}:{review:ResourceServiceMigrationReview}){
 if(review.level==='blocked')return <Notice severity="warning" compact data-testid="workspace-migration-blocked">
  {t(migrationBlockedMessages.get(review.reason??'')??'旧服务的写权或任务清单尚未核实，暂时无法接管。')}
 </Notice>;
 return <section className="resource-workspace-migration" data-testid="workspace-migration-preview" data-risk={review.level}>
  <dl>
   <dt>{t('接管目标服务目录')}</dt><dd><code>{review.targetRoot}</code></dd>
   <dt>{t('托管任务总数')}</dt><dd>{review.totalCount}</dd>
   <dt>{t('未完成任务')}</dt><dd>{review.unfinishedCount}</dd>
   <dt>{t('将失去追踪的任务')}</dt><dd>{review.lossCount}</dd>
  </dl>
  {!!review.tasks?.length&&<Disclosure summary={t('可查看的受影响任务')}><WorkspaceMigrationTasks review={review}/></Disclosure>}
  {!review.tasks?.length&&review.tasksTruncated&&<WorkspaceMigrationTasks review={review}/>}
 </section>;
}

function WorkspaceMigrationTasks({review}:{review:ResourceServiceMigrationReview}){
 return <>
  {!!review.tasks?.length&&<ul>{review.tasks.map((task,index)=><li key={JSON.stringify([task.sourceRoot,task.id,index])}>
   {task.name||<code>{task.id}</code>}{task.name&&<> · <code>{task.id}</code></>}
   {task.sourceRoot&&review.sources.some(source=>source.root===task.sourceRoot)&&<> · <code>{task.sourceRoot}</code></>}
   {task.trackingLost&&<> · <small>{t('追踪将失效')}</small></>}
  </li>)}</ul>}
  {review.tasksTruncated&&<p>{t('这里仅列出部分可查看任务，警示数量按全部任务统计。')}</p>}
 </>;
}

function WorkspaceMigrationConfirmation({migration,onCancel,onConfirm}:{migration:Migration;onCancel:()=>void;onConfirm:()=>void}){
 const {workspace,review}=migration,danger=review.level==='danger';
 const message=danger?review.lossCount===review.totalCount?t('此次接管会导致所有任务追踪失效'):
  t('此次接管会导致 {count} 项任务追踪失效',{values:{count:review.lossCount}}):
  t('{count} 项任务未完成，接管可能导致任务追踪失效',{values:{count:review.unfinishedCount}});
 return <ConfirmDialog title={t('再次确认接管并退役旧服务')} target={<>{workspace.account}@{workspace.hostname} · <code>{workspace.root}</code>
  <p>{t('接管目标服务目录')} · <code>{review.targetRoot}</code></p></>}
  confirmLabel={t('强制接管并退役')} tone={danger?'danger':'default'} dismissOnBackdrop={false}
  testId="workspace-migration-force" contentTestId="workspace-migration-confirmation" onCancel={onCancel} onConfirm={onConfirm}
  consequence={<Notice severity={danger?'error':'warning'} data-testid="workspace-migration-risk">
   <p>{message}</p><WorkspaceMigrationTasks review={review}/>
  </Notice>}/>;
}
