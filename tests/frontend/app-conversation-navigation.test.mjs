import test from 'node:test';
import assert from 'node:assert/strict';
import {createComposerDrafts} from "../../frontend/features/conversations/composer-drafts.mjs";

import {agentHarness,conversation,deferred,memoryStorage} from "../helpers/agent-hooks.mjs";
import {appWorkerHarness} from "../helpers/app-worker-hooks.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';
import {fixtureTreeNodes} from '../helpers/frontend-component-loader.mjs';

test('a temporary postprocessor follows the open conversation and cluster when historical project metadata changes',async()=>{
 const storage=memoryStorage(),chat={...conversation('codex','temporary-tool'),taskId:'flow'};
 const step={id:'post',tool:'other.analysis',inputs:[{resource:'input'}],outputs:[{resource:'result'}]};
 const roadmap={steps:[step]},config={target:'cluster',targetId:'cluster-A',projectId:'previous-project'};
 const workerBinding={kind:'ssh',version:2,profileId:'registered-site',profileVersion:3,root:'/fixture/work',runtime:'/fixture/v1',runtimeId:'v1',hostIdentity:{hostname:'synthetic',machineId:'worker-A',uid:102}};
 let task={id:'flow',provider:chat.provider,threadId:chat.threadId,name:'Review tools',workerSourceId:'worker-A',roadmap,
  deployment:{config,workerBinding},parameters:{},steps:[],artifacts:[]};
 storage.setItem('studio.conversation',chat.id);storage.setItem('studio.section','agent-task:'+task.id);
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return [chat];
  if(method==='conversation.select')return chat;
  if(method==='task.list')return [task];
  if(method==='task.roadmap.edit')return task;
  return standard(method,data);
 }});
 const page=()=>h.find(node=>node.type==='./AgentTaskPage').props;
 const modal=()=>h.find(node=>node.type==='./ResourceToolSetup').props;
 const open=async()=>{page().onMissingTool(task,step.tool,step.id);await h.flush();};
 const update=async changes=>{task={...task,...changes};h.emit({method:'studio/taskUpdated',params:{task}});await h.flush();};
 try{
  await h.flush();await open();
  assert.equal(modal().conversationId,chat.id);assert.equal(modal().temporary.clusterId,'cluster-A');
  assert.equal(Object.hasOwn(modal().temporary,'projectId'),false);
  await update({workerSourceId:undefined,deployment:{workerBinding,config:{...config,projectId:'changed-metadata'}}});
  await modal().onBindTemporary('private.verified');await h.flush();
  const edits=()=>h.calls.filter(call=>call.method==='task.roadmap.edit');
  assert.deepEqual(edits().map(call=>call.data),[{taskId:'flow',stepId:'post',base:roadmap,tool:'private.verified'}]);
  await open();await update({deployment:{workerBinding,config:{...config,targetId:'cluster-B'}}});
  await assert.rejects(modal().onBindTemporary('private.verified'),/目标已变化/);
  await update({deployment:{workerBinding:{...workerBinding,root:'/different/work'},config}});
  await assert.rejects(modal().onBindTemporary('private.verified'),/目标已变化/);
  assert.equal(edits().length,1);
 }finally{h.unmount();}
});

test('older history keeps its visible order when the provider cycles cursors across clicks',()=>checkGenerated(async ({index,integer,string})=>{
 const chat=conversation('codex','history-cycle-'+index);
 const depth=integer(2,6),loopAt=integer(0,depth-2);
 const cursorPrefix=string('abc0123-_',4,18);
 const cursors=Array.from({length:depth},(_,i)=>cursorPrefix+'-'+i);
 const turn=(id)=>({id,status:'completed',items:[{id:'reply',type:'agentMessage',text:'Saved '+id}]});
 const newest=turn('newest'),older=cursors.map((_cursor,i)=>turn('older-'+i));
 const fresh=turn('authoritative-older');
 let healthy=false;
 const view=agentHarness({historyEnabled:true,props:{sessionSelection:{conversation:chat,nonce:'opening'}},override:(method,data,standard)=>{
  if(method!=='conversation.history.page')return standard(method,data);
  assert.equal(data.conversationId,chat.id);
  const renderPage=(turn,before,atLatest=false)=>({conversation:chat,turns:[turn],before,atLatest,bookmarks:[]});
  if(data.before===undefined)return renderPage(newest,cursors[0],true);
  const i=cursors.indexOf(data.before);
  assert(i>=0);
  if(i+1<depth)return renderPage(older[i],cursors[i+1]);
  return healthy?renderPage(fresh,null):renderPage(older[i],cursors[loopAt]);
 }});
 const messages=()=>fixtureTreeNodes(view.render()).filter(node=>node.type==='./ChatMessage').map(node=>node.props.message.turnId);
 const nextPage=async()=>{
  const button=view.find(node=>node.type==='OlderConversationPage');
  assert(!button.props.disabled);
  button.props.onLoad();await view.flush();
 };
 try{
  await view.flush();assert.deepEqual(messages(),[newest.id]);
  for(let i=0;i<depth-1;i++)await nextPage();
  const beforeCycle=[...older.slice(0,-1).map(entry=>entry.id).reverse(),newest.id];
  assert.deepEqual(messages(),beforeCycle);
  await nextPage();
  assert.deepEqual(messages(),beforeCycle,'a response that cycles the cursor cannot reorder the visible history');
  assert(view.errors.some(value=>value.includes('Invalid provider history cursor')));

  healthy=true;
  await nextPage();
  assert.deepEqual(messages(),[fresh.id,...beforeCycle]);
  assert.equal(view.calls.filter(call=>call.method==='conversation.history.page').at(-1).data.before,cursors.at(-1));

  view.render({sessionSelection:{conversation:chat,nonce:'reopening'}});await view.flush();
  assert.deepEqual(messages(),[newest.id]);
  await nextPage();
  assert.deepEqual(messages(),[older[0].id,newest.id]);
 }finally{view.unmount();}
}));

for(const width of [1440,640])test('saved ordinary conversation opens chat from task workspace and preserves both drafts / 310 K at width '+width,async()=>{
 const storage=memoryStorage(),original={...conversation('codex','original'),name:'Original 310 K workflow',projectId:'owned-project',taskId:'owned-task'},plain={...conversation('codex','plain'),name:'Saved ordinary chat',projectId:'owned-project'},task={id:'owned-task',provider:'codex',threadId:'original',name:'310 K flow',projectId:'owned-project',parameters:{temperature:310},artifacts:[],steps:[]};
 const drafts=createComposerDrafts(()=>storage);drafts.activate('codex','original');drafts.edit('Original task draft');drafts.activate('codex','plain');drafts.edit('Plain conversation draft');storage.setItem('studio.conversation',original.id);storage.setItem('studio.section','agent-task:owned-task');storage.setItem('studio.agentWidth','420');
 const h=appWorkerHarness({storage,width,override:(method,data,standard)=>{if(method==='conversation.list')return [original,plain];if(method==='conversation.select')return [original,plain].find(value=>value.id===data.id);if(method==='task.list')return [task];if(method==='state')return {settings:{distribution:'Fixture Ubuntu',workerRoot:'~/fixture',workerPort:8767,theme:'light',agentLayout:'center',skillRoots:[]}};return standard(method,data);}});await h.flush();
 const agentProps=()=>h.find(node=>node.type==='./Agent').props,shell=()=>h.find(node=>typeof node.props?.className==='string'&&node.props.className.startsWith('shell workspace-shell'));
 assert.equal(shell().props['data-primary-panel'],'workspace');assert.equal(agentProps().sessionSelection.conversation.id,original.id);const agent=agentHarness({storage,props:agentProps(),override:(method,data,standard)=>method==='conversation.remember'?[original,plain].find(value=>value.provider===data.provider&&value.threadId===data.threadId):standard(method,data)});await agent.flush();await h.flush();assert.equal(agent.textarea().props.value,'Original task draft');agent.type('Keep my unsent original-task draft');await agent.flush();await h.flush();
 h.find(node=>node.type==='button'&&node.props?.children?.[0]?.props?.children===plain.name).props.onClick();await h.flush();assert.equal(agentProps().sessionSelection.conversation.id,plain.id);assert.equal(agentProps().hidden,false,'The ordinary conversation composer must be visible');assert.equal(shell().props['data-primary-panel'],'agent');agent.render(agentProps());await agent.flush();await h.flush();assert.equal(agent.textarea().props.value,'Plain conversation draft');agent.type('Keep my unsent ordinary-chat draft');await agent.flush();
 h.find(node=>node.type==='button'&&node.props?.children?.[0]?.props?.children===original.name).props.onClick();await h.flush();agent.render(agentProps());await agent.flush();await h.flush();assert.equal(agentProps().sessionSelection.conversation.id,original.id);assert.equal(agent.textarea().props.value,'Keep my unsent original-task draft');assert.equal(h.find(node=>node.type==='./AgentTaskPage').props.task.parameters.temperature,310);assert.equal(shell().props['data-primary-panel'],'workspace');assert.equal(agentProps().hidden,width===640,'Narrow task view retains its existing workspace priority');assert(shell().props.className.includes('agent-center'));assert.equal(storage.getItem('studio.agentWidth'),'420');
 const reread=createComposerDrafts(()=>storage);reread.activate('codex','original');assert.equal(reread.text(),'Keep my unsent original-task draft');reread.activate('codex','plain');assert.equal(reread.text(),'Keep my unsent ordinary-chat draft');assert.equal(task.parameters.temperature,310);assert(![...h.calls,...agent.calls].some(call=>call.method==='task.execute'||call.method==='agent.rpc'&&call.data.method==='turn/start'));agent.unmount();h.unmount();
});

test('cfbdf798: selecting a saved ordinary chat from a workflow brings the composer forward and reopens the same workflow',()=>checkGenerated(async ({integer,pick,index})=>{
 const width=pick([640,1440]),provider=pick(['codex','kimi','qwen','compatible']);
 const storage=memoryStorage(),taskId=`flow-${index}`;
 const original={...conversation(provider,`original-${index}`),name:`Original ${index}`,taskId,projectId:'project'};
 const plain={...conversation(provider,`plain-${index}`),name:`Ordinary ${index}`,projectId:'project'};
 const task={id:taskId,provider,threadId:original.threadId,projectId:'project',parameters:{temperature:integer(250,700)},artifacts:[],steps:[]};
 storage.setItem('studio.conversation',original.id);storage.setItem('studio.section',`agent-task:${taskId}`);
 const h=appWorkerHarness({storage,width,override:(method,data,standard)=>{
  if(method==='conversation.list')return [original,plain];
  if(method==='conversation.select')return [original,plain].find(row=>row.id===data.id);
  if(method==='task.list')return [task];
  return standard(method,data);
 }});
 try{
  const agent=()=>h.find(node=>node.type==='./Agent').props;
  const panel=()=>h.find(node=>node.props?.className?.startsWith?.('shell workspace-shell')).props['data-primary-panel'];
  const choose=row=>h.find(node=>node.type==='button'&&node.props?.children?.[0]?.props?.children===row.name).props.onClick();
  await h.flush();assert.equal(panel(),'workspace');
  await choose(plain);await h.flush();assert.equal(agent().sessionSelection.conversation.id,plain.id);
  assert.equal(agent().hidden,false);assert.equal(panel(),'agent');
  await choose(original);await h.flush();assert.equal(agent().sessionSelection.conversation.id,original.id);
  assert.deepEqual(h.find(node=>node.type==='./AgentTaskPage').props.task.parameters,task.parameters);
  assert.equal(panel(),'workspace');assert(!h.calls.some(call=>['worker.connect','task.execute'].includes(call.method)));
 }finally{h.unmount();}
}));

test('sidebar new conversation waits for main acknowledgement and rejects late old Agent owner callbacks',async()=>{
 const storage=memoryStorage(),original={...conversation('codex','original'),name:'Original workflow',taskId:'owned-task',projectId:'owned-project'},task={id:'owned-task',provider:'codex',threadId:'original',name:'Old flow',parameters:{temperature:310},artifacts:[],steps:[]};storage.setItem('studio.conversation',original.id);storage.setItem('studio.section','agent-task:owned-task');let acknowledge;const ready=new Promise(resolve=>acknowledge=resolve);
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{if(method==='conversation.list')return [original];if(method==='conversation.select')return data.new?ready:original;if(method==='task.list')return [task];return standard(method,data);}});await h.flush();const props=()=>h.find(n=>n.type==='./Agent').props,old=props(),oldNonce=old.sessionSelection.nonce;
 const action=h.find(n=>n.props?.['data-testid']==='new-conversation').props.onClick();await h.flush();assert.equal(props().sessionSelection.pending,true);old.onConversation(original,oldNonce);assert.equal(storage.getItem('studio.conversation'),original.id);assert(!h.calls.some(c=>c.method==='compute.connection.connect'||c.method==='task.execute'));
 acknowledge({fresh:true});await action;old.onConversation(original,oldNonce);await h.flush();assert.equal(props().sessionSelection.new,true);assert.equal(props().sessionSelection.pending,undefined);assert.equal(storage.getItem('studio.conversation'),null);old.onConversation(original,oldNonce);await h.flush();assert.equal(storage.getItem('studio.conversation'),null);assert.equal(props().planningMode,false);assert.equal(task.parameters.temperature,310);
 h.find(n=>n.type==='button'&&n.props?.children?.[0]?.props?.children===original.name).props.onClick();await h.flush();assert.equal(props().sessionSelection.conversation.taskId,'owned-task');assert.equal(storage.getItem('studio.conversation'),original.id);h.unmount();
});

function freshFailureFixture(overrides){const storage=memoryStorage(),original={...conversation('codex','original'),name:'Original',taskId:'original-task'},other={...conversation('codex','other'),name:'Other',taskId:'other-task'};storage.setItem('studio.conversation',original.id);const h=appWorkerHarness({storage,override:(method,data,standard)=>{if(method==='conversation.list')return [original,other];if(method==='conversation.select')return overrides(data,()=>data.id===other.id?other:original);return standard(method,data);}});return {h,original,other,props:()=>h.find(n=>n.type==='./Agent').props};}
test('fresh failure restores previous UI only after normal main selection acknowledgement',async()=>{
 let rejectFresh,restore;const fresh=new Promise((_r,j)=>rejectFresh=j),rollback=new Promise(r=>restore=r);let selected=false;const f=freshFailureFixture((data,standard)=>{if(data.new)return fresh;if(selected)return rollback;selected=true;return standard();});await f.h.flush();const action=f.h.find(n=>n.props?.['data-testid']==='new-conversation').props.onClick();await f.h.flush();rejectFresh(Error('fresh failed'));await f.h.flush();assert.equal(f.props().sessionSelection.pending,true);assert.equal(f.h.calls.filter(c=>c.method==='conversation.select'&&c.data.id===f.original.id).length,2);restore(f.original);await action;await f.h.flush();assert.equal(f.props().sessionSelection.pending,undefined);assert.equal(f.props().sessionSelection.conversation.id,f.original.id);f.h.unmount();
});
test('failed fresh and failed rollback leave a non-sending retryable selection; retry waits for fresh acknowledgement',async()=>{
 let freshAttempts=0,oldAttempts=0;const f=freshFailureFixture((data,standard)=>{if(data.new){freshAttempts++;return freshAttempts===1?Promise.reject(Error('fresh failed')):{fresh:true};}oldAttempts++;return oldAttempts===1?standard():Promise.reject(Error('rollback failed'));});await f.h.flush();await f.h.find(n=>n.props?.['data-testid']==='new-conversation').props.onClick();await f.h.flush();assert.equal(f.props().sessionSelection.pending,true);assert.equal(f.props().sessionSelection.error,'新对话尚未准备好，请重试。');f.props().onBusyChange(true);await f.h.flush();await f.props().onNewConversation();await f.h.flush();assert.equal(f.props().sessionSelection.new,true);assert.equal(f.props().sessionSelection.pending,undefined);assert.equal(f.props().planningMode,false);assert.equal(freshAttempts,2);assert(!f.h.calls.some(c=>c.method==='compute.connection.connect'||c.method==='task.execute'));f.h.unmount();
});
test('late fresh rejection cannot request rollback over a later user selection',async()=>{
 let rejectFresh;const fresh=new Promise((_r,j)=>rejectFresh=j),f=freshFailureFixture((data,standard)=>data.new?fresh:standard());await f.h.flush();const action=f.h.find(n=>n.props?.['data-testid']==='new-conversation').props.onClick();await f.h.flush();f.h.find(n=>n.type==='button'&&n.props?.children?.[0]?.props?.children===f.other.name).props.onClick();await f.h.flush();rejectFresh(Error('late fresh failed'));await action;await f.h.flush();assert.equal(f.props().sessionSelection.conversation.id,f.other.id);assert.equal(f.h.calls.filter(c=>c.method==='conversation.select'&&c.data.id===f.original.id).length,1);f.h.unmount();
});
test('late rollback acknowledgement cannot restore old UI after a later user selection',async()=>{
 let restore,oldAttempts=0;const rollback=new Promise(r=>restore=r),f=freshFailureFixture((data,standard)=>{if(data.new)return Promise.reject(Error('fresh failed'));if(data.id==='codex:original'&&++oldAttempts>1)return rollback;return standard();});await f.h.flush();const action=f.h.find(n=>n.props?.['data-testid']==='new-conversation').props.onClick();await f.h.flush();f.h.find(n=>n.type==='button'&&n.props?.children?.[0]?.props?.children===f.other.name).props.onClick();await f.h.flush();restore(f.original);await action;await f.h.flush();assert.equal(f.props().sessionSelection.conversation.id,f.other.id);f.h.unmount();
});


for(const scenario of ['split','single','empty-home','hidden-agent'])test('modebar offers panel switching only when a panel is hidden: '+scenario,async()=>{
 const storage=memoryStorage(),original={...conversation('codex','layout-original'),name:'Layout workflow',taskId:'layout-task'},task={id:'layout-task',provider:'codex',threadId:'layout-original',name:'Layout flow',parameters:{},artifacts:[],steps:[]};
 if(scenario!=='empty-home'){storage.setItem('studio.conversation',original.id);storage.setItem('studio.section','agent-task:layout-task');}
 if(scenario==='hidden-agent')storage.setItem('studio.agent','false');
 const h=appWorkerHarness({storage,width:scenario==='single'?640:1440,override:(method,data,standard)=>{if(method==='conversation.list')return scenario==='empty-home'?[]:[original];if(method==='conversation.select')return original;if(method==='task.list')return [task];return standard(method,data);}});await h.flush();
 const has=id=>{try{h.find(n=>n.props?.['data-testid']===id);return true;}catch{return false;}};
 const agent=()=>h.find(n=>n.type==='./Agent').props;
 const switchable=scenario==='single';
 assert.equal(has('show-agent'),switchable);assert.equal(has('show-workspace'),switchable);
 assert.equal(has('expand-assistant'),scenario==='hidden-agent');
 assert.equal(typeof agent().onCollapse, switchable?'undefined':'function');
 if(scenario==='empty-home')assert.equal(h.find(n=>n.type==='./Agent').props.hidden,false,'wide empty home retains both content and Agent');
 for(const id of ['priority-chat','priority-workflow'])assert.equal(has(id),true,'priority retained');
 h.find(n=>n.props?.['data-testid']==='navigate-home');h.find(n=>n.props?.['aria-label']==='设置');h.find(n=>n.props?.['data-testid']==='open-conversation-search');
 assert(h.text(h.find(n=>n.props?.['data-testid']==='workspace-modebar')).length>0);
 if(switchable){
  h.find(n=>n.props?.['data-testid']==='show-agent').props.onClick();await h.flush();assert.equal(agent().hidden,false);
  h.find(n=>n.props?.['data-testid']==='show-workspace').props.onClick();await h.flush();assert.equal(agent().hidden,true);
 }else{
  if(!agent().hidden){agent().onCollapse();await h.flush();assert.equal(agent().hidden,true);}
  h.find(n=>n.props?.['data-testid']==='expand-assistant').props.onClick();await h.flush();assert.equal(agent().hidden,false);
  assert.equal(has('expand-assistant'),false);
 }
 assert(!h.calls.some(c=>c.method==='task.execute'||c.method==='agent.rpc'&&c.data.method==='turn/start'||c.method==='conversation.select'&&c.data.new));h.unmount();
});


function queueFreshFixture(select){
 const storage=memoryStorage(),original={...conversation('codex','queue-original'),name:'Original OPES',taskId:'original-opes'},other={...conversation('codex','queue-other'),name:'Other chat'},task={id:'original-opes',provider:'codex',threadId:'queue-original',name:'Original OPES',parameters:{temperature:310},artifacts:[],steps:[]};
 const drafts=createComposerDrafts(()=>storage);drafts.activate('codex',original.threadId);drafts.edit('Preserve original unsent OPES draft');storage.setItem('studio.conversation',original.id);
 const h=appWorkerHarness({storage,override:(method,data,standard)=>method==='conversation.list'?[original,other]:method==='conversation.select'?data.new?select():data.id===original.id?original:other:method==='task.list'?[task]:standard(method,data)});
 const props=()=>h.find(n=>n.type==='./Agent').props;
 const open=async()=>{props().onOpenCluster();await h.flush();return h.find(n=>n.type==='./ClusterPage').props.onQueueTest;};return {h,props,open,storage,original,other,task};
}
test('a queue test proposal stays in the original conversation and preserves the existing draft',async()=>{
 const f=queueFreshFixture(()=>assert.fail('A queue draft must not select a fresh conversation'));await f.h.flush();
 const agent=agentHarness({storage:f.storage,props:f.props(),override:(m,d,standard)=>m==='conversation.remember'?f.original:standard(m,d)});
 try{
  await agent.flush();(await f.open())('Queue bounded test draft');await f.h.flush();
  assert.equal(f.props().sessionSelection.conversation.id,f.original.id);assert.equal(f.props().intent.threadId,f.original.threadId);
  agent.render(f.props());await agent.flush();assert.equal(agent.textarea().props.value,'Preserve original unsent OPES draft');
  agent.click('agent-prompt-append');await agent.flush();assert.equal(agent.textarea().props.value,'Preserve original unsent OPES draft\n\nQueue bounded test draft');
  assert.equal(f.task.parameters.temperature,310);assert(![...f.h.calls,...agent.calls].some(c=>c.method==='task.create'||c.method==='task.execute'||c.method==='agent.rpc'&&c.data.method==='turn/start'));
 }finally{agent.unmount();f.h.unmount();}
});
test('switching to another conversation discards a pending queue proposal for the original owner',async()=>{
 const f=queueFreshFixture(()=>assert.fail('Unexpected fresh selection'));try{
  await f.h.flush();(await f.open())('Do not enter other chat');await f.h.flush();
  f.h.find(n=>n.type==='button'&&n.props?.children?.[0]?.props?.children===f.other.name).props.onClick();await f.h.flush();
  assert.equal(f.props().sessionSelection.conversation.id,f.other.id);assert.equal(f.props().intent,undefined);
 }finally{f.h.unmount();}
});
test('an ongoing reply retains a queue draft proposal without selecting a thread or sending it',async()=>{
 const f=queueFreshFixture(()=>assert.fail('Unexpected fresh selection'));try{
  await f.h.flush();const add=await f.open();f.props().onBusyChange(true);await f.h.flush();add('Queue draft while busy');await f.h.flush();
  assert.equal(f.props().intent.text,'Queue draft while busy');assert.equal(f.props().intent.threadId,f.original.threadId);
  assert.equal(f.props().sessionSelection.conversation.id,f.original.id);assert(!f.h.calls.some(c=>c.method==='task.execute'||c.method==='conversation.select'&&c.data.new));
 }finally{f.h.unmount();}
});

test('deleting a conversation clears active rename modal state for that conversation',async()=>{
 const doomed={...conversation('codex','doomed'),name:'Doomed chat'};
 const h=appWorkerHarness({override:(m,d,standard)=>{
  if(m==='conversation.list')return [doomed];
  if(m==='conversation.select')return doomed;
  if(m==='conversation.delete')return {id:doomed.id,taskIds:[]};
  return standard(m,d);
 }});
 try{
  await h.flush();
  h.find(n=>typeof n.props?.onRename==='function'&&n.props?.conversation?.id===doomed.id).props.onRename();
  await h.flush();
  assert(h.find(n=>n.props?.['data-testid']==='conversation-name'));
  h.emit({method:'studio/conversationDeleted',params:{id:doomed.id,taskIds:[]}});
  await h.flush();
  assert.throws(()=>h.find(n=>n.props?.['data-testid']==='conversation-name'));
 }finally{h.unmount();}
});

test('offline ordinary chat restores before requesting the task inventory, then reports the original Jobs records',async()=>{
 const storage=memoryStorage(),plain=conversation('deepseek','ordinary'),flow={id:'saved-workflow',name:'Saved workflow',artifacts:[]};
 storage.setItem('studio.conversation',plain.id);
 const response=deferred();
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return [plain];
  if(method==='conversation.select')return plain;
  if(method==='worker.restore')return {status:'disconnected',reason:'explicit_binding_missing',checkedAt:1};
  if(method==='task.list')return response.promise;
  return standard(method,data);
 }});
 try{
  await h.flush();
  assert.equal(h.find(node=>node.type==='./Agent').props.sessionSelection.conversation.id,plain.id);
  assert.equal(h.calls.filter(call=>call.method==='task.list').length,0);
  h.find(node=>node.props?.['data-testid']==='navigate-runs').props.onClick();
  assert.equal(h.calls.filter(call=>call.method==='task.list').length,1,'The accepted navigation starts reading before the destination renders');
  await h.flush();
  assert.equal(h.calls.filter(call=>call.method==='task.list').length,1);
  response.resolve([flow]);await h.flush();
  assert.deepEqual(h.find(node=>node.type==='./JobsPage').props.tasks,[flow]);
  h.find(node=>node.props?.['data-testid']==='navigate-home').props.onClick();await h.flush();
  h.find(node=>node.props?.['data-testid']==='navigate-runs').props.onClick();await h.flush();
  assert.equal(h.calls.filter(call=>call.method==='task.list').length,1);
 }finally{h.unmount();}
});

test('an immediate task read rejection does not trigger a duplicate on the Jobs commit',()=>checkGenerated(async({index,integer,pick})=>{
 const storage=memoryStorage(),plain=conversation('deepseek','ordinary-'+index);
 storage.setItem('studio.conversation',plain.id);
 const recovery=deferred(),task={id:'flow-'+index,name:'Saved workflow',artifacts:[]};
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return [plain];
  if(method==='conversation.select')return plain;
  if(method==='worker.restore')return {status:'disconnected',checkedAt:1};
  if(method==='task.list')return requests()===1?Promise.reject(Error('Saved list unavailable')):recovery.promise;
  return standard(method,data);
 }});
 const requests=()=>h.calls.filter(call=>call.method==='task.list').length;
 const go=page=>h.find(node=>node.props?.['data-testid']==='navigate-'+page).props.onClick();
 try{
  await h.flush();
  assert.equal(requests(),0);
  go('runs');
  assert.equal(requests(),1);
  if(pick([true,false]))await h.flush();
  for(let i=0,count=integer(1,4);i<count;i++)go('runs');
  await h.flush();
  assert.equal(requests(),1);
  go('home');await h.flush();
  go('runs');assert.equal(requests(),2);
  await h.flush();
  recovery.resolve([task]);await h.flush();
  assert.equal(requests(),2);
  assert.deepEqual(h.find(node=>node.type==='./JobsPage').props.tasks,[task]);
 }finally{h.unmount();}
}));

test('Jobs waits for approval to leave a modified editor before starting the inventory',async()=>{
 const storage=memoryStorage(),first=deferred(),second=deferred();
 storage.setItem('studio.section','editor');
 let reads=0,confirmations=0;
 const h=appWorkerHarness({storage,confirm:()=>[first,second][confirmations++].promise,override:(method,data,standard)=>{
  if(method==='worker.restore')return {status:'disconnected',checkedAt:1};
  if(method==='task.list'&&++reads===1)return Promise.reject(Error('Saved list unavailable'));
  return standard(method,data);
 }});
 const go=()=>h.find(node=>node.props?.['data-testid']==='navigate-runs').props.onClick();
 const editor=()=>h.find(node=>node.type==='CodeEditor');
 try{
  await h.flush();
  assert.equal(reads,1);
  editor().props.onChange('Keep unsaved scientific input');
  await h.flush();
  go();await h.flush();
  assert.equal(confirmations,1);
  assert.equal(reads,1);
  first.resolve(false);await h.flush();
  assert.equal(reads,1);
  assert.equal(storage.getItem('studio.section'),'editor');
  assert.equal(editor().props.value,'Keep unsaved scientific input');
  go();await h.flush();
  assert.equal(confirmations,2);
  assert.equal(reads,1);
  second.resolve(true);await h.flush();
  assert.equal(reads,2);
  assert.equal(storage.getItem('studio.section'),'runs');
 }finally{h.unmount();}
});

test('reused sidebar rows keep group order, search, and the current history-dialog selection',()=>checkGenerated(async({index,pick})=>{
 const groups=[{id:'one',name:'Group one'},{id:'two',name:'Group two'}];
 const original={...conversation('deepseek','ordinary-'+index),name:'Original conversation'};
 const alternate={...conversation(pick(['codex','kimi','compatible']),'alternate-'+index),name:'Choose via history',
  groupId:pick(['one','two',null]),pinned:pick([false,true])};
 const archived={...conversation('codex','archive-'+index),name:'Archived conversation',archived:true};
 const orphan={...conversation('deepseek','orphan-'+index),name:'Removed group conversation',groupId:'removed'};
 const rows=[original,alternate,archived,orphan],storage=memoryStorage();
 storage.setItem('studio.conversation',original.id);
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return rows;
  if(method==='conversation.groups')return groups;
  if(method==='conversation.select')return rows.find(row=>row.id===data.id);
  if(method==='worker.restore')return {status:'disconnected',checkedAt:1};
  return standard(method,data);
 }});
 const collect=(node,predicate)=>Array.isArray(node)?node.flatMap(child=>collect(child,predicate)):
  node&&typeof node==='object'?[...(predicate(node)?[node]:[]),...collect(node.props?.summary,predicate),...collect(node.props?.children,predicate)]:[];
 const isRow=node=>node.type==='button'&&node.props?.className?.startsWith?.('conversation-item');
 const label=node=>node.props.children[0].props.children;
 const sidebar=()=>h.find(node=>node.props?.['data-testid']==='conversation-sidebar');
 const history=()=>h.find(node=>node.type==='Modal'&&node.props?.title==='搜索会话');
 const go=page=>h.find(node=>node.props?.['data-testid']==='navigate-'+page).props.onClick();
 const sidebarRows=()=>collect(sidebar(),isRow);
 try{
  await h.flush();
  const before=sidebarRows(),expected=alternate.pinned||alternate.groupId?[alternate,original]:[original,alternate];
  assert.deepEqual(before.map(label),expected.map(row=>row.name));
  go('runs');await h.flush();
  for(const [position,node] of sidebarRows().entries())assert.equal(node,before[position]);
  h.find(node=>node.props?.['data-testid']==='open-conversation-search').props.onClick();await h.flush();
  const search=h.find(node=>node.props?.['data-testid']==='conversation-search-input');
  search.props.onChange({target:{value:'cHoOsE'}});await h.flush();
  assert.deepEqual(collect(history(),isRow).map(label),[alternate.name]);
   assert.deepEqual(sidebarRows().map(label),expected.map(row=>row.name));
  search.props.onChange({target:{value:''}});await h.flush();
  const reused=sidebarRows().find(node=>label(node)===alternate.name);
  h.find(node=>node.props?.['data-testid']==='open-conversation-search').props.onClick();await h.flush();
  const historyRows=collect(history(),isRow);
  assert.deepEqual(historyRows.map(label),[original,alternate,orphan,archived].map(row=>row.name));
  const chosen=historyRows.find(node=>label(node)===alternate.name);
  assert.equal(chosen,reused);
  chosen.props.onClick();await h.flush();
  assert.throws(history,/App fixture node not found/);
  assert.equal(storage.getItem('studio.conversation'),alternate.id);
  assert.deepEqual(h.calls.filter(call=>call.method==='conversation.select').map(call=>call.data.id),[original.id,alternate.id]);
 }finally{h.unmount();}
}));

test('a delayed first task inventory preserves newer workflow updates and deletion events',()=>checkGenerated(async({index,integer,pick})=>{
 const storage=memoryStorage(),plain=conversation('deepseek','ordinary-'+index),pending=deferred();
 storage.setItem('studio.conversation',plain.id);
 const saved=Array.from({length:integer(3,8)},(_,i)=>({id:'saved-'+i,name:'Old title '+i,artifacts:[],
  ...i%2?{workerSourceId:'original-source-'+i}:{}}));
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return [plain];
  if(method==='conversation.select')return plain;
  if(method==='worker.restore')return {status:'disconnected',checkedAt:1};
  if(method==='task.list')return pending.promise;
  return standard(method,data);
 }});
 try{
  await h.flush();
  h.find(node=>node.props?.['data-testid']==='navigate-runs').props.onClick();
  await h.flush();
  const current=new Map(saved.map(row=>[row.id,row]));
  for(let turn=0;turn<integer(3,12);turn++){
   const id=pick([...saved.map(task=>task.id),'new-task']);
   if(id!=='new-task'&&!current.has(id))continue;
   if(id!=='new-task'&&pick([false,true])){
    h.emit({method:'studio/conversationDeleted',params:{id:'unrelated-conversation',taskIds:[id]}});
    current.delete(id);
   }else{
    const task={id,name:'New title '+turn,artifacts:[]};
    h.emit({method:'studio/taskUpdated',params:{task}});
    current.set(id,task);
   }
  }
  pending.resolve(index%2?saved:{rows:saved.map(({id,workerSourceId,...task})=>[id,JSON.stringify(task),workerSourceId])});
  await h.flush();
  const visible=h.find(node=>node.type==='./JobsPage').props.tasks;
  assert.equal(visible.length,current.size);
  assert.deepEqual(new Map(visible.map(task=>[task.id,task])),current);
  assert.deepEqual(h.calls.filter(call=>call.method==='task.list'),[{method:'task.list',data:{encoding:'catalog-json-v1'}}]);
 }finally{h.unmount();}
}));
