import __node_test, {describe as __describe} from 'node:test';
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {fileURLToPath, pathToFileURL} from "node:url";
import vm from "node:vm";
import {createEnvironmentApiReader, environmentApiTool as _imp_0_environmentApiTool} from "../../backend/main/compute/environment-api-read.mjs";
import * as security from "../../contracts/transport-policy.mjs";
import {WorkerClient} from "../../agent/tools/worker-client.mjs";
import {createPrivateCvAccess} from "../../agent/tools/private-cv-access.mjs";
import {TaskRecords, structuredResult} from "../../agent/sessions/task-records.mjs";
import {toolValueResult} from "../../agent/tools/tool-failure.mjs";

await __describe("environment-api", async () => {
const test = __node_test;
const environmentApiTool = _imp_0_environmentApiTool;
const dir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const sample={status:'passed',partial:true,environment_id:'target',engine:'pydyn.sampling',configuration_sha256:'a'.repeat(64),api:[{symbol_id:'pydyn/state.py::State.from_atoms',source:{name:'pydyn/state.py',sha256:'b'.repeat(64)}}]};
function fixture(){const calls=[],task={id:'task',provider:'codex',threadId:'thread',parameters:{engine:'pydyn.sampling'},authoring:{projectId:'project',environmentId:'author',inputRoot:'/owned/inputs',workerBinding:{distribution:'Synthetic',root:'/owned',port:8767}}},worker={connection:{health:{root:'/owned'}},connectionEpoch:1,identity:{distribution:'Synthetic',root:'/owned'},connectionTarget:{port:8767},request:async(method,target,data)=>{calls.push({method,target,data});if(target==='/api/projects')return[{id:'project',authoring_only:true,policy:{engines:[],environments:['author','target']}}];if(target==='/api/environment-api/read')return{...sample,environment_id:data.environment_id};throw Error('Unexpected mutation '+target)}};return{calls,task,worker,read:createEnvironmentApiReader({worker,current:()=>structuredClone(task)})};}
await test('authoring-only env-authorized explicit target passes0mutation and preserves authoring identity',async()=>{const f=fixture(),before=structuredClone(f.task),r=await f.read({environment_id:'target',engine:'pydyn.sampling'},{provider:'codex'});assert.equal(r.status,'passed');assert.equal(r.authoring_environment_id,'author');assert.equal(r.target_environment_id,'target');assert.deepEqual(f.task,before);assert.deepEqual(f.calls.map(x=>[x.method,x.target]),[['GET','/api/projects'],['POST','/api/environment-api/read']]);});
for(const args of [{project_id:'forged',environment_id:'target',engine:'pydyn.sampling'},{root:'/other',environment_id:'target',engine:'pydyn.sampling'},{environment_id:'target',engine:'pydyn.md'},{environment_id:'target',engine:'pydyn.sampling',api_symbols:['../x.py::Y']}])await test('invalid args0dispatch '+JSON.stringify(args),async()=>{const f=fixture(),r=await f.read(args,{provider:'codex'});assert.equal(r.status,'blocked');assert.equal(r.operation_state,'not_started');assert.equal(f.calls.length,0);});
await test('wrong selected task route0dispatch',async()=>{const f=fixture();f.task.parameters.engine='pydyn.md';const r=await f.read({environment_id:'target',engine:'pydyn.sampling'},{provider:'codex'});assert.equal(r.operation_state,'not_started');assert.equal(f.calls.length,0);});
await test('DeepSeek target differs authoring denied0dispatch',async()=>{const f=fixture(),r=await f.read({environment_id:'target',engine:'pydyn.sampling'},{provider:'deepseek'});assert.equal(r.status,'blocked');assert.equal(f.calls.length,0);});
await test('worker-source mismatch0dispatch',async()=>{const f=fixture();f.worker.identity.root='/other';const r=await f.read({environment_id:'target',engine:'pydyn.sampling'},{provider:'codex'});assert.equal(r.operation_state,'not_started');assert.equal(f.calls.length,0);});
await test('env denied after project read noAPIcode dispatch',async()=>{const f=fixture(),r=await f.read({environment_id:'unauthorized',engine:'pydyn.sampling'},{provider:'codex'});assert.equal(r.status,'blocked');assert.equal(r.operation_state,'read_started');assert.equal(f.calls.length,1);});
for(const change of ['owner','epoch'])await test('deferred '+change+' change prevents disclosure',async()=>{const f=fixture(),prior=f.worker.request;let resume;f.worker.request=async(...a)=>{if(a[1]==='/api/environment-api/read')await new Promise(r=>resume=r);return prior(...a)};const promise=f.read({environment_id:'target',engine:'pydyn.sampling'},{provider:'codex'});while(!resume)await new Promise(r=>setTimeout(r,1));if(change==='owner')f.task.id='other';else f.worker.connectionEpoch++;resume();const r=await promise;assert.equal(r.code,'superseded');assert(!r.api);});
await test('actual typed generic IPC handler forbids internal path0forward',async()=>{const code=fs.readFileSync(path.join(dir,'desktop/main.mjs'),'utf8'),a=code.indexOf("handle('worker.request'"),b=code.indexOf("handle('codex.envImport.pending'",a);let handler,calls=0;vm.runInNewContext(code.slice(a,b),{handle:(name,fn)=>{assert.equal(name,'worker.request');handler=fn},assertRendererWorkerRoute:security.assertRendererWorkerRoute,worker:{request:()=>{calls++;throw Error('forwarded')}},catalog:{put:()=>{throw Error('wrote')}}});await assert.rejects(handler({method:'POST',target:'/api/environment-api/read',data:{project_id:'forged'}}),/main-owned/);assert.equal(calls,0);assert.throws(()=>security.assertRendererWorkerRoute('POST','/api/environment-api/read?internal=true'),/main-owned/);security.assertWorkerRoute('POST','/api/environment-api/read');});
await test('new tool is classified and definition-only sharing still refuses',async()=>{const f=fixture(),policy={blocked_project_ids:[],blocked_run_ids:[],blocked_paths:[],bindings:[]},records={read:()=>f.task,deleted:()=>false,bound:()=>f.task},access=createPrivateCvAccess({records,activeTasks:new Map([['codex','task']]),worker:{connection:{},request:async()=>policy}});await access.before('inspect_environment_api',{environment_id:'target',engine:'pydyn.sampling'},'codex');f.task.customCv={id:'private'};await assert.rejects(access.before('inspect_environment_api',{environment_id:'target',engine:'pydyn.sampling'},'codex'),/definition|sharing/);});
await test('actual worker read result fed to TaskRecords event parser creates no artifact/scientific changes',()=>{const entries=new Map(),catalog={get:(k,id)=>entries.get(k+id),put:(k,id,v)=>entries.set(k+id,structuredClone(v))},store=new TaskRecords(catalog,()=>{}),t=store.create({planningMode:true,provider:'codex',request:'Synthetic sampling source inspection'});store.attach(t.id,'codex','thread');const before=store.read(t.id),result=toolValueResult(sample);assert.deepEqual(structuredResult(result),[]);store.event({provider:'codex',method:'item/completed',params:{threadId:'thread',item:{tool:'inspect_environment_api',result}}});const after=store.read(t.id);for(const key of ['parameters','authoring','artifacts','parameterRevision','review','steps'])assert.deepEqual(after[key],before[key]);});
async function proxyCase(failAt){const w=new WorkerClient(),scope={provider:'codex',localReaders:true,checkCurrent:()=>true};w.connection={tokens:{mcp:'synthetic-only'}};w.providerScopes={authenticate:()=>scope,bind:()=>{}};w.scopedDefinitions=[{...environmentApiTool,name:failAt==='writer'?'write_project_input':environmentApiTool.name}];w.scopedHandler=async()=>{if(failAt==='invalid'){const f=fixture(),r=await f.read({environment_id:'target',engine:'invalid'},{provider:'codex'});assert.equal(f.calls.length,0);return r;}if(failAt==='writer')throw Object.assign(Error('Unconfirmed writer failure'),{operationDispatched:true});return sample;};w.authoringGuard={before:async()=>{if(failAt==='before')throw Error('owner rejected before read');return{}},after:async()=>{if(failAt==='after')throw Error('owner rejected after read')},cancel:()=>{}};await w.exposeTools({});try{const response=await fetch(w.connection.url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:failAt==='writer'?'write_project_input':'inspect_environment_api',arguments:{environment_id:'target',engine:'pydyn.sampling'}}})});const body=await response.json();return JSON.parse(body.result.content[0].text);}finally{await new Promise(r=>w.proxy.close(r));}}
for(const at of ['before','after'])await test('actual MCP proxy '+at+' guard failure is targeted read outcome',async()=>{const r=await proxyCase(at);assert.equal(r.status,'blocked');assert.equal(r.operation_state,at==='before'?'not_started':'read_started');assert.equal(r.automatic_retry,false);assert.notEqual(r.status,'unknown');});
await test('actual MCP proxy valid read stays nonartifact response',async()=>{const r=await proxyCase('none');assert.equal(r.status,'passed');assert(!r.id);assert.deepEqual(structuredResult(r),[]);});
await test('actual MCP controller invalid input remains not_started0dispatch',async()=>{const r=await proxyCase('invalid');assert.equal(r.operation_state,'not_started');assert.equal(r.code,'invalid_input');});
await test('existing writer failure remains unknown unconfirmed',async()=>{const r=await proxyCase('writer');assert.equal(r.status,'unknown');assert.equal(r.operation_state,'unconfirmed');});
});

await __describe("environment-api-provider-inventory", async () => {
const test = __node_test;
const {apply:applyDshPolicy,dshToolAllowed}=await import(pathToFileURL(path.resolve('agent/providers/dsh-policy.mjs')));
const {environmentApiTool}=await import(pathToFileURL(path.resolve('backend/main/compute/environment-api-read.mjs')));
const mcpModule='data:text/javascript,'+encodeURIComponent('export function createMcpToolDefinition(_ctx,def){return def;}');
const toolsModule='data:text/javascript,'+encodeURIComponent('export function validateJsonSchemaValue(){return [];}');
const tool=name=>({name,inputSchema:{type:'object',properties:{},additionalProperties:false}});
async function probeDshPolicy(tools,{workflow=false,connected=true}={}){
 const mcpCalls=[],registered=[];let guard;
 const originalFetch=globalThis.fetch,previousToken=process.env.GSS_MCP_TOKEN;
 process.env.GSS_MCP_TOKEN='synthetic-only';
 globalThis.fetch=async(_url,options)=>{
  const request=JSON.parse(options.body);
  mcpCalls.push(request);
  assert.equal(request.method,'tools/list');
  return Response.json({jsonrpc:'2.0',id:request.id,result:{tools:structuredClone(tools)}});
 };
 try{
  const ctx={
   tools:{register:def=>registered.push(def),guard:fn=>{guard=fn;},schemas:()=>registered},
   systemPrompt:{section(){}},on(){},effect(){},appReady:{onReady(){}},llm:{},agents:{}
  };
  await applyDshPolicy(ctx,{...(connected?{workerUrl:'http://127.0.0.1:8767/mcp'}:{}),mcpModule,toolsModule,workflow,instructions:'Inert local policy fixture',models:[]});
  return {registered,guard,mcpCalls};
 }finally{
  globalThis.fetch=originalFetch;
  if(previousToken===undefined)delete process.env.GSS_MCP_TOKEN;else process.env.GSS_MCP_TOKEN=previousToken;
 }
}
for(const mode of ['chat','workflow'])await test('DSH policy in '+mode+' preserves read descriptors, gates workflow writers and blocks unknown writers',async()=>{
 const workflow=mode==='workflow',inventory=[environmentApiTool,tool('read_runtime_guide'),tool('write_project_input'),tool('present_task'),tool('unknown_writer')],before=structuredClone(inventory);
 const {registered,guard,mcpCalls}=await probeDshPolicy(inventory,{workflow});
 assert.deepEqual(inventory,before);
 assert.equal(mcpCalls.length,1);
 const apiTool=registered.find(t=>t.rawName==='inspect_environment_api');
 assert.equal(apiTool?.name,'mcp__gpusampling__inspect_environment_api');
 assert.deepEqual(apiTool.inputSchema,environmentApiTool.inputSchema);
 assert.equal(registered.some(t=>t.rawName==='unknown_writer'),false);
 assert.equal(guard({name:'mcp__gpusampling__unknown_writer'}),'Only the verified AIMatterLab tools are available');
 assert.equal(dshToolAllowed('unknown_writer',workflow),false);
 assert.equal(registered.some(t=>t.rawName==='write_project_input'),workflow);
 assert.equal(registered.some(t=>t.rawName==='present_task'),workflow);
});
test('DSH policy cannot invent an API descriptor omitted by upstream inventory',async()=>{
 const {registered}=await probeDshPolicy([tool('read_runtime_guide')],{workflow:true});
 assert.deepEqual(registered.map(t=>t.rawName),['read_runtime_guide']);
});
test('Disconnected DSH policy skips worker requests and registers no worker tools',async()=>{
 const {registered,mcpCalls}=await probeDshPolicy([environmentApiTool],{workflow:false,connected:false});
 assert.deepEqual(registered,[]);
 assert.deepEqual(mcpCalls,[]);
});
});

await __describe("environment-api-route-order", async () => {
const test = __node_test;
const environmentApiTool = _imp_0_environmentApiTool;
function fixture(){const data=new Map(),catalog={get:(k,id)=>data.get(k+id),put:(k,id,v)=>data.set(k+id,structuredClone(v)),list:k=>[...data].filter(([key])=>key.startsWith(k)).map(([,v])=>structuredClone(v))},store=new TaskRecords(catalog,()=>{}),task=store.create({planningMode:true,workflowVersion:2,provider:'codex',request:'Synthetic source-only plan',threadId:'thread',projectId:'project'});task.authoring={projectId:'project',environmentId:'author',inputRoot:'/owned/inputs',workerBinding:{distribution:'Synthetic',root:'/owned',port:8767}};store.save(task);store.prepareTurn('codex',{planningMode:true,studioTaskId:task.id,threadId:'thread',input:[]});const calls=[],worker={connection:{health:{root:'/owned'}},connectionEpoch:1,identity:{distribution:'Synthetic',root:'/owned'},connectionTarget:{port:8767},request:async(method,route,args)=>{calls.push({method,route,args});if(route==='/api/projects')return[{id:'project',authoring_only:true,policy:{engines:[],environments:['author','target']}}];if(route==='/api/environment-api/read')return{status:'passed',environment_id:'target',engine:'pydyn.sampling',api:[]};throw Error('unexpected');}},read=createEnvironmentApiReader({worker,current:()=>store.read(task.id)});return{task,store,calls,read};}
await test('empty current route produces actionable same-task bind requirement with0dispatch/nochanges',async()=>{const f=fixture(),before=f.store.read(f.task.id),r=await f.read({environment_id:'target',engine:'pydyn.sampling'},{provider:'codex'});assert.equal(r.code,'route_not_bound');assert.equal(r.task_id,f.task.id);assert.equal(r.next_required_action,'bind_same_task_route');assert.equal(r.operation_state,'not_started');assert.equal(r.automatic_retry,false);assert.deepEqual(f.calls,[]);assert.deepEqual(f.store.read(f.task.id),before);});
await test('actual present_task result binds the same draft before target API read without environment/grant changes',async()=>{const f=fixture(),authoring=structuredClone(f.task.authoring);f.store.event({provider:'codex',method:'item/completed',params:{threadId:'thread',item:{tool:'present_task',result:{id:f.task.id,kind:'task-parameters',name:'Source-only draft',parameters:{engine:'pydyn.sampling',files:[]},steps:[{id:'api',title:'Inspect public API',fields:[]}],missing_fields:[]}}}});const r=await f.read({environment_id:'target',engine:'pydyn.sampling'},{provider:'codex'});assert.equal(r.status,'passed');const task=f.store.read(f.task.id);assert.deepEqual(task.authoring,authoring);assert.equal(task.id,f.task.id);assert.deepEqual(task.parameters.files,[]);assert.equal(task.review.status,'not_run');assert(!task.execution);assert.equal(f.store.tasks().length,1);assert.deepEqual(f.calls.map(c=>c.route),['/api/projects','/api/environment-api/read']);});
await test('nonempty wrong route remains denied without bind suggestion or mutation',async()=>{const f=fixture(),t=f.store.read(f.task.id);t.parameters.engine='pydyn.md';f.store.save(t);const r=await f.read({environment_id:'target',engine:'pydyn.sampling'},{provider:'codex'});assert.equal(r.code,'access_denied');assert.equal(r.next_required_action,undefined);assert.equal(f.store.read(t.id).parameters.engine,'pydyn.md');assert.deepEqual(f.calls,[]);});
await test('public descriptor declares same-flow route scaffold ordering',()=>{assert.match(environmentApiTool.description,/first present_task/);assert.match(environmentApiTool.description,/SAME/);assert.match(environmentApiTool.description,/preserve current science/);});
});
