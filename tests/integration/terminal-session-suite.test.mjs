import __node_test, {describe as __describe} from 'node:test';
import assert from "node:assert/strict";
import {gzipSync} from "node:zlib";
import {decodeGzipResponse} from "../../desktop/platform/terminal-service/response-codec.mjs";
import http from "node:http";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {PassThrough} from "node:stream";
import {startBroker, readInitialization, validateInitialization} from "../../desktop/platform/terminal-service/broker.mjs";
import fs from "node:fs";
import {createRequire} from "node:module";
import {spawn} from "node:child_process";
import {EventEmitter,once} from "node:events";
import {createTerminalSession, TerminalFault} from "../../desktop/platform/terminal-service/session.mjs";
import {terminalOnlyTurn} from "../../agent/sessions/terminal-turn.mjs";
import {constrainedRequest} from "../../desktop/platform/codex-isolation.mjs";
import {sharedShellService} from "../../desktop/platform/terminal-service/shared-shell-service.mjs";

await __describe("terminal-response-codec", async () => {
const test = __node_test;
test('bounded response gzip decodes exact content and rejects CRC, length, truncation, bombs and trailing members',async()=>{
 const raw=Buffer.from(JSON.stringify({safe:'a'.repeat(50000)})),packed=gzipSync(raw);
 assert.deepEqual(await decodeGzipResponse(packed,raw.length),raw);
 const bad=Buffer.from(packed);bad[bad.length-8]^=1;
 for(const [bytes,size] of [[bad,raw.length],[packed,raw.length-1],[packed.subarray(0,-1),raw.length],[Buffer.concat([packed,gzipSync(Buffer.from(' '))]),raw.length],[Buffer.concat([packed,Buffer.from('junk')]),raw.length],[packed,8*1024*1024+1]])await assert.rejects(decodeGzipResponse(bytes,size),/service_protocol_failed/);
});
});

await __describe("terminal-session-http", async () => {
const test = __node_test;
const token='a'.repeat(64),config=()=>({controlToken:token,instanceId:randomUUID(),runtimeRoot:process.cwd(),dependencyRoot:process.cwd()});
function fakePty(initialPid=index=>100+index){
 const spawned=[],notifications=new EventEmitter();
 return {spawned,
  async waitForSpawn(index,signal){
   while(!spawned[index])await once(notifications,'spawn',{signal});
   return spawned[index].child;
  },
  spawn(...args){
   const events=new EventEmitter();
   let exited=false;
   const listen=(event,callback)=>{
    events.on(event,callback);
    return {dispose:()=>events.off(event,callback)};
   };
   const child={pid:initialPid(spawned.length),writes:[],kills:0,
    onData:callback=>listen('data',callback),onExit:callback=>listen('exit',callback),
    write:value=>child.writes.push(value),resize(){},output:value=>events.emit('data',value),
    exit(exitCode=0){if(!exited){exited=true;events.emit('exit',{exitCode});}},
    kill(){child.kills++;child.exit();}
   };
   spawned.push({args,child});
   notifications.emit('spawn');
   return child;
  }
 };
}
const plan=()=>({kind:'local',mode:'interactive',name:'Test only',launch:{file:path.resolve('fixture-shell.exe'),args:[],cwd:process.cwd()}});
async function request(origin,target,body,headers={}){return new Promise((resolve,reject)=>{const r=http.request(origin+target,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,...body===undefined?{}:{'Content-Type':'application/json'},...headers}},response=>{let text='';response.on('data',x=>text+=x);response.on('end',()=>resolve({status:response.statusCode,body:JSON.parse(text)}));});r.on('error',reject);r.end(body===undefined?undefined:JSON.stringify(body));});}
test('loopback broker rejects wrong capability, Host, Origin and query without exposing token or arguments',async()=>{const p=fakePty(),b=await startBroker(config(),{pty:p});try{assert.deepEqual(Object.keys(b.ready).sort(),['instanceId','origin','pid']);for(const [target,headers]of [['/health',{Authorization:'Bearer wrong'}],['/health',{Origin:b.ready.origin}],['/health',{Host:'evil.invalid'}],['/health?token=bad',{}]]){const r=await request(b.ready.origin,target,undefined,headers);assert(r.status>=400,JSON.stringify({target,headers,status:r.status}));assert(!JSON.stringify(r.body).includes(token));}assert.equal(p.spawned.length,0);}finally{await b.close();}});
test('open/list/ownership/input/read/close are typed; disconnecting HTTP never ends PTY; four-session cap and explicit shutdown',async()=>{const p=fakePty(),b=await startBroker(config(),{pty:p});try{const opened=await request(b.ready.origin,'/sessions/open',plan());assert.equal(opened.status,200);const s=opened.body,base='/sessions/'+s.id;p.spawned[0].child.output('private');assert.equal((await request(b.ready.origin,base+'/read',{actor:'agent',ownerEpoch:1,scope:{provider:'codex',threadId:'x'}})).status,423);assert.equal((await request(b.ready.origin,base+'/owner',{owner:'agent',ownerEpoch:1,scope:{provider:'codex',threadId:'x'}})).status,200);p.spawned[0].child.output('public');const read=await request(b.ready.origin,base+'/read',{actor:'agent',ownerEpoch:2,scope:{provider:'codex',threadId:'x'}});assert.equal(read.body.chunks.map(x=>x.data).join(''),'public');assert((await request(b.ready.origin,base+'/input',{actor:'agent',ownerEpoch:2,scope:{provider:'codex',threadId:'x'},requestId:'one',data:'x'})).body.accepted);assert((await request(b.ready.origin,base+'/input',{actor:'agent',ownerEpoch:2,scope:{provider:'codex',threadId:'x'},requestId:'one',data:'x'})).body.duplicate);assert.equal(p.spawned[0].child.writes.length,1);for(let i=0;i<3;i++)assert.equal((await request(b.ready.origin,'/sessions/open',plan())).status,200);assert.equal((await request(b.ready.origin,'/sessions/open',plan())).status,409);assert.equal((await request(b.ready.origin,'/sessions')).body.sessions.length,4);assert.equal((await request(b.ready.origin,base+'/close',{actor:'agent',ownerEpoch:2,scope:{provider:'codex',threadId:'x'}})).status,200);assert.equal((await request(b.ready.origin,'/sessions')).body.sessions.length,3);await request(b.ready.origin,'/shutdown',{});}finally{await b.close();}});
test('broker open waits for a positive PID from a silent terminal before listing it',{timeout:10000},async t=>{
 const p=fakePty(()=>0),b=await startBroker(config(),{pty:p});
 t.after(()=>b.close());
 const origin=b.ready.origin,pending=request(origin,'/sessions/open',plan());
 const child=await p.waitForSpawn(0,t.signal);
 assert.deepEqual((await request(origin,'/sessions')).body.sessions,[]);
 child.pid=4321;
 const opened=await pending;
 assert.equal(opened.status,200);
 assert.equal(opened.body.pid,4321);
 assert.equal(child.kills,0);
 assert.deepEqual((await request(origin,'/sessions')).body.sessions,[opened.body]);
});
test('broker keeps the output received while the terminal PID is zero for the first read',{timeout:10000},async t=>{
 const p=fakePty(()=>0),b=await startBroker(config(),{pty:p});
 t.after(()=>b.close());
 const origin=b.ready.origin,pending=request(origin,'/sessions/open',plan());
 const child=await p.waitForSpawn(0,t.signal);
 child.output('First startup line\r\n');
 child.output('Second startup line\r\n');
 child.pid=4322;
 const opened=await pending;
 assert.equal(opened.status,200);
 assert.equal(opened.body.pid,4322);
 const read=await request(origin,'/sessions/'+opened.body.id+'/read',{actor:'human',ownerEpoch:1,cursor:0});
 assert.equal(read.status,200);
 assert.equal(read.body.chunks.map(chunk=>chunk.data).join(''),'First startup line\r\nSecond startup line\r\n');
});
test('concurrent pending terminals count toward the broker cap and a process exiting without a PID releases its slot',{timeout:10000},async t=>{
 const p=fakePty(index=>index<4?0:4444),b=await startBroker(config(),{pty:p});
 t.after(()=>b.close());
 const origin=b.ready.origin;
 const pending=Array.from({length:4},()=>request(origin,'/sessions/open',plan()));
 const exited=await p.waitForSpawn(3,t.signal);
 assert.deepEqual(await request(origin,'/sessions/open',plan()),{status:409,body:{error:'session_limit'}});
 assert.equal(p.spawned.length,4);
 assert.deepEqual((await request(origin,'/sessions')).body.sessions,[]);
 exited.exit(7);
 const expectedPids=[4401,4402,4403];
 for(const [index,pid] of expectedPids.entries())p.spawned[index].child.pid=pid;
 const completed=await Promise.all(pending);
 assert.deepEqual(completed.filter(result=>result.status!==200),[{status:502,body:{error:'spawn_failed'}}]);
 assert.deepEqual(completed.filter(result=>result.status===200).map(result=>result.body.pid).sort((a,b)=>a-b),expectedPids);
 const replacement=await request(origin,'/sessions/open',plan());
 assert.equal(replacement.status,200);
 assert.equal(replacement.body.pid,4444);
 assert.equal((await request(origin,'/sessions')).body.sessions.length,4);
});
test('broker shutdown cancels a pending terminal open and kills that child once',{timeout:10000},async t=>{
 let resolveShutdown;
 const stopped=new Promise(resolve=>{resolveShutdown=resolve;});
 const p=fakePty(()=>0),b=await startBroker(config(),{pty:p,onShutdown:resolveShutdown});
 t.after(()=>b.close());
 const origin=b.ready.origin,pending=request(origin,'/sessions/open',plan());
 const child=await p.waitForSpawn(0,t.signal);
 assert.deepEqual(await request(origin,'/shutdown',{}),{status:200,body:{stopped:true}});
 assert.deepEqual(await pending,{status:503,body:{error:'service_stopping'}});
 await stopped;
 assert.equal(child.kills,1);
});
test('bootstrap is single exact bounded JSONL, no token alias; EOF after initialization does not request shutdown',async()=>{const s=new PassThrough(),pending=readInitialization(s),value=config();s.end(JSON.stringify(value)+'\n');assert.deepEqual(await pending,value);for(const v of [{token,instanceId:randomUUID(),runtimeRoot:process.cwd(),dependencyRoot:process.cwd()},{...config(),other:true},{...config(),port:-1}])assert.throws(()=>validateInitialization(v));const missing=config();delete missing.dependencyRoot;assert.throws(()=>validateInitialization(missing));assert.throws(()=>validateInitialization({...config(),dependencyRoot:'relative'}));const big=new PassThrough(),rejected=readInitialization(big);big.end('x'.repeat(16385));await assert.rejects(rejected,/invalid_initialization/);});

test('human takeover while an input body is pending rejects stale agent bytes before PTY dispatch',async()=>{const p=fakePty(),b=await startBroker(config(),{pty:p});try{const opened=(await request(b.ready.origin,'/sessions/open',plan())).body,base='/sessions/'+opened.id,scope={provider:'codex',threadId:'owned'};await request(b.ready.origin,base+'/owner',{owner:'agent',ownerEpoch:1,scope});const body=JSON.stringify({actor:'agent',scope,ownerEpoch:2,requestId:'late',data:'do not execute'});let sent;const pending=new Promise((resolve,reject)=>{sent=http.request(b.ready.origin+base+'/input',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}},res=>{let text='';res.on('data',x=>text+=x);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));});sent.on('error',reject);sent.write(body.slice(0,20));});await new Promise(r=>setImmediate(r));await request(b.ready.origin,base+'/owner',{owner:'human',ownerEpoch:2});sent.end(body.slice(20));const result=await pending;assert.equal(result.status,423);assert.deepEqual(p.spawned[0].child.writes,[]);}finally{await b.close();}});
});

await __describe("terminal-session-native", async () => {
const test = __node_test;
test('owned local ConPTY daemon survives bootstrap EOF, preserves real shell PID/exit and hides pre-handoff output',{skip:process.platform!=='win32'||process.env.STUDIO_TEST_TERMINAL_NATIVE!=='1',timeout:20000},async()=>{
 const dependencyRoot=path.dirname(fs.realpathSync(path.resolve('node_modules'))),runtimeRoot=fs.mkdtempSync(path.join(process.cwd(),'.studio/terminal-native-runtime-')),binary=createRequire(import.meta.url)('electron'),token='b'.repeat(64),instanceId=randomUUID(),env=Object.fromEntries(['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA'].filter(k=>typeof process.env[k]==='string').map(k=>[k,process.env[k]]));env.ELECTRON_RUN_AS_NODE='1';const child=spawn(binary,[path.resolve("desktop/platform/terminal-service/broker.mjs")],{env,stdio:['pipe','pipe','pipe'],windowsHide:true});let stderr='';child.stderr.on('data',x=>stderr+=x);let exit;child.once('exit',(code,signal)=>exit={code,signal});let origin;
 try{const ready=await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error('owned daemon readiness timeout')),8000);child.once('error',reject);child.once('exit',()=>{if(!origin)reject(Error('owned daemon exited before ready'));});child.stdout.on('data',x=>{text+=x;const i=text.indexOf('\n');if(i>=0){clearTimeout(timer);try{const value=JSON.parse(text.slice(0,i));origin=value.origin;resolve(value);}catch(e){reject(e);}}});child.stdin.end(JSON.stringify({controlToken:token,instanceId,runtimeRoot,dependencyRoot})+'\n');});assert.equal(ready.instanceId,instanceId);assert.equal(ready.pid,child.pid);assert(!JSON.stringify(ready).includes(token));
 const call=async(route,body)=>{const r=await fetch(origin+route,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,...body===undefined?{}:{'Content-Type':'application/json'}},...body===undefined?{}:{body:JSON.stringify(body)}});const v=await r.json();assert.equal(r.status,200,JSON.stringify(v));return v;};await new Promise(r=>setTimeout(r,100));assert.equal((await call('/health')).instanceId,instanceId);
 const opened=await call('/sessions/open',{kind:'local',mode:'interactive',name:'Owned local ConPTY test',launch:{file:path.join(process.env.SystemRoot,'System32/cmd.exe'),args:['/d','/q'],cwd:runtimeRoot,env}}),route='/sessions/'+opened.id;assert(opened.pid>0);assert.equal(opened.owner,'human');
 await call(route+'/input',{actor:'human',ownerEpoch:1,requestId:'human-marker',data:'echo STUDIO_PRIVATE_FIXTURE\r'});let seen=false;for(let i=0;i<30;i++){const read=await call(route+'/read',{actor:'human',ownerEpoch:1});if(read.chunks.some(x=>x.data.includes('STUDIO_PRIVATE_FIXTURE'))){seen=true;break;}await new Promise(r=>setTimeout(r,50));}assert(seen);
 const handed=await call(route+'/owner',{owner:'agent',ownerEpoch:1,scope:{provider:'codex',threadId:'owned-native-fixture'}});assert.equal(handed.ownerEpoch,2);const agentRead=await call(route+'/read',{actor:'agent',ownerEpoch:2,scope:{provider:'codex',threadId:'owned-native-fixture'}});assert(!agentRead.chunks.some(x=>x.data.includes('STUDIO_PRIVATE_FIXTURE')));
 await call(route+'/input',{actor:'agent',ownerEpoch:2,scope:{provider:'codex',threadId:'owned-native-fixture'},requestId:'exit-command',data:'echo STUDIO_TERMINAL_TAIL\rexit 7\r'});let state;for(let i=0;i<50;i++){state=await call(route+'/state');if(!state.alive)break;await new Promise(r=>setTimeout(r,50));}assert.equal(state.alive,false);assert.equal(state.exitCode,7);const tail=await call(route+'/read',{actor:'agent',ownerEpoch:2,scope:{provider:'codex',threadId:'owned-native-fixture'}});assert(tail.chunks.some(x=>x.data.includes('STUDIO_TERMINAL_TAIL')));assert.equal(tail.state.exitCode,7);assert.equal(tail.state.alive,false);await call(route+'/close',{actor:'agent',ownerEpoch:2,scope:{provider:'codex',threadId:'owned-native-fixture'}});assert.equal((await call('/sessions')).sessions.length,0);await call('/shutdown',{});for(let i=0;i<30&&!exit;i++)await new Promise(r=>setTimeout(r,50));assert.equal(exit?.code,0);
 }finally{if(!exit){child.kill();await Promise.race([once(child,'exit'),new Promise(r=>setTimeout(r,1000))]);}}assert(!stderr.includes(token));
});
});

await __describe("terminal-session", async () => {
const test = __node_test;
const scope={provider:'codex',threadId:'owned',taskId:'owned-task'};
function fixture(options={}){let onData,onExit;const writes=[],sizes=[],terminal={pid:123,write:v=>writes.push(v),resize:(...v)=>sizes.push(v),kill:()=>{terminal.kills++;onExit({exitCode:0});},kills:0,onData:f=>onData=f,onExit:f=>onExit=f};let clock=1000;const plan={kind:'ssh',mode:'interactive',name:'Owned fixture',launch:{file:path.resolve('fake-ssh.exe'),args:['fixture-argument'],cwd:process.cwd(),env:{PATH:'fixture'}},ttlMs:1000,...options};const session=createTerminalSession({pty:{spawn:()=>terminal},plan,now:()=>clock});return{session,terminal,writes,sizes,output:v=>onData(v),exit:v=>onExit(v),clock:v=>clock=v};}
const req=(session,actor='human')=>({actor,ownerEpoch:session.state().ownerEpoch,...actor==='agent'?{scope}:{}});
test('human owns initial PTY; handoff hides buffered authentication, repeated handoff sets new floor, takeover immediately denies agent',()=>{const f=fixture();f.output('private authentication');assert.throws(()=>f.session.read({...req(f.session,'agent'),cursor:0}),e=>e.status===423);const h=f.session.owner({owner:'agent',ownerEpoch:1,scope});assert.equal(h.ownerEpoch,2);assert(f.session.read(req(f.session)).chunks.some(x=>x.data==='private authentication'));assert.equal(f.session.read({...req(f.session,'agent'),cursor:0}).chunks.length,0);f.output('after handoff');assert.equal(f.session.read({...req(f.session,'agent'),cursor:0}).chunks[0].data,'after handoff');f.session.owner({owner:'agent',ownerEpoch:2,scope});assert.equal(f.session.read({...req(f.session,'agent'),cursor:0}).chunks.length,0);f.session.owner({owner:'human',ownerEpoch:3});assert.throws(()=>f.session.read({...req(f.session,'agent')}),e=>e.status===423);assert(f.session.read(req(f.session)).chunks.some(x=>x.data==='private authentication'));});
test('whole-input request ID is idempotent, changed retry rejects and old epoch/scope cannot write',()=>{const f=fixture();const input={...req(f.session),requestId:'one',data:'echo fixture\r'};assert(f.session.input(input).accepted);assert(f.session.input(input).duplicate);assert.equal(f.writes.length,1);assert.throws(()=>f.session.input({...input,data:'other'}),/request_changed/);f.session.owner({owner:'agent',ownerEpoch:1,scope});assert.throws(()=>f.session.input({...req(f.session,'agent'),scope:{...scope,threadId:'foreign'},requestId:'two',data:'bad'}),/scope_mismatch/);assert.throws(()=>f.session.input({...req(f.session,'agent'),ownerEpoch:1,requestId:'two',data:'bad'}),/owner_changed/);assert.equal(f.writes.length,1);});
test('ring never exceeds 512KiB even for a single huge unicode PTY chunk; cursor reports dropped and preserves unicode',()=>{const f=fixture();f.output('🙂'.repeat(200000));assert(f.session.bufferedBytes()<=524288);let cursor=0,text='',drops=false;for(let i=0;i<20;i++){const r=f.session.read({...req(f.session),cursor});drops ||=r.dropped;if(r.cursor===cursor)break;cursor=r.cursor;text+=r.chunks.map(x=>x.data).join('');}assert(drops);assert(!text.includes('\ufffd'));assert(Buffer.byteLength(text)<=524288);assert.equal(cursor,f.session.state().sequence);});

test('many small PTY chunks paginate by both block and byte bounds without skipping or changing sequence content',()=>{
 const f=fixture(),expected=Array.from({length:1800},(_,i)=>'part-'+i+' 中文🙂\r\n');for(const text of expected)f.output(text);
 let cursor=0,received=[];for(let page=0;page<10;page++){const value=f.session.read({...req(f.session),cursor,maxBytes:65536});assert(value.chunks.length<=512);assert(Buffer.byteLength(value.chunks.map(item=>item.data).join(''))<=65536);assert.equal(value.dropped,false);if(!value.chunks.length){assert.equal(value.cursor,cursor);break;}assert.equal(value.cursor,value.chunks.at(-1).sequence);for(const item of value.chunks){assert(item.sequence>cursor);cursor=item.sequence;received.push(item.data);}}
 assert.deepEqual(received,expected);assert.equal(cursor,1800);assert.equal(f.session.state().sequence,1800);assert.equal(f.writes.length,0);
});
test('expiry refuses read/input/resize/ownership without killing PTY, explicit close does kill',()=>{const f=fixture();f.clock(2000);for(const act of [()=>f.session.read(req(f.session)),()=>f.session.input({...req(f.session),requestId:'x',data:'x'}),()=>f.session.resize({...req(f.session),cols:80,rows:24}),()=>f.session.owner({owner:'agent',ownerEpoch:1,scope})])assert.throws(act,/session_expired/);assert.equal(f.terminal.kills,0);assert(f.session.close(req(f.session)).closed);assert.equal(f.terminal.kills,1);});
test('actual process exit is explicit state, not command/SSH/scientific success; dead session does not accept writes',()=>{const f=fixture();f.session.owner({owner:'agent',ownerEpoch:1,scope});f.output('final error before process exit');f.exit({exitCode:7,signal:0});const read=f.session.read({...req(f.session,'agent'),cursor:0});assert.equal(read.chunks.map(x=>x.data).join(''),'final error before process exit');assert.equal(read.state.alive,false);assert.equal(read.state.exitCode,7);assert.throws(()=>f.session.read({...req(f.session,'agent'),scope:{...scope,threadId:'wrong'}}),/scope_mismatch/);assert.throws(()=>f.session.resize({...req(f.session,'agent'),cols:80,rows:24}),/session_exited/);assert.throws(()=>f.session.owner({owner:'agent',ownerEpoch:2,scope}),/session_exited/);assert.equal(f.session.state().alive,false);assert.equal(f.session.state().exitCode,7);assert(!('sshAuthenticated' in f.session.state()));assert.throws(()=>f.session.input({...req(f.session,'agent'),requestId:'x',data:'x'}),/session_exited/);});
test('launch/input/resize exact bounds reject hostile or unknown fields without dispatch',()=>{const f=fixture();for(const request of [{...req(f.session),requestId:'x',data:'x',grant:true},{...req(f.session),requestId:'x',data:'x'.repeat(8193)}])assert.throws(()=>f.session.input(request));assert.equal(f.writes.length,0);for(const size of [{cols:0,rows:24},{cols:80,rows:301},{cols:80,rows:24,extra:true}])assert.throws(()=>f.session.resize({...req(f.session),...size}));assert.deepEqual(f.session.resize({...req(f.session),cols:80,rows:24}),{resized:true,id:f.session.state().id});assert.deepEqual(f.sizes,[[80,24]]);assert.throws(()=>createTerminalSession({pty:{spawn:()=>{throw Error('private launch arguments');}},plan:{kind:'ssh',mode:'key',name:'x',launch:{file:path.resolve('ssh.exe'),args:[],cwd:process.cwd()}}}),e=>e instanceof TerminalFault&&e.message==='spawn_failed');});
test('request ledger is bounded and never evicts an old input into repeat execution',()=>{const f=fixture();for(let i=0;i<2048;i++)f.session.input({...req(f.session),requestId:'r'+i,data:'x'});assert.throws(()=>f.session.input({...req(f.session),requestId:'new',data:'x'}),/request_limit/);assert(f.session.input({...req(f.session),requestId:'r0',data:'x'}).duplicate);assert.equal(f.writes.length,2048);});
test('resize and close require the current owner epoch and matching scope',()=>{const f=fixture();assert.throws(()=>f.session.resize({cols:80,rows:24}),/invalid_request/);assert.throws(()=>f.session.close({}),/invalid_request/);f.session.owner({owner:'agent',ownerEpoch:1,scope});assert.throws(()=>f.session.resize({...req(f.session,'agent'),cols:80,rows:24,scope:{...scope,threadId:'foreign'}}),/scope_mismatch/);assert.equal(f.session.resize({...req(f.session),cols:80,rows:24}).resized,true);assert.throws(()=>f.session.close({actor:'agent',ownerEpoch:2,scope:{...scope,threadId:'foreign'}}),/scope_mismatch/);assert.throws(()=>f.session.close({actor:'agent',ownerEpoch:1,scope}),/owner_changed/);assert(f.session.close({actor:'human',ownerEpoch:2}).closed);});

test('ordered human keystrokes remain writable past 2048 and old, changed or skipped sequences never replay',()=>{
 const f=fixture(),request=(n,data='x')=>({...req(f.session),requestId:'key-'+n,inputSequence:n,data});
 for(let n=1;n<=4100;n++)assert.equal(f.session.input(request(n)).inputSequence,n);
 assert.equal(f.session.input(request(4100)).duplicate,true);
 for(const value of [request(4100,'z'),request(2048),request(4102)])assert.throws(()=>f.session.input(value),/request_changed/);
 assert.equal(f.writes.length,4100);assert.equal(f.session.state().humanInputSequence,4100);
 f.session.owner({ownerEpoch:1,owner:'agent',scope});assert.throws(()=>f.session.input({...request(1),...req(f.session,'agent')}),/invalid_input/);
 f.session.owner({ownerEpoch:2,owner:'human'});assert.equal(f.session.input(request(1)).inputSequence,1);
});
test('output arrival wakes a bounded cursor read and changing owner rejects an outstanding observation',async()=>{
 const f=fixture(),pending=f.session.waitRead({...req(f.session),cursor:0,waitMs:1100});
 f.output('hello');const observed=await pending;assert.equal(observed.chunks[0].data,'hello');
 const changed=f.session.waitRead({...req(f.session),cursor:observed.cursor,waitMs:1100});f.session.owner({ownerEpoch:1,owner:'agent',scope});
 await assert.rejects(changed,/owner_changed/);assert.equal((await f.session.waitRead({...req(f.session),cursor:observed.cursor,waitMs:1})).cursor,observed.cursor);
});
});

await __describe("terminal-turn", async () => {
const test = __node_test;
test('offline terminal turn keeps only user text, strips scientific planning/context and rejects review without mutating input',()=>{const params={threadId:'fixture-thread',model:'fixture-model',planningMode:true,studioTaskId:'fixture-task',reviewMode:false,studioToolContext:{mode:'workflow',taskId:'fixture-task'},input:[{type:'text',text:'Public terminal assistance'},{type:'text',text:'SYNTHETIC_PRIVATE_SCIENCE_CONTEXT'},{type:'skill',path:'SYNTHETIC_PRIVATE_SKILL'}]},before=structuredClone(params),turn=terminalOnlyTurn(params);assert.equal(turn.input[0].text,params.input[0].text);assert.equal(turn.input.length,2);assert(!JSON.stringify(turn).includes('SYNTHETIC_PRIVATE'));for(const k of ['planningMode','reviewMode','studioTaskId'])assert(!Object.hasOwn(turn,k));assert.deepEqual(params,before);assert.throws(()=>terminalOnlyTurn({...params,reviewMode:true}),/复核/);for(const input of [[],[{type:'image',text:'x'}],[{type:'text',text:''}]])assert.throws(()=>terminalOnlyTurn({...params,input}));});
test('offline terminal turn remains acceptable to actual strict Codex request whitelist',()=>{const turn=terminalOnlyTurn({threadId:'fixture-thread',input:[{type:'text',text:'Public terminal assistance'}]},{provider:'codex'});assert.doesNotThrow(()=>constrainedRequest('turn/start',turn,{cwd:process.cwd()}));assert(!Object.hasOwn(turn,'studioToolContext'));for(const provider of ['deepseek','compatible']){const api=terminalOnlyTurn({threadId:'fixture-thread',studioToolContext:{mode:'workflow',taskId:'fixture-task'},input:[{type:'text',text:'Public terminal assistance'}]},{provider});assert.deepEqual(api.studioToolContext,{mode:'chat'});}for(const provider of ['kimi','qwen'])assert(!Object.hasOwn(terminalOnlyTurn({input:[{type:'text',text:'Public terminal assistance'}]},{provider}),'studioToolContext'));});
});

await __describe("shared-shell-service", async () => {
const test = __node_test;
const scope={provider:'codex',threadId:'owned'},health={name:'owned-health'};
function fixture(){let state={alive:true,expired:false,owner:'agent',ownerEpoch:2,scope},active=false,ready=true,gate;const calls=[];
 const session={state:()=>({...state}),serviceState:()=>({serviceActive:active,serviceStatus:active?'connected':'disconnected',terminalAccess:active?'reserved':'available',serviceId:'physical',service:active?health:undefined}),async waitShellReady(check){check();if(!ready)throw new TerminalFault('terminal_busy',423);},async serviceStart(value){calls.push(['start',value]);active=true;return this.serviceState();},async serviceRequest(value){calls.push(['request',value]);if(gate)await gate;return {status:200,data:{observed:true}};},async serviceStop(){calls.push(['stop']);active=false;},async serviceCancelStart(){active=false;}};
 const service=sharedShellService({session,sessionId:'shell',bootstrap:{source:'inert'},requestId:'setup',authorization:{ownerEpoch:2,scope},assertCurrent(){}});
 return {service,session,calls,auth:{ownerEpoch:2,scope},state:()=>state,change:next=>state={...state,...next},busy:()=>ready=false,gate:promise=>gate=promise};
}
const packet=f=>({serviceId:f.service.view().serviceId,requestId:'one',method:'POST',target:'/mcp',mcp:true,data:{method:'tools/call'}});
test('setup confirms return to the same shell and later requests use cached worker only',async()=>{const f=fixture();assert.equal((await f.service.start()).status,'connected');assert.equal(f.session.state().ownerEpoch,2);assert.equal(f.session.serviceState().serviceActive,false);await f.service.request(packet(f),f.auth);assert.equal(f.calls[0][1].borrowed,true);assert.equal(f.calls[2][1].bootstrap.reuseOnly,true);assert.equal(f.calls[2][1].bootstrap.startCached,false);assert.equal(f.calls.filter(c=>c[0]==='request').length,1);assert.equal(f.session.serviceState().serviceActive,false);});
test('shell input is serialized behind a request and identical receipts never dispatch again',async()=>{const f=fixture();await f.service.start();let release;f.gate(new Promise(r=>release=r));const a=f.service.request(packet(f),f.auth),same=f.service.request(packet(f),f.auth);assert.equal(a,same);let shell=false;const input=f.service.shell(()=>shell=true);await new Promise(r=>setImmediate(r));assert.equal(shell,false);release();await a;await input;assert.equal(shell,true);assert.equal(f.calls.filter(c=>c[0]==='request').length,1);assert.throws(()=>f.service.request({...packet(f),target:'/changed'},f.auth),/request_changed/);});
test('a busy foreground shell receives no bootstrap or service command',async()=>{const f=fixture();f.busy();const v=await f.service.start();assert.equal(v.status,'failed');assert.equal(v.serviceActive,false);assert.equal(v.error.code,'terminal_busy');assert.equal(f.calls.length,0);});
test('a changed owner cannot borrow the shell and no request is resent',async()=>{const f=fixture();await f.service.start();f.change({owner:'human',ownerEpoch:3});await assert.rejects(f.service.request(packet(f),f.auth),/service_changed/);assert.equal(f.calls.filter(c=>c[0]==='request').length,0);});
test('borrowed startup cannot clear or replace an existing Agent grant',()=>{const writes=[];const pty={spawn:()=>({pid:123,write:data=>writes.push(data),resize(){},kill(){},onData(){},onExit(){}})},s=createTerminalSession({pty,plan:{kind:'ssh',mode:'interactive',name:'owned',launch:{file:'/usr/bin/ssh',args:[],cwd:'/tmp'}}});s.owner({owner:'agent',ownerEpoch:1,scope});assert.throws(()=>s.serviceStart({ownerEpoch:2,requestId:'bad',borrowed:true,scope:{provider:'codex',threadId:'other'},bootstrap:{source:'inert',payload:{}}}),/scope_mismatch/);assert.equal(s.state().owner,'agent');assert.equal(s.state().ownerEpoch,2);assert.equal(writes.length,0);s.dispose();});
});
