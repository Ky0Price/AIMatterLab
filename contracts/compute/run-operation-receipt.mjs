const failureStatuses=new Set(['blocked','failed','needs_human_auth','needs_worker_update','unknown']);
const operationStates=new Set(['not_started','read_started','unconfirmed']);
const scientificOutcomes=new Set(['passed','failed','blocked']);
export function scientificRunStatus(run){
 const report=run?.scientific_validation;
 if(!report||!Object.hasOwn(run,'compute_node_validation')||report.run_id!==run.id||!run.engine||report.engine!==run.engine||!report.scope||!Array.isArray(report.checks)||!report.checks.length)return 'not_run';
 return scientificOutcomes.has(report.status)?report.status:'not_run';
}
// Old workers returned node preflight under scientific_validation. Its reported
// status can be shown as history without promoting it to a scientific result.
export function scientificRunPresentation(run){
 const historical=run?.legacy_compute_node_validation===true?run.compute_node_validation:
  run?.kind==='cluster-run'&&!Object.hasOwn(run,'compute_node_validation')?run.scientific_validation:null;
 if(!historical)return {status:scientificRunStatus(run)};
 const recorded=historical.scientific_status;
 if(recorded==='not_run'||(recorded==null&&historical.status==='not_run'))return {status:'not_run'};
 return {status:null,...scientificOutcomes.has(recorded)?{historicalStatus:recorded}:{}};
}
const observedSubmissionStatuses=new Set(['queued','running','succeeded','failed','cancelled']);
export const executionNotStartedPrefix='execution_not_started: ';
export const observedClusterJobId=value=>typeof value==='string'&&/^[0-9]{1,40}$/.test(value);
export const observedLocalSubmissionStatus=value=>observedSubmissionStatuses.has(value);
export const validDshToolCallId=value=>typeof value==='string'&&/^dsh-call-[a-f0-9]{64}$/.test(value);
export const toolAttemptNamespace='managed-compute-tool-attempt';
export function hasSubmissionReceipt(run){
 return run?.kind==='run'?observedLocalSubmissionStatus(run.runStatus):run?.kind==='cluster-run'&&observedClusterJobId(run.jobId);
}

export function submitAttemptToolReceipt(row){
 const {sourceId,resourceId,projectId,runId,kind,attemptId,toolCallId,reconciliationEvidence}=row;
 const state=row.state==='not_started'?'notStarted':'unknown';
 const originalRun={sourceId,resourceId,projectId:row.workerProjectId||projectId,runId,kind,attemptId,...toolCallId?{toolCallId}:{},
  ...reconciliationEvidence?{reconciliationEvidence}:{}};
 if(row.state==='observed'&&!reconciliationEvidence){
  if(kind==='run'&&observedLocalSubmissionStatus(row.status))originalRun.runStatus=row.status;
  if(kind==='cluster-run'&&observedClusterJobId(row.jobId))originalRun.jobId=row.jobId;
 }
 return {originalRun,status:hasSubmissionReceipt(originalRun)?'submitted':state};
}
export function clusterReceiptConflict(run,previousJobId){
 const evidence=run?.reconciliation_evidence;
 const different=observedClusterJobId(previousJobId)&&observedClusterJobId(run?.job_id)&&previousJobId!==run.job_id;
 if(!evidence?.conflict&&!different)return null;
 const code=evidence?.conflict||'job_id_mismatch';
 const conflict=['job_id_mismatch','scheduler_state_mismatch','terminal_outcome_mismatch'].includes(code)?code:'conflicting_evidence';
 const ids=Array.isArray(evidence?.job_ids)?evidence.job_ids.slice(0,8):[];
 const job_ids=[...new Set([previousJobId,run?.job_id,...ids].filter(observedClusterJobId))].slice(0,8);
 return {conflict,...job_ids.length?{job_ids}:{}};
}

/** Older workers omit action_revision; send only a revision the worker actually observed. */
export function observedRunRevision(revision){
 if(typeof revision==='number'&&revision>Number.MAX_SAFE_INTEGER)throw Error('The worker returned a run revision that this client cannot verify. Reload from a compatible worker before acting.');
 const numeric=Number.isSafeInteger(revision)&&revision>=0;
 const extended=typeof revision==='string'&&/^r:(?:0|[1-9][0-9]*)(?![\s\S])/.test(revision);
 return numeric||extended?{expected_revision:revision}:{};
}

export function runOperationFailure(value){
 if(!failureStatuses.has(value?.status)||!operationStates.has(value.operation_state)||
    typeof value.code!=='string'||!/^[a-z][a-z0-9_]{0,79}$/.test(value.code)||typeof value.message!=='string')return null;
 if(value.status==='unknown'&&value.operation_state!=='unconfirmed')return null;
 return {status:value.status,code:value.code,message:value.message.slice(0,4000),operation_state:value.operation_state,automatic_retry:false,
  ...(typeof value.next_step==='string'?{next_step:value.next_step.slice(0,2000)}:{})};
}

export function workerRunOperationFailure(response,id){
 if(response?.status!==200)return Number.isInteger(response?.status)&&response.status>=400&&response.status<=599?runOperationFailure(response.data):null;
 const data=response.data,blocks=data?.result?.content;
 if(data?.jsonrpc!=='2.0'||data.id!==id||data.error||data.result?.isError!==true||
    !Array.isArray(blocks)||blocks.length!==1||blocks[0].type!=='text'||typeof blocks[0].text!=='string'||blocks[0].text.length>256*1024)return null;
 try{return runOperationFailure(JSON.parse(blocks[0].text));}catch{return null;}
}
