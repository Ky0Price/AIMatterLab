export function observedRunRevision(revision: number | `r:${number}` | undefined): {expected_revision?: number | `r:${number}`};
export const executionNotStartedPrefix: string;
export function scientificRunStatus(run: unknown): 'passed'|'failed'|'blocked'|'not_run';
export function observedClusterJobId(value: unknown): boolean;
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
