import type {RoadmapComponent,RoadmapResource,WorkflowRoadmap} from '../workflows/roadmap.mjs';

export interface RoadmapEditRequest {taskId:string;stepId:string;base:WorkflowRoadmap;tool?:string;depends_on?:string[];components?:RoadmapComponent[]}

export interface Producer {step_id:string;port:string;run_id:string}
export interface RoadmapEvidence {
 taskId:string;executionId:string;snapshotSha256:string;sourceId:string|null;observedAt:number;readAt:number;
 nodes:{id:string;label:string;tool:string;runId:string|null;jobId:string|null;status:string|null;exitCode:number|null;
  consumption:'passed'|'failed'|'unobserved';consumed:{port:string;resource:string;path:string;sha256:string;bytesRead:number;producer:Producer|null}[];
  outputs:{port:string;resource:string;status:'observed'|'missing'|'invalid'|'unobserved';sha256?:string;size?:number;path?:string}[];
  calls:{toolCallId:string;turnId:string;toolName:string}[]}[];
 goals:{resource:string;label:string;status:'passed'|'failed'|'needs_review'|'unavailable';
  artifact:{sha256:string;size:number;producer:Producer|null}|null;
  checks:{requirement:string;status:string;fact?:string;op?:string;expected?:unknown;observed?:unknown}[]}[];
}
export interface RoadmapAsset {resource:string;path:string;sha256:string;size:number;producer?:Producer;facts?:Record<string,unknown>}
export interface FrozenInvocation {
 id:string;label:string;tool:string;argv:string[];registered_function?:{package_version:string;function_id:string}|null;version:{version:string;executable_sha256:string};environment:{id:string};environment_sha256:string;
 depends_on?:string[];components?:RoadmapComponent[];entry?:{kind:'native_adapter'}|{kind:'resource_tool';activation_id:string;tested_here?:boolean;test_target:{environment_id:string;cluster_id:string}};
 parameters:Record<string,unknown>;native_controls?:string[];inputs:Record<string,{name:string;resource:string;producer:{step_id:string;port:string}|null}>;
 target?:{project_id:string;cluster_id?:string;environment_id?:string;max_seconds:number;gpu:number;local_resources?:{cpus:number;memory_mb:number};resources?:{queue?:string;queue_target_id?:string;cpus?:number;gpus?:number;memory_mb?:number;account?:string;qos?:string}};
 outputs:Record<string,{name:string;resource:string;format:string}>;
}
export interface RoadmapPreview {
 retry_receipt?:string;snapshot_sha256:string;snapshot:{task_id:string;name:string;original_request:string;project_policy_sha256?:string;workspace?:{choice:string|null;id:string|null;root:string|null}|null;target:{project_id:string;environment_id?:string;cluster_id?:string;gpu:number;max_seconds:number;local_resources?:{cpus:number;memory_mb:number}};
 initial:Record<string,RoadmapAsset>;steps:FrozenInvocation[];goals:RoadmapResource[]};
}
export interface RoadmapMissingTools {
 task_id:string;missing_tools:{step_id:string;tool:string;reason:string}[];
 verified_steps?:{step_id:string;verification_sha256:string;activation_id?:string}[];
}
export interface RoadmapPortObservation {
 resource:string;format:string;path:string;producer:Producer;observed_at:number;
 status:'observed'|'missing'|'invalid';sha256?:string;size?:number;facts?:Record<string,unknown>;error?:string;
}
export interface RoadmapNodeReceipt {
 validation?:{status:string;message?:string;scope?:string};status:string;run_id?:string;job_id?:string|null;directory?:string;reason?:string|null;run_status?:string;
 exit?:{exit_code:number};
 outputs?:Record<string,RoadmapPortObservation>;consumption?:{status:'passed'|'failed'|'unobserved';error?:string};
 consumed?:{port:string;resource?:string;sha256:string;bytes_read:number;samples:number;producer?:Producer|null}[];
}
export interface RoadmapHistoryOrigin {sourceId:string;generation?:string;kind:'local'|'cluster'}
export interface RoadmapHistory {rows:RoadmapExecution[];unavailable:boolean}
export interface RoadmapHistoryRun {taskId:string;executionId:string;snapshotSha256:string;stepId:string;runId:string;origin:RoadmapHistoryOrigin}
/** A return from a job supplies an exact selector; it does not convey read authority. */
export type RoadmapHistoryFocus=Omit<RoadmapHistoryRun,'origin'> & {origin:Omit<RoadmapHistoryOrigin,'kind'>};
export interface RoadmapHistoryRequest {taskId:string;history:true;focus?:RoadmapHistoryFocus}
export interface RoadmapExecution {
 id:string;task_id:string;snapshot_sha256:string;status:string;confirmed_at:number;
 tracking?:import('./runs').RunTrackingEvidence['tracking'];
 history_origin?:RoadmapHistoryOrigin;directory?:string;project_policy_sha256?:string;nodes:Record<string,RoadmapNodeReceipt>;
 goals:{resource:string;label:string;status:string;artifact:RoadmapAsset|null;checks:{requirement:string;status:string;observed?:unknown}[]}[];
}
