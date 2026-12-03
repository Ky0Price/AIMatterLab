import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {DshBridge} from '../../agent/providers/dsh.mjs';
import {ApiModelBridge} from '../../agent/providers/api-model-bridge.mjs';

function fixture(t,Bridge,{utf16=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-dsh-checkpoint-'));
 if(utf16){
  const directory=path.join(root,'candidate');fs.mkdirSync(directory);
  const db=new DatabaseSync(path.join(directory,'catalog.sqlite'));
  db.exec("PRAGMA encoding='UTF-16le'; CREATE TABLE fixture_encoding(marker INTEGER)");db.close();
 }
 const candidate=new Catalog(path.join(root,'candidate')),full=new Catalog(path.join(root,'full'));
 const external=new Catalog(path.join(root,'candidate'));
 t.after(()=>{for(const catalog of [candidate,full,external])catalog.db.close();fs.rmSync(root,{recursive:true,force:true});});
 let apiKey='initial synthetic credential',writes=0;
 const bridge=new Bridge({root,catalog:candidate,provider:'compatible',credential:()=>({apiKey}),worker:()=>({tokens:{mcp:'local fixture token'}})});
 const patch=candidate.putDshTurn.bind(candidate);
 candidate.putDshTurn=(...args)=>{const applied=patch(...args);if(applied)writes++;return applied;};
 const kind=bridge.historyKind;
 const session={id:'sk-identifier-must-survive',nativeId:'sk-same-native',harness:'dsh',schemaVersion:1,provider:bridge.provider,
  name:'fixture',relatedHistory:{turns:[]},turns:[],updatedAt:1,details:{turns:[]}};
 const raw=(catalog,id=session.id)=>catalog.db.prepare('SELECT data FROM records WHERE kind=? AND id=?').get(kind,id).data;
 function expectCheckpoint(turn,expectedWrites){
  const before=writes;
  bridge.save(session,turn);
  full.put(kind,session.id,bridge.cleanProtocol(session));
  assert.equal(raw(candidate),raw(full));
  const revision=candidate.readRevision();
  assert.deepEqual(candidate.get(kind,session.id),full.get(kind,session.id));
  assert.equal(candidate.readRevision(),revision,'a normal read needs no canonical rewrite');
  assert.equal(writes-before,expectedWrites);
 }
 return {bridge,candidate,external,kind,session,raw,expectCheckpoint,rotate:key=>{apiKey=key;}};
}

for(const Bridge of [DshBridge,ApiModelBridge]){
 test(`${Bridge.name} current-turn checkpoints equal full serialization across 64 generated histories`,t=>{
  const {session,expectCheckpoint}=fixture(t,Bridge);
  expectCheckpoint(undefined,0);
  const segments=['中文 λ','\ud800','line\rline\n','sk-provider-receipt','Bearer some-value','initial synthetic credential',
   'local fixture token','apiKey = value','nested "turns":[]','𠮷','\u2028','quoted " braces {}'];
  for(let index=0;index<64;index++){
   const content=Array.from({length:index%5+1},(_,i)=>({type:'text',text:segments[(index*11+i*7)%segments.length]}));
   const turn={id:'sk-current-turn-'+index,status:'inProgress',items:[{id:'sk-model-item',type:'userMessage',content:[...content,{type:'image',fileId:'fixture'}]}]};
   session.name=content[0].text;session.details.note=content.at(-1).text;
   session.turns.push(turn);session.updatedAt++;
   expectCheckpoint(turn,1);
   turn.items.push({id:'sk-tool-id',type:'mcpToolCall',arguments:{api_key:'hidden',data:content},status:'completed',result:{content}});
   turn.status='completed';session.updatedAt++;
   expectCheckpoint(turn,1);
  }
 });

 test(`${Bridge.name} rebuilds checkpoints after secret changes, older repairs and outside writes`,t=>{
  const {bridge,candidate,external,kind,session,raw,expectCheckpoint,rotate}=fixture(t,Bridge);
  const old={id:'old',items:[{id:'original',type:'agentMessage',text:'future credential'}]},last={id:'latest',items:[]};
  session.turns.push(old,last);expectCheckpoint(undefined,0);
  rotate('future credential');expectCheckpoint(last,0);
  assert(!raw(candidate).includes('future credential'));
  old.status='failed';expectCheckpoint(old,0);
  external.put(kind,session.id,{...session,turns:[{id:'external'}]});
  expectCheckpoint(last,0);
  const write=candidate.putDshTurn;
  candidate.putDshTurn=(...args)=>{
   // Commit a same-length change after the initial revision read, before the write transaction.
   external.put(kind,session.id,{...session,turns:[{id:'external'},{id:'another-turn'}]});
   candidate.putDshTurn=write;
   return write(...args);
  };
  expectCheckpoint(last,0);
  expectCheckpoint(last,1);
  candidate.transaction(()=>expectCheckpoint(last,0));
  expectCheckpoint(last,0);
  expectCheckpoint(last,1);
  assert.equal(bridge.sessionInfoMetadataOnly,false);
 });
}

test('managed completion sends a thread summary while explicit history exposes every saved turn',async t=>{
 const {bridge,candidate,kind,session}=fixture(t,DshBridge),events=[];
 bridge.sessionInfoMetadataOnly=true;
 bridge.process={};
 session.name='checkpoint fixture';
 session.turns=[{id:'previous-turn',status:'completed',items:[{id:'earlier-message',type:'agentMessage',text:'Earlier reply'}]},
  {id:'active-turn',status:'inProgress',items:[{id:'new-message',type:'agentMessage',text:'Current reply'}]}];
 const turn=session.turns.at(-1),active={turn,output:true};
 bridge.sessions.set(session.id,session);bridge.activeTurns.set(session.id,active);
 bridge.save(session);
 bridge.on('event',event=>events.push(event));
 bridge.finish(session,active,'completed');
 const {thread}=events.find(event=>event.method==='studio/sessionInfo').params;
 assert.deepEqual(thread,{id:session.id,provider:'deepseek',name:session.name,preview:session.name,updatedAt:session.updatedAt});
 assert.equal(candidate.get(kind,session.id).turns[1].status,'completed');
 assert.deepEqual((await bridge.request('thread/read',{threadId:session.id})).thread.turns.map(row=>row.items[0].text),['Earlier reply','Current reply']);
});

test('a UTF-16 SQLite catalog keeps the complete serialization path',t=>{
 const {candidate,session,expectCheckpoint}=fixture(t,DshBridge,{utf16:true});
 assert.equal(candidate.db.prepare('PRAGMA encoding').get().encoding,'UTF-16le');
 expectCheckpoint(undefined,0);
 const turn={id:'早期原始',items:[{id:'临时条目',type:'userMessage',text:'句子𠮷'}]};
 session.turns.push(turn);expectCheckpoint(turn,0);
 turn.status='completed';expectCheckpoint(turn,0);
});

test('byte checkpoints retain history past SQLite JSON query nesting limits',t=>{
 const {candidate,kind,session,expectCheckpoint}=fixture(t,DshBridge);
 let payload='deep historical evidence';
 for(let depth=0;depth<1010;depth++)payload=[payload];
 session.turns.push({id:'deep-history',items:[{id:'deep-item',type:'mcpToolCall',arguments:payload}]});
 expectCheckpoint(undefined,0);
 assert.equal(candidate.historyPage(kind,session.id,undefined,1),null);
 const turn={id:'follow-up',status:'completed',items:[{id:'reply',type:'agentMessage',text:'Completed normally'}]};
 session.turns.push(turn);expectCheckpoint(turn,1);
});

for(const Bridge of [DshBridge,ApiModelBridge]){
 test(`${Bridge.name} restores a clean completed transcript without rewriting it`,t=>{
  const {bridge,candidate,kind,session,raw,expectCheckpoint}=fixture(t,Bridge);
  session.id='stable-thread';session.nativeId='stable-native';
  session.profileId='fixture-profile';session.apiEndpoint='http://127.0.0.1:1/v1';session.apiProtocol='openai-completions';
  bridge.profiles={read:()=>({provider:bridge.provider,baseUrl:session.apiEndpoint,api:session.apiProtocol})};
  for(let index=0;index<64;index++)session.turns.push({id:'past-'+index,status:'completed',items:[{id:'message-'+index,type:'agentMessage',text:'Unicode 𠮷 and a new line\n'+index}]});
  expectCheckpoint(undefined,0);
  const revision=candidate.readRevision(),stored=raw(candidate),restored=bridge.session(session.id);
  assert.deepEqual(restored,candidate.get(kind,session.id));
  assert.equal(candidate.readRevision(),revision);
  assert.equal(raw(candidate),stored);
  const turn={id:'next',status:'completed',items:[]};restored.turns.push(turn);
  let written=0;
  const write=candidate.putDshTurn;
  candidate.putDshTurn=(...args)=>{const result=write(...args);if(result)written++;return result;};
  bridge.save(restored,turn);
  assert.equal(written,1);
  assert.deepEqual(candidate.get(kind,session.id).turns,restored.turns);
 });
}

test('restore keeps the established projection for escaped and newly selected credentials',t=>{
 const {bridge,candidate,external,kind,session,raw,rotate}=fixture(t,DshBridge);
 session.id='credential-thread';session.nativeId='stable-native';
 const insert=external.db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?)');
 const variants=[
  {secret:'different-token',rawText:'Bearer fixture-token'},
  {secret:'different-token',rawText:'sk-fixture-secret'},
  {secret:'escaped "\n credential',rawText:'before escaped "\n credential after'},
  {secret:'\udc10',rawText:'before 𐀐 after'},
  {secret:'another-token',rawText:'before password = fixture-word after'},
  {secret:'another-token',field:{apiKey:'private field'},rawText:'normal text',encode:true},
 ];
 for(const [i,{secret,rawText,field,encode}] of variants.entries()){
  bridge.sessions.clear();rotate(secret);session.updatedAt=i;
  session.turns=[{id:'past',status:'completed',items:[{id:'message',type:'agentMessage',text:rawText,...field}]}];
  const encoded=JSON.stringify(session);
  insert.run(kind,session.id,encode?encoded.replace('apiKey',String.raw`api\u004bey`):encoded);
  assert.equal(candidate.readDshTranscript(kind,session.id,bridge.transcriptSecrets()).checkpoint,null);
  const restored=bridge.session(session.id),item=restored.turns[0].items[0];
  assert.match(item.apiKey??item.text,/\[redacted\]/u);
  assert(!raw(candidate).includes('private field'));
 }
});

test('restore applies interruption recovery and rechecks credentials before using a read checkpoint',t=>{
 const {bridge,candidate,kind,session,raw,rotate}=fixture(t,DshBridge);
 session.id='pending-thread';session.nativeId='stable-native';
 session.toolContext={taskId:'retired-task'};
 session.turns=[{id:'pending',status:'inProgress',items:[{id:'tool',type:'mcpToolCall',status:'proposed'}]}];
 bridge.save(session);
 const revision=candidate.readRevision();
 const restored=bridge.session(session.id);
 assert.notEqual(candidate.readRevision(),revision);
 assert(!Object.hasOwn(restored,'toolContext'));
 assert.equal(restored.turns[0].status,'failed');
 assert.equal(restored.turns[0].items[0].status,'unknown');
 restored.turns[0].items.push({id:'reply',type:'agentMessage',text:'future credential'});bridge.save(restored);
 const beforeRotation=bridge.readStoredTranscript(session.id);
 assert(beforeRotation.checkpoint);
 rotate('future credential');
 assert.equal(bridge.restoreSession(beforeRotation.value,beforeRotation).turns[0].items.at(-1).text,'[redacted]');
 assert(!raw(candidate).includes('future credential'));
});
