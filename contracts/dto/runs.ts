/** Pure cross-process contracts. Runtime and renderer state belong to their owners. */

import type {ClusterQueueTarget,ClusterQueuePolicy,ResourceWorkspaceReference,SshWorkerPackageComparison} from './compute';

export type RunStatus='draft'|'validating'|'ready'|'queued'|'running'|'succeeded'|'failed'|'cancelled'|'unknown'|'tracking_interrupted';

export interface RunTrackingEvidence {
 tracking?:{status:'interrupted';lastStatus:string;sourceRuntimeId:string;sourceSchema:number;reason:string};
 migration_origin?:{source_id:string;root:string;hostname:string;uid:number;machineId:string;run_id:string;kind:'run'|'cluster-run'};
 observed_at?:number|null;
}

export interface ManagedRunRecords {
 sourceId:string; generation:string; serviceVersion:'current'|'different'|'unconfirmed';
 local:Run[]|null; cluster:ClusterRun[]|null; release?:SshWorkerPackageComparison;
}
export type ManagedRunReadTarget=ResourceWorkspaceReference & {sourceId:string;generation:string};
export type ManagedRunReadOperation=
 ({kind:'local';operation:'status'|'artifacts'}|
  {kind:'local';operation:'log';offset:number}|
  {kind:'local';operation:'file';name:string}|
  {kind:'cluster';operation:'observation'|'inspect'|'log'}|
  {kind:'cluster';operation:'registeredFiles';projectId:string;clusterId:string}|
  {kind:'cluster';operation:'registeredFile';projectId:string;clusterId:string;name:string}) & {runId:string;originalSourceId?:string};
export type ManagedRunRead=ManagedRunReadTarget & ManagedRunReadOperation;
export type ManagedRunReader=<T>(operation:ManagedRunReadOperation)=>Promise<T>;

/** Execution prerequisites are independent of advisory/scientific findings. */
export interface ExecutionCheck {status:'not_run'|'passed'|'failed';required:boolean;message?:string;checked_at?:number;scope?:string;report?:Record<string,unknown>}
export interface ArtifactMetadata {name:string;size:number;mtime_ns?:number;hash_status?:'not_run'|'snapshot';sha256?:string}

export interface ContinuationMetadata {schema:"gpumd-continuation-v1";parent_run:string;parameter_scope:"inherited_unverified";checkpoint:{input:string;source_name:string|null;sha256:string;has_velocities:null;velocity_status:"not_checked"};input:{name:string;sha256:string};velocity_initialization:"no_velocity_command"|"not_checked"}

/** Worker-owned step identity; callers cannot add this through a public run spec. */
export type StudioWorkflowRunBinding={schema_version:1;workflow_id:string;execution_id:string;step_id:string;snapshot_sha256:string;group_id:string;group_version:string;configuration_id:string;execution_skill_id:string;execution_skill_sha256:string}
 | {schema_version:2;workflow_id:string;execution_id:string;step_id:string;snapshot_sha256:string;tool_version:string};

export interface RunValidationReceipt {
 status:string;
 message?:string;
 output?:string;
 scope?:string;
 scientific_status?:string;
 artifact_status?:string;
 derivatives?:{status:string;[field:string]:unknown}|null;
}

export interface Run extends RunTrackingEvidence {identity?:{pid:number;start:string;boot:string};action_revision?:number|`r:${number}`;local_purpose?:'test'|'compute';local_resources?:{cpus:number;memory_mb:number};execution_check?:ExecutionCheck;executable_snapshot?:{path:string;resolved_path:string;sha256:string;size:number;mtime_ns:number;hash_status:'snapshot'};reconciliation?:{status:'resolved'|'blocked';reason:string;message:string;checked_at:number};cancellation?:{status:'requested'|'unconfirmed';signal_sent:boolean;message:string};studio_workflow_binding?:StudioWorkflowRunBinding;parent_run?:string;continuation_metadata?:ContinuationMetadata;superseded_by?:string;revision_of?:string;id:string;name:string;engine:string;project_id:string;environment_id:string;status:RunStatus;gpu:number;max_seconds:number;directory:string;validation:RunValidationReceipt;created_at:number;updated_at:number;command:string[];parameters?:Record<string,unknown>;inputs:Record<string,string>;error?:string;exit?:{exit_code:number;reason?:string}}

/** One exact source-line revision. In schema 2 only, empty operands name an omitted NEP loss weight at the original final line. Never a path or replacement file body. */
export interface ClusterInputPatch {kind?:never;schema?:2;name:string;sha256:string;line:number;command:string;operands:{index:number;old:string}[];value:string}
/** The fixed OPES config slot; run_in binds the original directive and complete control-file digest. */
export interface ClusterModuleConfigPatch {kind:'opes_cv_log_interval';name:'GAScfg.yaml';sha256:string;run_in:{line:number;sha256:string};line:number;old:string;value:string}
export type ClusterNativeInputPatch=ClusterInputPatch|ClusterModuleConfigPatch;
export interface ClusterModuleConfigAdvice extends Pick<ClusterModuleConfigPatch,'run_in'|'line'|'old'> {schema:1;source_pin:string}
export interface ClusterNativeRevision {parent_run_id:string;parent_sha256:string;origin:{source:string;size:number;sha256:string}}
export interface ClusterInputReceipt {run_id?:string;action_revision?:ClusterRun['action_revision'];name:string;sha256:string;size:number;editable:false;revision_edit_schema?:number;revision_source_pin?:string;revision_nep_detail_parser?:string;module_config_revision?:ClusterModuleConfigAdvice;preview_available?:boolean;binary?:boolean;text?:string;reason?:string}
export interface ClusterRun extends RunTrackingEvidence {revision_of?:string;bound_invocation?:unknown;preset_overlay?:unknown;local_inputs?:Record<string,string>;user_max_seconds?:number|null;action_revision?:number|`r:${number}`;superseded_by?:string;submit_attempted?:boolean;studio_workflow_binding?:StudioWorkflowRunBinding;managed_child?:Record<string,unknown>;collection_ids?:string[];cancellation?:{status:'requested'|'unconfirmed';signal_sent:boolean|null;requested_at?:number;message?:string};execution_check?:ExecutionCheck;queue_target_snapshot?:ClusterQueueTarget;queue_profile_version?:number;queue_policy_snapshot?:ClusterQueuePolicy;queue_policy_digest?:string;id:string;kind:'cluster-run';name:string;engine:string;command?:string[];project_id:string;cluster_id:string;status:RunStatus;directory:string;parameters?:Record<string,unknown>;inputs:Record<string,string>;remote_inputs?:Record<string,string>;resources:any;max_seconds:number;cluster:any;script:string;job_id:string|null;validation:any;legacy_compute_node_validation?:boolean;compute_node_validation?:RunValidationReceipt|null;scientific_validation?:RunValidationReceipt|null;snapshots:{name:string;source:string;sha256:string;size:number;source_kind?:'local'|'remote';native_revision?:ClusterNativeRevision}[]}
