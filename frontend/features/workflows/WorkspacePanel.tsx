import Disclosure from '../../ui/Disclosure';
import Notice from '../../ui/Notice';
import Button from '../../ui/Button';
import {EmptyState, ErrorState, LoadingState} from '../../ui/States';
import {useToast} from '../../ui/Toast';
import {workspacePresentation} from "./workspace-presentation.mjs";

import {useEffect,useRef,useState} from 'react';
import {FolderOpen,Plus,Link as LinkIcon,Files} from 'lucide-react';
import {invoke} from '../../api/studio';
import {markOperationError} from '../../api/operation-diagnostics';
import {t} from "../../ui/i18n";
import ToolWorkflowsPanel from "./ToolWorkflowsPanel";
import type {ToolWorkflowFocus} from "./useToolWorkflows";
import type {FrozenGroupView} from './roadmap-layout';
import type {DraftProjectStatus as ProjectStatus} from '../../../contracts/dto/workspace';
import type {TypedInvoke} from '../../../contracts/dto/ipc';
type WorkspaceListResult={status:'ready';taskId:string;workspaces:any[]}|{status:'superseded';taskId:string;reason:'selection_changed'|'worker_changed'};
const request:TypedInvoke=invoke;
const projectMessage:Record<string,string>={
 project_missing:'作业服务已连接，但当前服务找不到此草稿引用的项目。',
 authoring_only:'此项目可用于编辑草稿。提交作业需满足当前执行目标的授权。',
 not_granted:'当前服务找到了项目，但项目未获当前计算目标的权限。',
 service_unavailable:'暂时无法读取当前作业服务的项目状态。',
 local_compute_retired:'本地 WSL 作业服务已移除。已保存的历史仍可查看；不会切换连接或重新提交。',
};
export default function WorkspacePanel({task,worker,busy,onRefresh,onError,toolWorkflowFocus,historyScope,onFrozenGroup,projectSource,onRecovered}:{task:any;worker:boolean;busy:boolean;onRefresh:()=>void|Promise<void>;onError:(e:unknown)=>void;toolWorkflowFocus?:ToolWorkflowFocus;historyScope?:string;onFrozenGroup?:(group:FrozenGroupView|null)=>void;projectSource?:string;onRecovered?:()=>void|Promise<void>}){
 const toast=useToast();
 const [list,setList]=useState<{scope:string;status:'loading'|'pending'|'loaded'|'error';workspaces:any[];readAt?:number;refreshed?:boolean}>({scope:'',status:'pending',workspaces:[]}),[refresh,setRefresh]=useState(0),[creating,setCreating]=useState(false),[selected,setSelected]=useState(''),[name,setName]=useState('计算工作区'),[directory,setDirectory]=useState('project-'+task.id.slice(0,8)),[mode,setMode]=useState('copy'),[role,setRole]=useState('structure'),[source,setSource]=useState(''),[saving,setSaving]=useState(false);
 const [project,setProject]=useState<{scope:string;value:ProjectStatus|null}>(),[projectRefresh,setProjectRefresh]=useState(0);
 const [target,setTarget]=useState(''),[confirmTarget,setConfirmTarget]=useState(false),[unreadable,setUnreadable]=useState<string[]>([]);
 const projectScope=JSON.stringify([projectSource,task.id,task.projectId,task.updatedAt,worker,projectRefresh]);
 const liveProject=useRef(projectScope);liveProject.current=projectScope;
 const projectSession=JSON.stringify([projectSource,task.id]);
 const liveProjectSession=useRef(projectSession);liveProjectSession.current=projectSession;
 const observation=project?.scope===projectScope?project.value:null;
 const recoveryTarget=observation?.targets?.find(row=>row.id===target);
 useEffect(()=>{
  let live=true;
  setTarget('');setConfirmTarget(false);setUnreadable([]);
  if(projectSource&&task.projectId){
   void request('workspace.projectStatus',{taskId:task.id}).then(value=>{
    if(live)setProject({scope:projectScope,value});
   }).catch(()=>{if(live)setProject({scope:projectScope,value:{access:'service_unavailable'}});});
  }
  return()=>{live=false;};
 },[projectScope]);
 async function recover(){
  if(busy||saving||!confirmTarget||!recoveryTarget||observation?.epoch===undefined||observation.revision===undefined)return;
  setSaving(true);
  try{
   const reply=await request('workspace.recoverProject',
    {taskId:task.id,projectId:recoveryTarget.id,epoch:observation.epoch,revision:observation.revision});
   if(liveProjectSession.current!==projectSession||reply.status==='inputs_unavailable'&&liveProject.current!==projectScope)return;
   setConfirmTarget(false);
   if(reply.status==='inputs_unavailable')setUnreadable(reply.files||[]);
   else{setProjectRefresh(value=>value+1);await onRecovered?.();await onRefresh();}
  }catch(error){if(liveProject.current===projectScope)onError(markOperationError('work.workspace-project-recover',error));}
  finally{setSaving(false);}
 }
 const scope=JSON.stringify([task.id,task.provider,task.threadId,task.workspace?.id,task.authoring?.workerBinding,task.deployment?.workerBinding]);
 const requestedRefresh=useRef<{scope:string;revision:number}|null>(null);
 const refreshOwnerKey=JSON.stringify([scope,worker,busy]),refreshOwner=useRef(refreshOwnerKey);if(refreshOwner.current!==refreshOwnerKey){refreshOwner.current=refreshOwnerKey;requestedRefresh.current=null;}
 const lifecycle=JSON.stringify([scope,worker,busy,refresh]),current=useRef({key:lifecycle,generation:0}),flight=useRef<{generation:number;promise:Promise<WorkspaceListResult>}|null>(null);if(current.current.key!==lifecycle)current.current={key:lifecycle,generation:current.current.generation+1};
 const listStatus=list.scope===scope&&worker&&!busy?list.status:'pending',workspaces=listStatus==='loaded'?list.workspaces:[];
 useEffect(()=>{let alive=true;const generation=current.current.generation,isCurrent=()=>alive&&current.current.generation===generation;const manual=requestedRefresh.current?.scope===scope&&requestedRefresh.current.revision===refresh;const consume=()=>{if(manual&&requestedRefresh.current?.scope===scope&&requestedRefresh.current.revision===refresh)requestedRefresh.current=null;};
  setList({scope,status:worker&&!busy?'loading':'pending',workspaces:[]});if(!worker||busy)return()=>{alive=false;};
  if(flight.current?.generation!==generation)flight.current={generation,promise:Promise.resolve().then(()=>invoke<WorkspaceListResult>('workspace.list',{taskId:task.id}))};
  const promise=flight.current.promise;void promise.then(value=>{if(!isCurrent())return;consume();if(value.taskId!==task.id||value.status==='superseded'){setList({scope,status:'pending',workspaces:[]});return;}if(value.status!=='ready'||!Array.isArray(value.workspaces))throw Error(t('工作区列表响应无效，请重新读取'));setList({scope,status:'loaded',workspaces:value.workspaces,readAt:Date.now(),refreshed:manual});if(manual)toast.show({message:t('工作区列表已刷新')});}).catch(error=>{if(isCurrent()){consume();setList({scope,status:'error',workspaces:[]});onError(error);}}).finally(()=>{if(flight.current?.promise===promise)flight.current=null;});return()=>{alive=false;};
 },[scope,worker,busy,refresh]);
 useEffect(()=>{setSelected('');},[scope]);
 useEffect(()=>{setMode(task.workspace?.asset_mode||'copy');},[task.workspace?.id]);
 async function act(method:string,value:any={}){if(busy||saving)return;setSaving(true);try{await invoke(method,{taskId:task.id,...value});setCreating(false);setSource('');await onRefresh();}catch(error){onError(error);}finally{setSaving(false);}}
 const facts=workspacePresentation(task);
 const disabled=busy||saving||!worker||observation?.access==='local_compute_retired'||observation?.access==='project_missing',pending=task.workspaceChoice==='pending',remote=task.workspace?.workerBinding?.kind==='ssh';
 const refreshList=()=>{requestedRefresh.current={scope,revision:refresh+1};setRefresh(value=>value+1);};
 const copies=(task.authoring?.imports||[]).filter((file:any)=>file.status==='passed'&&file.mode==='copy'&&typeof file.source==='string'&&typeof file.path==='string'&&/^[a-f0-9]{64}$/.test(file.sha256));
 const recovery=<>
  {observation&&projectMessage[observation.access]&&<Notice compact data-testid="workspace-project-status">{t(projectMessage[observation.access])}{observation.differentConnection&&<> {t('此草稿原先使用另一条连接。')}</>}</Notice>}
  {observation?.access==='project_missing'&&!observation.targets?.length&&
   <p>{t('当前服务没有可选的恢复项目。可先登记项目，再重新读取项目状态。')}</p>}
  {(observation?.access==='service_unavailable'||observation?.access==='project_missing'&&!observation.targets?.length)&&
   <Button onClick={()=>setProjectRefresh(value=>value+1)}>{t('重新读取项目状态')}</Button>}
  {!!observation?.targets?.length&&<div className="form-row" data-testid="workspace-project-recovery">
   <label>{t('恢复到当前服务的项目')}<select aria-label={t('恢复到当前服务的项目')} value={target} disabled={busy||saving}
    onChange={event=>{setTarget(event.target.value);setConfirmTarget(false);setUnreadable([]);}}>
    <option value="">{t('请选择')}</option>{observation.targets.map(row=><option key={row.id} value={row.id}>{row.name}{row.authoringOnly?' · '+t('草稿工作区'):''}</option>)}
   </select></label>
   {!confirmTarget&&<Button disabled={!recoveryTarget||busy||saving} onClick={()=>setConfirmTarget(true)}>{t('恢复草稿关联')}</Button>}
   {confirmTarget&&<div data-testid="workspace-project-confirm"><p>{t('确认后保存原草稿与所选项目的关联。提交作业需要单独确认。')}</p>
    <Button disabled={busy||saving} onClick={()=>void recover()}>{t('确认恢复')}</Button>
    <Button disabled={saving} onClick={()=>setConfirmTarget(false)}>{t('取消')}</Button>
   </div>}
   {!!unreadable.length&&<Notice compact severity="error">{t('所选项目无法读取这些输入文件。请在原草稿重新选择文件后再试。')}<ul>{unreadable.map(file=><li key={file}><code>{file}</code></li>)}</ul></Notice>}
  </div>}
 </>;
 return <section className="workspace-choice card" data-testid="workspace-choice"><div className="workspace-summary"><FolderOpen size={18}/><div><h3>{t('工作区与文件')}</h3><p data-testid="workspace-saved-choice">{t(facts.label)}{facts.settled&&task.workspace?.name?<> · <strong>{task.workspace.name}</strong></>:null}</p></div></div>{recovery}{(facts.imported>0||!pending&&facts.pending>0)&&<Disclosure data-testid="workspace-saved-imports" summaryTooltip={t('导入记录不代表构建输入已齐全或科学验证通过。')} summary={<>{t('已保存导入记录')}{facts.imported>0?' · '+facts.imported:''}</>}>{facts.imported>0&&<p>{t('已记录导入成功')} · {facts.imported}</p>}{copies.map((file:any)=><div key={file.path} className="parameter-file" data-testid="workspace-copy-receipt"><strong>{file.name}</strong><Disclosure summary={<>{t('文件详情')}</>}><p>{t('来源文件')} <code>{file.source}</code></p><p>{t('工作区副本')} <code>{file.path}</code></p><code>SHA256 {file.sha256}</code></Disclosure></div>)}{!pending&&facts.pending>0&&<p>{t('待导入')} · {facts.pending}</p>}</Disclosure>}{(busy||!worker)&&<Notice compact >{t(busy?'Agent 回复结束后可手动调整工作区。':'正在核对当前流程的计算连接。连接就绪后可设置工作区。')}</Notice>}{pending&&(task.authoring?.pendingInputs||[]).length>0&&<Disclosure summary={<>{t('等待导入的当前输入')} · {task.authoring.pendingInputs.length}</>}>{task.authoring.pendingInputs.map((path:string)=><p key={path} title={path}>{path.split(/[\\/]/).at(-1)}</p>)}</Disclosure>}<Disclosure variant="section" open={pending||creating} summaryTooltip={t('可先将指定的输入复制到当前草稿，也可以选择一个工作区保存副本。')} summary={t(task.workspace?'管理工作区文件':'选择工作区')}>{listStatus==='loading'?<LoadingState data-testid="workspace-list-state" label={t('正在读取工作区列表…')}/>:listStatus==='error'?<ErrorState data-testid="workspace-list-state" title={t('工作区列表读取失败')} retained={t('本地修改仍保留。')} action={<Button disabled={disabled} onClick={refreshList}>{t('刷新工作区列表')}</Button>}/>:<p className="muted" data-testid="workspace-list-state">{t(listStatus==='loaded'?(list.refreshed?'工作区列表已刷新':'工作区列表已读取'):'工作区列表待刷新')}{listStatus==='loaded'&&list.readAt&&' · '+new Date(list.readAt).toLocaleTimeString()}</p>}<div className="button-row">{listStatus!=='error'&&<Button disabled={disabled||listStatus==='loading'} onClick={refreshList}>{t('刷新工作区列表')}</Button>}<Button  disabled={disabled} onClick={()=>setCreating(!creating)}><Plus size={14}/>{t('新建工作区')}</Button>{!task.workspace&&<Button  disabled={disabled} onClick={()=>void act('workspace.keepDraft')}>{t('沿用草稿目录')}</Button>}</div>{listStatus==='loaded'&&!workspaces.length&&<EmptyState title={t('没有已保存的工作区')} body={t('可新建工作区或沿用草稿目录。')}/>}{workspaces.length>0&&<div className="form-row"><label>{t('已有工作区')}<select aria-label={t('已有工作区')} value={selected} disabled={disabled} onChange={e=>setSelected(e.target.value)}><option value="">{t('请选择')}</option>{workspaces.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label><Button  disabled={disabled||!selected} onClick={()=>void act('workspace.select',{workspaceId:selected})}>{t('使用此工作区')}</Button></div>}{creating&&<div data-testid="workspace-create-form"><label>{t('工作区名称')}<input value={name} disabled={disabled} onChange={e=>setName(e.target.value)}/></label><label>{t('资产导入方式')}<select aria-label={t(creating?'资产导入方式':'导入方式')} value={mode} disabled={disabled} onChange={e=>setMode(e.target.value)}><option value="copy">{t('复制 · 保留独立输入')}</option><option value="link">{t('软链接 · 引用原文件')}</option></select></label><Disclosure summaryTooltip={t('按软件建立标准目录。当前流程已有输入保持原位置和引用，不复制整个项目，也不移动旧作业。')} summary={t('目录细节')}><label>{t('目录名')}<input value={directory} disabled={disabled} onChange={e=>setDirectory(e.target.value)}/></label></Disclosure><Button variant="primary"  disabled={disabled||!name.trim()||!directory} onClick={()=>void act('workspace.create',{name,directory,mode})}>{t('创建并使用工作区')}</Button></div>}{task.workspace&&<><Disclosure summaryTooltip={t('相同内容重复导入会复用已有资产。正式运行仍创建不可变输入快照；链接失效或源文件变化时需重新检查。')} summary={t('目录结构与完整路径')}><code>{task.workspace.root}</code><pre>{(task.workspace.directories||[]).map((path:string)=>path+'/').join('\n')}</pre></Disclosure><div className="form-row"><label>{t('文件用途')}<select aria-label={t('文件用途')} value={role} disabled={disabled} onChange={e=>setRole(e.target.value)}>{[['structure','结构 / 轨迹'],['model','势模型'],['dataset','数据集'],['bias','Bias 产物'],['input','引擎输入']].map(([id,label])=><option key={id} value={id}>{t(label)}</option>)}</select></label><label>{t('导入方式')}<select value={mode} disabled={disabled} onChange={e=>setMode(e.target.value)}><option value="copy">{t('复制')}</option><option value="link">{t('软链接')}</option></select></label>{!remote&&<Button  disabled={disabled} onClick={()=>void act('workspace.import',{role,mode,source:''})}><Files size={14}/>{t('选择并导入文件')}</Button>}</div><Disclosure open={remote||undefined} summary={<>{t('输入当前计算资源上的文件路径')}</>}><input aria-label={t('输入当前计算资源上的文件路径')} value={source} disabled={disabled} onChange={e=>setSource(e.target.value)} placeholder="/home/…/structure.xyz"/><Button  disabled={disabled||!source} onClick={()=>void act('workspace.import',{role,mode,source})}>{t('导入此文件')}</Button></Disclosure><div className="workspace-assets">{(task.workspace.assets||[]).map((asset:any)=><div key={asset.id} className="parameter-file">{asset.mode==='link'?<LinkIcon size={14}/>:<Files size={14}/>}<strong>{asset.name}</strong><span className="tag">{t(asset.mode==='link'?'引用':'副本')}</span><Button  disabled={disabled||(task.parameters.files||[]).includes(asset.path)} onClick={()=>void act('workspace.attach',{assetId:asset.id})}>{t('用于当前流程')}</Button><Disclosure summary={<>{t('文件详情')}</>}><code>{asset.path}</code><p>SHA256 {asset.sha256}</p></Disclosure></div>)}</div></>}</Disclosure>{toolWorkflowFocus&&<ToolWorkflowsPanel historyScope={historyScope} task={task} worker={worker} busy={busy||saving} toolWorkflowFocus={toolWorkflowFocus} onFrozenGroup={onFrozenGroup}/>}</section>;
}
