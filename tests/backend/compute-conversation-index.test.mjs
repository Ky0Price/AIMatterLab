import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createConversationActivity} from '../../backend/main/compute/conversation-activity.mjs';
import {createComputeSubmitAttempts} from '../../backend/main/compute/managed-compute-attempts.mjs';

const attemptKind='managed-compute-submit-attempt',runKind='conversation-compute-run';
const fixture=t=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'aimlab-compute-index-')),catalog=new Catalog(root);
 assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));
 t.after(()=>{catalog.db.close();rmSync(root,{recursive:true,force:true});});
 return {root,catalog};
};
function save(catalog,owner,runId,sourceId,stamp,state='unconfirmed'){
 const ref={...owner,runId,sourceId,kind:'cluster-run',resourceId:`ssh:${sourceId}`};
 const attempt={...ref,state,attemptId:`${sourceId}:${runId}`,startedAt:stamp};
 catalog.put(attemptKind,JSON.stringify([sourceId,ref.kind,runId]),attempt);
 catalog.put(runKind,JSON.stringify([owner.provider,owner.threadId,owner.taskId,owner.projectId,sourceId,runId]),{
  ...ref,lastObservation:{startedAt:stamp,status:'queued',jobId:String(1000+stamp)},
 });
}
function computeContext(catalog){
 const attempts=createComputeSubmitAttempts({catalog}),activity=createConversationActivity({catalog});
 return {attempts,activity,display(scope){
  const state=attempts.conversationState(scope);
  return {...state,observations:activity.modelObservations(scope,state.history)};
 }};
}

test('indexed project context agrees with the original scan across generated scopes and preserves exact old-task observations',t=>{
 const {catalog}=fixture(t),legacy={get:catalog.get.bind(catalog),list:catalog.list.bind(catalog)};
 const indexed=computeContext(catalog),scan=computeContext(legacy);
 const providers=['deepseek','qwen','codex'],threads=['shared','unicode-雪','legacy-\uD800-turn','nul\u0000turn'];
 const projects=['project-a','project-b'],tasks=[null,'previous-task','another-task'];
 const main={provider:'deepseek',threadId:'shared',projectId:'project-a',taskId:null};
 let seed=0x20261203;
 const pick=count=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed>>>16)%count;};
 catalog.transaction(()=>{
  for(let i=0;i<360;i++)save(catalog,{provider:providers[pick(providers.length)],threadId:threads[pick(threads.length)],
   projectId:projects[pick(projects.length)],taskId:tasks[pick(tasks.length)]},`generated-${i}`,`source-${pick(3)}`,pick(6),
   ['observed','unconfirmed','not_started'][pick(3)]);
  save(catalog,{...main,taskId:'previous-task'},'matching-old-task','source-1',200);
  save(catalog,{...main,projectId:'project-b'},'different-project','source-1',201);
  save(catalog,{...main,taskId:'previous-task'},'proved-not-started','source-2',202,'not_started');
  save(catalog,{...main,taskId:'previous-task'},'matching-old-task','alternate-source',203,'not_started');
  save(catalog,{...main,provider:'qwen',taskId:'previous-task'},'foreign-context','source-3',205);
 });
 const insert=catalog.db.prepare('INSERT INTO records VALUES(?,?,?)');
 for(const kind of [attemptKind,runKind])insert.run(kind,'malformed','{invalid JSON');
 for(const provider of providers)for(const threadId of threads)for(const projectId of projects)for(const taskId of tasks){
  const owner={provider,threadId,projectId,taskId};
  assert.deepEqual(indexed.display(owner),scan.display(owner));
  assert.deepEqual(indexed.activity.runsFor(owner),scan.activity.runsFor(owner));
 }
 const {attempts,observations}=indexed.display(main);
 assert.equal(attempts[0].originalTaskId,'previous-task');
 assert.equal(observations[0].runId,'matching-old-task');
 assert.equal(observations[0].sourceId,'source-1');
 assert(!observations.some(row=>row.runId==='different-project'||row.runId==='proved-not-started'));
 assert.equal(observations.filter(row=>row.runId==='matching-old-task').length,1);
 assert(!observations.some(row=>row.runId==='foreign-context'));
 const explicitForeignHistory=scan.attempts.history({...main,provider:'qwen'});
 const legacyProjection=indexed.activity.modelObservations(main,explicitForeignHistory);
 assert.deepEqual(legacyProjection,scan.activity.modelObservations(main,explicitForeignHistory));
 assert.equal(legacyProjection[0].runId,'foreign-context');
 assert.deepEqual(catalog.recovery().map(row=>row.kind).sort(),[runKind,attemptKind]);
 const list=catalog.list.bind(catalog);
 catalog.list=kind=>{
  assert(![attemptKind,runKind].includes(kind),'ordinary project context must avoid both global scans');
  return list(kind);
 };
 assert.deepEqual(indexed.display(main),scan.display(main));
});

test('lookup follows committed changes from another connection and survives optional index contention',t=>{
 const {root,catalog}=fixture(t),owner={provider:'deepseek',threadId:'bound',projectId:'project',taskId:null};
 save(catalog,owner,'existing','source',7);
 catalog.db.exec('DROP INDEX managed_compute_attempt_owner; DROP INDEX conversation_compute_run_owner');
 let before;
 catalog.transaction(()=>{
  const reader=new Catalog(root);
  try{
   assert.equal(reader.computeAttemptsForConversation(owner.provider,owner.threadId),undefined);
   assert.equal(reader.computeRunsForConversation(owner.provider,owner.threadId),undefined);
   before=computeContext(reader).display(owner);
   assert.equal(before.observations[0].runId,'existing');
  }finally{reader.db.close();}
 });
 const writer=new Catalog(root),reader=new Catalog(root);
 try{
  const view=computeContext(reader);
  assert.deepEqual(view.display(owner),before);
  assert.throws(()=>writer.transaction(()=>{
   save(writer,owner,'rollback','source',8);
   assert.deepEqual(view.display(owner),before);
   throw Error('rollback');
  }),/rollback/);
  assert.deepEqual(view.display(owner),before);
  save(writer,owner,'committed','source',9);
  assert.deepEqual(view.display(owner).attempts.map(row=>row.runId),['committed','existing']);
  assert.deepEqual(view.display(owner).observations.map(row=>row.runId),['committed','existing']);
 }finally{reader.db.close();writer.db.close();}
});

test('all conversation-owned indexes match the decoded last provider and thread of legacy records',t=>{
 const {root,catalog}=fixture(t);
 const definitions=[
  ['agent-service-notification','serviceNotificationsForConversation'],
  [attemptKind,'computeAttemptsForConversation'],
  [runKind,'computeRunsForConversation'],
  ['resource-workspace-session','sessionWorkspacesForConversation'],
 ];
 const rows=[
  ['by-thread',String.raw`{"provider":"codex","threadId":"old","thread\u0049d":"current"}`],
  ['by-provider',String.raw`{"provider":"kimi","\u0070rovider":"codex","threadId":"current"}`],
  ['first-only','{"provider":"codex","threadId":"current","threadId":"different"}'],
  ['same','{"provider":"codex","threadId":"current","threadId":"current"}'],
  ['plain','{"provider":"codex","threadId":"current"}'],
 ];
 catalog.transaction(()=>{
  for(const [kind] of definitions)for(const [id,raw] of rows)catalog.statements.put.run(kind,id,raw);
 });
 const reopened=new Catalog(root);
 try{
  for(const [kind,method] of definitions){
   for(const [provider,threadId] of [['codex','current'],['codex','old'],['kimi','current'],['codex','different']]){
    const expected=catalog.list(kind).filter(row=>row.provider===provider&&row.threadId===threadId);
    assert.deepEqual(reopened[method](provider,threadId),expected,kind+' '+provider+':'+threadId);
   }
   for(const [id,raw] of rows)assert.equal(reopened.statements.get.get(kind,id).data,raw);
  }
 }finally{reopened.db.close();}
});
