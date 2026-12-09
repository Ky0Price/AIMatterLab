import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import ts from 'typescript';import {EventEmitter} from 'node:events';
import {createComputeResourceBinding} from '../../backend/main/compute/resource-binding.mjs';
import {createSshService} from '../../backend/main/compute/ssh-connection-service.mjs';
import {createSshServiceRegistration} from '../../backend/main/compute/ssh-service-registration.mjs';
import {createAgentResourceRouting} from '../../agent/sessions/resource-routing.mjs';
import {createAgentRequests} from '../../agent/sessions/requests.mjs';
import {createParallelAgentWorkflowContext} from '../../agent/sessions/workflow-context.mjs';
import {createFrontendFsmTools} from '../../agent/tools/frontend-fsm.mjs';
import {AgentHub} from '../../agent/providers/agent-hub.mjs';import {CodexBridge} from '../../agent/providers/codex.mjs';
import {WorkerClient} from '../../agent/tools/worker-client.mjs';import {TerminalMcp} from '../../agent/tools/terminal-mcp.mjs';
import {providerId} from '../../agent/providers/contracts.mjs';
const clone=value=>structuredClone(value),deferred=()=>{let resolve;const promise=new Promise(yes=>{resolve=yes;});return {promise,resolve};};
function observePending(entered,pending){
 return Promise.race([entered,pending.then(()=>assert.fail('The operation completed before reaching the observation gate'))]);
}
const main=fs.readFileSync(new URL('../../desktop/main.mjs',import.meta.url),'utf8'),ast=ts.createSourceFile('main.mjs',main,ts.ScriptTarget.Latest,true);
function find(predicate){let value;function visit(node){if(predicate(node))value=node;ts.forEachChild(node,visit);}visit(ast);assert(value,'Actual main wiring is present');return value.getText(ast);}
const initializer=name=>{let value;function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(ast)===name)value=node.initializer?.getText(ast);if(ts.isBinaryExpression(node)&&node.left.getText(ast)===name)value=node.right.getText(ast);ts.forEachChild(node,visit);}visit(ast);assert(value,name);return value;};
async function fixture(t,{connectedWorker=true,projectId=null}={}){
 const rows=new Map(),cache=[],calls=[],events=[],revokes=[],userTurns=[];let ready=false,readySession=null,profileValid=true,readGate,readEntered;
 const catalog={get:(kind,id)=>clone(rows.get(kind+':'+id)),put:(kind,id,value)=>{rows.set(kind+':'+id,clone(value));cache.push({kind,id,value:clone(value)});return clone(value);},remove:(kind,id)=>rows.delete(kind+':'+id),list:kind=>[...rows].filter(([key])=>key.startsWith(kind+':')).map(([,value])=>clone(value))};
 const profiles={read:({id,version})=>{if(!profileValid)throw Error('Changed');return {id,version,kind:'ssh',name:'Fixture'};}};
 const shellConnection=sessionId=>sessionId?.startsWith('shell-')?sessionId.slice(6):'foreign-connection';
 const shared={tools:()=>[],reconcileContext:()=>{},hasCurrentGrant:(provider,sessionId)=>ready&&provider==='codex'&&(!sessionId||sessionId===readySession),connections:{state:async({connectionId})=>({schemaVersion:2,connectionId,profileId:'profile',profileVersion:1,status:'authenticated',authentication:'verified',capabilities:{multiplex:true},terminalSessionIds:['shell-'+connectionId],serviceIds:[],revision:1})},list:async()=>({sessions:ready?[{id:readySession,sessionId:readySession,connectionId:shellConnection(readySession),kind:'ssh',alive:true,expired:false,owner:'agent'}]:[]}),resourceState:async({sessionId})=>{if(readGate){readEntered.resolve();await readGate.promise;}const allowed=ready&&sessionId===readySession,connectionId=shellConnection(sessionId);return {resource:{kind:'ssh-connection',connectionId,profileId:'profile',profileVersion:1},connectionId,sessionId,operator:allowed?'agent':'human',ownerEpoch:allowed?1:0,processStatus:'running',alive:true,agentReady:allowed,authentication:'verified',managedRuns:false};}};

 const worker=new WorkerClient();worker.request=()=>assert.fail('Selected SSH must not access WSL worker APIs');if(connectedWorker){worker.connection={url:'http://127.0.0.1:31234',tokens:{admin:'synthetic-admin',mcp:'synthetic-mcp'},transport:'localhost'};worker.identity={distribution:'Fixture',root:'/untouched'};worker.connectionTarget={distribution:'Fixture',root:'/untouched',port:31234};}
 const revoke=worker.revokeProvider.bind(worker);worker.revokeProvider=provider=>{revokes.push(provider);revoke(provider);};
 const terminalMcp=new TerminalMcp({terminal:shared});await terminalMcp.start();t.after(()=>terminalMcp.close());
 const codex=new EventEmitter();codex.activeTurns=new Set();codex.starts=0;codex.closes=0;codex.process={};codex.close=()=>{codex.closes++;codex.process=null;codex.emit('event',{method:'studio/codexDisconnected',params:{}});};codex.start=async(_file,connection)=>{codex.starts++;codex.process={};codex.attached=connection;return {};};codex.request=async(method,params,_timeout,options)=>{options?.assertCurrent();calls.push({method,params:clone(params)});if(method==='turn/start')return {turn:{id:'synthetic-turn'}};if(method==='thread/start'||method==='thread/resume')return {thread:{id:method==='thread/start'?'new-thread':params.threadId,turns:[]}};return {};};
 const taskRecords={conversation:(provider,threadId)=>projectId&&provider==='codex'&&threadId==='thread'?{provider,threadId,projectId}:null,bound:()=>null,deleted:()=>false,failedTurn:()=>{},prepareTurn:()=>assert.fail('No automatic workflow context')};
 const workflowContext=createParallelAgentWorkflowContext({records:taskRecords,selectedProvider:()=>'codex'});
 workflowContext.begin('codex','thread');const owner=workflowContext.current();
 const mcpContext=()=>Object.fromEntries(['threadId','taskId','projectId','environmentId','inputRoot'].map(key=>[key,workflowContext.current()[key]]));
 const handlers=new Map(),sender={id:7,isDestroyed:()=>false},window={isDestroyed:()=>false,webContents:{id:7,isDestroyed:()=>false,getURL:()=> 'file:///studio/index.html'}},event={sender,senderFrame:{url:'file:///studio/index.html'}};
 const context={authoringAuthorization:null,sshService:{peek:()=>null,prepareForConnection:async data=>{events.push({data:{method:'test/loginPreparation',params:data}});},resourceChanged:async()=>{},connectionLost:()=>{},reconcileContext:()=>{}},path,createAgentResourceRouting,createComputeResourceBinding,createAgentRequests,AgentHub,conversationTerminals:{acquire:async()=>{},pendingForNewConversation:()=>null,canAcquire:()=>false,detachConnection(){},releaseConnection(){}},worker,terminalMcp,sharedTerminal:shared,computeProfiles:profiles,catalog,codex,root:process.cwd(),settings:{codexPath:'synthetic',agent:{}},workflowContext,window,shuttingDown:false,app:{getPath:()=>process.cwd(),isPackaged:false},safeStorage:{},CredentialVault:class{get(){return null;}},net:{fetch:()=>assert.fail('No external network')},emit:(channel,data)=>events.push({channel,data}),assertIdleAgent:()=>{if(codex.activeTurns.size)throw Error('busy');},scientificToolReadiness:()=>assert.fail('No selected-SSH scientific readiness query'),ipcMain:{handle:(name,handler)=>handlers.set(name,handler)}};
 Object.assign(context,{installationVerifying:false,providerId,titleReviews:null,conversationDraft:null,chatAttachments:null,agentConnectAttempts:new Map(),managedResources:null,managedWorkbench:{userMessage(){}},
  frontendFsmTools:createFrontendFsmTools({profile:()=>assert.fail('Resource routing must not access the frontend customization profile'),humanTurn:()=>false})});
 context.resourceRouting=vm.runInNewContext(initializer('resourceRouting'),context);
 // These tests cover the explicitly selected legacy terminal routing lane.
 // Managed conversation wiring has separate per-transport integration coverage.
 const routing=context.resourceRouting;
 context.resourceToolSetups={recordUserTurn(value){userTurns.push(value);}};
 context.agents=new AgentHub({codex,root:process.cwd(),catalog,vault:{get:()=>null},settings:()=>context.settings,
  worker:provider=>routing.providerConnection(provider),releaseWorker:provider=>{worker.revokeProvider(provider);terminalMcp.revokeProvider(provider);},
  bindWorkerContext:(provider,value,options)=>routing.bindWorkerContext(provider,value,options),resourceScope:(provider,method)=>routing.scope(provider,method)});
 context.agents.isBusy=()=>context.agents.contextBusy();
 context.agents.turnStates=()=>[...context.agents.pendingTurnDispatches].map(id=>{const [provider,threadId]=id.split(':');return {provider,threadId};});
 context.subscriptionRuntime={envImport:{settings:()=>({defaults:null})}};
 context.agents.sessionIdentity=(provider,threadId=owner.threadId)=>({id:provider+':'+threadId,provider,threadId});
 routing.usesForegroundWorker=id=>id===owner.provider+':'+owner.threadId;
 t.after(()=>{context.agents.close();worker.close();});
 context.computeResource=vm.runInNewContext(initializer('computeResource'),context);
 for(const name of ['trusted','handle','scientificTools','assertLegacyWorkerIdle','publishComputeResourceChange','changeComputeResource','connectSelectedSshService'])vm.runInNewContext(find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name),context);
 vm.runInNewContext(find(node=>ts.isCallExpression(node)&&node.expression.getText(ast)==='handle'&&node.arguments[0]?.text==='compute.resource.status'),context);
 vm.runInNewContext(find(node=>ts.isCallExpression(node)&&node.expression.getText(ast)==='handle'&&node.arguments[0]?.text==='agent.connect'),context);
 vm.runInNewContext(find(node=>ts.isCallExpression(node)&&node.expression.getText(ast)==='handle'&&node.arguments[0]?.text==='compute.managed.useForWorkflow'),context);
 vm.runInNewContext(find(node=>ts.isForOfStatement(node)&&node.getText(ast).includes("handle('compute.resource.'+method")),context);
 Object.assign(context,{taskRecords,baseWorkspace:null,projectSkills:null,privateAccess:{assertTask:()=>assert.fail('No WSL private read')},scientificSkills:{router:{routes:new Map()},context:{}},setupInstructions:{},bundledSkillRoot:process.cwd(),studioSkillRoots:()=>[],managedSkillRoots:()=>[],managedSkillEntries:()=>[],managedSkillRecords:()=>[],skillGuidanceScope:()=>{},openUrl:()=>{}});
 const request=vm.runInNewContext(initializer('agentRequests'),context);
 const invoke=(name,data={},suppliedEvent=event)=>handlers.get('studio:'+name)(suppliedEvent,data);
 const activate=async(connectionId='session')=>invoke('compute.resource.activate',{kind:'ssh-connection',profileId:'profile',profileVersion:1,connectionId});
 return {context,worker,codex,calls,cache,events,revokes,shared,owner,mcpContext,activate,invoke,request,userTurns,setReady:(value,sessionId='shell-'+context.computeResource.peek()?.connectionId)=>{ready=value;readySession=sessionId;},setProfileValid:value=>{profileValid=value;},delayRead:()=>{readGate=deferred();readEntered=deferred();return {entered:readEntered.promise,release:()=>{readGate.resolve();readGate=null;}};}};
}

test('workflow attachment checks the exact hosted SSH even when its local service proxy is missing',async t=>{
 const f=await fixture(t),reference={connectionId:'session',profileId:'profile',profileVersion:1},observed=[];
 f.context.randomUUID=()=> 'workflow-request';
 f.context.managedResources={snapshot:()=>[{...reference,kind:'ssh',serviceStatus:'unavailable'}],
  async refreshService(options){observed.push(clone(options));}};
 f.context.sshService.useHosted=async (request,activation)=>{
  observed.push(clone(request));
  activation.commit();
  return {...reference,status:'connected',workflowReady:true};
 };
 await assert.rejects(f.invoke('compute.managed.useForWorkflow',{...reference,connectionId:'foreign'}),/managed_compute_private_service_unavailable/);
 assert.deepEqual(observed,[]);
 assert.equal((await f.invoke('compute.managed.useForWorkflow',reference)).workflowReady,true);
 assert.deepEqual(observed,[{...reference,requestId:'workflow-request',mode:'reuse'},{connectionId:'session',existingOnly:true}]);
});

async function hostedWorkflowFixture(t){
 const f=await fixture(t),{computeProfiles,catalog,computeResource,workflowContext}=f.context;
 const reference=connectionId=>({connectionId,profileId:'profile',profileVersion:1});
 const original=reference('session'),target=reference('second');
 const health={name:'gpu-sampling-studio',root:'/fixture/worker',runtime:'/fixture/worker/runtimes/'+'a'.repeat(20),runtimeId:'a'.repeat(20),port:25000,execution_policy:'desktop-review-v1',ssh_service:true,hostIdentity:{hostname:'fixture',uid:1000,machineId:'fixture'}};
 computeProfiles.list=()=>[computeProfiles.read({id:original.profileId,version:1})];
 const registration=createSshServiceRegistration({catalog,profiles:computeProfiles});
 registration.remember(computeProfiles.list()[0],health,{status:'ready',count:1});
 const live=ref=>({...ref,status:'connected',channelKind:'private',serviceActive:true,serviceId:'service-'+ref.connectionId,attemptId:'attempt-'+ref.connectionId,service:health});
 const views=new Map([[original.connectionId,live(original)],[target.connectionId,live(target)]]);
 const probes=[],refreshed=[],detached=[],connections=f.shared.connections;
 Object.assign(connections,{serviceState:async({connectionId})=>clone(views.get(connectionId)),serviceRequest:async packet=>{
  probes.push(clone(packet));assert.equal(packet.serviceId,views.get(packet.connectionId).serviceId);
  return {status:200,data:packet.target==='/api/health'?health:{jsonrpc:'2.0',id:packet.data.id,result:{tools:[{name:'present_task'}]}}};
 },openService:()=>assert.fail('Hosted workflow attachment cannot start a worker'),closeService:()=>assert.fail('Hosted workflow attachment cannot stop a worker')});
 connections.privateServiceRequest=(...args)=>connections.serviceRequest(...args);
 const service=createSshService({worker:f.worker,connections,profiles:computeProfiles,resource:computeResource,registration,current:()=>workflowContext.current()});
 f.context.sshService=service;f.context.randomUUID=()=> 'workflow-request';
 f.context.conversationTerminals.detachConnection=value=>detached.push(value);
 f.context.managedResources={snapshot:()=>[{...target,kind:'ssh',serviceStatus:'ready'}],refreshService:async value=>{refreshed.push(clone(value));}};
 const use=()=>f.invoke('compute.managed.useForWorkflow',target);
 const selectOriginal=async()=>{
  await f.activate();const attached=await service.connect({...original,requestId:'original',mode:'reuse'});assert.equal(attached.workflowReady,true);
  const owner=service.owner({connectionId:original.connectionId,attemptId:attached.attemptId,owner:'agent',scope:f.owner});assert.equal(owner.operator,'agent');
 };
 return {...f,original,target,views,service,use,selectOriginal,probes,refreshed,detached,connections};
}

test('known target health rejection preserves the original SSH selection, owner and MCP lease through the real main route',async t=>{
 const f=await hostedWorkflowFixture(t);await f.selectOriginal();
 const before=f.context.computeResource.capture(),proxy=f.worker.connection,token=f.worker.providerConnection('codex').tokens.mcp,count=f.revokes.length;
 const view=f.views.get(f.target.connectionId);
 Object.assign(view,{status:'failed',serviceActive:false,error:{code:'worker_health_invalid',phase:'checking_health'}});
 const result=await f.use();
 assert.equal(result.status,'failed');assert.deepEqual(clone(result.error),view.error);
 f.context.computeResource.assertCurrent(before);assert.equal(f.worker.connection,proxy);assert(f.service.hasCurrentGrant('codex'));
 assert.equal(f.worker.providerConnection('codex').tokens.mcp,token);assert.equal(f.revokes.length,count);
 assert.deepEqual(f.detached,[]);assert.deepEqual(f.refreshed,[]);
 delete view.error;Object.assign(view,{status:'connected',serviceActive:true});
 const retry=await f.use();assert.equal(retry.workflowReady,true);assert.equal(retry.connectionId,f.target.connectionId);
 assert.equal(f.context.computeResource.peek().connectionId,f.target.connectionId);assert.equal(f.worker.identity.connectionId,f.target.connectionId);
 assert.equal(f.service.hasCurrentGrant('codex'),false);assert.notEqual(f.worker.connection,proxy);
 assert.deepEqual(f.detached,[f.original.connectionId]);assert.deepEqual(f.refreshed,[{connectionId:f.target.connectionId,existingOnly:true}]);
 assert.equal(f.views.get(f.original.connectionId).status,'connected');
 await f.selectOriginal();
 const reselected=await f.use();assert.equal(reselected.workflowReady,true);assert.equal(reselected.attemptId,retry.attemptId);assert.equal(reselected.serviceId,retry.serviceId);
});

test('a late hosted health refusal keeps the original WSL route and leaves no new SSH selection',async t=>{
 const f=await hostedWorkflowFixture(t),proxy=f.worker.connection,identity=f.worker.identity,previous=f.connections.serviceRequest;
 let healthReads=0;
 f.connections.serviceRequest=async packet=>{
  if(packet.target==='/api/health'&&++healthReads===2)throw Error('worker_health_invalid');
  return previous(packet);
 };
 const result=await f.use();assert.equal(result.error.code,'worker_health_invalid');assert.equal(healthReads,2);
 assert.equal(f.context.computeResource.peek(),null);assert.equal(f.worker.connection,proxy);assert.equal(f.worker.identity,identity);
 assert.deepEqual(f.detached,[]);assert.deepEqual(f.refreshed,[]);
});

test('a pending hosted check fences an explicit changed selection without replacing it',async t=>{
 const f=await hostedWorkflowFixture(t);await f.selectOriginal();
 const entered=deferred(),release=deferred(),previous=f.connections.serviceRequest;
 f.connections.serviceRequest=async packet=>{entered.resolve();await release.promise;return previous(packet);};
 const before=f.context.computeResource.capture(),proxy=f.worker.connection;
 const pending=f.use();await entered.promise;
 f.context.computeResource.assertCurrent(before);assert.equal(f.worker.connection,proxy);assert(f.service.hasCurrentGrant('codex'));
 await f.activate('different');release.resolve();
 const result=await pending;assert.equal(result.workflowReady,false);
 assert.equal(f.context.computeResource.peek().connectionId,'different');assert.deepEqual(f.detached,[f.original.connectionId]);
 assert.deepEqual(f.refreshed,[]);
});

test('actual main routes select SSH with an existing WSL worker, require exact grant and leave worker facts untouched',async t=>{
 const f=await fixture(t),before=clone({identity:f.worker.identity,target:f.worker.connectionTarget,connection:f.worker.connection});
 await assert.rejects(f.invoke('compute.resource.activate',{kind:'ssh-connection',profileId:'profile',profileVersion:1,connectionId:'session'},{sender:{id:8,isDestroyed:()=>false},senderFrame:{url:'file:///studio/index.html'}}),/Untrusted/);assert.equal(f.context.computeResource.peek(),null);
 await f.activate();assert.equal(f.context.agents.getWorker('codex').transport,'desktop-terminal');const blocked=await f.context.scientificTools('codex');assert.equal(blocked.status,'blocked');
 f.setReady(true);const available=await f.context.scientificTools('codex');assert.equal(available.status,'ready');assert.equal(available.scope,'terminal-only');assert.equal(available.resource.terminalSessionIds[0],'shell-session');
 assert.deepEqual({identity:f.worker.identity,target:f.worker.connectionTarget,connection:f.worker.connection},before);assert.equal(f.codex.starts,0);assert(f.events.some(item=>item.data.method==='studio/computeResourceChanged'));
 f.setProfileValid(false);assert.equal((await f.context.scientificTools('codex')).status,'blocked');assert.equal(f.context.agents.getWorker('codex').transport,'desktop-terminal');
});

test('actual agent.connect completes its tool check when the same conversation is initialized during resource observation',async t=>{
 const f=await fixture(t);await f.activate();f.setReady(true);const selected=f.context.computeResource.peek(),held=f.delayRead(),pending=f.invoke('agent.connect',{provider:'codex'});await held.entered;f.context.workflowContext.begin('codex',f.owner.threadId);held.release();const result=await pending;assert.equal(result.tools.status,'ready');assert.equal(result.tools.scope,'terminal-only');assert.equal(result.tools.resource.selectionId,selected.selectionId);assert.equal(result.tools.resource.capabilities.terminal.agentReady,true);assert.deepEqual(f.context.computeResource.peek(),selected);assert.equal(f.codex.starts,1);assert.equal(f.calls.some(c=>c.method==='turn/start'),false);
});

test('actual agent.connect cannot complete for a resource cleared while its tools are being observed',async t=>{
 const f=await fixture(t);await f.activate();f.setReady(true);const held=f.delayRead(),pending=f.invoke('agent.connect',{provider:'codex'});await held.entered;f.context.computeResource.clear({selectionId:f.context.computeResource.peek().selectionId});held.release();await assert.rejects(pending,/compute_resource_context_changed|compute_resource_selection_changed/);assert.equal(f.context.computeResource.peek(),null);assert.equal(f.calls.some(c=>c.method==='turn/start'),false);
});
test('actual same-resource activation preserves the current MCP credential and does not release the selected service',async t=>{
 const f=await fixture(t);await f.activate();f.setReady(true);const ticket=f.context.computeResource.capture(),endpoint=f.context.terminalMcp.providerConnection('codex'),revokes=f.revokes.length;let releases=0;f.context.sshService.resourceChanged=async()=>{releases++;};await f.activate();assert.equal(releases,0);assert.equal(f.revokes.length,revokes);assert.equal(f.context.terminalMcp.providerConnection('codex').tokens.mcp,endpoint.tokens.mcp);f.context.computeResource.assertCurrent(ticket);
});
test('actual UI reattachment to the same resource during message preparation permits one original turn without replay',async t=>{
 const f=await fixture(t);await f.activate();f.setReady(true);f.context.agents.bridgeWorkers.set('codex',f.context.agents.getWorker('codex'));f.context.agents.threadProcess=f.codex.process;f.context.agents.readyThreads=new Set(['thread']);const held=f.delayRead(),pending=f.request({provider:'codex',method:'turn/start',params:{threadId:'thread',input:[{type:'text',text:'Observe the current queue'}]}});await observePending(held.entered,pending);const attached=f.activate();held.release();await attached;assert.equal((await pending).turn.id,'synthetic-turn');assert.equal(f.calls.filter(c=>c.method==='turn/start').length,1);
});

test('resource actions reject pending turn dispatch that uses the changed worker before changing the selection',async t=>{
 const f=await fixture(t);f.context.agents.pendingTurnDispatches.add('codex:thread');await assert.rejects(f.activate(),/still using this workbench worker/);assert.equal(f.context.computeResource.peek(),null);f.context.agents.pendingTurnDispatches.clear();
 await f.activate();const selection=f.context.computeResource.peek();f.context.agents.pendingTurnDispatches.add('codex:thread');await assert.rejects(f.invoke('compute.resource.clear',{selectionId:selection.selectionId}),/still using this workbench worker/);assert.deepEqual(f.context.computeResource.peek(),selection);
});

test('a pending turn on an independent conversation does not block foreground resource actions',async t=>{
 const f=await fixture(t);f.context.agents.pendingTurnDispatches.add('codex:peer');
 await f.activate();const selection=f.context.computeResource.peek();assert.equal(selection.connectionId,'session');
 await f.invoke('compute.resource.clear',{selectionId:selection.selectionId});assert.equal(f.context.computeResource.peek(),null);
 assert(f.context.agents.pendingTurnDispatches.has('codex:peer'));assert.equal(f.codex.closes,0);
});

test('same conversation switches transport and rebinds a new connection token without creating another conversation',async t=>{
 const f=await fixture(t);f.context.agents.contexts.set('codex',f.mcpContext());f.context.agents.bridgeWorkers.set('codex',f.worker.providerConnection('codex'));
 await f.activate();await f.context.agents.selectContext('codex',f.mcpContext());assert.equal(f.codex.starts,1);assert.equal(f.codex.attached.transport,'desktop-terminal');
 const process=f.codex.process,starts=f.codex.starts;await f.activate('second');await f.context.agents.selectContext('codex',f.mcpContext());assert.notEqual(f.codex.process,process);assert.equal(f.codex.starts,starts+1);assert.equal(f.context.agents.contexts.get('codex').threadId,'thread');assert.equal(f.calls.some(c=>c.method==='thread/start'||c.method==='turn/start'),false);
});

test('without WSL an existing terminal bridge receives a fresh process lease on explicit SSH selection',async t=>{
 const f=await fixture(t,{connectedWorker:false});f.context.agents.contexts.set('codex',f.mcpContext());f.context.terminalMcp.bindProviderContext('codex',f.mcpContext());f.context.agents.bridgeWorkers.set('codex',f.context.agents.getWorker('codex'));
 const process=f.codex.process;await f.activate();await f.context.agents.selectContext('codex',f.mcpContext());assert.notEqual(f.codex.process,process);assert.equal(f.codex.starts,1);assert.equal(f.context.agents.contexts.get('codex').threadId,'thread');assert.equal(f.calls.some(c=>c.method==='thread/start'||c.method==='turn/start'),false);
});

test('actual request factory uses selected SSH despite WSL and never injects workspace files',async t=>{
 const f=await fixture(t,{projectId:'registered-project'});await f.activate();f.setReady(true);f.context.agents.bridgeWorkers.set('codex',f.context.agents.getWorker('codex'));f.context.agents.threadProcess=f.codex.process;f.context.agents.readyThreads=new Set(['thread']);
 const result=await f.request({provider:'codex',method:'turn/start',params:{threadId:'thread',planningMode:true,input:[{type:'text',text:'Use the selected resource'},{type:'text',text:'PRIVATE WORKFLOW FILE'}]}});
 assert.equal(result.turn.id,'synthetic-turn');
 assert.deepEqual(f.userTurns.map(({provider,projectId,params})=>[provider,projectId,params.threadId]),[['codex','registered-project','thread']]);
 const sent=f.calls.find(call=>call.method==='turn/start');assert(sent.params.input[1].text.includes('authenticated SSH connection'));assert(!JSON.stringify(sent).includes('PRIVATE WORKFLOW FILE'));assert(!JSON.stringify(sent).includes('worker is disconnected'));
});

test('a selected SSH resource without its current grant rejects turns and steering, but permits conversation start/resume',async t=>{
 const f=await fixture(t);await f.activate();for(const method of ['turn/start','turn/steer'])await assert.rejects(f.request({provider:'codex',method,params:{threadId:'thread',input:[{type:'text',text:'synthetic'}]}}),/所选 SSH 终端/);assert.equal(f.calls.length,0);
 for(const method of ['thread/start','thread/resume'])assert((await f.request({provider:'codex',method,params:method==='thread/resume'?{threadId:'thread'}:{}})).thread.id);assert.equal(f.calls.some(call=>call.method.startsWith('turn/')),false);
});

test('a different terminal grant cannot make the selected resource ready or dispatch its turn',async t=>{
 const f=await fixture(t);await f.activate();f.setReady(true,'another-session');assert.equal(f.shared.hasCurrentGrant('codex'),true);assert.equal((await f.context.scientificTools('codex')).status,'blocked');
 await assert.rejects(f.request({provider:'codex',method:'turn/start',params:{threadId:'thread',input:[{type:'text',text:'synthetic'}]}}),/所选 SSH/);assert.equal(f.calls.length,0);
});

test('selection changes during actual status observation stop a prepared turn without falling back to WSL',async t=>{
 const f=await fixture(t);await f.activate();f.setReady(true);const gate=f.delayRead(),pending=f.request({provider:'codex',method:'turn/start',params:{threadId:'thread',input:[{type:'text',text:'synthetic'}]}});await observePending(gate.entered,pending);const selection=f.context.computeResource.peek();f.context.computeResource.clear({selectionId:selection.selectionId});gate.release();await assert.rejects(pending,/compute_resource.*changed/);assert.equal(f.calls.length,0);
});

test('the internal native isolation await rechecks the resource before raw turn dispatch',async t=>{
 const f=await fixture(t);await f.activate();f.setReady(true);const entered=deferred(),ready=deferred(),bridge=new CodexBridge({strictIsolation:true,host:{constrainedRequest:(_method,params)=>params,verifyIsolation:async()=>{entered.resolve();await ready.promise;return {status:'verified'};}}});bridge.isolation={};bridge.isolationReady=true;bridge.process={kill:()=>{}};const calls=[];bridge.rawRequest=async method=>{calls.push(method);return {turn:{id:'must-not-dispatch'}};};
 const scope=f.context.resourceRouting.scope('codex','turn/start'),pending=bridge.request('turn/start',{threadId:'thread',input:[]},undefined,{assertCurrent:scope.assertCurrent});pending.catch(()=>{});await entered.promise;const selection=f.context.computeResource.peek();f.context.computeResource.clear({selectionId:selection.selectionId});ready.resolve();await assert.rejects(pending,/compute_resource_selection_changed/);assert.deepEqual(calls,[]);bridge.close();
});

test('the actual login activation route performs no worker preparation or model turn before handoff',async t=>{const f=await fixture(t);await f.activate();await new Promise(r=>setImmediate(r));assert.equal(f.events.filter(e=>e.data.method==='test/loginPreparation').length,0);assert.equal(f.calls.length,0);assert.equal(f.context.computeResource.peek().connectionId,'session');});

test('a message during service handoff is rejected before changing the conversation context',async t=>{const f=await fixture(t);await f.activate();f.setReady(true);const preparation=f.context.resourceRouting.prepareHandoff({provider:'codex',capability:'terminal',connectionId:'session',sessionId:'shell-session'}),before=f.context.workflowContext.revision();try{await assert.rejects(f.request({provider:'codex',method:'turn/start',params:{threadId:'thread',input:[{type:'text',text:'fixture'}]}}),/交接完成/);assert.equal(f.context.workflowContext.revision(),before);assert.equal(f.calls.length,0);}finally{preparation.release();}});
