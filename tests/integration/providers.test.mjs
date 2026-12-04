import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {AcpBridge,toolResult,toolName} from "../../agent/providers/acp.mjs";
import {CredentialVault} from "../../desktop/platform/credential-vault.mjs";
import {prepareProfile,cliCommand} from "../../desktop/platform/provider-runtime.mjs";
import {qwenCredentials,providerId,redact} from "../../agent/providers/contracts.mjs";
import {loginUrl,AgentHub} from "../../agent/providers/agent-hub.mjs";
import {checkGenerated} from '../helpers/historical-properties.mjs';
function bridge(provider='kimi'){const b=new AcpBridge(provider),sent=[],events=[];b.process={stdin:{write:value=>sent.push(JSON.parse(value))},kill(){}};b.on('event',event=>events.push(event));return {b,sent,events};}
function temporary(){return fs.mkdtempSync(path.join(os.tmpdir(),'studio-providers-'));}
test('Provider identifiers, endpoints and CLI paths are bounded',()=>{
 assert.throws(()=>providerId('shell'));assert.throws(()=>cliCommand('qwen.cmd'));assert.throws(()=>cliCommand('x\npowershell'));
 assert.deepEqual(cliCommand('kimi',['acp']).args,['acp']);
 assert.throws(()=>qwenCredentials({plan:'http://evil',apiKey:'sk-placeholder',model:'x'}));
 assert.throws(()=>qwenCredentials({plan:'coding-cn',apiKey:'sk-placeholder',model:'x'}));
 assert.throws(()=>qwenCredentials({plan:'api-cn',apiKey:'sk-placeholder',model:'$(exec)'}));
 assert.equal(qwenCredentials({plan:'coding-cn',apiKey:'sk-sp-placeholder',model:'qwen3-coder-plus'}).baseUrl,'https://coding.dashscope.aliyuncs.com/v1');
});
test('Provider browser login cannot open untrusted URLs',()=>{
 assert.equal(loginUrl('kimi','https://auth.kimi.com/path'),'https://auth.kimi.com/path');
 for(const url of ['http://kimi.com','https://kimi.com.evil.test','https://evil.kimi.ai.attacker.test','https://user:pw@kimi.com'])assert.throws(()=>loginUrl('kimi',url));
 assert.throws(()=>loginUrl('codex','https://kimi.com'));
});
test('Credentials are encrypted and never written to provider settings or command arguments',()=>{
 const root=temporary(),key='sk-test-secret-value';try{
  const encryption={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(v=>v^127),decryptString:b=>Buffer.from(b.map(v=>v^127)).toString()};
  const vault=new CredentialVault(root,encryption);const credential=qwenCredentials({plan:'api-cn',apiKey:key,model:'qwen3-coder-plus'});
  vault.put('qwen',credential);assert.equal(vault.get('qwen').apiKey,key);assert(!fs.readFileSync(vault.file('qwen')).includes(Buffer.from(key)));
  const profile=prepareProfile(root,'qwen',credential);assert(!fs.readFileSync(path.join(profile.home,'settings.json'),'utf8').includes(key));assert(!profile.args.join(' ').includes(key));assert.equal(profile.env.OPENAI_API_KEY,key);
  assert.throws(()=>new CredentialVault(root,{isEncryptionAvailable:()=>false}).put('kimi',{}));
  vault.remove('qwen');assert.equal(vault.get('qwen'),null);assert(!redact('Bearer token '+key,[key]).includes(key));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('Private profiles preserve Kimi OAuth config with only the selected web, question and MCP tools',()=>{
 const root=temporary();try{
  let profile=prepareProfile(root,'kimi');const file=path.join(profile.home,'config.toml');fs.appendFileSync(file,'\n[providers.kimi]\ntype = "kimi"\n');
  profile=prepareProfile(root,'kimi');const config=fs.readFileSync(file,'utf8');
  assert.equal((config.match(/\[tools\]/g)||[]).length,1);assert.match(config,/enabled = \["mcp__gpusampling__\*", "AskUserQuestion", "SearchWeb", "WebSearch", "FetchURL"\]/);assert.match(config,/\[providers.kimi\]/);assert.equal(profile.env.KIMI_CODE_HOME,profile.home);
  const q=prepareProfile(root,'qwen');assert(q.args.includes('--bare'));assert(q.args.includes('--exclude-tools'));assert.equal(q.env.QWEN_HOME,q.home);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('ACP responses, errors and disconnect are distinct',async()=>{
 const {b,sent}=bridge();try{
  const pending=b.raw('initialize');b.receive({id:sent[0].id,result:{protocolVersion:1}});assert.deepEqual(await pending,{protocolVersion:1});
  const denied=b.raw('session/new');b.receive({id:sent[1].id,error:{code:-32000,message:'Authentication required'}});await assert.rejects(denied,e=>e.code===-32000);
  const lost=b.raw('session/prompt');b.disconnect(Error('connection lost'));await assert.rejects(lost,/connection lost/);
 }finally{b.close();}
});
test('a replacement ACP request excludes the original empty native session',()=>checkGenerated(async ({index,pick,string})=>{
 const provider=pick(['kimi','qwen']),{b,sent,events}=bridge(provider);
 const original=`original-${index}-${string('abcxyz',2,12)}`,fresh=`replacement-${index}-${string('abcxyz',2,12)}`;
 b.current=original;
 b.sessions.set(original,{id:original,turns:[],tools:new Map()});
 b.profile={cwd:process.cwd()};
 try{
  const replacement=b.request('thread/start',{excludeThreadId:original});
  if(sent[0]?.method==='session/new')b.receive({id:sent[0].id,result:{sessionId:fresh}});
  const reply=await replacement;
  assert.equal(reply.thread.id,fresh,'explicit replacement must never reuse the excluded empty native session');
  assert.deepEqual(sent.map(frame=>frame.method),['session/new']);
  assert.deepEqual(events.filter(event=>event.method==='thread/started').map(event=>event.params.thread.id),[fresh]);
  const old=await b.request('thread/read',{threadId:original});
  assert.equal(old.thread.id,original);
  assert.deepEqual(old.thread.turns,[]);
  const reused=await b.request('thread/start',{excludeThreadId:original});
  assert.equal(reused.thread.id,fresh);
  assert.deepEqual(sent.map(frame=>frame.method),['session/new']);
 }finally{b.close();}
}));
test('ACP filesystem and shell requests always fail, including forged permissions',()=>{
 const {b,sent,events}=bridge();try{
  b.receive({id:10,method:'fs/write_text_file',params:{path:'upstream'}});
  assert.equal(sent.at(-1).error.code,-32601);
  b.receive({id:11,method:'session/request_permission',params:{sessionId:'s',toolCall:{title:'Bash',kind:'execute'},options:[{optionId:'yes',kind:'allow_once'}]}});
  assert.equal(sent.at(-1).result.outcome.outcome,'cancelled');assert(events.some(e=>e.method==='studio/policyDenied'));
  assert.throws(()=>b.respond(11,{optionId:'yes'}));
  b.receive({id:12,method:'session/request_permission',params:{sessionId:'s',toolCall:{title:'mcp__gpusampling__prepare_run',kind:'other'},options:[{optionId:'once',kind:'allow_once'}]}});
  assert.equal(sent.at(-1).result.outcome.optionId,'once');
 }finally{b.close();}
});
test('ACP tool completion preserves real draft data for module routing',()=>{
 const {b,events}=bridge('qwen');try{
  const draft={id:'draft-1',engine:'pydyn.md',status:'draft',parameters:{temperature:300}};
  b.receive({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'tool_call',toolCallId:'tc',title:'mcp__gpusampling__prepare_run',status:'in_progress'}}});
  b.receive({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'tool_call_update',toolCallId:'tc',status:'completed',rawOutput:{content:[{type:'text',text:JSON.stringify(draft)}]}}}});
  const completed=events.find(e=>e.method==='item/completed');assert.equal(completed.provider,'qwen');assert.equal(completed.params.item.tool,'prepare_run');assert.deepEqual(JSON.parse(completed.params.item.result.content[0].text),draft);
  assert.equal(toolName('mcp__gpusampling__read_run'),'read_run');
  assert.match(toolResult({rawOutput:'actual log'}).content[0].text,/actual log/);
 }finally{b.close();}
});
test('Model and thinking selectors expose only negotiated options, no invented context',async()=>{
 const {b,sent,events}=bridge();try{
  b.sessions.set('s',{id:'s',turns:[],tools:new Map(),models:{},configOptions:[{id:'model',category:'model',currentValue:'model-a',options:[{value:'model-a',name:'A'}]},{id:'thinking',category:'thought_level',currentValue:'off',options:[{value:'off',name:'Off'},{value:'on',name:'On'}]}]});b.current='s';
  const catalog=await b.request('model/list');assert.deepEqual(catalog.data[0].supportedReasoningEfforts.map(v=>v.reasoningEffort),['off','on']);
  await assert.rejects(b.setChoice(b.session('s'),'thought_level','ultra'),/does not support/);
  b.update({sessionId:'s',update:{sessionUpdate:'usage_update',used:320,size:65536}});assert.equal(events.at(-1).params.tokenUsage.modelContextWindow,65536);
  assert(!sent.length);
 }finally{b.close();}
});
test('Provider sessions and responses cannot cross the selected provider',async()=>{
 const catalog={list:()=>[],put:()=>{}},codex={close(){},respond(){throw Error('wrong backend')}};
 const hub=new AgentHub({codex,root:'.',catalog,vault:{get:()=>null},settings:()=>({}),worker:()=>null});
 await assert.rejects(hub.rpc('qwen','model/list'),/selected provider/);assert.throws(()=>hub.respond('kimi',1,{}),/Provider switched/);
});

test('Qwen MCP readiness uses official state and never starts with disconnected scientific tools',async()=>{
 const {b}=bridge('qwen');b.worker={url:'http://fixture'};
 let i=0;b.raw=async method=>{assert.equal(method,'qwen/status/session/resources');return {mcp:{discoveryState:++i===1?'in_progress':'completed',servers:[{name:'gpusampling',mcpStatus:'connected',disabled:false}]}};};
 await b.waitMcp({id:'s'});assert.equal(i,2);
 b.raw=async()=>({mcp:{discoveryState:'completed',servers:[{name:'gpusampling',mcpStatus:'disconnected'}]}});
 await assert.rejects(b.waitMcp({id:'s'}),/no turn was started/);b.close();
});


test('Account observers wait for initialization and cannot downgrade the current tool context',async()=>{
 const codex=new EventEmitter();let starts=0;codex.process={};codex.starting=Promise.resolve();codex.start=async()=>starts++;codex.request=async()=>({account:{type:'chatgpt'}});
 const hub=new AgentHub({codex,root:'/fixture',catalog:{list:()=>[]},vault:{get:()=>null},settings:()=>({}),worker:()=>null});
 await hub.account('codex');assert.equal(starts,0);
});


test('Codex zero-turn conversations reuse only their current server process',async()=>{
 const codex=new EventEmitter(),calls=[];codex.process={};
 codex.request=async(method,params)=>{calls.push(method);if(method==='thread/start')return {thread:{id:'blank',turns:[]},model:'actual-model',reasoningEffort:'low'};if(method==='thread/resume')throw Error('no rollout found for thread id blank');if(method==='turn/start')return {turn:{id:'turn'}};return {thread:{id:'blank',turns:[{id:'turn'}]}};};
 const hub=new AgentHub({codex,root:'.',catalog:{list:()=>[],put:()=>{}},vault:{get:()=>null},settings:()=>({}),worker:()=>null});
 const started=await hub.rpc('codex','thread/start',{});
 const restored=await hub.rpc('codex','thread/resume',{threadId:'blank'});assert.deepEqual(restored,started);restored.thread.id='mutated';
 assert.equal((await hub.rpc('codex','thread/read',{threadId:'blank',includeTurns:true})).thread.id,'blank');assert.deepEqual(calls,['thread/start']);
 await hub.rpc('codex','turn/start',{threadId:'blank',input:[]});
 assert.equal((await hub.rpc('codex','thread/read',{threadId:'blank',includeTurns:true})).thread.turns.length,1);
 codex.process={};await assert.rejects(hub.rpc('codex','thread/resume',{threadId:'blank'}),error=>error.code==='STUDIO_CODEX_ROLLOUT_MISSING'&&/no rollout found/.test(error.cause?.message));
 assert.equal(calls.filter(c=>c==='thread/resume').length,1);
});


test('Explicit first-turn rejection preserves a loaded empty thread, uncertain transport does not',async()=>{
 const codex=new EventEmitter();codex.process={};let mode='rejected',resumes=0;
 codex.request=async method=>{if(method==='thread/start')return {thread:{id:'fresh',turns:[]},model:'real-model'};if(method==='turn/start'){const error=Error('first turn unavailable');if(mode==='rejected')error.rpcResponse=true;throw error;}if(method==='thread/resume'){resumes++;throw Error('no rollout found for thread');}};
 const hub=new AgentHub({codex,root:'.',catalog:{list:()=>[],put:()=>{}},vault:{get:()=>null},settings:()=>({}),worker:()=>null});
 await hub.rpc('codex','thread/start');await assert.rejects(hub.rpc('codex','turn/start',{threadId:'fresh'}),/first turn unavailable/);
 assert.equal((await hub.rpc('codex','thread/resume',{threadId:'fresh'})).thread.id,'fresh');assert.deepEqual((await hub.rpc('codex','thread/read',{threadId:'fresh',includeTurns:true})).thread.turns,[]);assert.equal(resumes,0);
 mode='unknown';await assert.rejects(hub.rpc('codex','turn/start',{threadId:'fresh'}),/first turn unavailable/);await assert.rejects(hub.rpc('codex','thread/resume',{threadId:'fresh'}),error=>error.code==='STUDIO_CODEX_ROLLOUT_MISSING'&&/no rollout found/.test(error.cause?.message));assert.equal(resumes,1);
});


test('Passive account observers do not rotate a shared login token or infer access from missing metadata',async()=>{
 const codex=new EventEmitter(),calls=[];codex.process={};codex.request=async(method,params)=>{calls.push({method,params});return {account:null,requiresOpenaiAuth:true};};
 const hub=new AgentHub({codex,root:'/fixture',catalog:{list:()=>[]},vault:{get:()=>null},settings:()=>({}),worker:()=>null});
 const before=await hub.account('codex');assert.equal(before.account,null);assert.equal(before.modelAccess,'not_run');assert.deepEqual(calls,[{method:'account/read',params:{refreshToken:false}}]);
 codex.emit('event',{method:'item/agentMessage/delta',params:{threadId:'actual-turn',delta:'observed response'}});codex.emit('event',{method:'turn/completed',params:{threadId:'actual-turn',turn:{status:'completed'}}});
 const after=await hub.account('codex');assert.equal(after.account,null);assert.equal(after.requiresOpenaiAuth,true);assert.equal(after.modelAccess,'passed');assert(calls.every(call=>call.params.refreshToken===false));
});

test('ACP start is single-flight and disconnect drops stale process sessions',async()=>{
 const {EventEmitter}=await import('node:events');const {PassThrough}=await import('node:stream');
 const b=new AcpBridge('kimi'),mainSpawns=[];b.sessions.set('stale-thread',{id:'stale-thread',turns:[],tools:new Map()});
 b.host={version:'fixture',
  spawnCli:(_executable,args)=>{
   const child=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>{};child.stdin=new PassThrough();
   if(args[0]==='--version'){child.stdout=new EventEmitter();process.nextTick(()=>{child.stdout.emit('data',Buffer.from('kimi 2.1.1'));child.emit('exit',0);});return child;}
   mainSpawns.push(args);child.stdout=new PassThrough();
   child.stdin.on('data',chunk=>{const message=JSON.parse(String(chunk));child.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result:{protocolVersion:1,agentInfo:{version:'2.1.1'}}})+'\n');});
   return child;
  }};
 const profile={args:['acp'],cwd:process.cwd(),env:{}};
 const first=b.start('kimi',profile,undefined),second=b.start('kimi',profile,undefined);
 await Promise.all([first,second]);
 assert.equal(mainSpawns.length,1,'concurrent connects must spawn one CLI only');
 assert.equal(b.sessions.size,1,'live process keeps its session metadata');
 b.disconnect(Error('process exited'));
 assert.equal(b.sessions.size,0,'disconnect must not retain metadata from the dead process');
});

test('ACP version probe timeout kills the probe, drains late errors and removes listeners on close',async()=>{
 const {PassThrough}=await import('node:stream');
 let killed=0;const probe=new EventEmitter();probe.stdout=new PassThrough();probe.kill=()=>{killed++;};
 const bridge=new AcpBridge('kimi',{probeTimeoutMs:20,host:{version:'fixture',spawnCli:()=>probe}});
 await assert.rejects(()=>bridge.start('kimi',{args:['acp'],cwd:process.cwd(),env:{}},undefined),/version probe timed out/);
 assert.equal(killed,1,'timed-out probe must be killed');
 assert.equal(probe.stdout.listenerCount('data'),0,'stdout listener must be removed');
 assert.equal(probe.listenerCount('exit'),0,'exit listener must be removed');
 assert.doesNotThrow(()=>probe.emit('error',Error('late probe error after kill')));
 probe.emit('close');assert.equal(probe.listenerCount('error'),0,'settle-safe error listener is removed once the process closes');
});

function inertAcpHost(cliVersion,initReply){
  return {version:'fixture',spawnCli:(_executable,args)=>{
   const child=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>{};child.stdin=new PassThrough();
   if(args[0]==='--version'){child.stdout=new EventEmitter();process.nextTick(()=>{child.stdout.emit('data',Buffer.from('kimi '+cliVersion));child.emit('exit',0);});return child;}
   child.stdout=new PassThrough();
   child.stdin.on('data',chunk=>{const message=JSON.parse(String(chunk));child.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result:initReply})+'\n');});
   return child;
  }};
}

test('58d928e3: ACP admits a compatible differing CLI version and rejects an unsupported handshake',()=>checkGenerated(async ({integer,pick})=>{
 const version=[integer(4,13),integer(0,49),integer(0,99)].join('.'),profile={args:['acp'],cwd:process.cwd(),env:{}};
 const valid=new AcpBridge('kimi',{host:inertAcpHost(version,{protocolVersion:1,agentInfo:{version}})});
 try{
  const info=await valid.start('kimi',profile);
  assert.equal(info.protocolVersion,1);assert.equal(valid.compatibility.installedVersion,version);
  assert.equal(valid.compatibility.baselineMatch,false);
  assert.deepEqual(valid.compatibility.versionWarning,{code:'STUDIO_CLI_VERSION_DIFFERENCE',severity:'warning'});
 }finally{valid.close();}
 const mode=pick(['unsupported protocol','invalid version']);
 const invalid=new AcpBridge('kimi',{host:inertAcpHost(mode==='invalid version'?'unknown-build':version,
  {protocolVersion:mode==='unsupported protocol'?integer(2,11):1})});
 try{
  await assert.rejects(invalid.start('kimi',profile),mode==='unsupported protocol'?/Unsupported ACP protocol/:/version output was not recognized/);
  assert.equal(invalid.process??null,null);
 }finally{invalid.close();}
}));

test('ACP capability-first connection accepts a compatible newer CLI version with a non-blocking warning while rejecting invalid version or protocol',async()=>{
 const newer=new AcpBridge('kimi',{host:inertAcpHost('2.3.0',{protocolVersion:1,agentInfo:{version:'2.3.0'}})});
 const info=await newer.start('kimi',{args:['acp'],cwd:process.cwd(),env:{}},undefined);
 assert.equal(info.protocolVersion,1);
 assert.equal(newer.compatibility.baselineMatch,false);
 assert.equal(newer.compatibility.installedVersion,'2.3.0');
 assert.equal(newer.compatibility.versionWarning.code,'STUDIO_CLI_VERSION_DIFFERENCE');
 newer.close();
 const invalidVersion=new AcpBridge('kimi',{host:inertAcpHost('not-a-semver',{protocolVersion:1})});
 await assert.rejects(()=>invalidVersion.start('kimi',{args:['acp'],cwd:process.cwd(),env:{}},undefined),/version output was not recognized/);
 const badProtocol=new AcpBridge('kimi',{host:inertAcpHost('2.3.0',{protocolVersion:2})});
 await assert.rejects(()=>badProtocol.start('kimi',{args:['acp'],cwd:process.cwd(),env:{}},undefined),/Unsupported ACP protocol/);
});
