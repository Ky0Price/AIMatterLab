import test from 'node:test';
import assert from 'node:assert/strict';
import {observeServiceUpdate,createServiceUpdateReviews} from '../../backend/main/compute/service-update-review.mjs';
import {connectionServiceFixture} from '../helpers/ssh-connection-service-fixture.mjs';

const a='a'.repeat(20), b='b'.repeat(20);
const source={root:'/fixture/worker',port:20000,runtimeId:a},context={connectionId:'fixture',generation:'original'};
const inventory=(unfinishedCount=0,lostCount=0,marker='a')=>({schema:1,job_record_schema:1,
 trackedCount:2,unfinishedCount,lostCount,fingerprint:marker.repeat(64)});
const observe=(row,other={})=>observeServiceUpdate({source,targetRuntimeId:b,context,
 read:async()=>({status:200,data:row}),...other});

test('legacy route refusal can use the exact SSH observation; a denied or unreadable inventory never means idle',async()=>{
 for(const response of [{status:404},{status:400,data:{error:'Unknown route'}}]){
  let calls=0;
  const result=await observe(null,{read:async()=>response,probe:async()=>{calls++;return inventory(1);}});
  assert.equal(calls,1);assert.equal(result.summary.level,'warning');
 }
 await assert.rejects(observe(null,{read:async()=>({status:403}),probe:async()=>assert.fail()}),/inventory_unavailable/);
 await assert.rejects(observe(null,{read:async()=>{throw Error('connection_closed');},probe:async()=>assert.fail()}),/inventory_unavailable/);
 for(const row of [null,{...inventory(),unfinishedCount:-1},{...inventory(),trackedCount:0,lostCount:1},{...inventory(),fingerprint:'?'}])
  await assert.rejects(observe(row),/inventory_unavailable/);
});

test('risk comes from the complete inventory; details only come from observable projects',async()=>{
 const rows=[{id:'one',projectId:'visible',name:'Allowed',unfinished:true},{id:'two',projectId:'private',name:'Hidden',trackingLost:true}];
 const result=await observe(null,{read:async path=>path==='/api/projects'?{status:200,data:[{id:'visible'}]}:{status:200,data:{...inventory(1,1),taskRows:rows}}});
 assert.deepEqual(result.summary,{level:'danger',unfinishedCount:1,totalCount:2,lossCount:1,tasks:[{id:'one',name:'Allowed',trackingLost:false}]});
 assert(!JSON.stringify(result).includes('Hidden'));
});

test('approvals bind the original target and task membership and are consumed once',async()=>{
 const reviews=createServiceUpdateReviews(),snapshot=await observe(inventory(1)),key='A';
 const {approvalId}=reviews.present(key,snapshot);
 assert.throws(()=>reviews.authorize(key,snapshot),/review_required/);
 assert.throws(()=>reviews.authorize(key, {...snapshot,context:{...context,generation:'other'}},approvalId),/review_changed/);
 const changed=await observe(inventory(1,0,'b'));
 assert.throws(()=>reviews.authorize(key,changed,approvalId),/review_changed/);
 assert.deepEqual(reviews.authorize(key,snapshot,approvalId),snapshot.proof);
 assert.throws(()=>reviews.authorize(key,snapshot,approvalId),/review_changed/);
});

test('offline task names require project filtering by the original SSH probe',async()=>{
 const rows=[{id:'mine',projectId:'visible',name:'My run',unfinished:true}];
 const summary=async filtered=>(await observe(null,{read:undefined,probe:async()=>({
  ...inventory(2),taskRows:rows,taskRowsTruncated:true,...filtered&&{taskDetailScope:'desktop-projects'}
 })})).summary;
 const offline=await summary(true);
 assert.equal(offline.unfinishedCount,2);
 assert.equal(offline.tasksTruncated,true);
 assert.deepEqual(offline.tasks,[{id:'mine',name:'My run',trackingLost:false}]);
 assert.equal((await summary(false)).tasks,undefined);
});

for(const [risk,active,lost] of [['ready',0,0],['warning',2,0],['danger',1,2]])test('independent service review dispatches '+risk+' update once on its original service',async t=>{
 const f=connectionServiceFixture(t);
 const ref={connectionId:'A',profileId:'profile-A',profileVersion:1,expectedAttemptId:'attempt-A'};
 await f.connect();
 const request=f.connections.serviceRequest;
 let current=inventory(active,lost);
 f.connections.serviceRequest=async packet=>packet.target==='/api/maintenance/upgrade-inventory'?{status:200,data:current}:request(packet);
 f.connections.prepareServiceUpdate=async()=>({sessionId:'fixture-shell',assertCurrent(){}});
 const view=await f.service.reviewUpdate(ref);
 assert.equal(view.level,risk);
 const execute=approvalId=>f.service.connect({...ref,mode:'update',requestId:'update-'+approvalId,approvalId});
 assert.equal(f.calls.filter(row=>row.close).length,0);
 if(risk!=='ready'){
  current=inventory(active,lost,'f');
  await assert.rejects(execute(view.approvalId),/review_changed/);
  assert.equal(f.calls.filter(row=>row.close).length,0);
 }
 const approved=risk==='ready'?view:await f.service.reviewUpdate(ref);
 assert.equal((await execute(approved.approvalId)).workflowReady,true);
 assert.equal((await execute(approved.approvalId)).workflowReady,true);
 assert.equal(f.calls.filter(row=>row.close).length,1);
 assert.equal(f.calls.filter(row=>row.open).at(-1).bootstrap.updateReview.fingerprint,current.fingerprint);
});

test('an independent desktop reattaches the exact hosted successor when its selected original is retired',async t=>{
 const f=connectionServiceFixture(t),old=await f.connect(),ref={connectionId:'A',profileId:'profile-A',profileVersion:1};
 f.grant();
 const root='/owned/elected',runtimeId='b'.repeat(20);
 const health={...old.health,root,runtimeId,runtime:root+'/runtimes/'+runtimeId,runtimeManifestSha256:'b'.repeat(64)};
 f.registration.remember(f.profile('A'),health,{status:'ready',count:1});
 const live={...ref,attemptId:'new-attempt',serviceId:'new-private-channel',channelKind:'private',status:'connected',serviceActive:true,service:health};
 f.channels.set('A',live);
 const invoke=f.connections.serviceRequest;
 f.connections.serviceRequest=async packet=>packet.target==='/api/health'?{status:200,data:health}:invoke(packet);
 const request={ref,workspace:{hostIdentity:old.health.hostIdentity},retiredRoots:[old.health.root],targetRoot:root,targetRuntimeId:runtimeId,guard(){}};
 await f.service.adoptMigratedWorkspace({...request,retiredRoots:['/unrelated']});
 assert.equal(f.service.peek().health.root,old.health.root);
 await f.service.adoptMigratedWorkspace(request);
 assert.equal(f.service.peek().health.root,root);assert.equal(f.service.peek().workflowReady,true);
 assert.equal(f.service.peek().operator,'human');
 assert.equal(f.calls.filter(row=>row.open).length,1);
});
