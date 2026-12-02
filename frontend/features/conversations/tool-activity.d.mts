export type ToolReconciliationEvidence={conflict:string;job_ids?:string[]};
export type OriginalToolRun={runId:string;sourceId:string;resourceId:string;projectId:string;kind:'cluster-run'|'run';attemptId:string;toolCallId:string;jobId?:string;reconciliationEvidence?:ToolReconciliationEvidence};
export function toolActivity(item:any):{state:string;artifact?:any;originalRun?:OriginalToolRun;summary:string;hint?:string;details:string};

export function toolLabel(name?:string):string;
export function runArtifactActionLabel(name:string):string;
