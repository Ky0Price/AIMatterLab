import test from 'node:test';
import assert from 'node:assert/strict';
import {createComposerDrafts} from "../../frontend/features/conversations/composer-drafts.mjs";

import {agentHarness,appConversationRecorder,conversation,deferred,memoryStorage} from "../helpers/agent-hooks.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';
const starts=h=>h.calls.filter(call=>call.method==='agent.rpc'&&call.data.method==='turn/start');
function seed(storage,provider,id,text){const drafts=createComposerDrafts(()=>storage);drafts.activate(provider,id);drafts.edit(text);}

test('d282b65e: a public setup guide persists with its original draft and a stale send cannot erase its replacement',()=>checkGenerated(({index,pick,string})=>{
 const [provider,other]=pick([['codex','kimi'],['qwen','deepseek'],['compatible','codex']]);
 const owner=`guide-owner-${index}`,storage=memoryStorage();
 const old={attachmentId:`old-${index}`,name:'Connection setup',functionId:'cluster.connection-setup',fromDraft:true};
 const newer={attachmentId:`new-${index}`,name:'Readiness checks',functionId:'installation.readiness',fromDraft:true};
 const initial=string('Draft 文本abc',4,22).trim()||'setup';
 const edit=string('Revised 编辑xyz',4,22).trim()||'follow-up';
 const draft=createComposerDrafts(()=>storage);
 draft.activate(other,owner);draft.edit('Different provider draft');
 draft.appendToDraft(provider,owner,initial,[],{requireStorage:true,guide:old});
 const loaded=createComposerDrafts(()=>storage);
 loaded.activate(provider,owner);
 assert.deepEqual(loaded.capture().guide,old,'the public guide must survive reload under its original owner');
 assert.equal(loaded.text(),initial);
 const sending=loaded.capture();
 loaded.appendToDraft(provider,owner,edit,[],{requireStorage:true,guide:newer});
 assert.equal(loaded.acknowledge(sending),false);
 const reloaded=createComposerDrafts(()=>storage);
 reloaded.activate(other,owner);
 assert.deepEqual([reloaded.text(),reloaded.capture().guide],['Different provider draft',undefined]);
 reloaded.activate(provider,owner);
 assert.deepEqual([reloaded.text(),reloaded.capture().guide],[initial+'\n\n'+edit,newer]);
}));

test('Agent initially renders the selected provider/thread draft and restores across reload without sending',async()=>{
 const storage=memoryStorage();seed(storage,'qwen','empty-local','未发送的界面恢复测试草稿');storage.setItem('studio.conversation','qwen:empty-local');const hydration=deferred();
 const h=agentHarness({storage,override:(method,data,standard)=>method==='state'?hydration.promise:standard(method,data)});assert.equal(h.textarea().props.value,'未发送的界面恢复测试草稿');assert.equal(h.find(node=>node.props?.['data-testid']==='agent-provider').props.value,'qwen');
 h.render({sessionSelection:{nonce:'restore',conversation:conversation('qwen','empty-local')}});await h.flush();hydration.resolve({settings:{agentProvider:'codex'}});await h.flush();assert.equal(h.textarea().props.value,'未发送的界面恢复测试草稿');assert.equal(starts(h).length,0);h.unmount();
 const reload=agentHarness({storage});assert.equal(reload.textarea().props.value,'未发送的界面恢复测试草稿');await reload.flush();assert.equal(starts(reload).length,0);reload.unmount();
});
test('Agent send reads an edit made since the last owner render',async()=>{
 const h=agentHarness();
 try{
  await h.flush();h.click('agent-connect');await h.flush();
  h.type('Earlier text at render');
  h.textarea().props.onChange({target:{value:'Latest text at send'}});
  h.send();await h.flush();
  assert.deepEqual(starts(h).map(call=>call.data.params.input[0].text),['Latest text at send']);
  assert.equal(h.textarea().props.value,'');
 }finally{h.unmount();}
});
test('Agent edits during slow initial and project-provider hydration stay with their current owner',async()=>{
 const hydration=deferred(),h=agentHarness({props:{projectId:'project'},override:(method,data,standard)=>method==='state'?hydration.promise:standard(method,data)});await h.flush();h.type('typed before preference response');hydration.resolve({settings:{agentProvider:'qwen',projectAgents:{project:'qwen'}}});await h.flush();assert.equal(h.textarea().props.value,'typed before preference response');assert.equal(h.find(node=>node.props?.['data-testid']==='agent-provider').props.value,'codex');assert.equal(starts(h).length,0);h.unmount();
});
test('Agent switches exact conversation drafts synchronously and ignores stale resume completion',async()=>{
 const storage=memoryStorage(),resume=deferred();seed(storage,'codex','first','first saved');seed(storage,'codex','second','second saved');
 const h=agentHarness({storage,override:(method,data,standard)=>method==='agent.rpc'&&data.method==='thread/resume'&&data.params.threadId==='first'?resume.promise:standard(method,data)});await h.flush();h.render({sessionSelection:{nonce:'first',conversation:conversation('codex','first')}});await h.flush();h.type('first edited during resume');h.render({sessionSelection:{nonce:'second',conversation:conversation('codex','second')}});await h.flush();assert.equal(h.textarea().props.value,'second saved');h.type('second newest');resume.resolve({thread:{id:'first'}});await h.flush();assert.equal(h.textarea().props.value,'second newest');assert.equal(starts(h).length,0);
 h.render({sessionSelection:{nonce:'first-again',conversation:conversation('codex','first')}});await h.flush();assert.equal(h.textarea().props.value,'first edited during resume');h.unmount();
});
test('Agent recovery response and duplicate native rekey event preserve text typed during resume',async()=>{
 const resume=deferred(),storage=memoryStorage();seed(storage,'codex','old','saved old');const h=agentHarness({storage,props:{sessionSelection:{nonce:'old',conversation:conversation('codex','old')}},override:(method,data,standard)=>method==='agent.rpc'&&data.method==='thread/resume'?resume.promise:standard(method,data)});await h.flush();h.type('new text while recovering');const fresh=conversation('codex','fresh');h.emit({method:'studio/conversationContextChanged',provider:'codex',params:{oldThreadId:'old',conversation:fresh}});resume.resolve({thread:{id:'fresh'},studioRecovery:{status:'recovered',oldThreadId:'old',conversation:fresh}});await h.flush();assert.equal(h.textarea().props.value,'new text while recovering');assert.equal(h.conversations.at(-1).threadId,'fresh');assert.equal(starts(h).length,0);h.unmount();const reload=agentHarness({storage});assert.equal(reload.textarea().props.value,'new text while recovering');reload.unmount();
});
for(const newer of [false,true])test('Agent clears only acknowledged submitted text; newer typing survives: '+newer,async()=>{
 const ack=deferred(),h=agentHarness({override:(method,data,standard)=>method==='agent.rpc'&&data.method==='turn/start'?ack.promise:standard(method,data)});await h.flush();h.click('agent-connect');await h.flush();h.type('intended request');h.send();await h.flush();assert.equal(h.textarea().props.value,'intended request');assert.equal(starts(h).length,1);if(newer)h.type('next message typed during send');ack.resolve({turn:{id:'ack'}});await h.flush();assert.equal(h.textarea().props.value,newer?'next message typed during send':'');assert.equal(starts(h).length,1);h.unmount();
});
for(const outcome of ['failed','unknown','recovery'])test('Agent retains '+outcome+' send text durably and never replays on reload',async()=>{
 const h=agentHarness({override:(method,data,standard)=>{if(method==='agent.rpc'&&data.method==='turn/start'){if(outcome==='failed')throw Error('lost response');return outcome==='unknown'?{}:{studioRecovery:{status:'required',oldThreadId:data.params.threadId}};}return standard(method,data);}});await h.flush();h.click('agent-connect');await h.flush();h.type('retain ambiguous request');h.send();await h.flush();assert.equal(h.textarea().props.value,'retain ambiguous request');assert.equal(starts(h).length,1);h.unmount();const reload=agentHarness({storage:h.storage});assert.equal(reload.textarea().props.value,'retain ambiguous request');await reload.flush();assert.equal(starts(reload).length,0);reload.unmount();
});
test('Agent late old send acknowledgement after unmount cannot erase a remounted newer draft',async()=>{
 const ack=deferred(),h=agentHarness({override:(method,data,standard)=>method==='agent.rpc'&&data.method==='turn/start'?ack.promise:standard(method,data)});await h.flush();h.click('agent-connect');await h.flush();h.type('old request');h.send();await h.flush();h.unmount();const reload=agentHarness({storage:h.storage});reload.type('newer after remount');await reload.flush();ack.resolve({turn:{id:'late'}});await h.flush();assert.equal(reload.textarea().props.value,'newer after remount');const drafts=createComposerDrafts(()=>h.storage);assert.equal(drafts.text(),'newer after remount');reload.unmount();
});
test('Agent provider switching preserves each blank draft and deliberate new chat starts empty',async()=>{
 const h=agentHarness();await h.flush();h.type('codex blank');h.find(node=>node.props?.['data-testid']==='agent-provider').props.onChange({target:{value:'qwen'}});await h.flush();assert.equal(h.textarea().props.value,'');h.type('qwen blank');h.find(node=>node.props?.['data-testid']==='agent-provider').props.onChange({target:{value:'codex'}});await h.flush();assert.equal(h.textarea().props.value,'codex blank');h.render({sessionSelection:{nonce:'new',new:true}});await h.flush();assert.equal(h.textarea().props.value,'');assert.equal(starts(h).length,0);h.unmount();
});
test('Agent deletion clears only its selected draft and does not leak it into another conversation',async()=>{
 const storage=memoryStorage();seed(storage,'codex','deleted','remove this');seed(storage,'codex','keep','keep this');const h=agentHarness({storage,props:{sessionSelection:{nonce:'deleted',conversation:conversation('codex','deleted')}}});await h.flush();h.emit({method:'studio/conversationDeleted',provider:'codex',params:{provider:'codex',threadId:'deleted'}});await h.flush();assert.equal(h.textarea().props.value,'');h.render({sessionSelection:{nonce:'keep',conversation:conversation('codex','keep')}});await h.flush();assert.equal(h.textarea().props.value,'keep this');assert.equal(starts(h).length,0);h.unmount();
});
test('Agent unavailable or quota-exhausted storage preserves visible text without a toast loop',async()=>{
 for(const mode of ['unavailable','quota']){const storage={getItem(){if(mode==='unavailable')throw Error('disabled');return null;},setItem(){throw Error('quota');},removeItem(){throw Error('disabled');}},recorder=appConversationRecorder(storage),h=agentHarness({storage,props:{onConversation:recorder.onConversation}});await h.flush();h.type('still usable');h.click('agent-connect');await h.flush();assert.equal(h.textarea().props.value,'still usable');h.send();await h.flush();assert.equal(starts(h).length,1);assert.equal(h.textarea().props.value,'');assert.equal(recorder.selectedConversationRef.current.threadId,'started-thread');assert.deepEqual(h.errors,[]);recorder.onConversation(null);assert.equal(recorder.selectedConversationRef.current,null);h.unmount();}
});
test('Agent review-intent recovery retains the original request without automatic retry',async()=>{
 const h=agentHarness({props:{intent:{id:'review',autoSend:true,reviewMode:true,text:'Review request'}},override:(method,data,standard)=>method==='agent.rpc'&&data.method==='turn/start'?{studioRecovery:{status:'required',oldThreadId:data.params.threadId}}:standard(method,data)});await h.flush();h.click('agent-connect');await h.flush();assert.equal(h.textarea().props.value,'Review request');assert.equal(starts(h).length,1);assert.deepEqual(h.errors,[]);await h.flush();assert.equal(starts(h).length,1);h.unmount();
});
test('Agent reload exactly between thread/start and conversation.remember retains the blank draft',async()=>{
 const remembered=deferred(),h=agentHarness({override:(method,data,standard)=>method==='conversation.remember'?remembered.promise:standard(method,data)});await h.flush();h.click('agent-connect');await h.flush();h.type('request before remember');h.send();await h.flush();assert(h.calls.some(call=>call.method==='agent.rpc'&&call.data.method==='thread/start'));assert(h.calls.some(call=>call.method==='conversation.remember'));assert.equal(h.storage.getItem('studio.conversation'),null);assert.equal(starts(h).length,0);
 h.type('new text during remember');h.unmount();const reload=agentHarness({storage:h.storage});assert.equal(reload.textarea().props.value,'new text during remember');remembered.resolve(conversation('codex','started-thread'));await h.flush();await reload.flush();assert.equal(reload.textarea().props.value,'new text during remember');assert.equal(starts(reload).length,0);assert.equal(starts(h).length,0);reload.unmount();
});
test('Agent failed conversation.remember keeps the blank owner and request reloadable',async()=>{
 const h=agentHarness({override:(method,data,standard)=>{if(method==='conversation.remember')throw Error('remember failed');return standard(method,data);}});await h.flush();h.click('agent-connect');await h.flush();h.type('retain before remember');h.send();await h.flush();assert.equal(h.textarea().props.value,'retain before remember');assert.equal(starts(h).length,0);h.unmount();const reload=agentHarness({storage:h.storage});assert.equal(reload.textarea().props.value,'retain before remember');reload.unmount();
});
test('Agent late configure result cannot rebind a different selected conversation or its newer draft',async()=>{
 const configure=deferred(),storage=memoryStorage();seed(storage,'codex','first','first original');seed(storage,'codex','second','second original');const h=agentHarness({storage,props:{sessionSelection:{nonce:'first',conversation:conversation('codex','first')}},override:(method,data,standard)=>method==='agent.configure'?configure.promise:standard(method,data)});await h.flush();h.click('agent-options');await h.flush();h.click('agent-context-apply');await h.flush();h.render({sessionSelection:{nonce:'second',conversation:conversation('codex','second')}});await h.flush();h.type('second newest');configure.resolve({thread:{id:'configured-first'}});await h.flush();assert.equal(h.textarea().props.value,'second newest');assert.equal(h.conversations.at(-1).threadId,'second');const drafts=createComposerDrafts(()=>storage);drafts.activate('codex','second');assert.equal(drafts.text(),'second newest');drafts.activate('codex','first');assert.equal(drafts.text(),'first original');assert.equal(starts(h).length,0);h.unmount();
});
test('Agent old send completion after disconnect and conversation switch cannot clear the new owner',async()=>{
 const ack=deferred(),storage=memoryStorage();seed(storage,'codex','other','other saved');const h=agentHarness({storage,override:(method,data,standard)=>method==='agent.rpc'&&data.method==='turn/start'?ack.promise:standard(method,data)});await h.flush();h.click('agent-connect');await h.flush();h.type('old request');h.send();await h.flush();h.emit({method:'studio/codexDisconnected',provider:'codex',params:{}});await h.flush();h.render({sessionSelection:{nonce:'other',conversation:conversation('codex','other')}});await h.flush();h.type('other newest');ack.resolve({turn:{id:'late'}});await h.flush();assert.equal(h.textarea().props.value,'other newest');assert.equal(starts(h).length,1);h.unmount();
});
test('Agent manual send failure does not restore old text over user typing made during the request',async()=>{
 const ack=deferred(),h=agentHarness({override:(method,data,standard)=>method==='agent.rpc'&&data.method==='turn/start'?ack.promise:standard(method,data)});await h.flush();h.click('agent-connect');await h.flush();h.type('prior request');h.send();await h.flush();h.type('newer intended draft');ack.reject(Error('unknown response'));await h.flush();assert.equal(h.textarea().props.value,'newer intended draft');assert.equal(starts(h).length,1);h.unmount();const reload=agentHarness({storage:h.storage});assert.equal(reload.textarea().props.value,'newer intended draft');assert.equal(starts(reload).length,0);reload.unmount();
});
test('Agent accepted first send followed by provider round trip starts an independent blank conversation',async()=>{
 let created=0;const h=agentHarness({override:(method,data,standard)=>method==='agent.rpc'&&data.method==='thread/start'?{thread:{id:'thread-'+ ++created}}:standard(method,data)});await h.flush();h.click('agent-connect');await h.flush();h.type('first sent request');h.send();await h.flush();assert.equal(h.textarea().props.value,'');h.emit({method:'turn/completed',provider:'codex',params:{threadId:'thread-1',turn:{id:'accepted-turn',status:'completed'}}});await h.flush();
 for(const provider of ['qwen','codex']){h.find(node=>node.props?.['data-testid']==='agent-provider').props.onChange({target:{value:provider}});await h.flush();assert.equal(h.textarea().props.value,'');}
 h.click('agent-connect');await h.flush();h.type('second independent request');h.send();await h.flush();assert.equal(starts(h).length,2);assert.deepEqual(starts(h).map(call=>call.data.params.threadId),['thread-1','thread-2']);assert.equal(h.textarea().props.value,'');h.unmount();
 const reload=agentHarness({storage:h.storage});assert.equal(reload.textarea().props.value,'');await reload.flush();assert.equal(starts(reload).length,0);reload.unmount();
});
test('Agent explicit new selection on mount never displays the previously selected conversation draft',async()=>{
 const storage=memoryStorage();seed(storage,'qwen','old','private old draft');storage.setItem('studio.conversation','qwen:old');const h=agentHarness({storage,props:{sessionSelection:{nonce:'new-on-mount',new:true}}});assert.equal(h.textarea().props.value,'');await h.flush();assert.equal(h.textarea().props.value,'');assert.equal(starts(h).length,0);h.unmount();
});
for(const provider of ['codex','qwen'])test('Agent same-render conversation selection and non-auto intent target the new owner: '+provider,async()=>{
 const storage=memoryStorage();seed(storage,'codex','first','Keep my unsent first-thread draft');seed(storage,provider,'second','saved second');const h=agentHarness({storage,props:{sessionSelection:{nonce:'first',conversation:conversation('codex','first')}}});await h.flush();h.render({sessionSelection:{nonce:'second',conversation:conversation(provider,'second')},intent:{id:'discuss-target',provider,threadId:'second',text:'Discuss the target CV before writing code'}});await h.flush();assert.equal(h.textarea().props.value,'saved second');h.click('agent-prompt-replace');await h.flush();assert.equal(h.textarea().props.value,'Discuss the target CV before writing code');const drafts=createComposerDrafts(()=>storage);drafts.activate('codex','first');assert.equal(drafts.text(),'Keep my unsent first-thread draft');drafts.activate(provider,'second');assert.equal(drafts.text(),'Discuss the target CV before writing code');assert.equal(starts(h).length,0);assert.deepEqual(h.errors,[]);h.unmount();
});
test('Agent same-render deliberate new conversation and non-auto intent populate only the new blank identity',async()=>{
 const storage=memoryStorage();seed(storage,'codex','first','Keep existing conversation');const h=agentHarness({storage,props:{sessionSelection:{nonce:'first',conversation:conversation('codex','first')}}});await h.flush();h.render({sessionSelection:{nonce:'fresh',new:true},intent:{id:'fresh-discussion',text:'Discuss a new draft'}});await h.flush();assert.equal(h.textarea().props.value,'Discuss a new draft');const drafts=createComposerDrafts(()=>storage);assert.deepEqual(drafts.owner(),{provider:'codex',threadId:null});assert.equal(drafts.text(),'Discuss a new draft');drafts.activate('codex','first');assert.equal(drafts.text(),'Keep existing conversation');assert.equal(starts(h).length,0);h.unmount();
});
for(const choice of ['cancel','append','replace'])test('a proposed SSH guide follows the user’s draft choice: '+choice,async()=>{
 const first=conversation('codex','first'),other=conversation('codex','other');
 const guide={attachmentId:'ssh-guide',name:'SSH setup',functionId:'cluster.connection-setup',fromDraft:true};
 const manual={attachmentId:'manual-guide',name:'Manual selection',functionId:'environment.probe'};
 let selected=manual;
 const h=agentHarness({props:{sessionSelection:{nonce:'first',conversation:first},
  onAttachmentClear:()=>{selected=undefined;}}});
 const storedGuide=id=>{const drafts=createComposerDrafts(()=>h.storage);drafts.activate('codex',id);return drafts.guide();};
 try{
  await h.flush();h.type('My original draft');selected=manual;h.render({skill:manual,
   intent:{id:'ssh-draft',provider:first.provider,threadId:first.threadId,text:'Check the SSH environment',skill:guide}});
  await h.flush();assert.equal(selected,manual);
  h.click('agent-prompt-'+choice);await h.flush();
  assert.equal(selected,choice==='cancel'?manual:undefined);
  assert.deepEqual(storedGuide(first.threadId),choice==='cancel'?undefined:guide);
  assert.equal(h.textarea().props.value,{cancel:'My original draft',append:'My original draft\n\nCheck the SSH environment',replace:'Check the SSH environment'}[choice]);
  h.render({skill:selected});
  if(choice==='replace'){h.type('');assert.equal(storedGuide(first.threadId),undefined);}
  h.render({skill:undefined,sessionSelection:{nonce:'other',conversation:other}});await h.flush();
  assert.equal(storedGuide(other.threadId),undefined);assert.equal(h.textarea().props.value,'');
  h.render({sessionSelection:{nonce:'return-to-first',conversation:first}});await h.flush();
  assert.deepEqual(storedGuide(first.threadId),choice==='append'?guide:undefined);
  assert.equal(starts(h).length,0);
 }finally{h.unmount();}
});
for(const mismatch of ['thread','provider'])test('Agent wrong-owner non-auto intent is ignored permanently rather than replayed later: '+mismatch,async()=>{
 const storage=memoryStorage();seed(storage,'codex','first','Keep first');seed(storage,'qwen','second','Keep target');const h=agentHarness({storage,props:{sessionSelection:{nonce:'first',conversation:conversation('codex','first')}}});await h.flush();const intent={id:'stale',provider:mismatch==='thread'?'codex':'qwen',threadId:mismatch==='thread'?'second':'first',text:'Stale target text'};h.render({intent});await h.flush();assert.equal(h.textarea().props.value,'Keep first');h.render({sessionSelection:{nonce:'later',conversation:conversation(intent.provider,intent.threadId)}});await h.flush();assert.notEqual(h.textarea().props.value,'Stale target text');h.type('New target typing');h.render({sessionSelection:{nonce:'later-again',conversation:conversation(intent.provider,intent.threadId)}});await h.flush();assert.equal(h.textarea().props.value,'New target typing');assert.equal(starts(h).length,0);h.unmount();
});
test('Agent delivered unscoped non-auto intent never reapplies after a later conversation switch',async()=>{
 const storage=memoryStorage();seed(storage,'codex','first','First');seed(storage,'codex','second','Second');const h=agentHarness({storage,props:{sessionSelection:{nonce:'first',conversation:conversation('codex','first')}}});await h.flush();h.render({intent:{id:'once',text:'Only this owner'}});await h.flush();assert.equal(h.textarea().props.value,'First');h.click('agent-prompt-replace');await h.flush();assert.equal(h.textarea().props.value,'Only this owner');h.render({sessionSelection:{nonce:'second',conversation:conversation('codex','second')}});await h.flush();assert.equal(h.textarea().props.value,'Second');h.type('Newest second');h.render({intent:undefined});await h.flush();h.render({intent:{id:'once',text:'Only this owner'}});await h.flush();assert.equal(h.textarea().props.value,'Newest second');assert.equal(starts(h).length,0);h.unmount();
});

for(const phase of ['resume','remember'])test('fresh pending and acknowledged selection ignore late old '+phase+' without losing its draft',async()=>{
 const storage=memoryStorage(),late=deferred(),original=conversation('codex','old');seed(storage,'codex','old','preserved unsent original');let held=false;
 const h=agentHarness({storage,props:{sessionSelection:{nonce:'old-owner',conversation:original}},override:(method,data,standard)=>{if(!held&&(phase==='resume'&&method==='agent.rpc'&&data.method==='thread/resume'||phase==='remember'&&method==='conversation.remember')){held=true;return late.promise;}return standard(method,data);}});await h.flush();assert(held);h.type('latest unsent original');h.render({sessionSelection:{nonce:'fresh-pending',new:true,pending:true}});await h.flush();assert.equal(h.find(n=>n.type==='button'&&n.props?.['aria-label']==='发送').props.disabled,true);
 late.resolve(phase==='resume'?{thread:{id:'old'}}:original);await h.flush();assert(!h.conversations.some(c=>c?.threadId==='old'));h.render({sessionSelection:{nonce:'fresh-acknowledged',new:true}});await h.flush();assert.equal(h.textarea().props.value,'');assert.equal(h.conversations.at(-1),null);assert.equal(starts(h).length,0);
 h.render({sessionSelection:{nonce:'reselect-original',conversation:original}});await h.flush();assert.equal(h.textarea().props.value,'latest unsent original');assert.equal(h.conversations.at(-1).threadId,'old');h.unmount();
});

test('unconfirmed fresh context keeps Send disabled and exposes an explicit retry without sending',async()=>{
 let retries=0;const h=agentHarness({props:{onNewConversation:()=>retries++}});await h.flush();h.click('agent-connect');await h.flush();h.render({sessionSelection:{nonce:'failed-fresh',new:true,pending:true,error:'The new chat is not ready. Try again.'}});await h.flush();assert.equal(h.find(n=>n.type==='button'&&n.props?.['aria-label']==='发送').props.disabled,true);h.find(n=>n.type==='button'&&n.props.children==='重试').props.onClick();assert.equal(retries,1);assert.equal(starts(h).length,0);h.unmount();
});


test('Agent options collapse into a summary while connection and repair remain outside the hidden region',async()=>{
 const h=agentHarness({override:(method,data,standard)=>method==='agent.connect'?{tools:{status:'blocked',message:'fixture unavailable'}}:standard(method,data)});await h.flush();
 const region=()=>h.find(n=>n.props?.id==='agent-options-region');
 const contains=(node,id)=>Array.isArray(node)?node.some(n=>contains(n,id)):!!node&&typeof node==='object'&&(node.props?.['data-testid']===id||contains(node.props?.children,id));
 assert.equal(region().props.hidden,true);
 assert.equal(h.find(n=>n.props?.['data-testid']==='agent-options').props['aria-controls'],region().props.id);
 assert.equal(contains(region(),'agent-provider'),true);
 assert.equal(contains(region(),'agent-connect'),false);
 h.find(n=>n.props?.['data-testid']==='agent-connect');
 const calls=h.calls.length;h.click('agent-options');await h.flush();
 assert.equal(region().props.hidden,false);assert.equal(h.find(n=>n.props?.['data-testid']==='agent-options').props['aria-expanded'],true);
 h.click('agent-options');await h.flush();assert.equal(region().props.hidden,true);assert.equal(h.calls.length,calls);
 h.click('agent-connect');await h.flush();
 assert.match(h.find(n=>n.props?.['data-testid']==='agent-options-summary').props.children,/Codex/);
 assert.equal(contains(region(),'agent-model'),false);assert.equal(contains(region(),'agent-effort'),false);
 h.find(n=>n.props?.['data-testid']==='agent-tool-repair');
 assert.equal(contains(region(),'agent-tool-repair'),false);
 assert.equal(starts(h).length,0);h.unmount();
});


test('planning and its contextual help are in the composer toolbar beside attachments',async()=>{
 const h=agentHarness({props:{sessionSelection:{nonce:'bound-inline',conversation:{...conversation('codex','bound'),taskId:'owned-task'}}},override:(method,data,standard)=>method==='conversation.remember'?{...conversation(data.provider,data.threadId),taskId:'owned-task'}:standard(method,data)});await h.flush();
 const row=h.find(n=>n.props?.className==='composer-bottom');
 const visit=n=>Array.isArray(n)?n.flatMap(visit):n&&typeof n==='object'?[n,...visit(n.props?.children)]:[];
 const nodes=visit(row);
 assert(nodes.some(n=>n.props?.['data-testid']==='chat-file-add'));
 assert(nodes.some(n=>n.props?.['data-testid']==='agent-planning-mode'&&n.props.type==='checkbox'));
 assert.match(JSON.stringify(row),/此对话已绑定流程，可直接用自然语言调整/);
 assert(visit(h.find(n=>n.props?.className==='composer')).some(n=>n.props?.['data-testid']==='agent-current-workflow'));
 assert.equal(starts(h).length,0);h.unmount();
});


for(const phase of ['resume','remember'])test('nonce-bound queue seed survives late old '+phase+' and later user edits',async()=>{
 const storage=memoryStorage(),late=deferred(),original=conversation('codex','seed-old');seed(storage,'codex','seed-old','Old unsent');let held=false;
 const h=agentHarness({storage,props:{sessionSelection:{nonce:'seed-old',conversation:original}},override:(m,d,standard)=>{if(!held&&(phase==='resume'&&m==='agent.rpc'&&d.method==='thread/resume'||phase==='remember'&&m==='conversation.remember')){held=true;return late.promise;}return standard(m,d);}});await h.flush();assert(held);h.render({sessionSelection:{nonce:'seed-pending',new:true,pending:true}});await h.flush();h.render({sessionSelection:{nonce:'seed-accepted',new:true,initialPrompt:'New queue test seed'},planningMode:true});await h.flush();assert.equal(h.textarea().props.value,'New queue test seed');h.type('User edits queue seed');late.resolve(phase==='resume'?{thread:{id:'seed-old'}}:original);await h.flush();assert.equal(h.textarea().props.value,'User edits queue seed');assert.equal(starts(h).length,0);const drafts=createComposerDrafts(()=>storage);drafts.activate('codex','seed-old');assert.equal(drafts.text(),'Old unsent');h.unmount();
});

test('current-flow shortcut is hidden only for the same actually visible workflow, without clearing draft or owner',async()=>{const opens=[],bound={...conversation('codex','cleanup-bound'),taskId:'owned-task'};const h=agentHarness({props:{sessionSelection:{nonce:'cleanup-bound',conversation:bound},visibleWorkflowId:'owned-task',onOpenTask:id=>opens.push(id)},override:(method,data,standard)=>method==='conversation.remember'?bound:standard(method,data)});await h.flush();h.type('Preserve unsent draft');assert.throws(()=>h.find(n=>n.props?.['data-testid']==='agent-current-workflow'),/not found/);for(const visibleWorkflowId of [null,'other-task']){h.render({visibleWorkflowId});await h.flush();h.click('agent-current-workflow');assert.equal(h.textarea().props.value,'Preserve unsent draft');}assert.deepEqual(opens,['owned-task','owned-task']);h.render({visibleWorkflowId:'owned-task'});await h.flush();assert.throws(()=>h.find(n=>n.props?.['data-testid']==='agent-current-workflow'),/not found/);assert.equal(starts(h).length,0);h.unmount();});

test('clearing local API history selection skips connecting and explicitly starting a new chat reconnects',async()=>{
 const qwenChat={...conversation('qwen','local-1'),name:'Local Qwen'};
 const h=agentHarness({
  props:{sessionSelection:{nonce:'qwen-history',conversation:qwenChat}},
  override:(method,data,standard)=>{
   if(method==='state')return {settings:{agentProvider:'qwen'}};
   if(method==='agent.account')return {account:{type:'apiKey'},credentialStored:true};
   if(method==='conversation.remember')return qwenChat;
   if(method==='agent.rpc'&&data.method==='thread/resume')return {thread:{id:'local-1',turns:[{id:'t1',status:'completed',items:[{type:'userMessage',content:[{type:'text',text:'hi'}]}]}]},model:'qwen-plus',localApiStored:true};
   return standard(method,data);
  },
 });
 try{
  await h.flush();
  const connectsBefore=h.calls.filter(c=>c.method==='agent.connect').length;
  h.render({sessionSelection:{nonce:'qwen-selection-cleared'}});
  await h.flush();
  assert.equal(h.calls.filter(c=>c.method==='agent.connect').length,connectsBefore);
  h.render({sessionSelection:{nonce:'qwen-fresh',new:true}});
  await h.flush();
  const connectsAfter=h.calls.filter(c=>c.method==='agent.connect'&&c.data?.provider==='qwen').length;
  assert.equal(connectsAfter,connectsBefore+1);
 }finally{h.unmount();}
});

test('studio/conversationDeleted clears queued follow-up UI state immediately',async()=>{
 const chat=conversation('codex','queued-chat');
 const h=agentHarness({
  props:{sessionSelection:{nonce:'queued-chat',conversation:chat}},
  override:(method,data,standard)=>{
   if(method==='conversation.remember')return chat;
   if(method==='agent.queue'&&data.action==='read')return {queue:{provider:'codex',threadId:'queued-chat',revision:1,pause:null,after:'turn-1',items:[{id:'q1',text:'queued follow-up',status:'queued'}]}};
   return standard(method,data);
  },
 });
 try{
  await h.flush();
  assert.match(JSON.stringify(h.find(n=>true)),/queued follow-up/);
  h.emit({method:'studio/conversationDeleted',params:{provider:'codex',threadId:'queued-chat'}});
  await h.flush();
  assert(!JSON.stringify(h.find(n=>true)).includes('queued follow-up'));
 }finally{h.unmount();}
});

test('a new installation check draft keeps its explicit guide through first send',async()=>{
 const guide={attachmentId:'onboarding-check',name:'Installation and readiness checks',functionId:'installation.readiness',fromDraft:true};
 const h=agentHarness({props:{sessionSelection:{nonce:'new-guide',new:true,initialPrompt:'Prepare the CPU check',initialGuide:guide}}});
 try{
  await h.flush();assert.equal(h.textarea().props.value,'Prepare the CPU check');
  assert.equal(starts(h).length,0);
  h.click('agent-connect');await h.flush();h.send();await h.flush();
  assert.equal(starts(h)[0].data.params.studioSkillId,'installation.readiness');
  assert.equal(starts(h)[0].data.params.input[0].text,'Prepare the CPU check');
 }finally{h.unmount();}
});

test('moving a guided queued message back keeps its public function on the original draft',async()=>{
 const chat=conversation('codex','queued-guide');
 const item={id:'queued-guide-1',text:'Check the selected cluster tool',skillName:'Resource tool setup',skillFunctionId:'cluster.resource-tools',status:'queued'};
 const h=agentHarness({props:{sessionSelection:{nonce:'show-guide',conversation:chat}},override(method,data,standard){
  if(method==='conversation.remember')return chat;
  if(method==='agent.queue')return {queue:{provider:chat.provider,threadId:chat.threadId,revision:1,pause:null,after:null,
   items:data.action==='remove'?[]:[item]}};
  return standard(method,data);
 }});
 try{
  await h.flush();h.click('agent-queued-to-draft');await h.flush();
  assert.equal(h.textarea().props.value,item.text);
  const draft=createComposerDrafts(()=>h.storage);draft.activate(chat.provider,chat.threadId);
  assert.equal(draft.guide()?.functionId,item.skillFunctionId);
  assert.equal(h.calls.filter(c=>c.method==='agent.queue'&&c.data.action==='remove').length,1);
  assert.equal(starts(h).length,0);
 }finally{h.unmount();}
});

test('clearing a manual override clears the displayed draft guidance before send',async()=>{
 const guide={attachmentId:'ssh-guide',name:'SSH setup',functionId:'cluster.connection-setup',fromDraft:true};
 const manual={attachmentId:'manual-guide',name:'Manual selection',functionId:'environment.probe'};
 let cleared=false;
 const h=agentHarness({props:{intent:{id:'setup-draft',provider:'codex',threadId:null,text:'Check the SSH environment',skill:guide},
  onAttachmentClear:()=>{cleared=true;}}});
 try{
  await h.flush();h.render({skill:manual});await h.flush();
  assert.match(JSON.stringify(h.find(n=>n.props?.className==='skill-chip')),/Manual selection/);
  h.find(n=>n.type==='button'&&n.props?.['aria-label']==='移除本条消息技能').props.onClick();
  assert.equal(cleared,true);
  h.render({skill:undefined});await h.flush();
  assert.throws(()=>h.find(n=>n.props?.className==='skill-chip'));
  h.click('agent-connect');await h.flush();h.send();await h.flush();
  assert.equal(starts(h)[0].data.params.studioSkillId,undefined);
  assert.equal(starts(h)[0].data.params.input[0].text,'Check the SSH environment');
 }finally{h.unmount();}
});
