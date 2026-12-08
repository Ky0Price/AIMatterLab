import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationSelectionHarness} from "../helpers/conversation-selection-hooks.mjs";
import {conversation,deferred,memoryStorage} from "../helpers/agent-hooks.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';

test('1a59d6e5: async approval preserves the dirty editor until the original chat selection is approved',()=>checkGenerated(async ({pick,index})=>{
 const owned=conversation('codex','current-'+index),target=conversation('qwen','target-'+index);
 const fresh=pick([true,false]),decision=pick(['deny','allow','changed','unmount']);
 const gate=deferred(),calls=[];
 let confirmations=0;
 const h=conversationSelectionHarness({ports:{editorDirty:true,confirmReplace:()=>{confirmations++;return gate.promise;},
  invoke:async(method,data)=>{calls.push([method,data]);return data.new?{fresh:true}:target;}}});
 h.current().conversationChanged(owned);
 h.render();
 const choose=()=>h.current().chooseConversation(target);
 const start=()=>h.current().newConversation(true,'draft seed '+index);
 const selection=fresh?start():choose(),competing=fresh?choose():start();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls,[],'No desktop selection may happen during the approval prompt');
 assert.equal(confirmations,1);
 if(decision==='changed')h.current().conversationSelectionSeq.current++;
 if(decision==='unmount')h.unmount();
 gate.resolve(decision!=='deny');
 await Promise.all([selection,competing]);
 h.render();
 if(decision==='allow'){
  assert.deepEqual(calls,[['conversation.select',fresh?{new:true}:{id:target.id}]]);
  assert.equal(h.current().sessionSelection?.new===true,fresh);
 }else{
  assert.deepEqual(calls,[]);
  assert.equal(h.current().selectedConversationRef.current,owned);
  assert.equal(h.storage.getItem('studio.conversation'),owned.id);
 }
}));

test('conversation hook reads only the saved preference before explicit selection',()=>{
 const storage=memoryStorage();storage.setItem('studio.conversation','codex:previous');
 const h=conversationSelectionHarness({storage});
 assert.equal(h.current().selectedConversationId,'codex:previous');
 assert.equal(h.current().selectedConversationRef.current,null);
 assert.equal(h.current().sessionSelection,undefined);assert.deepEqual(h.calls,[]);
});

test('saved selection waits for settings, main ownership and worker observation before publishing Agent selection',async()=>{
 const ready=deferred(),ack=deferred(),worker=deferred(),selected={...conversation('codex','owned'),taskId:'owned-task'},calls=[];
 const h=conversationSelectionHarness({ports:{settingsReady:{current:ready.promise},
  invoke:(method,data)=>{calls.push({method,data});return ack.promise;},
  observeWorker:taskId=>{calls.push({observe:taskId});return worker.promise;}}});
 const action=h.current().chooseConversation(selected);h.render();assert.deepEqual(calls,[]);assert.equal(h.current().sessionSelection,undefined);
 ready.resolve();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(calls,[{method:'conversation.select',data:{id:selected.id}}]);assert.equal(h.current().selectedConversationRef.current,null);
 ack.resolve(selected);await new Promise(resolve=>setImmediate(resolve));h.render();assert.equal(h.current().selectedConversationRef.current,selected);assert.equal(h.storage.getItem('studio.conversation'),selected.id);assert.equal(h.current().sessionSelection,undefined);assert.deepEqual(calls.at(-1),{observe:'owned-task'});
 worker.resolve(true);await action;h.render();assert.equal(h.current().sessionSelection.conversation,selected);assert.equal(h.current().sessionSelection.pending,undefined);
 assert.deepEqual(h.calls.map(call=>call[0]),['beforeSelection','clearIntent','beginWorkerGate','onSelected']);
});

test('an acknowledged local API selection makes history available while compute is offline',async()=>{
 const metadata={...conversation('qwen','offline'),taskId:'saved-workflow'},worker=deferred();
 const h=conversationSelectionHarness({ports:{invoke:async()=>metadata,observeWorker:()=>worker.promise}});
 const pending=h.current().chooseConversation(metadata);
 await new Promise(resolve=>setImmediate(resolve));h.render();assert.equal(h.current().sessionSelection.conversation,metadata);
 worker.resolve(false);await pending;h.render();assert.equal(h.current().sessionSelection.conversation,metadata);
});

test('navigation or unmount while settings are pending prevents a main-process selection',async()=>{
 for(const invalidate of [h=>h.current().conversationSelectionSeq.current++,h=>h.unmount()]){
  const ready=deferred(),h=conversationSelectionHarness({ports:{settingsReady:{current:ready.promise}}});
  const action=h.current().chooseConversation(conversation('codex','old'));invalidate(h);ready.resolve();await action;h.render();
  assert.equal(h.current().selectedConversationRef.current,null);assert.equal(h.current().sessionSelection,undefined);assert(!h.calls.some(call=>call[0]==='invoke'));assert.deepEqual(h.errors,[]);
 }
});

test('late saved selection acknowledgement cannot replace a newer selected owner',async()=>{
 const ack=deferred(),old=conversation('codex','old'),latest=conversation('qwen','latest'),calls=[];
 const h=conversationSelectionHarness({ports:{invoke:(method,data)=>{calls.push({method,data});return data.id===old.id?ack.promise:Promise.resolve(latest);}}});
 const stale=h.current().chooseConversation(old);await new Promise(resolve=>setImmediate(resolve));
 await h.current().chooseConversation(latest);h.render();ack.resolve(old);await stale;h.render();
 assert.equal(h.current().selectedConversationRef.current,latest);assert.equal(h.current().sessionSelection.conversation,latest);assert.equal(h.storage.getItem('studio.conversation'),latest.id);
 assert.deepEqual(h.calls.filter(call=>call[0]==='onSelected').map(call=>call[1]),[latest]);assert.equal(calls.length,2);
});

test('a reply in progress permits saved and fresh navigation, while a dirty editor still asks before replacement',async()=>{
 const original=conversation('codex','kept'),other=conversation('qwen','other');
 const active=conversationSelectionHarness({ports:{invoke:async(_method,data)=>data.new?{fresh:true}:other}});
 active.current().conversationChanged(original);active.current().setAgentBusy(true);active.render();
 await active.current().chooseConversation(other);active.render();
 assert.equal(active.current().selectedConversationRef.current,other);
 await active.current().newConversation(true,'seed');active.render();
 assert.equal(active.current().sessionSelection.initialPrompt,'seed');
 let confirmations=0;const guarded=conversationSelectionHarness({ports:{editorDirty:true,confirmReplace:()=>{confirmations++;return false;}}});
 guarded.current().conversationChanged(original);guarded.render();
 await guarded.current().chooseConversation(other);await guarded.current().newConversation(true,'seed');guarded.render();
 assert.equal(guarded.current().selectedConversationRef.current,original);assert.equal(guarded.current().conversationSelectionSeq.current,0);assert.deepEqual(guarded.calls,[]);assert.equal(confirmations,2);
});

test('Agent owner callbacks require the current nonce and cannot escape a pending fresh selection',async()=>{
 const ack=deferred(),original=conversation('codex','original'),next=conversation('codex','next');
 const h=conversationSelectionHarness({ports:{invoke:()=>ack.promise}});h.current().conversationChanged(original);h.current().setSessionSelection({nonce:'old-nonce',conversation:original});h.render();
 const oldCallback=h.current().acceptAgentConversation,action=h.current().newConversation();
 oldCallback(next,'old-nonce');assert.equal(h.current().selectedConversationRef.current,original);h.render();
 h.current().acceptAgentConversation(next,h.current().sessionSelection.nonce);assert.equal(h.current().selectedConversationRef.current,original);
 ack.resolve({fresh:true});await action;h.render();oldCallback(original,'old-nonce');assert.equal(h.current().selectedConversationRef.current,null);
 h.current().acceptAgentConversation(next,h.current().sessionSelection.nonce);h.render();assert.equal(h.current().selectedConversationRef.current,next);assert.equal(h.storage.getItem('studio.conversation'),next.id);assert.equal(h.current().conversations[0],next);
});

test('fresh acknowledgement after unmount cannot clear the original selection or publish a seed',async()=>{
 const ack=deferred(),original=conversation('codex','kept'),h=conversationSelectionHarness({ports:{invoke:()=>ack.promise}});
 h.current().conversationChanged(original);h.render();const action=h.current().newConversation(true,'seed');h.render();h.unmount();ack.resolve({fresh:true});await action;h.render();
 assert.equal(h.current().selectedConversationRef.current,original);assert.equal(h.storage.getItem('studio.conversation'),original.id);assert.equal(h.current().sessionSelection.pending,true);assert.equal(h.current().sessionSelection.initialPrompt,undefined);assert(!h.calls.some(call=>call[0]==='observeWorker'||call[0]==='onFreshSelected'));
});

test('fresh failure and failed rollback retain the exact retry mode and seed without sending',async()=>{
 const original=conversation('codex','original'),calls=[];let attempts=0;
 const h=conversationSelectionHarness({ports:{language:'en',invoke:(method,data)=>{calls.push({method,data});if(data.new&&++attempts===2)return Promise.resolve({fresh:true});return Promise.reject(Error(data.new?'fresh failed':'rollback failed'));}}});
 h.current().conversationChanged(original);h.render();await h.current().newConversation(true,'Exact retry seed');h.render();
 assert.equal(h.current().sessionSelection.pending,true);assert.equal(h.current().sessionSelection.error,'The new chat is not ready. Try again.');assert.equal(h.current().sessionSelection.initialPrompt,undefined);assert.equal(h.current().selectedConversationRef.current,original);assert.equal(h.errors.length,2);
 h.current().setAgentBusy(true);h.render();await h.current().retryNewConversation();h.render();
 assert.equal(h.current().planningMode,true);assert.equal(h.current().sessionSelection.initialPrompt,'Exact retry seed');assert.equal(h.current().sessionSelection.pending,undefined);assert.deepEqual(calls.map(call=>call.data),[{new:true},{id:original.id},{new:true}]);assert(calls.every(call=>call.method==='conversation.select'));
});

test('generation follows committed conversation state, not a pending request or another chat',async()=>{
 const a={...conversation('codex','first'),updatedAt:1},b={...conversation('deepseek','second'),updatedAt:2};
 const planned={...a,taskId:'same-chat-workflow',planningMode:true,updatedAt:3};
 const pending=deferred(),calls=[];
 const h=conversationSelectionHarness({ports:{invoke:async(method,data)=>{
  calls.push({method,data});if(method==='conversation.setPlanning')return pending.promise;
  return data.new?{fresh:true}:b;
 }}});
 h.current().conversationChanged(a);h.render();assert.equal(h.current().planningMode,false);
 h.current().observeConversation({...b,planningMode:true});h.render();assert.equal(h.current().planningMode,false);
 h.current().observeConversation(planned);h.render();assert.equal(h.current().planningMode,true);
 // A history reply captured before the draft commit must not roll it back.
 h.current().conversationChanged(a);h.render();assert.equal(h.current().selectedConversationRef.current.taskId,planned.taskId);
 const write=h.current().setPlanningMode(false);h.render();assert(h.current().planningPending);assert(h.current().planningMode);
 assert.deepEqual(calls.at(-1),{method:'conversation.setPlanning',data:{provider:a.provider,threadId:a.threadId,enabled:false}});
 await h.current().chooseConversation(b);h.render();assert.equal(h.current().planningMode,false);assert.equal(h.current().planningPending,false);
 pending.resolve({...planned,planningMode:false,updatedAt:4});await write;h.render();
 assert.equal(h.current().selectedConversationRef.current.id,b.id);
 h.current().observeConversation({...b,planningMode:true,updatedAt:5});h.render();assert.equal(h.current().planningMode,true);
 await h.current().newConversation();h.render();assert.equal(h.current().planningMode,false);assert.equal(h.current().planningPreference,undefined);
 assert.deepEqual(h.errors,[]);
});

test('failed manual change keeps the saved mode and a saved workflow',async()=>{
 const row={...conversation('codex','confirmed'),updatedAt:1,planningMode:true,taskId:'editable'};
 const failure=Error('write refused'),h=conversationSelectionHarness({ports:{invoke:async()=>{throw failure;}}});
 h.current().conversationChanged(row);h.render();assert.equal(await h.current().setPlanningMode(false),false);h.render();
 assert.equal(h.current().planningMode,true);assert.equal(h.current().planningPending,false);assert.equal(h.current().selectedConversationRef.current.taskId,row.taskId);
 assert.deepEqual(h.errors,[failure]);
});

test('saved selection failures report through the shell gate while storage failures never block owner changes',async()=>{
 const failure=Error('selection rejected'),errors=[],h=conversationSelectionHarness({ports:{invoke:()=>Promise.reject(failure),onSelectionError:error=>errors.push(error)}});
 await h.current().chooseConversation(conversation('codex','rejected'));
 assert.equal(errors.length,1);assert.equal(errors[0].message,failure.message);assert.equal(errors[0].stack,failure.stack);assert.equal(errors[0].cause,failure);
 assert.deepEqual(h.errors,[]);assert.equal(h.current().sessionSelection,undefined);
 const storage={getItem(){throw Error('unavailable');},setItem(){throw Error('quota');},removeItem(){throw Error('unavailable');}},local=conversationSelectionHarness({storage}),selected=conversation('qwen','local');
 local.current().conversationChanged(selected);local.render();assert.equal(local.current().selectedConversationRef.current,selected);assert.equal(local.current().selectedConversationId,selected.id);local.current().conversationChanged(null);local.render();assert.equal(local.current().selectedConversationRef.current,null);assert.deepEqual(local.errors,[]);
});
