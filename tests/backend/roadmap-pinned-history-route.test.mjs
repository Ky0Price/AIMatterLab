import test from 'node:test';
import assert from 'node:assert/strict';
import {createRoadmapController} from '../../backend/main/workspace/roadmap-execution.mjs';
import {roadmapExecutionId} from '../../backend/main/workspace/roadmap-attempts.mjs';
import {historySourceId} from '../../backend/main/workspace/workflow-history-source.mjs';

const INDEX='roadmap-execution-index',ATTEMPT='roadmap-submission-attempt';
const SNAPSHOT='/api/workflow/roadmap/snapshot',STATUS='/api/workflow/roadmap/status',LIST='/api/workflow/roadmap/list';
const RUN='/api/cluster/observation',HEALTH='/api/health';
const taskId='roadmap-task',stepId='md',runId='shared-run',snapshotSha256='a'.repeat(64);
const id=roadmapExecutionId(taskId,snapshotSha256),query={task_id:taskId,execution_id:id};
const binding={kind:'ssh',version:2,profileId:'saved-profile',profileVersion:1,
 hostIdentity:{hostname:'fixture',uid:1001,machineId:'fixture-machine'},root:'/fixture/data',runtime:'/fixture/previous',runtimeId:'previous'};
const upgraded={...binding,runtime:'/fixture/current',runtimeId:'current'};
const foreign={...binding,root:'/fixture/foreign',runtime:'/fixture/foreign/runtime'};
const sourceId=historySourceId(binding),generation='hosted-original';
const scoped={taskId,executionId:id,snapshotSha256,sourceId};
const pinned={...scoped,generation};
const jump=(origin={sourceId,generation})=>({taskId,executionId:id,snapshotSha256,stepId,runId,origin:{kind:'cluster',...origin}});
const focused=(origin={sourceId,generation})=>({taskId,history:true,focus:{...jump(origin),origin}});
const health=(b,format=2)=>({name:'gpu-sampling-studio',ssh_service:true,root:b.root,hostIdentity:b.hostIdentity,runtime:b.runtime,
 runtimeId:b.runtimeId,roadmap_execution_schema:1,job_record_schema:format});
const clone=structuredClone;

// Only in-process query transports. Identical IDs on the wrong port must never be read.
function fixture({resolveObservedDelegation}={}){
 const owner={taskId,provider:'codex',threadId:'original-chat',serial:1};
 const task={id:taskId,provider:owner.provider,threadId:owner.threadId,workflowVersion:2,deployment:{workerBinding:clone(binding)}};
 const state={id,task_id:taskId,snapshot_sha256:snapshotSha256,confirmed_at:1,status:'running',nodes:{[stepId]:{run_id:runId,status:'pending'}},goals:[]};
 const run={id:runId,kind:'cluster-run',status:'unknown',studio_workflow_binding:{schema_version:2,workflow_id:taskId,
  execution_id:id,step_id:stepId,snapshot_sha256:snapshotSha256,tool_version:'fixture'}};
 const snapshot={snapshot_sha256:snapshotSha256,snapshot:{task_id:taskId,original_request:'Original frozen graph'}};
 const ref={id,task_id:taskId,snapshot_sha256:snapshotSha256,worker_binding:clone(binding),job_record_schema:2,confirmed_at:state.confirmed_at};
 const refs=new Map([[id,ref]]),attempts=new Map(),calls=[],probes=[];
 const tables={[INDEX]:refs,[ATTEMPT]:attempts};
 const catalog={get:(kind,key)=>clone(tables[kind]?.get(key)),
  list:kind=>[...tables[kind].values()].map(row=>clone(row)),
  put:(kind,key,value)=>{assert(tables[kind],'History cannot claim a dispatch');tables[kind].set(key,clone(value));},
  transaction:fn=>fn()};
 const f={owner,task,state,run,snapshot,refs,attempts,calls,probes,live:health(binding),sources:[]};
 const reply=(port,method,route,data)=>{
  calls.push([port,method,route,clone(data)]);
  if(route===HEALTH){assert.equal(method,'GET');return clone(worker.connection.health);}
  assert.equal(method,'POST');
  if(route===RUN){assert.deepEqual(data,{run_id:runId});return clone(run);}
  if(route===LIST){assert.deepEqual(data,{task_id:taskId});return [clone(state)];}
  assert.deepEqual(data,query);
  if(route===STATUS)return clone(state);
  if(route===SNAPSHOT)return clone(snapshot);
  assert.fail('Unexpected history route: '+route);
 };
 const worker={connectionEpoch:0,request:async(...args)=>reply('foreground',...args)};
 f.connect=b=>{
  worker.connectionEpoch++;
  worker.connection=b?{health:health(b)}:null;
  worker.identity=clone(b);
 };
 f.connect(binding);
 f.hosted={kind:'ssh',id:sourceId,generation,binding:clone(binding),health:health(binding),async request(method,route,data,{beforeDispatch}){
  probes.push(route);f.before?.(route);beforeDispatch(f.live);
  const result=reply('hosted',method,route,data);
  f.after?.(route);return result;
 }};
 f.sources=[f.hosted];
 const never=()=>assert.fail('History must not confirm, acquire or dispatch');
 f.leaseRead=(...args)=>reply('lease',...args);
 f.controller=createRoadmapController({worker,catalog,current:()=>f.owner,getTask:key=>key===taskId?task:null,getSettings:()=>({}),
  sources:()=>f.sources,resolveObservedDelegation:resolveObservedDelegation?(...args)=>resolveObservedDelegation(f,...args):never,
  confirm:never,assertIdle:never,allocateWorkspace:never});
 return f;
}
const routes=f=>f.calls.map(([port,,route])=>[port,route]);
const trail=port=>[[port,SNAPSHOT],[port,STATUS],[port,RUN]];
const reopen=async(f,{snapshot=pinned,run=jump()}={})=>{
 assert.deepEqual(await f.controller.snapshot(snapshot),f.snapshot);
 assert.deepEqual(await f.controller.run(run),f.run);
};

test('an explicit hosted generation wins over an identical foreground, and ignores foreground switches',async()=>{
 const f=fixture(),before=clone(f.refs);
 f.sources.unshift({...f.hosted,generation:'other-generation',request:()=>assert.fail('Wrong hosted generation')});
 await reopen(f);
 f.after=route=>{if(route===STATUS)f.connect(foreign);};
 await reopen(f);
 f.after=undefined;f.connect(null);
 await reopen(f);
 assert.deepEqual(routes(f),[...trail('hosted'),...trail('hosted'),...trail('hosted')]);
 assert.deepEqual(f.refs,before);assert.equal(f.attempts.size,0);
});

test('a focused history read verifies the exact hosted status and run, never enumerating history',async()=>{
 const f=fixture(),before=clone(f.refs);
 assert.deepEqual(await f.controller.list(focused()),{rows:[{...f.state,history_origin:{sourceId,generation,kind:'cluster'}}],unavailable:false});
 assert.deepEqual(routes(f),[['hosted',STATUS],['hosted',RUN]]);
 assert.deepEqual(f.calls.map(([, , ,data])=>data),[query,{run_id:runId}]);
 assert.deepEqual(f.probes,[STATUS,RUN]);assert.deepEqual(f.refs,before);
 f.calls.length=0;f.probes.length=0;
 for(const focus of [{...focused().focus,taskId:'another-task'},{...focused().focus,snapshotSha256:'b'.repeat(64)},
  {...focused().focus,executionId:'b'.repeat(64)},focused({sourceId,generation:'stale'}).focus]){
  await assert.rejects(f.controller.list({taskId,history:true,focus}));
 }
 f.connect(foreign);
 await assert.rejects(f.controller.list(focused({sourceId:historySourceId(foreign)})),/无法核对原作业服务/);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.probes,[]);
 f.state.status='unknown';
 await assert.rejects(f.controller.list(focused()),/无法核对原执行步骤/);
 assert.deepEqual(routes(f),[['hosted',STATUS]]);assert.deepEqual(f.refs,before);
});

test('a generationless foreground receipt does not turn into a hosted receipt; legacy discovery is unchanged',async()=>{
 const f=fixture(),legacy={taskId,executionId:id};
 const history=await f.controller.list({taskId,history:true});
 assert.deepEqual(history,{rows:[{...f.state,history_origin:{sourceId,kind:'cluster'}}],unavailable:false});
 f.calls.length=0;
 await reopen(f,{snapshot:scoped,run:jump({sourceId})});
 assert.deepEqual(routes(f),[['foreground',HEALTH],['foreground',HEALTH],['foreground',SNAPSHOT],
  ['foreground',HEALTH],['foreground',HEALTH],['foreground',STATUS],['foreground',RUN]]);
 assert.deepEqual(f.probes,[]);f.calls.length=0;
 f.connect(null);
 await assert.rejects(f.controller.snapshot(scoped),/无法核对原作业服务/);
 await assert.rejects(f.controller.run(jump({sourceId})),/无法核对原作业服务/);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.probes,[]);
 assert.deepEqual(await f.controller.snapshot(legacy),f.snapshot);
 const hostedHistory=await f.controller.list({taskId,history:true});
 assert.deepEqual(hostedHistory,{rows:[{...f.state,history_origin:{sourceId,generation,kind:'cluster'}}],unavailable:false});
 assert.deepEqual(routes(f),[['hosted',SNAPSHOT],['hosted',LIST]]);
});

test('absent, replaced, or wrong-source generations cannot read even same-numbered records',async()=>{
 for(const [label,change] of [
  ['missing',f=>{f.sources=[];}],
  ['replaced',f=>{f.sources=[{...f.hosted,generation:'replacement'}];}],
  ['source id',f=>{f.sources=[{...f.hosted,id:historySourceId(upgraded)}];}],
  ['forged binding',f=>{f.sources=[{...f.hosted,binding:clone(foreign)}];}],
 ]){
  const f=fixture();change(f);
  await assert.rejects(f.controller.snapshot(pinned),/无法核对原作业服务/,label);
  await assert.rejects(f.controller.run(jump()),/无法核对原作业服务/,label);
  assert.deepEqual(f.calls,[],label);assert.deepEqual(f.probes,[],label);
 }
 const f=fixture(),wrong={sourceId:historySourceId(foreign),generation};
 f.sources.unshift({...f.hosted,id:wrong.sourceId,binding:clone(foreign)});
 await assert.rejects(f.controller.snapshot({...pinned,...wrong}),/无法核对原作业服务/);
 await assert.rejects(f.controller.run(jump(wrong)),/无法核对原作业服务/);
 f.owner={...f.owner,threadId:'other-chat'};
 await assert.rejects(f.controller.snapshot(pinned),/所属的会话/);
 await assert.rejects(f.controller.run(jump()),/所属的会话/);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.probes,[]);
});

test('a late change stops a pinned reply or its second read, without switching transports',async()=>{
 for(const [label,route,change,reason] of [
  ['generation',STATUS,f=>{f.sources=[{...f.hosted,generation:'next'}];},/原作业服务已变化/],
  ['owner',RUN,f=>{f.owner={...f.owner,serial:2};},/会话或作业服务来源已变化/],
  ['index',SNAPSHOT,f=>{f.refs.delete(id);},/会话或作业服务来源已变化/],
  ['index format',STATUS,f=>{f.refs.get(id).job_record_schema=3;},/会话或作业服务来源已变化/],
  ['saved source',STATUS,f=>{f.task.deployment.workerBinding=clone(foreign);},/会话或作业服务来源已变化/],
 ]){
  const f=fixture();f.after=seen=>{if(seen===route)change(f);};
  await assert.rejects(route===SNAPSHOT?f.controller.snapshot(pinned):f.controller.run(jump()),reason,label);
  assert.deepEqual(routes(f),(route===RUN?[STATUS,RUN]:[route]).map(path=>['hosted',path]),label);
 }
 const f=fixture();f.before=()=>{f.sources=[];};
 await assert.rejects(f.controller.snapshot(pinned),/原作业服务已变化/);
 assert.deepEqual(f.probes,[SNAPSHOT]);assert.deepEqual(f.calls,[]);
});

test('live hosted identity and receipt format decide compatibility, not cached health or the foreground',async()=>{
 const f=fixture();f.hosted.binding=clone(upgraded);f.hosted.id=historySourceId(upgraded);
 const origin={sourceId:f.hosted.id,generation},request={...scoped,...origin};
 const original=f.refs.get(id);delete original.job_record_schema; // Legacy receipt uses format 1.
 f.hosted.health=health(upgraded,2);f.live=health(upgraded,1);
 await reopen(f,{snapshot:request,run:jump(origin)});
 assert.deepEqual(routes(f),trail('hosted'));f.calls.length=0;f.probes.length=0;
 assert.equal(Object.hasOwn(f.refs.get(id),'job_record_schema'),false);
 const before=clone(f.refs);
 for(const [live,reason] of [
  [health(upgraded,2),/作业记录格式.*不兼容/],
  [{...health(upgraded,1),roadmap_execution_schema:0},/尚未提供流程图执行接口/],
  [{...health(upgraded,1),hostIdentity:{...binding.hostIdentity,uid:1002}},/来源尚未核对/],
 ]){
  f.live=live;
  await assert.rejects(f.controller.snapshot(request),reason);
  await assert.rejects(f.controller.run(jump(origin)),reason);
 }
 assert.deepEqual(f.probes,[SNAPSHOT,STATUS,SNAPSHOT,STATUS,SNAPSHOT,STATUS]);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.refs,before);
 f.live=health(upgraded,1);
 f.after=route=>{if(route===STATUS)f.live=health(upgraded,2);};
 await assert.rejects(f.controller.run(jump(origin)),/作业记录格式.*不兼容/);
 assert.deepEqual(routes(f),[['hosted',STATUS]]);assert.deepEqual(f.refs,before);
 f.after=undefined;f.calls.length=0;
 const read=f.hosted.request;
 f.hosted.request=(method,route,data,options)=>route===RUN?clone(f.run):read(method,route,data,options);
 f.live=health(upgraded,1);
 await assert.rejects(f.controller.run(jump(origin)),/作业记录格式尚未核对/);
 assert.deepEqual(routes(f),[['hosted',STATUS]]);assert.deepEqual(f.refs,before);
});

test('a pinned receipt rejects a forged index, snapshot, step, or run binding instead of trusting matching IDs',async()=>{
 const f=fixture();
 const ref=f.refs.get(id);ref.id='b'.repeat(64);
 await assert.rejects(f.controller.snapshot(pinned),/无法核对原执行快照/);
 await assert.rejects(f.controller.run(jump()),/无法核对原执行回执/);
 ref.id=id;ref.worker_binding=clone(foreign);
 await assert.rejects(f.controller.snapshot(pinned),/已授权来源不同/);
 await assert.rejects(f.controller.run(jump()),/已授权来源不同/);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.probes,[]);
 ref.worker_binding=clone(binding);
 f.snapshot.snapshot_sha256='b'.repeat(64);
 await assert.rejects(f.controller.snapshot(pinned),/Unexpected frozen workflow identity/);
 f.state.nodes[stepId].run_id='different-run';
 await assert.rejects(f.controller.run(jump()),/无法核对原执行步骤/);
 assert.deepEqual(routes(f),[['hosted',SNAPSHOT],['hosted',STATUS]]);f.calls.length=0;
 f.state.nodes[stepId].run_id=runId;f.run.studio_workflow_binding.step_id='different-node';
 await assert.rejects(f.controller.run(jump()),/无法核对原作业记录/);
 assert.deepEqual(routes(f),[['hosted',STATUS],['hosted',RUN]]);
});

test('a delegated receipt stays on its existing read-only lease, not the hosted pin',async()=>{
 let allowed=true,resolutions=0;
 const f=fixture({resolveObservedDelegation:(f,owner,task,row,guard,origin)=>{
  assert.deepEqual(owner,f.owner);assert.equal(task.id,taskId);assert.equal(row.executionId,id);resolutions++;
  if(origin?.generation!==undefined&&origin.generation!=='lease-original')throw Error('无法核对原作业服务。');
  const assertCurrent=()=>{guard();if(!allowed)throw Error('Original lease revoked');};
  assertCurrent();
  return {proof:{sourceId,generation:'lease-original'},assertCurrent,worker:{async request(...args){assertCurrent();return f.leaseRead(...args);}}};
 }});
 const attempt={...f.owner,id:'attempt',executionId:id,snapshotSha256,attemptToken:'original',status:'unknown',stepIds:[stepId],goalIds:[],
  source:{sourceId,binding:clone(binding),format:2}};
 f.attempts.set(attempt.id,attempt);
 await assert.rejects(f.controller.snapshot(pinned),/无法核对原作业服务/); // Hosted exists, but isn't this lease.
 await assert.rejects(f.controller.run(jump()),/无法核对原作业服务/);
 await assert.rejects(f.controller.snapshot(scoped),/无法核对原作业服务/);
 await assert.rejects(f.controller.run(jump({sourceId:historySourceId(foreign),generation:'lease-original'})),/无法核对原作业服务/);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.probes,[]);
 assert.equal(f.attempts.get(attempt.id).status,'unknown');
 await reopen(f,{snapshot:{...scoped,generation:'lease-original'},run:jump({sourceId,generation:'lease-original'})});
 assert.deepEqual(routes(f),[['lease',STATUS],['lease',SNAPSHOT],['lease',STATUS],['lease',RUN]]);
 assert.equal(f.attempts.get(attempt.id).status,'received');f.calls.length=0;
 allowed=false;
 await assert.rejects(f.controller.snapshot({...scoped,generation:'lease-original'}),/Original lease revoked/);
 await assert.rejects(f.controller.run(jump({sourceId,generation:'lease-original'})),/Original lease revoked/);
 assert.equal(resolutions,7);assert.deepEqual(f.calls,[]);assert.deepEqual(f.probes,[]);
});
