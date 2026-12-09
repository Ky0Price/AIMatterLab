import path from 'node:path';
import crypto from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {actualAuthoringWorker,stableSshWorkerBinding,taskWorkerSource} from '../../../contracts/compute/task-worker-binding.mjs';
import {listWorkerRuntimeFiles,readWorkerRuntimeFile} from './worker-runtime-files.mjs';

// Pure bundled-file identity, matching install.py's POSIX path+bytes algorithm.
// This never invokes the installer or observes/changes any running service.
export function bundledWorkerRuntimeId(source){
 try{
  const names=listWorkerRuntimeFiles(source);
  if(!names.includes('bootstrap.py'))return null;
  const digest=crypto.createHash('sha256');
  // Match the installer independently of the host path separator or locale.
  for(const name of names){digest.update(name);digest.update(readWorkerRuntimeFile(source,name));}
  return digest.digest('hex').slice(0,20);
 }catch{return null;}
}

// A disconnected desktop needs no bundled/service comparison. Capture the source
// location now and retain the first real hash when version evidence is requested.
export function bindBundledWorkerRuntimeId(worker,source){
 let resolved=false,value;
 Object.defineProperty(worker,'bundledRuntimeId',{get(){
  if(!resolved){value=bundledWorkerRuntimeId(source);resolved=true;}
  return value;
 }});
}

// Call only after the connection's health/identity has been verified. No paths escape.
export function workerServiceVersionEvidence(worker){
 if(!Object.hasOwn(worker,'bundledRuntimeId'))return {}; // Non-desktop callers have no bundle evidence.
 const expected=worker.bundledRuntimeId,root=worker.identity?.root,health=worker.connection?.health;
 if(worker.identity?.kind==='ssh'){try{const identity=actualAuthoringWorker(worker);if(!/^[a-f0-9]{20}$/.test(expected)||!/^[a-f0-9]{20}$/.test(identity.runtimeId))return {serviceVersion:'unconfirmed'};return {serviceVersion:identity.runtimeId===expected?'current':'different'};}catch{return {serviceVersion:'unconfirmed'};}}
 if(!/^[a-f0-9]{20}$/.test(expected)||typeof root!=='string'||!root.startsWith('/')||health?.root!==root||typeof health.runtime!=='string')return {serviceVersion:'unconfirmed'};
 const prefix=path.posix.join(root,'runtimes')+'/';
 if(!health.runtime.startsWith(prefix)||!/^[a-f0-9]{20}$/.test(health.runtime.slice(prefix.length)))return {serviceVersion:'unconfirmed'};
 return {serviceVersion:health.runtime===prefix+expected?'current':'different'};
}

export const sshSourceId=binding=>crypto.createHash('sha256').update(JSON.stringify(['studio-worker-source-v2',binding])).digest('hex');
export const SSH_WORKER_HISTORY='managed-ssh-runtime-history';
const sha256=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const jobId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);

export function originalMigratedRunSource(catalog,sourceId,destination){
 if(!sha256(sourceId)||destination?.kind!=='ssh'||!destination.hostIdentity||!destination.root)return null;
 const remembered=catalog?.get?.(SSH_WORKER_HISTORY,sourceId);
 if(remembered?.sourceId===sourceId&&remembered.root?.startsWith('/')&&remembered.root!==destination.root&&!remembered.root.endsWith('/.aimatterlab/job-service')&&
    isDeepStrictEqual(remembered.hostIdentity,destination.hostIdentity))return remembered;
 const retired=(catalog?.list?.('ssh-service-retired-registration')??[]).filter(row=>row.targetRoot===destination.root).map(row=>row.previous);
 for(const old of [...retired,...(catalog?.list?.('ssh-service-registration')??[])]){
  if(!old||old.root===destination.root||old.root?.endsWith('/.aimatterlab/job-service')||!isDeepStrictEqual(old.hostIdentity,destination.hostIdentity))continue;
  try{
   const binding=stableSshWorkerBinding({...old,kind:'ssh',profileVersion:old.configuredAtProfileVersion});
   if(sshSourceId(binding)===sourceId)return binding;
  }catch{/* Local history without a verified binding cannot resolve a migrated run. */}
 }
 return null;
}

export async function resolveMigratedRun({catalog,sourceId,destination,kind,runId,request,assertCurrent}){
 const source=originalMigratedRunSource(catalog,sourceId,destination);
 if(!source||!['run','cluster-run'].includes(kind)||!jobId(runId))return null;
 const {hostname,uid,machineId}=source.hostIdentity;
 const identity={kind,run_id:runId,root:source.root,hostname,uid,machineId};
 assertCurrent();
 let row;
 try{row=await request('POST','/api/maintenance/migrated-run',identity);}
 finally{assertCurrent();}
 const origin=row?.migration_origin;
 if(!origin||!/^migrated-[a-f0-9]{64}$/.test(row?.id||'')||!sha256(origin.source_id)||
    Object.entries(identity).some(([field,value])=>origin[field]!==value))return null;
 return row;
}

export function rememberSshWorkerData(catalog,{sourceId,profileId,profileVersion,workspace,root,hostIdentity,jobRecordSchema=1}){
 if(!catalog?.put||!workspace?.workspaceId||!workspace.resourceId||!root||!hostIdentity||
    !isDeepStrictEqual(workspace.hostIdentity,hostIdentity)||!(/^[a-f0-9]{64}$/).test(sourceId))return;
 const previous=catalog.get(SSH_WORKER_HISTORY,sourceId);
 // The same worker data directory can be opened under two different workspace registrations.
 // Such a source alone cannot identify which workspace granted an earlier delegation.
 const workspaceId=!previous?workspace.workspaceId:previous.workspaceId===undefined?undefined:
  previous.workspaceId===workspace.workspaceId?workspace.workspaceId:null;
 catalog.put(SSH_WORKER_HISTORY,sourceId,{sourceId,profileId,profileVersion,...workspaceId!==undefined?{workspaceId}:{},
  resourceId:workspace.resourceId,root,hostIdentity,jobRecordSchema});
}
export function wslSourceId(binding){
 const {distribution,root,port}=binding||{};
 if(typeof distribution!=='string'||!distribution||typeof root!=='string'||!root.startsWith('/')||!Number.isInteger(port)||port<1024||port>65535)return null;
 return crypto.createHash('sha256').update(JSON.stringify(['studio-worker-source-v1',distribution,root,port])).digest('hex');
}

// Derive a display hint from existing saved bindings without modifying the catalog.
export function taskForRecordIndex(task){
 const binding=taskWorkerSource(task)?.binding;
 if(!binding)return task;
 if(binding.kind!=='ssh')return {...task,workerSourceId:wslSourceId(binding)};
 try{return {...task,workerSourceId:sshSourceId(stableSshWorkerBinding(binding))};}
 catch{return {...task,workerSourceId:null};}
}

// Opaque, stable identity for local drafts. Called only after health verification;
// neither paths nor credentials are exposed to the renderer.
export function workerObservationEvidence(worker){
 const capabilities=worker.connection?.health?.cluster_profile_schema===1?{clusterProfileSchema:1}:{};
 if(worker.identity?.kind==='ssh'){try{
  const binding=actualAuthoringWorker(worker),identity=worker.identity,target=worker.connectionTarget;
  const connection=identity.version===3&&/^[A-Za-z0-9_-]{1,200}$/.test(identity.connectionId||'')&&worker.connection.transport==='ssh-connection'&&target?.kind==='ssh'&&target.version===3&&target.connectionId===identity.connectionId?{connectionId:identity.connectionId}:{};
  return {...workerServiceVersionEvidence(worker),...capabilities,sourceId:sshSourceId(binding),sourceKind:'ssh',profileId:binding.profileId,profileVersion:binding.profileVersion,...connection};
 }catch{return {serviceVersion:'unconfirmed'};}}
 const identity=worker.identity,port=worker.connectionTarget?.port;
 const sourceId=identity&&worker.connection?.health?.root===identity.root?wslSourceId({...identity,port}):null;
 const source=sourceId?{sourceId}:{};
 return {...workerServiceVersionEvidence(worker),...capabilities,...source};
}

const clusterDetailRoutes=new Set([
 'GET /api/cluster-runs','POST /api/cluster/observation','POST /api/cluster/status',
 'POST /api/cluster/log','POST /api/cluster/result','POST /api/cluster/collect','POST /api/cluster/input',
]);
function supportsClusterInputRevision(health,data){
 const capability=health?.cluster_input_revision_schema;
 return [data?.changes,data?.spec].every(changes=>{
  if(!Object.hasOwn(changes??{},'input_patch'))return true;
  const patch=changes.input_patch;
  if(patch?.kind==='opes_cv_log_interval'||patch?.name==='GAScfg.yaml')
   return health?.cluster_module_config_revision_schema===1&&patch?.kind==='opes_cv_log_interval'&&patch.name==='GAScfg.yaml'&&
     Object.keys(changes).sort().join(',')==='idempotency_key,input_patch';
  return (capability===1||capability===2)&&(!Object.hasOwn(patch??{},'schema')||patch.schema===2&&capability===2);
 });
}
export const isClusterRunAction=(method,target)=>method==='POST'&&['/api/cluster/submit','/api/cluster/cancel','/api/cluster/revise'].includes(target);
export function requestClusterActionFromSource(worker,method,target,data,expectedSourceId){
 if(!isClusterRunAction(method,target))throw Error('Invalid scoped cluster action');
 return requestFromOriginalSource(worker,method,target,data,expectedSourceId);
}
export async function requestClusterDetailFromSource(worker,method,target,data,expectedSourceId,{catalog}={}){
 if(!clusterDetailRoutes.has(`${method} ${target}`)){
  throw Error('Invalid scoped cluster detail request');
 }
 // Snapshot bytes belong to the original worker, never a migration lookup.
 if(target==='/api/cluster/input'&&(!data||Object.keys(data).sort().join(',')!=='name,run_id'||
    !['run_id','name'].every(key=>typeof data[key]==='string'&&data[key].length>0&&data[key].length<=1024)||
     data.run_id.startsWith('migrated-')))throw Error('Invalid scoped cluster input');
 return requestFromOriginalSource(worker,method,target,data,expectedSourceId,'cluster',catalog);
}
const localRunRoutes=new Set(['/api/run/submit','/api/run/cancel','/api/run/revise','/api/run/resume',
 '/api/run/status','/api/run/input','/api/run/validate','/api/run/reconcile','/api/run/log','/api/run/collect','/api/run/file']);
export const isLocalRunRequest=(method,target)=>method==='GET'&&target==='/api/runs'||method==='POST'&&localRunRoutes.has(target);
export function requestLocalRunFromSource(worker,method,target,data,expectedSourceId,{catalog}={}){
 if(!isLocalRunRequest(method,target))throw Error('Invalid scoped run request');
 return requestFromOriginalSource(worker,method,target,data,expectedSourceId,'run',catalog);
}
const migratedReadRoutes=new Set(['/api/cluster/observation','/api/cluster/status','/api/cluster/log','/api/cluster/result',
 '/api/run/status','/api/run/log','/api/run/input','/api/run/file']);
async function requestFromOriginalSource(worker,method,target,data,expectedSourceId,kind='cluster',catalog){
 if(typeof expectedSourceId!=='string'||!/^[a-f0-9]{64}$/.test(expectedSourceId))throw Error('Invalid scoped '+kind+' source');
 const connection=worker.connection,epoch=worker.connectionEpoch;
 const activeSourceId=workerObservationEvidence(worker).sourceId;
 const assertSource=()=>{
  if(!connection||worker.connecting||worker.restoring||worker.connection!==connection||worker.connectionEpoch!==epoch||
     workerObservationEvidence(worker).sourceId!==activeSourceId)throw Error(kind+'_source_changed');
 };
 assertSource();
 if(activeSourceId!==expectedSourceId){
  if(!activeSourceId||!catalog||method!=='POST'||!migratedReadRoutes.has(target))throw Error(kind+'_source_changed');
  const resolved=await resolveMigratedRun({catalog,sourceId:expectedSourceId,destination:actualAuthoringWorker(worker),
   kind:kind==='cluster'?'cluster-run':'run',runId:data?.run_id,request:(...args)=>worker.request(...args),assertCurrent:assertSource});
  if(!resolved)throw Error(kind+'_source_changed');
  if(['/api/cluster/observation','/api/run/status'].includes(target))return resolved;
  try{
   const result=await worker.request(method,target,{...data,run_id:resolved.id});
   if(target==='/api/cluster/status'&&(result?.id!==resolved.id||result.project_id!==resolved.project_id||
     !isDeepStrictEqual(result.migration_origin,resolved.migration_origin)))throw Error(kind+'_source_changed');
   return result;
  }
  finally{assertSource();}
 }
 if(target==='/api/cluster/revise'&&[data?.changes,data?.spec].some(value=>value&&Object.hasOwn(value,'input_patch'))&&
    !supportsClusterInputRevision(connection.health,data))throw Error('cluster_native_revision_unsupported');
 try{
  let result=await worker.request(method,target,data);
  // Keep byte preview even when the worker cannot advertise this write slot.
   if(target==='/api/cluster/input'&&result&&Object.hasOwn(result,'module_config_revision')&&
     (data.name!=='GAScfg.yaml'||connection.health?.cluster_module_config_revision_schema!==1||result.module_config_revision?.schema!==1)){
   const {module_config_revision:_,...preview}=result;
   result=preview;
  }
  if(target==='/api/cluster/input'&&result&&Object.hasOwn(result,'revision_edit_schema')){
   const capability=connection.health?.cluster_input_revision_schema,schema=result.revision_edit_schema;
   if((capability!==1&&capability!==2)||(schema!==1&&schema!==2)||schema>capability){
    // Keep the original immutable preview on older/unknown workers; a
    // capability disagreement must not produce a writable control.
    const {revision_edit_schema:_,revision_source_pin:__,revision_nep_detail_parser:___,...preview}=result;
    return preview;
   }
  }
  return result;
 }
 finally{assertSource();}
}
