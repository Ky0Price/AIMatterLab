import assert from 'node:assert/strict';
import test from 'node:test';
import {managedWorkerProject} from '../../backend/main/compute/managed-compute-services.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

test('d282b65e: an authoring-only workspace receipt cannot masquerade as a compute project grant',()=>checkGenerated(async ({index,pick,integer,string})=>{
 const kind=pick(['ssh','wsl']),projectId=`project-${index}-${string('abcxyz')}`,targetId=`target-${index}-${string('abcxyz')}`;
 const version=integer(1,20),cluster={id:targetId,version,transport_kind:'ssh-service-local'};
 const serviceBinding={root:'/fixture/managed-worker',hostIdentity:{hostname:'node.invalid',uid:integer(1000,1300),machineId:'fixture-host'}};
 const scope={projectId},policy={environments:[targetId],clusters:[targetId]};
 for(const authoringOnly of [true,false]){
  const calls=[];
  const service={binding:serviceBinding,forward:async(method,route,body,mcp,timeout)=>{
   assert.equal(mcp,false);assert.equal(timeout,10000);
   calls.push([method,route,body]);
   if(route==='/api/projects')return {status:200,data:[{id:'different-project',policy:{}},{id:projectId,authoring_only:authoringOnly,policy}]};
   if(route==='/api/environments')return {status:200,data:[{id:'other-environment'},{id:targetId}]};
   if(route==='/api/clusters')return {status:200,data:[{...cluster,id:'other-cluster'},cluster]};
   if(route==='/api/cluster/profile')return {status:200,data:{...cluster,service_binding:{root:serviceBinding.root,...serviceBinding.hostIdentity}}};
   assert.fail('Unexpected worker route: '+route);
  }};
  const grant=await managedWorkerProject(scope,{kind},service,()=>{});
  const initial=[['GET','/api/projects',undefined]];
  if(authoringOnly){
   assert.equal(grant,null,'an authoring-only project must never be reported as a compute grant');
   assert.deepEqual(calls,initial);
  }else if(kind==='ssh'){
   assert.deepEqual(grant,{environmentIds:[],clusterIds:[targetId]});
   assert.deepEqual(calls,[...initial,['GET','/api/clusters',undefined],['POST','/api/cluster/profile',{cluster_id:targetId}]]);
  }else{
   assert.deepEqual(grant,{environmentIds:[targetId],clusterIds:[]});
   assert.deepEqual(calls,[...initial,['GET','/api/environments',undefined]]);
  }
 }
}));
