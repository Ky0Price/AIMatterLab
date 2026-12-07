import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {createSshConnections,multiplexProfile,multiplexArgs,createMultiplexHost} from '../../desktop/platform/terminal-service/ssh-connection.mjs';
import {startBroker} from '../../desktop/platform/terminal-service/broker.mjs';
import {createTerminalSession,TerminalFault} from '../../desktop/platform/terminal-service/session.mjs';

const profile={id:'fixture-profile',version:1,kind:'ssh',mode:'interactive',host:'127.0.0.1',username:'fixture',port:2222,ssh_client:'/usr/bin/ssh',identity_file:'/fixture/key',proxy_jump:[],distribution:'Fixture Linux'};
test('gateway asset username is validated and passed as one -l value for master and slaves',()=>{const username='fixture/10.20.30.40/self',p=multiplexProfile({...profile,username});for(const args of [multiplexArgs(p,'/tmp/owned.sock',{master:true}),multiplexArgs(p,'/tmp/owned.sock',{tty:true,command:'inert command'})]){assert.equal(args[args.indexOf('-l')+1],username);assert.equal(args.filter(v=>v===username).length,1);}for(const username of ['fixture/host','fixture//self','fixture/host/self;id','fixture/host/$(id)','fixture/host/self/extra'])assert.throws(()=>multiplexProfile({...profile,username}),/requires_review/);});
function fixture(t,{leaseMs=30000,closeWaitMs=2000}={}){
 const processes=[],sessions=new Map(),calls=[];let gate=null,broken=false,unknownStop=false,closeFails=false,cleanupFails=false,observedClosed=false,killHeld=false;
 const pty={spawn(file,args){const callbacks={},p={pid:1000+processes.length,file,args,writes:[],killed:false,onData(fn){callbacks.data=fn;},onExit(fn){callbacks.exit=fn;},write(data){this.writes.push(data);const parts=/'(__STUDIO_FRESH_SHELL_)' '([a-f0-9]+__)'/.exec(data);const marker=parts&&parts[1]+parts[2];if(marker)queueMicrotask(()=>this.data(data+'\r\n'+marker+'\r\nfixture$ '));},resize(){},kill(){this.killed=true;if(!killHeld)callbacks.exit?.({exitCode:0});},data(data){callbacks.data?.(data);},exit(){callbacks.exit?.({exitCode:255});}};processes.push(p);if(file==='/fixture/slave'&&!args.length)queueMicrotask(()=>p.data('fixture$ '));if(file==='/fixture/master')queueMicrotask(()=>p.data('__STUDIO_MASTER_'+args[0]+'__:'+Buffer.from(JSON.stringify({pid:p.pid,start:'123',boot:'00000000-0000-0000-0000-000000000000'})).toString('base64')+'__STUDIO_MASTER_END_'+args[0]+'__\r\nPassword: '));return p;}};
 const host={async allocate(){calls.push('allocate');return {socket:'/tmp/fixture/master.sock'};},masterLaunch(_p,_proof,nonce){return {file:'/fixture/master',args:[nonce],cwd:process.cwd()};},slaveLaunch(_p,_proof,command){return {file:'/fixture/slave',args:command?[command]:[],cwd:process.cwd()};},async check(){calls.push('check');if(broken)throw new TerminalFault('ssh_master_unavailable');if(gate)await gate;},async prove(){calls.push('prove');if(broken)throw new TerminalFault('ssh_authentication_unconfirmed');if(gate)await gate;return {socketIdentity:[1,2]};},async close(){calls.push('close');if(closeFails)throw new TerminalFault('ssh_control_unavailable');return {closed:true};},async observeClosed(){calls.push('observeClosed');return {closed:observedClosed||!closeFails};},async cleanup(){calls.push('cleanup');if(cleanupFails)throw new TerminalFault('ssh_control_unavailable');}};
 function factory(options){if(options.connectionId)return createTerminalSession(options);const p=pty.spawn(options.plan.launch.file,options.plan.launch.args),marker=/__STUDIO_CHANNEL_READY_[a-f0-9]+__/.exec(options.plan.launch.args[0])[0],sid=randomUUID();let alive=true,active=false,status='idle',serviceId;const state=()=>({id:sid,kind:'ssh',mode:'interactive',owner:'human',ownerEpoch:1,alive,serviceActive:active,serviceStatus:status,...serviceId?{serviceId}:{}});const session={state,read:()=>({chunks:[{data:marker+'\r\n'}],cursor:1}),async serviceStart(){active=true;status='connected';serviceId=randomUUID();return state();},serviceState:()=>({...state(),servicePhase:active?'ready':'returning_terminal',service:active?{fixture:true}:undefined}),async serviceRequest(){return {status:200,data:{fixture:true}};},async serviceStop(){if(unknownStop){status='failed';throw new TerminalFault('service_stop_unknown');}active=false;status='disconnected';return state();},async serviceCancelStart(){active=false;status='disconnected';},dispose(){alive=false;active=false;p.kill();}};return session;}
 const manager=createSshConnections({pty,sessions,host,sessionFactory:factory,profileUpdateLeaseMs:leaseMs,closeWaitMs});t.after(()=>manager.closeAll());
 async function open(requestId='login'){const c=await manager.open({profileId:profile.id,profileVersion:1,requestId,profile});await new Promise(r=>setImmediate(r));return c;}
 async function ready(){const c=await open();return manager.confirm({connectionId:c.connectionId});}
 return {manager,pty,host,factory,processes,sessions,calls,open,ready,broken:v=>{broken=v;},gate:p=>{gate=p;},unknownStop:()=>{unknownStop=true;},closeFails:v=>closeFails=v,cleanupFails:v=>cleanupFails=v,observedClosed:v=>observedClosed=v,holdKill:v=>killHeld=v};
}

test('cancelling silent native and WSL logins stops only the selected ConPTY before its first output',{skip:process.platform!=='win32'},async t=>{
 const stops=[],terminals=[];
 const pty={spawn(file){
  const term=Object.assign(new EventEmitter(),{pid:0,_isReady:false,
   onData(fn){this.on('data',fn);},onExit(fn){this.on('exit',fn);},
   kill(){stops.push('deferred public kill');},
   _agent:{kill(){stops.push({file,pid:term.pid});term.emit('exit',{exitCode:0});}},
   pipeReady(pid){this.pid=pid;this.emit('ready_datapipe');}
  });
  terminals.push(term);
  return term;
 }};
 const host={
  async allocate(p){return p.id==='native'?{native:true,file:process.execPath,args:[],cwd:process.cwd()}:{};},
  masterLaunch(){return {file:'fixture-wsl-master',args:[],cwd:process.cwd()};},
  async observeClosed(){return {closed:true};},async cleanup(){}
 };
 const manager=createSshConnections({pty,host,sessions:new Map(),closeWaitMs:0});
 t.after(()=>manager.closeAll());
 const open=async id=>{
  const opened=await manager.open({profileId:id,profileVersion:1,requestId:id,profile:{...profile,id}});
  assert.equal(opened.status,'authenticating');
  return {connectionId:opened.connectionId};
 };
 const native=await open('native'),wsl=await open('wsl');
 const expectedStops=[];
 for(const [ref,term,file,pid] of [[native,terminals[0],process.execPath,4101],[wsl,terminals[1],'fixture-wsl-master',4102]]){
  assert.equal((await manager.close(ref)).closed,false);
  assert.equal((await manager.close(ref)).closed,false);
  assert.deepEqual(stops,expectedStops,'No stop before the output pipe connects');
  term.pipeReady(pid);
  expectedStops.push({file,pid});
  assert.equal((await manager.state(ref)).closed,true);
  assert.deepEqual(stops,expectedStops,'Only the selected process was stopped, once');
  if(ref===native)assert.equal(manager.authRead(wsl).state.status,'authenticating');
 }
 const neverStarted=await open('never-started');
 assert.equal((await manager.close(neverStarted)).closed,false);
 terminals[2]._agent.exitCode=2;
 terminals[2].emit('exit',{exitCode:2});
 assert.equal((await manager.state(neverStarted)).closed,true);
 await manager.closeAll();
 assert.deepEqual(stops,expectedStops,'A failed launch has no child to terminate');
});

test('slave command fixes false proxy first, batch mode, no config and exact master socket',()=>{
 const p=multiplexProfile(profile),argv=multiplexArgs(p,'/tmp/private/master.sock',{tty:true});assert.deepEqual(argv.slice(0,5),['/usr/bin/ssh','-o','ProxyCommand=/bin/false','-F','/dev/null']);assert(argv.includes('BatchMode=yes'));assert(argv.includes('ControlMaster=no'));assert(argv.includes('-tt'));assert.equal(argv[argv.indexOf('-S')+1],'/tmp/private/master.sock');assert(!argv.includes('-i'));assert(!argv.includes('-J'));assert(!argv.some(v=>v.includes('StrictHostKeyChecking=no')));
 assert.throws(()=>multiplexProfile({...profile,via:['old-hop']}),/requires_review/);assert.throws(()=>multiplexProfile({...profile,proxy_jump:['hop;bad']}),/requires_review/);assert.throws(()=>multiplexProfile({...profile,host:'-oProxyCommand=evil'}),/requires_review/);
});
test('fencing an abandoned start requires the observed replacement to still own the same connection',async t=>{
 const f=fixture(t),c=await f.ready(),ref={connectionId:c.connectionId};
 const live=await f.manager.openService({...ref,requestId:'existing',bootstrap:{fixture:true}});
 await assert.rejects(f.manager.cancelServiceStart({...ref,requestId:'existing',supersededBy:'stale'}),/service_changed/);
 await assert.rejects(f.manager.cancelServiceStart({...ref,requestId:'existing',supersededBy:'existing'}),/service_changed/);
 const receipt=await f.manager.cancelServiceStart({...ref,requestId:'abandoned',supersededBy:'existing'});
 assert.equal(receipt.cancelledAttemptId,'abandoned');
 assert.equal(receipt.attemptId,'existing');
 assert.equal(receipt.serviceId,live.serviceId);
 assert.equal(receipt.serviceActive,true);
 assert.equal((await f.manager.serviceState(ref)).status,'connected');
 await assert.rejects(f.manager.openService({...ref,requestId:'abandoned',bootstrap:{fixture:true}}),/service_start_cancelled/);
});
test('alive authentication PTY is private, explicit proof gates all slave channels, and confirmation clears auth bytes',async t=>{
 const f=fixture(t),c=await f.open(),ref={connectionId:c.connectionId};assert.equal(c.authentication,'pending');assert.equal(f.sessions.size,0);assert(f.manager.authRead(ref).output.includes('Password:'));assert(!JSON.stringify(f.manager.list()).includes('Password:'));
 await assert.rejects(f.manager.openShell({...ref,requestId:'before'}),/unconfirmed/);f.broken(true);await assert.rejects(f.manager.confirm(ref),/master_unavailable/);f.broken(false);f.manager.authInput({...ref,requestId:'pass',data:'SENSITIVE\r'});assert.equal(f.manager.authInput({...ref,requestId:'pass',data:'SENSITIVE\r'}).duplicate,true);assert.throws(()=>f.manager.authInput({...ref,requestId:'pass',data:'changed\r'}),/request_changed/);const ready=await f.manager.confirm(ref);assert.equal(ready.status,'authenticated');assert.equal(ready.authentication,'verified');assert.equal(f.manager.authRead(ref).output,'');assert.throws(()=>f.manager.authInput({...ref,requestId:'post',data:'x'}),/not_pending/);assert(!JSON.stringify(ready).includes('SENSITIVE'));
});
test('shell close, service STOP and service unknown never kill the independent master or other channel',async t=>{
 const f=fixture(t),c=await f.ready(),ref={connectionId:c.connectionId},shell=await f.manager.openShell({...ref,requestId:'shell'}),service=await f.manager.openService({...ref,profileId:profile.id,profileVersion:1,requestId:'service',bootstrap:{fixture:true}});assert.equal(f.processes.length,3);assert.equal(f.sessions.size,1);assert.equal(service.status,'connected');assert(!Object.hasOwn(service,'sessionId'));assert(!Object.hasOwn(service,'ownerEpoch'));assert(!Object.hasOwn(service,'terminalAccess'));
 const visible=f.sessions.get(shell.id);visible.close({actor:'human',ownerEpoch:shell.ownerEpoch});assert.equal(f.processes[1].killed,true);assert.equal((await f.manager.serviceState(ref)).serviceActive,true);assert.equal(f.processes[0].killed,false);assert.equal(f.processes[2].killed,false);await f.manager.closeService({...ref,serviceId:service.serviceId});assert.equal(f.processes[2].killed,true);assert.equal(f.processes[0].killed,false);assert.equal((await f.manager.state(ref)).authentication,'verified');
 const shell2=await f.manager.openShell({...ref,requestId:'second-shell'}),service2=await f.manager.openService({...ref,requestId:'second-service',bootstrap:{fixture:true}});f.unknownStop();await assert.rejects(f.manager.closeService({...ref,serviceId:service2.serviceId}),/stop_unknown/);assert.equal(f.sessions.get(shell2.id).state().alive,true);assert.equal(f.processes[0].killed,false);await assert.rejects(f.manager.openService({...ref,requestId:'third-service',bootstrap:{fixture:true}}),/service_active/);
});
test('master proof loss disables children without a reconnect or a second authentication',async t=>{
 const f=fixture(t),c=await f.ready(),ref={connectionId:c.connectionId};await f.manager.openShell({...ref,requestId:'one'});f.broken(true);const state=await f.manager.state(ref);assert.equal(state.status,'unavailable');assert.equal(state.authentication,'lost');assert.equal(f.processes[1].killed,true);await assert.rejects(f.manager.openShell({...ref,requestId:'two'}),/unconfirmed/);assert.equal(f.calls.filter(v=>v==='allocate').length,1);assert.equal(f.processes.length,2);
});
test('WSL directory commands get their own execution deadline and report timeout or refusal separately',async t=>{
 const f=fixture(t),c=await f.ready(),ref={connectionId:c.connectionId,profileId:profile.id,profileVersion:1};
 const budgets=[];
 let timedOut=true;
 f.host.workspace=createMultiplexHost({platform:'win32',async run(_file,args,{timeout,workspaceCommand,limit}){
  assert.deepEqual(args.slice(0,3),['--distribution',profile.distribution,'--exec']);
  budgets.push([timeout,limit]);
  if(timedOut)throw new TerminalFault(workspaceCommand?'ssh_command_timeout':'ssh_control_timeout');
  return {code:255,stderr:'exec request failed on channel 0'};
 }}).workspace;
 await assert.rejects(f.manager.workspace({...ref,mode:'preview'}),{code:'ssh_workspace_timeout'});
 await assert.rejects(f.manager.runWorkspaceCommand({...ref,mode:'read',root:'/workspace',cwd:'/workspace',args:['pwd'],
  identity:{account:'fixture',uid:1000,hostname:'fixture-host',machineId:'fixture-machine'}}),{code:'ssh_command_timeout'});
 timedOut=false;
 await assert.rejects(f.manager.workspace({...ref,mode:'preview'}),{code:'ssh_exec_unavailable'});
 assert.deepEqual(budgets,[[30000,32768],[30000,1024*1024],[30000,32768]]);
 assert.equal(f.manager.list().connections[0].status,'authenticated');
});
test('confirmation completing after explicit connection close cannot revive authenticated state',async t=>{
 const f=fixture(t),c=await f.open(),ref={connectionId:c.connectionId};let release;f.gate(new Promise(r=>{release=r;}));const pending=f.manager.confirm(ref);await f.manager.close(ref);release();await assert.rejects(pending,/connection_changed/);assert.equal((await f.manager.state(ref)).status,'closed');assert.equal(f.processes.length,1);
});
test('environment-only broker transaction holds exact connection and adopts version without reopening SSH',async t=>{
 const f=fixture(t),c=await f.ready(),ref={connectionId:c.connectionId},next={...profile,version:2,serviceEnvironment:{python:'python3.9'}};const lock=f.manager.prepareProfileUpdate({token:randomUUID(),profileId:profile.id,previousVersion:1,next});assert.deepEqual(lock.connectionIds,[c.connectionId]);await assert.rejects(f.manager.openShell({...ref,requestId:'locked'}),/service_active/);await assert.rejects(f.manager.openService({...ref,requestId:'locked-service',bootstrap:{}}),/service_active/);assert.equal(f.processes.length,1);assert.deepEqual(f.manager.commitProfileUpdate({token:lock.token,profile:next}),{connectionIds:[c.connectionId]});assert.equal((await f.manager.state(ref)).profileVersion,2);assert.equal(f.processes.length,1);await f.manager.openShell({...ref,requestId:'after'});assert.equal(f.processes.length,2);
 assert.throws(()=>f.manager.prepareProfileUpdate({token:randomUUID(),profileId:profile.id,previousVersion:2,next:{...next,version:3,host:'other.invalid'}}),/service_active/);
});
test('close invalidates a prepared environment update rather than adopting into a different connection',async t=>{
 const f=fixture(t),c=await f.ready(),next={...profile,version:2,serviceEnvironment:{python:'python3.9'}},lock=f.manager.prepareProfileUpdate({token:randomUUID(),profileId:profile.id,previousVersion:1,next});await f.manager.close({connectionId:c.connectionId});assert.throws(()=>f.manager.commitProfileUpdate({token:lock.token,profile:next}),/connection_changed/);f.manager.abortProfileUpdate({token:lock.token});
});
test('native OpenSSH keeps Windows keys and host verification and allocates without WSL',async()=>{
 const host=createMultiplexHost({platform:'win32',run:()=>assert.fail('native allocation must not invoke WSL')});
 const client='C:\\Windows\\System32\\OpenSSH\\ssh.exe',identity='C:\\test user\\existing key';
 for(const mode of ['key','interactive']){
  const launch=await host.allocate({...profile,mode,ssh_client:client,identity_file:identity,distribution:undefined});
  assert.equal(launch.native,true);assert.equal(launch.file,client);assert.equal(launch.args[launch.args.indexOf('-i')+1],identity);
  assert(launch.args.includes('StrictHostKeyChecking='+(mode==='key'?'yes':'ask')));assert(launch.args.includes('BatchMode='+(mode==='key'?'yes':'no')));
  assert.equal(launch.args.some(value=>value==='PreferredAuthentications=keyboard-interactive,password,publickey,gssapi-with-mic,hostbased'),mode==='interactive');
  assert(launch.args.includes('PermitLocalCommand=no'));assert(launch.args.includes('ClearAllForwardings=yes'));
 }
 const mounted=await host.allocate({...profile,ssh_client:'/mnt/c/Windows/System32/OpenSSH/ssh.exe',identity_file:'/mnt/c/test/key'});assert.equal(mounted.args[mounted.args.indexOf('-i')+1],'C:\\test\\key');
 await assert.rejects(host.allocate({...profile,ssh_client:client,identity_file:'/home/test/key'}),/native_key_path_required/);
 await assert.rejects(host.allocate({...profile,ssh_client:'C:\\test\\unsupported.exe',identity_file:''}),/multiplex_unsupported/);
});


test('authenticated broker HTTP exposes only human auth ports and public shell inventory, never the private service slave',async t=>{
 const f=fixture(t),controlToken='a'.repeat(64),broker=await startBroker({controlToken,instanceId:randomUUID(),runtimeRoot:process.cwd(),dependencyRoot:process.cwd()},{pty:f.pty,multiplexHost:f.host,connectionSessionFactory:f.factory});t.after(()=>broker.close());
 const request=async(route,body,extra={})=>{const response=await fetch(broker.ready.origin+route,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+controlToken,...body===undefined?{}:{'Content-Type':'application/json'},...extra},...body===undefined?{}:{body:JSON.stringify(body)}});return {status:response.status,data:await response.json()};};
 assert.equal((await request('/connections',undefined,{Authorization:'Bearer '+ 'b'.repeat(64)})).status,403);assert.equal((await request('/connections',undefined,{Origin:'http://untrusted.invalid'})).status,403);
 const pending=(await request('/connections/open',{profileId:profile.id,profileVersion:1,requestId:'broker-login',profile})).data,base='/connections/'+pending.connectionId;await new Promise(r=>setImmediate(r));assert.equal((await request('/sessions')).data.sessions.length,0);assert(!JSON.stringify((await request('/connections')).data).includes('Password:'));assert((await request(base+'/auth/read',{})).data.output.includes('Password:'));assert.equal((await request(base+'/confirm',{connectionId:pending.connectionId})).status,400);assert.equal((await request(base+'/confirm',{})).data.authentication,'verified');assert.equal((await request(base+'/auth/read',{})).data.output,'');const shell=(await request(base+'/shell/open',{requestId:'broker-shell'})).data;assert.equal(shell.connectionId,pending.connectionId);
 const service=(await request(base+'/service/start',{profileId:profile.id,profileVersion:1,requestId:'broker-service',bootstrap:{fixture:true}})).data;assert.equal(service.status,'connected');assert.equal((await request('/sessions')).data.sessions.length,1);assert.equal((await request(base+'/service/stop',{serviceId:service.serviceId})).data.serviceActive,false);assert.equal((await request(base+'/state')).data.authentication,'verified');assert.equal((await request(base+'/close',{})).data.closed,true);
});

test('the real broker gives each conversation a confirmed private PTY and keeps login and service channels separate',async t=>{
 const f=fixture(t),controlToken='a'.repeat(64);
 const broker=await startBroker({controlToken,instanceId:randomUUID(),runtimeRoot:process.cwd(),dependencyRoot:process.cwd()},{pty:f.pty,multiplexHost:f.host,connectionSessionFactory:f.factory});
 t.after(()=>broker.close());
 async function request(route,body){
  const response=await fetch(broker.ready.origin+route,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+controlToken,
   ...body!==undefined?{'Content-Type':'application/json'}:{}},...body!==undefined?{body:JSON.stringify(body)}:{}});
  return {status:response.status,data:await response.json()};
 }
 const opened=(await request('/connections/open',{profileId:profile.id,profileVersion:1,requestId:'managed-login',profile})).data;
 const base='/connections/'+opened.connectionId,first={profileId:profile.id,profileVersion:1,leaseId:'first',scope:{provider:'codex',threadId:'chat-a'}},
  second={...first,leaseId:'second',scope:{provider:'codex',threadId:'chat-b'}};
 assert.equal((await request(base+'/managed-shell/open',first)).status,409);
 assert.equal((await request(base+'/confirm',{})).data.authentication,'verified');
 const visible=(await request(base+'/shell/open',{requestId:'human'})).data;
 const service=(await request(base+'/service/start',{profileId:profile.id,profileVersion:1,requestId:'service',bootstrap:{fixture:true}})).data;
 const [a,b]=await Promise.all([request(base+'/managed-shell/open',first),request(base+'/managed-shell/open',second)]);
 assert.deepEqual((await request(base+'/state')).data.managedShellUsage,{total:4,occupied:2});
 assert.equal(a.status,200);assert.equal(b.status,200);assert.notEqual(a.data.sessionId,b.data.sessionId);
 assert.deepEqual((await request(base+'/managed-shell/open',first)).data,a.data);
 assert.deepEqual((await request('/sessions')).data.sessions.map(s=>s.id),[visible.id]);
 assert.equal((await request('/sessions/'+a.data.sessionId+'/state')).status,404);
 assert.equal((await request(base+'/managed-shell/read',{...first,scope:second.scope})).status,403);
 const initial=(await request(base+'/managed-shell/read',first)).data;
 assert.deepEqual(initial.chunks,[]);
 assert.equal((await request(base+'/managed-shell/input',{...first,requestId:'typing',data:'fixture'})).data.accepted,true);
 assert.deepEqual((await request(base+'/managed-shell/close',first)).data,{leaseId:first.leaseId,closed:true});
 assert.deepEqual((await request(base+'/state')).data.managedShellUsage,{total:4,occupied:1});
 assert.equal((await request(base+'/managed-shell/open',first)).status,409);
 assert.equal((await request(base+'/managed-shell/state',second)).data.alive,true);
 assert.equal((await request(base+'/service/state')).data.channelKind,'private');
 assert.equal((await request(base+'/service/private-request',{serviceId:service.serviceId,requestId:'read',method:'GET',target:'/api/health',mcp:false})).data.data.fixture,true);
 assert.equal((await request(base+'/auth/read',{})).data.output,'');
 const aProcess=f.processes.find(p=>p.writes.includes('fixture'));
 assert.equal(aProcess.killed,true);assert.equal(f.processes[0].killed,false);assert.equal(f.processes[1].killed,false);
});


test('known preparation token is exact and idempotent, and abort fences a late prepare without adopting a profile',async t=>{
 const f=fixture(t),c=await f.ready(),token=randomUUID(),next={...profile,version:2,serviceEnvironment:{python:'python3.9'}},value={token,profileId:profile.id,previousVersion:1,next};const first=f.manager.prepareProfileUpdate(value);assert.deepEqual(f.manager.prepareProfileUpdate(value),first);assert.throws(()=>f.manager.prepareProfileUpdate({...value,next:{...next,serviceEnvironment:{python:'other'}}}),/request_changed/);f.manager.abortProfileUpdate({token});assert.deepEqual(f.manager.abortProfileUpdate({token}),{aborted:true});assert.throws(()=>f.manager.prepareProfileUpdate(value),/connection_changed/);assert.throws(()=>f.manager.commitProfileUpdate({token,profile:next}),/connection_changed/);const early=randomUUID();f.manager.abortProfileUpdate({token:early});assert.throws(()=>f.manager.prepareProfileUpdate({...value,token:early}),/connection_changed/);assert.equal((await f.manager.state({connectionId:c.connectionId})).profileVersion,1);assert.equal(f.processes.length,1);
});
test('lost prepare and abort receipts expire only their lock and never adopt or revive the old transaction',async t=>{
 const f=fixture(t,{leaseMs:60}),c=await f.ready(),ref={connectionId:c.connectionId},token=randomUUID(),next={...profile,version:2,serviceEnvironment:{python:'python3.9'}},value={token,profileId:profile.id,previousVersion:1,next};f.manager.prepareProfileUpdate(value);await assert.rejects(f.manager.openShell({...ref,requestId:'locked-before-expiry'}),/service_active/);await new Promise(resolve=>setTimeout(resolve,90));assert.equal((await f.manager.state(ref)).profileVersion,1);assert.throws(()=>f.manager.commitProfileUpdate({token,profile:next}),/connection_changed/);assert.throws(()=>f.manager.prepareProfileUpdate(value),/connection_changed/);await f.manager.openShell({...ref,requestId:'after-expiry'});assert.equal(f.calls.filter(x=>x==='allocate').length,1);
});
test('an acknowledged environment commit cannot be repeated or revived after exact connection close',async t=>{
 const f=fixture(t),c=await f.ready(),token=randomUUID(),next={...profile,version:2,serviceEnvironment:{python:'python3.9'}};f.manager.prepareProfileUpdate({token,profileId:profile.id,previousVersion:1,next});f.manager.commitProfileUpdate({token,profile:next});await f.manager.close({connectionId:c.connectionId});assert.throws(()=>f.manager.commitProfileUpdate({token,profile:next}),/connection_changed/);assert.equal((await f.manager.state({connectionId:c.connectionId})).profileVersion,2);assert.equal(f.processes.length,1);
});


test('unconfirmed close stays unavailable and read-only state can later prove the original master exited',async t=>{
 const f=fixture(t,{closeWaitMs:0}),c=await f.ready(),ref={connectionId:c.connectionId};f.closeFails(true);const result=await f.manager.close(ref);assert.equal(result.closed,false);assert.equal(result.status,'unavailable');assert.equal(result.error.code,'ssh_close_unconfirmed');assert.equal((await f.manager.state(ref)).closed,false);const actions=f.calls.filter(x=>x==='close').length;f.observedClosed(true);const observed=await f.manager.state(ref);assert.equal(observed.closed,true);assert.equal(observed.status,'closed');assert.equal(f.calls.filter(x=>x==='close').length,actions);assert.equal(f.calls.filter(x=>x==='allocate').length,1);
});
test('only another explicit close retries an unconfirmed owned close without opening SSH or replaying service work',async t=>{
 const f=fixture(t,{closeWaitMs:0}),c=await f.ready(),ref={connectionId:c.connectionId};f.closeFails(true);assert.equal((await f.manager.close(ref)).closed,false);await f.manager.state(ref);assert.equal(f.calls.filter(x=>x==='close').length,1);f.closeFails(false);assert.equal((await f.manager.close(ref)).closed,true);assert.equal(f.calls.filter(x=>x==='close').length,2);assert.equal(f.calls.filter(x=>x==='allocate').length,1);assert.equal(f.processes.length,1);
});
test('a pending owned PTY exit and a cleanup failure cannot initially claim successful connection closure',async t=>{
 const f=fixture(t,{closeWaitMs:0}),c=await f.ready(),ref={connectionId:c.connectionId};f.holdKill(true);assert.equal((await f.manager.close(ref)).closed,false);assert.equal((await f.manager.state(ref)).closed,false);f.processes[0].exit();assert.equal((await f.manager.state(ref)).closed,true);assert.equal(f.calls.filter(x=>x==='close').length,1);
 const g=fixture(t,{closeWaitMs:0}),other=await g.ready(),otherRef={connectionId:other.connectionId};g.cleanupFails(true);const failed=await g.manager.close(otherRef);assert.equal(failed.closed,false);assert.equal(failed.status,'unavailable');assert.equal(failed.error.code,'ssh_close_cleanup_unconfirmed');const count=g.calls.filter(x=>x==='cleanup').length;assert.equal((await g.manager.state(otherRef)).closed,true);assert.equal(g.calls.filter(x=>x==='cleanup').length,count);g.cleanupFails(false);assert.equal((await g.manager.close(otherRef)).closed,true);assert.equal(g.processes.length,1);
});

test('interactive login prefers password and MFA while preserving explicit key and jump arguments',()=>{
 for(const mode of ['key','interactive']){
  const argv=multiplexArgs(multiplexProfile({...profile,mode,proxy_jump:['jumper@jump.invalid:2222']}),'/tmp/fixture-socket',{master:true});
  assert(argv.includes('BatchMode='+(mode==='key'?'yes':'no')));assert(argv.includes('StrictHostKeyChecking='+(mode==='key'?'yes':'ask')));
  assert.equal(argv.some(value=>value==='PreferredAuthentications=keyboard-interactive,password,publickey,gssapi-with-mic,hostbased'),mode==='interactive');
  assert.equal(argv[argv.indexOf('-i')+1],profile.identity_file);assert.equal(argv[argv.indexOf('-J')+1],'jumper@jump.invalid:2222');
 }
});
