export function deploymentProjectIssue(project:any,config:any,engine:string):{code:string;message:string}|null;

export function deploymentProjectId(projects:any[],preferred:string|undefined,config:any,engine:string):string;
export function resourceDeploymentQueue(cluster:any,engine:string|string[],legacyPolicy?:any):{policy:any;targets:any[]}|null;

type QueueLimits={cpus:number;gpus:number;memory_mb:number;max_seconds:number|null};
export interface PaidQueueReview {
 billing_account_key?:string;cluster_id:string;profile_version:number;queue_target_id:string;queue:string;account:string|null;
 usage_class:'paid';engines:string[];limits:QueueLimits;registered_limits:QueueLimits;conditions:string;user_max_seconds:number|null;site_max_seconds:number|null;price_source:string;
}
export function paidQueueReview(cluster:any,engines:string|string[],targetId:string|undefined,resources:any,maxSeconds:number|null|undefined,conditions?:string):PaidQueueReview|null;
export function paidQueuePolicy(review:PaidQueueReview):{
 profile_version:number;allowed_target_ids:string[];new_submission_order:string[];
 paid:{permitted:true;authorization:'conversation';conditions:string;limits:QueueLimits};
};
