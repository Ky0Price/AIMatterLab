import {useEffect,useId,useRef,useState} from 'react';
import {Check,ChevronDown,Shield,ShieldAlert,ShieldCheck} from 'lucide-react';
import type {ManagedResource} from '../../../contracts/dto/managed-compute';
import type {AgentApprovalMode} from '../../../contracts/dto/settings';
import Button from '../../ui/Button';
import Tooltip from '../../ui/Tooltip';
import {t} from '../../ui/i18n';
import {approvalModes,verifiedApprovalWorkspaces,type ApprovalPatch} from '../settings/approval-options';
import './composer-approval.css';

type Props={
  mode?:AgentApprovalMode;
  workspaceId?:string|null;
  resources:ManagedResource[];
  observation:'loading'|'current'|'pending';
  blocked:boolean;
  onSave:(patch:ApprovalPatch)=>Promise<boolean>;
  onOpenComputeResources:()=>void;
  onRetryResources:()=>void;
};

export default function ComposerApproval({mode,workspaceId,resources,observation,blocked,onSave,onOpenComputeResources,onRetryResources}:Props) {
  const [open,setOpen]=useState(false),[choosingWorkspace,setChoosingWorkspace]=useState(false);
  const [workspaceDraft,setWorkspaceDraft]=useState(''),[saving,setSaving]=useState(false);
  const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
  const currentOption=useRef<HTMLButtonElement>(null),workspaceSelect=useRef<HTMLSelectElement>(null),cancelWorkspace=useRef<HTMLButtonElement>(null);
  const popupId=useId(),workspaceSelectId=`${popupId}-workspace`;
  const label=t(mode?approvalModes[mode].label:'操作审批');
  const triggerLabel=mode?`${t('操作审批')} · ${label}`:label;
  const ModeIcon=mode==='full'?ShieldAlert:mode==='auto'?ShieldCheck:Shield;
  const unavailable=blocked||!mode;
  const workspaces=choosingWorkspace&&observation==='current'?verifiedApprovalWorkspaces(resources):new Map<string,string>();
  const verifiedTarget=workspaces.get(workspaceDraft);

  function close(restoreFocus=false) {
    setOpen(false);setChoosingWorkspace(false);
    if(restoreFocus)trigger.current?.focus({preventScroll:true});
  }

  useEffect(()=>{
    if(unavailable)close();
  },[unavailable]);

  useEffect(()=>{
    if(!open)return;
    const dismiss=(event:PointerEvent|FocusEvent)=>{
      if(!root.current?.contains(event.target as Node|null))close();
    };
    document.addEventListener('pointerdown',dismiss,true);
    document.addEventListener('focusin',dismiss);
    return()=>{
      document.removeEventListener('pointerdown',dismiss,true);
      document.removeEventListener('focusin',dismiss);
    };
  },[open]);

  useEffect(()=>{
    if(!open)return;
    if(choosingWorkspace){
      const select=workspaceSelect.current;
      (select?.disabled?cancelWorkspace.current:select)?.focus();
    }else currentOption.current?.focus();
  },[open,choosingWorkspace]);

  async function save(patch:ApprovalPatch) {
    if(saving||unavailable)return;
    setSaving(true);
    try {
      if(await onSave(patch))close(root.current?.contains(document.activeElement));
    } finally {
      setSaving(false);
    }
  }

  function choose(next:AgentApprovalMode) {
    if(next==='full'){
      setWorkspaceDraft(mode==='full'?workspaceId??'':'');setChoosingWorkspace(true);
    }else if(next===mode){
      close(true);
    }else{
      void save({agentApprovalMode:next,developerComputeWorkspaceId:null});
    }
  }

  return <div className="composer-approval" ref={root} onKeyDown={event=>{
    if(open&&event.key==='Escape'){
      event.preventDefault();event.stopPropagation();close(true);
    }
  }}>
    <Tooltip asChild content={open?'':triggerLabel}>
      <Button ref={trigger} variant="ghost" size="sm" className="composer-approval-trigger" data-mode={mode} data-testid="composer-approval"
        aria-label={triggerLabel} aria-expanded={open&&!unavailable} aria-controls={open&&!unavailable?popupId:undefined}
        aria-busy={saving||undefined} disabled={unavailable} onClick={()=>{if(open)close(true);else setOpen(true);}}>
        <ModeIcon size={16} aria-hidden="true"/><span className="composer-approval-label">{label}</span><ChevronDown size={13} aria-hidden="true"/>
      </Button>
    </Tooltip>
    {open&&!unavailable&&<div className="composer-approval-menu" id={popupId} role="group" aria-label={t('当前会话操作审批')}
      aria-busy={saving||undefined} data-testid="composer-approval-menu">
      <div className="composer-approval-heading">{t('当前会话操作审批')}</div>
      {!choosingWorkspace&&(Object.keys(approvalModes) as AgentApprovalMode[]).map(item=>{
        const {label,description}=approvalModes[item],selected=mode===item,descriptionId=`${popupId}-${item}`;
        return <Button key={item} data-control="choice" ref={selected?currentOption:undefined} variant="ghost" size="sm" className="composer-approval-option"
          aria-label={t(label)} aria-describedby={descriptionId} aria-pressed={selected} aria-disabled={saving||undefined}
          onClick={()=>choose(item)} data-testid={'composer-approval-'+item}>
          <span><strong>{t(label)}</strong><small id={descriptionId}>{t(description)}</small></span>
          {selected&&<Check size={16} aria-hidden="true"/>}
        </Button>;
      })}
      {choosingWorkspace&&<div className="composer-approval-workspace">
        <div>{t(approvalModes.full.description)}</div>
        <label htmlFor={workspaceSelectId}>{t('完全权限的 SSH 工作区')}</label>
        <select ref={workspaceSelect} id={workspaceSelectId} value={workspaceDraft} disabled={saving||!workspaces.size}
          data-testid="composer-approval-workspace" onChange={event=>setWorkspaceDraft(event.target.value)}>
          <option value="">{t('选择工作区')}</option>
          {workspaceDraft&&!verifiedTarget&&<option value={workspaceDraft} disabled>{t('等待选定的 SSH 工作区重新连接')}</option>}
          {[...workspaces].map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        {verifiedTarget&&<div className="composer-approval-workspace-name">{verifiedTarget}</div>}
        {observation==='loading'&&<div role="status">{t('正在读取计算资源…')}</div>}
        {observation==='pending'&&<div className="composer-approval-target-actions"><span>{t('无法读取计算资源状态。')}</span><Button variant="ghost" size="sm" onClick={onRetryResources}>{t('重试')}</Button></div>}
        {observation==='current'&&!workspaces.size&&<div className="composer-approval-target-actions"><span>{t('请先在「计算资源」连接 SSH 并确认工作区。')}</span><Button variant="ghost" size="sm" onClick={()=>{close(true);onOpenComputeResources();}}>{t('计算资源')}</Button></div>}
        <div className="composer-approval-target-actions composer-approval-confirm">
          <Button ref={cancelWorkspace} variant="ghost" size="sm" aria-disabled={saving||undefined} onClick={()=>setChoosingWorkspace(false)}>{t('取消')}</Button>
          <Button variant="primary" size="sm" data-testid="composer-approval-save"
            disabled={!verifiedTarget} aria-disabled={saving||undefined} onClick={()=>{
              if(!verifiedTarget)return;
              if(mode==='full'&&workspaceDraft===workspaceId)close(true);
              else void save({agentApprovalMode:'full',developerComputeWorkspaceId:workspaceDraft});
            }}>{t('保存')}</Button>
        </div>
      </div>}
    </div>}
  </div>;
}
