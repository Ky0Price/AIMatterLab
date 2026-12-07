import type {ObservedLocalSubmissionStatus,SubmissionObservation,ToolReconciliationEvidence} from '../../../contracts/compute/run-operation-receipt.mjs';
export type OriginalToolRun={runId:string;sourceId:string;resourceId:string;projectId:string;kind:'cluster-run'|'run';attemptId:string;toolCallId?:string;jobId?:string;runStatus?:ObservedLocalSubmissionStatus;reconciliationEvidence?:ToolReconciliationEvidence};
export type ToolCardActivity={state:string;artifact?:any;originalRun?:OriginalToolRun;summary:string;hint?:string;details:string};
export function toolActivity(item:any):ToolCardActivity;
export function updateObservedSubmission(activity:ToolCardActivity,receipt:SubmissionObservation):ToolCardActivity;

export function toolLabel(name?:string):string;
export function runArtifactActionLabel(name:string):string;
