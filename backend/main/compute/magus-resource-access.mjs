import {isDeepStrictEqual} from 'node:util';
import {paidQueueReview} from '../../../contracts/compute/deployment-authorization.mjs';
import {originalBindingMatches} from './managed-compute-services.mjs';
import {billingResource} from './queue-billing.mjs';

// The renderer selects a resource, not the project owning the foreground conversation.
export function matchesScienceResource(scope,selected){return !scope?.scienceSource||originalBindingMatches(scope.scienceSource,selected.origin.binding);}
export function scienceTarget(ref,{target,current,currentConversation}){
 const revision=current(),scope=currentConversation(),project=scope?.projectId;
 const selected=target(ref,()=>{
  const live=currentConversation();
  if(current()!==revision||live?.projectId!==project||live?.provider!==scope?.provider||live?.threadId!==scope?.threadId||!isDeepStrictEqual(live?.scienceSource,scope?.scienceSource))throw Error('Scientific job context changed');
 });
 if(!scope?.threadId||!project||!matchesScienceResource(scope,selected)||project.startsWith('workflow-scope-')&&!scope.taskId||ref.project_id!==undefined&&ref.project_id!==project)throw Error('Open the conversation of the authorized MAGUS compute project');
 return {selected,scope,project};
}

// Check the frozen allocation before spending anything. Old services may not understand
// project-scoped file reads, so do not dispatch a mutation until the original project is verified.
export async function approveScienceSubmit(selected,scope,run,billing,ask){
 const q=run.queue_target_snapshot;if(q?.usage_class!=='paid')return;
 const profile=await selected.request('POST','/api/cluster/profile',{cluster_id:run.cluster_id});
 if(profile.id!==run.cluster_id||!isDeepStrictEqual(profile.service_binding,{root:selected.origin.binding.root,...selected.origin.binding.hostIdentity}))throw Error('The reviewed MAGUS paid queue service changed');
 const review=paidQueueReview(profile,run.engine,q.id,run.resources,run.max_seconds,run.queue_policy_snapshot?.paid?.conditions);
 if(!review||review.profile_version!==run.queue_profile_version||review.queue!==q.queue||review.account!==(q.account||null))throw Error('The reviewed MAGUS paid queue changed');
 const ctx={resource:selected.selected.name,resource_id:selected.ref.resource_id,resource_key:billingResource(selected.ref.resource_id,selected.origin.binding,profile.billing_account_key),software:run.engine,authority_software:run.engine,task_type:'scientific-run'};
 const declared=billing?.userTimeLimit(scope,ctx,review);if(declared&&(run.max_seconds==null||run.max_seconds>declared))throw Error('MAGUS allocation exceeds the conversation time limit');
 const checked={...review,user_max_seconds:declared??review.user_max_seconds};
 const result=billing?await billing.authorize(scope,ctx,checked,JSON.stringify(['magus',selected.registration.workspaceId,run.id]),ask,selected.check):await ask?.(checked);
 if(result!==true&&!result?.authorization)throw Error('Paid MAGUS submission not approved');
 selected.check();result?.assertCurrent?.();
}
