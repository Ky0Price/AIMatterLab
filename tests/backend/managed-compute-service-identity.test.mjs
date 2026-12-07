import test from 'node:test';
import assert from 'node:assert/strict';
import {createManagedComputeTools} from '../../agent/tools/managed-compute-tools.mjs';
import {createManagedComputeResources} from '../../backend/main/compute/managed-compute-resources.mjs';
import {createManagedComputeServices} from '../../backend/main/compute/managed-compute-services.mjs';
import {createSshServiceRegistration} from '../../backend/main/compute/ssh-service-registration.mjs';
import {schedulerInspectionCapability,schedulerInspectionPath} from '../../contracts/compute/scheduler-observation.mjs';

const profile={id:'worker',kind:'ssh',version:1,name:'Fixture worker',host:'fixture.invalid',username:'fixture',port:22,
 ssh_client:'/usr/bin/ssh',mode:'interactive',proxy_jump:[],via:[]};
const ref={connectionId:'connection',profileId:profile.id,profileVersion:profile.version};
const registrationRef={profileId:ref.profileId,profileVersion:ref.profileVersion};
const resourceId='ssh:'+profile.id;
const health={name:'gpu-sampling-studio',execution_policy:'desktop-review-v1',root:'/owned/worker',port:21065,
 runtime:'/owned/worker/runtimes/'+'a'.repeat(20),runtimeId:'a'.repeat(20),
 hostIdentity:{hostname:'remote',uid:1001,machineId:'machine'},runtimeManifestSha256:'a'.repeat(64)};
const tools={status:'ready',count:2};

test('a confirmed second workspace on the same connection starts its own endpoint and accepts its assigned port',async()=>{
 const entries=new Map(),catalog={get:(kind,key)=>entries.get(kind+key),put:(kind,key,value)=>entries.set(kind+key,value)};
 const profiles={read:()=>profile,list:()=>[profile]};
 const make=(root,namespace)=>({root,serviceNamespace:namespace,hostIdentity:health.hostIdentity,
  serviceObservation:{status:'new',root:root+'/.aimatterlab/job-service',namespace,authorityReserved:true}});
 const a=make('/cluster/project A','ws-a'),b=make('/cluster/project B','ws-b');
 let selected=a;
 const registration=createSshServiceRegistration({catalog,profiles,selectedWorkspace:()=>selected});
 const endpoint=(workspace,port)=>({...health,root:workspace.serviceObservation.root,port,
  runtime:workspace.serviceObservation.root+'/runtimes/'+health.runtimeId});
 const first=endpoint(a,26101),second=endpoint(b,26102);
 registration.remember(profile,first,tools);
 selected=b;
 let active=first;
 const closed=[],started=[];
 const state=()=>active?{...ref,channelKind:'private',status:'connected',serviceActive:true,
  serviceId:active===first?'a-channel':'b-channel',service:active}:{...ref,status:'idle',serviceActive:false};
 const services=createManagedComputeServices({registration,connections:{serviceState:async()=>state(),
  closeService:async({serviceId})=>{closed.push(serviceId);active=null;return state();},
  openService:async(_ref,launch)=>{started.push(launch.payload);active=second;return state();},
  privateServiceRequest:async({target,data})=>({status:200,data:target==='/api/health'?active:{id:data.id,result:{tools:[{name:'fixture'}]}}})},
  prepareResources:async(_source,options)=>({payload:{workspace_root:options.workspaceRoot,profile_id:options.profileId,
   port:26101,expected_runtime_id:health.runtimeId}})});
 const client=await services.ssh({...ref,workspaceRegistration:b},profile,()=>{},{configure:true});
 assert.deepEqual(closed,['a-channel']);
 assert.equal(started[0].workspace_root,b.root);assert.equal(started[0].profile_id,b.serviceNamespace);
 assert.equal(client.health.port,26102);
 assert.equal(registration.read(registrationRef).registration.root,b.serviceObservation.root);
 selected=a;
 assert.equal(registration.validateReuse(profile).root,a.serviceObservation.root);
});
test('a second desktop only attaches the original observed runtime and refuses ambiguous, offline or substituted identities',async()=>{
 const remoteId='first-desktop',remoteRoot='/home/fixture/.local/state/gpu-sampling-studio/ssh-services/'+remoteId;
 const remote={...health,root:remoteRoot,runtime:remoteRoot+'/runtimes/'+health.runtimeId};
 const profileB={...profile,id:'second-desktop',version:4};
 const refB={connectionId:'second-login',profileId:profileB.id,profileVersion:4};
 for(const issue of ['compatible','ambiguous','offline','wrong-host','wrong-root']){
  const entries=new Map(),launches=[],profiles={read:()=>profileB,list:()=>[profileB]};
  const registration=createSshServiceRegistration({catalog:{get:(k,id)=>entries.get(k+id),put:(k,id,v)=>entries.set(k+id,v)},profiles});
  const actual={...remote,...issue==='wrong-root'?{root:'/unexpected'}:issue==='wrong-host'?{hostIdentity:{...remote.hostIdentity,uid:1002}}:{}};
  const view=()=>launches.length?{...refB,status:'connected',serviceActive:true,channelKind:'private',serviceId:'second-channel',service:actual}:{...refB,status:'idle',serviceActive:false};
  const service=createManagedComputeServices({registration,connections:{serviceState:async()=>view(),openService:async(data,bundle)=>{launches.push(bundle);return view();},
   privateServiceRequest:async({target,data})=>({status:200,data:target==='/api/health'?actual:target==='/mcp'?{id:data.id,result:{tools:[{name:'present_task'}]}}:[]})},
   prepareResources:async(_source,options)=>{assert.equal(options.profileId,remoteId);assert.equal(options.expectedRuntimeId,remote.runtimeId);assert.equal(options.reuseOnly,true);
    return {payload:{expected_runtime_id:remote.runtimeId,port:remote.port,files:[]}};}});
  const observation={status:['ambiguous','offline'].includes(issue)?issue:'existing',namespace:remoteId,root:remoteRoot,port:remote.port,runtimeId:remote.runtimeId};
  const resource={...refB,workspaceRegistration:{serviceNamespace:remoteId,hostIdentity:health.hostIdentity,serviceObservation:observation}};
  const attach=()=>service.ssh(resource,profileB,()=>{},{configure:true});
  if(issue==='compatible'){
   const attached=await attach();assert.equal(attached.binding.profileId,profileB.id);assert.equal(attached.binding.profileVersion,4);
   assert.equal(attached.health.root,remoteRoot);assert.equal(launches[0].reuseOnly,true);assert.equal(launches[0].startCached,undefined);
   assert.equal(registration.read({profileId:profileB.id,profileVersion:4}).registration.root,remoteRoot);
  }else{
   await assert.rejects(attach,/discovery_unconfirmed|existing_offline|identity_changed/);
   if(['ambiguous','offline'].includes(issue))assert.equal(launches.length,0);
   assert.equal(entries.size,0);
  }
 }
});

async function fixture(t,{manifest=true,legacy=false}={}){
 const entries=new Map(),requests=[];
 let now=1000,withdrawn=false;
 const catalog={get:(kind,id)=>structuredClone(entries.get(kind+id)),put:(kind,id,value)=>entries.set(kind+id,structuredClone(value))};
 const profiles={read:()=>structuredClone(profile),list:()=>[structuredClone(profile)]};
 const observed={...health};
 if(!manifest)delete observed.runtimeManifestSha256;
 const registration=createSshServiceRegistration({catalog,profiles,now:()=>++now});
 registration.remember(profile,observed,tools);
 if(legacy)delete entries.get('ssh-service-registration'+profile.id).identityGeneration;
 const scheduler={status:'blocked',observed_at:1000,automatic_retry:false,observations:[
  {scheduler:'slurm',status:'not_found',queues:[]},{scheduler:'lsf',status:'not_found',queues:[]},
 ]};
 const connections={
  state:async()=>({...ref,status:'authenticated',authentication:'verified',capabilities:{multiplex:true}}),
  serviceState:async()=>({...ref,status:'connected',serviceActive:true,channelKind:'private',serviceId:'original-channel',
   service:{...observed,bridge_capabilities:[schedulerInspectionCapability]}}),
  async privateServiceRequest({serviceId,target}){
   assert.equal(serviceId,'original-channel');
   requests.push(target);
   if(target==='/api/health')return {status:200,data:observed};
   if(target==='/api/clusters')return {status:200,data:[]};
   assert.equal(target,schedulerInspectionPath);
   return {status:200,data:scheduler};
  },
 };
 const services=createManagedComputeServices({connections,registration});
 const resources=createManagedComputeResources({terminal:{connections},profiles,services,
  authorizeTerminal:()=>withdrawn?'denied':false});
 t.after(()=>resources.stop());
 const agent=createManagedComputeTools({resources});
 const scope={provider:'codex',threadId:'chat',projectId:null,taskId:null,checkCurrent:()=>true};
 await resources.publish(ref);
 await resources.refreshService({connectionId:ref.connectionId});
 resources.recordUserTurn({...scope,text:'Please inspect the queues on Fixture worker',turnId:'user-1'});
 assert.equal((await agent.call('acquire_compute_resource',{resource_id:resourceId,access:'service'},scope)).status,'acquired');
 const inspect=()=>agent.call('inspect_compute_service',{resource_id:resourceId,probe_scheduler:true},scope);
 const countProbes=()=>requests.filter(target=>target===schedulerInspectionPath).length;
 assert.equal((await inspect()).scheduler.status,'blocked');
 assert.equal(countProbes(),1);
 return {registration,observed,inspect,countProbes,remove:()=>entries.clear(),revoke:()=>{withdrawn=true;}};
}

test('verified SSH reuse keeps the original conversation lease through evidence refresh',async t=>{
 for(const legacy of [false,true]){
  const f=await fixture(t,{legacy});
  const before=f.registration.read(registrationRef).registration;
  const {registration:after}=f.registration.rememberVerifiedReuse(profile,before,f.observed,tools);
  assert.deepEqual(after,{...before,revision:before.revision+1,checkedAt:before.checkedAt+1});
  assert.equal((await f.inspect()).scheduler.status,'blocked');
  f.registration.remember(profile,f.observed,{status:'warning',count:0});
  assert.equal((await f.inspect()).scheduler.status,'blocked');
  assert.equal(f.countProbes(),3);
 }
});

test('an original conversation lease rejects actual registration replacements before scheduler dispatch',async t=>{
 for(const [name,patch] of Object.entries({
  host:{hostIdentity:{...health.hostIdentity,machineId:'replacement'}},
  root:{root:'/different/worker'},
  runtime:{runtime:'/different/runtime'},
  runtimeId:{runtimeId:'b'.repeat(20),runtimeManifestSha256:'b'.repeat(64)},
  port:{port:21066},
  manifest:{runtimeManifestSha256:health.runtimeManifestSha256},
 })){
  await t.test(name,async t=>{
   const f=await fixture(t,{manifest:name!=='manifest'});
   f.registration.remember(profile,{...f.observed,...patch},tools);
   await assert.rejects(f.inspect,/managed_compute_service_changed/);
   assert.equal(f.countProbes(),1);
  });
 }
});

test('returning to the same registration identity cannot revive an older service client',async t=>{
 for(const [name,replace] of Object.entries({
  port:f=>f.registration.remember(profile,{...f.observed,port:21066},tools),
  deleted:f=>f.remove(),
  maintenance:f=>f.registration.markMaintenance(profile,'worker_health_invalid'),
 })){
  await t.test(name,async t=>{
   const f=await fixture(t,{legacy:name==='port'});
   replace(f);
   f.registration.remember(profile,f.observed,tools);
   await assert.rejects(f.inspect,/managed_compute_service_changed/);
   assert.equal(f.countProbes(),1);
  });
 }
});

test('evidence refresh never bypasses withdrawal of service inspection authorization',async t=>{
 const f=await fixture(t);
 const expected=f.registration.read(registrationRef).registration;
 f.registration.rememberVerifiedReuse(profile,expected,f.observed,tools);
 f.revoke();
 await assert.rejects(f.inspect,/managed_compute_project_grant_required/);
 assert.equal(f.countProbes(),1);
});
