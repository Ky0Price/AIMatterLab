import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {EventEmitter} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {CodexApiBridge} from '../../agent/providers/codex-api.mjs';
import {ApiModelBridge} from '../../agent/providers/api-model-bridge.mjs';
import {CodexBridge} from '../../agent/providers/codex.mjs';
import {AgentHub} from '../../agent/providers/agent-hub.mjs';
import {createJsonlFramer} from '../../agent/providers/jsonl-frames.mjs';
import {installedModelCatalog} from '../../agent/providers/model-discovery.mjs';
import {policyIo} from '../../agent/skills/policy-io.mjs';
import {COMPUTE_ALIASES_SKILL,ProjectSkills} from '../../agent/skills/project-skills.mjs';
import {toolFailure} from '../../agent/tools/tool-failure.mjs';
import {checkGenerated} from '../helpers/historical-properties.mjs';




test('bdc68a74: a completed API test turn confirms model access only when it returned model output',()=>checkGenerated(async ({index,pick})=>{
 const provider=pick(['deepseek','compatible']),model='fixture-model-'+index,methods=[];
 let output=false;
 const factory=()=>{
  const bridge=new EventEmitter();bridge.start=async()=>{};bridge.close=()=>{};
  bridge.request=async method=>{
   methods.push(method);
   if(method==='thread/start')return {thread:{id:'fixture-thread'},model};
   if(method==='turn/start')queueMicrotask(()=>bridge.emit('event',{method:'turn/completed',params:{turn:{status:'completed',modelOutputReceived:output}}}));
   return {};
  };
  return bridge;
 };
 const hub=new AgentHub({codex:new EventEmitter(),root:'fixture',catalog:{get:()=>null},vault:{get:()=>({model})},
  settings:()=>({}),worker:()=>null,apiBridgeFactories:{[provider]:factory}});
 await assert.rejects(hub.testConnection(provider),/完整模型回复/);
 assert.notEqual(hub.loginStatus[provider]?.modelAccess,'passed');
 output=true;
 const receipt=await hub.testConnection(provider);
 assert.deepEqual([receipt.status,receipt.model],['passed',model]);
 assert.equal(hub.loginStatus[provider].modelAccess,'passed');
 assert.deepEqual(methods,['model/list','thread/start','turn/start','model/list','thread/start','turn/start']);
}));

test('5773d2fc: closing the login flow cancels the exact pending Codex request once',()=>checkGenerated(async ({index,integer})=>{
 const codex=new EventEmitter(),calls=[],loginId='fixture-login-'+index+'-'+integer(100,999);
 codex.process={};
 codex.request=async(method,params)=>{calls.push([method,params]);return {status:'canceled'};};
 const hub=new AgentHub({codex,root:'fixture',catalog:{get:()=>null},vault:{get:()=>null},
  settings:()=>({}),worker:()=>null});
 hub.loginStatus.codex={phase:'authorizing',loginId};
 hub.cancelLogin();
 await Promise.resolve();
 assert.deepEqual(calls,[['account/login/cancel',{loginId}]]);
 hub.loginStatus.codex={...hub.loginStatus.codex,phase:'completed'};
 hub.cancelLogin();
 await Promise.resolve();
 assert.equal(calls.length,1);
}));

test('6d3f66ca: an explicit pre-dispatch refusal keeps the tool operation safely classified as unstarted',()=>checkGenerated(({index,pick})=>{
 const message=pick(['Invalid parameter','Missing environment','Expected input'])+' '+index;
 const state=properties=>JSON.parse(toolFailure(Object.assign(Error(message),properties),{dispatched:true}).content[0].text);
 const stopped=state({operationNotStarted:true});
 assert.equal(stopped.operation_state,'not_started');
 assert.equal(stopped.status,'blocked');
 assert.equal(stopped.automatic_retry,false);
 const unconfirmed=state({});
 assert.equal(unconfirmed.operation_state,'unconfirmed');
 assert.equal(unconfirmed.status,'unknown');
 assert.equal(unconfirmed.automatic_retry,false);
}));

test('5123ef2f: API bridge setup keeps its owning conversation profile across provider factories',()=>checkGenerated(({index,pick})=>{
 const provider=pick(['deepseek','qwen','compatible']),profileId='conversation-profile-'+index;
 const bridgeFactory=options=>({provider:options.provider,sessionProfileId:options.sessionProfileId});
 const create=(sessionProfileId)=>new AgentHub({codex:new EventEmitter(),root:'fixture',catalog:{get:()=>null},
  vault:{get:()=>null},settings:()=>({}),worker:()=>null,sessionProfileId,apiBridgeFactories:{[provider]:bridgeFactory}});
 const first=create(profileId),second=create(profileId+'-other');
 assert.deepEqual(first.createApiBridge(provider),{provider,sessionProfileId:profileId});
 assert.deepEqual(second.createApiBridge(provider),{provider,sessionProfileId:profileId+'-other'});
 assert.deepEqual(first.createApiBridge(provider),{provider,sessionProfileId:profileId});
}));

test('4e74c286: observing an active Codex account does not restart or replace its existing connection',()=>checkGenerated(async ({index,pick})=>{
 const calls=[],codex=new EventEmitter(),process={id:'running-'+index};
 const account={type:'chatgpt',name:'Fixture account '+index};
 codex.process=process;
 codex.start=async()=>{calls.push('start');codex.process={id:'unexpected restart'};};
 codex.request=async method=>{calls.push(method);return {account};};
 if(pick([true,false]))codex.starting=Promise.resolve();
 const hub=new AgentHub({codex,catalog:{get:()=>null},root:'fixture',vault:{get:()=>null},
  settings:()=>({codexPath:'fixture-local'}),worker:()=>null});
 assert.deepEqual((await hub.account('codex')).account,account);
 assert.deepEqual(calls,['account/read']);
 assert.equal(codex.process,process);
}));

test('51b9b582: a native JSON-RPC refusal and a missing response carry distinct Codex receipt evidence',()=>checkGenerated(async ({index,integer})=>{
 const bridge=new CodexBridge(),sent=[];
 bridge.send=message=>sent.push(message);
 try{
  const method='thread/read',params={threadId:'fixture-'+index};
  const rejected=bridge.request(method,params).then(()=>assert.fail('Expected a refusal'),error=>error);
  const code=integer(-32090,-32001),message='Fixture request declined '+index;
  const id=sent.at(-1).id;
  bridge.receive({jsonrpc:'2.0',id,error:{code,message}});
  const result=await rejected;
  assert.equal(result.message,message);
  assert.equal(result.rpcResponse,true);
  assert.equal(result.rpcCode,code);
  const lost=bridge.request(method,params).then(()=>assert.fail('Expected a transport interruption'),error=>error);
  const connection=Error('Fixture transport interrupted');
  bridge.fail(connection);
  assert.equal(await lost,connection);
  assert.equal(Object.hasOwn(connection,'rpcResponse'),false);
  assert.equal(bridge.pending.size,0);
 }finally{bridge.close();}
}));

test('65c4f38f: Codex startup waits for the local defaults choice and cancellation prevents launching',()=>checkGenerated(async ({pick})=>{
 const calls=[];
 let continueStartup;
 const choice=new Promise(resolve=>{continueStartup=resolve;});
 const endProbe=Error('Fixture stopped after the resolved executable');
 const bridge=new CodexBridge({host:{
  envImport:{request(signal){
   calls.push('choice');
   return Promise.race([choice,new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('Fixture cancelled')),{once:true}))]);
  }},
  async resolveExecutable(){calls.push('resolve');throw endProbe;},
  async execute(){assert.fail('Fixture must stop before an executable can run');}
 }});
 const cancel=pick([true,false]);
 const started=bridge.launch('fixture-codex',null);
 const settled=started.then(()=>assert.fail('Fixture should never spawn the bridge'),error=>error);
 try{
  await Promise.resolve();
  assert.deepEqual(calls,['choice']);
  if(cancel)bridge.close();
  else continueStartup();
  assert.match((await settled).message,cancel?/Fixture cancelled/:/cli_version_failed/);
  assert.deepEqual(calls,cancel?['choice']:['choice','resolve']);
 }finally{
  continueStartup();
  bridge.close();
  await settled;
 }
}));

test('5c75927d: a partially created skill directory cannot bypass the existing library size limit',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'history-skill-capacity-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const owner={provider:'codex',threadId:'fixture-chat'};
 const scope={...owner,checkCurrent:()=>true};
 const skills=new ProjectSkills({root,current:()=>owner});
 const {directory:target}=skills.call('project_skill_catalog',{},scope);
 const body=(name,text)=>'---\nname: '+name+'\ndescription: Fixture guidance\n---\n\n'+text+'\n';
 await Promise.all(Array.from({length:64},async (_,index)=>{
  const name='guide-'+index,directory=path.join(target,name);
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory,'SKILL.md'),body(name,'Original'));
 }));
 return checkGenerated(async ({index,integer})=>{
  const name='new-guide-'+index,partial=path.join(target,name);
  await fs.mkdir(partial);
  assert.throws(()=>skills.call('write_project_skill',{name,body:body(name,'New guide'),expected_sha256:null},scope),/Project skill limit reached/);
  assert.deepEqual(await fs.readdir(partial),[]);
  await fs.rmdir(partial);
  const existing='guide-'+integer(0,63);
  const previous=skills.call('read_project_skill',{name:existing},scope);
  const saved=skills.call('write_project_skill',{name:existing,body:body(existing,'Selected update '+index),expected_sha256:previous.sha256},scope);
  assert.notEqual(saved.sha256,previous.sha256);
  assert.equal(skills.call('project_skill_catalog',{},scope).skills.length,64);
 });
});

test('f1a5eb7f: guidance rejects writable opens and known mutations before dispatch', () => checkGenerated(async ({pick, string}) => {
  const calls = [], policy = {assertCurrent(){}, assertReadable(){}, async revalidate(){}};
  const file = `/synthetic/${string('abcdefghijklmnopqrstuvwxyz')}`;
  const operation = pick(['write', 'writev', 'writeFile', 'appendFile', 'rename', 'unlink', 'chmod', 'truncate']);
  const writeFlag = pick(['w', 'a+', 'r+', 'wx+', constants.O_WRONLY, constants.O_RDWR, constants.O_TRUNC | constants.O_RDONLY]);
  const method = name => (...args) => { calls.push([name, ...args]); return 'read result'; };
  const sync = policyIo({readFileSync:method('readFileSync'), openSync:method('openSync'), [`${operation}Sync`]:method(`${operation}Sync`)}, policy);
  const async = policyIo({readFile:method('readFile'), open:method('open'), [operation]:method(operation)}, policy, {asynchronous:true});

  assert.equal(sync.readFileSync(file), 'read result');
  assert.equal(await async.readFile(file), 'read result');
  assert.throws(() => sync.openSync(file, writeFlag), /read-only/);
  assert.throws(() => sync[`${operation}Sync`](file, 'changed'), /read-only/);
  await assert.rejects(() => async.open(file, writeFlag), /read-only/);
  await assert.rejects(() => async[operation](file, 'changed'), /read-only/);
  assert.deepEqual(calls, [['readFileSync', file], ['readFile', file]]);
}));

const handleMutations = ['write', 'writev', 'writeFile', 'appendFile', 'truncate', 'chmod', 'chown', 'utimes', 'createWriteStream'];

test('read-only guidance also checks methods exposed by open file handles', () => checkGenerated(async ({index, string}) => {
  const calls = [];
  let current = true;
  const policy = {assertCurrent(){ assert(current, 'Scope revoked'); }, assertReadable(){}, async revalidate(){}};
  const file = `/synthetic/${string('abcdefghijklmnopqrstuvwxyz')}`;
  const operation = handleMutations[index % handleMutations.length];
  const method = name => (...args) => { calls.push([name, ...args]); return name; };
  const io = policyIo({open:async () => ({readFile:method('readFile'), stat:method('stat'), close:method('close'), [operation]:method(operation)})}, policy, {asynchronous:true});
  const handle = await io.open(file, 'r');
  assert.equal(await handle.readFile(), 'readFile');
  assert.equal(await handle.stat(), 'stat');
  await assert.rejects(() => handle[operation]('synthetic'), /read-only/);
  current = false;
  await assert.rejects(() => handle.readFile(), /Scope revoked/);
  await handle.close();
  assert.deepEqual(calls, [['readFile'], ['stat'], ['close']]);
}));

test('native read-only guidance handles leave real file mode and timestamps unchanged', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aimlab-guidance-handle-'));
  const file = path.join(directory, 'guide.md');
  await fs.writeFile(file, 'synthetic guidance');
  t.after(async () => {
    await fs.chmod(file, 0o600);
    await fs.rm(directory, {recursive:true, force:true});
  });
  const policy = {assertCurrent(){}, assertReadable(){}, async revalidate(){}};
  const io = policyIo(fs, policy, {asynchronous:true});
  const handle = await io.open(file, 'r');
  try {
    const before = await handle.stat();
    await assert.rejects(() => handle.chmod(0o444), /read-only/);
    await assert.rejects(() => handle.utimes(946684800, 946684800), /read-only/);
    assert.equal(await handle.readFile('utf8'), 'synthetic guidance');
    const after = await handle.stat();
    assert.equal(after.mode, before.mode);
    assert.equal(after.mtimeMs, before.mtimeMs);
  } finally {
    await handle.close();
  }
});

test('49f30a25: connection notices reach clients before any conversation is created', () => checkGenerated(({pick, string}) => {
  const events = [];
  const bridge = new CodexApiBridge({credential:() => ({}), worker:() => null,
    catalog:{get:() => assert.fail('A connection notice must not load a thread'), put:() => assert.fail('A connection notice must not create a thread')}});
  bridge.on('event', event => events.push(event));
  const method = pick(['studio/codexVersionWarning','studio/toolsWarning','studio/codexDisconnected']);
  const params = {reason:`synthetic-${string('abcdefghijklmnopqrstuvwxyz')}`};
  bridge.receive({method,params});
  assert.deepEqual(events, [{method,params,provider:'compatible'}]);
  assert.equal(bridge.sessions.size, 0);
}));

test('7f9ee307: JSONL framing preserves UTF-8, byte bounds and order across native provider chunks', () => checkGenerated(({integer, string, pick}) => {
  const expected=Array.from({length:integer(1, 24)}, (_, id) => JSON.stringify({id,text:string('字a\n🧪🙂',0,24)}));
  const lines=expected.map(line => line+pick(['\n','\r\n']));
  const limit=Math.max(...lines.map(line => Buffer.byteLength(line)-1));
  const oversized=[], observed=[];
  const framing=createJsonlFramer({maxBytes:limit,onFrame:line=>observed.push(line),onOversize:n=>oversized.push(n)});
  const payload=Buffer.from(lines.join(''));
  for (let cursor=0;cursor<payload.length;) {
    const size=integer(1,27);
    framing.feed(payload.subarray(cursor,cursor+size));
    assert(framing.bufferedBytes<=limit);
    cursor+=size;
  }
  assert.deepEqual(observed,expected);
  assert.deepEqual(oversized,[]);
  assert.equal(framing.bufferedBytes,0);
  const excess=limit+integer(1,2048);
  framing.feed(Buffer.from('x'.repeat(excess)+'\n{}\n'));
  assert.deepEqual(oversized,[excess]);
  assert.deepEqual(observed,[...expected,'{}']);
}));
test('48d286e1: SSH command control receipts distinguish a known non-dispatch from an unknown outcome',()=>checkGenerated(({pick})=>{
 const errorCode=pick(['ssh_control_timeout','ssh_control_unavailable']);
 const reportedDispatch=pick([false,true]);
 const receipt=error=>JSON.parse(toolFailure(error,{toolName:'run_compute_command',dispatched:reportedDispatch}).content[0].text);
 for(const [proof,pattern] of [[false,/before this command reached the remote executor/],[true,/original command receipt.*request ID/]]){
  const result=receipt(Object.assign(Error(errorCode),{operationDispatched:proof}));
  assert.equal(result.code,'connection_unconfirmed');
  assert.equal(result.message,errorCode);
  assert.equal(result.status,proof?'unknown':'blocked');
  assert.equal(result.operation_state,proof?'unconfirmed':'not_started');
  assert.equal(result.automatic_retry,false);
  assert.match(result.next_step,pattern);
 }
 const login=receipt(Object.assign(Error('ssh_authentication_unconfirmed'),{operationDispatched:false}));
 assert.match(login.next_step,/Resume a pending login.*private terminal/);
}));

test('0fbdad6b: out-of-order Codex completion does not settle the active turn or replay old events',()=>checkGenerated(({index,integer,pick})=>{
 const bridge=new CodexBridge(),events=[];
 bridge.on('event',event=>events.push(event));
 const owner='existing-'+index,foreign='different-'+index;
 const initial='initial-'+index,next='next-'+index,unrelated='unrelated-'+index;
 const event=(method,threadId,turnId,status)=>bridge.receive({method,params:{threadId,turn:{id:turnId,status}}});
 const start=(threadId,turnId)=>event('turn/started',threadId,turnId,'inProgress');
 const complete=(threadId,turnId)=>event('turn/completed',threadId,turnId,pick(['completed','cancelled']));
 start(owner,initial);
 complete(owner,initial);
 start(owner,next);
 start(foreign,unrelated);
 const count=events.length;
 const duplicates=integer(1,4);
 for(let i=0;i<duplicates;i++){
  complete(owner,initial);
  complete(owner,'wrong-'+i);
  assert(bridge.activeTurns.has(owner),'Old completion cleared the current turn');
  assert(bridge.activeTurns.has(foreign),'Old completion affected a different conversation');
  start(owner,initial);
  bridge.receive({method:'item/completed',params:{threadId:owner,turnId:initial,item:{id:'old-message-'+i,type:'agentMessage',text:'Retired reply'}}});
 }
 assert.equal(events.length,count);
 complete(owner,next);
 assert.deepEqual([...bridge.activeTurns],[foreign]);
 assert.equal(events.at(-1).params.turn.id,next);
 complete(foreign,unrelated);
 assert.equal(bridge.activeTurns.size,0);
}));

test('01b905a6: bundled model discovery reads the resolved DSH dependency rather than deriving it from the launcher',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'history-model-catalog-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const modules=path.join(directory,'payload','active','node_modules');
 const launcher=path.join(directory,'legacy','one','two','three','bundles','cli.mjs');
 const launcherModules=path.resolve(path.dirname(launcher),'../../..');
 async function addCatalog(root,provider,entry){
  const packageRoot=path.join(root,'@deepseek-ai','dsh-llm-pi-ai','node_modules','@earendil-works','pi-ai');
  const catalogs=path.join(packageRoot,'dist','providers','data');
  await fs.mkdir(catalogs,{recursive:true});
  await fs.writeFile(path.join(packageRoot,'package.json'),'{}');
  await fs.writeFile(path.join(catalogs,provider+'.json'),JSON.stringify({group:{chat:entry,excluded:{type:'embedding'}}}));
 }
 return checkGenerated(async ({index,integer,pick})=>{
  const provider='fixture-'+index;
  const model={type:'chat',id:'model-'+index,name:'Display '+index,contextWindow:integer(2048,92000),maxTokens:integer(128,1024),input:pick([['text'],['text','image']])};
  await Promise.all([
   addCatalog(modules,provider,model),
   addCatalog(launcherModules,provider,{...model,id:'old-catalog-'+index})
  ]);
  const result=installedModelCatalog(provider,{runtime:{modules,args:['node',launcher]}});
  const {type,...expected}=model;
  assert.deepEqual(result,[{...expected,reasoningEfforts:false}]);
 });
});

test('4b35e74d: imported DeepSeek account reasoning choices retain their configured capabilities',()=>checkGenerated(({index,pick})=>{
 const parsed={off:null,high:'high',...pick([{}, {max:'max'}])},id='model-'+index;
 const model={id,reasoningEfforts:parsed},runtime=[{id:'low',name:'Provider runtime low'},{id:'high',name:'Provider runtime high'}];
 for(const authMode of ['deepseek-account','api-key']){
  const profile={id:'profile-'+index,name:'Fixture API',authMode,models:[model]};
  const bridge=new ApiModelBridge({provider:'compatible',profiles:{list:()=>[profile]}});
  bridge.selection={profile};
  bridge.modelInfos=[{id,reasoning:{efforts:runtime,defaultEffort:'low'}}];
  const [row]=bridge.modelCatalog().data;
  const configured=authMode==='deepseek-account';
  assert.deepEqual(row.supportedReasoningEfforts,configured?
   Object.keys(parsed).map(reasoningEffort=>({reasoningEffort,description:reasoningEffort})):
   runtime.map(({id,name})=>({reasoningEffort:id,description:name})));
  assert.equal(row.defaultReasoningEffort,configured?'off':'low');
 }
}));

test('5ecc6059: confirmed compute aliases save in the personal library while preserving the bundled skills',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'history-alias-library-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const bundled=path.join(directory,'bundled');
 await fs.mkdir(bundled);
 const marker=path.join(bundled,'manifest.json');
 await fs.writeFile(marker,'{"builtin":true}');
 return checkGenerated(async ({index,pick})=>{
  const body='---\nname: '+COMPUTE_ALIASES_SKILL+'\ndescription: Fixture aliases\n---\n\nSelected '+pick(['Lab','模拟站'])+' '+index+'\n';
  const args={checkCurrent:()=>true,expectedSha256:null,body};
  const own=new ProjectSkills({root:path.join(directory,'user-cache-'+index),bundledRoot:bundled,current:()=>null});
  const written=own.confirmedComputeAliases(args);
  assert.equal(written.body,body);
  assert.equal(own.confirmedComputeAliases({checkCurrent:()=>true}).sha256,written.sha256);
  const overlap=new ProjectSkills({root:pick([bundled,path.join(bundled,'managed')]),bundledRoot:bundled,current:()=>null});
  assert.throws(()=>overlap.confirmedComputeAliases(args),/skill cache separate from the built-in skill directory/);
  assert.deepEqual(await fs.readdir(bundled),['manifest.json']);
  assert.equal(await fs.readFile(marker,'utf8'),'{"builtin":true}');
 });
});
