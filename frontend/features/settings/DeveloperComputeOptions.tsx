import type {AgentApprovalMode} from '../../../contracts/dto/settings';
import {useManagedResources} from '../compute/useManagedResources';
import {t} from '../../ui/i18n';
import {approvalModes,verifiedApprovalWorkspaces} from './approval-options';

export default function DeveloperComputeOptions({mode,workspaceId,invalid,disabled,onModeChange,onWorkspaceChange}:{
  mode:AgentApprovalMode;
  workspaceId?:string|null;
  invalid:boolean;
  disabled:boolean;
  onModeChange:(mode:AgentApprovalMode)=>void;
  onWorkspaceChange:(id:string|null)=>void;
}) {
  const {resources}=useManagedResources();
  const hosts=verifiedApprovalWorkspaces(resources);
  return <div className="settings-field" data-testid="developer-compute-options">
    <label className="settings-field">{t('操作审批')}
      <select data-testid="agent-approval-mode" value={mode} disabled={disabled} aria-describedby="approval-mode-description" onChange={event=>onModeChange(event.target.value as AgentApprovalMode)}>
        {Object.entries(approvalModes).map(([value,{label}])=><option key={value} value={value}>{t(label)}</option>)}
      </select>
    </label>
    <p className="settings-note" id="approval-mode-description">{t(approvalModes[mode].description)}</p>
    {mode==='full'&&<>
      <label className="settings-field">{t('完全权限的 SSH 工作区')}
        <select data-testid="developer-compute-workspace" value={workspaceId||''} disabled={disabled} aria-required="true" aria-invalid={invalid||undefined} aria-describedby={invalid?'approval-workspace-error':undefined} onChange={event=>onWorkspaceChange(event.target.value||null)}>
          <option value="">{t('选择工作区')}</option>
          {workspaceId&&!hosts.has(workspaceId)&&<option value={workspaceId}>{t('等待选定的 SSH 工作区重新连接')}</option>}
          {[...hosts].map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {invalid&&<span id="approval-workspace-error" className="field-error" role="alert">{t('请为完全权限选择一个已验证的 SSH 工作区。')}</span>}
      {!hosts.size&&!workspaceId&&<p className="settings-note">{t('请先在「计算资源」连接 SSH 并确认工作区。')}</p>}
    </>}
  </div>;
}
