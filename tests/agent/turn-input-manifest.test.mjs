import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {CodexBridge} from '../../agent/providers/codex.mjs';
import {formatPreparedTaskTurn} from '../../agent/context/task-turn-context.mjs';
import {AcpBridge} from '../../agent/providers/acp.mjs';
import {createConversationHistory} from '../../agent/sessions/conversation-history.mjs';
import {withTurnInputManifest,prepareManifestWorkflow,readTurnInputManifest,associateAdapterThread,inventoryDigest,observeMcpInventory,summarizeResources} from '../../agent/sessions/turn-input-manifest.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');
function fixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'studio-turn-input-'));
 let catalog=new Catalog(directory);
 t.after(()=>{catalog.db.close();fs.rmSync(directory,{recursive:true,force:true});});
 return {get catalog(){return catalog;},reopen(){catalog.db.close();catalog=new Catalog(directory);}};
}
function capture(f,overrides,run){
 return withTurnInputManifest({catalog:f.catalog,provider:'codex',threadId:'original',requestId:'590a9154-b92e-4f63-b38b-cf457f6cf55b',workflow:null,resources:[],skills:[],files:[],...overrides},run);
}
const owner={provider:'codex',threadId:'original',id:'codex:original'};
function history(catalog){
 catalog.put('conversation',owner.id,owner);
 return createConversationHistory({catalog,records:{deleted:(p,t)=>!!catalog.get('deleted-conversation',p+':'+t)},agents:{}});
}
function codexWire(){
 const b=new CodexBridge();
 b.send=({id,method})=>{
  if(method!=='turn/start')throw Error('unexpected provider call');
  const pending=b.pending.get(id);clearTimeout(pending.timer);b.pending.delete(id);pending.resolve({turn:{id:'turn-'+id}});
 };
 return b;
}
test('the actual Codex dispatch keeps the prepared workflow revision and verified tool names after edits, owner switches and restart',async t=>{
 const f=fixture(t),b=codexWire(),receipt={execution_id:'run-1',snapshot_sha256:'2'.repeat(64),observed_at:100};
 const task={id:'workflow-1',parameterRevision:4,roadmap:{},executionObservation:receipt};
 const text='private-input\n'+JSON.stringify(receipt),block={type:'text',text};
 const prepared=prepareManifestWorkflow(task,{block,receipt});
 const response=await capture(f,{workflow:prepared,sourceInput:[block],resources:summarizeResources({bindings:[{id:'ssh:A',service:'a'.repeat(64),password:'ignored'}]})},async()=>{
  task.parameterRevision=7;receipt.execution_id='run-changed';
  associateAdapterThread('original','native-session');
  observeMcpInventory('native-session',['read_a','read_b']);
  return b.rawRequest('turn/start',{threadId:'native-session',input:[block]});
 });
 f.reopen();
 const ref={...owner,turnId:response.turn.id},row=readTurnInputManifest(f.catalog,ref);
 assert.equal(row.delivery,'acknowledged');assert.deepEqual(row.workflow,{taskId:task.id,parameterRevision:4});
 assert.deepEqual(row.executionObservation,{executionId:'run-1',snapshotSha256:'2'.repeat(64),observedAt:100});
 assert.deepEqual(row.tools,{scope:'codex-scientific-mcp-names',count:2,sha256:sha(JSON.stringify(['read_a','read_b'])),names:['read_a','read_b']});
 assert.equal(row.inputs[0].sha256,sha(text));assert.equal(row.resources[0].id,'ssh:A');
 assert(!JSON.stringify(row).includes('private-input'));assert(!JSON.stringify(row).includes('password'));
 assert.equal(readTurnInputManifest(f.catalog,{...ref,threadId:'other'}),null);
 assert.equal(readTurnInputManifest(f.catalog,{...ref,provider:'kimi'}),null);
 const api=history(f.catalog),index=api.inputs({conversationId:owner.id,turnIds:[ref.turnId],unlinked:true});
 assert.deepEqual(index.entries.map(e=>e.attemptId),[row.attemptId]);assert.equal(index.unlinked.length,0);
 assert.deepEqual(api.inputs({conversationId:owner.id,attemptId:row.attemptId}),row);
 f.catalog.put('deleted-conversation',owner.id,{id:owner.id});
 assert.throws(()=>api.inputs({conversationId:owner.id,attemptId:row.attemptId}),/Unknown conversation/);
 api.forget(owner.id);f.reopen();assert.equal(readTurnInputManifest(f.catalog,ref),null);
});
test('user-written receipts cannot stand in for the workflow block actually delivered',async t=>{
 const f=fixture(t),b=codexWire(),receipt={execution_id:'run-owned',snapshot_sha256:'a'.repeat(64),observed_at:11};
 const task={id:'workflow-2',parameterRevision:8,roadmap:{},executionObservation:receipt};
 const generated=unchanged=>{
  let workflow;
  const {input}=formatPreparedTaskTurn({
   params:{input:[{type:'text',text:JSON.stringify(receipt)}]},
   interaction:{workflow:task,contextBaseline:{unchanged,digest:'original'}}
  },(record,block,observation)=>{workflow=prepareManifestWorkflow(record,{block,receipt:observation});});
  return {workflow,input};
 };
 const compact=generated(true);
 const first=await capture(f,{workflow:compact.workflow,sourceInput:compact.input},()=>b.rawRequest('turn/start',{threadId:owner.threadId,input:compact.input}));
 assert.equal(readTurnInputManifest(f.catalog,{...owner,turnId:first.turn.id}).executionObservation,null);
 const expanded=generated(false),imitation={type:'text',text:expanded.workflow.block.text};
 const second=await capture(f,{workflow:expanded.workflow,sourceInput:[imitation,expanded.workflow.block]},()=>b.rawRequest('turn/start',{threadId:owner.threadId,input:[{type:'text',text:'prepended history'},imitation]}));
 const incomplete=readTurnInputManifest(f.catalog,{...owner,turnId:second.turn.id});
 assert.equal(incomplete.executionObservation,null);assert.equal(incomplete.workflow.parameterRevision,null);
 const third=await capture(f,{workflow:expanded.workflow,sourceInput:expanded.input},()=>b.rawRequest('turn/start',{threadId:owner.threadId,input:expanded.input}));
 assert.equal(readTurnInputManifest(f.catalog,{...owner,turnId:third.turn.id}).executionObservation.executionId,receipt.execution_id);
});
test('tool history keeps only bounded protocol names and never stores descriptors or malformed strings',()=>{
 assert.deepEqual(inventoryDigest([]),{count:0,sha256:sha('[]'),names:[]});
 for(const names of [['read_log','Bearer fixture-private-value'],['x'.repeat(129)],Array(513).fill('tool')]){
  const result=inventoryDigest(names);
  assert.equal(result.count,names.length);assert(!Object.hasOwn(result,'names'));assert.equal(result.sha256.length,64);
 }
 assert.equal(inventoryDigest([{name:'read_log',description:'private definition'}]),null);
});
test('the history writer gives an invalid request identity an independent opaque ID',async t=>{
 const f=fixture(t),b=codexWire(),secret='private text from user\nline 2',ids=new Set();
 for(const requestId of [{raw:secret},secret,'z'.repeat(1000)]){
  const {turn}=await capture(f,{requestId},()=>b.rawRequest('turn/start',{threadId:owner.threadId,input:[]}));
  const row=readTurnInputManifest(f.catalog,{...owner,turnId:turn.id});
  assert.match(row.requestId,/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
  assert.doesNotMatch(JSON.stringify(row),/private text|line 2|z{1000}/);ids.add(row.requestId);
 }
 assert.equal(ids.size,3);
});
test('an ACP local turn ID leaves delivery pending until the matching remote response',async t=>{
 const f=fixture(t),bridge=new AcpBridge('kimi'),frames=[];
 bridge.profile={};bridge.process={stdin:{write:msg=>frames.push(JSON.parse(msg))},kill(){}};
 bridge.update({sessionId:'session',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'earlier message'}}});t.after(()=>bridge.close());
 const scope={provider:'kimi',threadId:'session'};
 const block={type:'text',text:'sample'},workflow=prepareManifestWorkflow({id:'source',parameterRevision:12},{block});
 const {turn}=await capture(f,{...scope,workflow,sourceInput:[block]},()=>bridge.request('turn/start',{threadId:'session',input:[block]}));
 const get=()=>readTurnInputManifest(f.catalog,{...scope,turnId:turn.id});
 assert.equal(get().delivery,'unconfirmed');assert.equal(get().tools,null);assert.equal(get().workflow.parameterRevision,12);
 const wire=frames.find(item=>item.method==='session/prompt');
 bridge.receive({id:wire.id,result:{stopReason:'end_turn'}});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(get().delivery,'acknowledged');assert.equal(get().inputs[0].sha256,sha('sample'));
});
test('rejected or uncertain dispatches remain attributable without a reply and never create a second provider request',async t=>{
 const f=fixture(t),b=codexWire(),api=history(f.catalog);let calls=0;
 b.send=({id})=>{calls++;const pending=b.pending.get(id);clearTimeout(pending.timer);b.pending.delete(id);pending.reject(Object.assign(Error('private-error'),{rpcResponse:calls===1}));};
 for(let i=0;i<2;i++)await assert.rejects(capture(f,{},()=>b.rawRequest('turn/start',{threadId:owner.threadId,input:[{type:'text',text:'private prompt'}]})));
 assert.equal(calls,2);const rows=api.inputs({conversationId:owner.id,turnIds:[],unlinked:true}).unlinked;
 assert.deepEqual(new Set(rows.map(r=>r.delivery)),new Set(['unconfirmed','rejected']));assert.equal(new Set(rows.map(r=>r.attemptId)).size,2);
 for(const r of rows){const record=api.inputs({conversationId:owner.id,attemptId:r.attemptId});assert.equal(record.requestId,'590a9154-b92e-4f63-b38b-cf457f6cf55b');assert(!JSON.stringify(record).includes('private'));}
});
