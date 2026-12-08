import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {EventEmitter} from 'node:events';
import {DshBridge,dshPublicItemId} from '../../agent/providers/dsh.mjs';
import {DSH_SUBAGENT_TOOLS,apply as applyDshPolicy} from '../../agent/providers/dsh-policy.mjs';
import {prepareApiDshProfile,prepareDshProfile} from '../../desktop/platform/dsh-runtime.mjs';
import {createSubagentGateway} from '../../agent/tools/subagent-gateway.mjs';
import {TerminalMcp} from '../../agent/tools/terminal-mcp.mjs';
import {ConversationAgentHub} from '../../agent/providers/conversation-agent-hub.mjs';
import {subagentGatewayToolName,subagentReadOnlyTools} from '../../contracts/agent/managed-compute-capabilities.mjs';

function makeBridge(){
 return new DshBridge({root:'.',catalog:{get:()=>null,put:()=>{}},credential:()=>({apiKey:'sk-synthetic-test'}),worker:()=>null,fetchApi:async()=>Response.json({data:[{id:'deepseek-flash'}]})});
}

test('DSH ignores non-append pruned tool/result events while preserving live append updates',()=>{
 const b=makeBridge();
 const s={schemaVersion:1,harness:'dsh',id:'th-prune',nativeId:'nat-prune',nativeStarted:true,model:'deepseek-flash',turns:[],updatedAt:0};
 const turn={id:'turn-prune',status:'inProgress',items:[]};
 s.turns.push(turn);b.sessions.set(s.id,s);
 b.activeTurns.set(s.id,{turn,output:false,prompt:Promise.resolve({})});
 const callId='call-prune-1';
 const events=[];b.on('event',e=>events.push(e));
 // Simulated assistant message tool-call + live append tool/result
 b.sessionEvent({sessionId:s.nativeId,event:{type:'assistant/message',data:{turn:1,step:1,message:{id:'m1',content:[{type:'tool-call',id:callId,name:'mcp__gpusampling__run_status',arguments:{id:'r1'}}]}}}});
 const item=turn.items.find(i=>i.type==='mcpToolCall');
 assert.ok(item);
 b.sessionEvent({sessionId:s.nativeId,event:{type:'tool/result',surfaceOp:'append',data:{turn:1,step:1,callId,message:{isError:false,content:[{type:'text',text:'{"status":"running","full":"payload"}'}]}}}});
 assert.equal(item.status,'completed');
 assert.equal(item.result.content[0].text,'{"status":"running","full":"payload"}');

 // Pruner replacement surfaceOp must NOT overwrite the live completed item
 b.sessionEvent({sessionId:s.nativeId,event:{type:'tool/result',surfaceOp:{op:'replace',startSeq:2,endSeq:4},data:{turn:1,step:1,callId,message:{isError:false,content:[{type:'text',text:'[pruned]'}]}}}});
 assert.equal(item.result.content[0].text,'{"status":"running","full":"payload"}');
});

test('DSH isolation accepts DSH_SUBAGENT_TOOLS and rejects rogue native tools or mismatched nativeTools',()=>{
 for(const bad of [
  {status:'verified',tools:['subagent','bash'],nativeTools:2},
  {status:'verified',tools:['subagent','read_file'],nativeTools:2},
  {status:'verified',tools:['subagent','mcp__gpusampling__run_status'],nativeTools:0},
  {status:'verified',tools:['subagent'],nativeTools:2},
 ]){
  const b=makeBridge();b.isolationWaiter={resolve(){},reject(){}};
  assert.throws(()=>b.receive({method:'studio/dshIsolation',params:bad}),/Invalid DSH isolation receipt/);
 }
 const b=makeBridge();let resolved=null;
 b.isolationWaiter={resolve(v){resolved=v;},reject(e){throw e;}};
 b.receive({method:'studio/dshIsolation',params:{status:'verified',tools:[...DSH_SUBAGENT_TOOLS,'mcp__gpusampling__run_status'],nativeTools:DSH_SUBAGENT_TOOLS.length}});
 assert.equal(resolved.nativeTools,4);
});

test('DSH upserts collapsible subagentActivity and supports multi-turn wakeup while keeping unconfirmedTurns pinned',()=>{
 const b=makeBridge();
 const s={schemaVersion:1,harness:'dsh',id:'th-sub',nativeId:'nat-sub',nativeStarted:true,model:'deepseek-flash',turns:[],updatedAt:0};
 const turn={id:'turn-1',status:'inProgress',items:[]};
 s.turns.push(turn);b.sessions.set(s.id,s);
 const active={turn,output:false,prompt:Promise.resolve({})};
 b.activeTurns.set(s.id,active);
 const events=[];b.on('event',e=>events.push(e));

 b.sessionEvent({sessionId:s.nativeId,event:{type:'turn/start',data:{turn:1}}});
 b.receive({method:'subagent.started',params:{parentSessionId:s.nativeId,childSessionId:'child-1'}});
 const expectedId=dshPublicItemId(s.id,turn.id,'subagentActivity','child-1');
 assert.equal(turn.items.length,1);
 assert.deepEqual(turn.items[0],{id:expectedId,type:'subagentActivity',childSessionId:'child-1',status:'inProgress',collapsible:true});
 assert.equal(events.at(-1).method,'item/started');

 // Wakeup starts nativeTurn 2 on active turn
 b.sessionEvent({sessionId:s.nativeId,event:{type:'turn/start',data:{turn:2}}});
 assert(active.nativeTurns.has(1)&&active.nativeTurns.has(2));
 b.receive({method:'studio/dshText',params:{sessionId:s.nativeId,turn:2,attemptId:'a2',text:'Synthesized child answer.'}});
 assert.match(turn.items.find(i=>i.type==='agentMessage')?.text||'',/Synthesized child answer/);

 b.receive({method:'subagent.finished',params:{parentSessionId:s.nativeId,childSessionId:'child-1',provider:'spawn',status:'completed',stopReason:'completed',lastAssistantMessage:[{type:'text',text:'Checked logs'}]}});
 assert.equal(turn.items[0].status,'completed');
 assert.equal(turn.items[0].summary,'Checked logs');
 assert.equal(events.at(-1).method,'item/completed');

 // Unconfirmed turns stay pinned and never admit new turn/start numbers
 b.activeTurns.delete(s.id);
 b.unconfirmedTurns.set(s.id,active);
 b.sessionEvent({sessionId:s.nativeId,event:{type:'turn/start',data:{turn:9}}});
 assert(!active.nativeTurns.has(9));
});

test('DSH child depth > 0 guard enforces read-only allowlist while parent can invoke verified tools',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-dsh-guard-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const fakeSub=path.join(dir,'subagent.mjs'),fakeMcp=path.join(dir,'mcp.mjs'),fakeTools=path.join(dir,'tools.mjs');
 fs.writeFileSync(fakeSub,'export const delegationDepthOf=agent=>agent?.depth??0;\n');
 fs.writeFileSync(fakeMcp,'export const createMcpToolDefinition=(_ctx,def)=>({name:def.name,rawName:def.rawName,description:def.description,inputSchema:def.inputSchema,call:def.call});\n');
 fs.writeFileSync(fakeTools,'export const validateJsonSchemaValue=()=>[];\n');

 const registered=new Map();
 for(const n of DSH_SUBAGENT_TOOLS)registered.set(n,{name:n});
 let activeGuard=null,contextProvider=null;
 const ctx={
  tools:{
   register:def=>registered.set(def.name,def),
   schemas:()=>[...registered.values()].map(d=>({name:d.name})),
   guard:fn=>{activeGuard=fn;},
  },
  systemPrompt:{section:()=>{},context:p=>{contextProvider=p;}},
  appReady:{onReady:()=>{}},
  llm:{resolveModelInfo:async()=>({})},
  on:()=>{},
  effect:()=>{},
 };
 // Fake worker HTTP server for tools/list
 const http=await import('node:http');
 const srv=http.createServer((_req,res)=>{
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({jsonrpc:'2.0',id:1,result:{tools:[
   {name:'run_status',inputSchema:{type:'object',properties:{}}},
   {name:'write_desktop_file',inputSchema:{type:'object',properties:{}}},
   {name:'submit_run',inputSchema:{type:'object',properties:{}}},
   {name:'delegate_subagent',inputSchema:{type:'object',properties:{}}},
  ]}}));
 });
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>srv.close(r)));
 await applyDshPolicy(ctx,{
  subagents:true,
  subagentModule:pathToFileURL(fakeSub).href,
  mcpModule:pathToFileURL(fakeMcp).href,
  toolsModule:pathToFileURL(fakeTools).href,
  workerUrl:`http://127.0.0.1:${srv.address().port}/mcp`,
  workflow:true,
  interactiveQuestions:false,
  instructions:'Root instructions',
 });

 const rootAgent={depth:0},childAgent={depth:1};
 assert.equal(activeGuard({name:'mcp__gpusampling__write_desktop_file',agent:rootAgent}),undefined);
 assert.equal(activeGuard({name:'subagent',agent:rootAgent}),undefined);

 // Child agent (depth > 0)
 assert.equal(activeGuard({name:'mcp__gpusampling__run_status',agent:childAgent}),undefined);
 assert.equal(activeGuard({name:'send_message',agent:childAgent}),undefined);
 assert.match(activeGuard({name:'mcp__gpusampling__write_desktop_file',agent:childAgent}),/read-only subagent/i);
 assert.match(activeGuard({name:'mcp__gpusampling__submit_run',agent:childAgent}),/read-only subagent/i);
 assert.match(activeGuard({name:'mcp__gpusampling__delegate_subagent',agent:childAgent}),/read-only subagent/i);
 assert.match(activeGuard({name:'subagent',agent:childAgent}),/read-only subagent/i);
 assert.match(activeGuard({name:'list_agents',agent:childAgent}),/read-only subagent/i);
 assert.match(contextProvider.text({agent:childAgent}),/read-only AIMatterLab subagent/i);
 assert.equal(contextProvider.text({agent:rootAgent}),'');
});

test('TerminalMcp.mintSubagentScope enforces read-only allowlist and fail-closed revocation',async t=>{
 const gateway=createSubagentGateway({runSubagent:async()=>({status:'completed',summary:'ok'})});
 const calls=[];
 const mcp=new TerminalMcp({
  terminal:{tools:()=>[]},
  desktopTools:{
   tools:()=>[
    {name:'read_desktop_file',inputSchema:{type:'object',properties:{}}},
    {name:'write_desktop_file',inputSchema:{type:'object',properties:{}}},
    {name:'run_desktop_program',inputSchema:{type:'object',properties:{}}},
    ...gateway.tools(),
   ],
   owns:name=>['read_desktop_file','write_desktop_file','run_desktop_program',subagentGatewayToolName].includes(name),
   call:async(name)=>{calls.push(name);return {ok:true,name};},
  },
 });
 await mcp.start();t.after(()=>mcp.close());
 mcp.bindProviderContext('codex',{threadId:'thread-parent-1'},{sessionId:'sess-parent-1234',allowInitialFill:true});
 const parentConn=mcp.providerConnection('codex','sess-parent-1234');
 const lease=mcp.mintSubagentScope({provider:'codex',sessionId:'sess-parent-1234'});

 const callChild=async(method,params={},token=lease.connection.tokens.mcp)=>{
  const res=await fetch(lease.connection.url+'/mcp',{
   method:'POST',
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),
  });
  return {status:res.status,body:res.status===200?await res.json():null};
 };

 const listed=await callChild('tools/list');
 assert.equal(listed.status,200);
 assert.deepEqual(listed.body.result.tools.map(t=>t.name),['read_desktop_file']);
 assert(subagentReadOnlyTools.includes('read_desktop_file'));

 // Allowed read-only call
 const okCall=await callChild('tools/call',{name:'read_desktop_file',arguments:{}});
 assert.equal(okCall.status,200);
 assert.equal(okCall.body.result.isError,false);
 assert.deepEqual(calls,['read_desktop_file']);

 // Blocked mutating & recursive calls
 for(const blocked of ['write_desktop_file','run_desktop_program',subagentGatewayToolName]){
  const denied=await callChild('tools/call',{name:blocked,arguments:{}});
  assert.equal(denied.status,200);
  assert.equal(denied.body.result.isError,true);
  assert.match(denied.body.result.content[0].text,/subagent_tool_denied/);
 }
 assert.deepEqual(calls,['read_desktop_file']);

 // Explicit revoke invalidates token immediately
 lease.revoke();
 assert.equal((await callChild('tools/list')).status,403);

 // Revoking parent also invalidates any active child token
 const lease2=mcp.mintSubagentScope({provider:'codex',sessionId:'sess-parent-1234'});
 assert.equal((await callChild('tools/list',{},lease2.connection.tokens.mcp)).status,200);
 mcp.revokeProvider('codex','sess-parent-1234');
 assert.equal((await callChild('tools/list',{},lease2.connection.tokens.mcp)).status,403);
 assert.ok(parentConn);
});

test('createSubagentGateway enforces recursion denial, concurrency limit and secret redaction',async()=>{
 let inFlight=null;
 const gw=createSubagentGateway({
  maxConcurrent:1,
  getSecrets:()=>['synthetic-secret-token'],
  runSubagent:async({task})=>{
   if(task==='block'){const d=Promise.withResolvers();inFlight=d;return await d.promise;}
   return {status:'completed',summary:'Found secret synthetic-secret-token and ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890'};
  },
 });
 const scope={provider:'codex',threadId:'t1',sessionId:'s1',checkCurrent:()=>true};
 await assert.rejects(gw.call(subagentGatewayToolName,{task:'recurse'},{...scope,isSubagent:true}),/subagent_recursion_denied/);

 const res=await gw.call(subagentGatewayToolName,{task:'inspect'},scope);
 assert(!res.summary.includes('synthetic-secret-token'));
 assert(!res.summary.includes('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890'));
 assert(res.summary.includes('[redacted]'));

 const p1=gw.call(subagentGatewayToolName,{task:'block'},scope);
 await new Promise(r=>setTimeout(r,10));
 assert.equal(gw.active(),1);
 await assert.rejects(gw.call(subagentGatewayToolName,{task:'second'},scope),/subagent_concurrency_limit_reached/);
 inFlight.resolve({status:'completed',summary:'done'});
 await p1;
 assert.equal(gw.active(),0);
});

test('ConversationAgentHub fails closed for subagent approval and resource picker requests',async t=>{
 const authCodex=new EventEmitter();authCodex.close=()=>{};
 const hub=new ConversationAgentHub({authCodex,createCodex:()=>authCodex,initialProvider:'deepseek',catalog:{get:()=>null,put:()=>{},list:()=>[]},vault:{get:()=>null},settings:()=>({}),worker:()=>null});
 t.after(()=>hub.close());
 const subScope={provider:'deepseek',threadId:'t-sub',sessionId:'s-sub',isSubagent:true,checkCurrent:()=>true};
 await assert.rejects(hub.requestComputeResource(subScope,{candidates:[]},{title:'pick'}),/subagent_approval_denied/);
 await assert.rejects(hub.requestOperationApproval(subScope,{message:'write',details:{}}),/subagent_approval_denied/);
});

test('prepareApiDshProfile and prepareDshProfile disable subagents and questions when subagentMode is true',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-dsh-subprofile-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const runtime={modules:path.join(root,'modules'),mcpModule:path.join(root,'mcp.mjs'),toolsModule:path.join(root,'tools.mjs'),subagentModule:path.join(root,'sub.mjs')};
 const apiProf=prepareApiDshProfile(root,runtime,null,'Subagent instructions',{
  provider:'qwen',
  sessionProfileId:'subagent-12345678',
  subagentMode:true,
  interactiveQuestions:true,
  profile:{id:'p1',name:'Qwen',api:'openai-completions',baseUrl:'http://127.0.0.1:8000/v1',apiKey:'sk-test',models:[{id:'q1'}]},
 });
 assert(apiProf.home.endsWith(path.join('processes','subagent-12345678')));
 const apiEntries=JSON.parse(fs.readFileSync(path.join(apiProf.home,'profiles','studio','cordis.patch.yml'),'utf8'))[0].insert;
 assert(!apiEntries.some(e=>e.id==='subagent'||e.id==='user-questions'));
 const apiPolicy=apiEntries.find(e=>e.id==='studio-policy');
 assert.equal(apiPolicy.config.subagents,false);
 assert.equal(apiPolicy.config.subagentMode,true);
 assert.equal(apiPolicy.config.interactiveQuestions,false);

 const dshProf=prepareDshProfile(root,runtime,null,'Subagent instructions',{models:['deepseek-chat'],sessionProfileId:'subagent-87654321',subagentMode:true});
 const dshEntries=JSON.parse(fs.readFileSync(path.join(dshProf.home,'profiles','studio','cordis.patch.yml'),'utf8'))[0].insert;
 assert(!dshEntries.some(e=>e.id==='subagent'||e.id==='user-questions'));
 const dshPolicy=dshEntries.find(e=>e.id==='studio-policy');
 assert.equal(dshPolicy.config.subagents,false);
 assert.equal(dshPolicy.config.subagentMode,true);
 assert.equal(dshPolicy.config.interactiveQuestions,false);
});

test('dsh-policy static subagentMode blocks subagent, ask_user_question, delegate_subagent and mutating tools at depth 0',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-dsh-static-sub-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const fakeMcp=path.join(dir,'mcp.mjs'),fakeTools=path.join(dir,'tools.mjs');
 fs.writeFileSync(fakeMcp,'export const createMcpToolDefinition=(_ctx,def)=>({name:def.name,rawName:def.rawName,description:def.description,inputSchema:def.inputSchema,call:def.call});\n');
 fs.writeFileSync(fakeTools,'export const validateJsonSchemaValue=()=>[];\n');

 const registered=new Map();
 for(const n of ['mcp__gpusampling__run_status','mcp__gpusampling__write_project_input','mcp__gpusampling__delegate_subagent','mcp__gpusampling__ask_user_question','subagent']){
  registered.set(n,{name:n});
 }
 let guardFn=null,readyCb=null;
 const ctx={
  on(){},effect(fn){readyCb=fn;},appReady:{onReady:fn=>fn()},
  systemPrompt:{section(){},context(){}},
  tools:{
   guard(fn){guardFn=fn;},register(t){registered.set(t.name,t);},
   schemas:()=>['mcp__gpusampling__run_status'].map(n=>registered.get(n)).filter(Boolean),
  },
  llm:{resolveModelInfo:async id=>({id})},sessionPersistence:{},agents:{roots:()=>[]},userQuestions:{},
 };
 const server=await import('node:http').then(({default:http})=>new Promise(resolve=>{
  const s=http.createServer((req,res)=>{
   res.setHeader('Content-Type','application/json');
   res.end(JSON.stringify({jsonrpc:'2.0',id:1,result:{tools:[{name:'run_status',inputSchema:{type:'object'}},{name:'write_project_input',inputSchema:{type:'object'}},{name:'delegate_subagent',inputSchema:{type:'object'}}]}}));
  });
  s.listen(0,'127.0.0.1',()=>resolve(s));
 }));
 t.after(()=>server.close());
 process.env.GSS_MCP_TOKEN='tok';
 await applyDshPolicy(ctx,{
  mcpModule:pathToFileURL(fakeMcp).href,toolsModule:pathToFileURL(fakeTools).href,
  subagentModule:null,subagents:false,subagentMode:true,interactiveQuestions:false,
  workerUrl:`http://127.0.0.1:${server.address().port}/mcp`,models:[],instructions:'Subagent test',
 });
 assert.equal(guardFn({name:'mcp__gpusampling__run_status',agent:{depth:0}}),undefined);
 assert.match(guardFn({name:'mcp__gpusampling__write_project_input',agent:{depth:0}})||'',/Read-only subagent/);
 assert.match(guardFn({name:'mcp__gpusampling__delegate_subagent',agent:{depth:0}})||'',/Read-only subagent|verified AIMatterLab/);
 assert.match(guardFn({name:'mcp__gpusampling__ask_user_question',agent:{depth:0}})||'',/Read-only subagent|verified AIMatterLab/);
 assert.match(guardFn({name:'subagent',agent:{depth:0}})||'',/Read-only subagent|verified AIMatterLab/);
 void readyCb;
});
