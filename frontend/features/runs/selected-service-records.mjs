const fields=['connectionId','profileId','profileVersion'];
const sameReference=(left,right)=>fields.every(key=>left?.[key]===right?.[key]);
const reference=value=>typeof value?.connectionId==='string'&&typeof value.profileId==='string'&&Number.isSafeInteger(value.profileVersion)&&value.profileVersion>0
 ?{connectionId:value.connectionId,profileId:value.profileId,profileVersion:value.profileVersion}:null;

export function hostedRunServices(resources){
 return resources.filter(value=>value.kind==='ssh'&&reference(value)).map(value=>({
  ...reference(value),name:value.name,ready:value.serviceReady===true&&!value.verificationPending
 }));
}

// Index observation never selects a workflow worker or starts a service.
export function selectedRecordScope(resource,selectionEpoch,hosted){
 const foreground=resource?.kind==='ssh-connection'?reference(resource):null;
 const ref=reference(hosted)||foreground;
 if(!ref)return null;
 return {key:JSON.stringify([selectionEpoch,ref.connectionId,ref.profileId,ref.profileVersion]),reference:ref,workerFallback:!!foreground&&sameReference(foreground,ref)};
}
export function matchesSelectedRecordService(status,scope){
 return status?.status==='connected'&&status.sourceKind==='ssh'&&/^[a-f0-9]{64}$/.test(status.sourceId||'')&&sameReference(status,scope.reference);
}
export async function readSelectedServiceRecords({scope,current,readHosted,readStatus,read}){
 if(readHosted){
  const receipt=await readHosted(scope.reference);if(!current())return null;
  if(receipt){
   if(!/^[a-f0-9]{64}$/.test(receipt.sourceId||'')||typeof receipt.generation!=='string'||!receipt.generation)throw Error('invalid_managed_run_observation');
   const records=[receipt.local,receipt.cluster].map(value=>Array.isArray(value)?{status:'fulfilled',value}:{status:'rejected'});
   return {phase:'ready',sourceId:receipt.sourceId,generation:receipt.generation,serviceVersion:receipt.serviceVersion,release:receipt.release,records};
  }
 }
 if(!scope.workerFallback)return {phase:'unavailable'};
 const before=await readStatus();if(!current())return null;
 if(!matchesSelectedRecordService(before,scope))return {phase:'unavailable',...before.status==='connected'?{sourceChanged:true}:{}};
 const records=await Promise.allSettled(['/api/runs','/api/cluster-runs'].map(target=>read(target,before.sourceId)));
 if(!current())return null;
 // A service may be replaced without changing the selected profile. Never label
 // responses from an intervening bridge as the original source's records.
 const after=await readStatus();if(!current())return null;
 if(!matchesSelectedRecordService(after,scope)||after.sourceId!==before.sourceId)
  return {phase:'unavailable',...after.status==='connected'?{sourceChanged:true}:{}};
 return {phase:'ready',sourceId:before.sourceId,serviceVersion:after.serviceVersion||'unconfirmed',records};
}
