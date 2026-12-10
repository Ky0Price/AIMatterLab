/** Pure cross-process contracts. Runtime and renderer state belong to their owners. */

export type AgentProvider='codex'|'kimi'|'qwen'|'deepseek'|'compatible';

export interface AgentConnectRequest {provider:AgentProvider;repairTools?:boolean|'managed';threadId?:string}
export interface AgentCliRequiredResult {cliRequired:import('./cli-runtime').CliReadiness}
export interface AgentLoginRequiredResult {loginRequired:true;provider:'codex'}
export interface NativeCodexDefaults {id:string;model?:string;effort?:string}
export interface CodexCompatibility {provider?:AgentProvider;baselineVersion:string;installedVersion:string;baselineMatch:boolean;status:'capabilities_verified'|'version_observed';scope:string;versionWarning?:{code:'STUDIO_CODEX_VERSION_DIFFERENCE'|'STUDIO_CLI_VERSION_DIFFERENCE';severity:'warning'}}
export interface ManagedToolReadiness {status:'not_run'|'ready'|'blocked';count:number;message?:string}
export interface AgentToolsStatus {
 status:'not_run'|'ready'|'blocked'|'warning';count:number;scope?:'chat'|'workflow'|'terminal-only'|'definition-only';threadId?:string;
 managedCompute?:boolean;managedTools?:ManagedToolReadiness;workflowBound?:boolean;message?:string;warning?:boolean;inventoryWarning?:string|null;
}
export type AgentConnectResult=AgentCliRequiredResult|AgentLoginRequiredResult|{tools?:AgentToolsStatus;studioCompatibility?:CodexCompatibility;nativeCodexDefaults?:NativeCodexDefaults};
export type CancelProviderLoginRequest={provider:'kimi'}|{provider:'codex';loginId:string};

/** A renderer hint; the isolated preload forwards it only for a witnessed Send. */
export interface ComposerSendSource {kind:'composer-send'}
export interface AgentRpcRequest extends AgentConnectRequest {method:string;params?:Record<string,unknown>;source?:ComposerSendSource}

export interface AgentSteerRequest {
 provider:Exclude<AgentProvider,'kimi'>;
 method:'turn/steer';
 params:{threadId:string; expectedTurnId:string; clientUserMessageId:string; input:[{type:'text'; text:string}]; planningMode:boolean};
}
export interface AgentSteerResult {turnId:string}

export interface ScientificSkillFunction {id:string;title?:string;phase:string;engines:string[];tools:string[];status:string;sources:string[];permission:'allowed'|'permission_required';source_status:'registered'|'unregistered'}

export interface ScientificSkillCatalog {schema_version:1;functions:ScientificSkillFunction[];sharing:Record<string,AgentProvider[]>;source_scope:string}

export interface RpcEvent {provider?:AgentProvider;method:string;id?:string|number;params:any}

export interface Conversation {groupId?:string|null;pinned?:boolean;archived?:boolean;source?:import('./conversation-history').ConversationSource;id:string;provider:AgentProvider;threadId:string;name:string;projectId:string|null;taskId:string|null;updatedAt:number;planningMode?:boolean}
export interface ConversationPlanningRequest {provider:AgentProvider;threadId:string;enabled:boolean}
export interface ConversationGroup {id:string;name:string;createdAt?:number}
export interface DeleteConversationGroupRequest {id:string}
export interface DeleteConversationGroupResult {id:string;conversations:Conversation[]}

export type ConversationRecovery={status:'required';oldThreadId:string}|{status:'recovered';oldThreadId:string;conversation:Conversation;uploadsRetained?:boolean};

export type ConversationRecoveryRequest={provider:AgentProvider;threadId:string;model?:string};

export interface ConversationResumeResult {thread?:{id:string;turns?:unknown[]};studioRecovery?:ConversationRecovery}
