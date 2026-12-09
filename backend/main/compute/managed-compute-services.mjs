import {randomUUID} from 'node:crypto';
import {schedulerInspectionCapability} from '../../../contracts/compute/scheduler-observation.mjs';
import {isDeepStrictEqual as equal} from 'node:util';
import {validTaskWorkerSource, stableSshWorkerBinding} from '../../../contracts/compute/task-worker-binding.mjs';
import {normalizeSshServiceHealth,verifiedLiveSshServiceHealth} from './ssh-connection-service.mjs';
import {safeSshServiceError} from './ssh-service-state.mjs';
import {hasRegisteredOfflineEndpoint,matchesOfflineSshService,sameRegistrationIdentity} from './ssh-service-registration.mjs';
import {compareWorkerPackageVersions,prepareSshServiceResourcesAsync} from './ssh-service-resources.mjs';
import {sshSourceId,wslSourceId} from './worker-service-version.mjs';
import {WorkerClient} from './worker.mjs';
import {canReadBundledJobFormat} from '../../../contracts/compute/worker-job-format.mjs';
import {isRunObservationRequest,runObservationRequestPrefix} from '../../../desktop/platform/terminal-service/run-observation-request.mjs';

const fail=code=>{throw Error(code);};
const serviceId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const healthPath='/api/health';
const unwrap=result=>{if(result?.status!==200)fail('managed_compute_worker_request_failed');return result.data;};
const exactConnection=(resource,view)=>view?.connectionId===resource.connectionId&&view.profileId===resource.profileId&&view.profileVersion===resource.profileVersion;
const sameRepairTarget=(a,b)=>a.root===b.root&&a.port===b.port&&equal(a.hostIdentity,b.hostIdentity);
const repairableFailureCodes=new Set(['maintenance_required','worker_cache_invalid','worker_hash_mismatch','transport_cache_invalid','transport_hash_mismatch','worker_start_failed','worker_health_invalid','sqlite_unavailable']);

/** Attach private service clients to verified original workers. There is no
 * selection, global worker mutation, service update, or job replay here. */
export function createManagedComputeServices({connections,registration,source,transportSource,
 prepareResources=prepareSshServiceResourcesAsync,newWslClient=()=>new WorkerClient(),uuid=randomUUID}){
 const bundled=new Map();
 async function comparison(profile,health){
  let pending=bundled.get(profile.id);
  if(!pending){
   pending=prepareResources(source,{profileId:profile.id,transportSource,reuseOnly:true,verifiedCacheOnly:true,describePackage:true}).then(value=>({...value.payload,workerPackageVersion:value.workerPackageVersion}));
   bundled.set(profile.id,pending);
  }
  let expected;try{expected=await pending;}catch(error){bundled.delete(profile.id);throw error;}
  if(!/^[a-f0-9]{20}$/.test(expected?.expected_runtime_id||'')||!(/^[a-f0-9]{64}$/).test(expected?.runtime_manifest_sha256||''))fail('managed_compute_bundled_service_unavailable');
  const remoteRuntimeId=health?.runtimeId,remoteManifestSha256=health?.runtimeManifestSha256;
  const status=remoteRuntimeId!==expected.expected_runtime_id?'different':!remoteManifestSha256?'unconfirmed':remoteManifestSha256===expected.runtime_manifest_sha256?'current':'different';
  const release=remoteManifestSha256?compareWorkerPackageVersions(health.workerPackageVersion,expected.workerPackageVersion):undefined;
  return {status,remoteRuntimeId,remoteManifestSha256,bundledRuntimeId:expected.expected_runtime_id,bundledManifestSha256:expected.runtime_manifest_sha256,
   jobRecordsCompatible:canReadBundledJobFormat(health),...release?{release}:{}};
 }
 async function ssh(resource,profile,assertCurrent,{configure=false,repairMaintenance=false,upgrade,existingOnly=false,resumeOriginal}={}){
  const ref={connectionId:resource.connectionId},profileRef={profileId:profile.id,profileVersion:profile.version},requestBase={...ref,...profileRef};
  const workspace=resource.workspaceRegistration, discovery=workspace?.serviceObservation;
  const identityOptions={includeIdentityGeneration:true,...workspace?{workspace}:{}};
  const initial=configure?registration.read(profileRef,identityOptions):null;
  const maintenance=initial?.status==='maintenance_required';
  const sameWorkspaceHost=!!(initial?.registration&&equal(initial.registration.hostIdentity,resource.workspaceRegistration?.hostIdentity));
  const repairableMaintenance=maintenance&&(initial.reason==='configuration_changed'||repairMaintenance&&(sameWorkspaceHost||initial.reason==='registration_invalid'&&!initial.registration));
  if(configure&&repairMaintenance&&maintenance&&!repairableMaintenance)fail('ssh_service_registration_identity_changed');
  const first=!!(configure&&(initial?.status==='unconfigured'||repairableMaintenance));
  const repair=first&&sameWorkspaceHost?initial.registration:null;
  const registered=health=>registration.validateReuse(profile,health,identityOptions);
  let saved=first?null:registered();
  const namespace=workspace?.serviceNamespace || profile.id;
  if(discovery?.status==='ambiguous'||discovery?.status==='unknown')fail('ssh_service_discovery_unconfirmed');
  if(discovery?.status!=='new'&&discovery?.namespace&&discovery.namespace!==namespace)fail('ssh_service_registration_identity_changed');
  const recorded=repair||saved;
  const offlineOriginal=matchesOfflineSshService(discovery,namespace,workspace?.hostIdentity,recorded);
  if(recorded&&hasRegisteredOfflineEndpoint(discovery,namespace)&&
     (discovery.port!==recorded.port||discovery.runtimeId!==recorded.runtimeId))fail('ssh_service_registration_identity_changed');
  const restoreOriginal=first&&!recorded&&hasRegisteredOfflineEndpoint(discovery,namespace);
  if(discovery?.status==='offline'&&!offlineOriginal&&!restoreOriginal)fail(recorded?'ssh_service_registration_identity_changed':'ssh_service_existing_offline');
  const observed=discovery?.status==='existing'||restoreOriginal?discovery:null;
  if(resumeOriginal&&(!saved||saved.runtimeId!==resumeOriginal.runtimeId||!sameRepairTarget(saved,resumeOriginal)||
     observed&&observed.runtimeId!==resumeOriginal.runtimeId))fail('managed_compute_service_changed');
  if(saved&&observed&&(saved.root!==observed.root||saved.port!==observed.port||!equal(saved.hostIdentity,workspace.hostIdentity)))fail('ssh_service_registration_identity_changed');
  const adopt=!!observed&&!upgrade&&(first||saved?.runtimeId!==observed.runtimeId);
  const repairCached=!upgrade&&saved&&repairMaintenance&&(!discovery||offlineOriginal)&&equal(saved.hostIdentity,workspace?.hostIdentity);
  let replacingRegistration=!!upgrade;
  const fresh=()=>{
   assertCurrent();
   if(!saved){
    if(!equal(registration.read(profileRef,identityOptions),initial))fail('managed_compute_service_changed');
    return;
   }
   const actual=registered();
   const same=replacingRegistration?equal(saved,actual):sameRegistrationIdentity(saved,actual);
   if(!same)fail('managed_compute_service_changed');
  };
  const checkView=view=>{
   fresh();
   if(!exactConnection(resource,view))fail('managed_compute_service_changed');
   return view;
  };
  let view=checkView(await connections.serviceState(ref));
  const workspaceLaunch=discovery?.root===workspace?.root+'/.aimatterlab/job-service'?{workspaceRoot:workspace.root}:{};
  if(!existingOnly&&!upgrade&&workspaceLaunch.workspaceRoot&&view.status==='connected'&&view.serviceActive===true&&view.channelKind==='private'){
   const previous=normalizeSshServiceHealth(view),suffix='/.aimatterlab/job-service';
   if(previous.root!==discovery.root&&previous.root.endsWith(suffix)&&equal(previous.hostIdentity,workspace.hostIdentity)){
    const oldWorkspace={root:previous.root.slice(0,-suffix.length),hostIdentity:previous.hostIdentity};
    const old=registration.read(profileRef,{workspace:oldWorkspace,persistLegacy:false}).registration;
    if(!old||!sameRepairTarget(old,previous)||old.runtimeId!==previous.runtimeId)fail('managed_compute_service_changed');
    view=checkView(await connections.closeService({...ref,serviceId:view.serviceId}));
    if(view.serviceActive!==false)fail('terminal_service_unknown');
   }
  }
  const prepareBundled=async(port,previousVersion)=>{
   const {workerPackageVersion,...bootstrap}=await prepareResources(source,{profileId:namespace,...workspaceLaunch,transportSource,
    ...port!==undefined?{port}:{},...previousVersion?{describePackage:true}:{}});
   if(compareWorkerPackageVersions(previousVersion,workerPackageVersion)?.order==='remote_newer')fail('ssh_service_desktop_update_available');
   return bootstrap;
  };
  const repairVersion=repair&&(!discovery?.root||discovery.root===repair.root)?repair.workerPackageVersion:undefined;
  const prepare=()=>{
   if(adopt)return prepareResources(source,{profileId:namespace,...workspaceLaunch,transportSource,port:observed.port,reuseOnly:true,expectedRuntimeId:observed.runtimeId});
   if(saved&&!upgrade)return prepareResources(source,{profileId:namespace,...workspaceLaunch,transportSource,port:saved.port,reuseOnly:true,expectedRuntimeId:saved.runtimeId,
    ...saved.runtimeManifestSha256?{expectedRuntimeManifestSha256:saved.runtimeManifestSha256}:{}});
   return prepareBundled((repair||saved)?.port??discovery?.port,repairVersion);
  };
  let bootstrap,upgradeManifest,repairedConfigured=false;
  if(upgrade){
   const versions=await comparison(profile,saved);fresh();
   if(versions.release?.order==='remote_newer')fail('ssh_service_desktop_update_available');
   if(!saved||versions.status!=='different'||upgrade.expectedRuntimeId!==versions.remoteRuntimeId||upgrade.bundledRuntimeId!==versions.bundledRuntimeId||
      view.status!=='connected'||view.serviceActive!==true||view.channelKind!=='private'||view.serviceId!==upgrade.generation)fail('managed_compute_service_changed');
   bootstrap=await prepare();fresh();
   if(bootstrap.payload.expected_runtime_id!==versions.bundledRuntimeId)fail('managed_compute_service_changed');
   upgradeManifest=versions.bundledManifestSha256;
   const stopped=checkView(await connections.closeService({...ref,serviceId:view.serviceId}));
   if(stopped.serviceActive!==false)fail('terminal_service_unknown');
   view=stopped;
  }
  if(!existingOnly&&view.serviceActive!==true&&['idle','failed','disconnected'].includes(view.status)){
   bootstrap??=await prepare();
   fresh();
   let openError=null;
   try{
    await connections.openService({...requestBase,requestId:uuid()},
     {...bootstrap,...upgrade?{updateReview:upgrade.updateReview}:{},...adopt?{reuseOnly:true,...restoreOriginal?{startCached:true}:{}}:saved&&!upgrade?{reuseOnly:true,startCached:!resumeOriginal}:{},...profile.serviceEnvironment?{serviceEnvironment:profile.serviceEnvironment}:{}},{conversationChannel:true});
   }catch(error){
    if(!repairCached||!repairableFailureCodes.has(error?.message))throw error;
    openError=error;
   }
   view=checkView(await connections.serviceState(ref));
   if(repairCached&&view.serviceActive===false&&['idle','failed','disconnected'].includes(view.status)&&
      (openError||view.status==='failed'&&repairableFailureCodes.has(view.error?.code))){
    replacingRegistration=true;
    bootstrap=await prepareBundled(saved.port,saved.workerPackageVersion);
    fresh();
    await connections.openService({...requestBase,requestId:uuid()},
     {...bootstrap,...profile.serviceEnvironment?{serviceEnvironment:profile.serviceEnvironment}:{}},{conversationChannel:true});
    view=checkView(await connections.serviceState(ref));
    repairedConfigured=true;
   }
  }
  if(view.status==='failed'&&view.serviceActive===false&&['worker_start_failed','service_update_review_changed','service_update_inventory_unavailable','job_format_requires_finished_tasks','worker_protocol_incompatible'].includes(view.error?.code))fail(view.error.code);
  if(view.status==='failed'&&view.serviceActive===false&&view.error){
   const error=safeSshServiceError(view.error,view.servicePhase);
   throw Object.assign(Error(error.code),{serviceStartupFailure:true});
  }
  if(view.status!=='connected'||view.serviceActive!==true||view.channelKind!=='private'||!serviceId(view.serviceId))fail('managed_compute_private_service_unavailable');
  const channelId=view.serviceId;
  const forward=(method,target,data,mcp=false,timeoutMs)=>connections.privateServiceRequest({...ref,serviceId:channelId,
   requestId:(isRunObservationRequest(method,target,mcp)?runObservationRequestPrefix:'')+uuid(),
   method,target,mcp,...data!==undefined?{data}:{},...timeoutMs!==undefined?{timeoutMs}:{}});
  // The authenticated bridge READY receipt carries the verified manifest.
  // The worker HTTP health provides the live process and capability evidence.
  const ready=normalizeSshServiceHealth(view),live=unwrap(await forward('GET',healthPath,undefined,false,10000));
  fresh();
  const health=verifiedLiveSshServiceHealth(ready,live,{mismatch:'managed_compute_service_changed',requireBridgeManifest:true});
  if(resumeOriginal&&(health.runtimeId!==resumeOriginal.runtimeId||!sameRepairTarget(health,resumeOriginal)))fail('managed_compute_service_changed');
  if(workspace?.hostIdentity&&!equal(workspace.hostIdentity,health.hostIdentity))fail('ssh_service_registration_identity_changed');
  if(discovery?.root&&(health.root!==discovery.root||health.runtime!==health.root+'/runtimes/'+health.runtimeId)||
     observed&&(health.port!==observed.port||!upgrade&&health.runtimeId!==observed.runtimeId))fail('ssh_service_registration_identity_changed');
  if(upgradeManifest&&health.runtimeManifestSha256!==upgradeManifest)fail('managed_compute_service_changed');
  if(repair&&!sameRepairTarget(health,repair))fail('managed_compute_service_changed');
  if(repairedConfigured&&!sameRepairTarget(health,saved))fail('managed_compute_service_changed');
  if(first||upgrade||repairedConfigured||adopt){
   const expected=(bootstrap??await prepare()).payload;
   fresh();
   if(expected?.expected_runtime_id!==health.runtimeId||(!expected?.workspace_root||recorded||discovery?.port)&&expected?.port!==health.port||!health.runtimeManifestSha256)fail('managed_compute_service_changed');
   const requestId=uuid();
   const toolReply=await forward('POST','/mcp',{jsonrpc:'2.0',id:requestId,method:'tools/list',params:{}},true,10000);
   fresh();
   const tools=toolReply.status===200&&toolReply.data?.id===requestId&&toolReply.data.result?.tools;
   const count=Array.isArray(tools)&&tools.length>0&&tools.every(tool=>typeof tool?.name==='string')?tools.length:0;
   registration.remember(profile,health,{status:count?'ready':'warning',count},identityOptions);
   saved=registered(health);
   replacingRegistration=false;
  }else registered(health);
  const binding=stableSshWorkerBinding({kind:'ssh',profileId:profile.id,profileVersion:profile.version,...health});
  async function verify(){
   fresh();
   const observed=unwrap(await forward('GET',healthPath,undefined,false,10000));
   fresh();
   return verifiedLiveSshServiceHealth(health,observed,{mismatch:'managed_compute_service_changed',requireBridgeManifest:true});
  }
  const schedulerInspection=view.service?.bridge_capabilities?.includes(schedulerInspectionCapability)===true;
  let pending=0;
  return {id:sshSourceId(binding),generation:channelId,binding,health,verify,schedulerInspection,canUpdate:()=>pending===0,async forward(method,target,data,mcp,timeoutMs,beforeDispatch){
   fresh();pending++;
   try{
    const observed=await verify();beforeDispatch?.(observed);
    const result=await forward(method,target,data,mcp,timeoutMs);fresh();return result;
   }finally{pending--;}
  }};
 }

 async function wsl(resource,receipt,assertCurrent){
  const {distribution,root,port,runtime}=receipt,client=newWslClient();
  const binding={kind:'wsl',distribution,root,port},id=wslSourceId(binding);
  const config={distribution,workerRoot:root,workerPort:port};
  const fresh=()=>{assertCurrent();if(!client.connection||!client.matchesTarget(config))fail('managed_compute_service_changed');};
  function checkedHealth(value){
   if(value?.name!=='gpu-sampling-studio'||value.root!==root||value.runtime!==runtime||value.execution_policy!=='desktop-review-v1'||value.ssh_service===true)fail('managed_compute_service_changed');
   return value;
  }
  async function verify(){
   fresh();
   const health=checkedHealth(unwrap(await client.forward('GET',healthPath,undefined,false,10000)));
   fresh();return health;
  }
  try{
   if(!id||resource.kind!=='wsl')fail('managed_compute_service_changed');
   const result=await client.restore(config,{current:()=>{try{assertCurrent();return true;}catch{return false;}}});
   if(result.status!=='connected')fail('managed_compute_private_service_unavailable');
   const health=await verify();
   return {id,generation:uuid(),binding,health,verify,close:()=>client.close(),async forward(method,target,data,mcp,timeoutMs,beforeDispatch){
    const observed=await verify();
    beforeDispatch?.(observed);
    const response=await client.forward(method,target,data,mcp,timeoutMs);
    fresh();return response;
   }};
  }catch(error){client.close();throw error;}
 }
 async function activateMigration({ref,profile,workspace,targetRoot,targetRuntimeId,retiredRoots,guard}) {
  guard();
  const live=await connections.serviceState({connectionId:ref.connectionId});guard();
  if(!exactConnection(ref,live))fail('managed_compute_service_changed');
  if(live.serviceActive){
   const health=normalizeSshServiceHealth(live);
   if(!equal(health.hostIdentity,workspace.hostIdentity))fail('managed_compute_service_changed');
   if(retiredRoots.includes(health.root)){
    if(!serviceId(live.serviceId))fail('managed_compute_service_changed');
    const closed=await connections.closeService({connectionId:ref.connectionId,serviceId:live.serviceId});guard();
    if(closed.serviceActive!==false)fail('terminal_service_unknown');
   }else if(health.root!==targetRoot||health.runtimeId!==targetRuntimeId)fail('managed_compute_service_changed');
  }
  const client=await ssh({...ref,workspaceRegistration:workspace},profile,guard,{configure:true});
  const health=await client.verify();guard();
  if(health.root!==targetRoot||health.runtimeId!==targetRuntimeId||!equal(health.hostIdentity,workspace.hostIdentity))
   fail('managed_compute_service_changed');
  return client;
 }
 return {ssh,wsl,comparison,activateMigration};
}

export function originalBindingMatches(original,active){
 const source=original?.binding?original:{source:'authoring',binding:original};
 if(!validTaskWorkerSource(source))return false;
 if(active.kind==='ssh'){
  return source.binding.kind==='ssh'&&equal(stableSshWorkerBinding(source.binding),active);
 }
 const binding=source.binding;
 return binding.kind!=='ssh'&&binding.distribution===active.distribution&&binding.root===active.root&&binding.port===active.port;
}

export async function managedWorkerProject(scope,resource,service,assertCurrent,options){
 const observation=await observeManagedWorkerProject(scope,resource,service,assertCurrent,options);
 return observation.grant??null;
}

export async function observeManagedWorkerProject(scope,resource,service,assertCurrent,{conversation=false,projectOnly=false}={}){
 if(!service)return {access:'unobserved',reason:'service_unavailable'};
 if(!scope.projectId&&!conversation)return {access:'service_lease_required'};
 assertCurrent();
 const validId=id=>typeof id==='string'&&id.length>0;
 const invalid='managed_compute_project_receipt_invalid';
 const query=async(stage,method,target,data,decode)=>{
  let status;
  try{
   const response=await service.forward(method,target,data,false,10000,assertCurrent);
   assertCurrent();
   status=response?.status;
   if(status===401||status===403&&response.data?.error==='MCP credential is restricted to /mcp')
    fail('managed_compute_project_authentication_failed');
   if(status!==200)fail('managed_compute_project_observation_failed');
   const receipt=decode(response.data);
   if(receipt===undefined)fail(invalid);
   return receipt;
  }catch(error){
   throw Object.assign(Error(error?.message||'managed_compute_project_observation_failed',{cause:error}),{
    projectObservationStage:stage,
    projectObservationHttpStatus:Number.isInteger(status)&&status>=100&&status<=599?status:undefined,
   });
  }
 };
 const catalog=rows=>Array.isArray(rows)&&rows.every(row=>validId(row?.id))?rows:undefined;
 const targetsOf=project=>{
  const policy=project.policy;
  if(!policy||typeof policy!=='object'||Array.isArray(policy))return;
  const {clusters=[],environments}=policy;
  const targets=resource.kind==='ssh'?clusters:environments;
  if(Array.isArray(targets)&&targets.every(validId)&&(resource.kind!=='ssh'||targets.length<=128))return targets;
 };
 const project=!scope.projectId?{conversationScoped:true}:await query('project_catalog','GET','/api/projects',undefined,rows=>{
  if(!catalog(rows))return;
  const matches=rows.filter(row=>row.id===scope.projectId);
  if(!matches.length)return {access:'project_missing'};
  if(matches.length!==1)return;
  if(projectOnly)return {access:matches[0].authoring_only===true?'authoring_only':'present'};
  if(matches[0].authoring_only===true)return conversation?{conversationScoped:true,authoringOnly:true}:{access:'authoring_only'};
  const targets=targetsOf(matches[0]);
  if(resource.kind!=='ssh'&&matches[0].policy.local_compute?.purpose==='compute'&&service.health?.local_compute_schema!==1)return {access:'unobserved',reason:'local_compute_upgrade_required'};
  if(targets)return {targets};
 });
 if(project.access)return project;
 const {targets,conversationScoped,authoringOnly}=project;
 const permitted=id=>conversationScoped||targets.includes(id);
 const access=conversationScoped?'conversation':'authorized';
 const grant=conversationScoped?{conversationScoped:true}:{};
 if(!conversationScoped&&!targets.length)return {access:'not_granted'};
 if(resource.kind!=='ssh'){
  const registered=await query('environment_catalog','GET','/api/environments',undefined,catalog);
  const environmentIds=registered.filter(row=>permitted(row.id)).map(row=>row.id);
  return environmentIds.length||conversationScoped?{access,grant:{...grant,environmentIds,clusterIds:[]}}:{access:'not_granted'};
 }
 const rows=await query('cluster_catalog','GET','/api/clusters',undefined,catalog),clusterIds=[],paidQueueTargets=[];
 const host=service.binding.hostIdentity,want={root:service.binding.root,hostname:host.hostname,uid:host.uid,machineId:host.machineId};
 for(const cluster of rows){
  if(cluster.transport_kind!=='ssh-service-local'||!permitted(cluster.id))continue;
  const detail=await query('cluster_profile','POST','/api/cluster/profile',{cluster_id:cluster.id},row=>
   row&&typeof row==='object'&&!Array.isArray(row)&&row.id===cluster.id&&row.version===cluster.version&&
   row.transport_kind===cluster.transport_kind&&row.service_binding&&typeof row.service_binding==='object'&&!Array.isArray(row.service_binding)?row:undefined);
  if(equal(detail.service_binding,want)){
   clusterIds.push(cluster.id);
   if(conversation)for(const target of detail.queue_targets||[])if(target.enabled&&target.usage_class==='paid')
    paidQueueTargets.push({cluster_id:cluster.id,queue_target_id:target.id,queue:target.queue,account:target.account??null,engines:target.engines,limits:target.limits});
  }
 }
 return clusterIds.length||conversationScoped?{access,...authoringOnly?{authoringOnly}:{},grant:{...grant,environmentIds:[],clusterIds,...paidQueueTargets.length?{paidQueueTargets}:{}}}:{access:'not_granted'};
}
