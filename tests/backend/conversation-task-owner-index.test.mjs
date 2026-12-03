import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {TaskRecords} from '../../backend/main/workspace/task-records.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';

const bind=catalog=>new TaskRecords(catalog,()=>{});
const scan=catalog=>bind({get:catalog.get.bind(catalog),list:catalog.list.bind(catalog)});
const key=(provider,threadId)=>`${provider}:${threadId}`;
function save(catalog,id,provider,threadId,updatedAt){
 const value={id,provider,threadId,updatedAt,parameters:{engine:'gpumd.sampling'}};
 catalog.put('agent-task',id,value);
 return value;
}
function fixture(t){
 const root=mkdtempSync(path.join(os.tmpdir(),'aimlab-owner-index-')),catalog=new Catalog(root);
 assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));
 t.after(()=>{catalog.db.close();rmSync(root,{recursive:true,force:true});});
 return {root,catalog};
}

test('indexed owner lookup agrees with the original scan on generated owners and old task revisions',t=>{
 const {catalog}=fixture(t),indexed=bind(catalog),original=scan(catalog);
 const providers=['codex','kimi','qwen','deepseek','compatible'];
 const threads=['ordinary','another','alpha:β','🧪','a\uD800b','line\u0000suffix','line'];
 let seed=0x12032026;
 const pick=count=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return (seed>>>16)%count;};
 for(let i=0;i<240;i++)save(catalog,`fixture-${240-i}`,providers[pick(providers.length)],threads[pick(threads.length)],[undefined,null,0,1,3,'old'][pick(6)]);
 for(const provider of providers)for(const threadId of [...threads,'missing']){
  assert.deepEqual(indexed.bound(provider,threadId),original.bound(provider,threadId),key(provider,threadId));
 }
 const pinned=save(catalog,'manual-task','codex','ordinary',-1);
 catalog.put('conversation','codex:ordinary',{id:'codex:ordinary',taskId:pinned.id});
 assert.deepEqual(indexed.bound('codex','ordinary'),pinned);
 catalog.put('conversation','codex:ordinary',{id:'codex:ordinary',taskId:'missing-task'});
 assert.throws(()=>indexed.bound('codex','ordinary'),/Unknown task/);
});

test('owner lookups reflect updates, rollback, deletion and changes from another SQLite connection',t=>{
 const {root,catalog}=fixture(t),records=bind(catalog),other=new Catalog(root);
 try{
  assert.equal(records.bound('codex','redirect'),null);
  const task=save(other,'move','codex','before',1);
  assert.deepEqual(records.bound('codex','before'),task);
  assert.throws(()=>other.transaction(()=>{
   const uncommitted=save(other,'move','codex','redirect',2);
   assert.deepEqual(bind(other).bound('codex','redirect'),uncommitted);
   assert.equal(records.bound('codex','redirect'),null);
   throw Error('rollback');
  }),/rollback/);
  assert.deepEqual(records.bound('codex','before'),task);
  const moved=save(other,'move','codex','redirect',2);
  assert.equal(records.bound('codex','before'),null);
  assert.deepEqual(records.bound('codex','redirect'),moved);
  other.remove('agent-task','move');
  assert.equal(records.bound('codex','redirect'),null);
 }finally{other.db.close();}
});

test('a pre-index catalog reopens with both lookups and damaged-record recovery intact',t=>{
 const {root,catalog}=fixture(t);
 catalog.db.exec('DROP INDEX agent_task_owner');
 const expected=save(catalog,'kept','codex','old-thread',1);
 const deeplyNested={...expected,id:'legacy-deep',threadId:'old-deep',parameters:0};
 for(let i=0;i<1050;i++)deeplyNested.parameters=[deeplyNested.parameters];
 catalog.put('agent-task',deeplyNested.id,deeplyNested);
 catalog.db.prepare('INSERT INTO records VALUES(?,?,?)').run('agent-task','broken','{invalid json');
 const rows=catalog.db.prepare('SELECT * FROM records ORDER BY id').all();
 const reopened=new Catalog(root);
 try{
  assert.deepEqual(reopened.db.prepare('SELECT * FROM records ORDER BY id').all(),rows);
  assert.deepEqual(bind(reopened).bound('codex','old-thread'),expected);
  assert.equal(reopened.recovery().find(row=>row.id==='broken')?.kind,'agent-task');
  assert.deepEqual(bind(reopened).bound('codex','old-deep'),deeplyNested);
  assert.deepEqual(reopened.list('agent-task'),[expected,deeplyNested]);
  assert.throws(()=>reopened.get('agent-task','broken'),{code:'catalog_record_corrupt'});
 }finally{reopened.db.close();}
});

test('conversation list skips full task decoding only when recovery cannot change its result',async t=>{
 const indexed=fixture(t).catalog,original=fixture(t).catalog;
 t.mock.method(Date,'now',()=>20000);
 await checkGenerated(({index,integer,pick})=>{
  const mode=index%8;
  const threadId=pick(['same','alpha:β','🧪','with\u0000zero']);
  const owner={provider:'codex',threadId};
  const other={provider:'kimi',threadId};
  const available={...owner,id:key(owner.provider,owner.threadId),name:'Saved chat',titleVersion:1,updatedAt:2};
  const hidden={...other,id:key(other.provider,other.threadId),name:'Retired chat',titleVersion:1,updatedAt:3};
  const rows=[];
  for(let i=0;i<integer(3,12);i++)rows.push({id:'covered-'+i,...owner,name:'Workflow '+i,
   updatedAt:integer(0,40),parameters:{contents:'payload'.repeat(integer(1,70))}});
  rows.push({id:'unattached',provider:owner.provider,name:'Draft',updatedAt:300});
  const special={id:'legacy',provider:other.provider,threadId:other.threadId,name:'Recovered legacy',updatedAt:10};
  if(mode===1)rows.push(special,{...special,id:'older',updatedAt:8});
  if(mode===2||mode===7)rows.push(special);
  if(mode===3)rows.push({...special,threadId:'legacy\ud800'});
  if(mode===4){
   let nested=[];
   for(let i=0;i<1050;i++)nested=[nested];
   rows.push({...special,threadId:'deep',parameters:nested});
  }
  for(const catalog of [indexed,original]){
   catalog.db.exec('DELETE FROM records; DELETE FROM record_recovery;');
   catalog.transaction(()=>{
    catalog.put('conversation',available.id,available);
    if(mode===2||mode===7){
     catalog.put('conversation',hidden.id,hidden);
     catalog.put('retired-conversation-context',hidden.id,{retiredAt:17});
    }
    if(mode===3)catalog.put('conversation','kimi:legacy\ufffd',{...other,threadId:'legacy\ufffd',titleVersion:1,updatedAt:4});
    for(const row of rows)catalog.put('agent-task',row.id,row);
    if(mode===5||mode===6)catalog.statements.put.run('agent-task','damaged',mode===5?'{' : '[]');
   });
  }
  const indexedEvents=[],scanEvents=[];
  const projected=new TaskRecords(indexed,event=>indexedEvents.push(event));
  const complete=new TaskRecords({get:original.get.bind(original),put:original.put.bind(original),list:original.list.bind(original)},
   event=>scanEvents.push(event));
  const fullList=indexed.list.bind(indexed);
  let taskReads=0;
  indexed.list=kind=>{if(kind==='agent-task')taskReads++;return fullList(kind);};
  try{
   assert.deepEqual(projected.conversations(),complete.conversations());
  }finally{
   indexed.list=fullList;
  }
  assert.equal(taskReads,mode===0?0:1);
  assert.deepEqual(indexedEvents,scanEvents);
  assert.deepEqual(indexed.list('conversation'),original.list('conversation'));
  assert.deepEqual(indexed.recovery(),original.recovery());
 });
});
