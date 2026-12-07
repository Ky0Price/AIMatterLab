import {isDeepStrictEqual} from 'node:util';

const referenceFields=['connectionId','profileId','profileVersion'];
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const sourceId=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const record=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const invalid=()=>{throw Error('invalid_managed_run_observation');};

function reference(value){
 if(!record(value)||!identifier(value.connectionId)||!identifier(value.profileId)||!Number.isSafeInteger(value.profileVersion)||value.profileVersion<1)invalid();
 return Object.fromEntries(referenceFields.map(key=>[key,value[key]]));
}

const operations={
 local:{status:'status',log:'log',artifacts:'collect',file:'file'},
 cluster:{observation:'observation',inspect:'status',log:'log',registeredFiles:'result',registeredFile:'result'}
};
const artifactName=value=>typeof value==='string'&&value.length<=4096&&!/[\\\x00]/.test(value)&&
 value.split('/').every(part=>part&&part!=='.'&&part!=='..');
const routeUnavailable=error=>/unknown route|not found|404|unsupported.*route/i.test(error?.message);

export function registerManagedRunRecords({handle,desktopRunSource,bundledRuntimeId,onInspect=()=>{}}){
 handle('compute.managed.runRecords',async value=>{
  const ref=reference(value);
  if(Object.keys(value).length!==referenceFields.length)invalid();
  const source=desktopRunSource(ref);
  if(!source)return null;
  const [local,cluster,comparison]=await Promise.allSettled([
   source.request('GET','/api/runs'),source.request('GET','/api/cluster-runs'),source.comparison?.()
  ]);
  source.check();
  const rows=[local,cluster].map(entry=>entry.status==='fulfilled'&&Array.isArray(entry.value)?entry.value:null);
  const expected=bundledRuntimeId(),observed=source.runtimeId;
  const serviceVersion=/^[a-f0-9]{20}$/.test(expected??'')&&/^[a-f0-9]{20}$/.test(observed??'')?
   expected===observed?'current':'different':'unconfirmed';
  const release=comparison.status==='fulfilled'?comparison.value?.release:undefined;
  return {sourceId:source.id,generation:source.generation,serviceVersion,local:rows[0],cluster:rows[1],...release?{release}:{}};
 });
 handle('compute.managed.readRun',async value=>{
  const ref=reference(value),{sourceId:expected,originalSourceId,generation,runId,kind,operation,name,offset}=value;
  const kindRoutes=Object.hasOwn(operations,kind)?operations[kind]:null;
  if(!kindRoutes||!Object.hasOwn(kindRoutes,operation)||!sourceId(expected)||!identifier(generation)||!identifier(runId))invalid();
  const registered=kind==='cluster'&&['registeredFiles','registeredFile'].includes(operation);
  const extra=registered?['projectId','clusterId',...operation==='registeredFile'?['name']:[]]:operation==='file'?['name']:kind==='local'&&operation==='log'?['offset']:[];
  const keys=[...referenceFields,'sourceId','generation','runId','kind','operation',...extra];
  if(Object.keys(value).some(key=>key!=='originalSourceId'&&!keys.includes(key))||keys.some(key=>!Object.hasOwn(value,key))||
     Object.hasOwn(value,'originalSourceId')&&!sourceId(originalSourceId))invalid();
  if(registered&&(!identifier(value.projectId)||!identifier(value.clusterId)))invalid();
  if(extra.includes('name')&&!artifactName(name)||extra.includes('offset')&&(!Number.isSafeInteger(offset)||offset<0))invalid();
  const source=desktopRunSource(ref);
  if(source?.id!==expected||source.generation!==generation)throw Error('managed_compute_service_changed');
  let targetId=runId,migrated;
  if(originalSourceId&&originalSourceId!==expected){
   migrated=await source.resolveOriginal?.(originalSourceId,kind==='cluster'?'cluster-run':'run',runId);
   source.check();
   if(!migrated)throw Error('managed_compute_run_source_changed');
   if(operation==='status'||operation==='observation')return migrated;
   targetId=migrated.id;
  }
  const path='/api/'+(kind==='local'?'run':'cluster')+'/'+kindRoutes[operation];
  const data=registered?{run_id:targetId,project_id:value.projectId,cluster_id:value.clusterId,...operation==='registeredFiles'?{list:true}:{name}}:
   {run_id:targetId,...Object.fromEntries(extra.map(key=>[key,value[key]]))};
  const timeout=operation==='inspect'||kind==='cluster'&&operation==='log'?60000:undefined;
  try{
   const result=await source.request('POST',path,data,timeout);
   if(migrated&&operation==='inspect'&&(result?.id!==migrated.id||result.project_id!==migrated.project_id||
      !isDeepStrictEqual(result.migration_origin,migrated.migration_origin)))throw Error('managed_compute_run_source_changed');
   if(operation==='inspect'&&result?.id===targetId)onInspect(source.id);
   return result;
  }
  catch(error){
   if(operation!=='observation'||targetId!==runId||!routeUnavailable(error))throw error;
   const rows=await source.request('GET','/api/cluster-runs');
   const run=Array.isArray(rows)&&rows.find(row=>row.id===runId);
   if(!run)throw error;
   return run;
  }
 });
}
