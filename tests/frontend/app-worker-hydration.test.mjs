import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import {deferred,memoryStorage} from "../helpers/agent-hooks.mjs";
import {appWorkerHarness} from "../helpers/app-worker-hooks.mjs";
const test=(name,fn)=>nodeTest(name,{timeout:5000},fn);
const footer=h=>h.text(h.find(node=>node.props?.className==='statusbar'));
const jobs=h=>h.find(node=>node.type==='./JobsPage').props;
const dependent=h=>h.calls.filter(call=>['worker.request','workspace.list','task.deployment.context','task.linkRun'].includes(call.method));
const held=(h,method,data)=>{const calls=h.calls.filter(call=>call.method===method);assert.equal(calls.length,1,'deferred '+method+' must be actually invoked');if(data!==undefined)assert.deepEqual(calls[0].data,data);};
const writes=h=>h.calls.filter(call=>['worker.connect','task.create','task.deployment.prepare','task.execute'].includes(call.method)||call.method.startsWith('agent.')||call.method==='worker.request'&&call.data.method!=='GET');

test('a verified first-login service unlocks workspace controls before a fresh workflow has a saved binding',async()=>{
 const storage=memoryStorage(),chat={id:'codex:current',provider:'codex',threadId:'current',taskId:'flow'};
 const task={id:'flow',provider:'codex',threadId:'current',workflowVersion:2,workspaceChoice:'pending',parameters:{},artifacts:[],steps:[]};
 let ready=false;storage.setItem('studio.conversation',chat.id);
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return [chat];if(method==='conversation.select')return chat;if(method==='task.list')return [task];
  if(method==='compute.resource.status')return {kind:'ssh-connection',status:'selected',selectionId:'selected',connectionId:'connection',profileId:'profile',profileVersion:1,authentication:'verified',workflowReady:ready};
  if(method==='worker.restore')return {taskId:'flow',status:ready?'connected':'disconnected',checkedAt:1};
  return standard(method,data);
 }});
 try{
  await h.flush();const panel=()=>h.find(node=>node.type==='./AgentTaskPage').props;assert.equal(panel().worker,false);
  ready=true;h.emit({method:'studio/sshServiceChanged',params:{status:'connected'}});await h.flush();
  assert.equal(panel().worker,true);assert.equal(panel().task.authoring,undefined);assert.deepEqual(writes(h),[]);
 }finally{h.unmount();}
});

test('a first SSH workflow binding rechecks the current verified worker and unlocks workspace choices',async()=>{
 const storage=memoryStorage(),chat={id:'codex:current',provider:'codex',threadId:'current',name:'SSH draft',taskId:'flow'};
 const task={id:'flow',provider:'codex',threadId:'current',name:'SSH draft',workflowVersion:2,workspaceChoice:'pending',parameters:{},artifacts:[],steps:[]};
 const resource={kind:'ssh-connection',status:'selected',selectionId:'selection',connectionId:'connection',profileId:'profile',profileVersion:1,workflowReady:true,authentication:'verified'};
 let bound=false;storage.setItem('studio.conversation',chat.id);
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return [chat];if(method==='conversation.select')return chat;
  if(method==='task.list')return [task];if(method==='compute.resource.status')return resource;
  if(method==='worker.restore'&&data.taskId==='flow')return {taskId:'flow',status:bound?'connected':'disconnected',reason:bound?'restored':'binding_missing',checkedAt:1};
  return standard(method,data);
 }});
 try{
  await h.flush();const panel=()=>h.find(node=>node.type==='./AgentTaskPage').props;
  assert.equal(panel().worker,false);bound=true;
  const authoring={inputRoot:'/worker/projects/p/inputs',projectId:'p',workerBinding:{kind:'ssh',profileId:'wrong',profileVersion:1}};
  h.emit({method:'studio/taskUpdated',params:{task:{...task,authoring}}});await h.flush();
  assert.equal(panel().worker,false);
  h.emit({method:'studio/taskUpdated',params:{task:{...task,authoring:{...authoring,workerBinding:{kind:'ssh',profileId:'profile',profileVersion:1}}}}});await h.flush();
  assert.equal(panel().worker,true);assert.deepEqual(writes(h),[]);
 }finally{h.unmount();}
});

test('App reload observes the existing worker and loads run records without opening the terminal',async()=>{
 const h=appWorkerHarness();assert(footer(h).includes('作业服务未连接'));assert.equal(h.find(node=>node.props?.['data-testid']==='toggle-bottom-panel').props['aria-expanded'],false);await h.flush();assert(footer(h).includes('作业服务已连接'));assert.equal(jobs(h).observations.local.loaded,true);assert.deepEqual(h.calls.filter(call=>call.method==='worker.restore').map(call=>call.data),[{scope:'global'}]);assert(!h.calls.some(call=>call.method==='worker.status'));assert(h.calls.some(call=>call.method==='worker.request'&&call.data.target==='/api/runs'));assert.deepEqual(writes(h),[]);h.unmount();
});
test('App health verification alone does not confirm run records when reads fail',async()=>{
 const h=appWorkerHarness({override:(method,data,standard)=>{if(method==='worker.request'&&data.target==='/api/runs')throw Error('run status unavailable');return standard(method,data);}});await h.flush();assert.equal(jobs(h).observations.local.loaded,false);assert.deepEqual(writes(h),[]);h.unmount();
});
for(const status of ['disconnected','unknown','rejected'])test('App '+status+' existing worker observation remains disconnected without starting anything',async()=>{
 const h=appWorkerHarness({override:(method,data,standard)=>{if(method==='worker.restore'&&data.scope==='global'){if(status==='rejected')throw Error('unavailable');return {status,scope:'global',checkedAt:1};}return standard(method,data);}});await h.flush();held(h,'worker.restore',{scope:'global'});assert(footer(h).includes('作业服务未连接'));assert.deepEqual(writes(h),[]);assert(!h.calls.some(call=>call.method==='worker.request'));h.unmount();
});
test('App late failed observation cannot overwrite a newer successful connection event',async()=>{
 const pending=deferred();const h=appWorkerHarness({override:(method,data,standard)=>method==='worker.restore'&&data.scope==='global'?pending.promise:standard(method,data)});await h.flush();held(h,'worker.restore',{scope:'global'});assert.deepEqual(dependent(h),[]);h.emit({method:'studio/workerConnected',params:{}});await h.flush();assert.equal(h.calls.filter(call=>call.method==='worker.status').length,1);assert(footer(h).includes('作业服务已连接'));pending.resolve({status:'unknown',scope:'global',checkedAt:1});await h.flush();assert(footer(h).includes('作业服务已连接'));assert.deepEqual(writes(h),[]);h.unmount();
});
test('closing the SSH chooser leaves pending read-only restoration valid and does not open a connection',async()=>{
 const pending=deferred(),h=appWorkerHarness({override:(method,data,standard)=>method==='worker.restore'&&data.scope==='global'?pending.promise:standard(method,data)});
 try{
  await h.flush();h.connect();await h.flush();h.find(node=>node.type==='./ComputeConnectionChooser').props.onClose();await h.flush();
  assert(!h.calls.some(call=>call.method==='worker.status'||call.method==='worker.connect'||call.method==='compute.sshConnection.open'));
  pending.resolve({status:'connected',scope:'global',checkedAt:1});await h.flush();assert(footer(h).includes('作业服务已连接'));assert.deepEqual(writes(h),[]);
 }finally{h.unmount();}
});

test('App old initial settings response cannot overwrite settings edited before it arrived',async()=>{
 const pending=deferred(),h=appWorkerHarness({override:(method,data,standard)=>method==='state'?pending.promise:standard(method,data)});await h.flush();held(h,'state');assert.deepEqual(dependent(h),[]);assert(!h.calls.some(call=>call.method==='worker.restore'));const settings=h.openSettings();settings.onChange({...settings.settings,distribution:'User chosen Ubuntu'});await h.flush();pending.resolve({settings:{...h.settings,distribution:'Old saved Ubuntu'}});await h.flush();assert.equal(h.openSettings().settings.distribution,'User chosen Ubuntu');assert(!h.calls.some(call=>call.method==='worker.status'||call.method==='worker.restore'));assert.deepEqual(dependent(h),[]);assert.deepEqual(writes(h),[]);h.unmount();
});
test('App old observation is ignored after unmount',async()=>{const pending=deferred(),h=appWorkerHarness({override:(method,data,standard)=>method==='worker.restore'&&data.scope==='global'?pending.promise:standard(method,data)});await h.flush();assert.deepEqual(h.calls.filter(call=>call.method==='worker.restore').map(call=>call.data),[{scope:'global'}]);assert.deepEqual(dependent(h),[]);h.unmount();pending.resolve({status:'connected',scope:'global',checkedAt:1});await h.flush();assert.deepEqual(dependent(h),[]);assert.deepEqual(writes(h),[]);});
test('App late saved settings still restore after a newer worker connection event without downgrading that connection',async()=>{
 const state=deferred(),global=deferred(),h=appWorkerHarness({override:(method,data,standard)=>method==='state'?state.promise:method==='worker.restore'&&data.scope==='global'?global.promise:standard(method,data)});
 await h.flush();held(h,'state');assert.deepEqual(dependent(h),[]);h.emit({method:'studio/workerConnected',params:{}});await h.flush();assert(!h.calls.some(call=>call.method==='worker.restore'||call.method==='worker.request'));
 state.resolve({settings:{...h.settings,distribution:'Preserved saved distribution',theme:'light',language:'en'}});await h.flush();assert.deepEqual(h.calls.filter(call=>call.method==='worker.restore').map(call=>call.data),[{scope:'global'}]);assert(!h.calls.some(call=>call.method==='worker.request'));assert(footer(h).includes('作业服务未连接'));
 // A newer verified event epoch wins over the still-pending global startup observation.
 h.emit({method:'studio/workerConnected',params:{}});await h.flush();assert.equal(h.calls.filter(call=>call.method==='worker.status').length,1);assert(footer(h).includes('作业服务已连接'));const currentReads=h.calls.filter(call=>call.method==='worker.request').length;
 global.resolve({status:'unknown',scope:'global',checkedAt:1});await h.flush();assert(footer(h).includes('作业服务已连接'));assert.equal(h.calls.filter(call=>call.method==='worker.request').length,currentReads);
 const restored=h.openSettings().settings;assert.equal(restored.distribution,'Preserved saved distribution');assert.equal(restored.theme,'light');assert.equal(restored.language,'en');assert.deepEqual(writes(h),[]);h.unmount();
});

test('App observed connection preserves the restored conversation, 310 K workflow and selected project through real refresh',async()=>{
 const restore=deferred(),storage=memoryStorage(),selected={id:'codex:kept',provider:'codex',threadId:'kept',name:'Existing chat',projectId:'chosen-project',taskId:'kept-flow'},task={id:'kept-flow',provider:'codex',threadId:'kept',projectId:'chosen-project',name:'310 K task',parameters:{temperature:310},artifacts:[],steps:[]};storage.setItem('studio.conversation',selected.id);
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{if(method==='conversation.list')return [selected];if(method==='conversation.select')return selected;if(method==='task.list')return [task];if(method==='worker.restore'&&data.taskId==='kept-flow')return restore.promise;if(method==='worker.request'&&data.target==='/api/projects')return [{id:'first-other-project',name:'Other',policy:{gpus:[]}},{id:'chosen-project',name:'Chosen',policy:{gpus:[]}}];return standard(method,data);}});
 await h.flush();held(h,'worker.restore',{taskId:'kept-flow'});assert.deepEqual(dependent(h),[]);const before=h.find(node=>node.type==='./Agent').props;assert.equal(before.projectId,'chosen-project');assert.equal(before.sessionSelection,undefined);assert.equal(h.find(node=>node.type==='./AgentTaskPage').props.worker,false);
 restore.resolve({status:'connected',taskId:'kept-flow',checkedAt:1});await h.flush();const after=h.find(node=>node.type==='./Agent').props;assert.equal(after.projectId,'chosen-project');assert.equal(after.sessionSelection.conversation.id,selected.id);assert.equal(after.sessionSelection.conversation.taskId,'kept-flow');assert.equal(task.parameters.temperature,310);assert(footer(h).includes('作业服务已连接'));assert(dependent(h).some(call=>call.data?.target==='/api/runs'));assert(!h.calls.some(call=>call.method==='worker.status'));assert.deepEqual(writes(h),[]);h.unmount();
});
