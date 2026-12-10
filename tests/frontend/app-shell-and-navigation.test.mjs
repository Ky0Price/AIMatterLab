import {frontendComponentLoader} from '../helpers/frontend-component-loader.mjs';
import __node_test, {describe as __describe} from 'node:test';
import assert from "node:assert/strict";
import {appWorkerHarness} from "../helpers/app-worker-hooks.mjs";
import {agentHarness, memoryStorage, deferred, conversation as _imp_0_conversation} from "../helpers/agent-hooks.mjs";
import {createComposerDrafts} from "../../frontend/features/conversations/composer-drafts.mjs";
import fs, {readFileSync} from "node:fs";
import ts from "typescript";
import {RunReviewDraft} from "../../frontend/features/runs/run-review-draft.mjs";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {workspacePresentation as facts} from "../../frontend/features/workflows/workspace-presentation.mjs";
import {pixelFontSize} from "../../frontend/ui/ui-font.mjs";

const sshSourceId='a'.repeat(64),sshBinding={kind:'ssh',version:2,profileId:'original-ssh',profileVersion:3,
 hostIdentity:{hostname:'fixture',uid:1000,machineId:'fixture'},root:'/fixture/original',runtime:'/fixture/original/runtime',runtimeId:'a'.repeat(20)};
const available=scope=>({status:'connected',sourceKind:'ssh',serviceVersion:'current',sourceId:sshSourceId,
 profileId:sshBinding.profileId,profileVersion:sshBinding.profileVersion,checkedAt:1,...scope});
const forbiddenRecovery=call=>['worker.connect','task.authoring.bindWorker','task.edit','task.create','task.deployment.prepare','task.execute','task.linkRun',
 'settings','sharedTerminal.open','sharedTerminal.owner','sharedTerminal.close','compute.resource.activate','compute.resource.clear',
 'compute.sshConnection.open','compute.sshConnection.close','compute.sshService.connect','compute.sshService.disconnect',
 'compute.managed.publish','compute.managed.configureService','compute.managed.useForWorkflow'].includes(call.method)||
 call.method.startsWith('compute.connection.')||call.method.startsWith('ssh.auth.')||call.method==='worker.request'&&call.data.method==='POST'||
 call.method==='agent.rpc'&&call.data.method==='turn/start';

await __describe('app-conversation-worker-recovery', async () => {
 const test=(name,fn)=>__node_test(name,{timeout:5000},fn);
 const saved={id:'codex:ordinary',provider:'codex',threadId:'ordinary',name:'Saved planning preview',projectId:'saved-project',taskId:null};
 const project={id:'saved-project',name:'Saved compute project',policy:{engines:[],gpus:[0]}},otherProject={...project,id:'first-other-project',name:'Other compute project'};
 const draftText='Keep the exact unsent ordinary-conversation draft';
 const agent=h=>h.find(node=>node.type==='./Agent').props;
 const title=h=>h.text(h.find(node=>node.props?.className==='title-path'));
 const restoreCalls=h=>h.calls.filter(call=>call.method==='worker.restore').map(call=>call.data);
 function fixture(t,{conversation=saved,status='connected',restore}={}){
  const storage=memoryStorage();storage.setItem('studio.conversation',conversation.id);
  const drafts=createComposerDrafts(()=>storage);drafts.activate(conversation.provider,conversation.threadId);drafts.edit(draftText);
  const h=appWorkerHarness({storage,override:(method,data,standard)=>{
   if(method==='conversation.list')return [conversation];if(method==='conversation.select')return conversation;
   if(method==='worker.restore')return restore?restore(data):status==='connected'?available(data):{status,...data,checkedAt:1};
   if(method==='worker.request'&&data.target==='/api/projects')return [otherProject,project];
   return standard(method,data);
  }});
  t.after(h.unmount);return h;
 }
 test('saved ordinary chat observes its trusted SSH service before resume, retaining project and exact unsent draft',async t=>{
  const pending=deferred(),h=fixture(t,{restore:()=>pending.promise});
  await h.flush();assert.equal(agent(h).sessionSelection,undefined);assert(!h.calls.some(call=>call.method==='worker.request'));
  assert.deepEqual(restoreCalls(h),[{conversationId:saved.id}]);
  pending.resolve(available({conversationId:saved.id}));await h.flush();
  assert.equal(agent(h).computeConnected,true);assert(title(h).includes(saved.name));assert.equal(agent(h).projectId,saved.projectId);
  const a=agentHarness({storage:h.storage,props:agent(h),override:(method,data,standard)=>method==='conversation.remember'?saved:standard(method,data)});
  t.after(a.unmount);await a.flush();assert.equal(a.textarea().props.value,draftText);
  assert.deepEqual([...h.calls,...a.calls].filter(forbiddenRecovery),[]);
 });
 for(const status of ['disconnected','unknown'])test('unavailable ordinary-chat binding releases chat but never substitutes a project: '+status,async t=>{
  const h=fixture(t,{status});await h.flush();
  assert.equal(agent(h).computeConnected,false);assert.equal(agent(h).sessionSelection.conversation.id,saved.id);assert.equal(agent(h).projectId,saved.projectId);
  assert.deepEqual(h.calls.filter(call=>call.method==='worker.request'||forbiddenRecovery(call)),[]);
 });
 test('an observed SSH service does not auto-assign an unbound chat; explicit use does not auto-assign a project',async t=>{
  const conversation={...saved,projectId:null};
  const reference={connectionId:'existing-login',profileId:sshBinding.profileId,profileVersion:sshBinding.profileVersion};
  const resource={...reference,kind:'ssh-connection',schemaVersion:2,status:'selected',alive:true,authentication:'verified',workflowReady:true,
   capabilities:{terminal:{status:'closed'},service:{status:'connected'}}};
  let attached=false;
  const storage=memoryStorage();storage.setItem('studio.conversation',conversation.id);
  const h=appWorkerHarness({storage,override:(method,data,standard)=>{
   if(method==='conversation.list')return [conversation];if(method==='conversation.select')return conversation;
   if(method==='worker.restore')return {status:'disconnected',reason:'project_missing',...data};
   if(method==='worker.status')return available(reference);
   if(method==='compute.resource.status'&&attached)return resource;
   if(method==='compute.managed.useForWorkflow'){assert.deepEqual(data,reference);attached=true;return {...reference,status:'connected',workflowReady:true};}
   if(method==='worker.request'&&data.target==='/api/projects')return [otherProject];
   return standard(method,data);
  }});
  t.after(h.unmount);await h.flush();assert.equal(agent(h).computeConnected,false);assert.equal(agent(h).projectId,'');
  assert.deepEqual(restoreCalls(h),[{conversationId:saved.id}]);assert.deepEqual(h.calls.filter(forbiddenRecovery),[]);
  const before=h.calls.length;await h.find(node=>node.props?.['data-testid']==='navigate-compute-resources').props.onClick();await h.flush();
  const resourceConsole=h.find(node=>node.type==='./ComputeResourceConsole').props;
  await resourceConsole.onUseForWorkflow(reference);await h.flush();assert.equal(agent(h).computeConnected,true);assert.equal(agent(h).projectId,'');assert(!title(h).includes(otherProject.name));
  assert.deepEqual(h.calls.filter(forbiddenRecovery),[{method:'compute.managed.useForWorkflow',data:reference}]);
  assert.equal(h.calls.slice(before).filter(call=>call.method==='compute.managed.useForWorkflow').length,1);
 });
 test('late ordinary-chat SSH observation cannot replace a newer healthy receipt or change the original project',async t=>{
  const pending=deferred();let count=0;
  const h=fixture(t,{restore:data=>++count===1?pending.promise:available(data)});
  await h.flush();assert.equal(agent(h).computeConnected,false);assert.deepEqual(restoreCalls(h),[{conversationId:saved.id}]);
  h.emit({method:'studio/workerConnected',params:{sourceKind:'ssh'}});await h.flush();
  assert.equal(agent(h).computeConnected,true);assert.deepEqual(restoreCalls(h),[{conversationId:saved.id},{conversationId:saved.id}]);
  const reads=h.calls.filter(c=>c.method==='worker.request');assert(reads.some(c=>c.data.target==='/api/projects'));
  pending.resolve({status:'unknown',conversationId:saved.id,checkedAt:1});await h.flush();
  assert.equal(agent(h).computeConnected,true);assert.equal(agent(h).projectId,saved.projectId);
  assert.deepEqual(h.calls.filter(c=>c.method==='worker.request'),reads);assert.deepEqual(h.calls.filter(forbiddenRecovery),[]);
 });
 test('closing SSH connection review leaves the original project and exact unsent draft without starting compute',async t=>{
  const h=fixture(t,{status:'disconnected'});await h.flush();
  await agent(h).onReviewWorker();await h.flush();h.find(node=>node.type==='./ComputeConnectionChooser').props.onClose();await h.flush();
  assert.equal(agent(h).computeConnected,false);assert.equal(agent(h).projectId,saved.projectId);
  const drafts=createComposerDrafts(()=>h.storage);drafts.activate(saved.provider,saved.threadId);assert.equal(drafts.text(),draftText);
  assert.deepEqual(restoreCalls(h),[{conversationId:saved.id}]);
  assert.deepEqual(h.calls.filter(call=>call.method==='worker.status'||forbiddenRecovery(call)),[]);
 });
 test('selecting an unassigned saved chat clears the previous project without choosing a cached one',async t=>{
  const storage=memoryStorage(),unassigned={...saved,id:'codex:unassigned',threadId:'unassigned',name:'Unassigned saved chat',projectId:null};
  storage.setItem('studio.conversation',saved.id);
  const h=appWorkerHarness({storage,override:(method,data,standard)=>{
   if(method==='conversation.list')return [saved,unassigned];if(method==='conversation.select')return data.id===saved.id?saved:unassigned;
   if(method==='worker.restore')return data.conversationId===saved.id?available(data):{status:'disconnected',...data,checkedAt:1};
   if(method==='worker.request'&&data.target==='/api/projects')return [otherProject,project];return standard(method,data);
  }});
  t.after(h.unmount);await h.flush();assert.equal(agent(h).projectId,saved.projectId);
  h.find(node=>node.type==='button'&&node.props?.className?.includes('conversation-item')&&h.text(node).includes(unassigned.name)).props.onClick();
  await h.flush();assert.equal(agent(h).projectId,'');assert.equal(agent(h).sessionSelection.conversation.id,unassigned.id);assert(!title(h).includes(otherProject.name));
  assert.deepEqual(h.calls.filter(forbiddenRecovery),[]);
 });
});

await __describe('app-historical-source', async () => {
 for(const reason of ['authoring_source_unverified','local_compute_retired'])__node_test('retired recovery preserves the exact workflow, project and original job: '+reason,async t=>{
  const conversation={id:'codex:legacy',provider:'codex',threadId:'legacy',name:'Legacy NEP draft',projectId:'original-project',taskId:'legacy-task'};
  const task={id:conversation.taskId,provider:conversation.provider,threadId:conversation.threadId,name:conversation.name,projectId:conversation.projectId,
   workflowVersion:2,parameterRevision:1,workspaceChoice:'draft',parameters:{engine:'nep.train',generation:100},
   authoring:{projectId:conversation.projectId,environmentId:'original-env',inputRoot:'/fixture/source/projects/original-project/inputs'},
   artifacts:[{id:'original-job',kind:'cluster-run',job_id:'1729',status:'unknown'}],steps:[]};
  if(reason==='local_compute_retired')task.deployment={workerBinding:{distribution:'Fixture Ubuntu',root:'/fixture/source',port:9012},prepared:{artifactId:'original-job'}};
  const original=structuredClone(task),storage=memoryStorage();storage.setItem('studio.conversation',conversation.id);
  const draft='Keep my exact unsubmitted NEP request',drafts=createComposerDrafts(()=>storage);
  drafts.activate(conversation.provider,conversation.threadId);drafts.edit(draft);
  const h=appWorkerHarness({storage,override:(method,data,standard)=>{
   if(method==='conversation.list')return [conversation];if(method==='conversation.select')return conversation;
   if(method==='task.list')return [task];if(method==='worker.restore')return {status:'disconnected',reason,...data};
   if(method==='worker.status')return available({connectionId:'unrelated-ssh'}); // An available alternate service must not adopt this workflow.
   return standard(method,data);
  }});
  t.after(h.unmount);await h.flush();
  const page=()=>h.find(node=>node.type==='./AgentTaskPage').props,agent=()=>h.find(node=>node.type==='./Agent').props;
  assert.equal(page().worker,false);assert.equal(typeof page().onBindDraft,'function');
  await agent().onReviewWorker();page().onCluster('original-job');await h.flush();
  const from=h.calls.length;await h.find(node=>node.props?.['data-testid']==='navigate-compute-resources').props.onClick();await h.flush();
  const workflowUse=h.find(node=>node.type==='./ComputeResourceConsole').props.onUseForWorkflow;
  await assert.rejects(workflowUse({connectionId:'unrelated-ssh',profileId:sshBinding.profileId,profileVersion:sshBinding.profileVersion}),/仍可查看/);
  assert.deepEqual(h.calls.slice(from).filter(call=>call.method==='compute.managed.useForWorkflow'),[]);
  assert.deepEqual(page().task,original);assert.equal(agent().projectId,conversation.projectId);
  assert.deepEqual(agent().sessionSelection.conversation,conversation);assert.equal(drafts.text(),draft);
  assert.match(h.text(h.find(node=>node.props?.['data-testid']==='current-compute-resource-status')),
   reason==='local_compute_retired'?/历史仍可查看.*不会切换连接或重新提交/:/参数与文件记录仍可查看.*不会关联到其他连接/);
  for(const type of ['./ComputeConnectionChooser','./SharedTerminalPanel','./ClusterRunPage','./SshConnectionGuide'])assert.throws(()=>h.find(node=>node.type===type),/not found/);
  assert.deepEqual(h.calls.filter(call=>['worker.request','worker.status','agent.rpc'].includes(call.method)||forbiddenRecovery(call)),[]);
 });
});

await __describe('app-terminal-dock', async () => {
 __node_test('the old queue preference does not open the terminal; collapse preserves the mounted SSH session without IPC',async t=>{
  const storage=memoryStorage();storage.setItem('studio.bottomExpanded','true');storage.setItem('studio.bottom','270');
  const h=appWorkerHarness({storage});t.after(h.unmount);await h.flush();
  const toggle=()=>h.find(node=>node.props?.['data-testid']==='toggle-bottom-panel').props;
  const terminal=()=>h.find(node=>node.type==='./SharedTerminalPanel').props;
  assert.equal(toggle()['aria-expanded'],false);assert.throws(terminal,/not found/);
  const profile={kind:'ssh',id:'saved-ssh',version:3,name:'Saved SSH',mode:'interactive'};
  const before=h.calls.length;
  h.find(node=>node.props?.['data-testid']==='unified-compute-entry').props.onClick();await h.flush();
  h.find(node=>node.type==='./ComputeConnectionChooser').props.onSsh(profile);await h.flush();
  const request=terminal().request;
  assert.equal(request.profileId,profile.id);assert.equal(toggle()['aria-expanded'],true);assert.equal(terminal().visible,true);
  toggle().onClick();await h.flush();assert.equal(terminal().visible,false);assert.equal(storage.getItem('studio.terminalExpanded'),'false');
  toggle().onClick();await h.flush();assert.equal(terminal().visible,true);assert.deepEqual(terminal().request,request);
  assert.deepEqual(h.calls.slice(before),[]);
 });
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
  h.find(node=>node.type==='button'&&h.text(node)==='工具关系图').props.onClick();await h.flush();h.find(node=>node.type==='button'&&node.props?.['data-testid']==='navigate-runs').props.onClick();await h.flush();h.find(node=>node.type==='./Agent').props.onOpenCluster();await h.flush();
  assert.deepEqual([reads(h,'/api/projects').length,reads(h,'/api/environments').length],metadata);assert(reads(h,'/api/runs').length>=local+3);assert(reads(h,'/api/cluster-runs').length>=cluster+3);const before=reads(h,'/api/environments').length;refresh(h).props.onClick();await h.flush();assert.equal(reads(h,'/api/environments').length,before+1);
 }finally{h.unmount();}
});

test('late reads from an invalidated SSH source cannot publish into its replacement',async t=>{
 let source='original',delayed=false;
 const oldProjects=deferred(),oldRuns=deferred(),replacementProject={...project,id:'new-service-project'},replacementRun={...run,id:'new-service-run',project_id:replacementProject.id};
 const h=appWorkerHarness({override:(method,data,standard)=>{
  if(method==='worker.restore')return available(data);
  if(method==='worker.status')return available({sourceId:'b'.repeat(64),profileId:'replacement-ssh'});
  if(method==='worker.request'&&data.target==='/api/projects')return source==='replacement'?[replacementProject]:delayed?oldProjects.promise:[];
  if(method==='worker.request'&&data.target==='/api/runs')return source==='replacement'?[replacementRun]:delayed?oldRuns.promise:[];
  return standard(method,data);
 }});
 t.after(h.unmount);await h.flush();const before=h.calls.length;
 delayed=true;refresh(h).props.onClick();await h.flush();
 assert.deepEqual(h.calls.slice(before).filter(c=>c.method==='worker.request'&&['/api/projects','/api/runs'].includes(c.data.target)).map(c=>c.data.target),['/api/projects','/api/runs']);
 assert(h.find(node=>node.props?.['data-testid']==='manual-refresh-feedback'));
 source='replacement';h.emit({method:'studio/workerConnected',params:{sourceKind:'ssh'}});await h.flush();
 assert.equal(h.calls.filter(c=>c.method==='worker.status').length,1);
 oldProjects.resolve([project]);oldRuns.resolve([run]);await h.flush();
 assert.deepEqual(reads(h,'/api/projects').length,3);assert.deepEqual(jobs(h).local,[replacementRun]);
 assert.throws(()=>h.find(node=>node.props?.['data-testid']==='manual-refresh-feedback'),/not found/);
 assert.deepEqual(h.calls.filter(forbiddenRecovery),[]);
});

test('input save dispatches once and a late save cannot clear edits made while saving',async()=>{
 const gate=deferred(),h=appWorkerHarness({override:(method,data,standard)=>method==='file.open'?{id:'draft',name:'draft.py',path:'C:/fixture/draft.py',content:'initial'}:method==='file.save'?gate.promise:standard(method,data)});
 try{await h.flush();h.openSettings().onOpenCommands();await h.flush();h.find(node=>node.type==='button'&&node.props?.['aria-label']==='打开源码').props.onClick();await h.flush();const editor=()=>h.find(node=>node.type==='CodeEditor');editor().props.onChange('first edit');await h.flush();const save=h.find(node=>node.type==='button'&&h.text(node)==='另存到 Windows').props.onClick;save();save();await h.flush();assert.equal(h.calls.filter(call=>call.method==='file.save').length,1);assert(h.find(node=>node.props?.label==='正在保存输入文件…').props.busy);editor().props.onChange('newer edit');await h.flush();gate.resolve({id:'saved-file',name:'draft.py',path:'C:/fixture/saved.py'});await h.flush();assert.equal(editor().props.value,'newer edit');assert.equal(h.find(node=>node.type==='input'&&node.props?.['aria-label']==='文件路径').props.value,'draft.py');assert.match(h.text(h.find(node=>node.props?.className==='editor-path')),/C:\/fixture\/draft\.py.*未保存/);assert.equal(h.find(node=>node.props?.label==='正在保存输入文件…').props.busy,false);
 }finally{h.unmount();}
});
});

await __describe('app-startup-recovery', async () => {
 const test=__node_test;
 const conversation={id:'codex:saved',provider:'codex',threadId:'saved',name:'Saved workflow',taskId:'flow',projectId:'project-kept'},
  other={id:'kimi:other',provider:'kimi',threadId:'other',name:'Other workflow',taskId:'other-flow'},
  task={id:'flow',provider:'codex',threadId:'saved',name:'310 K workflow',parameterRevision:10,parameters:{temperature:310},steps:[],artifacts:[],deployment:{workerBinding:sshBinding}};
 function fixture(override){
  const storage=memoryStorage();storage.setItem('studio.conversation',conversation.id);
  return appWorkerHarness({storage,override:(method,data,standard)=>{
   if(method==='conversation.list')return [conversation,other];if(method==='conversation.select')return data.id===conversation.id?conversation:other;
   if(method==='task.list')return [task];return override(method,data,standard);
  }});
 }
 const reads=h=>h.calls.filter(call=>['worker.request','workspace.list','task.deployment.context','task.linkRun'].includes(call.method));
 const agent=h=>h.find(node=>node.type==='./Agent').props,taskPage=h=>h.find(node=>node.type==='./AgentTaskPage').props;
 const held=(h,method,data)=>{const calls=h.calls.filter(call=>call.method===method);assert.equal(calls.length,1,'deferred '+method+' must be actually invoked');if(data!==undefined)assert.deepEqual(calls[0].data,data);};
 const noReplay=h=>assert.deepEqual(h.calls.filter(call=>call.method==='task.deployment.open'||forbiddenRecovery(call)),[]);
 test('saved workflow waits for persisted settings and original SSH restoration before releasing Agent and dependent reads',async t=>{
  const state=deferred(),restore=deferred(),h=fixture((method,data,standard)=>method==='state'?state.promise:method==='worker.restore'?restore.promise:standard(method,data));
  t.after(h.unmount);await h.flush();held(h,'state');assert.deepEqual(reads(h),[]);assert(!h.calls.some(call=>['worker.restore','conversation.select'].includes(call.method)));assert.equal(agent(h).sessionSelection,undefined);
  h.emit({method:'studio/conversationUpdated',params:{conversation}});h.emit({method:'studio/computeSetup',params:{status:'ready'}});await h.flush();assert.deepEqual(reads(h),[]);
  state.resolve({settings:h.settings});await h.flush();held(h,'worker.restore',{taskId:'flow'});assert.deepEqual(reads(h),[]);assert.equal(agent(h).sessionSelection,undefined);assert.equal(taskPage(h).worker,false);
  restore.resolve(available({taskId:'flow'}));await h.flush();
  assert.equal(agent(h).computeConnected,true);assert.deepEqual(agent(h).sessionSelection.conversation,conversation);assert(reads(h).some(call=>call.data.target==='/api/runs'));
  assert.equal(agent(h).projectId,'project-kept');assert.deepEqual(taskPage(h).task,task);noReplay(h);
 });
 for(const status of ['disconnected','unknown'])test('unavailable original SSH service releases chat without bootstrapping: '+status,async t=>{
  const h=fixture((method,data,standard)=>method==='worker.restore'?{status,reason:'ssh_reconnect_required',...data}:standard(method,data));
  t.after(h.unmount);await h.flush();held(h,'worker.restore',{taskId:'flow'});assert.deepEqual(reads(h),[]);
  assert.equal(agent(h).computeConnected,false);assert.deepEqual(agent(h).sessionSelection.conversation,conversation);assert.equal(taskPage(h).worker,false);noReplay(h);
 });
 for(const mode of ['replacement observation','selection','unmount'])test('late original SSH success cannot publish after '+mode,async t=>{
  const pending=deferred();let originalReads=0;
  const h=fixture((method,data,standard)=>method==='worker.restore'?data.taskId==='flow'&&++originalReads===1?pending.promise:{status:'disconnected',...data}:standard(method,data));
  if(mode!=='unmount')t.after(h.unmount);
  await h.flush();held(h,'worker.restore',{taskId:'flow'});assert.deepEqual(reads(h),[]);
  if(mode==='replacement observation'){h.emit({method:'studio/workerConnected',params:{sourceKind:'ssh'}});await h.flush();assert.equal(originalReads,2);}
  if(mode==='selection'){h.find(node=>node.type==='button'&&node.props?.className?.includes('conversation-item')&&h.text(node).includes(other.name)).props.onClick();await h.flush();}
  if(mode==='unmount')h.unmount();
  const before=reads(h).length;pending.resolve(available({taskId:'flow'}));await h.flush();assert.equal(reads(h).length,before);
  assert.equal(agent(h).computeConnected,false);if(mode==='selection')assert.equal(agent(h).sessionSelection.conversation.id,other.id);noReplay(h);
 });
 test('state failure never treats default guessed settings as permission to attach a saved service',async t=>{
  const h=fixture((method,data,standard)=>{if(method==='state')throw Error('Saved settings unavailable');return standard(method,data);});
  t.after(h.unmount);await h.flush();assert.deepEqual(reads(h),[]);assert(!h.calls.some(call=>call.method==='worker.restore'));
  assert.equal(agent(h).sessionSelection.conversation.id,conversation.id);assert.equal(agent(h).computeConnected,false);noReplay(h);
 });
 test('an SSH workerConnected event alone cannot enable dependent routes while health remains unresolved',async t=>{
  const health=deferred(),h=appWorkerHarness({override:(method,data,standard)=>method==='worker.status'?health.promise:method==='worker.restore'?{status:'disconnected',...data}:standard(method,data)});
  t.after(h.unmount);await h.flush();held(h,'worker.restore',{scope:'global'});assert.deepEqual(reads(h),[]);assert(!h.calls.some(call=>call.method==='worker.status'));
  h.emit({method:'studio/workerConnected',params:{sourceKind:'ssh'}});h.emit({method:'studio/computeSetup',params:{status:'ready'}});await h.flush();
  held(h,'worker.status');assert.deepEqual(reads(h),[]);assert.equal(agent(h).computeConnected,false);
  health.resolve({status:'unknown',checkedAt:2});await h.flush();assert.equal(agent(h).computeConnected,false);assert.deepEqual(reads(h),[]);held(h,'worker.status');noReplay(h);
 });
 test('page navigation during original SSH observation preserves both the selected conversation and destination',async t=>{
  const pending=deferred(),h=fixture((method,data,standard)=>method==='worker.restore'?pending.promise:standard(method,data));
  t.after(h.unmount);await h.flush();held(h,'worker.restore',{taskId:'flow'});assert.deepEqual(reads(h),[]);
  await h.find(node=>node.props?.['data-testid']==='navigate-runs').props.onClick();await h.flush();assert.deepEqual(reads(h),[]);
  pending.resolve(available({taskId:'flow'}));await h.flush();assert.equal(agent(h).computeConnected,true);
  assert.equal(h.storage.getItem('studio.section'),'runs');assert.equal(agent(h).sessionSelection.conversation.id,conversation.id);
  const jobs=h.find(node=>node.type==='./JobsPage').props;assert.equal(jobs.worker,true);assert.equal(agent(h).projectId,'project-kept');noReplay(h);
 });
});

await __describe("app-tool-workflow-navigation", async () => {
const test = __node_test;
// Actual App + conversation/workflow navigation hooks and typed client; controlled transport.





const defer=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const original={id:'codex:original',provider:'codex',threadId:'original',name:'CPU reference flow',projectId:'workspace',taskId:'original-task',updatedAt:1},ordinary={id:'codex:ordinary',provider:'codex',threadId:'ordinary',name:'Ordinary chat',projectId:null,taskId:null,updatedAt:1};
const task={id:original.taskId,provider:'codex',threadId:'original',name:'CPU reference flow',workflowVersion:2,projectId:'workspace',parameters:{},steps:[],artifacts:[],workspaceChoice:'workspace',workspace:{id:'workspace',root:'/worker/projects/workspace/inputs',workerBinding:sshBinding}};
const binding={schema_version:1,workflow_id:'workflow',execution_id:'execution',step_id:'first',snapshot_sha256:'a'.repeat(64),group_id:'group',group_version:'b'.repeat(64),configuration_id:'configuration',execution_skill_id:'skill',execution_skill_sha256:'c'.repeat(64)};
const run={id:'bound-run',name:'First step',engine:'installation.check',status:'draft',project_id:'compute',environment_id:'env',directory:'/worker/owned-step',inputs:{'run.py':'/worker/private/run.py'},command:['/python','run.py'],validation:{status:'not_run'},gpu:0,max_seconds:30,created_at:1,updated_at:1,studio_workflow_binding:binding};
const location={task_id:task.id,provider:'codex',thread_id:'original',conversation_id:original.id,workspace_id:'workspace',workflow_id:'workflow',execution_id:'execution',step_id:'first',run_id:run.id,source_id:sshSourceId,snapshot_sha256:binding.snapshot_sha256};
 const lookup={run_id:run.id,kind:'local',origin:{sourceId:sshSourceId},binding};
function fixture({locate=()=>location,select=value=>value,legacy=false}={}){
 const storage=memoryStorage();storage.setItem('studio.conversation',ordinary.id);storage.setItem('studio.section','home');
 const record=legacy?{...run,id:'legacy-run',engine:'pydyn.md',studio_workflow_binding:undefined}:run;
 let serviceSource=sshSourceId;
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{
  if(method==='conversation.list')return [original,ordinary];
  if(method==='task.list')return [{...task,workerSourceId:sshSourceId}];
  if(method==='conversation.select')return data.id===original.id?select(original):ordinary;
  if(method==='worker.status'||method==='worker.restore')return available({...data,sourceId:serviceSource});
  if(method==='tools.workflows.locateRun'){assert.deepEqual(data,lookup);return locate();}
  if(method==='worker.request'&&data.target==='/api/run/status'){
   assert.deepEqual(data,{method:'POST',target:'/api/run/status',data:{run_id:record.id},expectedSourceId:serviceSource});return record;
  }
  if(method==='worker.request'&&data.target==='/api/runs')return [record];
  return standard(method,data);
 }});
 return {...h,record,clickJob:()=>h.find(node=>node.type==='./JobsPage').props.onOpen({location:'local',run:record}),
  switchSource:()=>{serviceSource='f'.repeat(64);h.emit({method:'studio/workerConnected'});}};
}
const privileged=h=>h.calls.filter(call=>call.method==='worker.request'&&/\/api\/run\/(?:submit|validate|revise|resume)|\/api\/runs\/prepare/.test(call.data.target)||call.method.startsWith('tools.workflows.')&&!['tools.workflows.locateRun'].includes(call.method));

test('actual Jobs opens bound run details while preserving the current conversation and project',async()=>{
 const h=fixture();await h.flush();h.clickJob();await h.flush();const page=h.find(node=>node.type==='./RunReview');assert.equal(page.props.run.id,run.id);assert.equal(h.storage.getItem('studio.section'),'task:'+run.id);assert.equal(h.storage.getItem('studio.conversation'),ordinary.id);assert(!h.calls.some(call=>call.method==='tools.workflows.locateRun'||call.method==='conversation.select'&&call.data.id===original.id));assert.deepEqual(privileged(h),[]);h.unmount();
});

test('explicit associated workflow action during an Agent reply waits for acknowledgement and publishes exact step focus',async()=>{
 const ack=defer(),h=fixture({select:()=>ack.promise});await h.flush();h.clickJob();await h.flush();
 h.find(node=>node.type==='./Agent').props.onBusyChange(true);await h.flush();
 const review=h.find(node=>node.type==='./RunReview').props;assert.deepEqual(review.workflowOrigin,lookup.origin);review.onOpenWorkflow(lookup);await h.flush();assert.equal(h.storage.getItem('studio.section'),'task:'+run.id);assert.equal(h.calls.filter(call=>call.method==='tools.workflows.locateRun').length,1);
 assert.equal(h.storage.getItem('studio.conversation'),ordinary.id);
 assert.equal(h.calls.filter(call=>call.method==='conversation.select'&&call.data.id===original.id).length,1);
 ack.resolve(original);await h.flush();const page=h.find(node=>node.type==='./AgentTaskPage'&&node.props.task.id===task.id);assert.deepEqual({...page.props.toolWorkflowFocus,nonce:'fresh'},{task_id:task.id,execution_id:'execution',step_id:'first',nonce:'fresh',run_id:run.id,source_id:sshSourceId,snapshot_sha256:binding.snapshot_sha256});assert.equal(h.storage.getItem('studio.section'),'agent-task:'+task.id);assert.deepEqual(privileged(h),[]);h.unmount();
});

test('a late exact workflow location and the old detail CTA cannot jump from a replacement service with the same run ID',async()=>{
 const pending=defer(),h=fixture({locate:()=>pending.promise});
 try{
  await h.flush();h.clickJob();await h.flush();
  const old=h.find(n=>n.type==='./RunReview').props.onOpenWorkflow;
  old(lookup);await h.flush();assert.equal(h.calls.filter(c=>c.method==='tools.workflows.locateRun').length,1);
  h.switchSource();await h.flush();pending.resolve(location);await h.flush();
  assert.equal(h.storage.getItem('studio.section'),'runs');assert.equal(h.storage.getItem('studio.conversation'),ordinary.id);
  h.clickJob();await h.flush();const replacement=h.find(n=>n.type==='./RunReview').props;
  assert.equal(replacement.run.id,run.id);assert.deepEqual(replacement.workflowOrigin,{sourceId:'f'.repeat(64)});
  old(lookup);await h.flush();
  assert.equal(h.calls.filter(c=>c.method==='tools.workflows.locateRun').length,1);
  assert(!h.calls.some(c=>c.method==='conversation.select'&&c.data.id===original.id));assert.deepEqual(privileged(h),[]);
 }finally{h.unmount();}
});

test('legacy jobs still open the original review route without querying tool-workflow ownership',async()=>{
 const h=fixture({legacy:true});await h.flush();h.clickJob();await h.flush();assert.equal(h.find(node=>node.type==='./RunReview').props.run.id,h.record.id);assert.equal(h.storage.getItem('studio.section'),'task:'+h.record.id);assert(!h.calls.some(call=>call.method==='tools.workflows.locateRun'));assert.deepEqual(privileged(h),[]);h.unmount();
});

test('late task metadata cannot change the actual App Review draft scope or lose an edit',async()=>{
 const pendingTasks=defer(),storage=memoryStorage();storage.setItem('studio.conversation',original.id);const record={...run,id:'legacy-late-task',engine:'pydyn.md',studio_workflow_binding:undefined};
 const h=appWorkerHarness({storage,override:(method,data,standard)=>{if(method==='task.list')return pendingTasks.promise;if(method==='conversation.list')return [original];if(method==='conversation.select')return original;if(method==='worker.restore')return available(data);if(method==='worker.request'&&['/api/run/status','/api/runs'].includes(data.target))return data.target==='/api/runs'?[record]:record;return standard(method,data);}});
 try{await h.flush();assert(h.calls.some(c=>c.method==='task.list'));h.find(node=>node.type==='./JobsPage').props.onOpen({location:'local',run:record});await h.flush();const before=h.find(node=>node.type==='./RunReview').props;assert.deepEqual(JSON.parse(before.draftScope),['worker-source',sshSourceId]);const draft=new RunReviewDraft(before.draftScope,before.run,storage);draft.stage({name:'Edit before task list returns'});
 pendingTasks.resolve([{...task,workerSourceId:sshSourceId}]);await h.flush();const after=h.find(node=>node.type==='./RunReview').props;assert.equal(after.draftScope,before.draftScope);assert.equal(new RunReviewDraft(after.draftScope,after.run,storage).values.name,'Edit before task list returns');assert.deepEqual(privileged(h),[]);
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
test('renderer retains original requirements and choice-only actions',()=>{const page=readFileSync(new URL("../../frontend/features/workflows/AgentTaskPage.tsx",import.meta.url),'utf8'),panel=readFileSync(new URL("../../frontend/features/workflows/WorkspacePanel.tsx",import.meta.url),'utf8');assert.match(page,/待确认事项/);assert.match(page,/requirements.map/);assert.match(page,/const missing=workflowMissing/);assert.doesNotMatch(panel,/turn\/start|autoSend|continuation|onContinue/);assert.match(panel,/workspace-saved-choice/);});
});

await __describe("ui-font", async () => {
const test = __node_test;
for(const [b,m,s,v]of [[12,18,1,18],[12,18,24/13,288/13],[13,18,1,18],[24,18,1,24],[12,11,12/13,144/13]])test('final pixel font '+[b,m,s],()=>assert.equal(pixelFontSize(b,m,s),v));
test('nonfinite settings never create NaN',()=>assert.equal(pixelFontSize(NaN,Infinity,-1),13));
});
