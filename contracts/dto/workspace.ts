/** Pure cross-process contracts. Runtime and renderer state belong to their owners. */
import type {TaskFieldDisplay} from '../workflows/task-fields.mjs';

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
