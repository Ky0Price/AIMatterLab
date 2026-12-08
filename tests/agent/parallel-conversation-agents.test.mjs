import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,on} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Catalog} from '../../backend/main/workspace/catalog.mjs';
import {createChatAttachments} from '../../agent/sessions/chat-attachments.mjs';
import {ConversationAgentHub} from '../../agent/providers/conversation-agent-hub.mjs';
import {McpProviderScopes} from '../../agent/tools/provider-scope.mjs';
import {createParallelAgentWorkflowContext} from '../../agent/sessions/workflow-context.mjs';
import {selectConversation} from '../../agent/sessions/conversation-selection.mjs';
import {createAgentWakeDelivery,serviceHistory} from '../../agent/sessions/wake-delivery.mjs';
import {TerminalMcp} from '../../agent/tools/terminal-mcp.mjs';
import {createManagedComputeTools} from '../../agent/tools/managed-compute-tools.mjs';
import {createManagedComputeResources} from '../../backend/main/compute/managed-compute-resources.mjs';
import {WorkerClient} from '../../agent/tools/worker-client.mjs';
import {createAgentResourceRouting} from '../../agent/sessions/resource-routing.mjs';
import {createAgentRequests} from '../../agent/sessions/requests.mjs';
import {workspaceAgentInstructions} from '../../agent/context/agent-settings.mjs';
import {desktopFollowUpQueue} from '../../desktop/platform/follow-up-queue.mjs';
import {scheduleOwnerId} from '../../desktop/platform/schedule-owner.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
import ts from 'typescript';

class FakeBridge extends EventEmitter{
 constructor(provider){super();this.provider=provider;this.activeTurns=new Set();this.messages=new Map();this.calls=[];this.approvals=new Map();}
 start(_executable,worker){this.process={};this.worker=worker;this.info={transport:'test'};return this.info;}
 close(){if(this.process){this.process=null;this.activeTurns.clear();this.emit('event',{method:'studio/codexDisconnected',params:{}});}}
 async request(method,params){
  const {threadId}=params;this.calls.push([method,threadId]);
  if(method==='thread/start'){this.newThreadInstructions=params.developerInstructions;return {thread:{id:'new-managed',turns:[]},model:'test'};}
  if(method==='account/read')return {account:{type:'chatgpt'}};
  if(method==='thread/resume'||method==='thread/read')return {thread:{id:threadId,turns:this.messages.get(threadId)||[]},model:'test'};
  if(method==='turn/start'){
   assert.equal(this.activeTurns.size,0);
   const turn={id:'turn-'+threadId,status:'inProgress',items:[{type:'userMessage',id:'user-'+threadId,content:params.input}]};
   this.activeTurns.add(threadId);this.messages.set(threadId,[turn]);this.emit('event',{method:'turn/started',params:{threadId,turn}});return {turn};
  }
  if(method==='turn/interrupt'){this.finish(threadId,'interrupted');return {};}
  throw Error('Unexpected request '+method);
 }
 finish(threadId,status='completed'){
  const turn=this.messages.get(threadId)[0];turn.status=status;
  this.activeTurns.delete(threadId);this.emit('event',{method:'turn/completed',params:{threadId,turn}});
 }
 prompt(threadId){this.emit('event',{method:'item/tool/requestUserInput',params:{threadId,questions:[]},id:4});}
 respond(id,result){this.approvals.set(id,result);return true;}
}

function fixture({terminalGateway,catalogPort}={}){
 const values=new Map(),catalog=catalogPort??{
  get:(kind,id)=>values.get(kind)?.get(id),list:kind=>[...values.get(kind)?.values()||[]],
  put:(kind,id,value)=>{if(!values.has(kind))values.set(kind,new Map());values.get(kind).set(id,structuredClone(value));}
 };
 const rows=[['codex','alpha'],['codex','beta'],['deepseek','gamma']];
 for(const [provider,threadId]of rows){
  const taskId='task-'+threadId,id=provider+':'+threadId,projectId='project-'+threadId;
  catalog.put('conversation',id,{id,provider,threadId,projectId,taskId});
  catalog.put('agent-task',taskId,{id:taskId,provider,threadId,projectId});
 }
 const records={deleted:()=>false,conversation:(provider,id)=>catalog.get('conversation',provider+':'+id),bound:(provider,id)=>catalog.get('agent-task',records.conversation(provider,id)?.taskId),read:id=>catalog.get('agent-task',id),failedTurn:()=>{},prepareTurnState(_provider,value){const {planningMode,reviewMode,studioTaskId,...params}=value;return {params,interaction:{planningMode,reviewMode,workflow:{private:'unverified workflow metadata'}}};}};
 const context=createParallelAgentWorkflowContext({records,selectedProvider:()=>agents.foregroundProvider,activeDraftTurn:scope=>agents.workflowDraftTurn(scope)});
 const worker=new WorkerClient();
 const routing=createAgentResourceRouting({worker,terminal:()=>terminalGateway,managed:()=>({}),agents:()=>agents});
 const scopes=new McpProviderScopes(),base={url:'http://127.0.0.1:41411',tokens:{mcp:'test-root-bearer'}};scopes.bind(base);
 const agents=new ConversationAgentHub({authCodex:new FakeBridge('codex-auth'),createCodex:()=>new FakeBridge('codex'),root:'.',catalog,vault:{get:()=>null},settings:()=>({codexPath:'test'}),
  apiBridgeFactories:{deepseek:options=>{const bridge=new FakeBridge('deepseek');bridge.start=()=>FakeBridge.prototype.start.call(bridge,null,options.worker());return bridge;}},
  worker:(provider,sessionId)=>terminalGateway?routing.sessionConnection(provider,sessionId,context):scopes.connection(provider,base,sessionId),
  releaseWorker:(provider,sessionId)=>{if(terminalGateway){worker.revokeProvider(provider,sessionId);terminalGateway.revokeProvider(provider,sessionId);}else scopes.revoke(provider,sessionId);},
  bindWorkerContext:(provider,value,options)=>terminalGateway?routing.bindWorkerContext(provider,value,options):scopes.bindContext(provider,value,options),
  runSession:(identity,run)=>context.runInSession(identity,run),dropSession:id=>context.dropSession(id)
 });
 const events=[];agents.on('event',event=>events.push(event));
 async function activate(provider,threadId){
  await agents.runInConversation(provider,threadId,async()=>{
   const ticket=context.begin(provider,threadId);
   await context.synchronize(ticket,(p,value)=>agents.selectContext(p,value));
   await agents.connect(provider,{threadId});
   await agents.rpc(provider,'thread/resume',{threadId});
  });
  return agents.bridge(provider,threadId);
 }
 const select=(provider,threadId)=>selectConversation({catalog,records,workflowContext:context,agents,assertIdle:()=>{throw Error('Global busy gate');}},{id:provider+':'+threadId});
 const lease=(provider,bridge)=>scopes.authenticate({pathname:'/providers/'+provider+'/mcp',host:'127.0.0.1:41411',authorization:'Bearer '+bridge.worker.tokens.mcp});
 const send=(provider,threadId,text='test turn')=>agents.runInConversation(provider,threadId,()=>agents.rpc(provider,'turn/start',{threadId,input:[{type:'text',text}]}),{claimTurn:true});
 return {agents,catalog,context,records,select,activate,lease,send,events};
}

function productionRequests(f,{acquire=async()=>{},recordUserTurn=()=>{},getAttachments}={}){
 return createAgentRequests({getAttachments,runtime:()=>({
  agents:f.agents,catalog:f.catalog,taskRecords:f.records,workflowContext:f.context,recordUserTurn,
  privateAccess:{assertTask:()=>assert.fail('No unrelated default worker policy must be consulted')},
  worker:{},sharedTerminal:{},resourceRouting:{capture:()=>({resources:[],assertCurrent(){}}),scopedWorkerConnection:()=>null,turnContext:()=> 'Use list_compute_resources.'},
  conversationTerminals:{acquire,pendingForNewConversation:()=>null},
  scientificSkills:{router:{routes:new Map()},context:{},resolvePolicy:async()=>({state:'legacy_unconfigured'})},
  skillGuidanceScope:()=>({}),emit:(_channel,event)=>f.events.push(event)
 })});
}

test('production requests admit draft saving only in the live original human turn',async t=>{
 const f=fixture();t.after(()=>f.agents.close());
 const owner=f.records.conversation('codex','alpha');
 f.catalog.put('conversation',owner.id,{...owner,taskId:null});
 const bridge=await f.activate('codex','alpha'),request=productionRequests(f);
 const beta=await f.activate('codex','beta');
 const alphaScope=()=>f.agents.captureToolScope(f.lease('codex',bridge));
 const betaScope=()=>f.agents.captureToolScope(f.lease('codex',beta));
 const text='Consolidate what we agreed on; leave the final setting open.';
 const send=options=>request({provider:'codex',method:'turn/start',params:{threadId:'alpha',input:[{type:'text',text}]}},options);
 const before=alphaScope();assert.equal(f.agents.workflowDraftTurn(before),null);
 await f.select('codex','alpha');await send();
 const live=alphaScope();assert.equal(before.checkCurrent(),false);assert.equal(f.agents.workflowDraftTurn(before),null);
 assert.equal(f.agents.workflowDraftTurn(live).request,text);
 assert.equal(f.agents.workflowDraftTurn(betaScope()),null);
 await f.select('codex','beta');assert.equal(f.agents.workflowDraftTurn(live).request,text);
 bridge.finish('alpha');assert.equal(f.agents.workflowDraftTurn(live),null);
});

test('the real request factory uses the original main session and tool lease for a background queued reply',async t=>{
 const f=fixture(),userTurns=[];
 t.after(()=>f.agents.close());
 const auth=productionRequests(f,{
  acquire:async()=>assert.fail('Background follow-ups must not acquire a foreground terminal'),
  recordUserTurn:({params})=>userTurns.push(params.threadId),
 });
 await f.select('codex','alpha');const a=await f.activate('codex','alpha');await f.send('codex','alpha');
 const previous=a.request.bind(a);
 a.request=async(method,params,timeout,options)=>{
  if(method!=='turn/start')return previous(method,params,timeout,options);
  options.assertCurrent();
  assert.equal(f.context.current().threadId,'alpha');
  assert.equal(f.lease('codex',a).threadId,'alpha');
  assert.equal(params.clientUserMessageId,'queued-alpha-once');
  const turn={id:'queued-alpha-reply',status:'inProgress',items:[{type:'userMessage',id:params.clientUserMessageId,content:params.input}]};
  a.messages.set('alpha',[turn]);a.activeTurns.add('alpha');
  a.emit('event',{method:'turn/started',params:{threadId:'alpha',turn}});
  return {turn};
 };
 const queue=desktopFollowUpQueue({catalog:f.catalog,agents:f.agents,records:f.records,worker:{},workflowContext:f.context,
  resourceRouting:{followUpBinding:()=>({selection:null})},request:auth});
 const observe=event=>queue.observe(event);f.agents.on('event',observe);
 t.after(()=>{queue.close();f.agents.off('event',observe);});
 await queue.request({provider:'codex',threadId:'alpha',action:'enqueue',after:'turn-alpha',item:{
  id:'queued-alpha-once',text:'Continue original authorized chat',planningMode:false,newWorkflow:false,
 }});
 await f.select('codex','beta');const b=await f.activate('codex','beta');
 a.finish('alpha');
 for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(userTurns,['alpha']);
 assert.equal(f.context.current().threadId,'beta');
 assert.equal(f.agents.activeTurn('codex','alpha'),'queued-alpha-reply');
 assert.equal(b.calls.some(([method])=>method==='turn/start'),false);
 assert.deepEqual((await queue.request({provider:'codex',threadId:'alpha',action:'read'})).queue.items,[]);
});

test('a queued file is resolved by the real request factory from its original conversation, with B foreground',async t=>{
 const parent=fs.realpathSync(os.tmpdir()),root=fs.mkdtempSync(path.join(parent,'studio-queue-files-'));
 assert.equal(path.dirname(root),parent);
 const catalog=new Catalog(root),f=fixture({catalogPort:catalog}),attachments=createChatAttachments({catalog});
 t.after(()=>{f.agents.close();catalog.db.close();fs.rmSync(root,{recursive:true,force:true});});
 const file=(threadId,name,text)=>attachments.stage({provider:'codex',threadId,
  files:[{name,text,size:Buffer.byteLength(text),mimeType:'text/plain'}]})[0];
 const original=file('alpha','alpha-log.txt','exact original log excerpt');
 const foreign=file('beta','beta-log.txt','foreign log excerpt');
 const request=productionRequests(f,{getAttachments:()=>attachments});
 await f.select('codex','alpha');const a=await f.activate('codex','alpha');await f.send('codex','alpha');
 const prior=a.request.bind(a),wire=[];
 a.request=async(method,params,timeout,options)=>{
  if(method!=='turn/start')return prior(method,params,timeout,options);
  options.assertCurrent();wire.push(params);
  return {turn:{id:'queued-file-receipt',status:'inProgress'}};
 };
 const queue=desktopFollowUpQueue({catalog,agents:f.agents,records:f.records,worker:{},workflowContext:f.context,
  resourceRouting:{followUpBinding:()=>({selection:null})},request,validateFiles:(owner,files)=>attachments.refsFor(owner,files.map(file=>file.id))});
 const observe=event=>queue.observe(event);f.agents.on('event',observe);
 t.after(()=>{queue.close();f.agents.off('event',observe);});
 const enqueue=(id,file)=>queue.request({provider:'codex',threadId:'alpha',action:'enqueue',after:'turn-alpha',
  item:{id,text:'Read the original excerpt',planningMode:false,newWorkflow:false,files:[file]}});
 await assert.rejects(enqueue('foreign-file-request',foreign),/在原对话中找不到/);
 await enqueue('queued-local-file',original);
 await f.select('codex','beta');await f.activate('codex','beta');
 a.finish('alpha');
 for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal(wire.length,1);
 assert.equal(wire[0].threadId,'alpha');
 assert.equal('studioAttachments' in wire[0],false);
 assert.match(JSON.stringify(wire[0].input),/exact original log excerpt/);
 assert.doesNotMatch(JSON.stringify(wire[0].input),/foreign log excerpt/);
 assert.equal(f.context.current().threadId,'beta');
});

test('normal request admission overlaps same- and cross-provider preparation with no default worker and hides unverified workspace data',async t=>{
 const f=fixture();t.after(()=>f.agents.close());
 await f.select('codex','alpha');const a=await f.activate('codex','alpha');
 let release,entered;
 const held=new Promise(resolve=>entered=resolve),userTurns=[];
 const request=productionRequests(f,{acquire:async(_provider,owner)=>{
  if(owner.threadId==='alpha'){entered();await new Promise(resolve=>release=resolve);}
 },recordUserTurn:value=>userTurns.push([value.provider,value.params.threadId])});
 const start=(provider,threadId)=>request({provider,method:'turn/start',params:{threadId,input:[{type:'text',text:'Inspect the authorized managed service'},{type:'text',text:'[Studio workspace context]\nunverified private context'}]}});
 const preparing=start('codex','alpha');await held;
 try{
  await assert.rejects(start('codex','alpha'),/already has a reply/);
  await f.select('codex','beta');await f.activate('codex','beta');await start('codex','beta');
  await f.select('deepseek','gamma');await f.activate('deepseek','gamma');await start('deepseek','gamma');
  assert.deepEqual(f.agents.turnStates().map(({threadId,phase})=>[threadId,phase]),[['alpha','preparing'],['beta','working'],['gamma','working']]);
 }finally{release();}
 await preparing;
 assert.deepEqual(userTurns,[['codex','alpha'],['codex','beta'],['deepseek','gamma']]);
 const wire=JSON.stringify(a.messages.get('alpha'));
 assert.match(wire,/list_compute_resources/);assert.doesNotMatch(wire,/unverified private context|unverified workflow metadata/);
 await request({provider:'codex',method:'turn/interrupt',params:{threadId:'alpha',turnId:'turn-alpha'}});
 assert(f.agents.isBusy('codex','beta'));assert(f.agents.isBusy('deepseek','gamma'));
 const account=await request({provider:'codex',method:'account/read',params:{}});
 assert.equal(account.account.type,'chatgpt');assert.equal(f.agents.bridge('codex','beta').process!==null,true);
});

test('a plain fresh conversation opens and prompts without a selected resource or local worker',async t=>{
 const f=fixture();t.after(()=>f.agents.close());
 const request=productionRequests(f);
 await f.agents.connect('codex');
 const started=await request({provider:'codex',method:'thread/start',params:{}});
 assert.equal(started.thread.id,'new-managed');
 await request({provider:'codex',method:'turn/start',params:{threadId:started.thread.id,input:[{type:'text',text:'Which compute resources are available?'}]}});
 const bridge=f.agents.bridge('codex',started.thread.id);
 assert.match(JSON.stringify(bridge.messages.get(started.thread.id)),/Use list_compute_resources/);
});

test('6b21c5bd: a resource answer binds only after the provider accepts its original conversation turn',()=>checkGenerated(async ({index,integer,pick})=>{
 const [provider,threadId]=pick([['codex','alpha'],['codex','beta'],['deepseek','gamma']]);
 const requestId=integer(100,10000),label=`使用「集群 ${index}」(ssh:fixture-${index})`,decline='只看方案';
 const chosen=[],f=fixture();
 try{
  f.agents.options.bindResourceQuestion=(scope,question)=>{
   assert.equal(scope.threadId,threadId);assert(scope.checkCurrent());assert.deepEqual(question.labels,[label,decline]);
   return value=>{if(scope.checkCurrent()&&value===label)chosen.push(value);};
  };
  await f.select(provider,threadId);const bridge=await f.activate(provider,threadId);await f.send(provider,threadId);
  const offer=(id,turnId)=>bridge.emit('event',{id,method:'item/tool/requestUserInput',params:{threadId,turnId,
   questions:[{id:'resource',question:'使用哪个集群？',options:[{label},{label:decline}]}]}});
  const response=value=>({answers:{resource:{answers:[value]}}});
  offer(requestId,`stale-turn-${index}`);
  assert.throws(()=>f.agents.respond(provider,threadId,requestId,response(label)),/no longer belongs/);
  assert.deepEqual(chosen,[]);
  offer(requestId+1,`turn-${threadId}`);
  const respond=bridge.respond;bridge.respond=()=>{throw Error('Provider rejected answer');};
  assert.throws(()=>f.agents.respond(provider,threadId,requestId+1,response(label)),/rejected/);assert.deepEqual(chosen,[]);
  bridge.respond=respond;
  f.agents.respond(provider,threadId,requestId+1,response(decline));assert.deepEqual(chosen,[]);
  offer(requestId+2,`turn-${threadId}`);f.agents.respond(provider,threadId,requestId+2,response(label));
  assert.deepEqual(chosen,[label]);
  assert.throws(()=>f.agents.respond(provider,threadId,requestId+2,response(label)),/no longer belongs/);
 }finally{f.agents.close();}
}));

for(const [provider,threadId] of [['codex','alpha'],['deepseek','gamma']])test(provider+' composer selection is bound to the accepted question and its original turn',async t=>{
 const f=fixture(),submitted=[];t.after(()=>f.agents.close());
 const label='使用「测试机」(ssh:fixture)';
 f.agents.options.bindResourceQuestion=(scope,question)=>{
  assert.equal(scope.threadId,threadId);assert(scope.checkCurrent());assert.deepEqual(question.labels,[label,'只看方案']);
  return value=>{if(scope.checkCurrent()&&value===label)submitted.push(value);};
 };
 await f.select(provider,threadId);const b=await f.activate(provider,threadId);await f.send(provider,threadId);
 const emit=(id,turnId='turn-'+threadId)=>b.emit('event',{id,method:'item/tool/requestUserInput',params:{threadId,turnId,
  questions:[{id:'answer',question:'使用哪个集群？',options:[{label},{label:'只看方案'}]}]}});
 const answer={answers:{answer:{answers:[label]}}};
 emit(100,'stale-turn');assert.throws(()=>f.agents.respond(provider,threadId,100,answer),/no longer belongs/);assert.deepEqual(submitted,[]);
 emit(101);const view=await f.agents.rpc(provider,'thread/read',{threadId,includeTurns:true});
 assert.doesNotThrow(()=>structuredClone(view.studioSession.requests));assert.deepEqual(submitted,[]);
 const respond=b.respond;b.respond=()=>{throw Error('Provider rejected this answer');};
 assert.throws(()=>f.agents.respond(provider,threadId,101,answer),/rejected/);assert.deepEqual(submitted,[]);
 b.respond=respond;f.agents.respond(provider,threadId,101,answer);assert.deepEqual(submitted,[label]);
 assert.throws(()=>f.agents.respond(provider,threadId,101,answer),/no longer belongs/);
});

test('same-provider and cross-provider turns keep independent processes, scope, questions and interrupt ownership',async t=>{
 const f=fixture();t.after(()=>f.agents.close());
 await f.select('codex','alpha');
 const a=await f.activate('codex','alpha');await f.send('codex','alpha');
 const aScope=f.lease('codex',a);
 await f.select('codex','beta');
 const b=await f.activate('codex','beta');await f.send('codex','beta');
 await f.select('deepseek','gamma');
 const c=await f.activate('deepseek','gamma');await f.send('deepseek','gamma');
 const bScope=f.lease('codex',b);
 assert.notEqual(a,b);assert.notEqual(a.worker.tokens.mcp,b.worker.tokens.mcp);
 assert.equal(aScope.checkCurrent(),true);assert.equal(bScope.checkCurrent(),true);
 assert.equal(f.context.current().threadId,'gamma');
 assert.equal(f.agents.runForScope(aScope,()=>f.context.runForScope(aScope,()=>f.context.assertScope(aScope).id)),'task-alpha');
 assert.equal(f.agents.runForScope(bScope,()=>f.context.runForScope(bScope,()=>f.context.assertScope(bScope).id)),'task-beta');
 assert.throws(()=>f.context.assertScope({...bScope,taskId:'task-alpha'}),/no longer owns/);
 assert.deepEqual(f.agents.turnStates().map(({threadId})=>threadId),['alpha','beta','gamma']);
 a.prompt('alpha');b.prompt('beta');
 const view=await f.agents.rpc('codex','thread/read',{threadId:'alpha',includeTurns:true});
 assert.equal(view.studioSession.requests[0].params.threadId,'alpha');
 f.agents.respond('codex','beta',4,{answer:'only beta'});
 assert.deepEqual(a.approvals.size,0);assert.deepEqual(b.approvals.get(4),{answer:'only beta'});
 await assert.rejects(f.agents.rpc('codex','turn/interrupt',{threadId:'alpha',turnId:'turn-beta'}),/no longer active/);
 await f.agents.rpc('codex','turn/interrupt',{threadId:'alpha',turnId:'turn-alpha'});
 assert.equal(f.agents.isBusy('codex','alpha'),false);assert.equal(f.agents.isBusy('codex','beta'),true);assert.equal(f.agents.isBusy('deepseek','gamma'),true);
 assert.equal(c.calls.some(call=>call[0]==='turn/interrupt'),false);
 assert.equal(f.events.findLast(event=>event.method==='turn/completed').params.threadId,'alpha');
});

test('the authenticated MCP acquisition holds a desktop picker in its owning turn across providers',async t=>{
 const profile={id:'fixture',kind:'ssh',name:'测试机',version:1,host:'fixture.invalid',port:22,username:'fixture',ssh_client:'ssh'};
 const ref={connectionId:'fixture-connection',profileId:profile.id,profileVersion:1};
 const resource_id='ssh:'+profile.id,receiptArgs={resource_id,access:'service'};
 const resources=createManagedComputeResources({profiles:{read:({id})=>id===profile.id?profile:null},authorizeTerminal:()=>true,
  terminal:{connections:{state:async()=>({...ref,status:'authenticated',authentication:'verified',capabilities:{multiplex:true}})}},
  services:{ssh:async()=>({id:'fixture-service',generation:'fixture-generation',verify:async()=>{}})}
 });
 const bothWaiting=Promise.withResolvers();let requests=0;
 const gateway=createManagedComputeTools({resources,requestResourceChoice(scope,receipt,options){
  const pending=f.agents.requestComputeResource(scope,receipt,{...options,title:'选择本次操作的计算资源'});
  if(scope.threadId==='alpha'&&++requests===2)bothWaiting.resolve();
  return pending;
 }});
 const terminal=new TerminalMcp({terminal:{tools:()=>[]},desktopTools:gateway,
  runScope:(scope,run)=>f.agents.runForScope(scope,()=>f.context.runForScope(scope,run)),captureScope:scope=>f.agents.captureToolScope(scope)});
 const f=fixture({terminalGateway:terminal});
 t.after(async()=>{f.agents.close();terminal.close();await resources.stop();});
 await terminal.start();await resources.publish(ref);await resources.refreshService(ref);
 async function begin(provider,threadId){
  const bridge=await f.activate(provider,threadId),text='检查我的计算环境';
  resources.recordUserTurn({...f.context.currentFor(provider,threadId),text,turnId:'human-'+threadId});
  await f.send(provider,threadId,text);
  return bridge.worker;
 }
 const nextEvent=async predicate=>{
  for await(const [event] of on(f.agents,'event',{signal:AbortSignal.timeout(7000)}))if(predicate(event))return event;
 };
 const offer=threadId=>nextEvent(e=>e.method==='item/tool/requestUserInput'&&e.params.threadId===threadId);
 async function call(connection,name,args,signal){
  const response=await fetch(connection.url+'/mcp',{method:'POST',signal,headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
  assert.equal(response.status,200);
  return JSON.parse((await response.json()).result.content[0].text);
 }
 const alpha=await begin('codex','alpha'),gamma=await begin('deepseek','gamma');
 assert.equal((await call(alpha,'list_compute_resources',{})).resources[0].resourceId,resource_id);
 const offeredAlpha=offer('alpha'),first=call(alpha,'acquire_compute_resource',receiptArgs),duplicate=call(alpha,'acquire_compute_resource',receiptArgs);
 const a=await offeredAlpha;await bothWaiting.promise;
 const alphaHistory=await f.agents.rpc('codex','thread/read',{threadId:'alpha'});
 assert.equal(alphaHistory.studioSession.requests.length,1);
 assert.deepEqual(alphaHistory.studioSession.requests[0],a);
 assert.equal(a.params.turnId,'turn-alpha');
 const q=a.params.questions[0];assert.deepEqual(q.options,[{label:profile.name}]);
 assert.deepEqual(resources.capture('codex','alpha').resources,[]);

 const controller=new AbortController(),offeredGamma=offer('gamma'),waiting=call(gamma,'acquire_compute_resource',receiptArgs,controller.signal);
 const g=await offeredGamma,answer={answers:{[q.id]:{answers:[profile.name]}}};
 assert.notEqual(g.id,a.id);
 assert.throws(()=>f.agents.respond('deepseek','gamma',a.id,answer),/no longer belongs/);
 const closed=nextEvent(e=>e.method==='serverRequest/resolved'&&e.params.requestId===g.id),aborted=assert.rejects(waiting,{name:'AbortError'});
 controller.abort();await aborted;await closed;
 assert.throws(()=>f.agents.respond('deepseek','gamma',g.id,answer),/no longer belongs/);
 assert.deepEqual(resources.capture('deepseek','gamma').resources,[]);

 f.agents.respond('codex','alpha',a.id,answer);
 const selected=await first;
 assert.equal(selected.status,'target_selected');assert.deepEqual(selected.retry,receiptArgs);
 assert.deepEqual(await duplicate,selected);
 assert.deepEqual(resources.capture('codex','alpha').resources,[]);
 assert.equal((await call(alpha,'acquire_compute_resource',selected.retry)).status,'acquired');
 assert.equal(f.agents.activeTurn('codex','alpha'),'turn-alpha');
 assert.equal(f.agents.bridge('codex','alpha').approvals.size,0);

 const offeredAgain=offer('gamma'),interrupted=call(gamma,'acquire_compute_resource',receiptArgs);
 const retryQuestion=await offeredAgain;
 await f.agents.rpc('deepseek','turn/interrupt',{threadId:'gamma',turnId:'turn-gamma'});
 assert.equal((await interrupted).message,'managed_compute_choice_interrupted');
 assert.throws(()=>f.agents.respond('deepseek','gamma',retryQuestion.id,answer),/no longer belongs/);
});

test('operation confirmation stays with its originating turn until approval, decline or interruption',async t=>{
 const f=fixture();t.after(()=>f.agents.close());
 const bridge=await f.activate('codex','alpha');
 await f.activate('deepseek','gamma');
 await f.send('codex','alpha');await f.send('deepseek','gamma');
 const scope=f.agents.captureToolScope(f.lease('codex',bridge));
 const operation={message:'Read this file?',details:{source:'fixture-input.xyz'}};
 const ask=()=>f.agents.requestOperationApproval(scope,operation);
 const last=()=>f.events.findLast(event=>event.method==='mcpServer/elicitation/request');
 const approved={action:'accept',content:{}};
 const pending=ask(),first=last();
 assert.equal(first.params.turnId,'turn-alpha');
 assert.deepEqual(f.agents.historySession('codex','alpha').requests,[first]);
 await assert.rejects(ask(),/operation_approval_pending/);
 assert.throws(()=>f.agents.respond('deepseek','gamma',first.id,approved),/belongs to this conversation/);
 assert.throws(()=>f.agents.respond('codex','alpha',first.id,{...approved,content:{source:'another-file'}}),/Invalid confirmation/);
 f.agents.respond('codex','alpha',first.id,approved);
 assert.equal(await pending,true);assert.deepEqual(f.agents.historySession('codex','alpha').requests,[]);
 assert.equal(bridge.approvals.size,0);

 const denied=assert.rejects(ask(),/operation_declined_by_user/),second=last();
 f.agents.respond('codex','alpha',second.id,{action:'decline',content:null});await denied;
 await assert.rejects(ask(),/operation_declined_by_user/);assert.equal(last(),second);

 const interrupted=assert.rejects(f.agents.requestOperationApproval(scope,{...operation,details:{source:'fixture-two.xyz'}}),/operation_approval_interrupted/),third=last();
 await f.agents.rpc('codex','turn/interrupt',{threadId:'alpha',turnId:'turn-alpha'});await interrupted;
 assert.throws(()=>f.agents.respond('codex','alpha',third.id,approved),/belongs to this conversation/);
 assert.deepEqual(f.agents.historySession('deepseek','gamma').requests,[]);
});

test('a completed reply cannot reopen or modify its conversation during the next reply',async t=>{
 const f=fixture();t.after(()=>f.agents.close());
 await f.select('codex','alpha');
 const bridge=await f.activate('codex','alpha');
 await f.send('codex','alpha');
 await f.agents.rpc('codex','turn/interrupt',{threadId:'alpha',turnId:'turn-alpha'});
 const terminal=f.events.findLast(event=>event.method==='turn/completed');
 assert.equal(terminal.params.turn.status,'interrupted');
 assert.equal(terminal.params.studioTurnBusy,false);
 assert.equal(f.agents.isBusy('codex','alpha'),false);
 const emit=(method,params)=>bridge.emit('event',{method,params:{threadId:'alpha',...params}});
 emit('turn/started',{turn:{id:'next-turn'}});
 const before=f.events.length;
 emit('turn/started',{turn:{id:'turn-alpha'}});
 emit('turn/completed',{turn:{id:'turn-alpha',status:'interrupted'}});
 emit('item/agentMessage/delta',{turnId:'turn-alpha',itemId:'old-answer',delta:'late output'});
 emit('error',{turnId:'turn-alpha',error:{message:'late failure'}});
 assert.equal(f.events.length,before);
 assert.deepEqual(f.agents.turnStates().map(state=>state.turnId),['next-turn']);
 emit('turn/completed',{turn:{id:'next-turn',status:'completed'}});
 assert.equal(f.agents.isBusy('codex','alpha'),false);
});

test('4253231a: cold model tool discovery binds the saved conversation before receiving a tool lease',()=>{
 const source=fs.readFileSync(new URL('../../desktop/main.mjs',import.meta.url),'utf8');
 const tree=ts.createSourceFile('main.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
 let workerCallback;
 function locate(node){
  if(ts.isNewExpression(node)&&node.expression.getText(tree)==='ConversationAgentHub'){
   const config=node.arguments?.[0];
   workerCallback=config?.properties?.find(prop=>prop.name?.getText(tree)==='worker')?.initializer?.getText(tree);
  }
  ts.forEachChild(node,locate);
 }
 locate(tree);assert(workerCallback);
 return checkGenerated(({integer,pick,index})=>{
  const provider=pick(['deepseek','qwen','compatible']),sessionId=`session-${index}-${integer(100,999)}`;
  const context={threadId:`chat-${index}`,projectId:`project-${index}`,taskId:`task-${index}`,environmentId:`env-${index}`,inputRoot:`/fixture/${index}`};
  const scopes=new McpProviderScopes(),base={url:'http://127.0.0.1:41411',tokens:{mcp:'inert-test-base'}};scopes.bind(base);
  const terminal={bindProviderContext:(p,value,options)=>scopes.bindContext(p,value,options),
   providerConnection:(p,id)=>scopes.connection(p,base,id)};
  const resourceRouting=createAgentResourceRouting({managed:()=>({}),terminal:()=>terminal,worker:{bindProviderContext(){}}});
  const workflowContext={current:()=>({...context,provider}),sessionId:()=>sessionId};
  const connect=new Function('resourceRouting','workflowContext',`return (${workerCallback});`)(resourceRouting,workflowContext);
  const first=connect(provider,sessionId);
  const authenticate=connection=>scopes.authenticate({pathname:`/providers/${provider}/mcp`,host:'127.0.0.1:41411',authorization:`Bearer ${connection.tokens.mcp}`});
  const lease=authenticate(first);
  assert.deepEqual(Object.fromEntries(Object.keys(context).map(key=>[key,lease?.[key]])),context);
  assert.equal(lease.sessionId,sessionId);
  scopes.revoke(provider,sessionId);assert.equal(authenticate(first),null);
  const second=connect(provider,sessionId);
  assert.deepEqual(second.context,context);assert.notEqual(second.tokens.mcp,first.tokens.mcp);
  assert.throws(()=>connect(provider,`foreign-${sessionId}`),/no longer belongs/);
 });
});

test('tool discovery binds the saved conversation on a cold connect and explicit reconnect',async t=>{
 let f;
 const scopes=[];
 const terminal=new TerminalMcp({
  terminal:{tools:()=>[]},captureScope:scope=>f.agents.captureToolScope(scope),
  runScope:(scope,run)=>f.agents.runForScope(scope,()=>f.context.runForScope(scope,()=>{
   scopes.push([scope.threadId,scope.taskId,scope.projectId,f.context.current().threadId]);
   return run();
  }))
 });
 await terminal.start();t.after(()=>terminal.close());
 f=fixture({terminalGateway:terminal});t.after(()=>f.agents.close());
 async function list(connection){
  const response=await fetch(connection.url+'/mcp',{method:'POST',
   headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})
  });
  await response.text();return response.status;
 }
 await f.select('deepseek','gamma');
 await f.agents.connect('deepseek',{threadId:'gamma'});
 const bridge=f.agents.bridge('deepseek','gamma'),original=bridge.worker;
 assert.equal(await list(original),200);
 await f.select('codex','beta');
 f.agents.disconnect('deepseek','gamma');
 assert.equal(await list(original),403);
 await f.agents.connect('deepseek',{threadId:'gamma'});
 assert.equal(await list(bridge.worker),200);
 assert.equal(await list(original),403);
 const expected=['gamma','task-gamma','project-gamma','gamma'];
 assert.deepEqual(scopes,[expected,expected]);
 assert.equal(f.context.current().threadId,'beta');
 assert.deepEqual(bridge.calls,[]);
});

test('parallel loopback calls hold exact same-provider leases when the visible chat changes',async t=>{
 let f,finish,entered;
 const started=new Promise(resolve=>entered=resolve);
 const terminal=new TerminalMcp({terminal:{tools:()=>[]},captureScope:scope=>f.agents.captureToolScope(scope),runScope:(scope,run)=>f.agents.runForScope(scope,()=>f.context.runForScope(scope,run)),desktopTools:{
  owns:name=>name==='fixture_scope',tools:()=>[],async call(_name,_args,scope){
   const before=f.context.assertScope(scope).id;
   if(scope.threadId==='alpha'){entered();await new Promise(resolve=>finish=resolve);}
   return {task:f.context.assertScope(scope).id,before};
  }
 }});
 await terminal.start();t.after(()=>terminal.close());
 f=fixture({terminalGateway:terminal});t.after(()=>f.agents.close());
 const call=async bridge=>{
  const result=await fetch(bridge.worker.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+bridge.worker.tokens.mcp,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'fixture_scope',arguments:{}}})});
  assert.equal(result.status,200);return JSON.parse((await result.json()).result.content[0].text);
 };
 await f.select('codex','alpha');const a=await f.activate('codex','alpha');await f.send('codex','alpha');
 const delayed=call(a);await started;
 try{
  await f.select('codex','beta');const b=await f.activate('codex','beta');await f.send('codex','beta');
  assert.deepEqual(await call(b),{task:'task-beta',before:'task-beta'});
 }finally{finish();}
 assert.deepEqual(await delayed,{task:'task-alpha',before:'task-alpha'});
});

test('one wake is admitted in its own idle conversation and reconciled with native history once',async t=>{
 const f=fixture();t.after(()=>f.agents.close());
 await f.select('codex','beta');
 const a=await f.activate('codex','alpha');await f.send('codex','alpha');
 let dispatched=0;
 const requests=productionRequests(f,{recordUserTurn:()=>assert.fail('A service wake cannot create an authorized human turn')});
 const wake=createAgentWakeDelivery({agents:f.agents,catalog:f.catalog,dispatch:async(value,authority)=>{
  assert.equal(authority.notification.threadId,'alpha');assert.equal(f.context.current().threadId,'alpha');
  dispatched++;
  return requests(value,authority);
 }});
 const delivery={id:'delivery-1',scheduleId:'schedule-1',scope:{provider:'codex',threadId:'alpha',taskId:'task-alpha',projectId:'project-alpha'},text:'Check the scheduled observation.'};
 assert.equal(await wake(delivery),false);
 assert.equal(dispatched,0);
 a.finish('alpha');
 const task=f.records.bound('codex','alpha');
 f.catalog.put('agent-task',task.id,{...task,authoring:{projectId:'new-project'}});
 assert.equal(await wake(delivery),'discarded');
 f.catalog.put('agent-task',task.id,task);
 assert.equal(await wake(delivery),true);assert.equal(await wake(delivery),true);
 assert.equal(dispatched,1);assert.equal(f.context.current().threadId,'beta');
 assert.equal(f.agents.turnOrigin('codex','alpha'),'service');
 const history=serviceHistory(f.catalog,'codex','alpha',a.messages.get('alpha'));
 assert.deepEqual(history.flatMap(turn=>turn.items).map(({id,text,type})=>[id,text,type]),[['service:delivery-1',delivery.text,'serviceMessage']]);
 assert.equal(f.events.filter(event=>event.method==='studio/serviceNotification').length,1);
 assert.equal(serviceHistory(f.catalog,'codex','beta').length,0);
});

test('a scheduled wake in ordinary chat uses its project-bound conversation owner and never creates a workflow',async t=>{
 const f=fixture();t.after(()=>f.agents.close());
 const chat={provider:'codex',threadId:'plain',projectId:'project-alpha',taskId:null};
 f.catalog.put('conversation','codex:plain',{...chat,id:'codex:plain'});
 await f.select('codex','beta');
 const bridge=await f.activate(chat.provider,chat.threadId);
 const dispatch=productionRequests(f,{recordUserTurn:()=>assert.fail('A scheduled wake cannot create human authorization')});
 const wake=createAgentWakeDelivery({catalog:f.catalog,agents:f.agents,dispatch});
 const delivery={id:'plain-due',scheduleId:'plain-plan',text:'Read the scheduled observation.',
  scope:{...chat,taskId:scheduleOwnerId(chat)}};
 assert.equal(await wake({...delivery,scope:{...delivery.scope,taskId:'unrelated-workflow'}}),'discarded');
 f.catalog.put('conversation','codex:plain',{...chat,projectId:'other-project',id:'codex:plain'});
 assert.equal(await wake(delivery),'discarded');
 f.catalog.put('conversation','codex:plain',{...chat,id:'codex:plain'});
 assert.equal(await wake(delivery),true);
 assert.equal(await wake(delivery),true);
 assert.equal(f.catalog.get('agent-service-notification',delivery.id).status,'acknowledged');
 assert.equal(bridge.calls.filter(([method])=>method==='turn/start').length,1);
 assert.equal(f.agents.turnOrigin('codex','plain'),'service');
 assert.equal(f.records.bound('codex','plain'),undefined);
 assert.equal(f.context.current().threadId,'beta');
});

test('the relocated personal library reaches new native conversations without restarting active sessions',async t=>{
 const f=fixture();t.after(()=>f.agents.close());
 const prior='D:/Profile fixture/prior user',current='D:/Profile fixture/current user';
 f.agents.updateInstructions(workspaceAgentInstructions(null,prior));
 await f.select('codex','alpha');const alpha=await f.activate('codex','alpha');await f.send('codex','alpha');
 await f.select('codex','beta');const beta=await f.activate('codex','beta');await f.send('codex','beta');
 const original=[alpha.process,beta.process];
 f.agents.updateInstructions(workspaceAgentInstructions(null,current));
 assert.deepEqual([alpha.process,beta.process],original);assert(f.agents.isBusy('codex','alpha'));assert(f.agents.isBusy('codex','beta'));
 f.agents.selectForeground('codex',null);await f.agents.connect('codex');
 const request=productionRequests(f),created=await request({provider:'codex',method:'thread/start',params:{}});
 const instruction=f.agents.bridge('codex',created.thread.id).newThreadInstructions;
 assert(instruction.includes(JSON.stringify(current)));assert(!instruction.includes(prior));
 assert.match(instruction,/project_skill_catalog/);assert.match(instruction,/conflict/i);
});
