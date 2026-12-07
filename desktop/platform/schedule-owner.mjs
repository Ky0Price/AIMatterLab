import {createHash} from 'node:crypto';

// The worker's v1 schedule protocol names its owner key "taskId". Ordinary
// conversations get a separate namespace without creating a workflow record.
export function scheduleOwnerId(scope) {
 if(scope.taskId)return scope.taskId;
 if(!scope.provider||!scope.threadId)throw Error('managed_schedule_owner_required');
 return 'conversation:'+createHash('sha256').update(JSON.stringify([scope.provider,scope.threadId,scope.projectId])).digest('hex');
}

// The v1 worker requires an owner record even for a wake without a parent run.
// This ID can hold a notification only. Its worker policy contains no execution targets.
export function parentlessScheduleProject(scope){
 return scope.projectId||'workflow-scope-'+createHash('sha256').update(JSON.stringify(['wake',scope.provider,scope.threadId,scope.taskId??null])).digest('hex').slice(0,48);
}
