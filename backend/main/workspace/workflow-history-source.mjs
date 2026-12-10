import {isDeepStrictEqual as equal} from 'node:util';
import {isSshWorkerBinding,sameSshWorkerData,stableSshWorkerBinding} from '../../../contracts/compute/task-worker-binding.mjs';
import {createVerifiedWorkerScope} from '../compute/verified-worker-scope.mjs';
import {sshSourceId,wslSourceId} from '../compute/worker-service-version.mjs';

export function historySourceId(binding){
 try{return isSshWorkerBinding(binding)?sshSourceId(stableSshWorkerBinding(binding)):wslSourceId(binding);}
 catch{return null;}
}
const unavailable=()=>Error('Restore the original verified job service to locate this run');

/** Source selector for reads only. An explicit hosted generation is never replaced by the foreground. */
export async function verifiedHistorySource({worker,current,currentTarget,getSettings,sources,binding,origin,assertOwner,checkSsh}){
 assertOwner();
 const id=historySourceId(binding),ssh=isSshWorkerBinding(binding);
 if(!id||(!ssh&&id!==origin.sourceId))throw unavailable();
 if(origin.generation!==undefined){
  if(!ssh)throw unavailable();
  const match=source=>source.kind==='ssh'&&source.id===origin.sourceId&&historySourceId(source.binding)===origin.sourceId&&source.generation===origin.generation&&sameSshWorkerData(source.binding,binding);
  const hosted=sources().find(match);if(!hosted)throw unavailable();
  const captured=structuredClone(hosted.binding);
  const assert=()=>{assertOwner();if(!sources().some(source=>match(source)&&equal(source.binding,captured)))throw unavailable();};
  return {generation:hosted.generation,assert,async read(route,data){
   assert();
   try{return await hosted.request('POST',route,data,{beforeDispatch:health=>{assert();checkSsh?.(captured,health);},timeoutMs:15000});}
   finally{assert();}
  }};
 }
 const scope=createVerifiedWorkerScope({worker,getSettings,current,currentTarget,label:'Workflow history',allowSsh:true});
 if(!worker.connection||worker.connecting||worker.restoring)throw unavailable();
 const actual=scope.currentBinding();
 if(historySourceId(actual)!==origin.sourceId||(ssh&&!sameSshWorkerData(actual,binding)))throw unavailable();
 const ticket=await scope.verified(actual);
 const assert=()=>{assertOwner();ticket.assert();if(worker.connecting||worker.restoring)throw unavailable();};assert();
 // Use live format evidence rather than the foreground connection's bootstrap cache.
 if(ssh&&checkSsh){
  let health;
  try{health=await worker.request('GET','/api/health');}
  catch{throw unavailable();}
  finally{assert();}
  checkSsh(ticket.binding,health);
 }
 return {assert,async read(route,data){assert();try{return await worker.request('POST',route,data);}finally{assert();}}};
}
