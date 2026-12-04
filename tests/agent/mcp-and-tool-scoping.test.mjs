import __node_test, {describe as __describe} from 'node:test';
import assert from "node:assert/strict";
import {readCurrentPair} from "../../agent/tools/current-pair-tool.mjs";
import {explicitSetupStage} from "../../agent/skills/explicit-setup-stage.mjs";
import {McpProviderScopes} from "../../agent/tools/provider-scope.mjs";
import {createAgentResourceRouting} from "../../agent/sessions/resource-routing.mjs";
import {createServiceHandoff} from "../../agent/sessions/service-handoff.mjs";
import {createAgentWorkflowContext} from "../../agent/sessions/workflow-context.mjs";
import {createAgentRequests} from "../../agent/sessions/requests.mjs";
import {TaskRecords} from "../../backend/main/workspace/task-records.mjs";
import http from "node:http";
import {WorkerClient} from "../../agent/tools/worker-client.mjs";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {assertWorkerRoute, assertRendererWorkerRoute} from "../../contracts/transport-policy.mjs";

await __describe("current-pair-tool", async () => {
const test = __node_test;
function fixture(){let active='task',deleted=false,bound='task',task={id:'task',provider:'deepseek',threadId:'thread',projectId:'project',authoring:{projectId:'project',environmentId:'env',inputRoot:'/owned'}};const checks=[],reads=[],deps={records:{read:()=>structuredClone(task),deleted:()=>deleted,bound:()=>({id:bound})},activeTasks:{get:()=>active},worker:{},readTaskPygas:async(_r,_w,v)=>{reads.push(v);return {project_id:'project',workspace_id:'task',graph:{nodes:[]},catalog:{source:{files:{}},ports:{status:'passed'},settings_schema:{status:'passed'}}}},privateAccess:async(t,p)=>checks.push([t.id,p])};return {deps,checks,reads,get task(){return task},set task(v){task=v},active:v=>active=v,deleted:v=>deleted=v,bound:v=>bound=v};}
const invoke=f=>readCurrentPair(f.deps,{workspace_id:'task'},{provider:'deepseek'});
test('current saved pair read uses two private checks and no execution claim',async()=>{const f=fixture(),r=await invoke(f);assert.equal(r.validation,'not_run');assert.deepEqual(f.reads,[{taskId:'task'}]);assert.deepEqual(f.checks,[['task','deepseek'],['task','deepseek']]);assert.equal(r.taskId,'task');assert.equal(r.ports_status,'passed');});
for(const change of ['active','deleted','bound','project','environment','root','thread'])test('late '+change+' switch withholds saved pair',async()=>{const f=fixture(),read=f.deps.readTaskPygas;f.deps.readTaskPygas=async(...args)=>{const v=await read(...args);if(change==='active')f.active('other');else if(change==='deleted')f.deleted(true);else if(change==='bound')f.bound('other');else if(change==='thread')f.task.threadId='other';else f.task.authoring[change==='project'?'projectId':change==='environment'?'environmentId':'inputRoot']='other';return v};await assert.rejects(invoke(f),/changed/);});
test('revoked private consent after real pair read withholds response',async()=>{const f=fixture();let n=0;f.deps.privateAccess=async()=>{if(++n===2)throw Error('revoked')};await assert.rejects(invoke(f),/revoked/);assert.equal(f.reads.length,1);});
test('missing private access guard or extra renderer path cannot bypass current scope',async()=>{const f=fixture();f.deps.privateAccess=undefined;await assert.rejects(invoke(f),/guard/);const g=fixture();await assert.rejects(readCurrentPair(g.deps,{workspace_id:'task',path:'/foreign'},{provider:'deepseek'}),/validated/);assert.equal(g.reads.length,0);});
test('pair reader cannot return another project or workspace',async()=>{for(const key of ['project_id','workspace_id']){const f=fixture();f.deps.readTaskPygas=async()=>({project_id:'project',workspace_id:'task',[key]:'other'});await assert.rejects(invoke(f),/another workflow/);}});
test('same owner read may update current composition/review receipt without false rejection',async()=>{const f=fixture(),read=f.deps.readTaskPygas;f.deps.readTaskPygas=async(...args)=>{f.task.parameterRevision=9;f.task.composition={status:'blocked'};return read(...args)};await invoke(f);});

test('missing workspace response identity is not silently accepted',async()=>{const f=fixture();f.deps.readTaskPygas=async()=>({project_id:'project'});await assert.rejects(invoke(f),/another workflow/);});

test('explicit false private guard cannot be treated as permission',async()=>{const f=fixture();f.deps.privateAccess=async()=>false;await assert.rejects(invoke(f),/access is denied/);assert.equal(f.reads.length,0);});
});

await __describe("explicit-setup-stage", async () => {
const test = __node_test;
function fixture(){let owner={provider:'codex',threadId:'actual-thread',taskId:null,serial:1};const routes=new Map([['installation.readiness',{id:'installation.readiness',phase:'installation'}],['cluster.connection-setup',{id:'cluster.connection-setup',phase:'setup'}],['compatibility',{id:'compatibility',phase:'toolchain'}],['md.gpumd',{id:'md.gpumd',phase:'runtime'}]]),api=explicitSetupStage({routes,current:()=>owner});return {api,routes,change:value=>owner={...owner,...value}};}
test('Ordinary calculation has no setup stage and does not invoke an instruction reader',()=>{const f=fixture();for(const route of f.routes.values())assert.equal(f.api.allowed('codex',route),false);});
test('Explicit manual setup admits only the exact provider/route for this instruction preparation',async()=>{const f=fixture();await f.api.prepare('codex','installation.readiness',async()=>{assert(f.api.allowed('codex',f.routes.get('installation.readiness')));assert.equal(f.api.allowed('deepseek',f.routes.get('installation.readiness')),false);assert.equal(f.api.allowed('codex',f.routes.get('cluster.connection-setup')),false);});assert.equal(f.api.allowed('codex',f.routes.get('installation.readiness')),false);});
test('A changed conversation ticket invalidates the stage before an awaited read returns',async()=>{const f=fixture();await assert.rejects(f.api.prepare('codex','installation.readiness',async()=>{f.change({threadId:'other',serial:2});assert.equal(f.api.allowed('codex',f.routes.get('installation.readiness')),false);}),/changed/);});
test('A model-selected ordinary route or foreign provider cannot open setup',async()=>{const f=fixture();for(const [provider,id] of [['codex','md.gpumd'],['codex','missing'],['deepseek','installation.readiness']])await assert.rejects(f.api.prepare(provider,id,()=>{throw Error('Reader must not execute');}),/explicit setup/);});
test('A stale finally cannot close a newer explicit setup selection',async()=>{const f=fixture();let releaseFirst,releaseSecond;const first=f.api.prepare('codex','installation.readiness',()=>new Promise(resolve=>releaseFirst=resolve));const second=f.api.prepare('codex','cluster.connection-setup',()=>new Promise(resolve=>releaseSecond=resolve));releaseFirst();await assert.rejects(first,/changed/);assert(f.api.allowed('codex',f.routes.get('cluster.connection-setup')));releaseSecond();await second;assert.equal(f.api.allowed('codex',f.routes.get('cluster.connection-setup')),false);});
test('Errors and explicit cancellation leave no reusable setup permission',async()=>{const f=fixture();await assert.rejects(f.api.prepare('codex','compatibility',()=>{throw Error('actual source unavailable');}),/unavailable/);assert.equal(f.api.allowed('codex',f.routes.get('compatibility')),false);await assert.rejects(f.api.prepare('codex','compatibility',async()=>f.api.clear()),/changed/);});


test('The selected project, runtime and input root are part of the exact setup owner',async()=>{for(const field of ['projectId','environmentId','inputRoot']){const f=fixture();await assert.rejects(f.api.prepare('codex','installation.readiness',async()=>{f.change({[field]:'new-selected-owner'});assert.equal(f.api.allowed('codex',f.routes.get('installation.readiness')),false);}),/changed/);assert.equal(f.api.allowed('codex',f.routes.get('installation.readiness')),false);}});

test('explicit progressive setup references remain readable only in their exact selected turn and lease',async()=>{
 const f=fixture();let lease=true;const options={retainForTurn:true,assertCurrent:()=>{},checkCurrent:()=>lease};
 await f.api.prepare('codex','cluster.connection-setup',async()=>({status:'passed'}),options);
 assert(f.api.allowed('codex',f.routes.get('cluster.connection-setup')));assert.equal(f.api.allowed('codex',f.routes.get('installation.readiness')),false);
 lease=false;assert.equal(f.api.allowed('codex',f.routes.get('cluster.connection-setup')),false);lease=true;f.change({serial:2});assert.equal(f.api.allowed('codex',f.routes.get('cluster.connection-setup')),false);
 await f.api.prepare('codex','cluster.connection-setup',async()=>({status:'already_loaded'}),options);assert(f.api.allowed('codex',f.routes.get('cluster.connection-setup')));f.api.clear('codex');assert.equal(f.api.allowed('codex',f.routes.get('cluster.connection-setup')),false);
});
test('failed entries or caller-supplied retention without trusted scope cannot retain setup reads',async()=>{
 const f=fixture();await assert.rejects(f.api.prepare('codex','cluster.connection-setup',async()=>({status:'passed'}),{retainForTurn:true}),/explicit setup/);
 await f.api.prepare('codex','cluster.connection-setup',async()=>({status:'blocked'}),{retainForTurn:true,assertCurrent:()=>{},checkCurrent:()=>true});assert.equal(f.api.allowed('codex',f.routes.get('cluster.connection-setup')),false);
});
});

await __describe("mcp-provider-scope", async () => {
const test = __node_test;
const base=()=>({url:'http://127.0.0.1:32123',tokens:{mcp:'fixture-scientific-token',admin:'MUST_NEVER_PASS_TO_AGENT'},transport:'fixture',health:{version:'test'}});
const auth=(s,c,provider,extra={})=>s.authenticate({pathname:'/providers/'+provider+'/mcp',authorization:'Bearer '+c.tokens.mcp,host:'127.0.0.1:32123',...extra});
test('All four agent connections have independent provider-bound credentials and no admin token',()=>{const s=new McpProviderScopes(),b=base(),cs=new Map();for(const p of ['codex','kimi','qwen','deepseek']){const c=s.connection(p,b);cs.set(p,c);assert.equal(c.tokens.admin,undefined);assert.equal(auth(s,c,p).provider,p);for(const [other,v]of cs)if(other!==p){assert.equal(auth(s,c,other),null);assert.equal(auth(s,v,p),null);}}assert.equal(new Set([...cs.values()].map(c=>c.tokens.mcp)).size,4);assert.equal(s.connection('codex',b).tokens.mcp,cs.get('codex').tokens.mcp);});
test('Base endpoint never authorizes scoped local readers; no path/query/origin/host bypass',()=>{const s=new McpProviderScopes(),b=base(),c=s.connection('codex',b);assert.equal(s.authenticate({pathname:'/mcp',authorization:'Bearer '+b.tokens.mcp,host:'127.0.0.1:32123'}).localReaders,false);assert.equal(s.authenticate({pathname:'/mcp',authorization:'Bearer '+c.tokens.mcp,host:'127.0.0.1:32123'}),null);for(const pathname of ['/providers/codex/mcp?provider=qwen','/providers/codex/../qwen/mcp','/providers/%63odex/mcp','//providers/codex/mcp','http://127.0.0.1:32123/providers/codex/mcp'])assert.equal(auth(s,c,'codex',{pathname}),null);assert.equal(auth(s,c,'codex',{origin:'https://untrusted.invalid'}),null);assert.equal(auth(s,c,'codex',{host:'untrusted.invalid:32123'}),null);});
test('Connection/provider lifecycle revocation invalidates old child credentials without touching another provider',()=>{const s=new McpProviderScopes(),b=base(),a=s.connection('codex',b),q=s.connection('qwen',b);s.revoke('codex');assert.equal(auth(s,a,'codex'),null);assert.equal(auth(s,q,'qwen').provider,'qwen');const again=s.connection('codex',b);assert.notEqual(again.tokens.mcp,a.tokens.mcp);assert.equal(auth(s,a,'codex'),null);s.bind({...b,tokens:{mcp:'new-upstream-worker-generation'}});assert.equal(auth(s,again,'codex'),null);assert.equal(auth(s,q,'qwen'),null);s.revokeAll();assert.equal(auth(s,again,'codex'),null);});
test('No nonlocal or caller-selected provider can issue a scope',()=>{const s=new McpProviderScopes();for(const provider of ['claude','Codex','../codex',''])assert.throws(()=>s.connection(provider,base()));for(const url of ['https://127.0.0.1:32123','http://example.invalid:32123','http://127.0.0.1:32123/mcp','http://user:pass@127.0.0.1:32123','http://127.0.0.1:32123/?x=1'])assert.throws(()=>s.connection('codex',{...base(),url}));assert.throws(()=>s.connection('codex',null));});

const context=(threadId='thread-a',extra={})=>({threadId,taskId:null,projectId:null,environmentId:null,inputRoot:null,...extra});
test('Trusted initial fills retain only the token, invalidating authenticated in-flight snapshots',()=>{
 const s=new McpProviderScopes(),b=base(),c=s.connection('codex',b),blank=auth(s,c,'codex');
 const first=s.bindContext('codex',context(),{allowInitialFill:true});assert.equal(first.rotated,false);assert.equal(s.connection('codex',b).tokens.mcp,c.tokens.mcp);assert.equal(blank.checkCurrent(),false);
 const started=auth(s,c,'codex');assert.equal(started.threadId,'thread-a');assert.equal(started.checkCurrent(),true);
 s.bindContext('codex',context('thread-a',{taskId:'task-a',projectId:'project-a',environmentId:'env-a',inputRoot:'/owned/a'}),{allowInitialFill:true});assert.equal(started.checkCurrent(),false);assert.equal(s.connection('codex',b).tokens.mcp,c.tokens.mcp);assert.equal(auth(s,c,'codex').taskId,'task-a');
});
for(const key of ['threadId','taskId','projectId','environmentId','inputRoot'])test('Changing already-bound '+key+' revokes the exact lease despite an initial-fill flag',()=>{
 const s=new McpProviderScopes(),b=base();s.connection('codex',b);const old=context('thread-a',{taskId:'task-a',projectId:'project-a',environmentId:'env-a',inputRoot:'/owned/a'});s.bindContext('codex',old);const c=s.connection('codex',b),snap=auth(s,c,'codex'),other=s.connection('kimi',b);
 const result=s.bindContext('codex',{...old,[key]:key==='inputRoot'?'/owned/b':'changed'},{allowInitialFill:true});assert.equal(result.rotated,true);assert.equal(auth(s,c,'codex'),null);assert.equal(snap.checkCurrent(),false);assert.equal(auth(s,other,'kimi').checkCurrent(),true);assert.notEqual(s.connection('codex',b).tokens.mcp,c.tokens.mcp);
});
test('Nonpristine null fills and clearing a bound context require fresh leases',()=>{
 const s=new McpProviderScopes(),b=base();const c=s.connection('deepseek',b);s.bindContext('deepseek',context());assert.equal(auth(s,c,'deepseek'),null);const d=s.connection('deepseek',b);s.bindContext('deepseek',{});assert.equal(auth(s,d,'deepseek'),null);
});
test('No stale authenticated scope revives after revoke, identical rebinding or worker restart',()=>{
 const s=new McpProviderScopes(),b=base(),c=s.connection('qwen',b),a=auth(s,c,'qwen'),admin=s.authenticate({pathname:'/mcp',authorization:'Bearer '+b.tokens.mcp,host:'127.0.0.1:32123'});s.revoke('qwen');s.connection('qwen',b);assert.equal(a.checkCurrent(),false);s.revokeAll();s.bind(b);assert.equal(admin.checkCurrent(),false);
});
test('Context rejects malformed/unknown identity values instead of trusting model flags',()=>{
 const s=new McpProviderScopes(),b=base();s.connection('codex',b);for(const value of [{threadId:42},{threadId:''},{threadId:'a\nb'},{pristine:true},[],null])assert.throws(()=>s.bindContext('codex',value));assert.throws(()=>s.bindContext('codex',{}, {allowInitialFill:'yes'}));
});
test('compatible has the same exact provider lease, path and revocation boundary as the other providers',()=>{const s=new McpProviderScopes(),b=base();s.connection('compatible',b);s.bindContext('compatible',context('compatible-thread'));const c=s.connection('compatible',b),scope=auth(s,c,'compatible');assert.equal(scope.provider,'compatible');assert.equal(scope.threadId,'compatible-thread');assert.equal(scope.checkCurrent(),true);for(const pathname of ['/providers/compatible/mcp?provider=codex','/providers/compatible/../codex/mcp','/providers/%63ompatible/mcp','/providers/compatible_extra/mcp'])assert.equal(auth(s,c,'compatible',{pathname}),null);assert.equal(auth(s,c,'codex'),null);assert.equal(auth(s,s.connection('codex',b),'compatible'),null);s.revoke('compatible');assert.equal(scope.checkCurrent(),false);assert.equal(auth(s,c,'compatible'),null);});
});

await __describe("resource-routing", async () => {
const test = __node_test;
function fixture(){
 let selection={schemaVersion:2,kind:'ssh-connection',selectionId:'selection',connectionId:'connection',profileId:'profile',profileVersion:1},state={...selection,serviceId:'service',attemptId:'attempt',status:'connected',workflowReady:true},serviceGrant=false,shellGrant=false,probes=0;
 const endpoint={url:'http://127.0.0.1:30001/providers/codex',tokens:{mcp:'service-token'},transport:'ssh-connection'},shell={url:'http://127.0.0.1:30002/providers/codex',tokens:{mcp:'shell-token'},transport:'desktop-terminal'},bridgeWorkers=new Map();
 const worker={connection:{},identity:{kind:'ssh',version:3,connectionId:'connection',profileId:'profile',profileVersion:1},connectionTarget:{connectionId:'connection',serviceId:'service'},providerConnection:()=>endpoint,bindProviderContext:()=>({rotated:false}),probeTools:async()=>{probes++;return {status:'ready',count:7};}};
 const resource={peek:()=>selection,capture:()=>({selection}),assertCurrent(){},status:async()=>({...selection,status:'selected',connectionStatus:'authenticated',authentication:'verified'})},service={peek:()=>state,hasCurrentGrant:p=>serviceGrant&&p==='codex'},sharedTerminal={hasCurrentGrant:p=>shellGrant&&p==='codex',list:async()=>({sessions:[{kind:'ssh',sessionId:'shell',connectionId:'connection',owner:'agent',alive:true}]})};
 const routing=createAgentResourceRouting({worker,terminal:()=>({providerConnection:()=>shell,bindProviderContext:()=>({rotated:false})}),resource:()=>resource,sharedTerminal:()=>sharedTerminal,agents:()=>({bridgeWorkers}),service:()=>service});
 return {routing,worker,resource,bridgeWorkers,endpoint,shell,grant:v=>{serviceGrant=v;},shellGrant:v=>{shellGrant=v;},state:v=>{state={...state,...v};},legacy:()=>{selection={schemaVersion:1,kind:'ssh-terminal',sessionId:'legacy'};},probes:()=>probes};
}
test('stable service discovery does not grant scientific or shell operations before separate handoff',async()=>{const f=fixture();assert.equal(f.routing.providerConnection('codex'),f.endpoint);assert.equal((await f.routing.readiness('codex')).status,'blocked');assert.equal(f.probes(),0);assert.throws(()=>f.routing.scope('codex','turn/start').assertCurrent());assert.doesNotThrow(()=>f.routing.scope('codex','thread/start').assertCurrent());});
test('service grant enables scientific route independently of human-owned shell',async()=>{const f=fixture();f.grant(true);assert.equal(f.routing.workerSelected('codex'),true);assert.equal((await f.routing.readiness('codex')).scope,'workflow');assert.equal(f.probes(),1);assert.equal((await f.routing.readiness('qwen')).status,'blocked');assert.equal(f.routing.providerConnection('codex'),f.endpoint);});
test('an independent shell grant exposes only the terminal endpoint while service remains connected but human-owned',async()=>{const f=fixture();f.shellGrant(true);assert.equal(f.routing.workerSelected('codex'),false);const ready=await f.routing.readiness('codex');assert.equal(ready.status,'ready');assert.equal(ready.scope,'terminal-only');assert.equal(f.probes(),0);assert.equal(f.routing.providerConnection('codex'),f.shell);f.routing.scope('codex','turn/start').assertCurrent();});
test('unknown, stopped or failed service never disables an independently granted live shell',async()=>{for(const status of ['unknown','stopping','failed','idle','disconnected']){const f=fixture();f.grant(true);f.shellGrant(true);f.state({status,workflowReady:false});assert.equal(f.routing.providerConnection('codex'),f.shell);assert.equal((await f.routing.readiness('codex')).status,'ready');assert.equal(f.routing.workerSelected('codex'),false);assert.equal(f.probes(),0);}});
test('service failure does not acquire an ungranted shell or reconnect automatically',async()=>{const f=fixture();f.grant(true);f.state({status:'unknown',workflowReady:false});assert.equal((await f.routing.readiness('codex')).status,'blocked');assert.throws(()=>f.routing.scope('codex','turn/start').assertCurrent());assert.equal(f.probes(),0);});
test('captured scientific request is invalidated by service reclaim even if shell permission remains valid',()=>{const f=fixture();f.grant(true);f.shellGrant(true);const captured=f.routing.scope('codex','turn/start');captured.assertCurrent();f.grant(false);assert.throws(captured.assertCurrent);assert.doesNotThrow(()=>f.routing.scope('codex','turn/start').assertCurrent(),'a new explicitly terminal-only request may use its existing shell grant');});
test('captured shell request cannot silently become a service request after shell reclaim',()=>{const f=fixture();f.shellGrant(true);const captured=f.routing.scope('codex','turn/start');f.grant(true);f.shellGrant(false);assert.throws(captured.assertCurrent);});
test('a legacy terminal record cannot become authenticated by inference or borrowed grants',async()=>{const f=fixture();f.grant(true);f.shellGrant(true);f.legacy();assert.equal(f.routing.providerConnection('codex'),undefined);assert.equal((await f.routing.readiness('codex')).reason,'legacy_connection_requires_login');assert.throws(()=>f.routing.scope('codex','turn/start').assertCurrent());});
test('explicit ordinary SSH sharing exposes only the owned shell to the same chat until reclaimed',async()=>{
 const selection={schemaVersion:1,kind:'ssh-terminal',selectionId:'selected',sessionId:'original',profileId:'profile',profileVersion:1};
 const endpoint={transport:'desktop-terminal'};
 let granted=true;
 const resource={peek:()=>selection,capture:()=>({selection}),assertCurrent(){},
  status:async()=>({...selection,status:'selected',processStatus:'running',operator:'agent',agentReady:granted,authentication:'not_observed'})};
 const routing=createAgentResourceRouting({
  resource:()=>resource,
  sharedTerminal:()=>({ownsSession:id=>id==='original',hasCurrentGrant:(provider,id,{threadId})=>granted&&provider==='codex'&&id==='original'&&threadId==='mine'}),
  terminal:()=>({providerConnection:()=>endpoint}),worker:{},agents:()=>({}),
 });
 assert.equal(routing.providerConnection('codex',undefined,{threadId:'mine'}),endpoint);
 assert.equal(routing.providerConnection('codex',undefined,{threadId:'other'}),undefined);
 assert.equal((await routing.readiness('codex','mine')).scientificStatus,'blocked');
 assert.equal((await routing.readiness('codex','other')).status,'blocked');
 const turn=routing.scope('codex','turn/start',{threadId:'mine'});turn.assertCurrent();
 granted=false;assert.throws(()=>turn.assertCurrent());
 assert.equal(routing.workerSelected('codex'),false);
});
test('another connection or service identity cannot supply the selected scientific route',async()=>{const f=fixture();f.grant(true);f.worker.connectionTarget.serviceId='other';assert.equal(f.routing.workerSelected('codex'),false);assert.equal((await f.routing.readiness('codex')).status,'blocked');assert.equal(f.routing.turnContext('codex'),null);});
test('resource context explains progressive setup and serialized terminal access without leaking credentials',()=>{const f=fixture();f.grant(true);const text=f.routing.turnContext('codex');assert.match(text,/managed service uses its own channel/);assert.match(text,/explicitly selects a shared-shell service transport, ordinary input resumes after its exchange is confirmed/);assert.match(text,/Incomplete inventory.*warnings/);assert.match(text,/inspect_compute_resource/);assert.doesNotMatch(text,/shellIndependent|reserved_for_service_protocol|service-token|shell-token|30001/);assert.equal(f.routing.turnContext('deepseek'),null);});
test('a restored hosted chat gets original SSH recovery guidance without a current lease',()=>{
 const routing=createAgentResourceRouting({managed:()=>({})});
 const context=routing.turnContext('deepseek','restored-chat');
 assert.match(context,/original saved profile.*live terminal or pending login/);
 assert.match(context,/prompts in that attempt’s private terminal/);
 assert.match(context,/waiting or timed-out check leaves authentication unconfirmed/);
 assert.match(context,/confirmed lost.*the user can sign in again on that profile/);
 assert.match(context,/verifies the same remote identity and workspace and restores eligible conversation leases/);
 assert.match(context,/List the current resources and terminals before using the restored channel/);
 assert.match(context,/unknown jobs using their original IDs and receipts/);
});
test('incomplete tool inventory keeps the authorized service route with an explicit setup warning',async()=>{const f=fixture();f.grant(true);f.worker.probeTools=async()=>({status:'warning',count:3,message:'Configure the existing environment'});const v=await f.routing.readiness('codex');assert.equal(v.status,'ready');assert.equal(v.scope,'workflow');assert.equal(v.warning,true);assert.equal(v.scientificStatus,'warning');assert.equal(v.count,3);assert.equal(f.routing.providerConnection('codex'),f.endpoint);f.routing.scope('codex','turn/start').assertCurrent();});
test('fresh stale or unauthenticated resource status blocks cached service and shell grants together',async()=>{for(const patch of [{status:'stale',reason:'profile_changed'},{authentication:'lost'},{connectionStatus:'unavailable'},{connectionId:'other'},{profileVersion:2}]){const f=fixture();f.grant(true);f.shellGrant(true);const status=f.resource.status;f.resource.status=async()=>({...await status(),...patch});assert.equal((await f.routing.readiness('codex')).status,'blocked');assert.equal(f.probes(),0);}});

test('manual service discovery preparation changes neither grants nor readiness and blocks model dispatch',async()=>{const f=fixture();f.shellGrant(true);const ticket=f.routing.prepareHandoff({provider:'codex',capability:'service',connectionId:'connection',attemptId:'attempt'});assert.equal(f.routing.providerConnection('codex'),f.endpoint);assert.equal(f.routing.workerSelected('codex'),false);assert.equal((await f.routing.readiness('codex')).scope,'terminal-only');assert.throws(()=>f.routing.scope('codex','turn/start').assertCurrent(),/交接/);ticket.release();assert.equal(f.routing.providerConnection('codex'),f.shell);assert.doesNotThrow(()=>f.routing.scope('codex','turn/start').assertCurrent());});

test('superseding handoff invalidates the previous ticket and its finally cannot release the newer one',()=>{const f=fixture();const old=f.routing.prepareHandoff({provider:'codex',capability:'service',connectionId:'connection',attemptId:'attempt'}),next=f.routing.prepareHandoff({provider:'codex',capability:'terminal',connectionId:'connection',sessionId:'shell'});assert.throws(old.assertCurrent,/handoff_changed/);old.release();next.assertCurrent();assert.equal(f.routing.providerConnection('codex'),f.shell);next.release();assert.equal(f.routing.providerConnection('codex'),f.endpoint);});

test('service preparation refuses unknown or foreign instances and freezes the exact worker identity',()=>{for(const mutate of [f=>f.state({status:'unknown'}),f=>f.state({attemptId:'other'}),f=>{f.worker.connectionTarget.serviceId='other';}]){const f=fixture();mutate(f);assert.throws(()=>f.routing.prepareHandoff({provider:'codex',capability:'service',connectionId:'connection',attemptId:'attempt'}));}for(const mutate of [f=>f.state({serviceId:'other'}),f=>{f.worker.identity.runtime='/other';},f=>{f.worker.connectionTarget.runtime='/other';},f=>{f.worker.connection={};}]){const f=fixture(),ticket=f.routing.prepareHandoff({provider:'codex',capability:'service',connectionId:'connection',attemptId:'attempt'});mutate(f);assert.throws(ticket.assertCurrent);assert.throws(()=>f.routing.providerConnection('codex'));ticket.release();}});

test('a terminal handoff retaining an existing service endpoint cannot outlive that separate service grant',()=>{const f=fixture();f.grant(true);const ticket=f.routing.prepareHandoff({provider:'codex',capability:'terminal',connectionId:'connection',sessionId:'shell'});assert.equal(f.routing.providerConnection('codex'),f.endpoint);f.grant(false);assert.throws(ticket.assertCurrent);assert.throws(()=>f.routing.providerConnection('codex'));ticket.release();});
});

await __describe("service-handoff", async () => {
const test = __node_test;
function fixture(){
 const rows=new Map(),calls=[],catalog={get:(k,id)=>structuredClone(rows.get(k+id)),put:(k,id,v)=>{rows.set(k+id,structuredClone(v));return v;},list:k=>[...rows].filter(([id])=>id.startsWith(k)).map(([,v])=>v)},records=new TaskRecords(catalog,()=>{});
 let selection={schemaVersion:2,kind:'ssh-connection',connectionId:'connection',profileId:'profile',profileVersion:1},state={...selection,status:'connected',serviceId:'service',attemptId:'attempt',workflowReady:true,operator:'human',revision:1},gate=null,busy=false;
 const agents={active:'codex',selectContext:async()=>{},connect:async p=>{calls.push({method:'connect'});if(gate)await gate;agents.active=p;},rpc:async(p,method,params)=>{assert(['thread/start','thread/resume'].includes(method),'No model turn during handoff');calls.push({method});return {thread:{id:method==='thread/start'?'real-empty-thread':params.threadId,turns:[]}};}};
 const workflowContext=createAgentWorkflowContext({records,activeTasks:new Map(),selectedProvider:()=>agents.active}),resourceRouting={capture:()=>{const before=structuredClone(selection);return {selection:before,assertCurrent:()=>assert.deepEqual(selection,before)};}};
 const service={peek:()=>structuredClone(state),owner:v=>{assert.equal(v.connectionId,state.connectionId);assert.equal(v.attemptId,state.attemptId);calls.push({method:'service.owner',owner:v.owner,scope:v.scope});state={...state,operator:v.owner,revision:state.revision+1};return structuredClone(state);}};
 const assertIdle=()=>{if(busy)throw Error('busy');},rpc=createAgentRequests({runtime:()=>({agents,catalog,taskRecords:records,workflowContext,resourceRouting,assertIdleAgent:assertIdle,emit(){}})}),handoff=createServiceHandoff({service:()=>service,workflowContext,agents,records,resourceRouting,agentRpc:v=>rpc(v),assertIdle});
 return {handoff,records,agents,workflowContext,calls,state:()=>state,changeService:()=>{state={...state,attemptId:'replacement'};},changeSelection:()=>{selection={...selection,connectionId:'other'};},gate:v=>{gate=v;},busy:v=>{busy=v;}};
}
const intent={connectionId:'connection',attemptId:'attempt',owner:'agent',provider:'codex'},until=async predicate=>{for(let i=0;i<30&&!predicate();i++)await new Promise(r=>setImmediate(r));assert(predicate());};
test('service handoff creates one real empty conversation without any terminal port or model turn',async()=>{const f=fixture(),result=await f.handoff.owner(intent);assert.equal(result.operator,'agent');assert.equal(result.conversation.threadId,'real-empty-thread');assert.equal(f.calls.filter(v=>v.method==='thread/start').length,1);assert.deepEqual(f.calls.find(v=>v.method==='service.owner').scope,{provider:'codex',threadId:'real-empty-thread'});});
test('existing conversation is resumed and its exact context is used without creating a replacement',async()=>{const f=fixture();f.records.remember({provider:'codex',threadId:'existing',projectId:null});f.workflowContext.begin('codex','existing');const result=await f.handoff.owner(intent);assert.equal(result.conversation,undefined);assert.equal(result.operator,'agent');assert.equal(f.calls.filter(v=>v.method==='thread/start').length,0);assert.equal(f.calls.filter(v=>v.method==='thread/resume').length,1);});
test('human service reclaim remains immediate during a model reply and does not change shell ownership',async()=>{const f=fixture();f.busy(true);const result=await f.handoff.owner({...intent,owner:'human'});assert.equal(result.operator,'human');assert.deepEqual(f.calls,[{method:'service.owner',owner:'human',scope:undefined}]);});
test('service reclaim fences a pending provider connection without starting another chat',async()=>{const f=fixture();let release;f.gate(new Promise(r=>{release=r;}));const pending=f.handoff.owner(intent);await until(()=>f.calls.some(v=>v.method==='connect'));await f.handoff.owner({...intent,owner:'human'});release();await assert.rejects(pending);assert.equal(f.calls.filter(v=>v.method==='thread/start').length,0);assert.equal(f.calls.filter(v=>v.owner==='agent').length,0);});
for(const change of ['changeService','changeSelection'])test('pending service handoff cannot adopt '+change,async()=>{const f=fixture();let release;f.gate(new Promise(r=>{release=r;}));const pending=f.handoff.owner(intent);await until(()=>f.calls.some(v=>v.method==='connect'));f[change]();release();await assert.rejects(pending);assert.equal(f.calls.filter(v=>v.owner==='agent').length,0);});
test('a forged scope, terminal epoch or malformed connection identity is never accepted',async()=>{for(const v of [{...intent,scope:{provider:'codex',threadId:'forged'}},{...intent,ownerEpoch:2},{...intent,connectionId:'../private'},{...intent,provider:'foreign'}]){const f=fixture();await assert.rejects(f.handoff.owner(v));assert.equal(f.calls.length,0);}});
test('a failed provider connection grants no service use and never changes the authenticated resource',async()=>{const f=fixture();f.agents.connect=async()=>{throw Error('provider unavailable');};await assert.rejects(f.handoff.owner(intent),/provider unavailable/);assert.equal(f.state().operator,'human');assert(!f.calls.some(v=>v.owner==='agent'));});
});

await __describe("worker-resource-use", async () => {
const test = __node_test;
test('scoped MCP discovery stays stable while every tool-call route requires current resource usage',async t=>{
 let granted=false,throwGuard=false,forwarded=0,local=0,scoped=0,authoring=0;
 const upstream=http.createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));if(body.method==='tools/call')forwarded++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:body.method==='tools/list'?{tools:[{name:'upstream_task'}]}:{content:[{type:'text',text:'synthetic upstream acknowledgement'}]}}));});
 await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
 const worker=new WorkerClient();worker.upstream='http://127.0.0.1:'+upstream.address().port;worker.connection={tokens:{mcp:'synthetic-base-token',admin:'synthetic-admin-token'},transport:'ssh-terminal'};
 worker.setResourceUseGuard((provider,scope)=>{assert.equal(provider,'codex');assert.equal(scope.threadId,'thread');if(throwGuard)throw Error('private failure detail');return granted;});
 worker.setAuthoringGuard({before:()=>{authoring++;}});
 worker.setLocalTools([{name:'local_task'}],async()=>{local++;return {ok:true};});worker.setScopedTools([{name:'scoped_read'}],async()=>{scoped++;return {ok:true};});
 t.after(async()=>{worker.close();upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve));});
 await worker.exposeTools({});worker.bindProviderContext('codex',{threadId:'thread'});const endpoint=worker.providerConnection('codex');
 const request=(method,params,connection=endpoint)=>fetch(connection.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+connection.tokens.mcp,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,...params?{params}:{}})});
 assert.equal((await request('initialize')).status,200);const inventory=await(await request('tools/list')).json();assert.deepEqual(inventory.result.tools.map(tool=>tool.name),['upstream_task','local_task','scoped_read']);
 for(const name of ['upstream_task','local_task','scoped_read']){const response=await request('tools/call',{name,arguments:{}});assert.equal(response.status,403);assert.equal(await response.text(),'');}
 assert.deepEqual({forwarded,local,scoped,authoring},{forwarded:0,local:0,scoped:0,authoring:0});
 granted=true;for(const name of ['upstream_task','local_task','scoped_read'])assert.equal((await request('tools/call',{name,arguments:{}})).status,200);assert.deepEqual({forwarded,local,scoped,authoring},{forwarded:1,local:1,scoped:1,authoring:3});assert.equal(worker.providerConnection('codex').tokens.mcp,endpoint.tokens.mcp);
 granted=false;for(const name of ['upstream_task','local_task','scoped_read'])assert.equal((await request('tools/call',{name,arguments:{}})).status,403);
 throwGuard=true;const denied=await request('tools/call',{name:'local_task',arguments:{}});assert.equal(denied.status,403);assert.equal(await denied.text(),'');assert.deepEqual({forwarded,local,scoped,authoring},{forwarded:1,local:1,scoped:1,authoring:3});
 // Desktop-owned base access is separate from the provider's usage grant.
 assert.equal((await request('tools/call',{name:'local_task',arguments:{}},worker.connection)).status,200);assert.equal(local,2);
});

test('version3 combined gateway retains shell tools and checks shell and service grants separately by actual tool name',async t=>{
 const calls=[],upstream=http.createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));calls.push(body.method==='tools/call'?body.params.name:body.method);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:body.method==='tools/list'?{tools:[{name:'list_clusters'}]}:{content:[{type:'text',text:'owned remote'}]}}));});await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
 const worker=new WorkerClient();worker.upstream='http://127.0.0.1:'+upstream.address().port;worker.identity={kind:'ssh',version:3,connectionId:'connection'};worker.connection={tokens:{mcp:'owned-base'},transport:'ssh-connection'};
 let shell=false,service=false,local=0;const names=['list_shared_terminals','read_shared_terminal','write_shared_terminal'];worker.setLocalTools(names.map(name=>({name})),async()=>{local++;return {owned:true};});worker.setResourceUseGuard((_provider,_scope,name)=>names.includes(name)?shell:service);await worker.exposeTools({});worker.bindProviderContext('codex',{threadId:'thread'});const endpoint=worker.providerConnection('codex');
 t.after(async()=>{worker.close();upstream.closeAllConnections();await new Promise(r=>upstream.close(r));});
 const request=(method,name)=>fetch(endpoint.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+endpoint.tokens.mcp,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,...name?{params:{name,arguments:{}}}:{}})});
 const inventory=await(await request('tools/list')).json();assert.deepEqual(inventory.result.tools.map(v=>v.name),['list_clusters',...names]);
 service=true;assert.equal((await request('tools/call','list_clusters')).status,200);assert.equal((await request('tools/call','read_shared_terminal')).status,403);
 service=false;shell=true;assert.equal((await request('tools/call','list_clusters')).status,403);assert.equal((await request('tools/call','read_shared_terminal')).status,200);assert.equal(local,1);assert.equal(calls.filter(v=>v==='list_clusters').length,1);
});
});

await __describe("worker-tools", async () => {
const test = __node_test;
test('Unified MCP gateway augments tool inventory without exposing desktop/admin routes',async()=>{
 const upstream=http.createServer(async(req,res)=>{if(req.url==='/api/health'){assert.equal(req.headers.authorization,'Bearer admin-test');res.end(JSON.stringify({ok:true}));return;}assert.equal(req.headers.authorization,'Bearer mcp-test');const chunks=[];for await(const c of req)chunks.push(c);const b=JSON.parse(Buffer.concat(chunks));res.end(JSON.stringify({jsonrpc:'2.0',id:b.id,result:{tools:[{name:'present_task'}]}}));});await new Promise(r=>upstream.listen(0,'127.0.0.1',r));const w=new WorkerClient();w.upstream='http://127.0.0.1:'+upstream.address().port;w.connection={tokens:{admin:'admin-test',mcp:'mcp-test'},transport:'localhost'};w.setLocalTools([{name:'search_materials_project'}],async(name,args)=>({query:args.query}));
 try{await w.exposeTools({});const call=async body=>fetch(w.connection.url+'/mcp',{method:'POST',headers:{Authorization:'Bearer mcp-test'},body:JSON.stringify({jsonrpc:'2.0',...body})});const list=await(await call({id:1,method:'tools/list'})).json();assert.deepEqual(list.result.tools.map(v=>v.name),['present_task','search_materials_project']);const result=await(await call({id:2,method:'tools/call',params:{name:'search_materials_project',arguments:{query:'Si'}}})).json();assert.deepEqual(JSON.parse(result.result.content[0].text),{query:'Si'});assert.equal((await fetch(w.connection.url+'/api/health',{headers:{Authorization:'Bearer admin-test'}})).status,403);assert.equal((await fetch(w.connection.url+'/mcp',{headers:{Authorization:'Bearer mcp-test',Origin:'https://example.com'}})).status,403);assert.deepEqual(await w.request('GET','/api/health'),{ok:true});}finally{w.close();upstream.closeAllConnections();await new Promise(r=>upstream.close(r));}
});
});

await __describe("workspace-materialize-transport", async () => {
const test = __node_test;
const route='/api/workspace/materialize';
function startFixture(args){
 const win=process.platform==='win32';
 const child=spawn(win?'wsl.exe':'python3',win?['-d',process.env.STUDIO_TEST_WSL_DISTRIBUTION,'--','python3',...args]:args,
  {stdio:['pipe','pipe','pipe'],windowsHide:true});
 const lines=createInterface({input:child.stdout});
 let stderr='',spawnError;
 child.stderr.setEncoding('utf8').on('data',value=>stderr+=value);
 child.on('error',error=>{spawnError=error;});
 child.stdin.on('error',()=>{}); // A fixture that exited first can close its pipe before cleanup.
 const done=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal,spawnError,stderr})));
 return {child,lines,done};
}
async function bounded(promise,timeout,message){
 let timer;
 try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),timeout);})]);}
 finally{clearTimeout(timer);}
}
async function stopFixture(fixture,name,input){
 try{
  if(!fixture.child.stdin.destroyed)fixture.child.stdin.end(input);
  let result;
  try{result=await bounded(fixture.done,5000,name+' did not stop after closing stdin');}
  catch(error){
   fixture.child.kill();
   await bounded(fixture.done,5000,name+' did not exit after termination');
   throw error;
  }
  if(result.spawnError)throw result.spawnError;
  assert.deepEqual(result,{code:0,signal:null,spawnError:undefined,stderr:''},name+' exit');
 }finally{fixture.lines.close();}
}
async function connected(t){
 const pythonPath=fileURLToPath(new URL("../fixtures/workspace-materialize-server.py",import.meta.url));
 const launchPath=process.platform==='win32'?pythonPath.replaceAll('\\','/').replace(/^([A-Za-z]):\//,(_,drive)=>'/mnt/'+drive.toLowerCase()+'/'):pythonPath;
 const server=startFixture([launchPath]),worker=new WorkerClient();
 let relay;
 t.after(async()=>{
  // Let the fixture drain the worker relay by EOF. In normal production close()
  // owns termination. Here the test owns both spawned fixture processes.
  worker.relay=null;
  worker.close();
  try{if(relay)await stopFixture(relay,'materialize relay');}
  finally{await stopFixture(server,'materialize server','stop\n');}
 });
 const [line]=await bounded(Promise.race([
  once(server.lines,'line'),
  server.done.then(({code,spawnError,stderr})=>{throw Error('materialize server exited before readiness ('+code+'): '+stderr,{cause:spawnError});})
 ]),45000,'materialize server startup timed out');
 const item=JSON.parse(line);
 worker.upstream='http://127.0.0.1:'+item.port;
 worker.connection={url:worker.upstream,tokens:{admin:'synthetic-admin',mcp:'synthetic-mcp'}};
 relay=startFixture([item.relay,'--root',item.root,'--port',String(item.port)]);
 worker.relay=relay.child;
 relay.lines.on('line',line=>{
  const value=JSON.parse(line),pending=worker.pending.get(value.id);
  if(pending){clearTimeout(pending.timer);worker.pending.delete(value.id);pending.resolve(value);}
 });
 void relay.done.then(({code,spawnError,stderr})=>worker.reject(Error('materialize relay exited ('+code+'): '+stderr,{cause:spawnError})));
 return worker;
}
test('internal materialization route is allowed while renderer aliases remain denied',()=>{assert.doesNotThrow(()=>assertWorkerRoute('POST',route));for(const value of [route,route+'/',route+'?x=1',route+'#x'])assert.throws(()=>assertRendererWorkerRoute('POST',value));assert.throws(()=>assertWorkerRoute('GET',route));});
test('real WorkerClient reaches actual copied Python dispatch/atomic creator; identical retry and conflict preserve bytes',{skip:process.platform==='win32'&&!process.env.STUDIO_TEST_WSL_DISTRIBUTION},async t=>{const w=await connected(t),data={project_id:'owned',name:'stage/run.in',content:'run 12\n'};const a=await w.request('POST',route,data),b=await w.request('POST',route,data);assert.equal(a.status,'created');assert.equal(b.status,'identical');assert.equal(a.sha256,b.sha256);await assert.rejects(()=>w.request('POST',route,{...data,content:'run 999\n'}),/never overwrite/);assert.equal((await w.request('POST',route,data)).sha256,a.sha256);});
test('actual Python dispatch rejects MCP/nonadmin and arbitrary overwrite fields',{skip:process.platform==='win32'&&!process.env.STUDIO_TEST_WSL_DISTRIBUTION},async t=>{const w=await connected(t),data={project_id:'owned',name:'stage/run.in',content:'run 12\n'},response=await w.forward('POST',route,data,true);assert.equal(response.status,403);await assert.rejects(()=>w.request('POST',route,{...data,expected_sha256:null}),/Exact typed/);assert.equal((await w.request('POST',route,data)).status,'created');});
});
