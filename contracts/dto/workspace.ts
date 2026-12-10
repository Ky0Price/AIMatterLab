/** Pure cross-process contracts. Runtime and renderer state belong to their owners. */
import type {TaskFieldDisplay} from '../workflows/task-fields.mjs';
import type {ScientificParameterView,ScientificRow} from '../workflows/scientific-parameter-view.mjs';

export interface Workflow {id:string;project_id:string;name:string;steps:unknown[];run_ids:string[]}

/** Observation of the selected draft's original project; never an execution grant. */
export interface DraftProjectStatus {
 access:'authorized'|'authoring_only'|'not_granted'|'project_missing'|'service_unavailable'|'local_compute_retired';
 differentConnection?:boolean;
 targets?:{id:string;name:string;authoringOnly:boolean}[];
 epoch?:number;revision?:number;
}
export interface DraftProjectRecoveryRequest {taskId:string;projectId:string;epoch:number;revision:number}
export type DraftProjectRecoveryResult={status:'inputs_unavailable';files:string[]}
 | {status:'recovered';task:import('./deployment').TaskRecord;authoringOnly:boolean;contextRefreshed:boolean};

export interface TaskToolDisplayReceipt {
 taskId:string;
 updatedAt:number|null;
 steps:{stepId:string;fields:{key:string;display:TaskFieldDisplay}[]}[];
}

export interface TaskEditRequest {id:string;changes:Record<string,unknown>}

export interface TaskExecuteRequest {taskId:string;artifactId:string;inputReceipt?:string;runChecks?:boolean}

export interface TaskLinkRunRequest {taskId:string;runId:string;kind:'run'|'cluster-run';expectedPrepared?:{artifactId:string;parameterRevision:number;deploymentRevision:number}}

export interface TaskInputReadRequest {taskId:string;path:string}

export interface TaskInputReadResult {path:string;sha256:string;size:number;text?:string;binary?:boolean;truncated?:boolean;reason?:string}

/** null is the task's independent invocation; a string is an exact saved Roadmap node ID. */
export interface TaskNativeParametersReadRequest {taskId:string;stepId:string|null}
export interface TaskNativeParametersSaveRequest extends TaskNativeParametersReadRequest {
 parameterRevision:number; sourceId:string; etag:string; bindingKey:string; value:number|string;
}
/** Read IDs are short-lived edit receipts. A save returns the new copy's ID; re-read before another edit. */
export interface TaskNativeParameterSource {id:string;name:string;path:string;etag:string;sha256:string;size:number}
export type TaskNativeParameterRow=Omit<ScientificRow,'binding'|'slots'>&{
 slots?:TaskNativeParameterRow[]; edit?:{key:string;syntax:string;affectedStages?:number[]};
};
export type TaskNativeParameterProjection=Omit<ScientificParameterView,'sections'>&{
 sections:{id:string;rows:TaskNativeParameterRow[]}[];
};
export type TaskNativeParameterSourceStatus='ready'|'unbound'|'ambiguous'|'unsupported'|'offline'|'unverified_service'|'denied'|'unavailable'|'redirected'|'binary'|'incomplete'|'conflict';
export type TaskNativeParameterReadOnly='execution_locked'|'execution_lock_unverified'|'separate_input_contract'|'adapter_unverified'|'shared_binding'|'no_native_edits'|'busy';
export type TaskNativeParametersReadResult=TaskNativeParametersReadRequest&{
 parameterRevision:number; projection:TaskNativeParameterProjection; readOnlyReason:TaskNativeParameterReadOnly|null;
}&({status:'ready';source:TaskNativeParameterSource&{text:string}}|{status:Exclude<TaskNativeParameterSourceStatus,'ready'>;source:null});
export type TaskNativeParametersSaveResult=TaskNativeParametersReadRequest&{parameterRevision:number}&(
 {status:'saved';source:TaskNativeParameterSource;scientificValidation:'not_run'}|
 {status:Exclude<TaskNativeParameterSourceStatus,'ready'>|'stale'|'busy'|'read_only'|'invalid_value'|'unchanged'|'uncertain'|'materialize_unavailable'}
);
