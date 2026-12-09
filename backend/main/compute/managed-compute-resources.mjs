import {hasRequestFields} from '../../../contracts/request-fields.mjs';
import {managedResourceTools} from '../../../contracts/agent/managed-compute-capabilities.mjs';
import {randomUUID,createHash} from 'node:crypto';
import {schedulerScriptBilling} from './scheduler-script-billing.mjs';
import {createQueueBilling,billingResource} from './queue-billing.mjs';
import {paidQueueReview} from '../../../contracts/compute/deployment-authorization.mjs';
import {conversationInputRoot} from '../workspace/conversation-input-root.mjs';
import {describeConversationDeploymentScope} from '../workspace/workflow-deployment-scope.mjs';
import {draftUsedAnotherConnection} from '../workspace/draft-project-recovery.mjs';
import {schedulerInspectionPath,schedulerObservation} from '../../../contracts/compute/scheduler-observation.mjs';
import {scheduleOwnerId,parentlessScheduleProject} from '../../../desktop/platform/schedule-owner.mjs';
import {createServiceUpdateReviews,observeServiceUpdate} from './service-update-review.mjs';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {terminalToolInput,sharedTerminalTools} from './shared-terminal.mjs';
import {managedWorkerProject,observeManagedWorkerProject,originalBindingMatches} from './managed-compute-services.mjs';
import {normalizeComputeAlias,resourceFingerprint} from './managed-compute-aliases.mjs';
import {createManagedComputeIntent,genericComputeKind,requestsComputeName,canAskForResource,namesInChat} from './managed-compute-intent.mjs';
import {MANAGED_SSH_SHELL_CAPACITY} from '../../../desktop/platform/terminal-service/managed-ssh-shells.mjs';
import {safeSshServiceError,safeSshServicePhase,safeSshServiceProgress} from './ssh-service-state.mjs';
import {createManagedSshHosting,hostedLeaseKey,sameHostedTarget} from './managed-ssh-hosting.mjs';
import {stableSshWorkerBinding} from '../../../contracts/compute/task-worker-binding.mjs';
import {sshSourceId,SSH_WORKER_HISTORY,rememberSshWorkerData,originalMigratedRunSource,resolveMigratedRun} from './worker-service-version.mjs';
import {observedRunRevision,workerRunOperationFailure} from '../../../contracts/compute/run-operation-receipt.mjs';
import {redactTranscriptText} from '../../../contracts/agent/transcript-sanitizer.mjs';

const rejectedBeforeDispatch=new Set(['managed_compute_invalid_request','managed_compute_user_instruction_required',
 'managed_compute_no_eligible_resource','managed_compute_resource_lease_required','managed_compute_resource_choice_required',
 'managed_compute_resource_project_changed','managed_compute_project_missing',
 'managed_compute_project_grant_required','managed_compute_terminal_not_supported','managed_compute_command_not_supported']);
const fail=code=>{throw Object.assign(Error(code),rejectedBeforeDispatch.has(code)?{operationNotStarted:true}:{});};
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const leaseKey=(scope,resourceId)=>JSON.stringify([scope.provider,scope.threadId,resourceId]);
const ownerOf=scope=>({provider:scope.provider,threadId:scope.threadId});
const projectOf=scope=>scope.projectId??null;
const sourceFailure=code=>['managed_compute_service_changed','ssh_authentication_unconfirmed','ssh_connection_changed','ssh_connection_not_found','terminal_unavailable','terminal_service_changed','terminal_service_unknown','terminal_service_unavailable','terminal_service_failed'].includes(code);
const healthFailure=code=>sourceFailure(code)||['managed_compute_worker_request_failed','worker_health_invalid','ssh_control_unavailable','ssh_master_unavailable','ssh_channel_unavailable',
 'ssh_service_identity_unavailable','ssh_service_identity_changed','ssh_service_registration_required','ssh_service_maintenance_required',
 'ssh_service_registration_identity_changed','service_request_unconfirmed'].includes(code);
const projectObservationFailure=code=>['managed_compute_project_authentication_failed','managed_compute_project_observation_failed','managed_compute_project_receipt_invalid'].includes(code);
const terminalGone=code=>['terminal_session_exited','terminal_saved_connection_changed','ssh_authentication_unconfirmed','ssh_connection_changed','ssh_connection_not_found'].includes(code);
const terminalFailureCodes=new Set(['managed_compute_project_grant_required','managed_compute_terminal_not_supported','terminal_session_limit',
 'terminal_session_exited','terminal_unavailable','terminal_start_failed','ssh_channel_unavailable','ssh_shell_readiness_timeout',
 'ssh_shell_interaction_required','ssh_channel_refused','ssh_remote_terminal_unavailable','ssh_master_unavailable','ssh_authentication_unconfirmed','ssh_connection_changed','ssh_connection_not_found',
 'terminal_saved_connection_changed','terminal_service_active','terminal_service_unknown']);
const isAuthenticated=value=>value?.status==='authenticated'&&value.authentication==='verified'&&value.capabilities?.multiplex===true;
const resourceRef=resource=>({connectionId:resource.connectionId,profileId:resource.profileId,profileVersion:resource.profileVersion});
const shellAccess=access=>access==='terminal'||access==='command';
const candidate=resource=>({resourceId:resource.resourceId,profileId:resource.profileId,kind:resource.kind,name:resource.name});
const runMutations=new Map([
 ['validate_run',['validate','run']],['validate_cluster_run',['validate','cluster-run']],
 ['submit_run',['submit','run']],['submit_cluster_run',['submit','cluster-run']],
 ['cancel_run',['cancel','run']],['cancel_cluster_run',['cancel','cluster-run']],
]);

function exact(value,keys,required=[]){
 if(!hasRequestFields(value,keys,required))fail('managed_compute_invalid_request');
}
const tools=managedResourceTools(sharedTerminalTools);

/** App-owned active resources, independent of every renderer selection. `publish`,
 * `publishWsl`, `confirmAlias` and `recordUserTurn` are trusted desktop entry points. */
export function createManagedComputeResources({terminal,profiles,aliases,services,selectionCatalog,taskSource=()=>null,restoreOwner,allowLocalCompute=true,workflowSourceUnavailable=()=>null,
 authorizeTerminal=()=>false,authorizeSchedule,authorizeRun,runProject=()=>null,authorizeRunAction,requestRunApproval,requestPaidQueueApproval,requestTerminalApproval,offerResourcePicker=false,onAcquired=()=>{},onChange=()=>{},
 submitAttempts,runTurnIdentity,runChatTurnIdentity,
 onConnectionLost=()=>{},onConnectionReplaced=()=>{},resourceWorkspace,serviceRegistration,terminalAuthorization,developerCompute,
 terminalPolicyRevision=()=>0,busy=()=>false,now=Date.now,uuid=randomUUID}){
 const resources=new Map(),leases=new Map(),publishing=new Map(),scheduledSweeps=new Map(),pendingAcquisitions=new Set();
 const upgradeReviews=createServiceUpdateReviews();
 const loginStarts=new Map(),recoveryCandidates=new Map();
 const activeRunActions=new Set(),dispatchedRunActions=new Set();
 const connections=terminal.connections,intent=createManagedComputeIntent(selectionCatalog),hosting=createManagedSshHosting(selectionCatalog);
 const billing=createQueueBilling({catalog:selectionCatalog,now});
 let stopped=false;

 function liveScope(scope){
  if(stopped||!scope||typeof scope.provider!=='string'||!scope.provider||scope.provider.length>80||typeof scope.threadId!=='string'||!scope.threadId||scope.threadId.length>200||scope.checkCurrent?.()!==true)fail('managed_compute_context_changed');
 }
 function current(resource,{observe=false}={}){
  if(stopped||resources.get(resource.resourceId)!==resource)fail('managed_compute_resource_unavailable');
  const latest=profiles.read({id:resource.profileId});
  if(latest?.version!==resource.profileVersion||resourceFingerprint(latest)!==resource.targetFingerprint)fail('managed_compute_profile_changed');
  if(resource.unconfirmed&&!observe)fail('managed_compute_resource_unavailable');
 }
 const saved=(resource,options)=>{try{current(resource,options);return true;}catch{return false;}};
 const visible=resource=>saved(resource)&&(resource.kind==='ssh'||resource.serviceStatus==='ready');
 const commandAvailable=resource=>resource.kind==='ssh'&&!!resource.workspaceRegistration&&typeof terminalAuthorization?.execute==='function';
 const defaultAccess=resource=>resource.kind==='ssh'?(commandAvailable(resource)?'command':'terminal'):'service';
 const readyShell=lease=>{
  const terminal=lease?.terminal;
  return terminal?.shell&&!terminal.closing&&!terminal.observationUnknown&&terminal.shell.expiresAt>now()?terminal.shell:null;
 };
 const hasLease=lease=>!!(lease&&!lease.releasing&&saved(lease.resource)&&(lease.command||lease.service&&lease.service===lease.resource.service||readyShell(lease)));
 const count=resource=>[...leases.values()].filter(lease=>lease.resource===resource&&lease.terminal).length;
 const view=resource=>({...candidate(resource),profileVersion:resource.profileVersion,available:resource.kind==='ssh'||resource.serviceStatus==='ready',
  serviceStatus:resource.serviceStatus,...commandAvailable(resource)?{commandAvailable:true}:{},
  ...resource.kind==='ssh'?{terminalCapacity:MANAGED_SSH_SHELL_CAPACITY,terminalAvailable:Math.max(0,MANAGED_SSH_SHELL_CAPACITY-count(resource))}:{}});
 // The desktop verifies the exact authenticated connection. Agent tools use the resource ID.
 function desktopView(resource){
  const entry=view(resource);
  return resource.kind==='ssh'?{...entry,connectionId:resource.connectionId,
   ...resource.workspaceRegistration?{workspace:resourceWorkspace.publicWorkspace(resource.workspaceRegistration)}:{}}:entry;
 }
 function snapshot(){
  return [...resources.values()].filter(resource=>visible(resource)||resource.unconfirmed&&saved(resource,{observe:true}))
   .map(resource=>resource.unconfirmed?{...desktopView(resource),available:false,verificationPending:true}:desktopView(resource));
 }
 function recordUserTurn(value){
  billing.note(value);
  const candidates=[...resources.values()].filter(visible).map(resource=>({...candidate(resource),targetFingerprint:resource.targetFingerprint}));
  let namedAliases=[];
  // Personal aliases are optional for a direct display name. Acquisition by
  // alias still checks the actual stored mapping on the scoped tool path.
  if(candidates.length&&aliases?.entries){
   try{namedAliases=aliases.entries(()=>!stopped);}catch{ /* no usable alias evidence for this turn */ }
  }
  intent.recordUserTurn(value,candidates,namedAliases);
 }
 async function list(scope){
  liveScope(scope);
  const entries=await Promise.all([...resources.values()].filter(visible).map(async resource=>{
   const terminalPolicy=resource.kind==='ssh'?await authorizeTerminal(scope,resource):false;
   const lease=conversationLease(scope,resource);
   const acquired=hasLease(lease);
   const retained=retainedLease(scope,resource);
   const continues=grant=>grant?.authority==='conversation'&&grantScopeMatches(scope,grant);
   const continued=continues(retained?.terminal)||continues(retained?.command)||continues(retained?.service)&&retained.service.sourceId===resource.service?.id||
    intent.continuesChannel(scope,resource,'terminal')||intent.continuesChannel(scope,resource,'command')||!!resource.service&&intent.continuesChannel(scope,resource,'service')||
    legacyRenewal(scope,resource);
   const developer=terminalPolicy!=='denied'&&developerAccess(scope,resource);
   const canAcquire=terminalPolicy===true||developer||terminalPolicy!=='denied'&&(continued||resource.service&&!scope.taskId)?true:resource.service&&scope.projectId?'verification_pending':false;
   return {resource,entry:{...view(resource),canAcquire,acquired,...resource.serviceFailure?{serviceFailure:resource.serviceFailure}:{},
    ...developer?{developerWorkspace:true}:{}}};
  }));
  liveScope(scope);
  const listed=entries.filter(({resource})=>visible(resource));
  intent.observedChoices(scope,listed.map(({resource})=>({...candidate(resource),targetFingerprint:resource.targetFingerprint})));
  return {resources:listed.map(({entry})=>entry)};
 }
 function changed(){if(!stopped)onChange();}

 async function connectionState(ref){
  let state;
  try{state=await connections.state({connectionId:ref.connectionId});}
  catch(error){if(error.message==='ssh_connection_not_found')return 'lost';throw error;}
  if(!equal(resourceRef(state??{}),resourceRef(ref)))return 'unknown';
  if(['ssh_control_timeout','ssh_control_unavailable'].includes(state.error?.code))return 'unknown';
  if(isAuthenticated(state))return 'authenticated';
  if(state.status==='closed'&&state.closed===true||state.status==='unavailable'&&state.authentication==='lost'&&state.closed!==false)return 'lost';
  return 'unknown';
 }
 async function checkConnection(resource,{observe=false}={}){
  current(resource,{observe});
  const state=await connectionState(resource);
  current(resource,{observe});
  if(observe)return state;
  if(state!=='authenticated')fail('managed_compute_resource_unavailable');
 }

 function prepareService(resource,{configure=false,repairMaintenance=false,upgrade,existingOnly=false}={}){
  if(!services||resource.preparing)return resource.preparing;
  if(resource.service&&!upgrade)return Promise.resolve(resource.service);
  const original=resource.service;
  if(upgrade)resource.service=null;
  resource.serviceStatus='preparing';
  const fresh=()=>current(resource);
  const preparation=Promise.resolve().then(async()=>{
   try{
    const service=await (resource.kind==='ssh'?services.ssh(resource,resource.profile,fresh,{configure,repairMaintenance,upgrade,existingOnly}):services.wsl(resource,resource.receipt,fresh));
    try{fresh();}catch(error){service.close?.();throw error;}
    const workspace=resource.workspaceRegistration;
    if(configure&&workspace?.serviceObservation&&resourceWorkspace?.registerWithWorker&&
       (workspace.serviceObservation.status==='new'||workspace.serviceObservation.association==='review')&&service.health.resource_tool_schema>=1){
     await resourceWorkspace.registerWithWorker(workspace,async(method,path,data)=>{
      const result=await service.forward(method,path,data,false,10000,fresh);
      if(result.status!==200)fail('ssh_workspace_unconfirmed');
      return result.data;
     });
     fresh();
    }
    if(resource.kind==='ssh'&&service.binding)rememberSshWorkerData(selectionCatalog,{sourceId:service.id,
     profileId:resource.profileId,profileVersion:resource.profileVersion,workspace,
     root:service.binding.root,hostIdentity:service.binding.hostIdentity,jobRecordSchema:service.health?.job_record_schema});
    resource.service=service;resource.serviceStatus='ready';delete resource.serviceError;delete resource.serviceFailure;
    return service;
   }catch(error){
    if(resources.get(resource.resourceId)===resource){
     if(upgrade&&original){
      const refused=['service_update_review_changed','service_update_inventory_unavailable','worker_start_failed'].includes(error.message);
      let retained;
      try{await original.verify();fresh();retained=original;}catch{/* The original bridge may have closed before the remote inventory check. */}
      if(refused&&!retained){
       try{
        const restored=await services.ssh(resource,resource.profile,fresh,{resumeOriginal:original.health});
        fresh();
        if(restored.id===original.id&&equal(restored.binding,original.binding))retained=restored;
       }catch{/* An unreachable or replaced controller cannot receive its former grants. */}
      }
      if(retained){
       resource.service=retained;resource.serviceStatus='ready';
       if(refused){
        for(const lease of leases.values()){
         if(lease.resource===resource&&lease.service===original&&!lease.releasing)lease.service=retained;
        }
        throw error;
       }
       return retained;
      }
     }
     resource.serviceStatus=['ssh_service_registration_required','ssh_service_maintenance_required','ssh_service_registration_identity_changed'].includes(error.message)?'configuration_required':'unavailable';
     resource.serviceError=error.serviceStartupFailure?error.message:['ssh_service_existing_offline','ssh_service_discovery_unconfirmed','service_update_review_changed','service_update_inventory_unavailable','job_format_requires_finished_tasks','worker_protocol_incompatible','ssh_service_registration_required','ssh_service_maintenance_required','ssh_service_registration_identity_changed','ssh_service_desktop_update_available','managed_compute_service_changed','terminal_service_active','terminal_service_unknown','ssh_authentication_unconfirmed'].includes(error.message)?error.message:'managed_compute_private_service_unavailable';
    }
    return null;
   }finally{
    if(resource.preparing===preparation)resource.preparing=null;
    changed();
    if(resource.pendingRecovery&&resource.service)void recoverLeases(resource);
   }
  });
  resource.preparing=preparation;changed();return preparation;
 }

 function priorServiceSource(resource,setup){
  const {profile,workspaceRegistration:workspace}=resource,saved=setup?.registration;
  if(setup?.status!=='configured'||saved?.configuredAtProfileVersion!==profile.version||!workspace||
     workspace.account!==profile.username||!equal(saved.hostIdentity,workspace.hostIdentity))return undefined;
  try{return sshSourceId(stableSshWorkerBinding({kind:'ssh',profileId:profile.id,profileVersion:profile.version,...saved}));}
  catch{return undefined;}
 }

 async function publish(data,{restore=false}={}){
  exact(data,['connectionId','profileId','profileVersion'],['connectionId','profileId','profileVersion']);
  if(stopped||!id(data.connectionId)||!id(data.profileId)||!Number.isSafeInteger(data.profileVersion)||data.profileVersion<1)fail('managed_compute_invalid_request');
  const hosted=hosting.get(data.profileId),resourceId='ssh:'+data.profileId;
  if(restore&&(!hosted||hosted.profileVersion!==data.profileVersion))return null;
  if(hosted?.previousConnections.includes(data.connectionId))fail('managed_compute_resource_unavailable');
  const before=publishing.get(data.connectionId);
  if(before){
   if(!equal(before.data,data))fail('managed_compute_profile_changed');
   try{const result=await before.result;if(result||restore||!before.restore)return result;}
   catch(error){if(restore||!before.restore)throw error;}
   return publish(data);
  }
  const publication={data:structuredClone(data),restore,result:null};
  publishing.set(data.connectionId,publication);
  publication.result=(async()=>{
   const profile=profiles.read({id:data.profileId});
   if(profile.kind!=='ssh'||profile.version!==data.profileVersion)fail('managed_compute_profile_changed');
   const previous=resources.get(resourceId);
   const checkPublication=()=>{
    if(stopped||publishing.get(data.connectionId)!==publication||!equal(profile,profiles.read({id:profile.id})))fail('managed_compute_profile_changed');
    const active=resources.get(resourceId);
    if(hosting.get(data.profileId)!==hosted||active&&active!==previous)fail('managed_compute_profile_already_published');
   };
    let proof;
    try{proof=await connectionState(publication.data);}
    catch(error){
     if(restore||previous||hosted||error.message!=='ssh_control_timeout')throw error;
     checkPublication();
     proof=await connectionState(publication.data);
    }
    if(proof!=='authenticated')fail('managed_compute_authentication_required');
   checkPublication();
   const prior=previous??hosted, replacing=prior&&prior.connectionId!==data.connectionId;
   if(replacing){
    const state=await connectionState(prior);
    if(state==='authenticated')fail('managed_compute_profile_already_published');
    if(state!=='lost')fail('managed_compute_recovery_pending');
   }
   checkPublication();
   const workspaceRegistration=await resourceWorkspace?.assertHandoff(data,checkPublication);
   checkPublication();
   const resource={...data,resourceId,profile,kind:'ssh',name:profile.name,targetFingerprint:resourceFingerprint(profile),serviceStatus:'idle',workspaceRegistration};
   const inherits=sameHostedTarget(hosted,resource);
   if(restore&&!inherits)return null;
   const previousSetup=workspaceRegistration&&serviceRegistration?.read({profileId:profile.id,profileVersion:profile.version});
   if(!hosted)resource.legacySourceId=priorServiceSource(resource,previousSetup);
   if(previous&&!replacing&&equal(resourceRef(previous),data)&&(!hosted||inherits)&&previous.workspaceRegistration?.workspaceId===workspaceRegistration?.workspaceId){
    previous.unconfirmed=false;
    if(workspaceRegistration)previous.workspaceRegistration=workspaceRegistration;
    previous.hosting??=hosting.replace(previous);
    if(previous.pendingRecovery)void recoverLeases(previous);
    changed();return desktopView(previous);
   }
   // A master has one private bridge. Changing its bound workspace releases only that
   // bridge, after matching the previous endpoint. Its detached worker and jobs stay live.
   if(!replacing && !inherits && previous?.workspaceRegistration?.root && workspaceRegistration &&
      previous.workspaceRegistration.root!==workspaceRegistration.root){
    if(previous.preparing)await previous.preparing;
    checkPublication();
    const old=previous.service;
    if(old){
     if(old.canUpdate?.()===false||[...leases.values()].some(lease=>lease.resource===previous&&busy(lease.scope)))fail('managed_compute_channel_busy');
     const view=await connections.serviceState({connectionId:data.connectionId});
     checkPublication();
     if(view.serviceActive===true){
      if(view.channelKind!=='private'||view.serviceId!==old.generation||old.health.root!==previous.workspaceRegistration.serviceObservation?.root)fail('managed_compute_service_changed');
      const result=await connections.closeService({connectionId:data.connectionId,serviceId:old.generation});
      checkPublication();
      if(result.serviceActive!==false)fail('terminal_service_unknown');
     }
    }
   }
   resource.hosting=hosting.replace(resource,inherits?hosted:undefined);
   if(hosted&&!resource.hosting)hosting.forget(hosted);
   if(previous)void remove(previous,{preserve:inherits,detach:true});
   const configure=!inherits&&(previousSetup?.status==='unconfigured'||previousSetup?.reason==='configuration_changed');
   resource.pendingRecovery=inherits&&!!Object.keys(hosted.leases).length;
   resources.set(resourceId,resource);
   if(replacing){
    onConnectionLost(prior.connectionId);
    if(inherits)onConnectionReplaced(resourceRef(prior),resourceRef(resource));
   }
   changed();prepareService(resource,{configure});
   if(resource.pendingRecovery)void recoverLeases(resource);
   return desktopView(resource);
  })();
  try{return await publication.result;}finally{if(publishing.get(data.connectionId)===publication)publishing.delete(data.connectionId);}
 }

 function noteLogin({profileId,profileVersion,requestId}){
  if(!loginStarts.has(requestId)){
   loginStarts.set(requestId,{profileId,profileVersion,hosted:hosting.get(profileId)});
   if(loginStarts.size>256)loginStarts.delete(loginStarts.keys().next().value);
  }
 }
 async function restoreHosted(data,loginRequestId){
  const record=hosting.get(data.profileId),start=loginStarts.get(loginRequestId);
  if(!record||record.profileVersion!==data.profileVersion||start&&
     (start.profileId!==data.profileId||start.profileVersion!==data.profileVersion||start.hosted!==record&&record.connectionId!==data.connectionId))return null;
  const active=resources.get('ssh:'+data.profileId);
  if(active?.connectionId===data.connectionId&&saved(active))return desktopView(active);
  try{
   const result=await publish(data,{restore:true});
   recoveryCandidates.delete(data.connectionId);return result;
  }catch(error){
   if(hosting.get(data.profileId)===record&&['managed_compute_recovery_pending','terminal_unavailable','ssh_control_timeout','ssh_workspace_unconfirmed'].includes(error.message)){
    recoveryCandidates.set(data.connectionId,{data,loginRequestId,record});
   }else recoveryCandidates.delete(data.connectionId);
   return null;
  }
 }
 function restorePublished(){return Promise.allSettled(hosting.list().map(record=>restoreHosted(resourceRef(record))));}

 async function publishWsl(receipt){
  if(!allowLocalCompute)fail('local_compute_retired');
  const fields=['profileId','profileVersion','distribution','root','port','runtime'];exact(receipt,fields,fields);
  if(stopped||!id(receipt.profileId)||!Number.isSafeInteger(receipt.profileVersion)||receipt.profileVersion<1||typeof receipt.root!=='string'||!receipt.root.startsWith('/')||typeof receipt.runtime!=='string'||!receipt.runtime.startsWith('/')||!services?.wsl)fail('managed_compute_invalid_request');
  const profile=profiles.read({id:receipt.profileId});
  if(profile.kind!=='wsl'||profile.version!==receipt.profileVersion||profile.distribution!==receipt.distribution||profile.port!==receipt.port||profile.root.startsWith('/')&&profile.root!==receipt.root)fail('managed_compute_profile_changed');
  const resourceId='wsl:'+profile.id,previous=resources.get(resourceId);
  const duplicate=[...resources.values()].some(row=>row.kind==='wsl'&&row.resourceId!==resourceId&&saved(row)&&
   ['distribution','root','port'].every(key=>row.receipt[key]===receipt[key]));
  if(duplicate)fail('managed_compute_profile_already_published');
  if(previous&&equal(receipt,previous.receipt)&&(previous.service||previous.preparing)){
   if(previous.preparing)await previous.preparing;
   if(previous.service)return view(previous);
  }
  if(previous)void remove(previous);
  const resource={resourceId,profileId:profile.id,profileVersion:profile.version,profile,receipt:structuredClone(receipt),kind:'wsl',name:profile.name,targetFingerprint:resourceFingerprint(profile),serviceStatus:'idle'};
  resources.set(resourceId,resource);
  if(!await prepareService(resource)){if(resources.get(resourceId)===resource)await remove(resource);fail('managed_compute_private_service_unavailable');}
  current(resource);
  return view(resource);
 }

 async function refreshService({connectionId,existingOnly=false}){
  const resource=[...resources.values()].find(item=>item.connectionId===connectionId);
  if(!resource||stopped||!saved(resource))return null;
  const existing=resource.service;
  if(existing){
   try{await existing.verify();}
   catch(error){
    if(resource.kind==='ssh'&&error?.message==='ssh_control_timeout')return null;
    if(!saved(resource)||resource.service!==existing)return null;
    discardService(resource,existing,error,'health_check');
    return prepareService(resource,{existingOnly});
   }
   return saved(resource)&&resource.service===existing?existing:null;
  }
  return prepareService(resource,{existingOnly});
 }

 async function adoptMigratedWorkspace({ref,workspace,targetRoot,targetRuntimeId,retiredRoots,guard}){
  const resource=resources.get('ssh:'+ref.profileId);
  if(!resource || !equal(resourceRef(resource),ref))return;
  const before=resource.workspaceRegistration;
  if(!before || before.root!==workspace.root || before.account!==workspace.account ||
     !equal(before.hostIdentity,workspace.hostIdentity))return;
  if(resource.preparing)await resource.preparing;
  guard();await checkConnection(resource);guard();
  // A hosted service outlives the conversation which confirmed migration.
  const stillHosted=()=>current(resource);
  const client=await services.ssh({...resource,workspaceRegistration:workspace},resource.profile,stillHosted,{existingOnly:true});
  guard();stillHosted();
  if(client.health?.root!==targetRoot || client.health?.runtimeId!==targetRuntimeId ||
     !equal(client.health.hostIdentity,workspace.hostIdentity))fail('managed_compute_service_changed');
  const previous=resource.hosting;
  const renewed=new Map();
  for(const lease of leases.values()){
   const prior=lease.service,key=hostedLeaseKey(lease.scope),row=previous?.leases[key],priorGrant=row?.service;
   if(lease.resource!==resource||!prior||lease.releasing||lease.developerServiceWorkspace||
      !retiredRoots.includes(prior.binding?.root)||row?.id!==lease.id||priorGrant?.sourceId!==prior.id)continue;
   // The lease stores an owner identity, never a live MCP callback. Rebuild
   // the current scope from the same desktop record used during SSH recovery.
   const owner=restoreOwner?.(row);
   if(!owner||!equal(ownerOf(owner),lease.scope)||projectOf(owner)!==lease.projectId||!grantScopeMatches(owner,priorGrant))continue;
   const scope={...owner,checkCurrent:()=>equal(restoreOwner?.(row),owner)};
   const policyCurrent=terminalPolicyGuard(scope,resource);
   const stillGranted=()=>{
    guard();stillHosted();liveScope(scope);policyCurrent();
    if(leases.get(lease.key)!==lease||lease.releasing||lease.service!==prior||resource.hosting!==previous||
       previous.leases[key]?.id!==row.id||previous.leases[key]?.service!==priorGrant)fail('managed_compute_resource_lease_changed');
   };
   try{
    stillGranted();
    const decision=await authorizeTerminal(scope,resource);
    stillGranted();
    if(decision==='denied'||priorGrant.authority==='desktop-project'&&decision!==true)continue;
    const authorized=scope.projectId
     ?await managedWorkerProject(scope,resource,client,stillGranted,{conversation:priorGrant.authority==='conversation'})
     :priorGrant.authority==='conversation';
    stillGranted();if(authorized)renewed.set(key,stillGranted);
   }catch{/* Unconfirmed or withdrawn grants do not transfer to the successor. */}
  }
  guard();stillHosted();
  const grants={};
  for(const [key,row] of Object.entries(previous?.leases??{})){
   const {service,...other}=row;
   const recheck=renewed.get(key);
   if(recheck){
    try{recheck();other.service={...service,sourceId:client.id};}
    catch{/* A later owner or policy change invalidated the prior observation. */}
   }
   if(other.terminal||other.command||other.service)grants[key]=other;
  }
  const nextHosting=hosting.replace({...resource,workspaceRegistration:workspace},previous&&{...previous,leases:grants});
  for(const lease of leases.values()){
   if(lease.resource===resource&&lease.service){
    lease.service=grants[hostedLeaseKey(lease.scope)]?.service?client:null;
    delete lease.developerServiceWorkspace;
    delete lease.paidReviews;
   }
  }
  resource.hosting=nextHosting;resource.workspaceRegistration=workspace;
  resource.service=client;resource.serviceStatus='ready';delete resource.serviceError;delete resource.serviceFailure;
  if(client.binding)rememberSshWorkerData(selectionCatalog,{sourceId:client.id,profileId:resource.profileId,
   profileVersion:resource.profileVersion,workspace,root:client.health.root,hostIdentity:client.health.hostIdentity,
   jobRecordSchema:client.health.job_record_schema});
  changed();
 }

 async function configureService(data){
  exact(data,['connectionId','profileId','profileVersion'],['connectionId','profileId','profileVersion']);
  let resource=resources.get('ssh:'+data.profileId);
  if(!resource||!equal(data,resourceRef(resource)))fail('managed_compute_resource_unavailable');
  await checkConnection(resource);
  if(resourceWorkspace){
   const workspace=await resourceWorkspace.assertHandoff(data,()=>current(resource));
   if(resource.workspaceRegistration && resource.workspaceRegistration.workspaceId!==workspace.workspaceId){
    await publish(data);
    resource=resources.get('ssh:'+data.profileId);
    if(resource?.workspaceRegistration?.workspaceId!==workspace.workspaceId)fail('ssh_workspace_changed');
   }else resource.workspaceRegistration=workspace;
  }
  if(resource.preparing)await resource.preparing;
  current(resource);
  if(!resource.service&&!await prepareService(resource,{configure:true,repairMaintenance:true}))fail(resource.serviceError||'managed_compute_private_service_unavailable');
  current(resource);
  return desktopView(resource);
 }

 async function serviceStatus(data){
  exact(data,['connectionId','profileId','profileVersion'],['connectionId','profileId','profileVersion']);
  const resource=resources.get('ssh:'+data.profileId);
  if(!resource||!equal(data,resourceRef(resource)))fail('managed_compute_resource_unavailable');
  await checkConnection(resource);
  const observed=await connections.serviceState({connectionId:data.connectionId});
  current(resource);
  if(!equal(resourceRef(observed),data))fail('managed_compute_service_changed');
  const progress=safeSshServiceProgress(observed.progress),phase=safeSshServicePhase(observed.servicePhase);
  const ready=resource.serviceStatus==='ready'&&observed.status==='connected'&&resource.service?.generation===observed.serviceId;
  let runtimeComparison;
  if(ready&&services.comparison){
   try{runtimeComparison=await services.comparison(resource.profile,resource.service.health);}catch{}
   current(resource);
   if(resource.service?.generation!==observed.serviceId)fail('managed_compute_service_changed');
  }
  const status=ready?'connected':observed.status==='unknown'?'unknown':resource.preparing?'connecting':
   resource.serviceStatus==='unavailable'||resource.serviceStatus==='configuration_required'?'failed':
   ['idle','failed','unknown','disconnecting','disconnected'].includes(observed.status)?observed.status:'unknown';
  const registrationMismatch=resource.serviceStatus==='configuration_required'&&resource.serviceError==='ssh_service_registration_identity_changed';
  const error=registrationMismatch||resource.serviceError==='ssh_service_desktop_update_available'?resource.serviceError:observed.error||resource.serviceError;
  return {...data,schemaVersion:2,status,operator:'human',workflowReady:ready,serviceActive:observed.serviceActive===true,
   ...phase?{phase}:{},...progress?{progress}:{},...observed.serviceId?{serviceId:observed.serviceId}:{},
   ...observed.attemptId?{attemptId:observed.attemptId}:{},...ready?{health:resource.service.health}:{},
   ...error?{error:safeSshServiceError(error,phase||'preparing_local')}:{},...runtimeComparison?{runtimeComparison}:{}};
 }

 async function inspectServiceUpdate(data){
  const keys=['connectionId','profileId','profileVersion','expectedRuntimeId','bundledRuntimeId'];exact(data,keys,keys);
  if(!/^[a-f0-9]{20}$/.test(data.expectedRuntimeId)||!/^[a-f0-9]{20}$/.test(data.bundledRuntimeId))fail('managed_compute_invalid_request');
  const {expectedRuntimeId,bundledRuntimeId,...ref}=data,resource=resources.get('ssh:'+data.profileId);
  if(!resource||!equal(ref,resourceRef(resource)))fail('managed_compute_resource_unavailable');
  await checkConnection(resource);
  if(resourceWorkspace){
   const workspace=await resourceWorkspace.assertHandoff(ref,()=>current(resource));
   if(resource.workspaceRegistration && resource.workspaceRegistration.workspaceId!==workspace.workspaceId)fail('ssh_workspace_changed');
   resource.workspaceRegistration=workspace;
  }
  const original=resource.service;
  if(resource.preparing||!original||original.canUpdate?.()!==true||[...leases.values()].some(lease=>lease.resource===resource&&busy(lease.scope)))fail('managed_compute_channel_busy');
  const health=await original.verify();current(resource);
  if(health.runtimeId!==expectedRuntimeId)fail('managed_compute_service_changed');
  if(services.comparison){
   const versions=await services.comparison(resource.profile,health);current(resource);
   if(versions.release?.order==='remote_newer')fail('ssh_service_desktop_update_available');
   if(versions.bundledRuntimeId!==bundledRuntimeId||versions.status!=='different')fail('managed_compute_service_changed');
  }
  const snapshot=await observeServiceUpdate({source:health,targetRuntimeId:bundledRuntimeId,
   context:{...data,generation:original.generation,host:health.hostIdentity},
   read:target=>original.forward('GET',target,undefined,false,10000,()=>current(resource)),
   probe:connections.jobInventory&&(()=>connections.jobInventory({...ref,source:{root:health.root,port:health.port,runtimeId:expectedRuntimeId,hostIdentity:health.hostIdentity}},()=>current(resource)))});
  current(resource);
  if(resource.service!==original||original.canUpdate()!==true)fail('managed_compute_service_changed');
  return {resource,original,snapshot};
 }
 async function reviewServiceUpdate(data){
  const {resource,snapshot}=await inspectServiceUpdate(data);
  return upgradeReviews.present(resource.resourceId,snapshot);
 }
 async function updateService(data){
  if(!data||typeof data!=='object')fail('managed_compute_invalid_request');
  const {approvalId,...request}=data;
  const {resource,original,snapshot}=await inspectServiceUpdate(request);
  const updateReview=upgradeReviews.authorize(resource.resourceId,snapshot,approvalId);
  const {expectedRuntimeId,bundledRuntimeId}=request;
  const next=await prepareService(resource,{upgrade:{expectedRuntimeId,bundledRuntimeId,generation:original.generation,updateReview}});
  current(resource);
  if(!next||next===original||next.health?.runtimeId!==bundledRuntimeId)fail(resource.serviceError||'managed_compute_service_changed');
  return desktopView(resource);
 }

 async function projectGrant(scope,resource,{required=false,conversation=false,projectOnly=false,check=()=>{}}={}){
  const expected=resource.service;
  const assertCurrent=()=>{liveScope(scope);current(resource);if(resource.service!==expected)fail('managed_compute_service_changed');};
  assertCurrent();
  if(required&&!expected)failService(resource);
  let observation;
  try{observation=await observeManagedWorkerProject(scope,resource,expected,()=>{assertCurrent();check();},{conversation,projectOnly});}
  catch(error){
   liveScope(scope);current(resource);
   if(resource.service!==expected)failService(resource,'managed_compute_service_changed');
   const code=error?.message,healthLost=healthFailure(code);
   if(healthLost)discardService(resource,expected,error,'project_observation');
   if(!required)return null;
   if(healthLost&&resource.serviceFailure)failService(resource,code);
   throw Object.assign(Error(projectObservationFailure(code)?code:'managed_compute_project_observation_failed'),{
    projectObservationStage:error?.projectObservationStage,projectObservationHttpStatus:error?.projectObservationHttpStatus,
   });
  }
  if(required&&projectOnly&&observation.access==='project_missing'){
   const code='managed_compute_project_missing';
   if(resource.kind==='ssh'&&draftUsedAnotherConnection({
    catalog:selectionCatalog,projectId:scope.projectId,binding:taskSource(scope)?.binding,currentProfileId:resource.profileId,inputRoot:scope.inputRoot,
   }))throw Object.assign(Error(code),{operationNotStarted:true,differentDraftConnection:true});
   fail(code);
  }
  return observation.grant??null;
 }
 const eligibleProject=async(scope,resource,options)=>!!await projectGrant(scope,resource,options);
 function retainedLease(scope,resource){
  const lease=resource.hosting?.leases[hostedLeaseKey(scope)];
  return lease?.projectId===projectOf(scope)?lease:null;
 }
 function grantScopeMatches(scope,grant){
  return grant.taskId===null||grant.taskId===(scope.taskId??null);
 }
 function legacyRenewal(scope,resource){
  if(scope.projectId||!resource.service||resource.hosting?.legacySourceId!==resource.service.id)return false;
  const turn=intent.current(scope),selection=turn?.selection;
  if(!turn?.renewLease||turn.pending||turn.projectId!==null||turn.taskId!==(scope.taskId??null)||
     selection?.projectId!==null||selection.taskId!=null&&selection.taskId!==turn.taskId||turn.retained.length!==1)return false;
  const target=turn.retained[0];
  if(target.resourceId!==resource.resourceId||target.targetFingerprint!==resource.targetFingerprint)return false;
  const original=taskSource(scope);
  if(original&&!originalBindingMatches(original,resource.service.binding))return false;
  const previous=selectionCatalog?.get?.('conversation-compute-history',hostedLeaseKey(scope));
  return previous?.provider===scope.provider&&previous.threadId===scope.threadId&&
   Array.isArray(previous.profileIds)&&previous.profileIds.includes(resource.profileId);
 }
 function conversationLease(scope,resource){
  const lease=leases.get(leaseKey(scope,resource.resourceId));
  return lease?.resource===resource&&lease.projectId===projectOf(scope)&&!lease.releasing?lease:null;
 }
 function terminalPolicyGuard(scope,resource){
  const revision=terminalPolicyRevision(scope,resource);
  const workspaceId=resource.workspaceRegistration?.workspaceId,modeRevision=developerCompute?.revision(workspaceId,scope);
  return ({required=true}={})=>{
   const current=revision===terminalPolicyRevision(scope,resource)&&modeRevision===developerCompute?.revision(workspaceId,scope);
   if(!current&&required)throw Error('managed_compute_project_grant_required');
   return current;
  };
 }
 function developerAccess(scope,resource){
  return !!resource&&resource.kind==='ssh'&&!!terminalAuthorization&&
   developerCompute?.allows(scope,resource.workspaceRegistration?.workspaceId)===true;
 }
 function isDeveloperWorkspace(scope,resourceId){
  const resource=resources.get(resourceId);
  if(!resource||!visible(resource)||!developerAccess(scope,resource))return false;
  liveScope(scope);return true;
 }
 function endDeveloperAccess(workspaceId,affected=()=>true){
  if(!workspaceId)return;
  for(const lease of leases.values()){
   if(!affected(lease.scope))continue;
   if(lease.developerWorkspaceId===workspaceId){void retire(lease,{preserve:true});continue;}
   if(lease.developerServiceWorkspace===workspaceId){lease.service=null;delete lease.developerServiceWorkspace;}
   if(lease.developerCommandWorkspace===workspaceId){lease.command=false;delete lease.developerCommandWorkspace;}
   if(lease.terminal?.developerWorkspaceId===workspaceId)void closeTerminal(lease,lease.terminal);
   removeUnused(lease);
  }
 }
 function requestsRetiredLocal(turn,scope){
  return !allowLocalCompute&&turn&&turn.projectId===projectOf(scope)&&turn.taskId===(scope.taskId??null)&&
   !turn.named.length&&!turn.ambiguous.length&&!turn.answer&&
   ['wsl','本地','local'].some(name=>requestsComputeName(turn.message,name))&&
   !/(?:wsl(?:\/linux)?\s+(?:openssh|ssh|client)|wsl(?:\/linux)?[\s/-]*客户端|wsl[- ](?:backed|based)\s+(?:openssh|ssh))/iu.test(turn.message)&&
   !['ssh','集群','cluster'].some(name=>requestsComputeName(turn.message,name));
 }
 function assertResourceIntent(scope,resource){
  if(requestsRetiredLocal(intent.current(scope),scope))fail('local_compute_retired');
  if(!intent.permitsUse(scope,resource))fail('managed_compute_user_instruction_required');
 }
 async function authorization(scope,resource,action,{choosing=false,acquiring=false}={}){
  liveScope(scope);current(resource);
  if(!choosing)assertResourceIntent(scope,resource);
  const policyCurrent=terminalPolicyGuard(scope,resource);
  const terminal=resource.kind==='ssh'?await authorizeTerminal(scope,resource):false;
  const terminalRequest=shellAccess(action);
  if(terminalRequest&&resource.kind!=='ssh')return null;
  if(action==='command'&&!commandAvailable(resource))return null;
  const retained=!choosing&&retainedLease(scope,resource);
  const lease=conversationLease(scope,resource);
  const currentServiceGrant=resource.service&&retained?.service?.sourceId===resource.service.id?retained.service:null;
  let savedGrant=retained?.[action];
  if(acquiring&&savedGrant?.sourceId&&savedGrant.sourceId!==resource.service?.id)savedGrant=null;
  const priorTerminal=intent.continuesChannel(scope,resource,'terminal');
  const priorCommand=intent.continuesChannel(scope,resource,'command');
  const priorService=intent.continuesChannel(scope,resource,'service');
  const existingInspection=action==='inspect'&&(priorService||priorCommand&&lease?.command||priorTerminal&&!!readyShell(lease));
  const chatAccess=terminal!=='denied'&&(terminalRequest?priorTerminal||action==='command'&&priorCommand:
   existingInspection||!!resource.service&&(!scope.taskId||priorService));
  const canCheckProject=terminalRequest?terminal!=='denied':!!resource.service;
  const projectObservation={required:!choosing&&!!resource.service};
  let authority=null;
  const savedGrants=action==='inspect'?[lease?.command?retained?.command:null,readyShell(lease)?retained?.terminal:null,currentServiceGrant].filter(Boolean):
   savedGrant?[savedGrant]:[];
  if(savedGrants.length){
   const matching=savedGrants.filter(grant=>grantScopeMatches(scope,grant)&&(!grant.sourceId||grant.sourceId===resource.service?.id));
   const independent=matching.find(grant=>grant.authority==='conversation'&&terminal!=='denied'||grant.authority==='desktop-project'&&terminal===true);
   if(independent)authority=independent.authority;
   else if(canCheckProject&&matching.some(grant=>grant.authority==='worker-project')&&await eligibleProject(scope,resource,projectObservation))authority='worker-project';
  }else if(chatAccess||terminal!=='denied'&&legacyRenewal(scope,resource)||terminal===true&&!scope.taskId)authority='conversation';
  else if(terminal===true)authority='desktop-project';
  else if(terminal!=='denied'&&developerAccess(scope,resource))authority='developer';
  else if(canCheckProject&&await eligibleProject(scope,resource,projectObservation))authority='worker-project';
  liveScope(scope);current(resource);
  policyCurrent();
  if(!choosing)assertResourceIntent(scope,resource);
  return authority;
 }
 const allowed=async(...args)=>!!await authorization(...args);

 async function canApproveTerminal(scope,resource,access){
  const guarded=access==='command'?commandAvailable(resource):access==='terminal'&&typeof terminalAuthorization?.input==='function';
  return !!requestTerminalApproval&&guarded&&!!resource.workspaceRegistration&&await authorizeTerminal(scope,resource)!=='denied';
 }

 async function terminalAuthority(scope,resource,access,check,signal){
  const authority=await authorization(scope,resource,access,{acquiring:access==='command'});
  if(authority)return authority;
  if(!await canApproveTerminal(scope,resource,access))fail('managed_compute_project_grant_required');
  check();await checkConnection(resource);check();
  const workspace=resource.workspaceRegistration;
  const approved=await requestTerminalApproval(scope,desktopView(resource),access,{signal});
  check();
  if(signal?.aborted)throw Object.assign(Error('operation_approval_interrupted'),{operationNotStarted:true});
  if(approved!==true)throw Object.assign(Error('operation_declined_by_user'),{operationNotStarted:true});
  const latest=resourceWorkspace.resolveHostedResourceWorkspace(workspace.resourceId,{profileId:resource.profileId,hostIdentity:workspace.hostIdentity});
  if(!latest||latest.workspaceId!==workspace.workspaceId||latest.root!==workspace.root||latest.account!==workspace.account)fail('ssh_workspace_changed');
  intent.recordChatChannel(scope,resource,access,{confirmed:true});
  return 'conversation';
 }

 function rememberChannel(scope,lease,access,authority){
  const {resource}=lease,record=resource.hosting;
  if(!record||authority==='developer'||lease.developerWorkspaceId||
     (access==='terminal'?lease.terminal?.developerWorkspaceId:access==='command'?lease.developerCommandWorkspace:lease.developerServiceWorkspace))return;
  const previous=retainedLease(scope,resource);
  const proof={authority,taskId:previous?.[access]?previous[access].taskId:(scope.taskId??null)};
  if(access==='service')proof.sourceId=lease.service?.id;
  if(access==='terminal')Object.assign(proof,{connectionId:resource.connectionId,channelLeaseId:lease.terminal.id});
  hosting.setLease(record,scope,{...previous,...lease.scope,id:lease.id,projectId:lease.projectId,[access]:proof});
 }
 function clearRetainedChannel(lease,access){
  const {resource,scope}=lease;
  const previous=resource.hosting?.leases[hostedLeaseKey(scope)];
  if(previous?.id!==lease.id)return;
  const next={...previous};delete next[access];
  hosting.setLease(resource.hosting,scope,next);
 }

 async function availableChoices(scope,kind,access){
  const excluded=new Set(intent.current(scope)?.excluded.map(item=>item.resourceId));
  const tested=await Promise.all([...resources.values()].filter(resource=>(!kind||resource.kind===kind)&&visible(resource)&&!excluded.has(resource.resourceId)).map(async resource=>{
   const requested=access??defaultAccess(resource);
   if(requested==='service'&&!resource.service||shellAccess(requested)&&resource.kind!=='ssh'||requested==='command'&&!commandAvailable(resource))return null;
   try{return await allowed(scope,resource,requested,{choosing:true})||await canApproveTerminal(scope,resource,requested)?resource:null;}
   catch(error){if(error.message==='managed_compute_context_changed')throw error;return null;}
  }));
  liveScope(scope);
  return tested.filter(resource=>resource&&resources.get(resource.resourceId)===resource);
 }

 const aliasEntry=(alias,scope)=>aliases?.read(alias,()=>{try{liveScope(scope);return true;}catch{return false;}})??null;
 function findResource(args,alias,saved){
  const rows=[...resources.values()];
  if(args.resourceId!==undefined)return resources.get(args.resourceId);
  if(args.profileId!==undefined)return rows.find(row=>row.profileId===args.profileId);
  if(saved)return rows.find(row=>row.profileId===saved.profileId&&row.targetFingerprint===saved.targetFingerprint);
  const matches=rows.filter(row=>normalizeComputeAlias(row.name)===alias);
  return matches.length===1?matches[0]:undefined;
 }
 function groupMatch(turn,group,resource){
  for(const alias of group)if(requestsComputeName(turn.message,alias)&&genericComputeKind(alias)===resource.kind)return alias;
  return null;
 }
 function offeredChoices(proposal,eligible){
  return proposal.candidates.filter(option=>eligible.some(resource=>option.resourceId===resource.resourceId&&option.targetFingerprint===resource.targetFingerprint)).map(candidate);
 }
 function selectedTarget(resource,access){
  return {choice:{status:'target_selected',resource:candidate(resource),retry:{resource_id:resource.resourceId,...access?{access}:{}}}};
 }
 function proposedTarget(turn,proposal,eligible,access){
  if(turn.answer)return selectedTarget(turn.answer.choice,access);
  const candidates=offeredChoices(proposal,eligible);
  if(!candidates.length)fail('managed_compute_no_eligible_resource');
  return {choice:{status:'choice_required',...proposal.alias?{alias:proposal.alias}:{},candidates}};
 }
 async function choose(scope,args,access){
  const alias=args.alias===undefined?null:normalizeComputeAlias(args.alias);
  if(args.alias!==undefined&&!alias)fail('managed_compute_invalid_request');
  const saved=alias&&!genericComputeKind(alias)?aliasEntry(alias,scope):null;
  let resource=findResource(args,alias,saved);
  // Previously acquired exact leases survive later turns and navigation.
  const retained=resource&&retainedLease(scope,resource)?.[access??defaultAccess(resource)];
  const held=resource&&(hasLease(conversationLease(scope,resource))||retained&&grantScopeMatches(scope,retained));
  const turn=intent.current(scope);
  if(!allowLocalCompute&&(args.resourceId?.startsWith('wsl:')||genericComputeKind(alias)==='wsl'||requestsRetiredLocal(turn,scope)))fail('local_compute_retired');
  if(!turn&&held)return {resource};
  intent.assertTurn(scope,turn);
  if(turn.projectId!==projectOf(scope)||(scope.taskId??null)!==turn.taskId)fail('managed_compute_context_changed');
  if(turn.excluded.some(item=>item.resourceId===resource?.resourceId))fail('managed_compute_user_instruction_required');
  const answer=turn.answer;
  if(answer){
   const chosen=resources.get(answer.choice.resourceId);
   if(!chosen||chosen.targetFingerprint!==answer.choice.targetFingerprint)fail('managed_compute_choice_changed');
   if(resource===chosen||alias&&alias===answer.proposal.alias)return {resource:chosen,turn,answer};
   return selectedTarget(chosen,access);
  }
  if(turn.pending){
   const choices=await availableChoices(scope,undefined,access);
   intent.assertTurn(scope,turn);
   return proposedTarget(turn,turn.pending,choices,access);
  }
  const named=turn.named.length?turn.named:turn.retained;
  if(named.length||turn.ambiguous.length){
   const matching=named.find(item=>item.resourceId===resource?.resourceId);
   if(matching){
    if(matching.targetFingerprint!==resource.targetFingerprint)fail('managed_compute_choice_changed');
    return {resource,turn};
   }
   const choices=await availableChoices(scope,undefined,access);
   intent.assertTurn(scope,turn);
   if(turn.answer)return selectedTarget(turn.answer.choice,access);
   const offered=offeredChoices({candidates:[...named,...turn.ambiguous]},choices);
   if(!offered.length)fail('managed_compute_choice_changed');
   if(named.length===1&&!turn.ambiguous.length){
    return selectedTarget(offered[0],access);
   }
   return {choice:{status:'choice_required',candidates:offered}};
  }
  if(held)return {resource};
  if((args.resourceId||args.profileId)&&developerAccess(scope,resource))return {resource,turn};
  const direct=alias??normalizeComputeAlias(resource?.name);
  if(saved&&resource&&direct&&namesInChat(turn.message,direct))return {resource,turn};
  if(!alias&&resource&&aliases){
   const currentScope=()=>{try{liveScope(scope);return true;}catch{return false;}};
   for(const known of aliases.list(currentScope)){
    if(!namesInChat(turn.message,known))continue;
    const link=aliasEntry(known,scope);
    if(link?.profileId===resource.profileId&&link.targetFingerprint===resource.targetFingerprint)return {resource,turn};
   }
  }
  const genericAlias=(alias&&genericComputeKind(alias)?alias:null)||resource&&groupMatch(turn,['集群','ssh','cluster','本地','wsl','local'],resource);
  const requested=genericAlias||alias;
  if(!requested||!(genericComputeKind(requested)?requestsComputeName(turn.message,requested):namesInChat(turn.message,requested))){
   if(!canAskForResource(turn.message,turn.discovered,{offerResourcePicker}))fail('managed_compute_user_instruction_required');
   const alternatives=await availableChoices(scope,resource?.kind,access);
   intent.assertTurn(scope,turn);
   if(!alternatives.length)fail('managed_compute_no_eligible_resource');
   const proposal=intent.propose(scope,turn,{alias:null,save:false,candidates:alternatives.map(row=>({...candidate(row),targetFingerprint:row.targetFingerprint}))});
   return proposedTarget(turn,proposal,alternatives,access);
  }
  const kind=genericComputeKind(requested);
  // A known alias is never interpreted as a different running connection when
  // its original profile is merely offline.
  if(saved&&!resource&&![...resources.values()].some(row=>row.profileId===saved.profileId))fail('managed_compute_resource_unavailable');
  const choices=await availableChoices(scope,kind,access);
  intent.assertTurn(scope,turn);
  if(turn.pending)return proposedTarget(turn,turn.pending,choices,access);
  if(kind&&choices.length===1&&(!resource||choices[0]===resource))return {resource:choices[0],turn};
  if(!choices.length)fail('managed_compute_no_eligible_resource');
  const proposal=intent.propose(scope,turn,{alias:requested,previous:saved,save:!kind&&!!alias,
   candidates:choices.map(row=>({...candidate(row),targetFingerprint:row.targetFingerprint}))});
  return proposedTarget(turn,proposal,choices,access);
 }

 function assertLease(scope,lease){
  liveScope(scope);current(lease.resource);
  if(lease.releasing||leases.get(lease.key)!==lease||!equal(lease.scope,ownerOf(scope))||lease.projectId!==projectOf(scope))fail('managed_compute_resource_lease_required');
  if(lease.developerWorkspaceId&&!developerAccess(scope,lease.resource))fail('managed_compute_project_grant_required');
 }
 const shellRef=(lease,terminal)=>({...resourceRef(lease.resource),leaseId:terminal.id,scope:lease.scope});
 const shellView=(lease,shell)=>({sessionId:shell.sessionId,resourceId:lease.resource.resourceId,name:lease.resource.name,kind:'ssh',alive:true});
 const acquired=(lease,access,reused)=>({status:'acquired',resource:view(lease.resource),access,reused,
  ...access==='terminal'?{terminal:shellView(lease,readyShell(lease))}:{}});

 function removeUnused(lease){
  if(!lease.service&&!lease.terminal&&!lease.command&&leases.get(lease.key)===lease)leases.delete(lease.key);
 }
 function closeTerminal(lease,terminal,{retry=false}={}){
  if(terminal.closing&&!(retry&&terminal.closeUnknown))return terminal.closing;
  terminal.closeUnknown=false;
  const operation=Promise.resolve().then(async()=>{
   try{
    if(terminal.dispatched){
     const receipt=await connections.managedShell('close',shellRef(lease,terminal));
     if(receipt?.closed!==true)fail('terminal_unavailable');
    }
   }catch(error){
    if(error.message!=='terminal_session_exited'){terminal.closeUnknown=true;changed();return false;}
   }
   if(lease.terminal===terminal)lease.terminal=null;
   removeUnused(lease);changed();return true;
  });
  terminal.closing=operation;
  changed();return operation;
 }
 function retire(lease,{preserve=false}={}){
  if(!preserve){
   const {resource,scope}=lease;
   if(resource.hosting?.leases[hostedLeaseKey(scope)]?.id===lease.id)hosting.setLease(resource.hosting,scope,null);
  }
  if(lease.releasing&&!lease.releaseUnknown)return lease.releasing;
  cancelAcquisitions(lease.scope,lease.resource.resourceId);
  lease.releaseUnknown=false;
  const closing=Promise.resolve().then(async()=>{
   const closed=!lease.terminal||await closeTerminal(lease,lease.terminal,{retry:true});
   if(closed&&leases.get(lease.key)===lease)leases.delete(lease.key);
   lease.releaseUnknown=!closed;
   changed();return closed;
  });
  lease.releasing=closing;
  changed();return closing;
 }
 function cancelAcquisitions(scope,resourceId){
  for(const request of pendingAcquisitions){
   if(request.scope.provider!==scope.provider||request.scope.threadId!==scope.threadId)continue;
   if(resourceId===undefined)request.forgotten=true;
   else request.cancelled.add(resourceId);
  }
 }

 async function verifiedService(scope,resource,check,{acquiring=false}={}){
  const service=resource.service;
  if(!service)failService(resource);
  const policyCurrent=terminalPolicyGuard(scope,resource);
  const fresh=()=>{check();policyCurrent();if(resource.service!==service)fail('managed_compute_service_changed');};
  fresh();
  if(!await allowed(scope,resource,'service',{acquiring}))fail('managed_compute_project_grant_required');
  fresh();
  try{await service.verify();}catch(error){
   if(!(resource.kind==='ssh'&&error.message==='ssh_control_timeout')){
    discardService(resource,service,error,'health_check');
    if(resource.serviceFailure)failService(resource);
   }
   throw error;
  }
  fresh();
  const authority=await authorization(scope,resource,'service',{acquiring});
  if(!authority)fail('managed_compute_project_grant_required');
  fresh();return {service,authority};
 }
 function rememberSelection(scope,lease,answer,check){
  if(answer?.proposal.save&&aliases)aliases.remember(answer.proposal.alias,lease.resource,answer.proposal.previous,()=>{
   try{assertLease(scope,lease);check();return true;}catch{return false;}
  });
  check();if(!developerAccess(scope,lease.resource))intent.acquired(scope,lease.resource);
 }
 function createLease(scope,resource,id=uuid()){
  const key=leaseKey(scope,resource.resourceId);
   const lease={id,key,scope:ownerOf(scope),projectId:projectOf(scope),resource,touchedAt:now(),service:null,terminal:null,command:false,releasing:null};
  leases.set(key,lease);return lease;
 }
 function startTerminal(scope,lease,answer,check,{restore=false}={}){
  const terminal={id:uuid(),shell:null,opening:null,closing:null,dispatched:false,closeUnknown:false};
  if(!restore&&developerAccess(scope,lease.resource)&&!retainedLease(scope,lease.resource)?.terminal)terminal.developerWorkspaceId=lease.resource.workspaceRegistration.workspaceId;
  lease.terminal=terminal;
  const fresh=()=>{
   assertLease(scope,lease);check();
   if(terminal.closing||lease.terminal!==terminal)fail('managed_compute_resource_lease_changed');
  };
  terminal.opening=Promise.resolve().then(async()=>{
   try{
    fresh();
    const remembered=retainedLease(scope,lease.resource)?.terminal;
    let state;
    if(remembered?.connectionId===lease.resource.connectionId){
     const original={...terminal,id:remembered.channelLeaseId};
     try{state=await connections.managedShell('state',shellRef(lease,original));}
     catch(error){if(error.message!=='terminal_session_exited')throw error;}
     if(state?.alive){terminal.id=original.id;terminal.dispatched=true;}
    }
    fresh();
    if(!state?.alive){
     terminal.dispatched=true;
     state=await connections.managedShell('open',shellRef(lease,terminal));
    }
    if(state?.alive!==true)fail('terminal_session_exited');
    fresh();
    const authority=await authorization(scope,lease.resource,'terminal');
    if(!authority)fail('managed_compute_project_grant_required');
    fresh();
    if(!restore)rememberSelection(scope,lease,answer,check);
    rememberChannel(scope,lease,'terminal',authority);
    terminal.shell=state;lease.touchedAt=now();
    if(!restore&&!terminal.developerWorkspaceId)onAcquired(scope,{...view(lease.resource),workspaceRegistration:lease.resource.workspaceRegistration});
   }catch(error){
    const closed=await closeTerminal(lease,terminal);
    if(terminal.dispatched&&terminalFailureCodes.has(error.message))throw Object.assign(Error(error.message),{terminalCleanup:closed?'confirmed':'unconfirmed'});
    throw error;
   }
   finally{terminal.opening=null;changed();}
  });
  changed();return terminal.opening;
 }

 function recoverLeases(resource){
  if(!resource.pendingRecovery||resource.recovering)return resource.recovering;
  const record=resource.hosting;
  const recovery=Promise.resolve().then(async()=>{
   if(!saved(resource)||hosting.get(record.profileId)!==record)return;
   const restore=async row=>{
    const owner=restoreOwner?.(row);
    if(!owner||!equal(ownerOf(owner),ownerOf(row))||projectOf(owner)!==row.projectId)return;
    const expected=access=>row[access]&&grantScopeMatches(owner,row[access]);
    if(!expected('terminal')&&!expected('service')&&!expected('command'))return;
    const check=()=>{
     current(resource);
     const retained=record.leases[hostedLeaseKey(row)];
     if(hosting.get(record.profileId)!==record||retained?.id!==row.id||retained.projectId!==row.projectId||
        ['terminal','service','command'].some(access=>row[access]&&(row[access].authority!==retained[access]?.authority||
         row[access].taskId!==retained[access]?.taskId||row[access].sourceId!==retained[access]?.sourceId))||
        !equal(restoreOwner?.(row),owner))fail('managed_compute_context_changed');
     const active=resourceWorkspace.resolveHostedResourceWorkspace?.(record.workspace.resourceId,
      {profileId:record.profileId,hostIdentity:record.workspace.hostIdentity});
     if(resourceWorkspace.resolveHostedResourceWorkspace&&(!active||!sameHostedTarget(record,{...resource,workspaceRegistration:active})))fail('ssh_workspace_changed');
    };
    const scope={...owner,checkCurrent:()=>{try{check();return true;}catch{return false;}}};
    const channels=async(access,use)=>{
     if(!expected(access))return;
     check();
     const key=leaseKey(scope,resource.resourceId),previous=leases.get(key);
     if(previous&&(previous.id!==row.id||previous.resource!==resource||previous.releasing))return;
     await use(previous,()=>leases.get(key)??createLease(scope,resource,row.id));
    };
    await Promise.allSettled([
     channels('command',async(previous,allocate)=>{
      if(previous?.command||!await allowed(scope,resource,'command'))return;
      check();
      const lease=allocate();
      assertLease(scope,lease);lease.command=true;lease.touchedAt=now();changed();
     }),
     channels('terminal',async(previous,allocate)=>{
      if(previous?.terminal||!await allowed(scope,resource,'terminal'))return;
      check();
      const lease=leases.get(leaseKey(scope,resource.resourceId));
      if(lease?.terminal||count(resource)>=MANAGED_SSH_SHELL_CAPACITY)return;
      await startTerminal(scope,allocate(),null,check,{restore:true});
     }),
     channels('service',async(previous,allocate)=>{
      if(previous?.service===resource.service||!resource.service)return;
      const {service}=await verifiedService(scope,resource,check);
      check();
      const lease=allocate();
      assertLease(scope,lease);lease.service=service;lease.touchedAt=now();changed();
     }),
    ]);
   };
   await Promise.allSettled(Object.values(record.leases).map(restore));
   const pending=Object.values(record.leases).some(row=>{
    const lease=leases.get(leaseKey(row,resource.resourceId));
    return row.command&&!lease?.command||row.terminal&&!readyShell(lease)||row.service&&(!lease?.service||lease.service!==resource.service);
   });
   resource.pendingRecovery=pending;
  }).finally(()=>{if(resource.recovering===recovery)resource.recovering=null;});
  resource.recovering=recovery;
  return recovery;
 }

 async function terminalUnavailable(scope,resource,key,error,check){
  if(!terminalFailureCodes.has(error.message))throw error;
  check();
  let service;
  try{({service}=await verifiedService(scope,resource,check));}catch{/* The PTY outcome is independent of worker availability. */}
  check();
  const lease=leases.get(key);
  const unresolved=error.terminalCleanup==='unconfirmed'||lease?.terminal?.closeUnknown||lease?.terminal?.observationUnknown;
  const serviceReady=service&&resource.service===service;
  if(!serviceReady&&!error.terminalCleanup&&!unresolved)throw error;
  const leaseStatus=unresolved?'unknown':lease?.service&&lease.service===resource.service?'service_retained':'none';
  return {status:'terminal_unavailable',code:error.message,leaseStatus,resource:view(resource),
   ...serviceReady?{retry:{resource_id:resource.resourceId,access:'service'}}:{}};
 }

 async function acquire(scope,args,{signal}={}){
  exact(args,['resourceId','profileId','alias','access']);
  if(args.alias===undefined&&args.resourceId===undefined&&args.profileId===undefined||
     args.resourceId!==undefined&&(typeof args.resourceId!=='string'||! /^(?:ssh|wsl):[A-Za-z0-9_-]{1,100}$/.test(args.resourceId))||
      args.profileId!==undefined&&!id(args.profileId)||args.access!==undefined&&!['command','terminal','service'].includes(args.access))fail('managed_compute_invalid_request');
  liveScope(scope);
  const request={scope:ownerOf(scope),cancelled:new Set(),forgotten:false};
  pendingAcquisitions.add(request);
  try{
   const selector=args.alias!==undefined?{alias:args.alias}:args.resourceId!==undefined?{resourceId:args.resourceId}:{profileId:args.profileId};
   const selection=await choose(scope,selector,args.access);
   if(selection.choice)return selection.choice;
   const {resource,turn,answer}=selection,key=leaseKey(scope,resource.resourceId);
   if(args.resourceId!==undefined&&args.resourceId!==resource.resourceId||args.profileId!==undefined&&args.profileId!==resource.profileId)fail('managed_compute_invalid_request');
   const check=()=>{
    liveScope(scope);current(resource);
    if(signal?.aborted)throw Object.assign(Error('operation_approval_interrupted'),{operationNotStarted:true});
    if(turn)intent.assertTurn(scope,turn);
    if(request.forgotten||request.cancelled.has(resource.resourceId))fail('managed_compute_resource_lease_changed');
   };
   const selectedLease=()=>{
    const lease=leases.get(key);
    if(lease&&lease.projectId!==projectOf(scope))fail('managed_compute_resource_project_changed');
    if(lease&&(lease.resource!==resource||lease.releasing))fail('managed_compute_resource_lease_changed');
    return lease;
   };
   const openLease=()=>{
    const previous=retainedLease(scope,resource);
    const lease=createLease(scope,resource,previous?.id);
    if(!previous&&developerAccess(scope,resource))lease.developerWorkspaceId=resource.workspaceRegistration.workspaceId;
    return lease;
   };
    const access=args.access??defaultAccess(resource);
   check();
   selectedLease();
   if(access==='service'){
    const {service,authority}=await verifiedService(scope,resource,check,{acquiring:true});
    check();if(resource.service!==service)fail('managed_compute_service_changed');
    const lease=selectedLease()??openLease(),reused=lease.service===service;
    try{rememberSelection(scope,lease,answer,check);if(!developerAccess(scope,resource))intent.recordChatChannel(scope,resource,'service');}catch(error){removeUnused(lease);throw error;}
    if(!reused&&developerAccess(scope,resource)&&!retainedLease(scope,resource)?.service)lease.developerServiceWorkspace=resource.workspaceRegistration.workspaceId;
    const previous=lease.service;
    lease.service=service;
    try{rememberChannel(scope,lease,'service',authority);}catch(error){lease.service=previous;removeUnused(lease);throw error;}
    lease.touchedAt=now();
    if(!reused){if(!lease.developerServiceWorkspace)onAcquired(scope,{...view(resource),workspaceRegistration:resource.workspaceRegistration});changed();}
    return acquired(lease,access,reused);
   }
    if(access==='command'){
     if(!commandAvailable(resource))fail('managed_compute_command_not_supported');
     const policyCurrent=terminalPolicyGuard(scope,resource);
     const fresh=()=>{check();policyCurrent();};
     const authority=await terminalAuthority(scope,resource,'command',fresh,signal);
     check();await checkConnection(resource);check();policyCurrent();
     const lease=selectedLease()??openLease(),reused=lease.command;
     try{
      if(!reused&&authority==='developer')lease.developerCommandWorkspace=resource.workspaceRegistration.workspaceId;
      rememberSelection(scope,lease,answer,check);
      if(!developerAccess(scope,resource))intent.recordChatChannel(scope,resource,'command');
      lease.command=true;
      rememberChannel(scope,lease,access,authority);
     }catch(error){lease.command=reused;if(!reused)delete lease.developerCommandWorkspace;removeUnused(lease);throw error;}
     lease.touchedAt=now();
     if(!reused){if(!lease.developerCommandWorkspace)onAcquired(scope,{...view(resource),workspaceRegistration:resource.workspaceRegistration});changed();}
     return acquired(lease,access,reused);
    }
   try{
    if(resource.kind!=='ssh')fail('managed_compute_terminal_not_supported');
   const policyCurrent=terminalPolicyGuard(scope,resource);
   const fresh=()=>{check();policyCurrent();};
    await terminalAuthority(scope,resource,'terminal',fresh,signal);
    fresh();await checkConnection(resource);fresh();
    // Keep the verified target and requested capability across a mode change.
    // The shell still has to return its own independent ready receipt.
    if(!developerAccess(scope,resource))intent.recordChatChannel(scope,resource,'terminal');
    let lease=selectedLease();
    let terminal=lease?.terminal;
    if(terminal?.opening){
     try{await terminal.opening;}
     catch(error){
      fresh();
      if(!['managed_compute_context_changed','managed_compute_turn_changed'].includes(error.message)||terminal.closeUnknown||selectedLease()?.terminal)throw error;
      // This is a new request under the current scope. The stale channel has
      // a confirmed close, so a fresh opening cannot duplicate it.
      lease=selectedLease();terminal=lease?.terminal;
     }
    }
    if(terminal){
     const closedTerminal=()=>Object.assign(Error('terminal_session_exited'),{terminalCleanup:terminal.closeUnknown?'unconfirmed':'confirmed'});
     if(terminal.closing){await terminal.closing;throw closedTerminal();}
     if(!await verifyShell(lease,scope))throw closedTerminal();
     assertLease(scope,lease);fresh();
     if(lease.terminal!==terminal||!readyShell(lease))throw closedTerminal();
     lease.touchedAt=now();return acquired(lease,access,true);
    }
    if(count(resource)>=MANAGED_SSH_SHELL_CAPACITY)throw Object.assign(Error('terminal_session_limit'),{operationNotStarted:true});
    lease??=openLease();
    await startTerminal(scope,lease,answer,fresh);
    assertLease(scope,lease);fresh();
    if(!readyShell(lease))fail('terminal_session_exited');
    return acquired(lease,access,false);
   }catch(error){return await terminalUnavailable(scope,resource,key,error,check);}
  }finally{pendingAcquisitions.delete(request);}
 }

 async function release(scope,args){
  exact(args,['resourceId'],['resourceId']);liveScope(scope);
  if(typeof args.resourceId!=='string')fail('managed_compute_invalid_request');
  const lease=leases.get(leaseKey(scope,args.resourceId));
  if(lease&&lease.projectId!==projectOf(scope))fail('managed_compute_resource_lease_required');
  cancelAcquisitions(scope,args.resourceId);
  intent.releaseChannel(scope,args.resourceId);
  if(!lease){
   const record=args.resourceId.startsWith('ssh:')&&hosting.get(args.resourceId.slice(4));
   const retained=record?.leases[hostedLeaseKey(scope)];
   if(!retained)return {status:'not_acquired',resourceId:args.resourceId};
   if(retained.projectId!==projectOf(scope))fail('managed_compute_resource_lease_required');
   const closed=await releaseRetained(record,retained);
   liveScope(scope);
   return {status:closed?'released':'unconfirmed',resourceId:args.resourceId,terminalClosed:closed};
  }
  const closed=await retire(lease);liveScope(scope);
  return {status:closed?'released':'unconfirmed',resourceId:args.resourceId,terminalClosed:closed};
 }

 async function releaseRetained(record,row){
  hosting.setLease(record,row,null);changed();
  if(!row.terminal)return true;
  const {connectionId,channelLeaseId}=row.terminal;
  try{
   const receipt=await connections.managedShell('close',{...resourceRef(record),connectionId,leaseId:channelLeaseId,scope:ownerOf(row)});
   return receipt?.closed===true;
  }catch(error){return ['terminal_session_exited','ssh_connection_not_found'].includes(error.message);}
 }

 async function verifyShell(lease,scope){
  assertLease(scope,lease);
  const terminal=lease.terminal,shell=terminal?.shell;
  if(!shell||terminal.closing)return false;
  try{
   const state=await connections.managedShell('state',shellRef(lease,terminal));
   assertLease(scope,lease);
   if(lease.terminal===terminal&&!terminal.closing&&state?.alive===true&&state.expiresAt>now()&&state.sessionId===shell.sessionId&&state.ownerEpoch===shell.ownerEpoch){
    if(terminal.observationUnknown){terminal.observationUnknown=false;changed();}
    return true;
   }
  }catch(error){
   if(!terminalGone(error.message)){
    if(terminalFailureCodes.has(error.message)&&lease.terminal===terminal&&!terminal.closing){terminal.observationUnknown=true;changed();}
    throw error;
   }
  }
  if(lease.terminal===terminal)await closeTerminal(lease,terminal);
  return false;
 }

 async function resolveLease(scope,resourceId,action='service',operation={}){
  liveScope(scope);
  const rows=[...leases.values()].filter(lease=>equal(lease.scope,ownerOf(scope))&&lease.projectId===projectOf(scope)&&
   (hasLease(lease)||!shellAccess(action)&&lease.service&&lease.resource.serviceFailure&&saved(lease.resource))&&
   (!resourceId||lease.resource.resourceId===resourceId));
  if(rows.length!==1)fail(rows.length?'managed_compute_resource_choice_required':'managed_compute_resource_lease_required');
  const lease=rows[0];
  assertLease(scope,lease);
  const policyCurrent=terminalPolicyGuard(scope,lease.resource);
  assertResourceIntent(scope,lease.resource);
  if(action==='skill')action=lease.command?'command':readyShell(lease)?'terminal':'inspect';
  const developerWorkspace=action==='terminal'?lease.terminal?.developerWorkspaceId:action==='command'?lease.developerCommandWorkspace:lease.developerServiceWorkspace;
  if(developerWorkspace&&!developerAccess(scope,lease.resource))fail('managed_compute_project_grant_required');
  const service=lease.resource.service;
  if(action==='terminal'&&!readyShell(lease))fail('managed_compute_resource_lease_required');
  if(action==='command'&&!lease.command)fail('managed_compute_resource_lease_required');
  if(!shellAccess(action)&&lease.service&&lease.service!==service){
   if(action!=='inspect'||service||!hasLease(lease))failService(lease.resource,'managed_compute_service_changed');
  }
  let grant;
  if(action==='service'){
   const check=()=>{assertLease(scope,lease);policyCurrent();};
   let sessionTarget=operation.newExecution===true&&!!service&&lease.service===service;
   if(sessionTarget&&scope.taskId&&scope.projectId)
    await projectGrant(scope,lease.resource,{required:true,projectOnly:true,check});
   if(!await allowed(scope,lease.resource,'service'))fail('managed_compute_project_grant_required');
   if(lease.service===service&&service&&scope.projectId){
    if(operation.runId)sessionTarget=!!runProject(scope,{sourceId:operation.sourceId||service.id,runId:operation.runId,
     kind:lease.resource.kind==='ssh'?'cluster-run':'run',resourceId:lease.resource.resourceId,readStatus:operation.readStatus===true})?.startsWith('workflow-scope-');
    if(!sessionTarget&&operation.targetId&&operation.clusterId){
     const reply=await anchored(lease.resource,service,'POST','/api/cluster/profile',{cluster_id:operation.clusterId},false,10000,check);
     check();const profile=reply.data;
     sessionTarget=reply.status===200&&profile?.id===operation.clusterId&&profile.transport_kind==='ssh-service-local'&&
      equal(profile.service_binding,{root:service.binding.root,...service.binding.hostIdentity})&&
      profile.queue_targets?.some(row=>row.id===operation.targetId&&row.enabled&&row.usage_class==='paid');
    }
   }
   grant=await projectGrant(sessionTarget?{...scope,projectId:null}:scope,lease.resource,{required:true,conversation:!!service&&lease.service===service,check});
   if(lease.resource.service!==service)fail('managed_compute_service_changed');
   if(!grant&&!scope.projectId&&lease.service!==service)fail('managed_compute_resource_lease_required');
   if(!grant)fail('managed_compute_project_grant_required');
  }else if(!await allowed(scope,lease.resource,action))fail('managed_compute_project_grant_required');
  assertLease(scope,lease);policyCurrent();lease.touchedAt=now();
  return {lease,service,grant,policyCurrent};
 }

 async function runCommand(scope,args){
  exact(args,['resource_id','request_id','command'],['resource_id','request_id','command']);
  const {resource_id:resourceId,request_id:requestId,command}=args;
  if(typeof resourceId!=='string'||!/^ssh:[A-Za-z0-9_-]{1,100}$/.test(resourceId)||!id(requestId)||
     typeof command!=='string'||!command.trim()||Buffer.byteLength(command)>8192||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(command))fail('managed_compute_invalid_request');
  const {lease,policyCurrent}=await resolveLease(scope,resourceId,'command');
  const {resource}=lease;
  const check=()=>{
   assertLease(scope,lease);assertResourceIntent(scope,resource);policyCurrent();
   if(!lease.command)fail('managed_compute_resource_lease_changed');
  };
  check();
  return terminalAuthorization.execute({scope,ref:{...resourceRef(resource),resourceId,resourceName:resource.name},leaseId:lease.id,
   requestId,command:command.replaceAll('\r\n','\n').replaceAll('\r','\n'),assertCurrent:check,verifyConnection:()=>checkConnection(resource)});
 }

 async function resolveSkillLibrary(scope,resourceId){
  if(typeof resourceId!=='string'||!resourceId.startsWith('ssh:'))fail('managed_compute_invalid_request');
  const {lease}=await resolveLease(scope,resourceId,'skill');
  const {resource}=lease,original=resource.workspaceRegistration;
  if(!original||!resourceWorkspace)fail('ssh_workspace_confirmation_required');
  const check=()=>{
   assertLease(scope,lease);
   const registration=resourceWorkspace.resolveHostedResourceWorkspace(original.resourceId,
    {profileId:resource.profileId,hostIdentity:original.hostIdentity});
   if(!registration||registration.account!==original.account)fail('ssh_workspace_changed');
   return registration;
  };
  await checkConnection(resource);
  return {registration:check(),check};
 }

 async function callTerminalTool(name,args,scope){
  liveScope(scope);
  if(name==='list_compute_terminals'){
   exact(args,[]);
   const owns=lease=>!lease.releasing&&leases.get(lease.key)===lease&&equal(lease.scope,ownerOf(scope))&&
    lease.projectId===projectOf(scope)&&saved(lease.resource)&&intent.permitsUse(scope,lease.resource)&&
    (!lease.developerWorkspaceId||developerAccess(scope,lease.resource));
   const observed=[];
   for(const lease of [...leases.values()]){
    const shell=lease.terminal?.shell;
    if(!shell||!owns(lease))continue;
    const policyCurrent=terminalPolicyGuard(scope,lease.resource);
    if(await allowed(scope,lease.resource,'terminal')&&await verifyShell(lease,scope))observed.push({lease,shell,policyCurrent});
   }
   // A later channel's observation can outlive the authority for an earlier one.
   liveScope(scope);
   const sessions=observed.filter(({lease,shell,policyCurrent})=>
    owns(lease)&&readyShell(lease)===shell&&policyCurrent({required:false})
   ).map(({lease,shell})=>shellView(lease,shell));
   return {sessions};
  }
  if(!['read_compute_terminal','write_compute_terminal'].includes(name))fail('managed_compute_invalid_request');
  const reading=name==='read_compute_terminal';
  exact(args,reading?['session_id','cursor','max_bytes']:['session_id','request_id','action','data'],['session_id']);
  const input=reading?null:terminalToolInput(args);
  if(!id(args.session_id)||reading&&(args.cursor!==undefined&&(!Number.isSafeInteger(args.cursor)||args.cursor<0)||args.max_bytes!==undefined&&(!Number.isInteger(args.max_bytes)||args.max_bytes<1||args.max_bytes>65536)))fail('managed_compute_invalid_request');
  const own=[...leases.values()].find(lease=>readyShell(lease)?.sessionId===args.session_id&&equal(lease.scope,ownerOf(scope)));
  if(!own)fail('managed_compute_resource_lease_required');
  const {lease,policyCurrent}=await resolveLease(scope,own.resource.resourceId,'terminal');
  const terminal=lease.terminal,shell=readyShell(lease);
  if(lease!==own||shell?.sessionId!==args.session_id)fail('managed_compute_resource_lease_changed');
  const ref={...shellRef(lease,terminal),sessionId:shell.sessionId,ownerEpoch:shell.ownerEpoch};
  const check=()=>{
   assertLease(scope,lease);
   assertResourceIntent(scope,lease.resource);
   if(lease.terminal!==terminal||readyShell(lease)!==shell)fail('managed_compute_resource_lease_changed');
   policyCurrent();
  };
  const maxBytes=Math.max(16384,args.max_bytes??65536);
  try{
   if(!reading&&terminalAuthorization){
    if(!await verifyShell(lease,scope))fail('managed_compute_resource_lease_changed');
    check();
    return await terminalAuthorization.input({scope,ref:{...resourceRef(lease.resource),resourceName:lease.resource.name},input,
     sessionId:shell.sessionId,ownerEpoch:shell.ownerEpoch,assertCurrent:check});
   }
   const result=reading?await connections.managedShell('read',{...ref,...args.cursor!==undefined?{cursor:args.cursor}:{},maxBytes}):await connections.managedShell('input',{...ref,...input});
   check();
   if(reading){
    if(!await allowed(scope,lease.resource,'terminal'))fail('managed_compute_project_grant_required');
    check();
   }
   return reading?{session_id:ref.sessionId,output:result.output,cursor:result.cursor,dropped:result.dropped,effective_max_bytes:maxBytes}:result;
  }catch(error){if(terminalGone(error.message)&&lease.terminal===terminal)void closeTerminal(lease,terminal);throw error;}
 }

 function consoleEntries(){
  const channels=[...leases.values()].map(lease=>{
   const terminal=lease.terminal,shell=readyShell(lease),serviceOnly=!!lease.service&&!shell;
   const terminalStatus=!terminal||shell?null:terminal.shell?.expiresAt<=now()?'lost':terminal.closeUnknown||terminal.observationUnknown?'unknown':terminal.closing?'releasing':'preparing';
   const status=lease.releaseUnknown?'unknown':lease.releasing?'releasing':lease.resource.unconfirmed?'unknown':shell||lease.service||lease.command?'assigned':terminalStatus??'preparing';
   return {leaseId:lease.id,...lease.scope,projectId:lease.projectId,...desktopView(lease.resource),sessionId:shell?.sessionId??null,
    serviceOnly,serviceContext:!!lease.service,commandContext:lease.command,serviceGeneration:lease.service?.generation??null,terminalStatus:serviceOnly||lease.command?terminalStatus:null,status,busy:busy(lease.scope),
    expired:!lease.command&&!serviceOnly&&!!terminal?.shell&&terminal.shell.expiresAt<=now()};
  });
  const entries=[...resources.values()].filter(resource=>{try{current(resource,{observe:true});return true;}catch{return false;}})
   .map(resource=>({...desktopView(resource),generation:resource.service?.generation??null}));
  for(const record of hosting.list()){
   let profile;
   try{profile=profiles.read({id:record.profileId});}catch{continue;}
   if(profile.version!==record.profileVersion||resourceFingerprint(profile)!==record.targetFingerprint)continue;
   const resourceId='ssh:'+record.profileId;
   const resource={...resourceRef(record),resourceId,name:profile.name,kind:'ssh',available:false,serviceStatus:'unavailable'};
   if(!entries.some(entry=>entry.resourceId===resourceId))entries.push({...resource,generation:null});
   for(const row of Object.values(record.leases)){
    if(channels.some(channel=>channel.resourceId===resourceId&&channel.leaseId===row.id))continue;
    channels.push({...resource,leaseId:row.id,...ownerOf(row),projectId:row.projectId,sessionId:null,
     serviceOnly:!!row.service&&!row.terminal,serviceContext:!!row.service,commandContext:!!row.command,serviceGeneration:null,terminalStatus:null,status:'unknown',busy:busy(row),expired:false});
   }
  }
  return {entries,channels};
 }
 function consoleLease(target){
  const lease=leases.get(leaseKey(target,target.resourceId));
  if(!lease||lease.id!==target.leaseId)fail('managed_compute_channel_changed');
  return lease;
 }
 async function observeConsoleLease(target){
  const lease=consoleLease(target);
  const terminal=lease.terminal,shell=readyShell(lease);
  if(lease.releasing||!shell||target.sessionId!==shell.sessionId)return false;
  try{
   current(lease.resource);
   const state=await connections.managedShell('state',shellRef(lease,terminal));
   current(lease.resource);
   return consoleLease(target)===lease&&!lease.releasing&&lease.terminal===terminal&&readyShell(lease)===shell&&state.alive&&state.sessionId===shell.sessionId&&state.ownerEpoch===shell.ownerEpoch;
  }catch(error){
   if(error.message==='terminal_session_exited'||error.message==='terminal_owner_changed')return false;
   throw error;
  }
 }
 async function observeConsoleService({resourceId,generation}){
  const resource=resources.get(resourceId),service=resource?.service;
  if(!service||service.generation!==generation)return false;
  try{
   current(resource);await service.verify();current(resource);
   return resource.service===service;
  }catch(error){
   if(error.message==='managed_compute_service_changed')return false;
   throw error;
  }
 }
 async function releaseFromConsole(target){
  const lease=leases.get(leaseKey(target,target.resourceId));
  if(!lease){
   const record=target.resourceId.startsWith('ssh:')&&hosting.get(target.resourceId.slice(4));
   const row=record?.leases[hostedLeaseKey(target)];
   if(!row||row.id!==target.leaseId||record.connectionId!==target.connectionId)fail('managed_compute_channel_changed');
   if(busy(row))fail('managed_compute_channel_busy');
   cancelAcquisitions(row,target.resourceId);
   intent.releaseChannel(row,target.resourceId);
   return {status:await releaseRetained(record,row)?'released':'unconfirmed'};
  }
  if(consoleLease(target)!==lease)fail('managed_compute_channel_changed');
  if(busy(lease.scope))fail('managed_compute_channel_busy');
  intent.releaseChannel({...lease.scope,projectId:lease.projectId},lease.resource.resourceId);
  const closed=await retire(lease);
  return {status:closed?'released':'unconfirmed'};
 }
 async function detachLocalFromConsole({resourceId,generation},beforeDetach){
  const resource=resources.get(resourceId);
  if(resource?.kind!=='wsl'||!resource.service||resource.service.generation!==generation)fail('managed_compute_resource_unavailable');
  current(resource);
  if([...leases.values()].some(lease=>lease.resource===resource&&busy(lease.scope)))fail('managed_compute_channel_busy');
  beforeDetach?.();
  await remove(resource);
 }

 function serviceFailureError(resource,code){
  const diagnosis=resource.serviceFailure;
  const reason=diagnosis?'managed_compute_private_service_unavailable':resource.serviceError||'managed_compute_private_service_unavailable';
  return Object.assign(Error(code??reason),diagnosis?{serviceFailure:diagnosis}:{});
 }
 function failService(...args){throw serviceFailureError(...args);}
 function discardService(resource,expected,error,step){
  if(!expected||resource.service!==expected)return;
  const reason=healthFailure(error?.message)?error.message:'service_failure_unclassified';
  resource.serviceFailure=Object.freeze({channel:'job_service',observed_at:new Date(now()).toISOString(),step,reason});
  resource.service=null;resource.serviceStatus='unavailable';expected.close?.();changed();
 }
 async function anchored(resource,service,method,target,data,mcp=false,timeoutMs,beforeDispatch){
  current(resource);
  if(resource.service!==service||!service)failService(resource);
  if(!['GET','POST'].includes(method)||typeof target!=='string'||!/^\/(?:api\/[a-z0-9_/-]+|mcp)$/.test(target)||target.includes('//')||mcp!==(target==='/mcp'))fail('managed_compute_invalid_request');
  let step='health_check';
  try{
   const result=await service.forward(method,target,data,mcp,timeoutMs,health=>{
    beforeDispatch?.(health);step='worker_request';
   });
   current(resource);
   if(resource.service!==service)fail('managed_compute_service_changed');
   return result;
  }catch(error){
   if(healthFailure(error.message))discardService(resource,service,error,step);
   if(resource.serviceFailure)throw Object.assign(error,{message:'managed_compute_service_changed',serviceFailure:resource.serviceFailure});
   throw error;
  }
 }
 function desktopRunSource(ref){
  const resource=resources.get('ssh:'+ref.profileId),service=resource?.service;
  if(!resource||!equal(ref,resourceRef(resource))||!saved(resource)||resource.serviceStatus!=='ready'||!service)return null;
  const workspace=resource.workspaceRegistration;
  const check=()=>{
   current(resource);
   if(resource.service!==service||resource.workspaceRegistration!==workspace)fail('managed_compute_service_changed');
   if(workspace&&resourceWorkspace?.resolveHostedResourceWorkspace){
    const active=resourceWorkspace.resolveHostedResourceWorkspace(workspace.resourceId,{profileId:resource.profileId,hostIdentity:workspace.hostIdentity});
    if(active?.workspaceId!==workspace.workspaceId||active?.root!==workspace.root)fail('ssh_workspace_changed');
   }
  };
  check();
  const request=async(method,target,data,timeoutMs=12000)=>{
   const response=await anchored(resource,service,method,target,data,false,timeoutMs,check);
   check();
   if(response.status!==200)fail(response.data?.error||'managed_compute_worker_request_failed');
   return response.data;
  };
  return {id:service.id,generation:service.generation,runtimeId:service.health?.runtimeId,check,
   ...services.comparison?{comparison:()=>services.comparison(resource.profile,service.health)}:{},
   request,resolveOriginal:(sourceId,kind,runId)=>resolveMigratedRun({catalog:selectionCatalog,sourceId,
    destination:service.binding,kind,runId,request,assertCurrent:check})};
 }
 function listSources({scheduleReady=false,historicalRuns=false}={}){
  const sources=[];
  for(const resource of resources.values()){
   try{current(resource);}catch{continue;}
   const service=resource.service;
   if(!service||resource.serviceStatus!=='ready'||scheduleReady&&service.health?.managed_schedule_schema!==1)continue;
   const pumpData=(target,data)=>{
    if(!scheduleReady||target!=='/api/managed-schedules/pump')return data;
    if(Object.hasOwn(data??{},'previousSourceIds'))fail('managed_compute_invalid_request');
    if(service.health.managed_schedule_takeover_schema!==1)return data;
    const sources=[service.id,...historicalReadSources(resource,service)].filter(sourceId=>sourceId!==data.sourceId);
    return sources.length?{...data,previousSourceIds:sources}:data;
   };
   const activeSource={id:service.id,generation:service.generation,profileId:resource.profileId,kind:resource.kind,binding:structuredClone(service.binding),health:structuredClone(service.health),async request(method,path,data,{beforeDispatch,timeoutMs}={}){
    if(scheduleReady&&path.startsWith('/api/managed-schedules/')&&(method!=='POST'||data?.sourceId!==service.id))fail('managed_compute_invalid_request');
    if(path==='/api/managed-schedules/observe-once'){
     const fields=['sourceId','scheduleId','requestId'];exact(data,fields,fields);
     if(method!=='POST'||data.sourceId!==service.id)fail('managed_compute_invalid_request');
    }
    const response=await anchored(resource,service,method,path,pumpData(path,data),false,timeoutMs,beforeDispatch);
    if(response.status!==200)throw Error(response.data?.error||'managed_compute_worker_request_failed');
    return response.data;
   }};
   if(historicalRuns)activeSource.readSourceIds=historicalReadSources(resource,service);
   sources.push(activeSource);
   if(!scheduleReady)continue;
   for(const sourceId of historicalReadSources(resource,service)){
    const check=()=>{
     current(resource);
     if(resource.service!==service||!historicalReadSources(resource,service).includes(sourceId))fail('managed_compute_service_changed');
    };
    // This handle can continue a delegation stored on the worker, never create one.
    sources.push({...activeSource,id:sourceId,existingSchedulesOnly:true,async request(method,target,data){
     check();
     if(method!=='POST'||data?.sourceId!==sourceId||
        !/^\/api\/managed-schedules\/(?:pump|snapshot|ack|status|stop|observe-once)$/.test(target))fail('managed_compute_invalid_request');
     const response=await anchored(resource,service,method,target,pumpData(target,data),false,undefined,check);
     check();
     if(response.status!==200)throw Error(response.data?.error||'managed_compute_worker_request_failed');
     return response.data;
    }});
   }
  }
  return sources;
 }

 async function inspectService(scope,resourceId,{probeScheduler=false}={}){
  const {lease,service:expected,policyCurrent}=await resolveLease(scope,resourceId,'inspect'),resource=lease.resource;
  let service=expected;
  const check=()=>{assertLease(scope,lease);assertResourceIntent(scope,resource);if(resource.service!==service)failService(resource,'managed_compute_service_changed');};
  const checkProject=()=>{check();policyCurrent();};
  const project=await observeManagedWorkerProject(scope,resource,service,checkProject,{conversation:!!service&&lease.service===service}).catch(error=>{
   checkProject();
   const code=error?.message;
   const step=error?.projectObservationStage,httpStatus=error?.projectObservationHttpStatus;
   if(healthFailure(code)){
    discardService(resource,service,error,'project_observation');
    if(!hasLease(lease))failService(resource,'managed_compute_service_changed');
    service=null;
    return {access:'unobserved',reason:'service_unavailable',step,httpStatus};
   }
   const reason=code==='managed_compute_project_authentication_failed'?'authentication_failed':
    code==='managed_compute_project_receipt_invalid'?'invalid_receipt':
    'request_failed';
   return {access:'unobserved',reason,step,httpStatus};
  });
  const grant=project.grant;
  const terminalAvailable=!!readyShell(lease)&&await allowed(scope,resource,'terminal');
  const commandUsable=lease.command&&await allowed(scope,resource,'command');
  if(!terminalAvailable&&!await allowed(scope,resource,'inspect'))fail('managed_compute_project_grant_required');
  check();
  const result={resource_id:resource.resourceId,kind:resource.kind,service_status:resource.serviceStatus,
   command_available:commandUsable,...resource.serviceFailure?{service_failure:resource.serviceFailure,
    next_step:'Verify the job service on the original resource and reacquire access: service there before repeating the read.'}:{},
   terminal_available:terminalAvailable,project_access:project.access,
   ...scope.projectId?{project_id:scope.projectId}:{},
   ...project.authoringOnly?{project_authoring_only:true}:{},
   ...project.access==='project_missing'&&resource.kind==='ssh'&&draftUsedAnotherConnection({
    catalog:selectionCatalog,projectId:scope.projectId,binding:taskSource(scope)?.binding,currentProfileId:resource.profileId,inputRoot:scope.inputRoot,
   })?{draft_used_another_connection:true}:{},
   ...project.reason?{project_access_reason:project.reason}:{},
   ...project.step?{project_access_step:project.step}:{},
   ...project.httpStatus?{project_access_http_status:project.httpStatus}:{},
   ...grant?.paidQueueTargets?{paid_queue_targets:grant.paidQueueTargets}:{},environment_ids:grant?.environmentIds||[],cluster_ids:grant?.clusterIds||[]};
  if(!probeScheduler)return result;
  if(!await allowed(scope,resource,'inspect'))fail('managed_compute_project_grant_required');
  if(!service?.schedulerInspection)return {...result,scheduler:{status:'unavailable',reason:service?'inspection_not_advertised':'service_unavailable',
   next_step:commandUsable?'Use the authorized command channel on this resource for a bounded scheduler query.':
    terminalAvailable?'Use the returned conversation terminal for a bounded scheduler query.':'Inspect this resource’s service in the desktop.'}};
  const response=await anchored(resource,service,'POST',schedulerInspectionPath,{},false,15000,checkProject);
  if(!await allowed(scope,resource,'inspect'))fail('managed_compute_project_grant_required');
  check();
  if(response?.status!==200)fail('managed_compute_worker_request_failed');
  return {...result,scheduler:schedulerObservation(response.data)};
 }

 const runOwner=scope=>createHash('sha256').update(JSON.stringify([scope.provider,scope.threadId])).digest('hex');
 function sessionInputRoot(scope,service){
  if(scope.inputRoot&&originalBindingMatches(taskSource(scope),service.binding))return scope.inputRoot;
  return conversationInputRoot(scope,service.binding.root);
 }
 function billingContext(resource,service,software,taskType,accountKey){
  return {resource:resource.name,resource_id:resource.resourceId,resource_key:billingResource(resource.resourceId,service.binding,accountKey),software,task_type:taskType||software};
 }
 async function queueBilling(scope,args,{record=false}={}){
  const {lease,service,grant,policyCurrent}=await resolveLease(scope,args.resource_id,'service',{clusterId:args.cluster_id,targetId:args.queue_target_id}),resource=lease.resource;
  if(!grant.clusterIds.includes(args.cluster_id))fail('managed_compute_project_grant_required');
  const check=()=>{assertLease(scope,lease);assertResourceIntent(scope,resource);policyCurrent();if(service!==resource.service)fail('managed_compute_service_changed');};
  const reply=await anchored(resource,service,'POST','/api/cluster/profile',{cluster_id:args.cluster_id},false,10000,check);check();
  const profile=reply.data,target=profile?.queue_targets?.find(row=>row.id===args.queue_target_id);
  if(reply.status!==200||profile?.id!==args.cluster_id||!equal(profile.service_binding,{root:service.binding.root,...service.binding.hostIdentity})||target?.usage_class!=='paid')
   throw Error('Select the registered paid queue on the current service');
  const review={cluster_id:args.cluster_id,profile_version:profile.version,queue_target_id:target.id,queue:target.queue,account:target.account||null,
   engines:target.engines?.filter(id=>id.toLowerCase()===args.software.toLowerCase()||id.split('.').some(part=>part.toLowerCase()===args.software.toLowerCase()))||[],limits:{...args.resources},user_max_seconds:args.user_max_seconds??null,site_max_seconds:target.limits.max_seconds};
  const ctx=billingContext(resource,service,args.software,args.task_type,profile.billing_account_key);
  const info=record?billing.record(scope,ctx,review,args):billing.facts(scope,ctx,review);
  return {resource_id:args.resource_id,cluster_id:args.cluster_id,queue_target_id:target.id,software:ctx.software,task_type:ctx.task_type,...info};
 }
 async function reviewSchedulerBilling(scope,ref,{script,scheduler,digest},guard,ask){
  const parsed=schedulerScriptBilling(script,scheduler),resource=resources.get('ssh:'+ref.profileId);
  const unknown=async reason=>{
   const restriction=billing.restriction(scope);
   const assertCurrent=()=>{guard();if(billing.restriction(scope)!==restriction)throw Error('The conversation changed its paid queue authorization');};
   const result={status:'unobserved',reason,estimate:{amount:null,unknowns:[reason]},assertCurrent};
   if(restriction){
    const details={resource:ref.resourceName||ref.profileId,action:'Confirm this exact script despite an unverified queue and the current free-only restriction',
     queue:parsed.queue??null,script_sha256:digest,reason};
    if(!requestPaidQueueApproval||await requestPaidQueueApproval(scope,details,{})!==true)throw Object.assign(Error('Cannot establish a free scheduler target for this submission'),{operationNotStarted:true});
    assertCurrent();
   }
   return result;
  };
  if(!parsed.queue||!resource||resource.connectionId!==ref.connectionId||resource.profileVersion!==ref.profileVersion)return unknown('queue_identity');
  const client=resource.service;
  if(!client)return unknown('scheduler_registration_unavailable');
  const check=()=>{guard();current(resource);if(resource.service!==client)fail('managed_compute_service_changed');};
  const read=async(method,route,args)=>{
   try{const reply=await anchored(resource,client,method,route,args,false,10000,check);check();return reply;}
   catch(error){
    guard();current(resource);
    if(resource.service!==null&&resource.service!==client||!error.serviceFailure)throw error;
    return null;
   }
  };
  const reply=await read('GET','/api/clusters');
  if(reply?.status!==200||!Array.isArray(reply.data))return unknown('scheduler_registration_unavailable');
  const matches=[];
  for(const row of reply.data){
   if(row.transport_kind!=='ssh-service-local'||row.scheduler!==(scheduler==='sbatch'?'slurm':'lsf')||!row.queue_targets?.some(t=>t.queue===parsed.queue))continue;
   const detail=await read('POST','/api/cluster/profile',{cluster_id:row.id});
   if(!detail)return unknown('scheduler_registration_unavailable');
   if(detail.status!==200||!equal(detail.data.service_binding,{root:client.binding.root,...client.binding.hostIdentity}))continue;
   for(const target of detail.data.queue_targets||[])if(target.enabled&&target.queue===parsed.queue&&(!parsed.account||target.account===parsed.account))
    matches.push({profile:detail.data,target});
  }
  if(matches.length!==1)return unknown('registered_queue_ambiguous_or_missing');
  const [{profile,target}]=matches;
  if(target.usage_class==='owned')return {status:'owned'};
  if(target.usage_class!=='paid')return unknown('queue_usage_class_unverified');
  const software=parsed.software||('script-'+digest),ctx=billingContext(resource,client,software,software,profile.billing_account_key);
  const review={cluster_id:profile.id,profile_version:profile.version,queue_target_id:target.id,queue:target.queue,account:target.account??null,
   usage_class:'paid',engines:[software],registered_limits:target.limits,limits:{cpus:parsed.cpus,gpus:parsed.gpus,nodes:parsed.nodes,max_seconds:parsed.script_max_seconds},
   conditions:'',user_max_seconds:null,site_max_seconds:target.limits.max_seconds,script_max_seconds:parsed.script_max_seconds};
  for(const key of ['cpus','gpus','max_seconds'])if(target.limits[key]!=null&&review.limits[key]!=null&&review.limits[key]>target.limits[key])throw Error('The script requests more than the registered queue '+key+' limit');
  const userLimit=billing.userTimeLimit(scope,ctx,review);
  if(userLimit&&(!parsed.script_max_seconds||parsed.script_max_seconds>userLimit))throw Error('Set the submitted script walltime to the maximum specified by the user before dispatch');
  review.user_max_seconds=userLimit;
  const receipt=await billing.authorize(scope,ctx,review,digest,requestPaidQueueApproval?
   details=>requestPaidQueueApproval(scope,{resource:resource.name,script_sha256:digest,...details},{}):ask,check);
  return {status:'authorized',submit_delegated:billing.submissionIntent(scope),...receipt,script_max_seconds:parsed.script_max_seconds};
 }
 async function approvePaidRun(scope,lease,key,review,guard,signal,software=review.engines.join(', '),taskType){
  const ctx={...billingContext(lease.resource,lease.service,software,taskType,review.billing_account_key),leaseId:lease.id};
  const check=()=>{guard();if(signal?.aborted)throw Error('operation_approval_interrupted');};
  return billing.authorize(scope,ctx,review,key,requestPaidQueueApproval&&
   (details=>requestPaidQueueApproval(scope,{resource:ctx.resource,...details},{signal})),check);
 }
 async function prepareConversationRun(scope,lease,service,spec,guard,signal){
  const resource=lease.resource;
  const request=async(method,route,data)=>{
   const reply=await anchored(resource,service,method,route,data,false,20000,guard);
   guard();
   if(reply.status!==200)throw Error(reply.data?.error||'managed_compute_worker_request_failed');
   return reply.data;
  };
  const remote=resource.kind==='ssh';
  const config={target:remote?'cluster':'local',targetId:remote?spec.cluster_id:spec.environment_id,
   queueSelection:remote?'policy':undefined,paidConditions:spec.paid_conditions,...spec.local_resources?{localPurpose:'compute'}:{},maxSeconds:spec.max_seconds,gpu:spec.gpu,resources:spec.local_resources||spec.resources||{}};
  const inputs=[sessionInputRoot(scope,service)];
  if(remote){
   const profile=await request('POST','/api/cluster/profile',{cluster_id:config.targetId});
   if(profile.id!==config.targetId||profile.transport_kind!=='ssh-service-local'||
      !equal(profile.service_binding,{root:service.binding.root,...service.binding.hostIdentity}))fail('managed_compute_service_changed');
   if(!spec.max_seconds&&spec.resources?.queue_target_id){
    const target=profile.queue_targets?.find(row=>row.id===spec.resources.queue_target_id);
    if(target?.usage_class==='paid'){
     const review=paidQueueReview(profile,spec.engine,target.id,spec.resources,null,spec.paid_conditions);
     const ctx=billingContext(resource,service,spec.billing_software||spec.engine,spec.billing_task_type,profile.billing_account_key);
     config.maxSeconds=billing.userTimeLimit(scope,ctx,review);
    }
   }
   if(!profile.queue_targets&&spec.resources?.queue&&spec.resources.queue!==profile.queue)
    throw Error('Select the queue registered for this scheduler');
   inputs.push(...(profile.read_roots||[]));
   const reg=resource.workspaceRegistration;
   if(reg?.resourceId){
    const folder=await request('POST','/api/resource-workspace/session',{resource_id:reg.resourceId,provider:scope.provider,thread_id:scope.threadId});
    if(folder){
     if(folder.resource_id!==reg.resourceId||folder.provider!==scope.provider||folder.thread_id!==scope.threadId)fail('managed_compute_service_changed');
     inputs.push(folder.path);
    }
   }
  }
  let billingReceipt;
  const project=await describeConversationDeploymentScope(service.binding,request,{provider:scope.provider,threadId:scope.threadId,id:scope.taskId||'chat'},
   config,{engines:[spec.engine],localInputs:inputs,approvePaidQueue:async review=>billingReceipt=await approvePaidRun(scope,lease,spec.idempotency_key,review,guard,signal,spec.billing_software||spec.engine,spec.billing_task_type),requestKey:spec.idempotency_key,resourceId:resource.resourceId,workspaceId:resource.workspaceRegistration?.workspaceId},guard);
  const saved=await request('POST','/api/projects',project);
  if(saved?.id!==project.id||!equal(saved.conversation_scope,project.conversation_scope)||!equal(saved.policy,project.policy))fail('managed_compute_run_source_changed');
  billingReceipt?.assertCurrent();
  return {id:project.id,billingReceipt};
 }
 const runRoutes={
  prepare_run:'/api/runs/prepare',prepare_cluster_run:'/api/cluster/prepare',
  run_status:'/api/run/status',cluster_run_status:'/api/cluster/status',read_log:'/api/run/log',cluster_read_log:'/api/cluster/log',
  collect_artifacts:'/api/run/collect',collect_cluster_artifacts:'/api/cluster/collect',
  read_artifact:'/api/run/file',read_cluster_result:'/api/cluster/result',
  read_run_input:'/api/run/input',read_cluster_input:'/api/cluster/input',
  resume_run:'/api/run/resume',revise_run:'/api/run/revise',revise_cluster_run:'/api/cluster/revise',
  validate_run:'/api/run/validate',validate_cluster_run:'/api/cluster/validate',submit_run:'/api/run/submit',
  cancel_run:'/api/run/cancel',cancel_cluster_run:'/api/cluster/cancel'
 };
 async function privateRunRequest(resource,service,name,args,rpcId,timeout,check,workerProjectId){
  const route=runRoutes[name];
  if(!route)fail('managed_compute_invalid_request');
  const response=await anchored(resource,service,'POST',route,args,false,timeout,check);
  const readPayload=['read_log','cluster_read_log','collect_artifacts','collect_cluster_artifacts','read_artifact','read_cluster_result','read_run_input','read_cluster_input'].includes(name);
  if(response.status===200&&!readPayload&&(response.data?.project_id!==workerProjectId||args.run_id&&!['resume_run','revise_run','revise_cluster_run'].includes(name)&&response.data?.id!==args.run_id))fail('managed_compute_run_source_changed');
  return response.status===200?{status:200,data:{jsonrpc:'2.0',id:rpcId,result:{isError:false,content:[{type:'text',text:JSON.stringify(response.data)}]}}}:response;
 }
 async function resolveService(scope,resourceId,operation){
  const {lease,service,grant}=await resolveLease(scope,resourceId,'service',operation),resource=lease.resource;
  assertLease(scope,lease);
  if(!service||resource.service!==service)fail('managed_compute_service_changed');
  return {sourceId:service.id,resourceId:resource.resourceId,profileId:resource.profileId,kind:resource.kind,readSourceIds:historicalReadSources(resource,service),
   supportsManagedSchedules:service.health?.managed_schedule_schema===1,
   ...grant.conversationScoped?{projectInputRoot:sessionInputRoot(scope,service)}:id(scope.projectId)&&service.health?.root?.startsWith('/')?{projectInputRoot:path.posix.join(service.health.root,'projects',scope.projectId,'inputs')}:{},...grant};
 }

 // Closure for the desktop whole-graph controller only; never exposed through
 // serviceRequest, worker MCP discovery, or a renderer-selectable URL.
 async function roadmapLease(scope,resourceId,{sourceId,generation,leaseId,workspaceId,guard,readOnly=false}){
  guard();
  const pinned=leases.get(leaseKey(scope,resourceId));
  if(!pinned?.service||pinned.service.id!==sourceId||generation!==undefined&&pinned.service.generation!==generation||
     leaseId!==undefined&&pinned.id!==leaseId||workspaceId!==undefined&&pinned.resource.workspaceRegistration?.workspaceId!==workspaceId)
   fail('managed_compute_resource_lease_required');
  const {lease,service,grant,policyCurrent}=await resolveLease(scope,resourceId,'service');guard();
  if(lease!==pinned||lease.service!==service||service.id!==sourceId||generation!==undefined&&service.generation!==generation||lease.resource.kind!=='ssh')
   fail('managed_compute_service_changed');
  const {resource}=lease,savedWorkspace=resource.workspaceRegistration;
  if(!savedWorkspace||!resourceWorkspace?.resolveHostedResourceWorkspace||lease.developerServiceWorkspace)
   fail('ssh_workspace_confirmation_required');
  const check=()=>{
   guard();assertLease(scope,lease);policyCurrent();assertResourceIntent(scope,resource);
   if(lease.service!==service||resource.service!==service||resource.workspaceRegistration!==savedWorkspace)fail('managed_compute_service_changed');
   const live=resourceWorkspace.resolveHostedResourceWorkspace(savedWorkspace.resourceId,{profileId:resource.profileId,hostIdentity:service.binding.hostIdentity});
   if(live?.workspaceId!==savedWorkspace.workspaceId||live.root!==savedWorkspace.root)fail('ssh_workspace_changed');
  };
  check();
  const allowed=new Set(['POST /api/cluster/profile','POST /api/resource-workspace/session','POST /api/custom-cv/access',
   'POST /api/workflow/roadmap/status','POST /api/workflow/roadmap/snapshot',...(readOnly?['POST /api/cluster/observation']:[
    'GET /api/projects','GET /api/clusters','POST /api/projects','POST /api/resource-workspace/allocate','POST /api/resource-workspace/register',
    'POST /api/workflow/roadmap/preview','POST /api/workflow/roadmap/confirm'])]);
  return {sourceId,resourceId,generation:service.generation,binding:structuredClone(service.binding),health:structuredClone(service.health),
   workspace:structuredClone(savedWorkspace),grant:structuredClone(grant),projectInputRoot:sessionInputRoot(scope,service),assertCurrent:check,
   async request(method,route,data,beforeDispatch){
    check();if(!allowed.has(method+' '+route))fail('managed_compute_invalid_request');
    const response=await anchored(resource,service,method,route,data,false,30000,health=>{check();beforeDispatch?.(health);});
    check();if(response?.status!==200){
     const reason=response?.data?.error;
     // Preserve actionable worker graph validation without displaying credentials.
     throw Error(typeof reason==='string'?redactTranscriptText(reason).slice(0,1200):'Original worker response not confirmed');
    }
    return response.data;
   },
   approvePaid(key,review,signal){check();if(readOnly)fail('managed_compute_invalid_request');return approvePaidRun(scope,lease,key,review,check,signal);}
  };
 }

 function historicalReadSources(resource,service){
  const workspace=resource.workspaceRegistration;
  if(resource.kind!=='ssh'||!workspace?.workspaceId||!equal(workspace.hostIdentity,service.binding?.hostIdentity))return [];
  if(resourceWorkspace?.resolveHostedResourceWorkspace&&resourceWorkspace.resolveHostedResourceWorkspace(workspace.resourceId,
     {profileId:resource.profileId,hostIdentity:workspace.hostIdentity})?.workspaceId!==workspace.workspaceId)return [];
  const format=service.health?.job_record_schema??1;
  return (selectionCatalog?.list?.(SSH_WORKER_HISTORY)||[]).filter(old=>
   old.profileId===resource.profileId&&(old.profileVersion===undefined||old.profileVersion===resource.profileVersion)&&old.resourceId===workspace.resourceId&&
   old.root===service.binding.root&&equal(old.hostIdentity,service.binding.hostIdentity)&&
   (old.jobRecordSchema??1)===format&&old.sourceId!==service.id&&/^[a-f0-9]{64}$/.test(old.sourceId)&&
   (old.workspaceId===workspace.workspaceId||old.workspaceId===undefined&&
     resourceWorkspace?.resolveHistoricalWorkspace?.({...old,profileVersion:resource.profileVersion})?.workspaceId===workspace.workspaceId)
  ).map(old=>old.sourceId);
 }

 async function assertRun(scope,resource,service,runId,kind,{readOnly=false,readStatus=false}={}){
  if(!id(runId)||kind==='run'&&resource.kind==='ssh'||kind==='cluster-run'&&resource.kind!=='ssh')fail('managed_compute_run_source_changed');
  if(authorizeRun){
   const permits=(sourceId,forStatus=false)=>authorizeRun(scope,{sourceId,resourceId:resource.resourceId,runId,kind,readStatus:forStatus});
   if(await permits(service.id,readStatus)===true)return service.id;
   if(readOnly){
    const matches=[];
    for(const sourceId of historicalReadSources(resource,service))if(await permits(sourceId,readStatus)===true)matches.push(sourceId);
    if(matches.length===1)return matches[0];
   }
   fail('managed_compute_run_source_changed');
  }else if(!originalBindingMatches(taskSource(scope),service.binding))fail('managed_compute_run_source_changed');
  return service.id;
 }

 async function runMutation(scope,lease,service,data,action,kind,check,grant){
  const resource=lease.resource,args=data.data.params.arguments;
  exact(args,['run_id'],['run_id']);
  const runId=args.run_id,cluster=kind==='cluster-run',monitoredSubmit=cluster&&action==='submit';
  const ref={sourceId:service.id,resourceId:resource.resourceId,runId,kind,action};
  await assertRun(scope,resource,service,runId,kind);
  check();
  const authorized=()=>authorizeRunAction?.(scope,ref)===true;
  if(!authorized()&&!requestRunApproval)fail('managed_compute_run_intent_required');
  const capability=monitoredSubmit?'managed_submit_monitor_schema':action==='cancel'?'managed_run_action_schema':null;
  const requireCapability=health=>{
   if(capability&&health?.[capability]!==1)fail('managed_compute_worker_update_required');
   if(cluster&&action==='cancel'&&health?.run_action_revision_schema!==1)fail('managed_compute_worker_update_required');
  };
  requireCapability(service.health);
  const runKey=JSON.stringify([service.id,kind,runId]),attemptKey=JSON.stringify([runKey,action]);
  if(activeRunActions.has(runKey))fail('managed_compute_run_busy');
  if(action==='submit')submitAttempts?.assertAvailable(ref);
  if(dispatchedRunActions.has(attemptKey))fail('managed_compute_run_action_unconfirmed');
  activeRunActions.add(runKey);
  let attempt,responseForAttempt;
  try{
   const workerProjectId=grant.conversationScoped?runProject(scope,ref):scope.projectId;
   if(!workerProjectId)fail('managed_compute_run_source_changed');
   // Observation is passive. In particular, cluster/status can poll the
   // scheduler and cannot substitute for the current immutable worker record.
   const observe=async()=>{
    const observation=await anchored(resource,service,'POST',cluster?'/api/cluster/observation':'/api/run/status',{run_id:runId},false,10000,check);
    check();
    const run=observation.data;
    if(observation.status!==200||run?.id!==runId||run.project_id!==workerProjectId||
       !(cluster?grant.clusterIds.includes(run.cluster_id):grant.environmentIds.includes(run.environment_id)))fail('managed_compute_run_source_changed');
    if(run.status==='unknown'||run.studio_workflow_binding||run.managed_child||run.superseded_by)fail('managed_compute_run_state_unconfirmed');
    if(action==='cancel'){
     if(!['queued','running'].includes(run.status)||run.cancel_requested||cluster&&!/^[0-9]+$/.test(run.job_id||''))fail('managed_compute_run_state_unconfirmed');
    }else if(!['draft','ready'].includes(run.status)||run.submit_attempted||run.job_id||dispatchedRunActions.has(JSON.stringify([runKey,'submit'])))fail('managed_compute_run_state_unconfirmed');
    return run;
   };
   const run=await observe();
   if(action==='submit'&&grant.conversationScoped&&run.queue_target_snapshot?.usage_class==='paid'){
    const target=run.queue_target_snapshot;
    const review=paidQueueReview({id:run.cluster_id,version:run.queue_profile_version,billing_account_key:run.billing_account_key,queue_targets:[target]},run.engine,target.id,run.resources,Object.hasOwn(run,'user_max_seconds')?run.user_max_seconds:run.max_seconds,run.queue_policy_snapshot?.paid?.conditions);
    const receipt=await approvePaidRun(scope,lease,run.idempotency_key,review,check,data.signal,run.billing_software||run.engine,run.billing_task_type);
    const previousCheck=check;check=()=>{previousCheck();receipt.assertCurrent();};
    if(!equal(await observe(),run))fail('managed_compute_run_state_unconfirmed');
   }
   const revision=action==='validate'?{}:observedRunRevision(run.action_revision);
   let approvalCurrent;
   if(!authorized()&&requestRunApproval){
    approvalCurrent=await requestRunApproval(scope,ref,run,view(resource),{signal:data.signal});
    check();
    if(approvalCurrent){
     grant=(await resolveLease(scope,resource.resourceId,'service',{runId,sourceId:service.id})).grant;
     check();
     if(!grant)fail('managed_compute_project_grant_required');
     if(!equal(await observe(),run))fail('managed_compute_run_state_unconfirmed');
    }
   }
   const beforeDispatch=observed=>{
    check();
    if(approvalCurrent?approvalCurrent()!==true:!authorized())fail('managed_compute_run_intent_required');
    requireCapability(observed);
    if(action==='submit')attempt=submitAttempts?.begin(scope,{...ref,workerProjectId},runTurnIdentity?.(scope),data.toolCallId,runChatTurnIdentity?.(scope));
    // The worker has its own durable reservation under its Store lock. This
    // app also suppresses uncertain duplicate actions before they reach it.
    if(action==='cancel'||action==='submit'&&!submitAttempts)dispatchedRunActions.add(attemptKey);
    data.onDispatch?.();
   };
   const confirmedRejection=response=>{
    if(workerRunOperationFailure(response,data.data.id)?.operation_state==='not_started')dispatchedRunActions.delete(attemptKey);
    return response;
   };
   if(monitoredSubmit){
    // The worker reserves its bounded observation schedule in the same durable
    // transaction as the exact submission. Only this trusted bridge supplies it.
    const managed_monitor={schemaVersion:1,sourceId:service.id,
     scope:{provider:scope.provider,threadId:scope.threadId,taskId:scheduleOwnerId(scope),projectId:workerProjectId,runId}};
    const response=await anchored(resource,service,'POST','/api/cluster/submit',{run_id:runId,...revision,managed_monitor},false,data.timeoutMs,beforeDispatch);
    check();
    responseForAttempt=response;
    if(response.status!==200)return confirmedRejection(response);
    return {status:200,data:{jsonrpc:'2.0',id:data.data.id,result:{isError:false,content:[{type:'text',text:JSON.stringify(response.data)}]}}};
   }
   const argumentsForWorker={run_id:runId,...revision,...action==='cancel'?{require_known:true}:{}};
   const payload={...data.data,params:{...data.data.params,arguments:argumentsForWorker}};
   const response=grant.conversationScoped?await privateRunRequest(resource,service,payload.params.name,argumentsForWorker,payload.id,data.timeoutMs,beforeDispatch,workerProjectId):
    await anchored(resource,service,'POST','/mcp',payload,true,data.timeoutMs,beforeDispatch);
   check();
   responseForAttempt=response;
   return confirmedRejection(response);
  }finally{
   activeRunActions.delete(runKey);
   submitAttempts?.finish(attempt,responseForAttempt,{monitoredSubmit,rpcId:data.data.id});
  }
 }

 async function serviceRequest(scope,data){
  exact(data,['resourceId','expectedSourceId','expectedRunSourceId','method','target','data','mcp','timeoutMs','checkCurrent','beforeScheduleDispatch','onDispatch','signal','toolCallId'],['resourceId','method','target']);
  const args=data.data?.params?.arguments;
  // Retired/unverified workflow sources are never sent to another service as
  // new execution or schedule requests. Reads of independently owned jobs stay available.
  if(data.method==='POST'&&((data.mcp===true&&data.target==='/mcp'&&data.data?.method==='tools/call'&&['prepare_run','prepare_cluster_run'].includes(data.data.params?.name))||
     (data.mcp!==true&&data.target==='/api/managed-schedules/upsert'))){
   liveScope(scope);
   const unavailable=workflowSourceUnavailable(scope);if(unavailable)fail(unavailable);
  }
  const {lease,service,grant,policyCurrent}=await resolveLease(scope,data.resourceId,'service',{runId:args?.run_id,
   sourceId:data.expectedRunSourceId,readStatus:['run_status','cluster_run_status'].includes(data.data?.params?.name),
   newExecution:['prepare_run','prepare_cluster_run'].includes(data.data?.params?.name),clusterId:args?.spec?.cluster_id,targetId:args?.spec?.resources?.queue_target_id}),resource=lease.resource;
  if(data.expectedSourceId!==undefined&&service?.id!==data.expectedSourceId)fail('managed_compute_service_changed');
  const originalStatus=data.expectedRunSourceId!==undefined;
  if(originalStatus&&(!id(data.expectedRunSourceId)||data.method!=='POST'||data.target!=='/mcp'||data.mcp!==true||data.data?.method!=='tools/call'||
      !['run_status','cluster_run_status'].includes(data.data.params?.name)))fail('managed_compute_invalid_request');
  const migratedStatus=originalStatus&&!!service&&service.id!==data.expectedRunSourceId&&
   !historicalReadSources(resource,service).includes(data.expectedRunSourceId)&&
   !!originalMigratedRunSource(selectionCatalog,data.expectedRunSourceId,service.binding);
  const check=()=>{
   assertLease(scope,lease);assertResourceIntent(scope,resource);policyCurrent();data.checkCurrent?.();
   if(originalStatus&&service.id!==data.expectedRunSourceId&&!historicalReadSources(resource,service).includes(data.expectedRunSourceId)&&
      !(migratedStatus&&originalMigratedRunSource(selectionCatalog,data.expectedRunSourceId,service.binding)))fail('managed_compute_run_source_changed');
  };
  let payload=data.data,finishRunObservation,migratedRun,privateRun;
  let previousSourceIds=[],historicalTarget=false,takeoverUpsert=false;
  if(data.method!=='POST'||!service)fail('managed_compute_private_service_unavailable');
  if(data.mcp===true){
   if(data.target!=='/mcp'||!['initialize','tools/list','tools/call'].includes(payload?.method))fail('managed_compute_invalid_request');
   if(payload.method==='tools/call'){
    const {name,arguments:args}=payload.params||{};
    if(runMutations.has(name))return runMutation(scope,lease,service,data,...runMutations.get(name),check,grant);
    if(['prepare_run','prepare_cluster_run'].includes(name)){
     const remote=name==='prepare_cluster_run',spec=args?.spec;
     if(spec?.local_resources&&(remote||service.health?.local_compute_schema!==1))fail('managed_compute_worker_update_required');
     if(!grant||(spec?.project_id??null)!==(scope.projectId??null)||remote!==(resource.kind==='ssh')||
         !(remote?grant.clusterIds.includes(spec?.cluster_id):grant.environmentIds.includes(spec?.environment_id)))fail('managed_compute_project_grant_required');
     if(grant.conversationScoped){
      const {id:projectId,billingReceipt}=await prepareConversationRun(scope,lease,service,spec,check,data.signal);
      const {paid_conditions,...runSpec}=spec;
      privateRun={name,args:{spec:{...runSpec,...billingReceipt?{max_seconds:billingReceipt.user_max_seconds}: {},project_id:projectId}},workerProjectId:projectId,billingReceipt};
     }else if(spec.paid_conditions){
      const reply=await anchored(resource,service,'GET','/api/projects',undefined,false,10000,check);
      check();
      const policy=reply.status===200&&Array.isArray(reply.data)&&reply.data.find(row=>row.id===scope.projectId)?.policy?.cluster_queue_policies?.[spec.cluster_id];
      if(!policy?.allowed_target_ids?.includes(spec.resources?.queue_target_id)||policy.paid?.permitted!==true||policy.paid.conditions!==spec.paid_conditions.trim())
       throw Error('The requested billing terms differ from this conversation’s existing execution limits');
      const {paid_conditions,...runSpec}=spec;
      payload={...payload,params:{...payload.params,arguments:{spec:runSpec}}};
     }
    }else if(['read_log','run_status','cluster_run_status','cluster_read_log','collect_artifacts','read_artifact','read_run_input','collect_cluster_artifacts','read_cluster_input','read_cluster_result','resume_run','revise_run','revise_cluster_run'].includes(name)){
     const kind=['cluster_run_status','cluster_read_log','collect_cluster_artifacts','read_cluster_input','read_cluster_result','revise_cluster_run'].includes(name)?'cluster-run':'run';
     const readStatus=name==='run_status'||name==='cluster_run_status';
     const readOnly=name!=='resume_run'&&name!=='revise_run'&&name!=='revise_cluster_run';
     let originalSourceId;
     if(migratedStatus){
      originalSourceId=data.expectedRunSourceId;
      if(!grant||!await authorizeRun?.(scope,{sourceId:originalSourceId,resourceId:resource.resourceId,runId:args?.run_id,kind,readStatus}))
       fail('managed_compute_run_source_changed');
      migratedRun=await resolveMigratedRun({catalog:selectionCatalog,sourceId:originalSourceId,destination:service.binding,kind,
       runId:args.run_id,assertCurrent:check,request:async(method,path,body)=>{
        const observed=await anchored(resource,service,method,path,body,false,10000,check);
        if(observed.status!==200)fail('managed_compute_run_source_changed');
        return observed.data;
       }});
      if(!migratedRun||migratedRun.project_id!==(grant.conversationScoped?runProject(scope,{sourceId:originalSourceId,runId:args.run_id,kind,resourceId:resource.resourceId,readStatus}):scope.projectId)||
         !(kind==='cluster-run'?grant.clusterIds.includes(migratedRun.cluster_id):grant.environmentIds.includes(migratedRun.environment_id)))
       fail('managed_compute_run_source_changed');
     }else originalSourceId=await assertRun(scope,resource,service,args?.run_id,kind,{readOnly,readStatus});
     const forcePrivate=name==='revise_run'||name==='revise_cluster_run';
     if((grant.conversationScoped||forcePrivate)&&!migratedRun){
      const workerProjectId=grant.conversationScoped?runProject(scope,{sourceId:originalSourceId,runId:args.run_id,kind,resourceId:resource.resourceId,readStatus}):scope.projectId;
      if(!workerProjectId)fail('managed_compute_run_source_changed');
      if(!readStatus&&grant.conversationScoped){
       const observation=await anchored(resource,service,'POST',kind==='cluster-run'?'/api/cluster/observation':'/api/run/status',{run_id:args.run_id},false,10000,check);
       check();
       if(observation.status!==200||observation.data?.id!==args.run_id||observation.data.project_id!==workerProjectId)fail('managed_compute_run_source_changed');
      }
      privateRun={name,args,workerProjectId};
     }
     if(originalStatus&&originalSourceId!==data.expectedRunSourceId)fail('managed_compute_run_source_changed');
     if(readStatus)finishRunObservation=submitAttempts?.captureRead(scope,{
      sourceId:originalSourceId,observedSourceId:service.id,resourceId:resource.resourceId,runId:args.run_id,kind,
     });
    }else fail('managed_compute_invalid_request');
   }
  }else{
   if(!/^\/api\/managed-schedules\/(?:upsert|stop|status)$/.test(data.target)||!payload||
      ['previousSourceIds','existingOnly','replayOnly'].some(field=>Object.hasOwn(payload,field)))fail('managed_compute_invalid_request');
   previousSourceIds=historicalReadSources(resource,service);
   historicalTarget=payload.sourceId!==service.id;
   if(historicalTarget&&!previousSourceIds.includes(payload.sourceId))fail('managed_compute_invalid_request');
   if(service.health?.managed_schedule_schema!==1)fail('managed_compute_worker_update_required');
   if(data.target.endsWith('/upsert')){
    const scheduleRun=payload.scope?.runId;
    const ownerProject=scheduleRun?runProject(scope,{sourceId:payload.sourceId,runId:scheduleRun})||scope.projectId:parentlessScheduleProject(scope);
    if(!ownerProject||payload.scope?.projectId!==ownerProject||payload.scope?.taskId!==scheduleOwnerId(scope)||payload.scope?.threadId!==scope.threadId||payload.scope?.provider!==scope.provider)fail('managed_compute_project_grant_required');
    if(!scheduleRun&&!scope.projectId&&!historicalTarget){
     const project={id:ownerProject,name:ownerProject,conversation_scope:{owner:runOwner(scope),workflow:scope.taskId||'chat',purpose:'wake'},
      policy:{engines:[],gpus:[],max_seconds:1,max_concurrent:1,input_roots:[path.posix.join(service.binding.root,'projects',ownerProject,'inputs')],environments:[],clusters:[]}};
     const reply=await anchored(resource,service,'POST','/api/projects',project,false,10000,check);
     check();
     if(reply.status!==200||reply.data?.id!==ownerProject||!equal(reply.data.conversation_scope,project.conversation_scope)||!equal(reply.data.policy,project.policy))fail('managed_compute_run_source_changed');
    }
    if(historicalTarget){
     if(!id(payload.scheduleId)||!Number.isSafeInteger(payload.expectedRevision)||
        !await authorizeSchedule?.(scope,{sourceId:payload.sourceId,scheduleId:payload.scheduleId}))fail('managed_compute_project_grant_required');
     payload={...payload,existingOnly:true};
    }else{
     if(payload.scope.runId){
      const original=await assertRun(scope,resource,service,payload.scope.runId,resource.kind==='ssh'?'cluster-run':'run',{readOnly:true});
      if(original!==service.id){previousSourceIds=[original];payload={...payload,replayOnly:true};}
     }
     if(previousSourceIds.length)payload={...payload,previousSourceIds};
    }
    takeoverUpsert=historicalTarget||!!previousSourceIds.length;
   }else if(!authorizeSchedule||!await authorizeSchedule(scope,payload))fail('managed_compute_project_grant_required');
  }
  check();
  const checkScheduleSource=()=>{
   if(data.mcp!==true&&(historicalTarget||takeoverUpsert)){
    const active=historicalReadSources(resource,service);
    if((historicalTarget?[payload.sourceId]:previousSourceIds).some(sourceId=>!active.includes(sourceId)))fail('managed_compute_service_changed');
   }
  };
  const beforeDispatch=health=>{
   check();privateRun?.billingReceipt?.assertCurrent();
   if(data.mcp!==true&&health?.managed_schedule_schema!==1)fail('managed_compute_worker_update_required');
   if(takeoverUpsert&&health?.managed_schedule_takeover_schema!==1)fail('managed_compute_worker_update_required');
   checkScheduleSource();
   if(data.mcp!==true)data.beforeScheduleDispatch?.();
    data.onDispatch?.();
  };
  let verified;
  try{
   if(migratedRun){
    // The archived worker has read-only desktop routes. Keep the MCP caller's original run identity in its receipt.
    const path=migratedRun.migration_origin.kind==='cluster-run'?'/api/cluster/status':'/api/run/status';
    const reply=await anchored(resource,service,'POST',path,{run_id:migratedRun.id},false,data.timeoutMs,beforeDispatch);
    check();
    const run=reply.data;
    if(reply.status!==200||run?.id!==migratedRun.id||run.project_id!==migratedRun.project_id||
       !equal(run.migration_origin,migratedRun.migration_origin))fail('managed_compute_run_source_changed');
    const text=JSON.stringify({...run,id:migratedRun.migration_origin.run_id});
    verified={status:200,data:{jsonrpc:'2.0',id:payload.id,result:{isError:false,content:[{type:'text',text}]}}};
    return {...verified,observedSourceId:service.id,observedRunId:run.id};
   }
   const response=privateRun?await privateRunRequest(resource,service,privateRun.name,privateRun.args,payload.id,data.timeoutMs,beforeDispatch,privateRun.workerProjectId):
    await anchored(resource,service,data.method,data.target,payload,data.mcp===true,data.timeoutMs,beforeDispatch);
   check();
   checkScheduleSource();
   if(takeoverUpsert&&response.status===200){
    const permitted=historicalTarget?[payload.sourceId]:payload.replayOnly?previousSourceIds:[payload.sourceId,...previousSourceIds];
    if(!permitted.includes(response.data?.sourceId))fail('managed_compute_service_changed');
   }
   if(privateRun?.billingReceipt&&response.status===200){
    privateRun.billingReceipt.assertCurrent();
    const {assertCurrent,...billing}=privateRun.billingReceipt;
    const content=response.data.result.content[0];
    content.text=JSON.stringify({...JSON.parse(content.text),billing});
   }
   verified=response;return originalStatus?{...response,observedSourceId:service.id}:response;
  }finally{finishRunObservation?.(verified,payload.id);}
 }

 function confirmAlias(scope,data){
  exact(data,['resourceId','alias'],['resourceId']);liveScope(scope);
  intent.confirmChoice(scope,data);
 }
 function currentChoice(scope,choice){
  liveScope(scope);
  const resource=resources.get(choice.resourceId);
  return !!resource&&resource.targetFingerprint===choice.targetFingerprint&&visible(resource);
 }
 function bindComputeChoice(scope,offered){
  liveScope(scope);
  return intent.bindComputeChoice(scope,offered,choice=>currentChoice(scope,choice));
 }
 function bindResourceQuestion(scope,question){
  liveScope(scope);
  return intent.bindResourceQuestion(scope,question,choice=>currentChoice(scope,choice));
 }
 function capture(provider,threadId){
  const owned=[...leases.values()].filter(lease=>lease.scope.provider===provider&&lease.scope.threadId===threadId&&hasLease(lease));
  const bindings=owned.map(lease=>({id:lease.resource.resourceId,profileVersion:lease.resource.profileVersion,
   target:lease.resource.targetFingerprint,connectionId:lease.resource.connectionId??null,
   command:!!lease.command,service:lease.service?.id??null,terminal:readyShell(lease)?.sessionId??null}));
  const roadmapBindings=owned.map((lease,i)=>Object.freeze({...bindings[i],serviceGeneration:lease.service?.generation??null,leaseId:lease.id,workspaceId:lease.resource.workspaceRegistration?.workspaceId??null}));
  return {resources:owned.map(lease=>view(lease.resource)),bindings,roadmapBindings,assertCurrent(){
   for(const lease of owned){
    current(lease.resource);
    if(!hasLease(lease)||leases.get(lease.key)!==lease)fail('managed_compute_resource_lease_changed');
   }
  }};
 }
 function needsExplicitResource(scope,{readAliases=true}={}){
  if(!scope?.threadId)return false;
  const turn=intent.current(scope);
  if(capture(scope.provider,scope.threadId).resources.length>0)return true;
  if(hosting.list().some(record=>record.leases[hostedLeaseKey(scope)]?.projectId===projectOf(scope)))return true;
  if(!turn)return false;
  if(turn.named.length||turn.retained.length||turn.ambiguous.length)return true;
  if(readAliases){
   try{if(aliases?.list?.(()=>scope.checkCurrent?.()===true).some(alias=>requestsComputeName(turn.message,alias)))return true;}
   catch{return true;}
  }
  return !!(turn.pending||turn.answer||
   [...resources.values()].some(resource=>requestsComputeName(turn.message,normalizeComputeAlias(resource.name)))||
   /(?:用|使用|在|选择|选用|指定|切换到)[^。！？\n]{0,64}(?:集群|本地|\bwsl\b|\bssh\b)|\b(?:use|run on|choose|select)\b[^.!?\n]{0,64}\b(?:cluster|wsl|ssh|local)\b/u.test(turn.message));
 }

 async function eligibleForWake(scope,sourceId){
  liveScope(scope);
  const matches=()=>[...resources.values()].filter(item=>saved(item)&&item.serviceStatus==='ready'&&item.service&&
   (item.service.id===sourceId||historicalReadSources(item,item.service).includes(sourceId)));
  const candidates=matches(),resource=candidates[0],service=resource?.service;
  // A false decision discards and acknowledges a wake. An unavailable route or
  // unreadable policy keeps the original delivery pending for a later check.
  if(candidates.length!==1)fail('managed_compute_service_changed');
  const lease=conversationLease(scope,resource);
  const authorized=lease?.service===service&&await allowed(scope,resource,'service')
   ?await eligibleProject(scope,resource,{required:true,conversation:true,check:()=>assertLease(scope,lease)})
   :scope.projectId?await eligibleProject(scope,resource,{required:true}):false;
  const checked=matches();
  if(resource.service!==service||checked.length!==1||checked[0]!==resource)fail('managed_compute_service_changed');
  return authorized;
 }

 function remove(resource,{preserve=false,detach=false}={}){
  if(resources.get(resource.resourceId)!==resource)return Promise.resolve([]);
  upgradeReviews.forget(resource.resourceId);
  resources.delete(resource.resourceId);resource.service?.close?.();resource.service=null;
  const closing=[...leases.values()].filter(lease=>lease.resource===resource).map(lease=>{
   if(detach)leases.delete(lease.key);
   return retire(lease,{preserve});
  });
  changed();return Promise.allSettled(closing);
 }
 function revokeConnection({connectionId}){
  publishing.delete(connectionId);
  recoveryCandidates.delete(connectionId);
  for(const record of hosting.list()){
   if(record.connectionId!==connectionId)continue;
   for(const row of Object.values(record.leases))intent.releaseChannel(row,'ssh:'+record.profileId);
   hosting.forget(record);
  }
  return Promise.all([...resources.values()].filter(resource=>resource.connectionId===connectionId).map(remove));
 }
 function confirmConnectionClosed(connectionId){
  for(const lease of leases.values())if(lease.resource.connectionId===connectionId){cancelAcquisitions(lease.scope,lease.resource.resourceId);leases.delete(lease.key);}
  changed();
 }
 async function observe(resource){
  if(scheduledSweeps.has(resource))return scheduledSweeps.get(resource);
  const checked=(async()=>{
   try{current(resource,{observe:true});}
   catch{await remove(resource,{preserve:true,detach:true});return;}
   if(resource.kind==='ssh'){
    const state=await checkConnection(resource,{observe:true}).catch(()=> 'unknown');
    if(stopped||resources.get(resource.resourceId)!==resource)return;
    if(state==='lost'){
     onConnectionLost(resource.connectionId);
     await remove(resource,{preserve:true,detach:true});return;
    }
    const unconfirmed=state!=='authenticated';
    if(!!resource.unconfirmed!==unconfirmed){resource.unconfirmed=unconfirmed;changed();}
    if(unconfirmed)return;
   }
   const service=resource.service;
   if(service){
    try{await service.verify();}
    catch(error){
     // The broker timed out before forwarding the health request. Keep the
     // verified source so the next operation can check the same channel again.
     if(resource.kind==='ssh'&&error?.message==='ssh_control_timeout')return;
     discardService(resource,service,error,'health_check');
     if(resource.kind!=='ssh'&&!resource.service)await remove(resource);
    }
   }
   if(resource.pendingRecovery)await recoverLeases(resource);
  })();scheduledSweeps.set(resource,checked);
  try{await checked;}finally{scheduledSweeps.delete(resource);}
 }
 function touch(provider,threadId){
  for(const lease of leases.values())if(lease.scope.provider===provider&&lease.scope.threadId===threadId&&!lease.releasing)lease.touchedAt=now();
 }
 function assertProfileEnvironmentUpdate(previous){
  const resource=resources.get('ssh:'+previous.id);
  if(resource&&(resource.service||resource.preparing))fail('compute_profile_environment_in_use');
 }
 function profileEnvironmentUpdated(previous,saved,adopted){
  assertProfileEnvironmentUpdate(previous);
  const ids=Array.isArray(adopted?.connectionIds)?adopted.connectionIds:[];
  const fingerprint=resourceFingerprint(saved);
  let updated=hosting.updateProfileVersion(saved.id,previous.version,saved.version,fingerprint,ids);
  const resource=resources.get('ssh:'+saved.id);
  if(resource&&resource.profileVersion===previous.version&&resource.targetFingerprint===fingerprint&&(!ids.length||ids.includes(resource.connectionId))){
   resource.profileVersion=saved.version;
   resource.profile=structuredClone(saved);
   resource.name=saved.name;
   resource.serviceStatus='configuration_required';
   delete resource.serviceError;
   delete resource.serviceFailure;
   const hosted=hosting.get(saved.id);
   if(hosted)resource.hosting=hosted;
   updated=true;
  }
  for(const [connectionId,candidate] of recoveryCandidates){
   if(candidate.data?.profileId!==saved.id||candidate.data.profileVersion!==previous.version||ids.length&&!ids.includes(connectionId))continue;
   candidate.data.profileVersion=saved.version;
   candidate.record=hosting.get(saved.id)||candidate.record;
  }
  if(updated)changed();
 }
 function forgetProfile(profileId){
  const record=hosting.get(profileId);
  if(record)hosting.forget(record);
  for(const [connectionId,candidate] of recoveryCandidates){
   if(candidate.data?.profileId===profileId)recoveryCandidates.delete(connectionId);
  }
  changed();
 }
 function forget(provider,threadId){
  intent.forget(provider,threadId);
  cancelAcquisitions({provider,threadId});
  const owner={provider,threadId};
  for(const record of hosting.list())if(record.leases[hostedLeaseKey(owner)])hosting.setLease(record,owner,null);
  return Promise.allSettled([...leases.values()].filter(lease=>lease.scope.provider===provider&&lease.scope.threadId===threadId).map(retire));
 }
 async function sweep({idleMs=3600000}={}){
  if(stopped)return;
  await Promise.allSettled([...resources.values()].map(observe));
  const retiring=[];
  for(const lease of leases.values()){
   if(lease.releaseUnknown)retiring.push(retire(lease));
   else if(!lease.releasing){
    const terminal=lease.terminal;
    if(!lease.resource.unconfirmed&&!busy(lease.scope)&&now()-lease.touchedAt>=idleMs)retiring.push(retire(lease));
    else if(terminal?.closeUnknown)retiring.push(closeTerminal(lease,terminal,{retry:true}));
    else if(!lease.resource.unconfirmed&&!busy(lease.scope)&&terminal?.shell&&now()>=terminal.shell.expiresAt){
     clearRetainedChannel(lease,'terminal');retiring.push(closeTerminal(lease,terminal,{retry:true}));
    }
   }
  }
  await Promise.allSettled(retiring);
  for(const [connectionId,candidate] of recoveryCandidates){
   if(hosting.get(candidate.data.profileId)!==candidate.record)recoveryCandidates.delete(connectionId);
  }
  await Promise.allSettled([...recoveryCandidates.values()].map(({data,loginRequestId})=>restoreHosted(data,loginRequestId)));
 }
 function stop(){
  stopped=true;publishing.clear();loginStarts.clear();recoveryCandidates.clear();intent.clear();
  return Promise.allSettled([...resources.values()].map(resource=>remove(resource,{preserve:true})));
 }
 const owns=name=>tools.some(tool=>tool.name===name);
 function callTool(name,args,scope,options){
  if(name==='list_compute_resources'){exact(args,[]);return list(scope);}
  if(name==='acquire_compute_resource'){
   exact(args,['resource_id','profile_id','alias','access']);
   return acquire(scope,Object.fromEntries(Object.entries(args).map(([key,value])=>[{resource_id:'resourceId',profile_id:'profileId'}[key]??key,value])),options);
  }
  if(name==='release_compute_resource'){exact(args,['resource_id'],['resource_id']);return release(scope,{resourceId:args.resource_id});}
  if(name==='run_compute_command')return runCommand(scope,args);
  return callTerminalTool(name,args,scope);
 }
 return {publish,publishWsl,adoptMigratedWorkspace,noteLogin,restoreHosted,restorePublished,configureService,serviceStatus,reviewServiceUpdate,updateService,snapshot,list,acquire,release,resolveLease,resolveSkillLibrary,queueBilling,reviewSchedulerBilling,billing,resolveService,roadmapLease,inspectService,capture,needsExplicitResource,callTerminalTool,callTool,owns,tools:()=>tools,
  terminalTools:()=>terminalTools,serviceRequest,listSources,desktopRunSource,eligibleProject,eligibleForWake,refreshService,revokeConnection,confirmConnectionClosed,confirmAlias,bindComputeChoice,bindResourceQuestion,endDeveloperAccess,isDeveloperWorkspace,
  recordUserTurn,sweep,stop,touch,forget,forgetProfile,assertProfileEnvironmentUpdate,profileEnvironmentUpdated,consoleEntries,observeConsoleLease,observeConsoleService,releaseFromConsole,detachLocalFromConsole};
}
