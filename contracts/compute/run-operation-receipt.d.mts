export function observedRunRevision(revision: number | `r:${number}` | undefined): {expected_revision?: number | `r:${number}`};
export const executionNotStartedPrefix: string;
export function scientificRunStatus(run: unknown): 'passed'|'failed'|'blocked'|'not_run';
export function scientificRunPresentation(run: unknown): {status:ReturnType<typeof scientificRunStatus>|null;historicalStatus?:'passed'|'failed'|'blocked'};
export function observedClusterJobId(value: unknown): boolean;
export type ObservedLocalSubmissionStatus='queued'|'running'|'succeeded'|'failed'|'cancelled';
export function observedLocalSubmissionStatus(value: unknown): value is ObservedLocalSubmissionStatus;
export function hasSubmissionReceipt(value:{kind?:string;runStatus?:unknown;jobId?:unknown}|undefined):boolean;
export type ToolReconciliationEvidence={conflict:string;job_ids?:string[]};
export type SubmissionObservation={state:'observed'|'unconfirmed'|'not_started';jobId?:string;runStatus?:ObservedLocalSubmissionStatus;observedSourceId?:string;observedRunId?:string;reconciliationEvidence?:ToolReconciliationEvidence};
export interface RunOperationFailure {
 status: 'blocked' | 'failed' | 'needs_human_auth' | 'needs_worker_update' | 'unknown';
 code: string;
 message: string;
 operation_state: 'not_started' | 'read_started' | 'unconfirmed';
 automatic_retry: false;
 next_step?: string;
}
export function runOperationFailure(value: unknown): RunOperationFailure | null;
export function workerRunOperationFailure(response: unknown, id: unknown): RunOperationFailure | null;
