// Harness/fixture regressions; these tests do not start Electron, a provider or a job service.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {readApiHistory} from '../../agent/providers/api-model-bridge.mjs';
import {prepareNativeToolWorkflowCheck} from '../../scripts/native-tool-workflow-check.mjs';
import {prepareNativeToolPackageCheck} from '../../scripts/native-tool-package-check.mjs';
import {assertNoOfflineServiceRecords,assertOfflineDraft,catalogRows,helperSha256,nativeToolUi,observeNativeToolIpc,seedOfflineToolDraft} from '../../scripts/native-tool-check-helpers.mjs';

function scratch(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-native-tools-'));
 t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
 return dir;
}

test('offline draft is a persistent conversation-owned fixture with locally readable empty history and no execution authority',t=>{
 const profile=path.join(scratch(t),'profile');
 const fixture=seedOfflineToolDraft(profile,{name:'Offline tool fixture',projectId:'native-retained-project'});
 const baseline=assertOfflineDraft(profile,fixture);
 assert.equal(baseline.parameterRevision,1);
 assert.equal(baseline.steps.some(step=>step==='Review saved input (offline fixture only)'),true);
 assertOfflineDraft(profile,fixture,baseline);
 assertNoOfflineServiceRecords(profile);
 assert.equal(catalogRows(profile,'setup-guide')[0].data.page,'welcome');
 assert.throws(()=>seedOfflineToolDraft(profile,{name:'Overwrite attempt'}),{code:'EEXIST'});
 const catalog=new Catalog(path.join(profile,'studio'));
 try{
  const {thread}=readApiHistory(catalog,baseline.provider,baseline.threadId);
  assert.equal(thread.id,baseline.threadId);assert.equal(thread.provider,baseline.provider);assert.deepEqual(thread.turns,[]);
  catalog.put('agent-task',baseline.id,{...baseline,updatedAt:baseline.updatedAt+1});
  assert.throws(()=>assertOfflineDraft(profile,fixture,baseline),/must not modify/);
  catalog.put('tool-workflow-index','unexpected',{task_id:baseline.id});
  assert.throws(()=>assertNoOfflineServiceRecords(profile),/tool-workflow-index/);
 }finally{catalog.db.close();}
});

test('IPC wrapper preserves exact production arguments and replies, and never excuses pre-dispatch or unexpected failures',async()=>{
 const handlers=new Map(),ipcMain={handle:(channel,handler)=>handlers.set(channel,handler)},receipt={ipc:[]},failures=[];
 const event={},value={run_id:'no-run',kind:'local',origin:{sourceId:'a'.repeat(64)},binding:{schema_version:1,execution_id:'missing-execution',workflow_id:'missing-workflow',step_id:'missing-step',snapshot_sha256:'b'.repeat(64),group_id:'missing-group',group_version:'c'.repeat(64),configuration_id:'missing-config',execution_skill_id:'missing-skill',execution_skill_sha256:'d'.repeat(64)}},reply={opaque:'production value'},offline=new Error('verified service disconnected');
 let invoked=0;
 const fixture={taskId:'fixture-task',provider:'compatible',threadId:'fixture-thread'};
 observeNativeToolIpc(ipcMain,{startupObservations:[],draftFixture:fixture},receipt,error=>failures.push(error),{
  extra:['tools.workflows.locateRun','tools.packages.list'],
  before(method,request){if(method==='tools.workflows.locateRun')assert.equal(request,value,'exact lookup allowed');},
  expectedRejection:(method,error)=>method==='tools.workflows.locateRun'&&error===offline,
 });
 ipcMain.handle('studio:tools.packages.list',(e,value)=>{assert.equal(e,event);assert.equal(value,undefined);return reply;});
 ipcMain.handle('studio:tools.workflows.locateRun',(e,request)=>{invoked++;assert.equal(e,event);assert.equal(request,value);throw offline;});
 ipcMain.handle('studio:tools.workflows.create',()=>assert.fail('Forbidden route reached production'));
 ipcMain.handle('studio:worker.restore',(_e,request)=>({status:'disconnected',reason:'binding_missing',taskId:request.taskId}));
 assert.equal(await handlers.get('studio:tools.packages.list')(event),reply);
 await assert.rejects(handlers.get('studio:tools.workflows.locateRun')(event,value),error=>error===offline);
 assert.equal(receipt.ipc[1].expectedOfflineFailure,true);assert.deepEqual(failures,[]);
 await assert.rejects(handlers.get('studio:tools.workflows.locateRun')(event,{...value}),/exact lookup allowed/);
 assert.equal(invoked,1);assert.equal(receipt.ipc[2].expectedOfflineFailure,undefined);
 await assert.rejects(handlers.get('studio:tools.workflows.create')(event,{}),/Unexpected native IPC/);
 await assert.rejects(handlers.get('studio:worker.restore')(event,{taskId:'different-task'}),/fixture-task/);
 const restored=await handlers.get('studio:worker.restore')(event,{taskId:'fixture-task'});
 assert.equal(restored.taskId,'fixture-task');assert.equal(receipt.ipc.at(-1).observation.taskId,'fixture-task');
 const approval={agentApprovalMode:'manual',developerComputeWorkspaceId:null},approvalRequest={provider:fixture.provider,threadId:fixture.threadId};
 let approvalCalls=0,approvalReply=approval;
 ipcMain.handle('studio:conversation.approvalMode.read',()=>{approvalCalls++;return approvalReply;});
 ipcMain.handle('studio:conversation.approvalMode.save',()=>assert.fail('Permission mutation reached production'));
 const readApproval=handlers.get('studio:conversation.approvalMode.read');
 assert.equal(await readApproval(event,approvalRequest),approval);
 assert.deepEqual(receipt.ipc.at(-1).observation,approval);
 await assert.rejects(readApproval(event,{...approvalRequest,threadId:'other-thread'}),/fixture-thread/);
 await assert.rejects(readApproval(event,{...approvalRequest,provider:'codex'}),/compatible/);
 assert.equal(approvalCalls,1);
 approvalReply={...approval,agentApprovalMode:'auto'};
 await assert.rejects(readApproval(event,approvalRequest),/manual/);
 await assert.rejects(handlers.get('studio:conversation.approvalMode.save')(event,{}),/Unexpected native IPC/);
 assert.equal(failures.length,7);
});

test('native tools observe only the selected offline fixture’s empty history directory, without rewriting replies',async()=>{
 const handlers=new Map(),ipcMain={handle:(channel,handler)=>handlers.set(channel,handler)},receipt={ipc:[]},failures=[];
 const fixture={conversationId:'compatible:native-offline-fixture-test'},event={},request={conversationId:fixture.conversationId};
 const directory='studio:conversation.history.directory',empty={entries:[],before:null};
 let calls=0,next=empty;
 observeNativeToolIpc(ipcMain,{startupObservations:[],draftFixture:fixture},receipt,error=>failures.push(error));
 ipcMain.handle(directory,(gotEvent,gotRequest)=>{calls++;assert.equal(gotEvent,event);assert.equal(gotRequest,request);return next;});
 assert.equal(await handlers.get(directory)(event,request),empty);
 assert.deepEqual(receipt.ipc[0].observation,{conversationId:fixture.conversationId,entryCount:0});
 await assert.rejects(handlers.get(directory)(event,{conversationId:'compatible:other-conversation'}),/native-offline-fixture-test/);
 await assert.rejects(handlers.get(directory)(event,{...request,before:'unexpected-cursor'}),/unexpected-cursor/);
 assert.equal(calls,1);
 next={entries:[{turnId:'unexpected-turn'}],before:null};
 await assert.rejects(handlers.get(directory)(event,request),/unexpected-turn/);
 assert.equal(calls,2);assert.equal(failures.length,3);
 const withoutFixture={handle:(channel,handler)=>handlers.set(channel,handler)};
 observeNativeToolIpc(withoutFixture,{startupObservations:[]},receipt,error=>failures.push(error));
 withoutFixture.handle(directory,()=>assert.fail('History directory must not run without a fixture'));
 await assert.rejects(handlers.get(directory)(event,request),/Unexpected native IPC/);
 assert.equal(failures.length,4);
});

test('native tools only allow the empty input index of the current stored fixture, not manifests or other turns',async()=>{
 const handlers=new Map(),ipcMain={handle:(channel,handler)=>handlers.set(channel,handler)},receipt={ipc:[]},failures=[];
 const fixture={conversationId:'compatible:native-offline-fixture-test'},event={};
 const request={conversationId:fixture.conversationId,turnIds:[],unlinked:true},empty={conversationId:fixture.conversationId,entries:[],unlinked:[]};
 let calls=0,next=empty;
 observeNativeToolIpc(ipcMain,{startupObservations:[],draftFixture:fixture},receipt,error=>failures.push(error));
 ipcMain.handle('studio:conversation.history.inputs',(givenEvent,value)=>{calls++;assert.equal(givenEvent,event);assert.equal(value,request);return next;});
 const read=handlers.get('studio:conversation.history.inputs');
 assert.equal(await read(event,request),empty);
 assert.deepEqual(receipt.ipc.at(-1).observation,{conversationId:fixture.conversationId,entryCount:0,unlinkedCount:0});
 for(const bad of [{...request,conversationId:'compatible:another'},{...request,turnIds:['foreign-turn']},{conversationId:fixture.conversationId,attemptId:'actual-attempt'}])await assert.rejects(read(event,bad));
 assert.equal(calls,1);
 next={...empty,unlinked:[{attemptId:'unexpected-attempt'}]};
 await assert.rejects(read(event,request),/unexpected-attempt/);
 assert.equal(calls,2);assert.equal(failures.length,4);
});

test('native tools observe only an empty pending terminal approval in the isolated draft fixture',async()=>{
 const pending='studio:compute.terminalApproval.pending',event={},request={};
 const handlers=new Map(),ipcMain={handle:(channel,handler)=>handlers.set(channel,handler)},receipt={ipc:[]},failures=[];
 const config={startupObservations:[],draftFixture:{conversationId:'compatible:native-offline-fixture-test'}};
 let calls=0,next=null;
 observeNativeToolIpc(ipcMain,config,receipt,error=>failures.push(error));
 ipcMain.handle(pending,(givenEvent,value)=>{calls++;assert.equal(givenEvent,event);assert.equal(value,request);return next;});
 const read=handlers.get(pending);
 assert.equal(await read(event,request),null);
 assert.deepEqual(receipt.ipc.at(-1).observation,{pending:false});
 for(const bad of [undefined,[],{conversationId:'compatible:other'},{approvalId:'extra'}])await assert.rejects(read(event,bad));
 assert.equal(calls,1);
 next={approvalId:'unexpected',provider:'compatible',threadId:'native-offline-fixture-test'};
 await assert.rejects(read(event,request),/Expected no pending terminal approval/);
 assert.equal(calls,2);
 assert.equal(receipt.ipc.at(-1).observation,undefined);
 for(const action of ['decide','resolve','approve']){
  const channel='studio:compute.terminalApproval.'+action;
  ipcMain.handle(channel,()=>assert.fail('An approval write reached production'));
  await assert.rejects(handlers.get(channel)(event,{approvalId:'unexpected',decision:'approve'}),/Unexpected native IPC/);
 }
 const withoutFixture={handle:(channel,handler)=>handlers.set(channel,handler)};
 observeNativeToolIpc(withoutFixture,{startupObservations:[]},receipt,error=>failures.push(error));
 withoutFixture.handle(pending,()=>assert.fail('Pending approval read must not run without the draft fixture'));
 await assert.rejects(handlers.get(pending)(event,request),/Unexpected native IPC/);
 assert.equal(failures.length,9);
});

test('native tools only admit the exact read of the isolated conversation’s empty follow-up queue',async()=>{
 const channel='studio:agent.queue',event={};
 const handlers=new Map(),ipcMain={handle:(name,handler)=>handlers.set(name,handler)},receipt={ipc:[]},failures=[];
 const fixture={provider:'compatible',threadId:'native-offline-fixture-test',conversationId:'compatible:native-offline-fixture-test'};
 const request={provider:fixture.provider,threadId:fixture.threadId,action:'read'};
 const empty={queue:{provider:fixture.provider,threadId:fixture.threadId,revision:0,after:null,pause:null,items:[]}};
 let calls=0,next=empty;
 observeNativeToolIpc(ipcMain,{startupObservations:[],draftFixture:fixture},receipt,error=>failures.push(error));
 ipcMain.handle(channel,(givenEvent,value)=>{calls++;assert.equal(givenEvent,event);assert.equal(value,request);return next;});
 const read=handlers.get(channel);
 assert.equal(await read(event,request),empty);
 assert.deepEqual(receipt.ipc.at(-1).observation,{conversationId:fixture.conversationId,revision:0,itemCount:0});
 const rejected=[{...request,threadId:'other-thread'},{...request,provider:'codex'},{...request,pendingId:'unexpected'},
  ...['enqueue','import','edit','move','remove','pause','resume','reconcile','steer'].map(action=>({...request,action}))];
 for(const bad of rejected)await assert.rejects(read(event,bad));
 assert.equal(calls,1);
 for(const queue of [{...empty.queue,items:[{id:'unexpected'}]},{...empty.queue,threadId:'other-thread'},{...empty.queue,revision:1}]){
  next={queue};await assert.rejects(read(event,request));
 }
 assert.equal(calls,4);
 const withoutFixture={handle:(name,handler)=>handlers.set(name,handler)};
 observeNativeToolIpc(withoutFixture,{startupObservations:[]},receipt,error=>failures.push(error));
 withoutFixture.handle(channel,()=>assert.fail('Queue read must not run without the draft fixture'));
 await assert.rejects(handlers.get(channel)(event,request),/Unexpected native IPC/);
 assert.equal(failures.length,rejected.length+4);
});

test('renderer action helpers reject hidden, inert, duplicate and wrong controls; disabled probe requires a real control',async()=>{
 const clicks=[],nodes=[];
 const control=(label,{visible=true,inert=false,disabled=false}={})=>({textContent:label,
  getClientRects:()=>visible?[{}]:[],matches:()=>disabled,closest:()=>inert?{}:null,click:()=>clicks.push(label)});
 const evaluate=source=>Promise.resolve().then(()=>runInNewContext(source,{document:{querySelectorAll:()=>nodes},getComputedStyle:()=>({visibility:'visible'})}));
 const ui=nativeToolUi({evaluate,until:async(label,predicate)=>assert(await predicate(),label)},{ipc:[]});
 nodes.push(control('Register',{inert:true}),control('Register',{visible:false}),control('Register'),control('Relocate'),control('Refresh',{disabled:true}));
 await ui.click('button',['Register']);
 await ui.clickDisabled('button',['Refresh']);
 assert.deepEqual(clicks,['Register','Refresh']);
 await assert.rejects(ui.clickDisabled('button',['Relocate']),/visible disabled/);
 await assert.rejects(ui.click('button',['Missing']),/visible enabled/);
 nodes.push(control('Register'));
 await assert.rejects(ui.click('button',['Register']),/visible enabled/);
 assert.deepEqual(clicks,['Register','Refresh']);
});

function checkoutStub(t){
 const root=scratch(t);
 for(const name of ['desktop','dist','frontend'])fs.mkdirSync(path.join(root,name));
 fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({version:'0.0.0-fixture',main:'desktop/main.mjs'}));
 fs.writeFileSync(path.join(root,'desktop','main.mjs'),"const here=path.dirname(fileURLToPath(import.meta.url));new BrowserWindow({webPreferences:{preload:path.join(here,'preload.cjs')}});");
 fs.writeFileSync(path.join(root,'desktop','preload.cjs'),'// inert; this test never launches Electron');
 fs.writeFileSync(path.join(root,'dist','index.html'),'<!-- fixture -->');
 return root;
}

test('workflow preparation binds the isolated fixture and helper hash without touching renderer route state',t=>{
 const root=checkoutStub(t),prepared=prepareNativeToolWorkflowCheck({repoRoot:root,out:'.studio/workflow'});
 const launch=JSON.parse(fs.readFileSync(path.join(prepared.target,'launch.json'),'utf8'));
 const source=fs.readFileSync(path.join(prepared.harness,'harness.mjs'),'utf8');
 assert.equal(launch.helperSha256,helperSha256);
 assert.equal(launch.harnessSha256,createHash('sha256').update(source).digest('hex'));
 assert.equal(launch.fixture.taskId,prepared.config.draftFixture.taskId);
 assert.equal(launch.status,'prepared');
 assertOfflineDraft(prepared.config.profile,prepared.config.draftFixture);
 assert.match(source,/workflow-workspace-entry/);
 assert.match(launch.scope,/offline workspace controls without legacy C21 cards/);
 assert.match(source,/工作区与工具组/);
 assert.match(source,/工作区与文件/);
 assert.match(source,/clickDisabled\(`\$\{workspaceSelector\} button:disabled`,keepDraftLabels\)/);
 assert.match(source,/assert\.deepEqual\(value\.legacyNodes,\[\]/);
 assert.match(source,/legacyNodes:.*document\.querySelector\(selector\)/);
 assert.match(source,/tool-workflows-panel/);
 assert.match(source,/tool-step-prepare-/);
 assert.match(source,/tool-step-execute-/);
 assert.match(source,/tool-step-review/);
 assert.match(source,/workflow-run-history/);
 assert.match(source,/assert\.deepEqual\(workspaceCalls\(\),\[\]\)/);
 assert.doesNotMatch(source,/localStorage\.(?:setItem|removeItem)|window\.studio\.invoke\('task\.create'/);
 assert.throws(()=>prepareNativeToolWorkflowCheck({repoRoot:root,out:'.studio/workflow'}),/already exists/);
});

test('package preparation generates one local identity, a changed version and an equal relocated version, without preregistering anything',t=>{
 const root=checkoutStub(t),prepared=prepareNativeToolPackageCheck({repoRoot:root,out:'.studio/package'});
 const {config,manifest}=prepared;
 assert.equal(new Set(config.roots).size,3);
 for(const dir of config.roots){
  const relative=path.relative(prepared.target,dir);
  assert.equal(relative.split(path.sep)[0],'fixtures');
  assert.equal(path.basename(dir),'cpu-worker-reference-package');
 }
 assert.equal(manifest.fixture.packageId,'cpu-worker-reference');
 assert.notEqual(config.versions[0],config.versions[1]);
 assert.equal(config.versions[1],config.versions[2]);
 assert.deepEqual(manifest.fixture.versions,config.versions);
 assert.deepEqual(catalogRows(config.profile,'tool-package'),[]);
 assert.deepEqual(catalogRows(config.profile,'tool-package-version'),[]);
 assert.equal(assertOfflineDraft(config.profile,config.draftFixture).projectId,'native-retained-project');
 const source=fs.readFileSync(path.join(prepared.harness,'harness.mjs'),'utf8');
 assert.equal(manifest.harnessSha256,createHash('sha256').update(source).digest('hex'));
 assert.match(source,/open-directory-extensions/);
 assert.doesNotMatch(source,/localStorage\.(?:setItem|removeItem)|window\.studio\.invoke\('task\.create'/);
});
