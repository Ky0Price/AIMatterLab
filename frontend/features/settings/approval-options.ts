import type {ManagedResource} from '../../../contracts/dto/managed-compute';
import type {AgentApprovalMode,Settings} from '../../../contracts/dto/settings';

export type ApprovalPatch =
  | {agentApprovalMode:'manual'|'auto';developerComputeWorkspaceId:null}
  | {agentApprovalMode:'full';developerComputeWorkspaceId:string};

export const approvalModes = {
  manual:{label:'手动审批',description:'需要审批的操作会请求你确认。'},
  auto:{label:'自动审批',description:'在本会话已获准的范围内，自动批准可核实范围的操作。其他操作仍会请求确认。'},
  full:{label:'完全权限',description:'Agent 可在选定的 SSH 工作区内读写和执行，无需逐次确认。工作区外或影响范围无法核实的操作仍需确认。'},
} satisfies Record<AgentApprovalMode,{label:string;description:string}>;

export function configuredApprovalMode(settings:Pick<Settings,'agentApprovalMode'|'developerComputeWorkspaceId'>) {
  return settings.agentApprovalMode??(settings.developerComputeWorkspaceId?'full':'manual');
}

export function verifiedApprovalWorkspaces(resources:ManagedResource[]) {
  const workspaces = new Map<string,string>();
  for (const {kind,workspace,verificationPending,name} of resources) {
    if (kind!=='ssh'||!workspace||verificationPending||workspaces.has(workspace.workspaceId)) continue;
    workspaces.set(workspace.workspaceId,`${name} · ${workspace.account}@${workspace.hostname} · ${workspace.root}`);
  }
  return workspaces;
}
