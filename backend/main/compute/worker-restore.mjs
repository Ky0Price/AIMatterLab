import {isDeepStrictEqual as equal} from 'node:util';
import {explicitWorkerBindingKey,explicitSshSource,taskTransportScope} from './explicit-worker-binding.mjs';
import {taskWorkerSource,validTaskWorkerSource,unavailableDesktopTaskSource,sameWorkerBinding,unboundWorkflow,actualAuthoringWorker,recoverableProjectDraft} from '../../../contracts/compute/task-worker-binding.mjs';
import {readWorkerStatus} from './worker-status.mjs';

const isHistoricalLocal = binding => binding && (!binding.kind || binding.kind==='wsl');
const responseFor = owner => (status,reason) => ({status,reason,checkedAt:Date.now(),...owner});
const withOwner = (observed,owner) => ({...observed,checkedAt:observed.checkedAt??Date.now(),...owner});

async function observeSsh(bound,worker,settings,current,connectionId){
 const detail={sourceKind:'ssh',profileId:bound.profileId,profileVersion:bound.profileVersion};
 if(!current())return {status:'unknown',reason:'selection_changed',...detail};
 if((connectionId!==undefined&&connectionId!==worker.identity?.connectionId)||!sameWorkerBinding(bound,worker))return {status:'disconnected',reason:'ssh_reconnect_required',...detail};
 const observed=await readWorkerStatus(worker,settings);
 if(!current())return {status:'unknown',reason:'selection_changed',...detail};
 return {...observed,...detail,reason:observed.status==='connected'?'restored':'ssh_service_unconfirmed'};
}

export async function restoreConversationWorker({records,catalog,worker,settings,selection,selectionEpoch,selectedResource,captureResources},args){
 const scope={conversationId:args.conversationId},response=responseFor(scope),owner=structuredClone(selection()),revision=selectionEpoch?.();
 if(!owner?.threadId||args.conversationId!==owner.provider+':'+owner.threadId)return response('unknown','selection_changed');
 const conversation=structuredClone(records.conversation(owner.provider,owner.threadId));
 if(!conversation||records.deleted(owner.provider,owner.threadId))return response('unknown','selection_changed');
 // An explicit task owns its original binding, including failure. Never fall back to a global record.
 if(owner.taskId||conversation.taskId){if(!owner.taskId||owner.taskId!==conversation.taskId)return response('unknown','selection_changed');return restoreTaskWorker({records,catalog,worker,settings,selection,selectionEpoch,selectedResource},{taskId:owner.taskId});}
 const currentOwner=()=> (!selectionEpoch||selectionEpoch()===revision)&&equal(owner,selection())&&
  equal(conversation,records.conversation(owner.provider,owner.threadId))&&!records.deleted(owner.provider,owner.threadId);
 if(!conversation.projectId){
  const stored=structuredClone(catalog.get('conversation-file-service',args.conversationId));
  const current=()=>currentOwner()&&equal(stored,catalog.get('conversation-file-service',args.conversationId));
  if(isHistoricalLocal(stored?.binding))return response('disconnected','local_compute_retired');
  if(stored?.binding){
   if(!validTaskWorkerSource({source:'authoring',binding:stored.binding}))return response('disconnected','binding_missing');
   return withOwner(await observeSsh(stored.binding,worker,settings,current),scope);
  }
  const leases=captureResources?.(owner.provider,owner.threadId);
  if(worker.identity?.kind==='ssh'&&leases?.bindings.some(binding=>binding.service)){
   const observed=await readWorkerStatus(worker,settings);
   try{leases.assertCurrent();}catch{return response('unknown','selection_changed');}
   if(!current())return response('unknown','selection_changed');
   if(observed.status==='connected'&&leases.bindings.some(binding=>binding.service===observed.sourceId))
    return withOwner(observed,scope);
  }
  return response('disconnected','conversation_service_unbound');
 }
 const project=structuredClone(catalog.get('projects',conversation.projectId));
 if(!project||project.id!==conversation.projectId)return response('disconnected','project_missing');
 const bound=structuredClone(catalog.get('worker-binding',explicitWorkerBindingKey));
 if(bound?.version===1&&isHistoricalLocal(bound))return response('disconnected','local_compute_retired');
 const source=explicitSshSource(bound);if(!source)return response('disconnected','explicit_binding_missing');
 const current=()=>{try{return currentOwner()&&equal(project,catalog.get('projects',conversation.projectId))&&equal(bound,catalog.get('worker-binding',explicitWorkerBindingKey));}catch{return false;}};
 const connectionId=bound.version===3?bound.connectionId:undefined;
 const observed=await observeSsh(source,worker,settings,current,connectionId);
 if(observed.status!=='connected')return withOwner(observed,scope);
 const connection=worker.connection,identity=worker.identity,epoch=worker.connectionEpoch;
 const stillAttached=()=>worker.connection===connection&&worker.identity===identity&&worker.connectionEpoch===epoch&&sameWorkerBinding(source,worker)&&
  (connectionId===undefined||connectionId===worker.identity?.connectionId);
 // Project IDs are service-local. Confirm the exact saved project exists on this verified service.
 try{const projects=await worker.request('GET','/api/projects');if(!current()||!stillAttached())return response('unknown','selection_changed');if(!Array.isArray(projects)||!projects.some(value=>value?.id===project.id))return response('unknown','project_unavailable');}
 catch{return response('unknown',current()&&stillAttached()?'project_unavailable':'selection_changed');}
 return withOwner(observed,scope);
}

// Desktop passive restore observes an attached SSH bridge only. It never starts or attaches a worker.
export async function restoreGlobalWorker({catalog,worker,settings,selection,selectionEpoch}){
 const scope={scope:'global'},response=responseFor(scope),owner=structuredClone(selection());
 const hasOwner=value=>!!value&&(!!value.threadId||!!value.taskId||!!value.projectId||!!value.environmentId||!!value.inputRoot||!!value.replacement);
 if(hasOwner(owner)||typeof selectionEpoch!=='function')return response('unknown','selection_changed');
 const revision=selectionEpoch(),bound=structuredClone(catalog.get('worker-binding',explicitWorkerBindingKey));
 if(!Number.isSafeInteger(revision))return response('unknown','selection_changed');
 if(bound?.version===1&&isHistoricalLocal(bound))return response('disconnected','local_compute_retired');
 const source=explicitSshSource(bound);if(!source)return response('disconnected','explicit_binding_missing');
 const current=()=>{try{return selectionEpoch()===revision&&!hasOwner(selection())&&equal(owner,selection())&&equal(bound,catalog.get('worker-binding',explicitWorkerBindingKey));}catch{return false;}};
 return withOwner(await observeSsh(source,worker,settings,current,bound.version===3?bound.connectionId:undefined),scope);
}

export async function restoreTaskWorker({records,catalog,worker,settings,selection,selectionEpoch,selectedResource,captureResources},args){
 if(args&&typeof args==='object'&&Object.keys(args).join(',')==='scope'&&args.scope==='global')return restoreGlobalWorker({catalog,worker,settings,selection,selectionEpoch});
 if(args&&typeof args==='object'&&Object.keys(args).join(',')==='conversationId'&&typeof args.conversationId==='string'&&args.conversationId&&args.conversationId.length<=210)return restoreConversationWorker({records,catalog,worker,settings,selection,selectionEpoch,selectedResource,captureResources},args);
 if(!args||typeof args!=='object'||Object.keys(args).join(',')!=='taskId'||typeof args.taskId!=='string'||!args.taskId||args.taskId.length>200)throw Error('Invalid typed worker restoration');
 const scope={taskId:args.taskId},response=responseFor(scope),task=structuredClone(records.read(args.taskId)),source=taskWorkerSource(task);
 const owner=structuredClone(selection()),revision=selectionEpoch?.();
 if(owner?.taskId!==task.id||owner.provider!==task.provider||owner.threadId!==task.threadId)return response('unknown','selection_changed');
 const unavailable=unavailableDesktopTaskSource(task);
 if(unavailable)return response('disconnected',unavailable);
 if(!source&&(unboundWorkflow(task)||recoverableProjectDraft(task))&&worker.identity?.kind==='ssh'&&selectedResource){
  const resource=structuredClone(selectedResource());
  if(resource?.kind!=='ssh-connection'||resource.connectionId!==worker.identity.connectionId||resource.profileId!==worker.identity.profileId||resource.profileVersion!==worker.identity.profileVersion)return response('disconnected','source_mismatch');
  const current=()=>{try{return equal(owner,selection())&&equal(resource,selectedResource())&&equal(task,records.read(task.id))&&(!selectionEpoch||selectionEpoch()===revision);}catch{return false;}};
  let binding;try{binding=actualAuthoringWorker(worker);}catch{return response('disconnected','ssh_service_unconfirmed');}
  // This is only a service observation; project recovery/binding remains a separate explicit route.
  return withOwner(await observeSsh(binding,worker,settings,current,resource.connectionId),scope);
 }
 if(!validTaskWorkerSource(source)||source.binding.kind!=='ssh')return response('disconnected','binding_missing');
 const transport=taskTransportScope(task);
 const current=()=>{try{return (!selectionEpoch||selectionEpoch()===revision)&&equal(owner,selection())&&equal(transport,taskTransportScope(records.read(task.id)));}catch{return false;}};
 return withOwner(await observeSsh(source.binding,worker,settings,current),scope);
}
