import {createHash} from 'node:crypto';
import path from 'node:path';

export function conversationWorkspaceKey({provider,threadId,taskId}){
 if(!provider||!threadId)throw Error('An active conversation is required for its workspace');
 return taskId||'chat-'+createHash('sha256').update(provider+':'+threadId).digest('hex').slice(0,32);
}

export function conversationInputRoot(scope,workerRoot){
 return path.posix.join(workerRoot,'projects','draft-'+conversationWorkspaceKey(scope),'inputs');
}
