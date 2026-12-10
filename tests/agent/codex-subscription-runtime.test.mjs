import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createCodexSubscriptionRuntime} from '../../desktop/platform/codex-subscription-runtime.mjs';import {CodexBridge} from '../../agent/providers/codex.mjs';
import {ISOLATION_FEATURES,constrainedRequest} from '../../desktop/platform/codex-isolation.mjs';
import {AgentHub} from '../../agent/providers/agent-hub.mjs';
import {EventEmitter} from 'node:events';
import {checkGenerated} from '../helpers/historical-properties.mjs';

test('first login needs no native model cache and authentication cannot dispatch conversations or scientific tools',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-codex-fresh-auth-')),sourceHome=path.join(root,'empty-native');fs.mkdirSync(sourceHome);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const runtime={execute:async(_file,args)=>({stdout:args[0]==='features'?[...ISOLATION_FEATURES,'skip_host_skill_discovery'].map(key=>key+' stable true').join('\n'):'[]'})};
 const host=createCodexSubscriptionRuntime({root:path.join(root,'studio'),sourceHome,runtime}),dependencies={probe:async()=>[]};
 await assert.rejects(host.prepareIsolation('fixture-cli',path.join(root,'full'),{},null,dependencies),error=>error.failure==='model_metadata_missing');
 const isolation=await host.prepareIsolation('fixture-cli',path.join(root,'login'),{},null,{...dependencies,authenticationOnly:true});
 assert.equal(isolation.authenticationOnly,true);assert.equal(isolation.worker,null);assert.equal(isolation.catalog,undefined);
 assert(ISOLATION_FEATURES.every(feature=>isolation.config['features.'+feature]===false));
 for(const method of ['account/read','account/login/start','account/logout','model/list'])assert.deepEqual(constrainedRequest(method,{},isolation),{});
 for(const method of ['thread/start','thread/resume','turn/start','thread/read','command/exec','mcpServer/tool/call'])assert.throws(()=>constrainedRequest(method,{},isolation),/authentication connection/);
 await assert.rejects(host.prepareIsolation('fixture-cli',path.join(root,'invalid-login'),{},{url:'http://127.0.0.1:12345/providers/codex',tokens:{mcp:'fixture'}},{...dependencies,authenticationOnly:true}),/Authentication cannot attach scientific tools/);
 const cache={models:[{slug:'fixture-model',display_name:'Public fixture model',supported_reasoning_levels:[],input_modalities:['text']}]};
 fs.writeFileSync(path.join(root,'studio/subscription-home/models_cache.json'),JSON.stringify(cache));
 const full=await host.prepareIsolation('fixture-cli',path.join(root,'after-login'),{},null,dependencies);
 assert.deepEqual(full.catalog.models,['fixture-model']);assert.equal(full.authenticationOnly,undefined);
 fs.writeFileSync(path.join(root,'studio/subscription-home/models_cache.json'),'invalid');
 fs.writeFileSync(path.join(sourceHome,'models_cache.json'),JSON.stringify(cache));
 await assert.rejects(host.prepareIsolation('fixture-cli',path.join(root,'invalid-cache'),{},null,dependencies),error=>error.failure==='model_metadata_invalid');
});

test('9bd43fee: a first Codex sign-in with no model cache exposes account operations only',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'aimlab-first-login-properties-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const runtime={execute:async(_file,args)=>({stdout:args[0]==='features'?[...ISOLATION_FEATURES,'skip_host_skill_discovery'].map(key=>key+' stable true').join('\n'):'[]'})};
 const host=createCodexSubscriptionRuntime({root:path.join(root,'studio'),sourceHome:path.join(root,'empty-native'),runtime});
 await checkGenerated(async ({pick,string,index})=>{
  const isolation=await host.prepareIsolation('fixture-cli',path.join(root,`login-${index}`),{},null,{probe:async()=>[],authenticationOnly:true});
  assert.equal(isolation.catalog,undefined);
  assert.equal(isolation.worker,null);
  const allowed=pick(['account/read','account/login/start','account/logout','model/list']);
  const blocked=pick(['thread/start','thread/resume','thread/read','turn/start','turn/steer','mcpServer/tool/call']);
  assert.deepEqual(constrainedRequest(allowed,{},isolation),{});
  assert.throws(()=>constrainedRequest(blocked,{threadId:`old-${string('abcdefghijklmnopqrstuvwxyz')}`},isolation),/authentication connection/);
 });
});

test('account inspection and login start a tool-free authentication connection before full model validation',async()=>{
 const codex=new EventEmitter(),starts=[],requests=[];let workerReads=0;
 codex.start=async(executable,worker,config,options)=>{starts.push({executable,worker,options});codex.process={};codex.isolation={authenticationOnly:options.authenticationOnly};return {};};
 codex.request=async(method,params)=>{requests.push({method,params});return method==='account/read'?{account:null}:{type:'chatgpt',loginId:'fixture-login',authUrl:'https://auth.openai.com/fixture'};};
 codex.close=()=>{codex.process=null;};
 const hub=new AgentHub({codex,root:path.resolve('.studio/codex-auth-fixture'),catalog:{get:()=>null,list:()=>[]},vault:{get:()=>null},settings:()=>({codexPath:'fixture-cli'}),worker:()=>{workerReads++;return null;}});
 try{assert.equal((await hub.account('codex')).account,null);assert.equal((await hub.login('codex',{type:'chatgpt'})).phase,'authorizing');assert.equal(starts.length,1);assert.equal(starts[0].worker,null);assert.equal(starts[0].options.authenticationOnly,true);assert.equal(workerReads,0);assert.deepEqual(requests.map(v=>v.method),['account/read','account/login/start']);}finally{hub.close();}
});

test('a first desktop Connect checks authentication before asking for any worker scope',async()=>{
 const codex=new EventEmitter(),starts=[];
 codex.host={needsModelCatalog:()=>true};
 codex.start=async(file,worker,config,options)=>{starts.push({worker,options});codex.process={};codex.isolation={authenticationOnly:true};return {};};
 codex.prepareChatAccount=async current=>{current();return {account:null,requiresOpenaiAuth:true};};
 const hub=new AgentHub({codex,root:'fixture',catalog:{get:()=>null,list:()=>[]},vault:{get:()=>null},settings:()=>({codexPath:'fixture'}),worker:()=>assert.fail('signed-out connection requested a worker')});
 assert.deepEqual(await hub.connect('codex',{checkLogin:true}),{loginRequired:true,provider:'codex'});
 assert.equal(starts.length,1);assert.equal(starts[0].worker,null);assert.equal(starts[0].options.authenticationOnly,true);
});

test('cacheless sign-in selects only listed models, rechecks the ceiling and respects a corrupt native cache',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-listed-catalog-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const sourceHome=path.join(root,'native');fs.mkdirSync(sourceHome);
 const model=slug=>({slug,display_name:slug,supported_reasoning_levels:[],input_modalities:['text']});
 const models=['listed','other'].map(model);
 const runtime={execute:async(_file,args)=>({stdout:args[0]==='debug'?JSON.stringify({models}):args[0]==='features'?[...ISOLATION_FEATURES,'skip_host_skill_discovery'].map(k=>k+' stable true').join('\n'):'[]'})};
 const host=createCodexSubscriptionRuntime({root,sourceHome,runtime}),dependencies={probe:async()=>[]};
 await host.readListedCatalog('fixture-cli',new Set(['listed']),root,()=>{});
 const prepare=(file='fixture-cli')=>host.prepareIsolation(file,path.join(root,'contexts'),{},null,dependencies);
 assert.deepEqual((await prepare()).catalog.models,['listed']);
 await assert.rejects(prepare('different-cli'),error=>error.failure==='model_metadata_missing');
 fs.writeFileSync(path.join(sourceHome,'models_cache.json'),'broken');
 await assert.rejects(prepare(),error=>error.failure==='model_metadata_invalid');
 fs.unlinkSync(path.join(sourceHome,'models_cache.json'));
 host.accountOperation('account/logout');
 await assert.rejects(prepare(),error=>error.failure==='model_metadata_missing');
});

test('cancellation is bound to the active authorization and a late callback cannot undo it',async()=>{
 const codex=new EventEmitter(),calls=[];codex.process={};codex.request=async(method,params)=>{calls.push({method,params});return {status:'canceled'};};
 const hub=new AgentHub({codex,root:'fixture',catalog:{},vault:{},settings:()=>({})});
 hub.loginStatus.codex={phase:'authorizing',loginId:'current'};
 await assert.rejects(hub.cancelCodexLogin('old'));assert.deepEqual(calls,[]);
 assert.equal((await hub.cancelCodexLogin('current')).phase,'cancelled');
 codex.emit('event',{method:'account/login/completed',params:{loginId:'current',success:false,error:'late'}});
 assert.equal(hub.loginStatus.codex.phase,'cancelled');assert.deepEqual(calls,[{method:'account/login/cancel',params:{loginId:'current'}}]);
});
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-codex-subscription-')),sourceHome=path.join(root,'native');fs.mkdirSync(sourceHome);const original={auth_mode:'chatgpt',tokens:{access_token:'synthetic-access-token',account_id:'synthetic-account',refresh_token:'never-copy-refresh'}};fs.writeFileSync(path.join(sourceHome,'auth.json'),JSON.stringify(original));fs.writeFileSync(path.join(sourceHome,'AGENTS.md'),'PRIVATE GLOBAL MUST NOT LOAD');const calls=[],runtime={execute:async(...args)=>calls.push(args),spawnProcess:(...args)=>calls.push(args)},host=createCodexSubscriptionRuntime({root:path.join(root,'studio'),sourceHome,runtime});t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return {root,sourceHome,original,calls,host};}
test('subscription children use a private home without copying config, AGENTS or credentials',async t=>{const f=fixture(t);await f.host.execute('cli',['--version'],{env:{CODEX_HOME:f.sourceHome,PATH:'fixture'}});f.host.spawnProcess('cli',['app-server'],{env:{CODEX_HOME:f.sourceHome,GSS_MCP_TOKEN:'scoped'}});for(const call of f.calls){const home=call[2].env.CODEX_HOME;assert.notEqual(home,f.sourceHome);assert.deepEqual(fs.readdirSync(home),[]);}assert.equal(f.calls[1][2].env.GSS_MCP_TOKEN,'scoped');assert.equal(f.calls[0][2].env.PATH,'fixture');});
test('native ChatGPT access is imported only in memory using the official external auth protocol',async t=>{const f=fixture(t),calls=[],secrets=[];await f.host.initializeAuth(async(method,params)=>{calls.push({method,params});return method==='account/read'?{account:null,requiresOpenaiAuth:true}:{type:'chatgptAuthTokens'};},v=>secrets.push(v));assert.deepEqual(calls.map(v=>v.method),['account/read','account/login/start']);assert.equal(calls[1].params.type,'chatgptAuthTokens');assert.equal(calls[1].params.accessToken,'synthetic-access-token');assert.deepEqual(secrets,['synthetic-access-token']);assert(!JSON.stringify(calls).includes('never-copy-refresh'));assert.deepEqual(fs.readdirSync(path.join(f.root,'studio/subscription-home')),[]);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.sourceHome,'auth.json'))),f.original);});
test('explicit AIMatterLab sign-out disables native login reuse across restarts without signing out official Codex',async t=>{const f=fixture(t);f.host.accountOperation('account/logout');const next=createCodexSubscriptionRuntime({root:path.join(f.root,'studio'),sourceHome:f.sourceHome,runtime:{}});await next.initializeAuth(()=>assert.fail('No automatic login after sign-out'),()=>assert.fail());assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.sourceHome,'auth.json'))),f.original);});
test('an explicit AIMatterLab account is never overwritten by the native account',async t=>{const f=fixture(t);await f.host.initializeAuth(async method=>{assert.equal(method,'account/read');return {account:{type:'chatgpt'}};},()=>assert.fail());});
test('public account reads and notifications do not project workspace IDs or credentials',async()=>{
 const b=new CodexBridge(),sent=[],events=[];let kills=0;b.transcriptSecrets=[];
 b.process={stdin:{write:raw=>sent.push(JSON.parse(raw))},kill:()=>{kills++;}};b.on('event',value=>events.push(value));
 const pending=b.request('account/read',{refreshToken:false});
 b.receive({id:sent[0].id,result:{requiresOpenaiAuth:true,userId:'private-user',workspaceRouting:{chatgptAccountId:'private-workspace'},
  account:{type:'chatgpt',email:'visible@example.invalid',planType:'pro',workspaceName:'Visible',id:'private-workspace',apiKey:'private-key'}}});
 assert.deepEqual(await pending,{requiresOpenaiAuth:true,account:{type:'chatgpt',email:'visible@example.invalid',planType:'pro',workspaceName:'Visible'}});
 b.receive({method:'account/updated',params:{authMode:'chatgptAuthTokens',reason:'workspaceRoutingReady',chatgptAccountId:'private-workspace',apiKey:'private-key'}});
 assert.deepEqual(events,[{method:'account/updated',params:{}}]);
 b.close();
 assert.equal(kills,1);assert.equal(b.process,null);
});
const external='chatgptAuthTokens';
const emptyAccount={account:null,requiresOpenaiAuth:true};
const loginCompleted={success:true,loginId:null,error:null,onboardingEntrypoint:null};
const updated={authMode:external,reason:null};
const routingReady={authMode:external,reason:'workspaceRoutingReady'};
const verifiedWorkspace={account:{type:'chatgpt'},requiresOpenaiAuth:true,
 workspaceRouting:{chatgptAccountId:'synthetic-account',backendOrigin:'https://chatgpt.com',accountRoutingOverride:'NO_CONSTRAINT'}};
function approveImport(host){
 let loggedIn=false;
 return host.initializeAuth(async method=>{
  if(method==='account/read')return loggedIn?verifiedWorkspace:emptyAccount;
  assert.equal(method,'account/login/start');loggedIn=true;
  assert(host.observeDirectionLoginCompletion(loginCompleted));
  assert(host.preserveDirectionAuth(updated));
  return {type:external};
 },()=>{},{verifyDirection:true});
}
test('same user and display metadata cannot prove the original workspace',async t=>{
 const f=fixture(t),metadata={account:{type:'chatgpt',email:'same@example.invalid',planType:'pro',workspaceName:'Same name'},requiresOpenaiAuth:true,userId:'same-user'};
 const calls=[];
 await f.host.initializeAuth(async method=>{calls.push(method);return metadata;},()=>assert.fail('A persisted login must not read native tokens'));
 assert.deepEqual(calls,['account/read']);
 assert.equal(f.host.preserveDirectionAuth(routingReady,{turnDispatched:true}),false);
 assert.equal(f.host.captureDirectionAuth(),null);
 const isolated=createCodexSubscriptionRuntime({root:path.join(f.root,'studio'),sourceHome:f.sourceHome,runtime:{}});
 await assert.rejects(isolated.initializeDirectionAuth(null,()=>assert.fail('No classifier RPC for unbound auth'),()=>assert.fail(),()=>{}),/cannot be identified/);
});
test('only the same typed handoff and live selection can consume a pending workspace review',async t=>{
 const {host,root,sourceHome}=fixture(t),selection={},signal=new AbortController().signal;
 await approveImport(host);
 const original=host.captureDirectionAuth();assert(original);
 assert(host.preserveDirectionAuth({authMode:external},{turnDispatched:true,selection}));
 assert.equal(host.captureDirectionAuth(),null);
 assert.throws(()=>host.assertDirectionAuth(original));
 await assert.rejects(host.recheckDirectionAuth(original,{},()=>assert.fail('No read for another selection'),()=>{},signal),/Original Codex account changed/);
 const isolated=createCodexSubscriptionRuntime({root:path.join(root,'studio'),sourceHome,runtime:{}});
 let isolatedReads=0;
 await assert.rejects(isolated.initializeDirectionAuth(original,()=>{isolatedReads++;},()=>{},()=>{}),/cannot be identified/);
 assert.equal(isolatedReads,0);
 assert(host.preserveDirectionAuth(routingReady,{turnDispatched:true,selection}));
 assert.equal(host.captureDirectionAuth(),null);
 const reads=[];
 await host.recheckDirectionAuth(original,selection,async(...request)=>{reads.push(request);return verifiedWorkspace;},()=>{},signal);
 assert.deepEqual(reads,[['account/read',{refreshToken:false},3000]]);
 assert.equal(host.captureDirectionAuth(),original);assert.deepEqual(original,{});
 assert.equal(host.preserveDirectionAuth({authMode:external},{turnDispatched:true,selection}),false);
 assert.equal(host.preserveDirectionAuth(routingReady,{turnDispatched:true,selection}),false);
 assert.throws(()=>host.assertDirectionAuth(original));
});

test('external refresh keeps the same witness, but a source change or logout cannot revive it',async t=>{
 const f=fixture(t),setNative=value=>fs.writeFileSync(path.join(f.sourceHome,'auth.json'),JSON.stringify(value));
 await approveImport(f.host);
 const original=f.host.captureDirectionAuth();assert(original);
 const renewed={...f.original,tokens:{...f.original.tokens,access_token:'synthetic-new-token'}};
 setNative(renewed);
 const refresh=f.host.refreshAuth({previousAccountId:'synthetic-account'},()=>{});
 assert.deepEqual(refresh,{accessToken:'synthetic-new-token',chatgptAccountId:'synthetic-account',chatgptPlanType:null});
 assert.equal(f.host.captureDirectionAuth(),original);
 setNative({...renewed,tokens:{...renewed.tokens,account_id:'different-account'}});
 assert.throws(()=>f.host.refreshAuth({},()=>{}),/不会切换账户/);
 setNative(renewed);
 assert.throws(()=>f.host.assertDirectionAuth(original),/Original Codex account changed/);
 assert.equal(f.host.preserveDirectionAuth(routingReady,{turnDispatched:true}),false);
 assert.equal(f.host.captureDirectionAuth(),null);
 await approveImport(f.host);
 const reconnected=f.host.captureDirectionAuth();assert(reconnected);assert.notEqual(reconnected,original);
 assert.throws(()=>f.host.assertDirectionAuth(original));
 const accountUI=createCodexSubscriptionRuntime({root:path.join(f.root,'studio'),sourceHome:f.sourceHome,runtime:{}});
 accountUI.accountOperation('account/logout');
 assert.equal(f.host.captureDirectionAuth(),null);assert.throws(()=>f.host.assertDirectionAuth(reconnected));
 assert.throws(()=>f.host.refreshAuth({previousAccountId:'synthetic-account'},()=>assert.fail()),/不会切换账户/);
});
test('a late workspace reply cannot restore an old witness after reset and same-owner reimport',async t=>{
 const {host}=fixture(t),selection={},signal=new AbortController().signal;
 await approveImport(host);
 const original=host.captureDirectionAuth();
 assert(host.preserveDirectionAuth({authMode:external},{turnDispatched:true,selection}));
 const read=Promise.withResolvers(),pending=host.recheckDirectionAuth(original,selection,()=>read.promise,()=>{},signal);
 host.resetAuth();await approveImport(host);
 const next=host.captureDirectionAuth();assert(next);assert.notEqual(next,original);
 read.resolve(verifiedWorkspace);
 await assert.rejects(pending,/workspace cannot be verified/);
 assert.throws(()=>host.assertDirectionAuth(original));assert.equal(host.captureDirectionAuth(),next);
});

test('a matching readback from a retired import cannot mint a new witness',async t=>{
 const {host}=fixture(t),read=Promise.withResolvers(),reading=Promise.withResolvers();let reads=0,logins=0;
 const first=host.initializeAuth(async method=>{
  if(method==='account/read'){
   if(++reads===1)return emptyAccount;
   reading.resolve();return read.promise;
  }
  assert.equal(method,'account/login/start');logins++;
  assert(host.observeDirectionLoginCompletion(loginCompleted));assert(host.preserveDirectionAuth(updated));
  return {type:external};
 },()=>{},{verifyDirection:true});
 await reading.promise;assert.equal(host.captureDirectionAuth(),null);
 host.resetAuth();await approveImport(host);
 const current=host.captureDirectionAuth();assert(current);
 read.resolve(verifiedWorkspace);await first;
 assert.equal(host.captureDirectionAuth(),current);assert.equal(logins,1);assert.equal(reads,2);
});

test('a reconnected process cannot reuse a stale imported account identity',async t=>{const f=fixture(t);await approveImport(f.host);const original=f.host.captureDirectionAuth();assert(original);await f.host.initializeAuth(async()=>({account:{type:'chatgpt'}}),()=>assert.fail());assert.throws(()=>f.host.assertDirectionAuth(original));assert.throws(()=>f.host.refreshAuth({},()=>{}),/不会切换账户/);});
test('malformed native credential stores fail without exposing source contents',async t=>{const f=fixture(t);fs.writeFileSync(path.join(f.sourceHome,'auth.json'),'PRIVATE MALFORMED TOKEN');await assert.rejects(f.host.initializeAuth(async()=>({account:null}),()=>assert.fail()),error=>!error.message.includes('PRIVATE')&&/无法安全读取/.test(error.message));});
test('refresh requests are main-only and tokens never become renderer approvals or events',()=>{const writes=[],events=[],secrets=[];const b=new CodexBridge({host:{refreshAuth:(_params,remember)=>{remember('synthetic-private');return {accessToken:'synthetic-private',chatgptAccountId:'account'};}}});b.transcriptSecrets=secrets;b.process={stdin:{write:v=>writes.push(JSON.parse(v))}};b.on('event',v=>events.push(v));b.receive({id:1,method:'account/chatgptAuthTokens/refresh',params:{previousAccountId:'account'}});assert.equal(writes[0].result.accessToken,'synthetic-private');assert.deepEqual(events,[]);assert.deepEqual(secrets,['synthetic-private']);assert.equal(b.requests.size,0);});
