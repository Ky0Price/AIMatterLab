import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {createConversationActivity} from '../../backend/main/compute/conversation-activity.mjs';
import {managedProjectAccess} from '../../backend/main/compute/managed-project-access.mjs';
import {createManagedWorkbench} from '../../desktop/platform/managed-workbench.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

test('managed snapshots reuse exact owners only within one response and keep per-source observations',async t=>{
 const root=mkdtempSync(join(tmpdir(),'aimlab-managed-snapshot-')),catalog=new Catalog(root);
 t.after(()=>{catalog.db.close();rmSync(root,{recursive:true,force:true});});
 const activity=createConversationActivity({catalog,now:()=>200});
 const records=new TaskRecords(catalog,()=>{}),handlers=new Map();
 const originalBound=records.bound.bind(records),list=catalog.list.bind(catalog);
 let boundReads=0,runLists=0;
 records.bound=(...args)=>{boundReads++;return originalBound(...args);};
 catalog.list=kind=>{if(kind==='conversation-compute-run')runLists++;return list(kind);};
 createManagedWorkbench({catalog,records,resourceActivity:activity,projectAccess:managedProjectAccess({catalog}),
  profiles:{},registration:{},terminal:{connections:{}},workflow:{},agents:{turnStates:()=>[]},
  handle:(name,handler)=>handlers.set(name,handler),dispatch:()=>{},notify:()=>{}});
 const snapshot=()=>{boundReads=0;runLists=0;return handlers.get('compute.managed.snapshot')({});};
 await checkGenerated(({index,integer,pick})=>{
  catalog.db.exec('DELETE FROM records');
  const threadId='shared-thread-'+index, projectId='project-'+index;
  const owner={provider:pick(['codex','qwen','kimi']),threadId,projectId,taskId:null};
  const other={...owner,provider:'deepseek'};
  for(const chat of [owner,other]){
   const id=chat.provider+':'+chat.threadId;
   catalog.put('conversation',id,{...chat,id});
  }
  const sourceFiles=['west','east'].map((id,slot)=>{
   const profileId='resource-'+id;
   activity.style({id:profileId,kind:'ssh',name:id});
   return {id,profileId,kind:'ssh',runs:[{id:'run-0',status:'succeeded',observedAt:120+slot}],schedules:[]};
  });
  for(const source of sourceFiles)catalog.put('managed-worker-snapshot',source.id,source);
  const total=integer(2,9);
  const add=(scope,sourceId,runId,started=1)=>{
   activity.recordRun({scope,sourceId,runId,kind:'cluster-run',resourceId:'r',
    observation:{id:runId,kind:'cluster-run',status:'succeeded'},observationStartedAt:started});
  };
  for(const {id} of sourceFiles)for(let i=0;i<total;i++)add(owner,id,'run-'+i);
  add(other,'west','run-0');
  add({...owner,projectId:'revoked-project'},'east','run-0');
  add(owner,'west','unobserved',0);
  const first=snapshot();
  assert.equal(runLists,1);
  assert.equal(boundReads,2);
  assert.deepEqual(first.runConversations.map(link=>[link.provider,link.sourceId,link.runId]).sort(),[
   ...sourceFiles.flatMap(({id})=>Array.from({length:total},(_,i)=>[owner.provider,id,'run-'+i])),
   [other.provider,'west','run-0'],
  ].sort());
  const badges=first.conversations.find(value=>value.provider===owner.provider).badges;
  assert.deepEqual(badges.map(({profileId,status,observedAt})=>[profileId,status,observedAt]).sort(),[
   ['resource-east','offline',121],['resource-west','offline',120],
  ]);
  const mark=pick(['retired-conversation-context','deleted-conversation']);
  catalog.put(mark,other.provider+':'+threadId,{retiredAt:1});
  const task={...owner,id:'existing-workflow',updatedAt:2};
  catalog.put('agent-task',task.id,task);
  assert.deepEqual(snapshot().runConversations,[]);
  assert.equal(boundReads,1);
  catalog.remove('agent-task',task.id);
  assert.equal(snapshot().runConversations.length,total*2);
  assert.equal(boundReads,1);
 });
});

test('the managed snapshot reads workflow history only while a worker source can contribute a badge',async t=>{
 const root=mkdtempSync(join(tmpdir(),'aimlab-snapshot-no-sources-')),catalog=new Catalog(root);
 t.after(()=>{catalog.db.close();rmSync(root,{recursive:true,force:true});});
 const activity=createConversationActivity({catalog,now:()=>200}),records=new TaskRecords(catalog,()=>{});
 const handlers=new Map(),read=records.tasks.bind(records);
 let taskReads=0;
 records.tasks=()=>{taskReads++;return read();};
 createManagedWorkbench({catalog,records,resourceActivity:activity,projectAccess:managedProjectAccess({catalog}),
  profiles:{},registration:{},terminal:{connections:{}},workflow:{},agents:{turnStates:()=>[]},
  handle:(name,handler)=>handlers.set(name,handler),dispatch:()=>{},notify:()=>{}});
 const snapshot=()=>handlers.get('compute.managed.snapshot')({});
 await checkGenerated(({index,integer,pick})=>{
  catalog.db.exec('DELETE FROM records');
  const sourceId='source-'+index,profileId='profile-'+index;
  const owner={provider:pick(['codex','deepseek','kimi']),threadId:'thread-'+index,projectId:'p'};
  const taskId='task-'+index,runId='run-'+index;
  const kind=pick(['run','cluster-run']),observedAt=integer(1,180);
  catalog.transaction(()=>{
   catalog.put('agent-task',taskId,{id:taskId,...owner,workerSourceId:sourceId,artifacts:[{kind,id:runId}]});
   for(let i=0;i<integer(1,12);i++)catalog.put('agent-task','unrelated-'+i,{id:'unrelated-'+i,
    ...owner,threadId:'other-'+i,workerSourceId:'other-source',artifacts:[{kind,id:runId}]});
   activity.style({id:profileId,kind:'ssh',name:'Retained worker'});
  });
  taskReads=0;
  const empty=snapshot();
  assert.deepEqual(empty.sources,[]);
  assert.deepEqual(empty.conversations,[]);
  assert.equal(taskReads,0);
  catalog.put('managed-worker-snapshot',sourceId,{id:sourceId,profileId,kind:'ssh',schedules:[],
   runs:[{id:runId,status:'succeeded',observedAt}]});
  const available=snapshot();
  assert.equal(available.sources.length,1);
  assert.deepEqual(available.conversations.map(({provider,threadId,badges})=>[provider,threadId,
   ...badges.map(badge=>[badge.profileId,badge.status,badge.observedAt])]),
   [[owner.provider,owner.threadId,[profileId,'offline',observedAt]]]);
  assert.equal(taskReads,1);
  catalog.remove('managed-worker-snapshot',sourceId);
  assert.deepEqual(snapshot(),empty);
  assert.equal(taskReads,1);
 });
});
