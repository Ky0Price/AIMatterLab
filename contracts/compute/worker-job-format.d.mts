export const workerJobRecordSchema:number;
export function canReadBundledJobFormat(health:{job_record_schema?:number}|undefined|null):boolean;
export function checkJobFormatUpdate(health:{job_record_schema?:number;job_activity_schema?:number}|undefined,read:()=>Promise<{job_record_schema:number;unfinished:boolean}|null>):Promise<void>;
