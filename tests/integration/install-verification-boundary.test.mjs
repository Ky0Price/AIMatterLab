import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {installationLauncherProfile,installationProvider,saveVerifiedInstallationProvider,verifyDesktop} from '../../desktop/platform/verification/install-verification.mjs';

const workerNotRun={status:'not_run',reason:'verified_separately',gates:['target-probe','smoke']};

async function fixture(t,{behavior='pass',settings={agentProvider:'kimi'},webPreferences={},globals={},planning=false}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'desktop-install-verification-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const calls=[],events=new Set(),threadId='owned-install-thread',pref={sandbox:true,contextIsolation:true,nodeIntegration:false,...webPreferences};
 const emit=event=>{for(const handler of events)handler(event);};
 const document={querySelector:selector=>selector==='[data-testid=agent-planning-mode]'?{checked:planning}:null};
 const studio={onEvent(handler){events.add(handler);return ()=>events.delete(handler);},async invoke(method,data){
  calls.push({method,data:structuredClone(data)});
  if(method==='state')return {settings};
  assert.equal(data.provider,settings.agentProvider??'codex');
  if(method==='agent.connect')return behavior==='cli'?{cliRequired:true}:{};
  if(method==='agent.account')return {account:null};
  assert.equal(method,'agent.rpc','verification may not dispatch a worker, workspace, compute or settings operation');
  if(data.method==='model/list')return {data:behavior==='no-model'?[]:[{model:'fixture-model'}]};
  if(data.method==='thread/start')return {thread:{id:threadId}};
  assert.equal(data.method,'turn/start');assert.equal(data.params.threadId,threadId);assert.equal(data.params.planningMode,false);
  assert.deepEqual(Object.keys(data.params).sort(),['input','model','planningMode','threadId']);
  if(behavior==='reject')throw Error('Synthetic provider failed');
  if(behavior==='timeout')return;
  const event=(method,value,owner=threadId)=>emit({provider:data.provider,method,params:{threadId:owner,...value}});
  event('item/started',{item:{id:'foreign',type:'mcpToolCall'}},'another-thread');
  if(behavior==='tool')event('item/completed',{item:{id:'observed-tool',type:'mcpToolCall'}});
  event('item/completed',{item:{id:'reply',type:'agentMessage',text:'STUDIO_INSTALL_AGENT_OK'}});
  event('turn/completed',{turn:{status:'completed'}});
 }};
 const sandbox=vm.createContext({window:{studio},document,setTimeout,clearTimeout,...globals});
 const contents={getLastWebPreferences:()=>pref,executeJavaScript:code=>vm.runInContext(code,sandbox)};
 return {root,calls,events,async verify(){
  const ok=await verifyDesktop({webContents:contents},root,[],{startupDelayMs:0,turnTimeoutMs:25});
  const result=JSON.parse(await fs.readFile(path.join(root,'desktop-install.json'),'utf8'));
  assert.deepEqual(result.checks.worker,workerNotRun);assert.equal(events.size,0);
  assert(calls.every(({method})=>['state','agent.connect','agent.account','agent.rpc'].includes(method)));
  return {ok,result};
 }};
}

test('installation receipt passes a sandboxed ordinary provider turn without touching any compute source',async t=>{
 const f=await fixture(t),{ok,result}=await f.verify();assert.equal(ok,true);assert.equal(result.status,'passed');
 assert.equal(result.checks.renderer.status,'passed');assert.equal(result.checks.provider.provider,'kimi');
 assert.equal(result.checks.provider.status,'passed');assert.equal(result.checks.provider.toolCalls,0);
 assert.deepEqual(f.calls.map(({method,data})=>data.method??method),['state','agent.connect','agent.account','model/list','thread/start','turn/start']);
});

for(const options of [{webPreferences:{sandbox:false}},{webPreferences:{contextIsolation:false}},{webPreferences:{nodeIntegration:true}},{globals:{process:{versions:{}}}},{planning:true}]){
 test('renderer boundary stops before any bridge call: '+Object.keys(options)[0]+' '+JSON.stringify(options),async t=>{
  const f=await fixture(t,options),{ok,result}=await f.verify();assert.equal(ok,false);assert.equal(result.status,'failed');
  assert.equal(result.failedStage,'renderer');assert.equal(result.checks.renderer.status,'failed');assert.deepEqual(f.calls,[]);
 });
}

for(const [behavior,status,phase] of [['cli','blocked','provider_cli'],['no-model','blocked','model_list'],['reject','blocked','provider_turn'],['timeout','blocked','provider_turn'],['tool','failed','provider_turn']]){
 test('generic installation reports '+behavior+' without fabricating a validated worker or provider',async t=>{
  const f=await fixture(t,{behavior}),{ok,result}=await f.verify();assert.equal(ok,false);assert.equal(result.status,status);assert.equal(result.failedStage,phase);
  const diagnostic=JSON.parse(await fs.readFile(path.join(f.root,'desktop-diagnostic.json'),'utf8'));assert.equal(diagnostic.stage,phase);
  if(behavior==='tool')assert.equal(result.checks.provider.toolCalls,1);
  if(behavior==='cli'||behavior==='no-model')assert(!f.calls.some(call=>call.data.method==='turn/start'));
 });
}

test('installation provider selection ignores scientific fields and only changes the owned launcher profile provider',async t=>{
 const f=await fixture(t),profile=path.join(f.root,'desktop-profile'),foreign=path.join(f.root,'other-profile');
 assert.equal(installationLauncherProfile(profile,f.root),true,'launcher can create its dedicated profile');
 assert.equal(installationLauncherProfile(undefined,f.root),false);
 assert.equal(installationLauncherProfile(foreign,f.root),false);
 await fs.mkdir(foreign);await fs.symlink(foreign,profile,'junction');
 assert.equal(installationLauncherProfile(profile,f.root),false,'refuse a launcher profile redirected elsewhere');
 await fs.unlink(profile);await fs.mkdir(profile);
 const config={desktop:{agent_provider:'qwen',source_ids:['never-copy']},worker:{root:'never-copy',distribution:'never-copy',port:91}};
 const selection=installationProvider(config,'kimi');assert.deepEqual(selection,{provider:'qwen',explicit:true});
 const saved={agentProvider:'kimi',workerRoot:'/retained',workerPort:3399,sourceIds:['hotpp'],language:'zh-CN',cwd:'/retained/cwd'},writes=[];
 const catalog={get:(kind,key)=>{assert.deepEqual([kind,key],['settings','main']);return saved;},put:(kind,key,value)=>writes.push({kind,key,value})};
 saveVerifiedInstallationProvider(catalog,selection,{profile:foreign,verificationRoot:f.root});
 saveVerifiedInstallationProvider(catalog,installationProvider({},'kimi'),{profile,verificationRoot:f.root});
 assert.deepEqual(writes,[]);
 assert.throws(()=>installationProvider({desktop:{agent_provider:'unknown'}}),/Unsupported Agent provider/);
 saveVerifiedInstallationProvider(catalog,selection,{profile,verificationRoot:f.root});
 assert.deepEqual(writes,[{kind:'settings',key:'main',value:{...saved,agentProvider:'qwen'}}]);
});
