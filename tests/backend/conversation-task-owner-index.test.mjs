import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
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

test('conversation deletion uses the owned database keys despite misleading payload IDs and legacy owner encodings',async t=>{
 const {catalog}=fixture(t),publish=[],records=new TaskRecords(catalog,event=>publish.push(event));
 const indexed=catalog.statements.tasksForConversation;
 await checkGenerated(({index,integer,pick})=>{
  catalog.db.exec('DELETE FROM records; DELETE FROM record_recovery');
  publish.length=0;
  const provider=pick(['codex','deepseek','kimi','compatible','qwen']);
  const foreignProvider=provider==='codex'?'deepseek':'codex';
  const threadId=pick(['original','alpha:β','🧪','with\u0000zero','lone\uD800surrogate']);
  const conversation={id:key(provider,threadId),provider,threadId,name:'Delete this conversation',titleVersion:1};
  const other={id:key(foreignProvider,threadId),provider:foreignProvider,threadId,name:'Keep this conversation',titleVersion:1};
  const count=integer(1,8);
  const owned=Array.from({length:count},(_,i)=>'owned-'+i);
  const foreign=Array.from({length:count},(_,i)=>'foreign-'+i);
  const insert=(id,value)=>catalog.statements.put.run('agent-task',id,value);
  if(index%3===1)delete catalog.statements.tasksForConversation;
  else catalog.statements.tasksForConversation=indexed;
  catalog.transaction(()=>{
   catalog.put('conversation',conversation.id,conversation);
   catalog.put('conversation',other.id,other);
   catalog.put('conversation-bookmarks',conversation.id,{saved:[1]});
   for(let i=0;i<count;i++){
    const unrelated={id:foreign[i],provider:foreignProvider,threadId,parameters:{keep:i}};
    const task={id:foreign[i],provider,threadId,parameters:{owned:i}};
    catalog.put('agent-task',foreign[i],unrelated);
    if(i%2===0){
     insert(owned[i],'{\"provider\":'+JSON.stringify(foreignProvider)+','+JSON.stringify(task).slice(1));
    }else catalog.put('agent-task',owned[i],task);
   }
   catalog.put('agent-task','unbound',{id:'unbound',provider});
   insert('damaged','{');
  });
  const all=()=>catalog.db.prepare("SELECT id,data FROM records WHERE kind='agent-task' ORDER BY id").all();
  const survivors=all().filter(row=>!owned.includes(row.id));
  const deleted=records.remove(conversation.id);
  assert.deepEqual(deleted,{id:conversation.id,provider,threadId,taskIds:owned});
  assert.deepEqual(all(),survivors);
  assert.equal(catalog.get('conversation',conversation.id),null);
  assert.equal(catalog.get('conversation-bookmarks',conversation.id),null);
  assert.deepEqual(catalog.get('conversation',other.id),other);
  assert.equal(catalog.recovery().find(row=>row.id==='damaged')?.kind,'agent-task');
  assert.deepEqual(records.remove(conversation.id),deleted);
  assert.deepEqual(publish,[{method:'studio/conversationDeleted',provider,params:deleted}]);
 });
});

test('owner lookups preserve damaged BLOBs even when SQLite extracts a different owner',async t=>{
 const {catalog}=fixture(t),records=bind(catalog);
 await checkGenerated(({index,integer,pick})=>{
  catalog.db.exec('DELETE FROM records; DELETE FROM record_recovery');
  const provider=pick(['codex','kimi','qwen','deepseek','compatible']);
  const threadId=pick(['owner','owned-β','owned-🧪']);
  const other=threadId+'-unrelated-'+index;
  const conversation=records.remember({provider,threadId,name:'Remove this conversation'});
  const owned=save(catalog,'owned',provider,threadId,1);
  const keep=save(catalog,'keep',provider,other,2);
  const raw=Buffer.from(JSON.stringify({provider,threadId:other,updatedAt:integer(1,20)}));
  catalog.statements.put.run('agent-task','historical-blob',raw);

  assert.deepEqual(records.remove(conversation.id).taskIds,[owned.id]);
  assert.deepEqual(catalog.get('agent-task','keep'),keep);
  assert.deepEqual(catalog.statements.get.get('agent-task','historical-blob').data,new Uint8Array(raw));
  assert.deepEqual(catalog.recovery().map(row=>[row.kind,row.id]),[['agent-task','historical-blob']]);
 });
});

test('ownership follows the original decoder when old text has malformed UTF-8',async t=>{
 const {catalog}=fixture(t),records=bind(catalog);
 const insert=catalog.db.prepare("INSERT INTO records VALUES('agent-task',?,CAST(? AS TEXT))");
 await checkGenerated(({index,pick,string})=>{
  catalog.db.exec('DELETE FROM records; DELETE FROM record_recovery');
  const provider=pick(['codex','kimi','qwen','deepseek','compatible']);
  const prefix=string('abc')+'-'+index;
  const conversation=records.remember({provider,threadId:prefix+'\ufffd',name:'Remove this conversation'});
  const keep=save(catalog,'keep',provider,prefix,2);
  const raw=Buffer.concat([Buffer.from(`{"id":"legacy","provider":"${provider}","threadId":"${prefix}`),
   Buffer.from([pick([0x80,0x81,0xff])]),Buffer.from('","updatedAt":1}')]);
  insert.run('legacy',raw);
  assert.equal(records.bound(provider,conversation.threadId)?.id,'legacy');
  assert.deepEqual(records.remove(conversation.id).taskIds,['legacy']);
  assert.deepEqual(catalog.get('agent-task','keep'),keep);
 });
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

test('first upgrade under a write lock can read the pre-index catalog and build indexes on reopen',t=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'aimlab-pre-index-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const legacy=new DatabaseSync(path.join(root,'catalog.sqlite'));
 const task={id:'task',provider:'codex',threadId:'old',updatedAt:1};
 try{
  // The complete eb365da8 schema, before any of the optional owner indexes existed.
  legacy.exec(`PRAGMA journal_mode=WAL;
   CREATE TABLE records(kind TEXT,id TEXT,data TEXT,PRIMARY KEY(kind,id));
   CREATE TABLE record_recovery(kind TEXT,id TEXT,data TEXT,error TEXT,detected_at INTEGER,PRIMARY KEY(kind,id,data));`);
  legacy.prepare('INSERT INTO records VALUES(?,?,?)').run('agent-task',task.id,JSON.stringify(task));
  legacy.exec('BEGIN IMMEDIATE');
  const reader=new Catalog(root);
  try{
   assert.equal(reader.tasksForConversation('codex','old'),undefined);
   assert.deepEqual(bind(reader).bound('codex','old'),task);
  }finally{reader.db.close();}
  legacy.exec('ROLLBACK');
 }finally{legacy.close();}
 const upgraded=new Catalog(root);
 try{
  assert.deepEqual(upgraded.tasksForConversation('codex','old'),[task]);
  assert.deepEqual(bind(upgraded).bound('codex','old'),task);
 }finally{upgraded.db.close();}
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

test('duplicate persisted identity keys use the last owner in both recovery and workflow binding',async t=>{
 const indexed=fixture(t).catalog,original=fixture(t).catalog;
 t.mock.method(Date,'now',()=>22000);
 await checkGenerated(({index,integer,pick})=>{
  const joined=(key,value)=>JSON.stringify(key)+':'+JSON.stringify(value);
  const byProvider=index%2===0;
  const ownerField=byProvider?'provider':'threadId';
  const threadId=pick(['saved','材料','🧪','contains\u0000nul'])+'-'+integer(1,300);
  const real=byProvider?{provider:'kimi',threadId}:{provider:'codex',threadId:threadId+'-current'};
  const first={provider:'codex',threadId};
  const aliases=byProvider?[String.raw`"\u0070rovider"`,String.raw`"provid\u0065r"`]:
   [String.raw`"\u0074hreadId"`,String.raw`"thread\u0049d"`];
  const spelling=pick([JSON.stringify(ownerField),...aliases]);
  const finalSpelling=pick([JSON.stringify(ownerField),...aliases]);
  const earlier=index%8===1?null:index%8===3?'':first[ownerField];
  const nested={...first,provider:'keep-nested-owner'};
  const last=index%8===5?null:real[ownerField];
  const raw='{'+[joined('id','draft'),joined('name','Recovered task'),joined('updatedAt',10),
   joined(byProvider?'threadId':'provider',byProvider?real.threadId:real.provider),
   spelling+':'+JSON.stringify(earlier),joined('parameters',nested),finalSpelling+':'+JSON.stringify(last)].join(',')+'}';
  const expected=JSON.parse(raw);
  const normal={id:'older',...real,name:'Stored earlier',updatedAt:3};
  for(const catalog of [indexed,original]){
   catalog.db.exec('DELETE FROM records; DELETE FROM record_recovery;');
   catalog.put('conversation',key(first.provider,first.threadId),{
    id:key(first.provider,first.threadId),...first,name:'Saved',titleVersion:1,updatedAt:2});
   if(index%4===0)catalog.put('agent-task',normal.id,normal);
   catalog.statements.put.run('agent-task','draft',raw);
  }
  const a=[],b=[];
  const projected=new TaskRecords(indexed,event=>a.push(event));
  const complete=new TaskRecords({get:original.get.bind(original),put:original.put.bind(original),list:original.list.bind(original)},
   event=>b.push(event));
  assert.deepEqual(projected.bound(real.provider,real.threadId),complete.bound(real.provider,real.threadId));
  if(expected.threadId)assert.deepEqual(projected.bound(real.provider,real.threadId),expected);
  assert.deepEqual(projected.conversations(),complete.conversations());
  assert.deepEqual(a,b);
  assert.deepEqual(indexed.list('conversation'),original.list('conversation'));
  assert.deepEqual(indexed.statements.get.get('agent-task','draft').data,raw);
 });
});

test('opening an old catalog indexes existing exact and ambiguous owners without rewriting the rows',t=>{
 const {root,catalog}=fixture(t);
 const ambiguous='{"id":"cross","provider":"codex","provider":"kimi","threadId":"kept","name":"Legacy"}';
 catalog.db.exec('DROP INDEX IF EXISTS agent_task_ambiguous_owner; DROP INDEX IF EXISTS agent_task_binary_ambiguous_owner');
 catalog.statements.put.run('agent-task','cross',ambiguous);
 save(catalog,'exact','codex','kept',1);
 const reopened=new Catalog(root);
 try {
  assert.equal(bind(reopened).bound('kimi','kept')?.id,'cross');
  assert.equal(bind(reopened).bound('codex','kept')?.id,'exact');
  assert.equal(reopened.statements.get.get('agent-task','cross').data,ambiguous);
 } finally { reopened.db.close(); }
});

test('retained text and fresh binary recovery indexes classify the same legacy owner records',async t=>{
 const fresh=fixture(t).catalog,{root,catalog:legacy}=fixture(t);
 legacy.db.exec(`DROP INDEX IF EXISTS agent_task_binary_ambiguous_owner;
  CREATE INDEX IF NOT EXISTS agent_task_ambiguous_owner ON records(id) WHERE kind='agent-task' AND
  (CASE WHEN json_valid(data) THEN
   json_type(json_remove(data,'$.provider'),'$.provider') IS NOT NULL OR
   json_type(json_remove(data,'$.threadId'),'$.threadId') IS NOT NULL ELSE 0 END)`);
 const text=new Catalog(root);
 try{
  assert.match(text.statements.taskConversationOwners.sourceSQL,/INDEXED BY agent_task_ambiguous_owner/);
  if(fresh.db.prepare("SELECT 1 FROM pragma_function_list WHERE name='jsonb_remove'").get()){
   assert.match(fresh.statements.taskConversationOwners.sourceSQL,/INDEXED BY agent_task_binary_ambiguous_owner/);
  }
  await checkGenerated(({index,pick})=>{
   const threadId=pick(['甲','ordinary','🧪','null\u0000tail']);
   const raw=pick([JSON.stringify({id:'task',provider:'codex',threadId,parameters:{provider:'nested'}}),
    String.raw`{"id":"task","provider":null,"\u0070rovider":"codex","threadId":`+JSON.stringify(threadId)+'}',
    String.raw`{"id":"task","provider":"codex","threadId":"alias","thread\u0049d":`+JSON.stringify(threadId)+'}',
    '{"id":"task","provider":"codex","threadId":"first","threadId":null}', '[]', '{unclosed', 'null']);
   for(const catalog of [fresh,text])catalog.statements.put.run('agent-task','task',raw);
   assert.deepEqual(fresh.statements.taskConversationOwners.all(),text.statements.taskConversationOwners.all(),index);
   assert.deepEqual(fresh.tasksForConversation('codex',threadId),text.tasksForConversation('codex',threadId),index);
  });
 }finally{text.db.close();}
});
