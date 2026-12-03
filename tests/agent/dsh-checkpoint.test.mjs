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
