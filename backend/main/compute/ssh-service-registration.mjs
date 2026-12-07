/** Persistent setup evidence, never a live channel or execution grant. */
import {checkedSshLocations,mergeSshLocations} from '../../../contracts/compute/ssh-service-locations.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {posix} from 'node:path';
import {stableSshWorkerBinding} from '../../../contracts/compute/task-worker-binding.mjs';
import {rememberSshWorkerData,sshSourceId} from './worker-service-version.mjs';
import {isWorkerPackageVersion} from './ssh-service-resources.mjs';
const KIND='ssh-service-registration',SCHEMA=1;
const retiredKind='ssh-service-retired-registration';
const retiredKey=(profileId,health)=>createHash('sha256').update(JSON.stringify([profileId,health.root,
 health.hostIdentity.hostname,health.hostIdentity.uid,health.hostIdentity.machineId])).digest('hex');
const maintenanceCodes=new Set(['environment_activation_failed','python_start_failed','python_unsupported','sqlite_unavailable','transport_hash_mismatch','transport_cache_invalid','worker_hash_mismatch','worker_cache_invalid','namespace_unsafe','permission_denied','storage_unavailable','worker_start_failed','worker_identity_unavailable','worker_health_invalid','identity_unconfirmed','tools_unavailable','local_resources_unavailable','maintenance_required']);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);
const text=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max&&!/[\r\n\0]/.test(value);
const absolute=value=>text(value,4096)&&value.startsWith('/')&&value!=='/'&&!value.split('/').includes('..');
const fail=code=>{throw Error(code);};
function profileValid(profile){if(profile?.kind!=='ssh'||!id(profile.id)||!Number.isSafeInteger(profile.version)||profile.version<1)fail('ssh_service_registration_invalid');}
function signature(profile){
 profileValid(profile);
 const target={host:profile.host,username:profile.username,port:profile.port,ssh_client:profile.ssh_client,distribution:profile.distribution||'',identity_file:profile.identity_file||'',proxy_jump:profile.proxy_jump||[],via:profile.via||[],mode:profile.mode,environment:{python:profile.serviceEnvironment?.python||'python3',activation:profile.serviceEnvironment?.activation||''}};
 return createHash('sha256').update(JSON.stringify(target)).digest('hex');
}
function checkedHealth(value){
 const health=value?.health||value,host=health?.hostIdentity||{hostname:health?.hostname,uid:health?.uid,machineId:health?.machineId},runtimeId=health?.runtimeId||health?.runtime_id,runtimeManifestSha256=health?.runtimeManifestSha256??health?.runtime_manifest_sha256;
 if(!object(health)||health.name!=='gpu-sampling-studio'||health.execution_policy!=='desktop-review-v1'||!absolute(health.root)||!absolute(health.runtime)||!/^[a-f0-9]{20}$/.test(runtimeId||'')||!Number.isInteger(health.port)||health.port<1024||health.port>65535||!object(host)||!text(host.hostname,255)||!Number.isSafeInteger(host.uid)||host.uid<0||!text(host.machineId,256))fail('ssh_service_registration_invalid');
 if(runtimeManifestSha256!==undefined&&(!/^[a-f0-9]{64}$/.test(runtimeManifestSha256)||!runtimeManifestSha256.startsWith(runtimeId)))fail('ssh_service_registration_invalid');
 if(health.job_record_schema!==undefined&&(!Number.isSafeInteger(health.job_record_schema)||health.job_record_schema<1))fail('ssh_service_registration_invalid');
 const workerPackageVersion=runtimeManifestSha256&&isWorkerPackageVersion(health.workerPackageVersion)?health.workerPackageVersion:undefined;
 return {...health.job_record_schema!==undefined?{job_record_schema:health.job_record_schema}:{},...health.locations!==undefined?{locations:checkedSshLocations(health.locations)}:{},hostIdentity:{hostname:host.hostname,uid:host.uid,machineId:host.machineId},root:health.root,runtime:health.runtime,runtimeId,
  ...runtimeManifestSha256!==undefined?{runtimeManifestSha256}:{},...workerPackageVersion?{workerPackageVersion}:{},port:health.port};
}
function stored(value){
 if(!object(value)||value.schemaVersion!==SCHEMA||!id(value.profileId)||!Number.isSafeInteger(value.configuredAtProfileVersion)||value.configuredAtProfileVersion<1||!/^[a-f0-9]{64}$/.test(value.configurationSignature||'')||!Number.isSafeInteger(value.revision)||value.revision<1||!Number.isFinite(value.checkedAt)||value.checkedAt<=0)fail('ssh_service_registration_invalid');
 const health=checkedHealth({name:'gpu-sampling-studio',execution_policy:'desktop-review-v1',...value});
 const tools=value.tools?.status==='ready'&&Number.isSafeInteger(value.tools.count)&&value.tools.count>0?{status:'ready',count:value.tools.count}:value.tools?.status==='legacy_not_recorded'?{status:'legacy_not_recorded'}:null;
 if(!tools)fail('ssh_service_registration_invalid');
 if(value.maintenance!==undefined&&(!object(value.maintenance)||!maintenanceCodes.has(value.maintenance.code)))fail('ssh_service_registration_invalid');
 if(value.identityGeneration!==undefined&&
    (typeof value.identityGeneration!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.identityGeneration)))fail('ssh_service_registration_invalid');
 return {schemaVersion:SCHEMA,profileId:value.profileId,configuredAtProfileVersion:value.configuredAtProfileVersion,configurationSignature:value.configurationSignature,identityGeneration:value.identityGeneration,revision:value.revision,checkedAt:value.checkedAt,...health,tools,...Array.isArray(value.toolWarnings)&&value.toolWarnings.includes('tools_unavailable')?{toolWarnings:['tools_unavailable']}:{},...value.maintenance?{maintenance:{code:value.maintenance.code}}:{}};
}
const publicRecord=(value,includeIdentityGeneration)=>{const {configurationSignature,identityGeneration,...record}=value;return structuredClone(includeIdentityGeneration?{...record,identityGeneration}:record);};
export const sameRegistrationIdentity=(expected,actual)=>
 ['profileId','root','runtime','runtimeId','runtimeManifestSha256','port','identityGeneration'].every(key=>expected[key]===actual[key])&&
 equal(expected.hostIdentity,actual.hostIdentity);
export function matchesOfflineSshService(observed,namespace,hostIdentity,recorded){
 return observed?.status==='offline'&&observed.namespace===namespace&&!!observed.root&&
  observed.root===recorded?.root&&equal(hostIdentity,recorded.hostIdentity);
}
export function hasRegisteredOfflineEndpoint(observed,namespace){
 return observed?.status==='offline'&&observed.namespace===namespace&&observed.registeredEndpoint===true&&
  absolute(observed.root)&&/^[a-f0-9]{20}$/.test(observed.runtimeId||'')&&Number.isInteger(observed.port)&&
  observed.port>=1024&&observed.port<=65535;
}
export function createSshServiceRegistration({catalog,profiles,legacyBinding=()=>null,selectedWorkspace=()=>null,resolveHistoricalWorkspace,now=Date.now}){
 if(!catalog?.get||!catalog?.put||!profiles?.read||!profiles?.list)fail('ssh_service_registration_invalid');
 function selected(request){if(!object(request)||Object.keys(request).some(key=>!['profileId','profileVersion'].includes(key))||!id(request.profileId)||!Number.isSafeInteger(request.profileVersion)||request.profileVersion<1)fail('ssh_service_registration_invalid');const profile=profiles.read({id:request.profileId,version:request.profileVersion});profileValid(profile);return profile;}
 const scopedKey=(profile,workspace)=>retiredKey(profile.id,{root:workspace.root+'/.aimatterlab/job-service',hostIdentity:workspace.hostIdentity});
 function recordFor(profile,workspace,persistLegacy){
  if(workspace){
   const key=scopedKey(profile,workspace),raw=catalog.get(KIND,key);
   if(raw)return {key,raw};
  }
  const key=profile.id,raw=catalog.get(KIND,key)??legacyRegistration(profile,false);
  if(workspace&&raw){
   const namespace=workspace.serviceNamespace??profile.id;
   if(!equal(raw.hostIdentity,workspace.hostIdentity)||!raw.root?.endsWith('/.local/state/gpu-sampling-studio/ssh-services/'+namespace))return {};
  }
  if(raw&&persistLegacy&&!catalog.get(KIND,key))return {key,raw:legacyRegistration(profile,true)};
  return {key,raw};
 }
 function legacyRegistration(profile,persist){
  const legacy=legacyBinding();if(legacy?.kind!=='ssh'||legacy.version!==2||legacy.profileId!==profile.id||legacy.profileVersion!==profile.version||!Number.isFinite(legacy.checkedAt)||legacy.checkedAt<=0)return null;
  let health;try{health=checkedHealth(legacy.health||legacy);}catch{return null;}
  if(catalog.get(retiredKind,retiredKey(profile.id,health)))return null;
  // A legacy descriptor without its actual port/health is not setup evidence.
  const value={schemaVersion:SCHEMA,profileId:profile.id,configuredAtProfileVersion:profile.version,configurationSignature:signature(profile),revision:1,checkedAt:legacy.checkedAt,...health,tools:{status:'legacy_not_recorded'}};
  if(persist){value.identityGeneration=randomUUID();catalog.put(KIND,profile.id,value);}
  return value;
 }
 function read(request,{includeIdentityGeneration=false,persistLegacy=true,workspace}={}){
  const profile=selected(request);const {raw}=recordFor(profile,workspace??selectedWorkspace(profile),persistLegacy);let registration;
  if(!raw)return {status:'unconfigured',profileId:profile.id,profileVersion:profile.version};
  try{registration=stored(raw);if(registration.profileId!==profile.id)throw Error();}catch{return {status:'maintenance_required',reason:'registration_invalid',profileId:profile.id,profileVersion:profile.version};}
  const changed=registration.configurationSignature!==signature(profile),maintenance=changed||!!registration.maintenance&&registration.maintenance.code!=='tools_unavailable';
  return {status:maintenance?'maintenance_required':'configured',...maintenance?{reason:changed?'configuration_changed':registration.maintenance.code}:{},profileId:profile.id,profileVersion:profile.version,registration:publicRecord(registration,includeIdentityGeneration)};
 }
 function remember(profile,health,tools,{workspace=selectedWorkspace(profile)}={}){
  profileValid(profile);const current=profiles.read({id:profile.id,version:profile.version});if(signature(current)!==signature(profile))fail('ssh_service_registration_changed');
  const observed=checkedHealth(health);if(!['ready','warning'].includes(tools?.status)||!Number.isSafeInteger(tools.count)||tools.count<0||tools.status==='ready'&&tools.count<1)fail('ssh_service_registration_invalid');
  const target=workspace?.root+'/.aimatterlab/job-service',physical=observed.root===target;
  if(workspace&&(!equal(observed.hostIdentity,workspace.hostIdentity)||!physical&&
      !observed.root.endsWith('/.local/state/gpu-sampling-studio/ssh-services/'+(workspace.serviceNamespace??profile.id))))fail('ssh_service_registration_identity_changed');
  const key=physical?scopedKey(profile,workspace):profile.id;
  let revision=1,previous;const old=catalog.get(KIND,key);if(old){try{previous=stored(old);revision=previous.revision+1;}catch{revision=1;}}
  const sameIdentity=previous?.profileId===profile.id&&previous.configurationSignature===signature(profile)&&['root','runtime','runtimeId','port'].every(key=>previous[key]===observed[key])&&['hostname','uid','machineId'].every(key=>previous.hostIdentity[key]===observed.hostIdentity[key]);
  // The bridge and the worker can report different subsets of the same runtime evidence.
  if(sameIdentity)for(const field of ['runtimeManifestSha256','job_record_schema','workerPackageVersion']){
   if(previous[field]===undefined)continue;
   if(observed[field]!==undefined&&observed[field]!==previous[field])fail('ssh_service_registration_identity_changed');
   observed[field]=previous[field];
  }
  const sameHost=previous?.profileId===profile.id&&previous.configurationSignature===signature(profile)&&previous.root===observed.root&&equal(previous.hostIdentity,observed.hostIdentity);
  if(sameHost){const locations=mergeSshLocations(previous.locations,observed.locations);if(locations)observed.locations=locations;}
  // A refresh updates the evidence revision. Identity transitions start a new
  // generation so returning to a prior target cannot revive an old lease.
  const sameGeneration=sameIdentity&&previous.runtimeManifestSha256===observed.runtimeManifestSha256;
  const identityGeneration=sameGeneration?previous.identityGeneration:randomUUID();
  const value=stored({schemaVersion:SCHEMA,profileId:profile.id,configuredAtProfileVersion:profile.version,
   configurationSignature:signature(profile),identityGeneration,revision,checkedAt:now(),...observed,
   tools:tools.count?{status:'ready',count:tools.count}:{status:'legacy_not_recorded'},
   ...tools.status==='warning'?{toolWarnings:['tools_unavailable']}:{},
  });
  // Independent SSH maintenance can replace this receipt before hosted resources reopen.
  // Preserve the old identity while its registration and workspace can still be verified.
  if(resolveHistoricalWorkspace&&sameHost&&previous.runtimeId!==observed.runtimeId&&
     previous.configuredAtProfileVersion===profile.version&&(previous.job_record_schema??1)===(observed.job_record_schema??1)){
   const binding=stableSshWorkerBinding({...previous,kind:'ssh',profileVersion:profile.version});
   const proof={sourceId:sshSourceId(binding),profileId:profile.id,profileVersion:profile.version,hostIdentity:binding.hostIdentity};
   const workspace=resolveHistoricalWorkspace(binding.root.endsWith('/.aimatterlab/job-service')?{...proof,serviceRoot:binding.root}:proof);
   if(workspace)rememberSshWorkerData(catalog,{...proof,workspace,root:binding.root,jobRecordSchema:previous.job_record_schema});
  }
  catalog.put(KIND,key,value);return read({profileId:profile.id,profileVersion:profile.version},{workspace});
 }
 function validateReuse(profile,health,options){
  profileValid(profile);const view=read({profileId:profile.id,profileVersion:profile.version},options);if(view.status!=='configured')fail(view.status==='unconfigured'?'ssh_service_registration_required':'ssh_service_maintenance_required');
  if(health!==undefined){
   const actual=checkedHealth(health),expected=view.registration;
   const formatChanged=actual.job_record_schema!==undefined&&expected.job_record_schema!==undefined&&actual.job_record_schema!==expected.job_record_schema;
   if(formatChanged||['root','runtime','runtimeId','port'].some(key=>actual[key]!==expected[key])||
      expected.runtimeManifestSha256!==undefined&&actual.runtimeManifestSha256!==expected.runtimeManifestSha256||
      !equal(actual.hostIdentity,expected.hostIdentity))fail('ssh_service_registration_identity_changed');
  }
  return view.registration;
 }
 function validateReconciliation(profile,expected){
  profileValid(profile);const view=read({profileId:profile.id,profileVersion:profile.version});
  if(view.status!=='configured'&&!(view.status==='maintenance_required'&&view.reason==='worker_health_invalid'))fail('ssh_service_maintenance_required');
  if(!view.registration||!equal(view.registration,expected))fail('ssh_service_registration_changed');
  return view.registration;
 }
 function reconcileCurrent(profile,expected,health,tools){
  const previous=validateReconciliation(profile,expected),observed=checkedHealth(health);
  if(observed.root!==previous.root||observed.port!==previous.port||!equal(observed.hostIdentity,previous.hostIdentity)
      ||posix.normalize(observed.root)!==observed.root||observed.root.endsWith('/')||observed.runtime!==observed.root+'/runtimes/'+observed.runtimeId
      ||observed.runtimeManifestSha256===undefined||health.runtimeSourceScope!=='verified-cached-manifest')fail('ssh_service_registration_identity_changed');
  return remember(profile,health,tools);
 }
 function rememberVerifiedReuse(profile,expected,health,tools){
  const previous=validateReconciliation(profile,expected),observed=checkedHealth(health);
  if(['root','runtime','runtimeId','port'].some(key=>observed[key]!==previous[key])||!equal(observed.hostIdentity,previous.hostIdentity)||previous.runtimeManifestSha256!==undefined&&observed.runtimeManifestSha256!==previous.runtimeManifestSha256)fail('ssh_service_registration_identity_changed');
  return remember(profile,health,tools);
 }
 function markMaintenance(profile,code){
  profileValid(profile);profiles.read({id:profile.id,version:profile.version});
  if(code==='ssh_service_registration_identity_changed')code='identity_unconfirmed';
  if(!maintenanceCodes.has(code))return read({profileId:profile.id,profileVersion:profile.version});
  const {key,raw}=recordFor(profile,selectedWorkspace(profile),false);
  if(raw){
   let value;try{value=stored(raw);}catch{return read({profileId:profile.id,profileVersion:profile.version});}
   if(value.profileId!==profile.id)fail('ssh_service_registration_invalid');
   const identityGeneration=code==='tools_unavailable'?value.identityGeneration:randomUUID();
   catalog.put(KIND,key,{...value,identityGeneration,revision:value.revision+1,maintenance:{code}});
  }
  return read({profileId:profile.id,profileVersion:profile.version});
 }
 function list(){return profiles.list({kind:'ssh'}).map(profile=>read({profileId:profile.id,profileVersion:profile.version}));}
 function archiveRetiredSource(profile,host,sources,targetRoot){
  // A peer or an earlier desktop can still have the retired receipt under a different profile alias.
  const rows=catalog.list?.(KIND)??[];
  const previous=catalog.get(KIND,profile.id)??legacyRegistration(profile,false);
  if(previous)rows.push({...previous,id:profile.id});
  for(const row of rows){
   if(!row||row.root===targetRoot||!sources.includes(row.root)||!equal(row.hostIdentity,host))continue;
   const {id:key,...record}=row;
   const owner=record.profileId;
   catalog.put(retiredKind,retiredKey(owner,record),{previous:record,targetRoot,archivedAt:now()});
   catalog.remove(KIND,key??owner);
  }
 }
 return {read,remember,list,validateReuse,validateReconciliation,reconcileCurrent,rememberVerifiedReuse,markMaintenance,archiveRetiredSource};
}
