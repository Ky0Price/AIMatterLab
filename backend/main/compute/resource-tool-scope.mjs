import {createHash} from 'node:crypto';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {resourceDeploymentQueue,paidQueueReview,paidQueuePolicy} from '../../../contracts/compute/deployment-authorization.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const engine='installation.check';

export function toolSetupOwner(scope){
 if(!scope?.provider||!scope.threadId)throw Error('Open a conversation to configure this resource');
 return digest([scope.provider,scope.threadId]);
}

export async function resourceToolTargets(selected,schedulers){
 const ids=new Set(schedulers.map(row=>row.id));
 if(!ids.size)return [];
 const profiles=await selected.request('GET','/api/clusters');
 return profiles.filter(profile=>ids.has(profile.id)&&profile.transport_kind==='ssh-service-local').flatMap(profile=>{
  const queues=resourceDeploymentQueue(profile,engine);
  const base={cluster_id:profile.id,scheduler:profile.scheduler};
  if(!queues)return [{...base,environment_id:'cluster:'+profile.id,queue:profile.queue,profileVersion:profile.version}];
  const paid=profile.queue_targets.filter(row=>row.enabled&&row.usage_class==='paid'&&row.engines.includes(engine));
  return [...queues.targets,...paid].map(queue=>({...base,environment_id:queue.id,queue:queue.queue,queue_target_id:queue.id,profileVersion:profile.version,
   ...queue.usage_class==='paid'?{usage_class:'paid',limits:queue.limits,account:queue.account||null}:{} }));
 });
}

export function publicToolTargets(targets){
 return targets.map(({profileVersion,...target})=>target);
}

export async function resourceToolProject(selected,scope,ref,approveExternal,approvePaid){
 const workspace_id=selected.registration.workspaceId;
 const inventory=await selected.call('list',{workspace_id});
 const targets=await resourceToolTargets(selected,inventory.schedulers??[]);
 const target=targets.find(row=>row.cluster_id===ref.cluster_id&&row.environment_id===ref.environment_id&&row.queue_target_id===ref.queue_target_id);
 if(!target)throw Error('Choose an available registered scheduler target for this tool test');
 const max_seconds=Math.max(ref.manifest?.test?.max_seconds??0,ref.manifest?.build?.max_seconds??0);
 if(!Number.isSafeInteger(max_seconds)||max_seconds<1)throw Error('Set a duration for the reviewed tool test');
 const conversation_scope={owner:toolSetupOwner(scope),workflow:'resource-tool',resourceId:selected.ref.resource_id,workspaceId:workspace_id,
  resource:digest(selected.origin.binding),target:'cluster',targetId:target.cluster_id,targetVersion:target.profileVersion};
 let paid,decision;
 if(target.usage_class==='paid'){
  const fetchProfile=async()=>(await selected.request('GET','/api/clusters')).find(row=>row.id===target.cluster_id);
  const readReview=async()=>paidQueueReview(await fetchProfile(),engine,target.queue_target_id,ref.manifest.test.resources,max_seconds,ref.paid_conditions);
  paid=await readReview();
  if(!paid||paid.profile_version!==target.profileVersion)throw Error('The selected paid test queue changed');
  const steps=ref.manifest.build?['build','minimal-test']:['minimal-test'];
  decision=await approvePaid?.({...paid,steps,user_max_seconds:null,technical_max_seconds:max_seconds});
  if(decision!==true&&!decision?.authorization)throw Object.assign(Error('operation_declined_by_user'),{operationNotStarted:true});
  selected.check();
  if(!isDeepStrictEqual(paid,await readReview()))throw Error('The selected paid test queue changed');
  decision?.assertCurrent?.();
  conversation_scope.paidQueueReview={...paid,steps,user_max_seconds:null,technical_max_seconds:max_seconds};
 }
 const fixtures=Object.values(ref.manifest.test.inputs??{}).filter(input=>input?.path).map(input=>input.path);
 const roots=[];
 if(fixtures.length){
  if(selected.origin.health.resource_tool_conversation_inputs_schema!==1)throw Error('Update the job service to verify conversation-owned test input files, or supply inline test data');
  const session=await selected.request('POST','/api/resource-workspace/session',{resource_id:selected.registration.resourceId,
   provider:scope.provider,thread_id:scope.threadId});
  if(session&&(session.workspace_id!==workspace_id||session.resource_id!==selected.registration.resourceId||
    session.provider!==scope.provider||session.thread_id!==scope.threadId||session.root!==selected.registration.root||
    !/^\d{4}-\d{2}-\d{2}$/.test(session.date)||!Number.isSafeInteger(session.task_number)||session.task_number<1||
    session.path!==path.posix.join(session.root,'workfile',session.date,'task-'+session.task_number)))throw Error('The confirmed conversation work directory changed');
  if(session){
   conversation_scope.testInputDirectory=session.path;
   roots.push(session.path);
  }
  const external=[...new Set(fixtures.filter(file=>{
   if(typeof file!=='string'||!path.posix.isAbsolute(file)||path.posix.normalize(file)!==file||file==='/')throw Error('Choose an absolute test input file');
   return !session||!file.startsWith(session.path+'/');
  }))].sort();
  if(external.length)await approveExternal?.(external);
  if(external.length)conversation_scope.testInputFiles=external;
 }
 const policy={engines:[engine],gpus:[],max_seconds,max_concurrent:1,
  input_roots:roots,environments:[],clusters:[target.cluster_id]};
 if(target.queue_target_id)policy.cluster_queue_policies={[target.cluster_id]:paid?paidQueuePolicy(paid):{profile_version:target.profileVersion,
  allowed_target_ids:[target.queue_target_id],new_submission_order:[target.queue_target_id]}};
 const id='workflow-scope-'+digest([conversation_scope,policy]).slice(0,48);
 policy.input_roots.push(path.posix.join(selected.origin.binding.root,'projects',id,'inputs'));
 decision?.assertCurrent?.();
 const saved=await selected.request('POST','/api/projects',{id,name:id,policy,conversation_scope});
 if(saved?.id!==id||!isDeepStrictEqual(saved.conversation_scope,conversation_scope)||!isDeepStrictEqual(saved.policy,policy))
  throw Error('Job service returned a different conversation scope for this tool test');
 return id;
}

export async function resourceToolPaidReview(selected,row){
 if(!row.target?.queue_target_id||!row.target.project_id.startsWith('workflow-scope-'))return;
 const project=await selected.request('POST','/api/desktop/deployment-scope/read',{project_id:row.target.project_id});
 return project?.conversation_scope?.paidQueueReview;
}

export async function readSetupOwnerScope(selected,id){
 try{return await selected.request('POST','/api/desktop/deployment-scope/read',{project_id:id});}
 catch(error){
  if(error.message==='Unknown project: '+id)return null;
  throw error;
 }
}

export async function ownsResourceSetup(selected,scope,row,legacyProject){
 if(!row||row.workspace_id!==selected.registration.workspaceId)return false;
 if(row.conversation_owner&&row.conversation_owner!==toolSetupOwner(scope))return false;
 const id=row.target?.project_id;
 if(legacyProject&&id===legacyProject&&!id.startsWith('workflow-scope-'))return true;
 if(typeof id!=='string'||!id.startsWith('workflow-scope-'))return false;
 const record=await readSetupOwnerScope(selected,id);
 const context=record?.conversation_scope;
 return record?.id===id&&context?.workflow==='resource-tool'&&context.owner===toolSetupOwner(scope)&&
  context.resourceId===selected.ref.resource_id&&context.workspaceId===row.workspace_id&&
  context.resource===digest(selected.origin.binding)&&context.target==='cluster'&&context.targetId===row.target.cluster_id;
}

export function isResourceWorkflowOwner(selected,scope,project){
 const binding=project?.conversation_scope;
 return binding?.workflow===scope.taskId&&!!scope.taskId&&binding.owner===toolSetupOwner(scope)&&
  binding.resource===digest(selected.origin.binding)&&binding.target==='cluster';
}
