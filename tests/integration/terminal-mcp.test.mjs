import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';
import {AsyncLocalStorage} from 'node:async_hooks';
import {TerminalMcp} from "../../agent/tools/terminal-mcp.mjs";import {sharedTerminalTools} from "../../backend/main/compute/shared-terminal.mjs";import {createPrivateCvAccess} from "../../agent/tools/private-cv-access.mjs";
import {toolFailure} from '../../agent/tools/tool-failure.mjs';
import {createManagedComputeTools} from '../../agent/tools/managed-compute-tools.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';
const deferred=()=>{let resolve;return{promise:new Promise(r=>resolve=r),resolve};};
async function fixture(t,{threadId='fixture-thread',override,scientificSkills}={}){const calls=[],records={bound:()=>null},guard=createPrivateCvAccess({records,activeTasks:new Map(),worker:{request(){throw Error('No worker allowed');}}}),terminal={tools:()=>[...sharedTerminalTools,{name:'present_task'}],callTool:async(name,args,scope)=>{calls.push({name,args,provider:scope.provider,threadId:scope.threadId});return override?override(name,args,scope):{sessions:[]};}},endpoint=new TerminalMcp({terminal,scientificSkills,guard:()=>guard});await endpoint.start();endpoint.bindProviderContext('codex',{threadId});const connection=endpoint.providerConnection('codex');t.after(()=>endpoint.close());
 const request=(body,{token=connection.tokens.mcp,origin,host,method='POST',pathname=new URL(connection.url).pathname+'/mcp',contentType='application/json'}={})=>new Promise((resolve,reject)=>{const url=new URL(connection.url),req=http.request({hostname:url.hostname,port:url.port,path:pathname,method,headers:{Authorization:'Bearer '+token,'Content-Type':contentType,...origin?{Origin:origin}:{},...host?{Host:host}:{}}},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{const text=Buffer.concat(chunks).toString();resolve({status:res.statusCode,body:text?JSON.parse(text):null});});});req.on('error',reject);req.end(typeof body==='string'?body:JSON.stringify(body));});return{endpoint,connection,calls,request};}
const rpc=(method,params={},id=1)=>({jsonrpc:'2.0',id,method,params});
test('terminal MCP advertises only public terminal definitions before a thread exists, without a worker or execution',async t=>{const f=await fixture(t,{threadId:null}),r=await f.request(rpc('tools/list'));assert.equal(r.status,200);assert.deepEqual(r.body.result.tools.map(v=>v.name).sort(),sharedTerminalTools.map(v=>v.name).sort());assert.deepEqual(f.calls,[]);const denied=await f.request(rpc('tools/call',{name:'list_shared_terminals',arguments:{}}));assert(denied.body.result.isError);assert.deepEqual(f.calls,[]);});
test('terminal MCP supports bounded initialization/empty resources and rejects foreign capabilities or unscoped requests',async t=>{const f=await fixture(t);for(const method of ['initialize','ping','resources/list','resources/templates/list']){const r=await f.request(rpc(method));assert.equal(r.status,200);}const list=await f.request(rpc('tools/list'));assert.equal(list.body.result.tools.length,3);for(const options of [{token:'invalid'},{origin:'https://example.invalid'},{host:'example.invalid'},{pathname:'/mcp'}])assert.equal((await f.request(rpc('tools/list'),options)).status,403);assert.equal((await f.request(rpc('tools/list'),{method:'GET'})).status,405);assert.equal((await f.request(rpc('tools/list'),{contentType:'text/plain'})).status,415);assert.equal((await f.request('{')).status,400);const denied=await f.request(rpc('tools/call',{name:'present_task',arguments:{}}));assert(denied.body.result.isError);assert.deepEqual(f.calls,[]);});
test('terminal MCP dispatch is current provider-scoped and revocation suppresses late results',async t=>{const gate=deferred(),f=await fixture(t,{override:()=>gate.promise}),pending=f.request(rpc('tools/call',{name:'read_shared_terminal',arguments:{session_id:'fixture-session'}}));while(!f.calls.length)await new Promise(r=>setImmediate(r));assert.equal(f.calls[0].provider,'codex');assert.equal(f.calls[0].threadId,'fixture-thread');f.endpoint.revokeProvider('codex');gate.resolve({output:'PUBLIC FIXTURE LATE'});const r=await pending;assert.equal(r.status,403);assert.equal(r.body,null);});

test('desktop scientific guides require a current thread and discard a revoked read',async t=>{
 const reading=deferred(),release=deferred();
 const scientificSkills={tools:()=>[{name:'read_scientific_skill',annotations:{readOnlyHint:true}}],call:async(_name,_args,scope)=>{reading.resolve(scope);return release.promise;}};
 const unbound=await fixture(t,{threadId:null,scientificSkills});
 const request=rpc('tools/call',{name:'read_scientific_skill',arguments:{function_id:'environment.probe'}});
 assert((await unbound.request(request)).body.result.isError);
 const f=await fixture(t,{scientificSkills}),pending=f.request(request);
 const scope=await reading.promise;assert.equal(scope.threadId,'fixture-thread');assert.equal(scope.provider,'codex');
 f.endpoint.revokeProvider('codex');release.resolve({text:'former guidance'});assert.equal((await pending).status,403);
});

test('actual MCP distinguishes local preflight, worker rejection and a lost dispatched run reply',async t=>{
 let mode='preflight',dispatches=0;
 const toolCallId='dsh-call-'+'b'.repeat(64);
 const runId='original-run',resourceId='ssh:original';
 const resources={owns:()=>false,tools:()=>[],resolveService:async()=>({sourceId:'original-worker'}),
  async serviceRequest(_scope,request){
   assert.equal(request.toolCallId,request.data.params.name==='submit_cluster_run'?toolCallId:undefined);
   if(mode==='preflight')throw Error('managed_compute_project_grant_required');
   request.checkCurrent();request.onDispatch();dispatches++;
   if(mode==='lost')throw Error('Worker request timed out');
   const status=mode==='auth'?'needs_human_auth':'blocked',value={status,code:mode==='auth'?status:'invalid_input',message:'Actual worker refusal',operation_state:'not_started',automatic_retry:false};
   if(mode==='http')return {status:400,data:{error:'Actual worker refusal',...value}};
   return {status:200,data:{jsonrpc:'2.0',id:request.data.id,result:{isError:true,content:[{type:'text',text:JSON.stringify(value)}]}}};
  }};
 const desktopTools=createManagedComputeTools({resources,schedules:{},assertRunIntent:()=>true,assertRunSource:()=> 'cluster-run'});
 const terminal={tools:()=>[]},endpoint=new TerminalMcp({terminal,desktopTools});
 t.after(()=>endpoint.close());await endpoint.start();
 const sessionId='fixture-thread-session';
 endpoint.bindProviderContext('codex',{threadId:'fixture-thread',projectId:'fixture-project'},{sessionId});
 const connection=endpoint.providerConnection('codex',sessionId);
 const call=async name=>{
  const response=await fetch(connection.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},
   body:JSON.stringify(rpc('tools/call',{name,arguments:{resource_id:resourceId,run_id:runId},_meta:{studioToolCallId:toolCallId}}))});
  const result=(await response.json()).result;assert.equal(result.isError,true);return JSON.parse(result.content[0].text);
 };
 const rejected=await call('submit_compute_run');
 assert.equal(rejected.operation_state,'not_started');assert.equal(rejected.code,'access_required');assert.equal(dispatches,0);
 mode='auth';const auth=await call('submit_compute_run');
 assert.equal(auth.status,'needs_human_auth');assert.equal(auth.operation_state,'not_started');assert.deepEqual(auth.connection_action,{kind:'authenticate_original_run',code:'needs_human_auth',runId});
 mode='http';const http=await call('submit_compute_run');assert.equal(http.status,'blocked');assert.equal(http.operation_state,'not_started');assert.equal(http.message,'Actual worker refusal');
 mode='lost';const lost=await call('submit_compute_run');assert.equal(lost.status,'unknown');assert.equal(lost.operation_state,'unconfirmed');assert.equal(lost.run_id,runId);assert.equal(lost.automatic_retry,false);
 const read=await call('read_compute_run_status');assert.equal(read.status,'blocked');assert.equal(read.operation_state,'read_started');assert.equal(dispatches,4);
});

test('fab486ad: typed worker observation failures identify the original read instead of an uncertain mutation',async t=>{
 let active;
 const transmitted=[];
 const resourceId='ssh:original';
 const resources={owns:()=>false,tools:()=>[],resolveService:async()=>({sourceId:'original-worker'}),
  async serviceRequest(scope,request){
   request.checkCurrent();request.onDispatch();
   assert.equal(scope.threadId,'receipt-history-thread');
   const {id,params}=request.data;
   assert.equal(params.arguments.run_id,active.runId);
   transmitted.push(params.name);
   const receipt={status:active.status,code:active.status==='unknown'?'reply_lost':active.status,
    message:active.message,operation_state:'unconfirmed',automatic_retry:false,next_step:'Verify the original resource first.'};
   return active.transport==='http'?{status:409,data:receipt}:
    {status:200,data:{jsonrpc:'2.0',id,result:{isError:true,content:[{type:'text',text:JSON.stringify(receipt)}]}}};
  }};
 const desktopTools=createManagedComputeTools({resources,schedules:{},assertRunIntent:()=>true,assertRunSource:()=>active.kind});
 const endpoint=new TerminalMcp({terminal:{tools:()=>[]},desktopTools});
 t.after(()=>endpoint.close());await endpoint.start();
 const provider='codex',sessionId='receipt-history-session';
 endpoint.bindProviderContext(provider,{threadId:'receipt-history-thread',projectId:'fixture-project'},{sessionId});
 const connection=endpoint.providerConnection(provider,sessionId);
 await checkGenerated(async ({index,string})=>{
  const runId=`original-${index}-${string('abc123')}`,kind=index&1?'cluster-run':'run';
  const name=index&2?'read_compute_run_log':'read_compute_run_status';
  const before=transmitted.length;
  active={runId,kind,transport:index&4?'mcp':'http',status:index&8?'needs_human_auth':'unknown',message:`Worker observation ${string('xyz456')}`};
  const call=async(tool,extra={})=>{
   const response=await fetch(connection.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},
    body:JSON.stringify(rpc('tools/call',{name:tool,arguments:{resource_id:resourceId,run_id:runId,...extra}}))});
   assert.equal(response.status,200);
   const result=(await response.json()).result;
   assert.equal(result.isError,true);
   return JSON.parse(result.content[0].text);
  };
  const read=await call(name,name.endsWith('_log')?{name:'console.log',offset:index}:{});
  assert.equal(read.operation_state,'read_started','typed observation must retain read-only state');
  assert.equal(read.status,active.status==='unknown'?'blocked':'needs_human_auth');
  assert.equal(read.run_id,runId);
  assert.equal(read.message,active.message);
  assert.equal(read.automatic_retry,false);
  if(active.status==='needs_human_auth'&&kind==='cluster-run')assert.deepEqual(read.connection_action,{kind:'authenticate_original_run',code:'needs_human_auth',runId});
  else assert.equal(read.connection_action,undefined);
  const write=await call('cancel_compute_run');
  assert.equal(write.operation_state,'unconfirmed');
  assert.equal(write.status,active.status);
  assert.equal(write.run_id,runId);
  assert.equal(write.automatic_retry,false);
  assert.equal(transmitted.length-before,2);
 });
});

test('managed MCP advertises legacy tools only for a current manual share and refreshes just that conversation',async t=>{
 const current=new AsyncLocalStorage(),grants=new Set(),legacyCalls=[];
 const terminal={
  tools:()=>sharedTerminalTools,
  hasCurrentGrant:(provider,_session,{threadId})=>current.getStore()?.provider===provider&&current.getStore()?.threadId===threadId&&grants.has(threadId),
  callTool:async(name,_args,scope)=>{legacyCalls.push([name,scope.threadId]);return {sessions:[]};},
 };
 const managedTool={name:'list_compute_resources'},desktopTools={tools:()=>[managedTool],owns:name=>name===managedTool.name,call:()=>({resources:[]})};
 const endpoint=new TerminalMcp({terminal,desktopTools,runScope:(scope,run)=>current.run(scope,run),
  workerTools:{list:async()=>({tools:[sharedTerminalTools[0]]})}});
 t.after(()=>endpoint.close());
 await endpoint.start();
 const first={provider:'deepseek',threadId:'original-saved-chat',sessionId:'original-fixture-session'};
 const other={provider:'deepseek',threadId:'parallel-saved-chat',sessionId:'parallel-fixture-session'};
 const bind=scope=>current.run(scope,()=>endpoint.bindProviderContext(scope.provider,{threadId:scope.threadId},{sessionId:scope.sessionId}));
 const connection=scope=>endpoint.providerConnection(scope.provider,scope.sessionId);
 const invoke=async(connection,method,params)=>fetch(connection.url+'/mcp',{method:'POST',
  headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},body:JSON.stringify(rpc(method,params))});
 const tools=async value=>(await (await invoke(value,'tools/list')).json()).result.tools.map(tool=>tool.name).sort();
 const legacy=connection=>invoke(connection,'tools/call',{name:'list_shared_terminals',arguments:{}});
 grants.add(other.threadId);
 bind(first);bind(other);
 const firstToken=connection(first),otherToken=connection(other);
 assert.deepEqual(await tools(firstToken),[managedTool.name]);
 assert((await tools(otherToken)).includes('list_shared_terminals'));

 grants.add(first.threadId);
 assert.equal(bind(first).rotated,true);
 const granted=connection(first);
 assert.equal((await invoke(firstToken,'tools/list')).status,403);
 assert((await tools(granted)).includes('list_shared_terminals'));
 assert.equal((await (await legacy(granted)).json()).result.isError,false);

 grants.delete(first.threadId);
 assert.deepEqual(await tools(granted),[managedTool.name]);
 const stale=await (await legacy(granted)).json();
 assert.equal(JSON.parse(stale.result.content[0].text).operation_state,'not_started');
 assert.equal(bind(first).rotated,true);
 assert.equal((await invoke(granted,'tools/list')).status,403);
 assert.deepEqual(await tools(connection(first)),[managedTool.name]);
 assert.equal(connection(other).tokens.mcp,otherToken.tokens.mcp);
 assert((await tools(otherToken)).includes('list_shared_terminals'));
 assert.deepEqual(legacyCalls,[['list_shared_terminals',first.threadId]]);
});

test('hosted shell recovery text applies to an acquisition error with preserved dispatch status',()=>{
 const failure=(message,options={})=>JSON.parse(toolFailure(Error(message),options).content[0].text);
 const uncertain=failure('ssh_channel_unavailable',{toolName:'acquire_compute_resource',dispatched:true});
 assert.equal(uncertain.code,'terminal_channel_unavailable');
 assert.equal(uncertain.operation_state,'unconfirmed');
 assert.equal(uncertain.automatic_retry,false);
 assert.match(uncertain.next_step,/same resource’s service-only path/);
 assert.equal(failure('ssh_shell_readiness_timeout',{toolName:'acquire_compute_resource'}).operation_state,'not_started');
 assert.notEqual(failure('ssh_channel_unavailable',{toolName:'read_shared_terminal'}).code,'terminal_channel_unavailable');
});

test('SSH recovery receipts preserve a pending login and require verified loss before explicit sign-in',()=>{
 const failure=(message,dispatched=false)=>JSON.parse(toolFailure(Error(message),{toolName:'acquire_compute_resource',dispatched}).content[0].text);
 const pending=failure('ssh_control_timeout');
 assert.equal(pending.code,'connection_unconfirmed');
 assert.match(pending.next_step,/verified login, retry the read on that connection/);
 assert.match(pending.next_step,/Resume a pending login only when its private terminal shows an authentication prompt/);
 assert.match(pending.next_step,/unconfirmed write.*original setup or job/);
 assert.doesNotMatch(pending.next_step,/sign in again/);
 const lost=failure('ssh_master_unavailable',true);
 assert.equal(lost.operation_state,'unconfirmed');
 assert.equal(lost.automatic_retry,false);
 assert.match(lost.next_step,/loss is confirmed.*user can explicitly sign in again on that profile/);
 assert.match(lost.next_step,/Reconcile unknown operations by their original identity/);
 assert.match(failure('managed_compute_resource_unavailable').next_step,/missing entry alone leaves the reason unconfirmed/);
});

test('missing resource selection is resolved in the same chat using the listed ID',()=>{
 const error=Object.assign(Error('managed_compute_user_instruction_required'),{operationNotStarted:true});
 const reply=JSON.parse(toolFailure(error,{toolName:'acquire_compute_resource',dispatched:true}).content[0].text);
 assert.equal(reply.code,'resource_selection_required');
 assert.equal(reply.operation_state,'not_started');
 assert.match(reply.next_step,/in this chat/i);
 assert.match(reply.next_step,/selected in the picker or directly named/i);
 assert.match(reply.next_step,/picker is already open, wait for its answer/i);
 assert.match(reply.next_step,/project or login refusal only when its own receipt/i);
});

test('an earlier project channel asks for targeted release with the SSH login intact',()=>{
 const error=Object.assign(Error('managed_compute_resource_project_changed'),{operationNotStarted:true});
 const receipt=JSON.parse(toolFailure(error,{toolName:'acquire_compute_resource',dispatched:true}).content[0].text);
 assert.equal(receipt.code,'resource_lease_project_changed');
 assert.equal(receipt.operation_state,'not_started');
 assert.match(receipt.next_step,/Release the stale channel and reacquire the original resource in this conversation/);
 assert.match(receipt.next_step,/Keep the saved SSH login and job service/);
});
