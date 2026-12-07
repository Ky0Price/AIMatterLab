import {frontendComponentLoader} from '../helpers/frontend-component-loader.mjs';
import __node_test, {describe as __describe} from 'node:test';
import assert from "node:assert/strict";
import {appWorkerHarness, completeComputeGuide} from "../helpers/app-worker-hooks.mjs";
import {agentHarness, memoryStorage, deferred, conversation as _imp_0_conversation} from "../helpers/agent-hooks.mjs";
import {createComposerDrafts} from "../../frontend/features/conversations/composer-drafts.mjs";
import fs, {readFileSync} from "node:fs";
import ts from "typescript";
import {RunReviewDraft} from "../../frontend/features/runs/run-review-draft.mjs";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {workspacePresentation as facts} from "../../frontend/features/workflows/workspace-presentation.mjs";
import {pixelFontSize} from "../../frontend/ui/ui-font.mjs";

await __describe("app-conversation-worker-recovery", async () => {
const nodeTest = __node_test;
const test=(name,fn)=>nodeTest(name,{timeout:5000},fn);
const saved={id:'codex:ordinary',provider:'codex',threadId:'ordinary',name:'Saved planning preview',projectId:'saved-project',taskId:null},project={id:'saved-project',name:'Saved compute project',policy:{engines:[],gpus:[0]}},otherProject={id:'first-other-project',name:'Other compute project',policy:{engines:[],gpus:[0]}};
function fixture({conversation=saved,status='connected',restore,override}={}){const storage=memoryStorage();storage.setItem('studio.conversation',conversation.id);const drafts=createComposerDrafts(()=>storage);drafts.activate(conversation.provider,conversation.threadId);drafts.edit('Keep the exact unsent ordinary-conversation draft');return appWorkerHarness({storage,override:(method,data,standard)=>{if(method==='conversation.list')return [conversation];if(method==='conversation.select')return conversation;if(method==='worker.restore')return restore?restore(data):{status,conversationId:conversation.id,checkedAt:1};if(method==='worker.request'&&data.target==='/api/projects')return [otherProject,project];return override?override(method,data,standard):standard(method,data);}});}
const footer=h=>h.text(h.find(node=>node.props?.className==='statusbar')),agent=h=>h.find(node=>node.type==='./Agent').props;
test('saved ordinary chat restores its trusted existing service before resume, preserving original project, exact unsent draft and no task creation/send',async()=>{const pending=deferred(),h=fixture({restore:()=>pending.promise});await h.flush();assert.equal(agent(h).sessionSelection,undefined);assert(!h.calls.some(call=>call.method==='worker.request'));assert.deepEqual(h.calls.find(call=>call.method==='worker.restore').data,{conversationId:saved.id});pending.resolve({status:'connected',conversationId:saved.id,checkedAt:1});await h.flush();assert(footer(h).includes('WSL 已连接'));assert(h.text(h.find(node=>node.props?.className==='title-path')).includes(saved.name));assert.equal(agent(h).projectId,saved.projectId);const a=agentHarness({storage:h.storage,props:agent(h),override:(method,data,standard)=>method==='conversation.remember'?saved:standard(method,data)});await a.flush();assert.equal(a.textarea().props.value,'Keep the exact unsent ordinary-conversation draft');assert(![...h.calls,...a.calls].some(call=>['worker.connect','task.create','task.deployment.prepare','task.execute'].includes(call.method)||call.method==='agent.rpc'&&call.data.method==='turn/start'));a.unmount();h.unmount();});
for(const status of ['disconnected','unknown'])test('missing/unavailable ordinary-chat binding releases chat but cannot substitute a project or create compute: '+status,async()=>{const h=fixture({status});await h.flush();assert(footer(h).includes('WSL 未连接'));assert.equal(agent(h).sessionSelection.conversation.id,saved.id);assert.equal(agent(h).projectId,saved.projectId);assert(!h.calls.some(call=>call.method==='worker.request'||call.method==='worker.connect'));h.unmount();});
test('no-project saved chat stays unassigned after explicitly completed guide and verified health',async()=>{const conversation={...saved,projectId:null},h=fixture({conversation,status:'disconnected'});await h.flush();assert.equal(agent(h).projectId,'');h.connect();await h.flush();assert(footer(h).includes('WSL 未连接'));assert(!h.calls.some(call=>call.method==='worker.status'));await completeComputeGuide(h,true);assert(footer(h).includes('WSL 已连接'));assert.equal(agent(h).projectId,'');assert(!footer(h).includes(otherProject.name));assert.equal(h.openSettings().onOpenProjects,undefined);assert(h.calls.some(call=>call.method==='worker.status'));assert.equal(h.calls.filter(call=>call.method==='worker.connect').length,0);h.unmount();});
test('late ordinary-chat restoration cannot replace a newer explicitly completed guide health result',async()=>{const pending=deferred(),h=fixture({restore:()=>pending.promise});await h.flush();h.connect();await h.flush();await completeComputeGuide(h,true);assert(footer(h).includes('WSL 已连接'));pending.resolve({status:'unknown',conversationId:saved.id,checkedAt:1});await h.flush();assert(footer(h).includes('WSL 已连接'));assert.equal(agent(h).projectId,saved.projectId);assert(!h.calls.some(call=>call.method==='worker.connect'));h.unmount();});
test('guide worker event is observed once and completion still verifies actual health without direct connect',async()=>{let eventObserved=false;const h=fixture({restore:()=>({status:eventObserved?'connected':'disconnected',conversationId:saved.id,checkedAt:1})});await h.flush();h.connect();await h.flush();eventObserved=true;h.emit({method:'studio/workerConnected',params:{}});await h.flush();await completeComputeGuide(h,true);assert(footer(h).includes('WSL 已连接'));assert.equal(h.calls.filter(call=>call.method==='worker.restore').length,2);assert.equal(h.calls.filter(call=>call.method==='worker.status').length,1);assert(!h.calls.some(call=>call.method==='task.execute'||call.method==='worker.connect'));h.unmount();});

test('cancelling an ordinary-chat guide never starts compute or replaces project and unsent draft',async()=>{const h=fixture({status:'disconnected'});await h.flush();h.connect();await h.flush();await completeComputeGuide(h,false);assert(footer(h).includes('WSL 未连接'));assert.equal(agent(h).projectId,saved.projectId);const drafts=createComposerDrafts(()=>h.storage);drafts.activate(saved.provider,saved.threadId);assert.equal(drafts.text(),'Keep the exact unsent ordinary-conversation draft');assert(!h.calls.some(call=>['worker.connect','worker.status','task.create','task.execute'].includes(call.method)));h.unmount();});
test('selecting an unassigned saved chat clears the previous project and never picks a different cached project',async()=>{const storage=memoryStorage(),unassigned={...saved,id:'codex:unassigned',threadId:'unassigned',name:'Unassigned saved chat',projectId:null};storage.setItem('studio.conversation',saved.id);const h=appWorkerHarness({storage,override:(method,data,standard)=>{if(method==='conversation.list')return [saved,unassigned];if(method==='conversation.select')return data.id===saved.id?saved:unassigned;if(method==='worker.restore')return {status:data.conversationId===saved.id?'connected':'disconnected',conversationId:data.conversationId,checkedAt:1};if(method==='worker.request'&&data.target==='/api/projects')return [otherProject,project];return standard(method,data);}});await h.flush();assert.equal(agent(h).projectId,saved.projectId);h.find(node=>node.type==='button'&&node.props?.children?.[0]?.props?.children===unassigned.name).props.onClick();await h.flush();assert.equal(agent(h).projectId,'');assert.equal(agent(h).sessionSelection.conversation.id,unassigned.id);assert(!h.text(h.find(node=>node.props?.className==='title-path')).includes(otherProject.name));h.unmount();});
});

await __describe("app-legacy-authoring-binding", async () => {
const nodeTest = __node_test;
const test=(name,fn)=>nodeTest(name,{timeout:5000},fn);
const conversation={id:'codex:legacy',provider:'codex',threadId:'legacy',name:'Legacy NEP draft',projectId:'original-project',taskId:'legacy-task'},binding={distribution:'Fixture Ubuntu',root:'/fixture/source',port:9012};
function fixture({connected=false,bind}={}){let task={id:'legacy-task',provider:'codex',threadId:'legacy',name:'Legacy NEP draft',projectId:'original-project',workflowVersion:2,parameterRevision:1,workspaceChoice:'draft',parameters:{engine:'nep.train',generation:100},authoring:{projectId:'original-project',environmentId:'original-env',inputRoot:'/fixture/source/projects/original-project/inputs'},artifacts:[],steps:[]};const storage=memoryStorage();storage.setItem('studio.conversation',conversation.id);const drafts=createComposerDrafts(()=>storage);drafts.activate('codex','legacy');drafts.edit('Keep my exact unsubmitted NEP request');let h;h=appWorkerHarness({storage,override:async(method,data,standard)=>{if(method==='conversation.list')return [conversation];if(method==='conversation.select')return conversation;if(method==='task.list')return [task];if(method==='worker.status')return {status:connected?'connected':'disconnected',checkedAt:1};if(method==='worker.connect'){connected=true;h.emit({method:'studio/workerConnected',params:{}});return {};}if(method==='task.authoring.bindWorker'){if(bind)task=await bind(task);else task={...task,authoring:{...task.authoring,workerBinding:binding}};return task;}if(method==='worker.restore')return {status:task.authoring.workerBinding?'connected':'disconnected',taskId:data.taskId,checkedAt:1};if(method==='worker.request'&&data.target==='/api/projects')return [{id:'original-project',name:'Original project',policy:{gpus:[0]}}];return standard(method,data);}});h.setConnected=value=>{connected=value;};return h;}
const page=h=>h.find(node=>node.type==='./AgentTaskPage').props,agent=h=>h.find(node=>node.type==='./Agent').props,footer=h=>h.text(h.find(node=>node.props?.className==='statusbar'));
for(const connected of [false,true])test('one explicit legacy action binds the same draft, refreshes original project and resumes Agent without sending; initially connected '+connected,async()=>{const h=fixture({connected});await h.flush();assert.equal(page(h).worker,false);const nonce=agent(h).sessionSelection.nonce,action=page(h).onBindDraft('legacy-task');await h.flush();if(!connected){assert.equal(h.find(node=>node.type==='./ComputeConnectionGuide').props.taskId,'legacy-task');assert(!h.calls.some(call=>call.method==='task.authoring.bindWorker'));h.setConnected(true);await completeComputeGuide(h,true);}await action;await h.flush();assert.equal(page(h).worker,true);assert.equal(page(h).task.id,'legacy-task');assert.equal(page(h).task.parameterRevision,1);assert.equal(page(h).task.parameters.generation,100);assert.equal(agent(h).sessionSelection.conversation.id,conversation.id);assert.notEqual(agent(h).sessionSelection.nonce,nonce);assert.equal(agent(h).projectId,'original-project');assert.equal(h.calls.filter(call=>call.method==='worker.connect').length,0);assert.deepEqual(h.calls.find(call=>call.method==='task.authoring.bindWorker').data,{taskId:'legacy-task'});const a=agentHarness({storage:h.storage,props:agent(h),override:(method,data,standard)=>method==='conversation.remember'?conversation:standard(method,data)});await a.flush();assert.equal(a.textarea().props.value,'Keep my exact unsubmitted NEP request');assert(![...h.calls,...a.calls].some(call=>['task.create','task.execute','task.deployment.prepare'].includes(call.method)||call.method==='agent.rpc'&&call.data.method==='turn/start'));a.unmount();h.unmount();});
test('ordinary global connect never silently associates a legacy task',async()=>{const h=fixture();await h.flush();h.connect();await h.flush();h.setConnected(true);await completeComputeGuide(h,true);assert(!h.calls.some(call=>call.method==='task.authoring.bindWorker'||call.method==='worker.connect'));assert.equal(page(h).worker,false);assert.equal(page(h).task.authoring.workerBinding,undefined);h.unmount();});
test('binding rejection retains exact legacy task and unsent input, keeps compute unknown and performs no new attempt',async()=>{const h=fixture({bind:async()=>{throw Error('Original input root does not match this service');}});await h.flush();const action=page(h).onBindDraft('legacy-task');await h.flush();h.setConnected(true);await completeComputeGuide(h,true);await action;await h.flush();assert.equal(page(h).worker,false);assert.equal(page(h).task.id,'legacy-task');assert.equal(page(h).task.authoring.workerBinding,undefined);assert(footer(h).includes('WSL 未连接'));const drafts=createComposerDrafts(()=>h.storage);drafts.activate('codex','legacy');assert.equal(drafts.text(),'Keep my exact unsubmitted NEP request');assert(!h.calls.some(call=>call.method==='task.execute'));h.unmount();});
test('late bind result cannot refresh or reconnect Agent after user starts a different chat',async()=>{const pending=deferred(),h=fixture({connected:true,bind:()=>pending.promise});await h.flush();const oldTask=page(h).task,active=page(h).onBindDraft('legacy-task');await h.flush();h.find(node=>node.props?.['data-testid']==='new-conversation').props.onClick();await h.flush();const nonce=agent(h).sessionSelection.nonce;pending.resolve({...oldTask,authoring:{...oldTask.authoring,workerBinding:binding}});await active;await h.flush();assert.equal(agent(h).sessionSelection.nonce,nonce);assert.equal(agent(h).sessionSelection.new,true);h.unmount();});

test('cancelling explicit legacy binding guide preserves original draft and never binds or sends',async()=>{const h=fixture();await h.flush();const action=page(h).onBindDraft('legacy-task');await h.flush();assert.equal(h.find(node=>node.type==='./ComputeConnectionGuide').props.taskId,'legacy-task');await completeComputeGuide(h,false);await action;assert.equal(page(h).task.authoring.workerBinding,undefined);assert.equal(page(h).task.parameters.generation,100);const drafts=createComposerDrafts(()=>h.storage);drafts.activate('codex','legacy');assert.equal(drafts.text(),'Keep my exact unsubmitted NEP request');assert(!h.calls.some(call=>['worker.connect','task.authoring.bindWorker','task.create','task.execute','task.deployment.prepare'].includes(call.method)||call.method==='agent.rpc'));h.unmount();});
});

await __describe("app-local-resource-switch", async () => {
const test = __node_test;
const source=fs.readFileSync(new URL('../../frontend/app/App.tsx',import.meta.url),'utf8'),ast=ts.createSourceFile('App.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let node;function walk(current){if(ts.isFunctionDeclaration(current)&&current.name?.text==='connectSavedLocal')node=current;ts.forEachChild(current,walk);}walk(ast);assert(node);
const compiled=ts.transpileModule('export '+node.getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture({clearError,connected=true}={}){
 const calls=[],errors=[],module={exports:{}},computeResourceRef={current:{selectionId:'ssh-selection'}};
 const computeResources={status:async()=>({selectionId:'ssh-selection',kind:'ssh-connection'}),clear:async id=>{calls.push(['clear',id]);if(clearError)throw Error('inert conflict');return {selectionId:null,kind:null,status:'none'};}};
 new Function('module','exports','agentBusy','explicitConnection','conversationSelectionSeq','setComputeChooser','computeResources','computeResourceRef','mounted','acceptComputeResource','openComputeGuide','invoke','setSettings','settingsKnown','observeWorker','operationFailed','t',compiled)(module,module.exports,false,{current:null},{current:1},value=>calls.push(['chooser',value]),computeResources,computeResourceRef,{current:true},value=>{computeResourceRef.current=value;calls.push(['resource',value.selectionId]);},async(...args)=>{calls.push(['guide',...args]);return connected;},async method=>{calls.push(['invoke',method]);return {settings:{}};},()=>{}, {current:false},async()=>calls.push(['observe']),(operation,error)=>errors.push([operation,String(error)]),value=>value);
 return {run:()=>module.exports.connectSavedLocal({id:'wsl-profile',version:3}),calls,errors};
}
test('explicit local selection clears SSH routing before opening its connection guide',async()=>{const h=fixture();await h.run();assert.deepEqual(h.calls.filter(value=>['clear','guide'].includes(value[0])),[['clear','ssh-selection'],['guide',undefined,{id:'wsl-profile',version:3}]]);assert.equal(h.errors.length,0);});
test('a refused resource clear cannot start the local connection guide',async()=>{const h=fixture({clearError:true});await h.run();assert.equal(h.calls.some(value=>value[0]==='guide'),false);assert.deepEqual(h.errors,[['compute.profile-connect-wsl','Error: inert conflict']]);});
test('cancelling the local guide does not restore or close an existing SSH channel',async()=>{const h=fixture({connected:false});await h.run();assert.equal(h.calls.some(value=>value[0]==='observe'||value[0]==='invoke'),false);assert.deepEqual(h.calls.filter(value=>value[0]==='resource'),[['resource','ssh-selection'],['resource',null]]);});
});

await __describe("app-performance-feedback", async () => {
const test = __node_test;
const project={id:'fast-project',name:'Fast project',policy:{engines:['pydyn.md'],gpus:[0],environments:['env'],input_roots:['/fixture'],max_seconds:60,max_concurrent:1}};
const run={id:'fast-run',name:'Fast run',engine:'pydyn.md',project_id:project.id,environment_id:'env',status:'succeeded',gpu:0,max_seconds:60,directory:'/fixture/run',created_at:1,updated_at:1,parameters:{},validation:{},inputs:{},command:[]};
const jobs=h=>h.find(node=>node.type==='./JobsPage').props;
const refresh=h=>h.find(node=>node.type==='button'&&node.props?.['aria-label']==='刷新');
const reads=(h,path)=>h.calls.filter(call=>call.method==='worker.request'&&call.data.target===path);

test('local jobs publish before delayed environment and cluster reads finish',async()=>{
 const environment=deferred(),cluster=deferred(),h=appWorkerHarness({override:(method,data,standard)=>method==='worker.request'?data.target==='/api/projects'?[project]:data.target==='/api/runs'?[run]:data.target==='/api/environments'?environment.promise:data.target==='/api/cluster-runs'?cluster.promise:standard(method,data):standard(method,data)});
 try{await h.flush();assert.equal(reads(h,'/api/environments').length,1);assert.equal(reads(h,'/api/cluster-runs').length,1);assert.deepEqual(jobs(h).local,[run]);assert.deepEqual(jobs(h).cluster,[]);assert.equal(jobs(h).observations.local.loaded,true);assert.equal(jobs(h).observations.cluster.loaded,false);environment.resolve([{id:'env',name:'Late environment',executables:{python:'/fixture/python'}}]);await h.flush();assert.deepEqual(jobs(h).local,[run]);assert.equal(jobs(h).observations.cluster.loaded,false);cluster.resolve([]);await h.flush();assert.equal(jobs(h).observations.cluster.loaded,true);}finally{h.unmount();}
});

test('same-tick manual refresh shares one request set and reports partial completion accurately',async()=>{
 let delayed=false;const environment=deferred(),h=appWorkerHarness({override:(method,data,standard)=>delayed&&method==='worker.request'&&data.target==='/api/environments'?environment.promise:standard(method,data)});
 try{await h.flush();delayed=true;const before=h.calls.length,click=refresh(h).props.onClick;click();click();await h.flush();const requested=h.calls.slice(before).filter(call=>call.method==='worker.request');assert.equal(requested.length,4);assert.equal(new Set(requested.map(call=>call.data.target)).size,4);assert.match(h.text(h.find(node=>node.props?.['data-testid']==='manual-refresh-feedback')),/正在同步记录/);environment.reject(Error('Synthetic unavailable metadata'));await h.flush();assert.match(h.text(h.find(node=>node.props?.['data-testid']==='manual-refresh-feedback')),/部分记录未刷新/);assert.equal(refresh(h).props.disabled,false);}finally{h.unmount();}
});

test('ordinary panel navigation keeps metadata cached while job observations continue',async()=>{
 const h=appWorkerHarness();try{await h.flush();const metadata=[reads(h,'/api/projects').length,reads(h,'/api/environments').length],local=reads(h,'/api/runs').length,cluster=reads(h,'/api/cluster-runs').length;
  h.find(node=>node.type==='button'&&h.text(node)==='查看工具关系').props.onClick();await h.flush();h.find(node=>node.type==='button'&&node.props?.['data-testid']==='navigate-runs').props.onClick();await h.flush();h.find(node=>node.type==='./Agent').props.onOpenCluster();await h.flush();
  assert.deepEqual([reads(h,'/api/projects').length,reads(h,'/api/environments').length],metadata);assert(reads(h,'/api/runs').length>=local+3);assert(reads(h,'/api/cluster-runs').length>=cluster+3);const before=reads(h,'/api/environments').length;refresh(h).props.onClick();await h.flush();assert.equal(reads(h,'/api/environments').length,before+1);
 }finally{h.unmount();}
});

test('late reads from an invalidated worker source cannot publish into its replacement',async()=>{
 let source='initial';
 const oldRuns=deferred(),replacementRun={...run,id:'replacement-run',name:'Replacement service run',directory:'/replacement/run'};
 const h=appWorkerHarness({override:(method,data,standard)=>method==='worker.request'&&data.target==='/api/runs'?(source==='old-refresh'?oldRuns.promise:source==='replacement'?[replacementRun]:[]):standard(method,data)});
 try{
  await h.flush();
  const before=reads(h,'/api/runs').length;
  source='old-refresh';refresh(h).props.onClick();await h.flush();
  assert.equal(reads(h,'/api/runs').length,before+1);
  source='replacement';
  const settings=h.openSettings();settings.onChange({...settings.settings,distribution:'Replacement source'});await h.flush();
  h.emit({method:'studio/workerConnected',params:{}});await h.flush();
  assert.deepEqual(jobs(h).local,[replacementRun]);
  oldRuns.resolve([run]);await h.flush();
  assert.deepEqual(jobs(h).local,[replacementRun]);
  assert.throws(()=>h.find(node=>node.props?.['data-testid']==='manual-refresh-feedback'));
 }finally{h.unmount();}
});

test('input save dispatches once and a late save cannot clear edits made while saving',async()=>{
 const gate=deferred(),h=appWorkerHarness({override:(method,data,standard)=>method==='file.open'?{id:'draft',name:'draft.py',path:'C:/fixture/draft.py',content:'initial'}:method==='file.save'?gate.promise:standard(method,data)});
 try{await h.flush();h.find(node=>node.type==='button'&&node.props?.['aria-label']==='打开源码').props.onClick();await h.flush();const editor=()=>h.find(node=>node.type==='CodeEditor');editor().props.onChange('first edit');await h.flush();const save=h.find(node=>node.type==='button'&&h.text(node)==='另存到 Windows').props.onClick;save();save();await h.flush();assert.equal(h.calls.filter(call=>call.method==='file.save').length,1);assert(h.find(node=>node.props?.label==='正在保存输入文件…').props.busy);editor().props.onChange('newer edit');await h.flush();gate.resolve({id:'saved-file',name:'draft.py',path:'C:/fixture/saved.py'});await h.flush();assert.equal(editor().props.value,'newer edit');assert.equal(h.find(node=>node.type==='input'&&node.props?.['aria-label']==='文件路径').props.value,'draft.py');assert.match(h.text(h.find(node=>node.props?.className==='editor-path')),/C:\/fixture\/draft\.py.*未保存/);assert.equal(h.find(node=>node.props?.label==='正在保存输入文件…').props.busy,false);
 }finally{h.unmount();}
});
});

await __describe("app-startup-recovery", async () => {
const test = __node_test;
const conversation={id:'codex:saved',provider:'codex',threadId:'saved',name:'Saved workflow',taskId:'flow',projectId:'project-kept'},other={id:'kimi:other',provider:'kimi',threadId:'other',name:'Other workflow',taskId:'other-flow'},task={id:'flow',provider:'codex',threadId:'saved',name:'310 K workflow',parameterRevision:10,parameters:{temperature:310},steps:[],artifacts:[],deployment:{workerBinding:{distribution:'Fixture Ubuntu',root:'/fixture/existing'}}};
function fixture(override){const storage=memoryStorage();storage.setItem('studio.conversation',conversation.id);return appWorkerHarness({storage,override:(method,data,standard)=>{if(method==='conversation.list')return [conversation,other];if(method==='conversation.select')return data.id===conversation.id?conversation:other;if(method==='task.list')return [task];return override?override(method,data,standard):standard(method,data);}});}
const reads=h=>h.calls.filter(call=>['worker.request','workspace.list','task.deployment.context','task.linkRun'].includes(call.method)),agent=h=>h.find(node=>node.type==='./Agent').props,footer=h=>h.text(h.find(node=>node.props?.className==='statusbar'));
const held=(h,method,data)=>{const calls=h.calls.filter(call=>call.method===method);assert.equal(calls.length,1,'deferred '+method+' must be actually invoked');if(data!==undefined)assert.deepEqual(calls[0].data,data);};
test('saved workflow waits for persisted settings and existing-service restoration before releasing Agent/worker-dependent reads',async()=>{
 const state=deferred(),restore=deferred(),h=fixture((method,data,standard)=>method==='state'?state.promise:method==='worker.restore'?restore.promise:standard(method,data));await h.flush();held(h,'state');assert.deepEqual(reads(h),[]);assert(!h.calls.some(call=>call.method==='worker.restore'));assert(!h.calls.some(call=>call.method==='conversation.select'));assert.equal(agent(h).sessionSelection,undefined);
 h.emit({method:'studio/conversationUpdated',params:{conversation}});h.emit({method:'studio/computeSetup',params:{status:'ready'}});await h.flush();assert.deepEqual(reads(h),[]);
 state.resolve({settings:h.settings});await h.flush();held(h,'worker.restore',{taskId:'flow'});assert.deepEqual(reads(h),[]);assert.equal(agent(h).sessionSelection,undefined);assert.equal(h.find(node=>node.type==='./AgentTaskPage').props.worker,false);
 restore.resolve({status:'connected',taskId:'flow',checkedAt:1});await h.flush();assert(footer(h).includes('WSL 已连接'));assert.equal(agent(h).sessionSelection.conversation.id,conversation.id);assert(reads(h).some(call=>call.data.target==='/api/runs'));assert.equal(agent(h).projectId,'project-kept');assert.equal(h.find(node=>node.type==='./AgentTaskPage').props.task.parameters.temperature,310);assert(!h.calls.some(call=>['worker.connect','task.deployment.open','task.execute','task.deployment.prepare'].includes(call.method)));h.unmount();
});
for(const status of ['disconnected','unknown'])test('unavailable saved service remains '+status+' and releases ordinary chat without automatic bootstrap',async()=>{const h=fixture((method,data,standard)=>method==='worker.restore'?{status,taskId:data.taskId,checkedAt:1}:standard(method,data));await h.flush();held(h,'worker.restore',{taskId:'flow'});assert.deepEqual(reads(h),[]);assert(footer(h).includes('WSL 未连接'));assert.equal(agent(h).sessionSelection.conversation.id,conversation.id);assert.equal(h.find(node=>node.type==='./AgentTaskPage').props.worker,false);assert(!h.calls.some(call=>['worker.connect','task.deployment.open','task.execute'].includes(call.method)));h.unmount();});
for(const mode of ['settings','selection','unmount'])test('late saved binding success cannot publish into newer '+mode,async()=>{
 const pending=deferred(),h=fixture((method,data,standard)=>method==='worker.restore'&&data.taskId==='flow'?pending.promise:standard(method,data));await h.flush();held(h,'worker.restore',{taskId:'flow'});assert.deepEqual(reads(h),[]);if(mode==='settings'){const props=h.openSettings();props.onChange({...props.settings,workerPort:8768});await h.flush();}if(mode==='selection'){h.find(node=>node.type==='button'&&node.props?.children?.[0]?.props?.children===other.name).props.onClick();await h.flush();}if(mode==='unmount')h.unmount();const before=reads(h).length;pending.resolve({status:'connected',taskId:'flow',checkedAt:1});await h.flush();assert.equal(reads(h).length,before);if(mode==='settings')assert(footer(h).includes('WSL 未连接'));if(mode==='selection')assert.equal(agent(h).sessionSelection.conversation.id,other.id);h.unmount();
});
test('state failure never treats default guessed settings as permission to attach a saved service',async()=>{const h=fixture((method,data,standard)=>{if(method==='state')throw Error('Saved settings unavailable');return standard(method,data);});await h.flush();assert.deepEqual(reads(h),[]);assert(!h.calls.some(call=>call.method==='worker.restore'));assert.equal(agent(h).sessionSelection.conversation.id,conversation.id);assert(footer(h).includes('WSL 未连接'));h.unmount();});
test('workerConnected event alone cannot enable dependent routes while actual current health remains unresolved',async()=>{const health=deferred();const h=appWorkerHarness({override:(method,data,standard)=>method==='worker.status'?health.promise:standard(method,data)});await h.flush();assert.deepEqual(h.calls.filter(call=>call.method==='worker.restore').map(call=>call.data),[{scope:'global'}]);assert(!h.calls.some(call=>call.method==='worker.status'));const before=reads(h).length;h.emit({method:'studio/workerConnected',params:{}});h.emit({method:'studio/computeSetup',params:{status:'ready'}});await h.flush();assert.equal(reads(h).length,before);assert(footer(h).includes('WSL 未连接'));held(h,'worker.status');health.resolve({status:'unknown',checkedAt:2});await h.flush();assert(footer(h).includes('WSL 未连接'));assert.equal(reads(h).length,before);assert.equal(h.calls.filter(call=>call.method==='worker.status').length,1);assert(!h.calls.some(call=>['worker.connect','task.create','task.deployment.prepare','task.execute'].includes(call.method)||call.method==='agent.rpc'&&call.data.method==='turn/start'));h.unmount();});
test('page navigation during saved-service restore preserves the selected conversation and finishes its connection without forcing navigation back',async()=>{
 const pending=deferred(),savedRun={id:'saved-run',name:'Run from original service',project_id:'project-kept',status:'succeeded'};
 const h=fixture((method,data,standard)=>method==='worker.restore'?pending.promise:method==='worker.request'&&data.target==='/api/runs'?[savedRun]:standard(method,data));
 try{
  await h.flush();held(h,'worker.restore',{taskId:'flow'});assert.deepEqual(reads(h),[]);
  h.find(node=>node.props?.['data-testid']==='navigate-runs').props.onClick();await h.flush();
  assert.deepEqual(reads(h),[]);
  pending.resolve({status:'connected',taskId:'flow',checkedAt:1});await h.flush();
  assert(footer(h).includes('WSL 已连接'));
  assert.equal(agent(h).sessionSelection.conversation.id,conversation.id);
  assert.equal(agent(h).projectId,conversation.projectId);
  const jobs=h.find(node=>node.type==='./JobsPage');
  assert.equal(jobs.props.worker,true);
  assert.deepEqual(jobs.props.local,[savedRun]);
  assert(h.find(node=>node.type==='div'&&node.props?.hidden===false&&node.props?.children?.props?.children?.type==='./JobsPage'));
  assert(reads(h).some(call=>call.data.target==='/api/runs'));
  held(h,'worker.restore',{taskId:'flow'});
  assert(!h.calls.some(call=>call.method==='worker.connect'));
 }finally{h.unmount();}
});
});

await __describe("app-tool-workflow-navigation", async () => {
const test = __node_test;
// Actual App + conversation/workflow navigation hooks and typed client; controlled transport.





const defer=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const original={id:'codex:original',provider:'codex',threadId:'original',name:'CPU reference flow',projectId:'workspace',taskId:'original-task',updatedAt:1},ordinary={id:'codex:ordinary',provider:'codex',threadId:'ordinary',name:'Ordinary chat',projectId:null,taskId:null,updatedAt:1};
const task={id:original.taskId,provider:'codex',threadId:'original',name:'CPU reference flow',workflowVersion:2,projectId:'workspace',parameters:{},steps:[],artifacts:[],workspaceChoice:'workspace',workspace:{id:'workspace',root:'/worker/projects/workspace/inputs',workerBinding:{distribution:'Fixture',root:'/worker',port:8888}}};
const binding={schema_version:1,workflow_id:'workflow',execution_id:'execution',step_id:'first',snapshot_sha256:'a'.repeat(64),group_id:'group',group_version:'b'.repeat(64),configuration_id:'configuration',execution_skill_id:'skill',execution_skill_sha256:'c'.repeat(64)};
const run={id:'bound-run',name:'First step',engine:'installation.check',status:'draft',project_id:'compute',environment_id:'env',directory:'/worker/owned-step',inputs:{'run.py':'/worker/private/run.py'},command:['/python','run.py'],validation:{status:'not_run'},gpu:0,max_seconds:30,created_at:1,updated_at:1,studio_workflow_binding:binding};
const location={task_id:task.id,provider:'codex',thread_id:'original',conversation_id:original.id,workspace_id:'workspace',workflow_id:'workflow',execution_id:'execution',step_id:'first',run_id:run.id};
function fixture({locate=()=>location,select=value=>value,legacy=false}={}){
 const storage=memoryStorage();storage.setItem('studio.conversation',ordinary.id);storage.setItem('studio.section','home');const record=legacy?{...run,id:'legacy-run',engine:'pydyn.md',studio_workflow_binding:undefined}:run;
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{if(method==='conversation.list')return [original,ordinary];if(method==='task.list')return [task];if(method==='conversation.select')return data.id===original.id?select(original):ordinary;if(method==='tools.workflows.locateRun'){assert.equal(data.run_id,record.id);return locate();}if(method==='worker.request'&&data.target==='/api/run/status')return record;if(method==='worker.request'&&data.target==='/api/runs')return [record];return standard(method,data);}});
 return {...h,record,clickJob:()=>h.find(node=>node.type==='./JobsPage').props.onOpen({location:'local',run:record})};
}
const privileged=h=>h.calls.filter(call=>call.method==='worker.request'&&/\/api\/run\/(?:submit|validate|revise|resume)|\/api\/runs\/prepare/.test(call.data.target)||call.method.startsWith('tools.workflows.')&&!['tools.workflows.locateRun'].includes(call.method));

test('actual Jobs opens bound run details while preserving the current conversation and project',async()=>{
 const h=fixture();await h.flush();h.clickJob();await h.flush();const page=h.find(node=>node.type==='./RunReview');assert.equal(page.props.run.id,run.id);assert.equal(h.storage.getItem('studio.section'),'task:'+run.id);assert.equal(h.storage.getItem('studio.conversation'),ordinary.id);assert(!h.calls.some(call=>call.method==='tools.workflows.locateRun'||call.method==='conversation.select'&&call.data.id===original.id));assert.deepEqual(privileged(h),[]);h.unmount();
});

test('explicit associated workflow action during an Agent reply waits for acknowledgement and publishes exact step focus',async()=>{
 const ack=defer(),h=fixture({select:()=>ack.promise});await h.flush();h.clickJob();await h.flush();
 h.find(node=>node.type==='./Agent').props.onBusyChange(true);await h.flush();
 h.find(node=>node.type==='./RunReview').props.onOpenWorkflow(run.id);await h.flush();assert.equal(h.storage.getItem('studio.section'),'task:'+run.id);assert.equal(h.calls.filter(call=>call.method==='tools.workflows.locateRun').length,1);
 assert.equal(h.storage.getItem('studio.conversation'),ordinary.id);
 assert.equal(h.calls.filter(call=>call.method==='conversation.select'&&call.data.id===original.id).length,1);
 ack.resolve(original);await h.flush();const page=h.find(node=>node.type==='./AgentTaskPage'&&node.props.task.id===task.id);assert.deepEqual({...page.props.toolWorkflowFocus,nonce:'fresh'},{task_id:task.id,execution_id:'execution',step_id:'first',nonce:'fresh'});assert.equal(h.storage.getItem('studio.section'),'agent-task:'+task.id);assert.deepEqual(privileged(h),[]);h.unmount();
});

test('legacy jobs still open the original review route without querying tool-workflow ownership',async()=>{
 const h=fixture({legacy:true});await h.flush();h.clickJob();await h.flush();assert.equal(h.find(node=>node.type==='./RunReview').props.run.id,h.record.id);assert.equal(h.storage.getItem('studio.section'),'task:'+h.record.id);assert(!h.calls.some(call=>call.method==='tools.workflows.locateRun'));assert.deepEqual(privileged(h),[]);h.unmount();
});

test('late task metadata cannot change the actual App Review draft scope or lose an edit',async()=>{
 const pendingTasks=defer(),storage=memoryStorage();storage.setItem('studio.conversation',original.id);const record={...run,id:'legacy-late-task',engine:'pydyn.md',studio_workflow_binding:undefined};
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{if(method==='task.list')return pendingTasks.promise;if(method==='conversation.list')return [original];if(method==='conversation.select')return original;if(method==='worker.request'&&['/api/run/status','/api/runs'].includes(data.target))return data.target==='/api/runs'?[record]:record;return standard(method,data);}});
 try{await h.flush();h.find(node=>node.type==='./JobsPage').props.onOpen({location:'local',run:record});await h.flush();const before=h.find(node=>node.type==='./RunReview').props;assert.deepEqual(JSON.parse(before.draftScope),['task-source',original.provider,original.id,original.taskId]);const draft=new RunReviewDraft(before.draftScope,before.run,storage);draft.stage({name:'Edit before task list returns'});
 pendingTasks.resolve([task]);await h.flush();const after=h.find(node=>node.type==='./RunReview').props;assert.equal(after.draftScope,before.draftScope);assert.equal(new RunReviewDraft(after.draftScope,after.run,storage).values.name,'Edit before task list returns');assert.deepEqual(privileged(h),[]);
 }finally{h.unmount();}
});
});

await __describe("button-cleanup", async () => {
const test = __node_test;
const conversation = _imp_0_conversation;
const source=fs.readFileSync(new URL("../../frontend/features/workflows/AgentTaskPage.tsx",import.meta.url),'utf8'),ast=ts.createSourceFile('AgentTaskPage.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),nodes=[];function walk(n){nodes.push(n);ts.forEachChild(n,walk);}walk(ast);const detail=nodes.find(n=>ts.isJsxElement(n)&&n.openingElement.attributes.properties.some(p=>p.name?.text==='className'&&p.initializer?.text==='consumer-stage-entry'));let holder=detail;while(holder&&!ts.isJsxExpression(holder))holder=holder.parent;const expression=holder.expression;const code=ts.transpileModule('return ('+expression.getText(ast)+')',{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText;
const loadShared=frontendComponentLoader();
const consumerSetup=ts.transpileModule(['consumerStageEditable','retainedConsumer'].map(name=>'const '+name+'='+nodes.find(node=>ts.isVariableDeclaration(node)&&node.name.getText(ast)===name).initializer.getText(ast)+';').join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function consumer(task,importAsset,stageDrafts=[]){return renderToStaticMarkup(new Function('React','task','stageDrafts','importAsset','t','getLanguage','Button','Disclosure','ConsumerArtifactPicker','ConsumerStageEditor','compositionUnsaved','busy','saving','saveError','state','worker','localStorage','consumerArtifactApi','consumerStageApi','onRefresh','onError',consumerSetup+code)(React,task,stageDrafts,importAsset,x=>x,()=>'zh-CN',loadShared('frontend/ui/Button.tsx').default,loadShared('frontend/ui/Disclosure.tsx').default,()=>React.createElement('button',null,'List closed producer'),()=>React.createElement('button',null,'Inspect closed consumer'),false,false,false,false,{locked:false},true,{getItem:()=>null},{},{},()=>{},()=>{}));}
test('public workflows keep one generic input import without impossible closed-private consumer forms',()=>{const task={id:'public',workflowVersion:2,parameters:{engine:'pygas.build'}};const html=consumer(task,async()=>{});assert.doesNotMatch(html,/List closed producer|Inspect closed consumer|导入消费端势模型/);assert.equal((html.match(/<button/g)||[]).length,1);assert.match(html,/补充输入文件/);assert.equal(consumer(task,undefined),'');const recovery=consumer(task,undefined,['bias.validate']);assert.match(recovery,/Inspect closed consumer/);assert.doesNotMatch(recovery,/List closed producer/);const supported=consumer({...task,customCv:{id:'private'}},async()=>{});assert.match(supported,/List closed producer/);assert.match(supported,/Inspect closed consumer/);assert.match(supported,/导入消费端势模型或验证历史/);});
for(const width of[1800,600])test('App forwards actual visible workflow identity, preserving shortcuts on other pages at width '+width,async()=>{const storage=memoryStorage(),bound={...conversation('codex','cleanup-app'),taskId:'task1'},task={id:'task1',name:'Owned',provider:'codex',threadId:'cleanup-app',parameters:{},steps:[],artifacts:[]};storage.setItem('studio.conversation',bound.id);storage.setItem('studio.section','agent-task:task1');const h=appWorkerHarness({width,storage,override:(m,d,standard)=>m==='conversation.list'?[bound]:m==='conversation.select'?bound:m==='task.list'?[task]:standard(m,d)});await h.flush();const agent=()=>h.find(n=>n.type==='./Agent');assert.equal(agent().props.visibleWorkflowId,'task1');if(width===600){h.find(n=>n.props?.['data-testid']==='show-agent').props.onClick();await h.flush();assert.equal(agent().props.visibleWorkflowId,null);}h.find(n=>n.props?.['data-testid']==='navigate-runs').props.onClick();await h.flush();assert.equal(agent().props.visibleWorkflowId,null);h.find(n=>n.props?.['aria-label']==='关闭');assert.throws(()=>h.find(n=>n.props?.className==='tab-close'),/not found/);h.unmount();});

test('the toolbar shows the selected conversation and global navigation without project selection',async()=>{
 const h=appWorkerHarness();await h.flush();
 assert.throws(()=>h.find(n=>n.props?.['data-testid']==='open-project-selector'),/not found/);
 h.find(n=>n.props?.['data-testid']==='navigate-home');h.find(n=>n.type==='./Agent'&&typeof n.props.onCollapse==='function');h.unmount();
});

test('maximize-or-restore accessible control keeps the existing native maximize action',async()=>{
 const h=appWorkerHarness();await h.flush();const control=h.find(n=>n.type==='button'&&n.props?.['aria-label']==='最大化或还原');
 const tooltip=h.find(n=>n.type==='./Tooltip'&&n.props?.children===control);
 assert.equal(tooltip.props.content,'最大化或还原');control.props.onClick();await h.flush();
 assert(h.calls.some(c=>c.method==='window'&&c.data.action==='maximize'));h.unmount();
});
});

await __describe("workspace-presentation", async () => {
const test = __node_test;
const task={workspaceChoice:'draft',authoring:{workspacePending:false,inputRoot:'/saved',imports:[{status:'passed',path:'/saved/input',sha256:'a'.repeat(64)}],pendingInputs:[]}};
test('settled facts retain compound unresolved questions',()=>{const value={...task,missingFields:['选择工作区；源文件尚未保存']};const before=JSON.stringify(value);assert.deepEqual(facts(value),{settled:true,label:'已选择：草稿目录',imported:1,pending:0});assert.equal(JSON.stringify(value),before);});
test('partial choice persistence never displays settled success',()=>{for(const authoring of [undefined,{workspacePending:true,inputRoot:'/saved'},{workspacePending:false},{workspacePending:false,inputRoot:''}])assert.equal(facts({workspaceChoice:'draft',authoring}).settled,false);});
test('workspace choice needs saved identity',()=>{assert.equal(facts({...task,workspaceChoice:'workspace'}).settled,false);assert.equal(facts({...task,workspaceChoice:'workspace',workspace:{id:'saved'}}).settled,true);assert.equal(facts({...task,workspaceChoice:'pending'}).settled,false);});
test('complete import receipts only; pending stays visible',()=>{assert.equal(facts({...task,authoring:{...task.authoring,imports:[{status:'failed'},{status:'passed',path:'x'}],pendingInputs:['x']}}).imported,0);assert.equal(facts({...task,authoring:{...task.authoring,pendingInputs:['x']}}).pending,1);});
test('renderer retains original requirements and choice-only actions',()=>{const page=readFileSync(new URL("../../frontend/features/workflows/AgentTaskPage.tsx",import.meta.url),'utf8'),panel=readFileSync(new URL("../../frontend/features/workflows/WorkspacePanel.tsx",import.meta.url),'utf8');assert.match(page,/Agent 记录的待确认事项/);assert.match(page,/requirements.map/);assert.match(page,/const missing=workflowMissing/);assert.doesNotMatch(panel,/turn\/start|autoSend|continuation|onContinue/);assert.match(panel,/workspace-saved-choice/);});
});

await __describe("ui-font", async () => {
const test = __node_test;
for(const [b,m,s,v]of [[12,18,1,18],[12,18,24/13,288/13],[13,18,1,18],[24,18,1,24],[12,11,12/13,144/13]])test('final pixel font '+[b,m,s],()=>assert.equal(pixelFontSize(b,m,s),v));
test('nonfinite settings never create NaN',()=>assert.equal(pixelFontSize(NaN,Infinity,-1),13));
});
