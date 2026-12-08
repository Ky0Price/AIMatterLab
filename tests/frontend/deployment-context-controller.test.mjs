// Real DeploymentPanel + extracted context hook; only the IPC promises are controlled.
import test from 'node:test';
import assert from 'node:assert/strict';
import {deploymentFixture,deploymentHarness} from "../helpers/deployment-diagnostic-hooks.mjs";
import {deferred} from "../helpers/agent-hooks.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';

const reads=h=>h.calls.filter(call=>call.method==='task.deployment.context');
const writes=h=>h.calls.filter(call=>['task.deployment.draft','task.deployment.save','task.deployment.prepare','task.execute','worker.connect','compute.connection.connect','agent.rpc'].includes(call.method));
const state=h=>h.find(node=>node.props?.['data-testid']==='deployment-context-state');
const choices=h=>h.text(h.find(node=>node.type==='select'&&node.props?.['aria-label']==='部署环境'));
const retry=h=>h.find(node=>node.type==='button'&&h.text(node)==='重新读取');
const execute=h=>h.find(node=>node.props?.['data-testid']==='execute-deployment');

test('human SSH scheduler save event refreshes only the current trusted deployment catalog',async()=>{
 const previous=globalThis.window,listeners=[];globalThis.window={studio:{onEvent:listener=>{listeners.push(listener);return()=>listeners.splice(listeners.indexOf(listener),1);}}};let h;
 try{h=deploymentHarness();await h.flush();const before=reads(h).length,list=()=>[...listeners];for(const listener of list())listener({method:'studio/sshSchedulerChanged',params:{profileId:'inert-scheduler',version:2}});await h.flush();assert.equal(reads(h).length,before+1);assert(reads(h).every(call=>call.data.taskId===h.props.task.id));assert.deepEqual(writes(h),[]);h.update({worker:false,restoring:true});await h.flush();const disconnected=reads(h).length;for(const listener of list())listener({method:'studio/sshSchedulerChanged',params:{}});await h.flush();assert.equal(reads(h).length,disconnected);}finally{h?.unmount();globalThis.window=previous;}
});

test('production context hook keeps wrong-task data out of the active deployment and execution gates',async()=>{
 let mismatched=true;
 const h=deploymentHarness({override:async(method,data,standard)=>{
  const value=await standard(method,data);
  if(method==='task.deployment.context'&&mismatched){
   return {...value,taskId:'wrong-task',environments:value.environments.map(environment=>({...environment,name:'Wrong-scope resource'}))};
  }
  return value;
 }});
 await h.flush();
 assert.match(h.text(state(h)),/暂时无法读取此流程的计算环境/);
 assert.match(h.find(node=>node.type==='InlineDiagnostic').props.error,/返回的计算资源不属于此流程/);
 assert.match(choices(h),/Research environment A/);
 assert.doesNotMatch(choices(h),/Wrong-scope/);
 assert.equal(execute(h).props.disabled,true);
 assert.equal(reads(h).length,1);
 mismatched=false;
 retry(h).props.onClick();
 await h.flush();
 assert.throws(()=>state(h),/not found/);
 assert.equal(execute(h).props.disabled,false);
 assert.deepEqual(reads(h).map(call=>call.data.taskId),[h.props.task.id,h.props.task.id]);
 assert.deepEqual(writes(h),[]);
 assert.deepEqual(h.externalErrors,[]);
 h.unmount();
});

test('manual context reread supersedes a pending read without a late failure replacing the ready catalog',async()=>{
 const pending=deferred();let count=0;const h=deploymentHarness({override:(method,data,standard)=>method==='task.deployment.context'&&++count===1?pending.promise:standard(method,data)});
 await h.flush();retry(h).props.onClick();await h.flush();assert(choices(h).includes('Research environment A'));pending.reject(Error('old context read failed'));await h.flush();assert.throws(()=>state(h),/not found/);assert.equal(reads(h).length,2);assert.deepEqual(writes(h),[]);assert.deepEqual(h.externalErrors,[]);h.unmount();
});

test('34e81527: a superseding manual deployment read keeps its result after the prior read fails or returns a mismatched task',()=>checkGenerated(async ({pick,index})=>{
 const stale=deferred();let previous,readsStarted=0;
 const h=deploymentHarness({override:async(method,data,standard)=>{
  const result=await standard(method,data);
  if(method!=='task.deployment.context')return result;
  if(++readsStarted===1){previous=result;return stale.promise;}
  return {...result,environments:result.environments.map(row=>({...row,name:`Current ${index}`}))};
 }});
 try{
  await h.flush();retry(h).props.onClick();await h.flush();
  assert(choices(h).includes(`Current ${index}`));
  if(pick([true,false]))stale.reject(Error('Original read failed'));
  else stale.resolve({...previous,taskId:`foreign-${index}`,environments:[]});
  await h.flush();assert(choices(h).includes(`Current ${index}`));assert.equal(execute(h).props.disabled,false);
  assert.deepEqual(writes(h),[]);assert.deepEqual(h.externalErrors,[]);
 }finally{stale.resolve(previous);h.unmount();}
}));

test('late context success after a worker gate closes cannot release deployment controls',async()=>{
 const pending=deferred();let answer;const h=deploymentHarness({override:async(method,data,standard)=>{if(method==='task.deployment.context'){answer=await standard(method,data);return pending.promise;}return standard(method,data);}});
 await h.flush();h.update({worker:false,restoring:true});await h.flush();pending.resolve(answer);await h.flush();assert(h.text(state(h)).includes('正在核对'));assert.equal(execute(h).props.disabled,true);assert.equal(reads(h).length,1);assert.deepEqual(writes(h),[]);h.unmount();
});

test('late old-task context success cannot replace the new task catalog or user science parameters',async()=>{
 const pending=deferred();let old;const h=deploymentHarness({override:async(method,data,standard)=>{const value=await standard(method,data);if(method==='task.deployment.context'&&data.taskId==='workflow-A'){old={...value,environments:value.environments.map(environment=>({...environment,name:'Obsolete task A resource'}))};return pending.promise;}return value;}});
 await h.flush();const next=deploymentFixture('workflow-B');next.task.parameters.md={temperature:310};h.setTask(next.task,next.run);await h.flush();assert(choices(h).includes('Research environment A'));pending.resolve(old);await h.flush();assert(!choices(h).includes('Obsolete'));assert.equal(h.props.task.id,'workflow-B');assert.equal(h.props.task.parameters.md.temperature,310);assert.equal(reads(h).length,2);assert.deepEqual(writes(h),[]);assert.deepEqual(h.externalErrors,[]);h.unmount();
});

test('unmount invalidates a pending context and cannot publish a late success or schedule refreshes',async()=>{
 const pending=deferred();let answer;const h=deploymentHarness({override:async(method,data,standard)=>{const value=await standard(method,data);if(method==='task.deployment.context'){answer=value;return pending.promise;}return value;}});
 await h.flush();const before={calls:h.calls.length,refreshes:h.refreshes()};h.unmount();pending.resolve(answer);await h.flush();assert.equal(h.calls.length,before.calls);assert.equal(h.refreshes(),before.refreshes);assert.deepEqual(h.externalErrors,[]);assert.deepEqual(writes(h),[]);
});

test('changed parent executable/repository facts trigger one scoped reread without altering deployment settings',async()=>{
 const h=deploymentHarness();await h.flush();const before=structuredClone(h.props.task.deployment.config);
 h.update({environments:h.props.environments.map(environment=>({...environment,executables:{...environment.executables,python:'/fixture/updated'},repositories:{pydyn:'/fixture/versioned-source'}}))});await h.flush();assert.equal(reads(h).length,2);assert(reads(h).every(call=>call.data.taskId===h.props.task.id));assert.deepEqual(h.props.task.deployment.config,before);assert.deepEqual(writes(h),[]);h.unmount();
});

test('retired WSL deployments display their original record without touching any worker',async()=>{
 for(const kind of ['wsl',undefined]){
  const initial=deploymentFixture('retired-workflow');
  initial.task.deployment.workerBinding={kind,distribution:'Fixture Ubuntu',root:'/fixture/retired',port:8767};
  initial.task.artifacts.push({id:'older-local-job',kind:'run'});
  const recovery=[];
  const h=deploymentHarness({initial,properties:{worker:false,onAutomaticRestore:()=>recovery.push('restore'),onReconnect:()=>recovery.push('connect'),onReviewWorkerUpdate:()=>recovery.push('update')}});
  try{
   await h.flush();
   h.update({worker:true}); // A different connected service cannot take ownership of this record.
   await h.flush();
   assert.match(h.text(state(h)),/本地 WSL 作业服务已移除/);
   const history=h.text(h.find(node=>node.props?.['data-testid']==='deployment-historical-run'));
   assert.match(history,/run-retired-workflow/);
   assert.match(history,/older-local-job/);
   assert.equal(h.find(node=>node.type==='fieldset').props.disabled,true);
   assert.throws(()=>h.find(node=>node.type==='select'&&node.props?.['aria-label']==='本地算力用途'),/not found/);
   assert.doesNotMatch(h.text(state(h)),/恢复此流程的连接|重新读取/);
   for(const id of ['save-deployment','prepare-deployment','reconcile-deployment-run','execute-deployment']){
    const button=h.find(node=>node.props?.['data-testid']===id);
    assert.equal(button.props.disabled,true);
    await button.props.onClick(); // Even a direct invocation must not dispatch.
   }
   await h.flush();
   assert.deepEqual(recovery,[]);
   assert.deepEqual(h.calls,[]);
   assert.deepEqual(h.servers.get(initial.task.id),initial.task);
  }finally{h.unmount();}
 }
});

test('one passive restoration attempt remains separate from an explicit reconnect and catalog recovery',async()=>{
 let automatic=0,explicit=0;const h=deploymentHarness({properties:{worker:false,restoring:true,onAutomaticRestore:()=>{automatic++;},onReconnect:()=>{explicit++;}}});await h.flush();assert.equal(automatic,0);
 h.update({restoring:false});await h.flush();h.update({restoring:true});await h.flush();h.update({restoring:false});await h.flush();assert.equal(automatic,1);assert.equal(explicit,0);assert.equal(reads(h).length,0);
 h.find(node=>node.type==='button'&&h.text(node)==='恢复此流程的连接').props.onClick();await h.flush();assert.equal(explicit,1);assert.equal(reads(h).length,0,'A callback alone does not assert worker readiness');h.update({worker:true});await h.flush();assert.equal(reads(h).length,1);assert(choices(h).includes('Research environment A'));assert.deepEqual(writes(h),[]);h.unmount();
});

test('unbound and PR19 project drafts keep the SSH server and cluster choices',async()=>{
 for(const projectDraft of [false,true]){
  const initial=deploymentFixture('ssh-draft');
  delete initial.task.deployment;
  initial.task.artifacts=[];
  if(projectDraft){initial.task.projectId='project';initial.task.authoring={projectId:'project'};}
  const restored=[];
  const h=deploymentHarness({initial,properties:{worker:false,onAutomaticRestore:()=>restored.push(initial.task.id)}});
  try{
   await h.flush();
   assert.deepEqual(restored,[initial.task.id]);
   h.update({worker:true});await h.flush();
   const location=h.find(node=>node.type==='select'&&node.props?.['aria-label']==='计算位置');
   assert.match(h.text(location),/SSH 集群/);
   assert.match(h.text(location),/当前 SSH 服务器/);
   assert.doesNotMatch(h.text(location),/WSL/);
   assert.deepEqual(reads(h).map(call=>call.data.taskId),[initial.task.id]);
   assert.deepEqual(writes(h),[]);
  }finally{h.unmount();}
 }
});

test('explicit reconnect waits for its acknowledgement before refreshing the actual catalog and prevents duplicate clicks',async()=>{
 const reconnect=deferred();let contexts=0,connections=0;const h=deploymentHarness({properties:{onReconnect:()=>{connections++;return reconnect.promise;}},override:(method,data,standard)=>method==='task.deployment.context'&&++contexts===1?Promise.reject(Error('initial read unavailable')):standard(method,data)});
 await h.flush();h.find(node=>node.type==='button'&&h.text(node)==='恢复此流程的连接').props.onClick();await h.flush();assert.equal(connections,1);assert.equal(reads(h).length,1);assert.equal(h.find(node=>node.type==='button'&&h.text(node)==='正在连接…').props.disabled,true);
 reconnect.resolve();await h.flush();assert.equal(reads(h).length,2);assert.throws(()=>state(h),/not found/);assert.deepEqual(writes(h),[]);h.unmount();
});

test('resource readiness enables the explicit execution action without requiring optional human review or starting implicitly',async()=>{
 const h=deploymentHarness();await h.flush();assert.equal(execute(h).props.disabled,false);assert.deepEqual(writes(h),[]);h.review();await h.flush();assert.equal(execute(h).props.disabled,false);
 h.update({worker:false,restoring:true});await h.flush();assert.equal(execute(h).props.disabled,true);assert.equal(h.props.task.deployment.prepared.artifactId,'run-workflow-A');assert.deepEqual(writes(h),[]);h.unmount();
});

test('Selecting a compute resource saves a new deployment without a compute project',async()=>{
 const h=deploymentHarness();
 await h.flush();h.target('env-B');await h.flush();h.click('save-deployment');await h.flush();
 const saves=h.calls.filter(call=>call.method==='task.deployment.save');
 assert.equal(saves.length,1);
 assert.equal(saves[0].data.value.targetId,'env-B');
 assert.equal(saves[0].data.value.projectId,'');
 assert(!h.calls.some(call=>call.method==='task.deployment.createProject'));
 assert.throws(()=>h.find(node=>node.props?.['data-testid']==='deployment-project-settings'),/not found/);h.unmount();
});
