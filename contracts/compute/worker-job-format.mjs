// Version of the persisted job contract, independent of the software release number.
export const workerJobRecordSchema=1;
export function canReadBundledJobFormat(health){
 return (health?.job_record_schema??1)===workerJobRecordSchema;
}
// Older releases have no activity endpoint. The replacement bootstrap checks the old store before changing controllers.
export async function checkJobFormatUpdate(health,read){
 if(canReadBundledJobFormat(health)||health?.job_activity_schema!==1)return;
 const result=await read();
 if(result?.job_record_schema!==health.job_record_schema||result.unfinished!==false)throw Error('job_format_requires_finished_tasks');
}
