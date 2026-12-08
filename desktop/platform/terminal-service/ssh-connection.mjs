/** Human-authenticated OpenSSH master and independent, fail-closed slave channels. */
import path from 'node:path';
import {sharedShellService} from './shared-shell-service.mjs';
import {nativeSshPlan,openNativeSsh} from './native-ssh.mjs';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {openTerminalSession,drainOwnedConpty,terminateOwnedPty,terminalOutputChunks,TerminalFault,exact} from './session.mjs';
import {MANAGED_SSH_SHELL_CAPACITY,managedSshShells} from './managed-ssh-shells.mjs';
import {workspaceProbeCommand} from './workspace-probe.mjs';
import {workspaceCommand} from './workspace-command.mjs';
import {commandTimeoutMs,commandCaptureLimit,commandDisplayLimit} from './ssh-command-receipt.mjs';
import {upgradeInventoryCommand} from './upgrade-inventory-probe.mjs';

const fail=(code,status=409)=>{throw new TerminalFault(code,status);};
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const text=(value,max=4096)=>typeof value==='string'&&value.length<=max&&!/[\0\r\n]/.test(value);
export const sshLoginName=/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99})?$/;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const workspaceProbeTimeout=30000;
const helperPath=fileURLToPath(new URL('./ssh-multiplex-helper.py',import.meta.url));
const DEFAULT_ENV=()=>Object.fromEntries(['SystemRoot','WINDIR','ComSpec','ProgramData','PATH','PATHEXT','TEMP','TMP','USERPROFILE','HOME','USER','LOGNAME','LANG','LC_ALL','SSH_AUTH_SOCK'].filter(k=>typeof process.env[k]==='string').map(k=>[k,process.env[k]]));
function windowsToLinux(value){if(!/^[A-Za-z]:[\\/]/.test(value))fail('ssh_linux_client_namespace_required');return '/mnt/'+value[0].toLowerCase()+'/'+value.slice(3).replaceAll('\\','/');}

/** Transport fields only. Environment activation never enters the master argv. */
export function multiplexProfile(profile){
 if(!profile||profile.kind!=='ssh'||profile.import_review?.requires_review||profile.via?.length)fail('ssh_route_requires_review');
 if(profile.mode!==undefined&&!['interactive','key'].includes(profile.mode))fail('ssh_route_requires_review');
 const result={mode:profile.mode||'interactive',host:profile.host,username:profile.username,port:profile.port,ssh_client:profile.ssh_client,identity_file:profile.identity_file||'',proxy_jump:profile.proxy_jump||[]};
 if(!/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,254}$/.test(result.host||'')||!sshLoginName.test(result.username||'')||!Number.isInteger(result.port)||result.port<1||result.port>65535||!text(result.ssh_client)||!result.ssh_client||!text(result.identity_file)||!Array.isArray(result.proxy_jump)||result.proxy_jump.length>8||result.proxy_jump.some(v=>typeof v!=='string'||! /^[A-Za-z_][A-Za-z0-9_.-]{0,63}@(?:\[[0-9A-Fa-f:]+\]|[A-Za-z0-9][A-Za-z0-9.-]{0,255}):[0-9]{1,5}$/.test(v)||Number(v.slice(v.lastIndexOf(':')+1))<1||Number(v.slice(v.lastIndexOf(':')+1))>65535))fail('ssh_route_requires_review');
 return result;
}
export function multiplexArgs(profile,socket,{master=false,control,tty=false,command}={}){
 let args;if(master){
  args=['-F','/dev/null','-M','-N','-S',socket,'-o','ControlMaster=yes','-o','ControlPersist=no','-o','ForkAfterAuthentication=no','-o','SessionType=none','-o','RemoteCommand=none','-o',profile.mode==='key'?'StrictHostKeyChecking=yes':'StrictHostKeyChecking=ask','-o',profile.mode==='key'?'BatchMode=yes':'BatchMode=no','-o','ConnectionAttempts=1','-o','ConnectTimeout=15','-o','ForwardAgent=no','-o','ClearAllForwardings=yes','-o','PermitLocalCommand=no','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=2'];
  if(profile.mode!=='key')args.push('-o','PreferredAuthentications=keyboard-interactive,password,publickey,gssapi-with-mic,hostbased');
  if(profile.proxy_jump.length)args.push('-J',profile.proxy_jump.join(','));if(profile.identity_file)args.push('-i',profile.identity_file);if(profile.known_hosts_file)args.push('-o','UserKnownHostsFile='+profile.known_hosts_file,'-o','GlobalKnownHostsFile=/dev/null');
 }
 else{args=['-o','ProxyCommand=/bin/false','-F','/dev/null','-o','ControlMaster=no','-o','ControlPersist=no','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no','-o','ClearAllForwardings=yes','-o','PermitLocalCommand=no','-S',socket];args.push(...control?['-O',control]:[tty?'-tt':'-T']);}
 args.push('-l',profile.username,'-p',String(profile.port),profile.host);if(command!==undefined)args.push(command);return [profile.ssh_client,...args];
}
function execute(file,args,{timeout=10000,limit=262144,workspaceCommand=false}={}){
 return new Promise((resolve,reject)=>execFile(file,args,{windowsHide:true,encoding:'utf8',timeout,maxBuffer:limit,env:DEFAULT_ENV()},(error,stdout,stderr)=>{
  if(workspaceCommand&&error?.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')return reject(new TerminalFault('ssh_command_output_limit'));
  if(error?.killed)return reject(new TerminalFault(workspaceCommand?'ssh_command_timeout':'ssh_control_timeout'));
  if(error&&!Number.isInteger(error.code))return reject(new TerminalFault('ssh_control_unavailable'));
  resolve({code:error?.code??0,stdout,stderr});
 }));
}
// The wrapper reports the Linux process identity before exec; the control socket
// must later prove this exact process, client executable, argv and start time.
const MASTER_WRAPPER='import os,sys,json,base64; a=json.loads(sys.argv[2]); p=os.getpid(); s=open("/proc/self/stat").read().rsplit(")",1)[1].split()[19]; b=open("/proc/sys/kernel/random/boot_id").read().strip(); v={"pid":p,"start":s,"boot":b}; print("__STUDIO_MASTER_"+sys.argv[1]+"__:"+base64.b64encode(json.dumps(v,separators=(",",":")).encode()).decode()+"__STUDIO_MASTER_END_"+sys.argv[1]+"__",flush=True); os.execv(a[0],a)';
const startupLimit=4096;
const startupFraming=/\x1b\](?:0|2);[^\x00-\x1f\x7f]{0,512}(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[A-Za-z]|[\r\n]/g;
const masterHeader=/__STUDIO_MASTER_([a-f0-9]{48})__:/;
const startupText=value=>value.replace(startupFraming,'');
function startupOffset(value,offset){
 for(const match of value.matchAll(startupFraming)){
  if(match.index>=offset)break;
  offset+=match[0].length;
 }
 return offset;
}

/** Local helper output contains proof only; never authentication bytes. */
export function createMultiplexHost({platform=process.platform,cwd=process.cwd(),env=process.env,run=execute,knownHostsFile}={}){
 const localProfile=profile=>({...multiplexProfile(profile),...knownHostsFile?{known_hosts_file:knownHostsFile}:{}});
 function transport(profile){
  const linux=profile.ssh_client.startsWith('/')&&!profile.ssh_client.startsWith('/mnt/')&&!profile.ssh_client.toLowerCase().endsWith('.exe');
  if(platform==='win32'&&!linux)return {native:true,file:/^\/mnt\/[a-z]\//i.test(profile.ssh_client)?profile.ssh_client[5].toUpperCase()+':\\'+profile.ssh_client.slice(7).replaceAll('/','\\'):profile.ssh_client};
  if(!linux||profile.identity_file&&(!profile.identity_file.startsWith('/')||profile.identity_file.startsWith('/mnt/')))fail('ssh_linux_client_namespace_required');
  if(platform==='win32'){
   if(!text(profile.distribution,200)||!profile.distribution)fail('ssh_linux_client_namespace_required');
   return {file:path.win32.join(env.SystemRoot||env.WINDIR||'C:\\Windows','System32','wsl.exe'),prefix:['--distribution',profile.distribution,'--exec'],helper:windowsToLinux(helperPath)};
  }
  return {file:'/usr/bin/python3',prefix:[],helper:helperPath};
 }
 function python(profile,args){const t=transport(profile);if(t.native)fail('ssh_multiplex_unsupported');return t.prefix.length?{file:t.file,args:[...t.prefix,'/usr/bin/python3',...args],cwd,env:DEFAULT_ENV()}:{file:t.file,args,cwd,env:DEFAULT_ENV()};}
 async function helper(operation,profile,value={}){
  const launch=python(profile,['-I',transport(profile).helper,operation,JSON.stringify({profile:localProfile(profile),...value})]);
  // The first WSL process may also have to boot its distribution.
  const timeout=operation==='allocate'?30000:operation==='prove'?15000:10000;
  const result=await run(launch.file,launch.args,{timeout});let decoded;try{decoded=JSON.parse(result.stdout);}catch{fail('ssh_control_unavailable');}
  if(!decoded?.ok||result.code!==0)fail(/^ssh_[a-z_]+$/.test(decoded?.code||'')?decoded.code:'ssh_control_unavailable');return decoded.value;
 }
 return {
   async allocate(profile){const t=transport(profile);if(t.native)return nativeSshPlan(localProfile(profile),{cwd,env:DEFAULT_ENV(),knownHostsFile});return helper('allocate',profile);},
  check:(profile,proof,master)=>helper('check',profile,{proof,master}),
  ready:(profile,proof,master)=>helper('ready',profile,{proof,master}),
  prove:(profile,proof,master)=>helper('prove',profile,{proof,master}),
  close:(profile,proof,master)=>helper('close',profile,{proof,master}),
  observeClosed:(profile,proof,master)=>helper('closed',profile,{proof,master}),
  cleanup:(profile,proof)=>helper('cleanup',profile,{proof}),
  async workspace(profile,proof,command,{timeout=commandTimeoutMs,workspaceCommand=false}={}){
   const argv=multiplexArgs(multiplexProfile(profile),proof.socket,{command}),t=transport(profile);
   const options={timeout,limit:workspaceCommand?commandCaptureLimit:32768,...workspaceCommand?{workspaceCommand:true}:{}};
   const result=await (t.prefix.length?run(t.file,[...t.prefix,...argv],options):run(argv[0],argv.slice(1),options));
   if(result.code!==0&&/exec request (?:failed|refused)|exec request[^\r\n]*(?:denied|not allowed)/i.test(result.stderr))fail('ssh_exec_unavailable');
   if(result.code!==0&&/session (?:open|request) (?:failed|refused)|administratively prohibited/i.test(result.stderr))fail('ssh_channel_refused');
   if(result.code!==0)fail(workspaceCommand?'ssh_command_channel_exit':'ssh_workspace_unconfirmed');
   return result.stdout;
  },
  masterLaunch:(profile,proof,nonce)=>python(profile,['-I','-u','-c',MASTER_WRAPPER,nonce,JSON.stringify(multiplexArgs(localProfile(profile),proof.socket,{master:true}))]),
  slaveLaunch(profile,proof,command){const argv=multiplexArgs(multiplexProfile(profile),proof.socket,{tty:true,command}),t=transport(profile);return t.prefix.length?{file:t.file,args:[...t.prefix,...argv],cwd,env:DEFAULT_ENV()}:{file:argv[0],args:argv.slice(1),cwd,env:DEFAULT_ENV()};}
 };
}

export function createSshConnections({pty,sessions,shellOpenings={count:0},now=Date.now,host=createMultiplexHost(),serviceTimeouts,sessionFactory=openTerminalSession,profileUpdateLeaseMs=30000,closeWaitMs=2000,commandTimeout=commandTimeoutMs}={}){
 if(!Number.isInteger(closeWaitMs)||closeWaitMs<0||closeWaitMs>2000)fail('invalid_request',400);
 if(!Number.isInteger(profileUpdateLeaseMs)||profileUpdateLeaseMs<1||profileUpdateLeaseMs>60000)fail('invalid_request',400);
 const records=new Map(),opens=new Map(),profileUpdates=new Map();let closing=false;
 function ref(value,extra=[]){exact(value,['connectionId','profileId','profileVersion',...extra],['connectionId',...extra.filter(k=>!['cursor','maxBytes'].includes(k))]);const r=records.get(value.connectionId);if(!r)fail('ssh_connection_not_found',404);if(value.profileId!==undefined&&(value.profileId!==r.profile.id||value.profileVersion!==r.profile.version)||value.profileVersion!==undefined&&value.profileId===undefined)fail('ssh_connection_changed');return r;}
 function view(r){const terminals=[...r.shells].filter(id=>sessions.get(id)?.state().alive&&!sessions.get(id)?.state().closed),service=r.service?.shared?.view()||r.service?.session?.serviceState();return {schemaVersion:2,connectionId:r.id,loginRequestId:r.loginRequestId,profileId:r.profile.id,profileVersion:r.profile.version,status:r.status,authentication:r.authentication,capabilities:{multiplex:r.status==='authenticated',...r.native&&r.status==='authenticating'?{manualHandoff:true}:{}},terminalSessionIds:terminals,serviceIds:service?.serviceActive&&service.serviceId?[service.serviceId]:[],revision:r.revision,...r.status==='unavailable'&&r.bytes>0?{retainedAuthOutput:true}:{},...r.closeRequested?{closed:r.closeProof===true}:{},...r.error?{error:{code:r.error}}:{}};}
 function lost(r,code='ssh_master_unavailable'){
  if(r.status==='closed'||r.status==='unavailable')return;
  const keepAuthOutput=r.status==='authenticating'&&['ssh_master_unavailable','ssh_remote_terminal_unavailable'].includes(code);
  if(r.profileUpdate){profileUpdates.get(r.profileUpdate)?.invalid?.();r.profileUpdate=null;}
  r.generation++;r.status='unavailable';r.authentication='lost';r.error=code;r.revision++;r.inputRequests.clear();
  if(!keepAuthOutput){r.ring=[];r.bytes=0;}
  for(const id of r.shells)sessions.get(id)?.dispose();r.service?.session?.dispose();r.managedShells?.closeAll();
 }
 const controlTimedOut=error=>error?.code==='ssh_control_timeout';
 async function checkTransport(r){
  if(r.transportCheck?.generation===r.generation)return r.transportCheck.promise;
  const check={generation:r.generation,promise:r.native?r.native.check():host.check(r.profile,r.proof,r.master)};
  r.transportCheck=check;
  try{return await check.promise;}finally{if(r.transportCheck===check)r.transportCheck=null;}
 }
 async function verified(r,allowLocked=false){
  expireProfileUpdates();if(r.profileUpdate&&!allowLocked)fail('service_active',423);if(closing||r.status!=='authenticated'||r.authentication!=='verified')fail('ssh_authentication_unconfirmed');
  const generation=r.generation;
  try{await checkTransport(r);}catch(error){
   if(r.generation===generation&&r.status==='authenticated'&&!controlTimedOut(error))lost(r,error.code||'ssh_master_unavailable');
   throw error;
  }
  if(closing||r.generation!==generation||r.status!=='authenticated'||r.profileUpdate&&!allowLocked)fail('ssh_connection_changed');return r;
 }
 function append(r,data){if(r.status!=='authenticating'||typeof data!=='string')return;for(const part of terminalOutputChunks(data)){r.ring.push({sequence:++r.sequence,data:part});r.bytes+=Buffer.byteLength(part);while(r.bytes>65536){r.bytes-=Buffer.byteLength(r.ring.shift().data);}}}
 async function open(value){exact(value,['profileId','profileVersion','requestId','profile'],['profileId','profileVersion','requestId','profile']);if(!id(value.requestId)||!id(value.profileId)||!Number.isSafeInteger(value.profileVersion)||value.profileVersion<1||value.profile?.id!==value.profileId||value.profile.version!==value.profileVersion)fail('invalid_request',400);const signature=digest(value),previous=opens.get(value.requestId);if(previous){if(previous.signature!==signature)fail('request_changed');return previous.promise;}if(closing||records.size>=64||opens.size>=128||[...records.values()].filter(r=>['authenticating','authenticated'].includes(r.status)||r.status==='unavailable'&&r.alive&&!!r.terminal).length>=8)fail('ssh_connection_limit');
  const r={id:randomUUID(),profile:structuredClone(value.profile),loginRequestId:value.requestId,generation:1,status:'authenticating',authentication:'pending',revision:1,ring:[],bytes:0,sequence:0,shells:new Set(),shellRequests:new Map(),inputRequests:new Map(),cancelled:new Set(),alive:true};records.set(r.id,r);
  const promise=(async()=>{try{multiplexProfile(r.profile);r.proof=await host.allocate(r.profile);if(closing||r.status!=='authenticating'){if(!r.proof.native)await host.cleanup(r.profile,r.proof).catch(()=>{});fail('ssh_connection_changed');}
    if(r.proof.native){
     r.native=await openNativeSsh({pty,plan:r.proof,assertCurrent:()=>{if(closing||r.status!=='authenticating')fail('ssh_connection_changed');},onPrivate:data=>append(r,data),onLost:code=>{if(!r.closeRequested&&r.status!=='unavailable')lost(r,code);}});
     r.terminal=r.native;
     r.exit=new Promise(resolve=>r.native.onExit(()=>{r.alive=false;resolve();}));
     if(closing||r.closeRequested){r.native.kill();fail('ssh_connection_changed');}
     return view(r);
    }
    const nonce=randomBytes(24).toString('hex'),prefix='__STUDIO_MASTER_'+nonce+'__:',suffix='__STUDIO_MASTER_END_'+nonce+'__';let initial='',marker=false,markerTail='';const launch=host.masterLaunch(r.profile,r.proof,nonce);r.terminal=pty.spawn(launch.file,launch.args,{name:'xterm-256color',cols:500,rows:30,cwd:launch.cwd,env:launch.env??DEFAULT_ENV(),...process.platform==='win32'?{useConptyDll:true}:{}});
    function appendAfterMarker(data){
     const observed=markerTail+data;
     if(masterHeader.test(startupText(observed)))return lost(r,'ssh_master_identity_changed');
     markerTail=observed.slice(-startupLimit);
     return append(r,data);
    }
    r.terminal.onData(data=>{
     if(!['authenticating','authenticated'].includes(r.status))return;
     if(marker)return appendAfterMarker(data);
     initial+=data;
     // ConPTY inserts physical CRLFs when the auth viewport resizes, even in
     // this local wrapper's marker. Check only the bounded prelude. OpenSSH may
     // already have written its banner or a complete prompt in the same chunk.
     const prelude=initial.slice(0,startupLimit),compact=startupText(prelude),start=compact.indexOf(prefix),end=start<0?-1:compact.indexOf(suffix,start+prefix.length),foreign=masterHeader.exec(compact);
     if(foreign&&foreign[1]!==nonce)return lost(r,'ssh_master_identity_changed');
     if(start<0||end<0){if(initial.length>startupLimit)lost(r,'ssh_master_identity_changed');return;}
     if(compact.indexOf('__STUDIO_MASTER_',start+prefix.length)!==end)return lost(r,'ssh_master_identity_changed');
     try{const encoded=compact.slice(start+prefix.length,end);if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)||Buffer.from(encoded,'base64').toString('base64')!==encoded)throw Error();r.master=JSON.parse(Buffer.from(encoded,'base64').toString());if(!Number.isSafeInteger(r.master.pid)||r.master.pid<1||typeof r.master.start!=='string'||! /^[0-9]+$/.test(r.master.start)||! /^[a-f0-9-]{36}$/.test(r.master.boot))throw Error();}catch{return lost(r,'ssh_master_identity_changed');}
     const offset=startupOffset(prelude,end+suffix.length),output=initial.slice(offset).replace(/^\r?\n/,'');
     marker=true;initial='';appendAfterMarker(output);
    });
    r.exit=new Promise(resolve=>{r.resolveExit=resolve;});r.terminal.onExit(()=>{if(process.platform==='win32')drainOwnedConpty(r.terminal);r.alive=false;r.resolveExit();if(r.closeRequested)r.revision++;else if(r.status!=='closed')lost(r,'ssh_master_unavailable');});return view(r);
   }catch(error){if(r.status==='closed')return view(r);r.status=['ssh_route_requires_review'].includes(error.code)?'requires_review':['ssh_multiplex_unsupported','ssh_linux_client_namespace_required','ssh_native_key_path_required'].includes(error.code)?'unsupported':'unavailable';r.authentication='not_observed';r.error=error.code||'ssh_control_unavailable';r.revision++;return view(r);}})();opens.set(value.requestId,{signature,promise});return promise;
 }
 async function state(value){const r=ref(value);if(r.closeRequested&&!r.closeProof)await observeClose(r);if(r.status==='authenticated')try{await verified(r,true);}catch(error){if(r.status==='authenticated'&&controlTimedOut(error))throw error;}return {...view(r),managedShellUsage:{total:MANAGED_SSH_SHELL_CAPACITY,occupied:r.managedShells?.occupied()??0}};}
 async function confirm(value){const r=ref(value);if(r.status==='authenticated')return state(value);if(r.status!=='authenticating'||!r.alive||!r.native&&!r.master)fail('ssh_authentication_unconfirmed');if(r.confirming)return r.confirming;const revision=r.revision;r.confirming=(async()=>{const proof=await checkTransport(r);if(closing||r.closeRequested||r.status!=='authenticating'||r.revision!==revision||!r.alive)fail('ssh_connection_changed');if(!r.native)r.proof={...r.proof,...proof};r.status='authenticated';r.authentication='verified';r.revision++;r.ring=[];r.bytes=0;r.inputRequests.clear();return view(r);})();try{return await r.confirming;}finally{r.confirming=null;}}
 const loginCodes=new Set(['ssh_connection_changed','ssh_authentication_unconfirmed','ssh_master_identity_changed','ssh_master_unavailable','ssh_control_identity_changed','ssh_control_unavailable','ssh_control_timeout','ssh_control_output_limit','ssh_channel_unavailable','ssh_client_unavailable','ssh_invalid_profile','ssh_route_requires_review','ssh_multiplex_unsupported','ssh_linux_client_namespace_required','ssh_native_key_path_required','ssh_remote_terminal_unavailable','terminal_unavailable','terminal_start_failed','terminal_session_limit','terminal_service_active']);
 loginCodes.add('ssh_windows_client_unavailable');
 loginCodes.add('terminal_runtime_path_too_long');
 const loginCode=error=>loginCodes.has(error?.code)?error.code:({session_limit:'terminal_session_limit',spawn_failed:'terminal_start_failed',service_active:'terminal_service_active'})[error?.code]||'terminal_unavailable';
 function loginView(r){const active=['authenticating','authenticated'].includes(r.status)&&!r.closeRequested,login=active?r.loginState||{status:'waiting_authentication'}:{status:'failed',code:r.closeRequested||r.status==='closed'?'ssh_connection_changed':loginCode({code:r.error})};return {connection:view(r),login:{...login}};}
 // Pure observation of the original transaction, including a late ACK outcome.
 // It never proves a master, creates a channel or repeats login completion.
 function loginStatus(value){exact(value,['connectionId','requestId']);const r=ref({connectionId:value.connectionId});if(!id(value.requestId))fail('invalid_request',400);if(value.requestId!==r.loginRequestId)fail('request_changed');return loginView(r);}
 // Human login completion observes only this existing local master. Until its
 // control socket is ready, no slave channel may be launched.
 async function completeLogin(value){
  exact(value,['connectionId','requestId','userConfirmed'],['connectionId','requestId']);
  const r=ref({connectionId:value.connectionId});
  if(!id(value.requestId)||value.userConfirmed!==undefined&&value.userConfirmed!==true)fail('invalid_request',400);
  if(value.requestId!==r.loginRequestId)fail('request_changed');
  // A failed original transaction can still be observed. Do not replace its
  // actual startup/master error with an identity error or restart SSH here.
  if(!closing&&!r.closeRequested&&!r.profileUpdate&&['unavailable','unsupported','requires_review'].includes(r.status))return loginView(r);
  const allowed=()=>!closing&&!r.closeRequested&&r.alive&&!r.profileUpdate&&['authenticating','authenticated'].includes(r.status);if(!allowed())fail('ssh_connection_changed');if(r.loginCompletion)return r.loginCompletion.promise;
  const generation=r.generation,profile=r.profile,record={};const fresh=()=>{if(records.get(r.id)!==r||r.loginCompletion!==record||r.generation!==generation||r.profile!==profile||!allowed())fail('ssh_connection_changed');};r.loginCompletion=record;
  record.promise=(async()=>{
   r.loginState={status:'checking',phase:'checking_authentication'};
   fresh();if(r.status==='authenticating'){
    if(!r.proof||!r.native&&!r.master){r.loginState={status:'waiting_authentication'};return loginView(r);}
    let observed;
    try{
     if(r.native)observed=value.userConfirmed?{ready:await r.native.confirmHandoff()}:r.native.ready();
     else{
      if(typeof host.ready!=='function')fail('ssh_control_unavailable');
      observed=await host.ready(r.profile,r.proof,r.master);
     }
    }catch(error){if(r.status==='unavailable'&&!r.closeRequested)return loginView(r);fresh();if(!controlTimedOut(error))lost(r,error.code||'ssh_control_unavailable');throw error;}
    if(r.status==='unavailable'&&!r.closeRequested)return loginView(r);
    fresh();
    if(observed?.ready===false){r.loginState={status:'waiting_authentication'};return loginView(r);}if(observed?.ready!==true)fail('ssh_control_unavailable');
    await confirm({connectionId:r.id});
   }else await verified(r);
   fresh();r.loginState={status:'complete'};return loginView(r);
  })();try{return await record.promise;}catch(error){if(r.loginCompletion===record)r.loginState={status:'failed',phase:r.loginState?.phase||'checking_authentication',code:loginCode(error)};throw error;}finally{if(r.loginCompletion===record)r.loginCompletion=null;}
 }
 function authRead(value){const r=ref({connectionId:value.connectionId,...value.profileId?{profileId:value.profileId,profileVersion:value.profileVersion}:{}});exact(value,['connectionId','profileId','profileVersion','cursor','maxBytes'],['connectionId']);const cursor=value.cursor??0,max=value.maxBytes??65536;if(!Number.isSafeInteger(cursor)||cursor<0||cursor>r.sequence||!Number.isInteger(max)||max<16384||max>65536)fail('invalid_cursor',400);const first=r.ring[0]?.sequence??r.sequence+1;let bytes=0,output='',end=Math.max(cursor,first-1);for(const part of r.ring){if(part.sequence<=cursor)continue;const size=Buffer.byteLength(part.data);if(bytes+size>max)break;output+=part.data;bytes+=size;end=part.sequence;}return {connectionId:r.id,output,cursor:end,dropped:cursor<first-1,state:view(r)};}
 function authInput(value){const r=ref(value,['requestId','data']);if(r.status!=='authenticating'||!r.alive||closing)fail('ssh_authentication_not_pending');if(!id(value.requestId)||typeof value.data!=='string'||!value.data||value.data.includes('\0')||Buffer.byteLength(value.data)>8192)fail('invalid_input',400);const hash=digest(value.data),prior=r.inputRequests.get(value.requestId);if(prior){if(prior!==hash)fail('request_changed');return {accepted:true,connectionId:r.id,requestId:value.requestId,duplicate:true};}if(r.inputRequests.size>=2048)fail('request_limit');r.terminal.write(value.data);r.inputRequests.set(value.requestId,hash);return {accepted:true,connectionId:r.id,requestId:value.requestId};}
 function authResize(value){const r=ref(value,['cols','rows']);if(r.status!=='authenticating'||!r.alive)fail('ssh_authentication_not_pending');if(!Number.isInteger(value.cols)||value.cols<10||value.cols>500||!Number.isInteger(value.rows)||value.rows<2||value.rows>300)fail('invalid_size',400);r.terminal.resize(value.cols,value.rows);return {connectionId:r.id,resized:true};}
 async function channelSession(r,options,command){
  const plan={kind:'ssh',mode:r.profile.mode||'interactive',name:options.privateServiceChannel?'Private SSH service':'SSH terminal'};
  const assertCurrent=()=>{if(closing||r.status!=='authenticated')fail('ssh_connection_changed');};
  if(!r.native)return sessionFactory({pty,...options,useConptyDll:process.platform==='win32',plan:{...plan,launch:host.slaveLaunch(r.profile,r.proof,command)},now,serviceTimeouts},assertCurrent);
  const channel=await r.native.openChannel(command);
  try{
   if(closing||r.status!=='authenticated')fail('ssh_connection_changed');
   return await sessionFactory({pty:{spawn:()=>channel},...options,plan:{...plan,launch:{file:r.proof.file,cwd:r.proof.cwd,args:[]}},now,serviceTimeouts},assertCurrent);
  }catch(error){channel.kill();throw error;}
 }
 async function openShell(value,{assertCurrent=()=>{}}={}){const r=ref(value,['requestId']),requestId=value.requestId;assertCurrent();if(!id(requestId))fail('invalid_request',400);if(r.shellRequests.has(requestId))return r.shellRequests.get(requestId);const promise=(async()=>{
   try{await verified(r);}catch(error){
    if(controlTimedOut(error)&&r.shellRequests.get(requestId)===promise)r.shellRequests.delete(requestId);
    throw error;
   }
   assertCurrent();
    if(shellOpenings.count+[...sessions.values()].filter(s=>s.state().alive&&!s.state().closed).length>=4){
     // No channel creation was dispatched. The same login can continue after
     // the user frees a slot. Keep the original receipt once dispatch begins.
     r.shellRequests.delete(requestId);fail('session_limit');
    }
   shellOpenings.count++;let session;
   try{
    session=await channelSession(r,{connectionId:r.id});assertCurrent();
    if(r.status!=='authenticated'||closing)fail('ssh_connection_changed');
    const shell=session.state();sessions.set(shell.id,session);r.shells.add(shell.id);r.revision++;return shell;
   }catch(error){session?.dispose();throw error;}finally{shellOpenings.count--;}
   })();r.shellRequests.set(requestId,promise);return promise;}
 function managedShell(value,operation){
  const {connectionId,profileId,profileVersion,...request}=value,r=ref({connectionId,...operation!=='close'?{profileId,profileVersion}:{}});
  r.managedShells??=managedSshShells({now,verified:()=>verified(r),createSession:()=>channelSession(r,{connectionId:r.id})});
  return r.managedShells[operation](request);
 }
 async function runWorkspace(r,{command,decode},{directoryProbe=false,migration=false}={}){
  const generation=r.generation;
  const check=()=>{if(closing||generation!==r.generation||r.closeRequested||r.status!=='authenticated'||r.profileUpdate)fail('ssh_connection_changed');};
  async function verifyWorkspace(){
   try{await verified(r);}catch(error){
    if(!directoryProbe||!controlTimedOut(error))throw error;
    // A timeout is inconclusive. Renew only the proof on the same connection.
    check();
    await verified(r);
   }
   check();
  }
  const timeout=migration?180000:directoryProbe?workspaceProbeTimeout:commandTimeout;
  try{await verifyWorkspace();}
  catch(error){
   if(!directoryProbe&&controlTimedOut(error))fail('ssh_command_preflight_timeout');
   throw error;
  }
  let output;
  if(r.native){
   const channel=await r.native.openChannel(command,{pty:false,check});
   output=await new Promise((resolve,reject)=>{
    const chunks=[];let bytes=0,done=false;
    const timer=setTimeout(()=>abort(directoryProbe?'ssh_workspace_timeout':'ssh_command_timeout'),timeout);
    function abort(code){if(done)return;done=true;clearTimeout(timer);reject(new TerminalFault(code,409));try{channel.kill();}catch{}}
    channel.onData(data=>{
     if(done)return;
     bytes+=Buffer.byteLength(data);
     if(bytes>(directoryProbe?32768:commandCaptureLimit))abort(directoryProbe?'ssh_workspace_unconfirmed':'ssh_command_output_limit');
     else chunks.push(data);
    });
    channel.onExit(event=>{if(done)return;clearTimeout(timer);if(event.exitCode!==0){abort(directoryProbe?'ssh_workspace_unconfirmed':'ssh_command_channel_exit');return;}done=true;resolve(chunks.join(''));});
   });
  }else{
   try{output=await host.workspace(r.profile,r.proof,command,{timeout,...directoryProbe?{}:{workspaceCommand:true}});}
   catch(error){if(directoryProbe&&controlTimedOut(error))fail('ssh_workspace_timeout',409);throw error;}
  }
  try{await verifyWorkspace();}
  catch(error){
   if(!directoryProbe&&controlTimedOut(error))fail('ssh_command_postcheck_timeout');
   throw error;
  }
  const result=decode(output);
  if(!directoryProbe&&Buffer.byteLength(result.output)>commandDisplayLimit){
   const bytes=Buffer.from(result.output),tail=8192,head=commandDisplayLimit-tail-64;
   result.output=bytes.subarray(0,head).toString('utf8')+'\n[output truncated]\n'+bytes.subarray(-tail).toString('utf8');
   result.output_truncated=true;
   result.output_bytes=bytes.length;
  }
  return result;
 }
 function workspace(value){
  exact(value,['connectionId','profileId','profileVersion','mode','directory','expected','expectedService','claimNamespace','migrationFingerprint','migrationRuntimeId','historyOffset'],['connectionId','profileId','profileVersion','mode']);
  const {connectionId,profileId,profileVersion,...options}=value;
  const record=ref({connectionId,profileId,profileVersion});
  return runWorkspace(record,workspaceProbeCommand(options,profileId,record.profile.serviceEnvironment?.python),{directoryProbe:true,migration:options.mode==='migrate'});
 }
 function jobInventory(value){
  exact(value,['connectionId','profileId','profileVersion','source'],['connectionId','profileId','profileVersion','source']);
  const {connectionId,profileId,profileVersion,source}=value;
  const record=ref({connectionId,profileId,profileVersion});
  return runWorkspace(record,upgradeInventoryCommand(source,record.profile.serviceEnvironment?.python),{directoryProbe:true});
 }
 function runWorkspaceCommand(value){
  exact(value,['connectionId','profileId','profileVersion','root','cwd','identity','mode','args']);
  const {connectionId,profileId,profileVersion,...options}=value;
  return runWorkspace(ref({connectionId,profileId,profileVersion}),workspaceCommand(options));
 }
 function serviceView(r){if(r.service?.shared)return {connectionId:r.id,profileId:r.profile.id,profileVersion:r.profile.version,attemptId:r.service.requestId,...r.service.shared.view()};const state=r.service?.session?.serviceState(),opening=r.service&&!r.service.started&&!r.service.failure;return {connectionId:r.id,profileId:r.profile.id,profileVersion:r.profile.version,status:r.service?.failure?'failed':opening?'connecting':state?.serviceStatus||'idle',serviceActive:!r.service?.failure&&(opening||state?.serviceActive===true)||false,...state?.serviceId?{serviceId:state.serviceId}:{},...r.service?{attemptId:r.service.requestId}:{},...Object.fromEntries(['service','servicePhase','progress','error'].filter(k=>state?.[k]!==undefined).map(k=>[k,state[k]])),...opening?{servicePhase:'preparing_local'}:{},...r.service?.failure?{servicePhase:'preparing_local',error:{code:r.service.failure,phase:'preparing_local'}}:{}};}
 async function openService(value){exact(value,['connectionId','profileId','profileVersion','requestId','bootstrap','terminalSessionId','terminalOwnerEpoch','terminalScope','interactiveService'],['connectionId','requestId','bootstrap']);if(value.interactiveService!==undefined&&(value.interactiveService!==true||value.terminalSessionId!==undefined))fail('invalid_request',400);const r=ref({connectionId:value.connectionId,...value.profileId?{profileId:value.profileId,profileVersion:value.profileVersion}:{}});expireProfileUpdates();if(r.profileUpdate)fail('service_active',423);if(!id(value.requestId))fail('invalid_request',400);if(r.cancelled.has(value.requestId))fail('service_start_cancelled');const signature=digest([value.bootstrap,value.interactiveService===true,value.terminalSessionId]);if(r.service){if(r.service.requestId===value.requestId){if(r.service.signature!==signature)fail('request_changed');return r.service.promise;}if(r.service.shared?r.service.shared.view().serviceActive:!r.service.failure&&(!r.service.started||r.service.session.serviceState().serviceActive))fail('service_active',423);if(!r.service.shared)r.service.session?.dispose();}const record={requestId:value.requestId,signature};r.service=record;r.revision++;
  if(value.terminalSessionId!==undefined){const session=sessions.get(value.terminalSessionId);if(!r.shells.has(value.terminalSessionId)||!session)fail('session_not_found');const authorization={ownerEpoch:value.terminalOwnerEpoch,scope:value.terminalScope};record.shared=sharedShellService({session,sessionId:value.terminalSessionId,bootstrap:value.bootstrap,requestId:value.requestId,authorization,assertCurrent:()=>{if(r.service!==record||r.status!=='authenticated'||closing)fail('service_changed');}});record.promise=(async()=>{await verified(r);await record.shared.start();return serviceView(r);})();return record.promise;}record.promise=(async()=>{try{await verified(r);if(r.service!==record||r.cancelled.has(value.requestId))fail('service_start_cancelled');const marker='__STUDIO_CHANNEL_READY_'+randomBytes(24).toString('hex')+'__';const session=record.session=await channelSession(r,{privateServiceChannel:true},value.interactiveService?undefined:"printf '%s\\n' '"+marker+"'; exec /bin/sh -i");if(r.service!==record||r.cancelled.has(value.requestId)){session.dispose();fail('service_start_cancelled');}
   if(value.interactiveService){
    // Interactive gateways may refuse an SSH exec command. This private slave
    // stays logged in with the verified master and carries successive requests.
    await session.waitShellReady(()=>{if(closing||r.service!==record||r.status!=='authenticated'||r.cancelled.has(value.requestId))fail('service_start_cancelled');});
   }else{
   const deadline=Date.now()+10000;let cursor=0,found=false,carry='';while(Date.now()<deadline){if(r.service!==record||r.status!=='authenticated'||r.cancelled.has(value.requestId)||closing){session.dispose();fail('service_start_cancelled');}const s=session.state();const read=session.read({actor:'human',ownerEpoch:s.ownerEpoch,cursor,maxBytes:65536});cursor=read.cursor;carry=(carry+read.chunks.map(c=>c.data).join('')).slice(-8192);if(/exec request failed|exec request[^\r\n]*(?:denied|not allowed)/i.test(carry))fail('exec_unavailable');if(/session open refused|administratively prohibited/i.test(carry))fail('channel_refused');if(!s.alive)fail('channel_refused');if(carry.replace(/\x1b\](?:0|2);[^\x00-\x1f\x7f]{0,512}\x07/g,'').replace(/\x1b\[[0-9;?]*[A-Za-z]/g,'').split(/\r?\n/).some(line=>line.replace(/ {1,500}$/,'')===marker)){found=true;break;}await wait(20);}if(!found){session.dispose();fail('ssh_channel_unavailable');}
   }
   record.started=true;try{await session.serviceStart({ownerEpoch:session.state().ownerEpoch,requestId:value.requestId,bootstrap:value.bootstrap});}catch(error){if(!session.serviceState().serviceId)throw error;}if(r.service!==record||r.status!=='authenticated'||closing)fail('ssh_connection_changed');return serviceView(r);
  }catch(error){
   if(r.service!==record||closing||r.cancelled.has(value.requestId)||record.started&&record.session?.serviceState().serviceId)throw error;
   const code=error?.code;
   if(code==='ssh_channel_unavailable')record.failure='channel_timeout';
   else if(code==='ssh_channel_refused')record.failure='channel_refused';
   else if(['exec_unavailable','channel_refused','terminal_busy','ssh_authentication_unconfirmed','ssh_master_identity_changed','ssh_master_unavailable','ssh_control_identity_changed','ssh_control_timeout','ssh_control_unavailable'].includes(code))record.failure=code;
   else record.failure='channel_start_failed';
   r.revision++;
   record.session?.dispose();
   return serviceView(r);
  }})();return record.promise;
 }
 async function serviceState(value){exact(value,['connectionId','serviceId','profileId','profileVersion'],['connectionId']);const r=ref({connectionId:value.connectionId,...value.profileId?{profileId:value.profileId,profileVersion:value.profileVersion}:{}});if(value.serviceId!==undefined&&value.serviceId!==serviceView(r).serviceId)fail('service_changed');if(r.status==='authenticated')try{await verified(r,true);}catch{}return {...serviceView(r),...r.service?{channelKind:r.service.shared?'borrowed':'private'}:{}};}
 async function serviceRequest(value){const r=ref({connectionId:value.connectionId});await verified(r);const record=r.service;if(record?.shared){const {connectionId,terminalOwnerEpoch,terminalScope,...request}=value;return record.shared.request(request,{ownerEpoch:terminalOwnerEpoch,scope:terminalScope});}if(!record?.session||record.session.serviceState().serviceId!==value.serviceId)fail('service_changed');const {connectionId,...request}=value,result=await record.session.serviceRequest(request);if(r.service!==record||r.status!=='authenticated')fail('service_changed');return result;}
 async function privateServiceRequest(value){
  const r=ref({connectionId:value.connectionId});await verified(r);
  const record=r.service;
  if(!record?.session||record.shared||record.session.serviceState().serviceId!==value.serviceId)fail('service_changed');
  const {connectionId,...request}=value,result=await record.session.serviceRequest(request);
  if(r.service!==record||r.status!=='authenticated')fail('service_changed');return result;
 }
 async function closeService(value){exact(value,['connectionId','serviceId']);const r=ref({connectionId:value.connectionId}),record=r.service;if(record?.shared){if(value.serviceId!==record.shared.view().serviceId)fail('service_changed');await record.shared.close();return serviceView(r);}if(!record?.session||record.session.serviceState().serviceId!==value.serviceId)fail('service_changed');await record.session.serviceStop({serviceId:value.serviceId});if(r.service!==record)fail('service_changed');const result=serviceView(r);if(!result.serviceActive){record.session.dispose();r.revision++;}return result;}
 async function cancelServiceStart(value){
  const {supersededBy,...request}=value,r=ref(request,['requestId']),record=r.service;
  if(!id(request.requestId))fail('invalid_request',400);
  if(supersededBy!==undefined){
   // Only fence the abandoned request while the observed replacement still owns the channel.
   if(!id(supersededBy)||supersededBy===request.requestId||record?.requestId!==supersededBy)fail('service_changed');
  }else if(r.profileUpdate){profileUpdates.get(r.profileUpdate)?.invalid?.();r.profileUpdate=null;}
  if(!r.cancelled.has(request.requestId)&&r.cancelled.size>=64)fail('request_limit',429);
  r.cancelled.add(request.requestId);
  if(record?.requestId===request.requestId){
   if(record.shared)await record.shared.cancel();
   else if(record.session){
    await record.session.serviceCancelStart({requestId:request.requestId});
    if(!record.session.serviceState().serviceActive)record.session.dispose();
   }else r.service=null;
   r.revision++;
  }
  return {...serviceView(r),cancelled:true,cancelledAttemptId:request.requestId};
 }
 async function observeClose(r){
  if(!r.closeRequested||r.closeProof||r.alive&&r.terminal)return r.closeProof===true;
  let proved=!r.terminal;try{if(r.native)proved=!r.alive&&r.native.transportClosed();else if(r.proof&&typeof host.observeClosed==='function')proved=(await host.observeClosed(r.profile,r.proof,r.master)).closed===true;else if(r.closeExitProven)proved=true;}catch{proved=false;}
  if(proved&&!r.closeProof){r.closeProof=true;r.status='closed';r.revision++;if(!r.cleanupPending)delete r.error;}return r.closeProof===true;
 }
 async function close(value){
  const r=ref(value);if(r.profileUpdate){profileUpdates.get(r.profileUpdate)?.invalid?.();r.profileUpdate=null;}if(r.closing)return r.closing;if(r.closeProof&&!r.cleanupPending)return {...view(r),closed:true,closedSessionIds:[...r.shells],closedServiceIds:r.closedServiceIds||[]};
  r.generation++;r.closeRequested=true;r.closeProof=false;r.status='unavailable';r.authentication=r.authentication==='verified'?'lost':r.authentication==='pending'?'not_observed':r.authentication;r.error='ssh_close_unconfirmed';r.revision++;r.ring=[];r.bytes=0;const closedSessionIds=[...r.shells],closedServiceIds=r.service?.session?.serviceState().serviceId?[r.service.session.serviceState().serviceId]:r.closedServiceIds||[];r.closedServiceIds=closedServiceIds;
  for(const id of r.shells){sessions.get(id)?.dispose();sessions.delete(id);}r.managedShells?.closeAll();r.service?.session?.dispose();
  const operation=(async()=>{
   try{if(r.master&&r.proof)r.closeExitProven=(await host.close(r.profile,r.proof,r.master))?.closed!==false;else if(!r.terminal)r.closeExitProven=true;}catch{r.closeExitProven=false;}
   try{if(r.alive&&r.terminal)terminateOwnedPty(r.terminal,process.platform==='win32');}catch{}if(r.exit)await Promise.race([r.exit,wait(closeWaitMs)]);
   await observeClose(r);if(r.closeProof&&r.proof&&!r.native){try{await host.cleanup(r.profile,r.proof);r.cleanupPending=false;delete r.error;}catch{r.cleanupPending=true;r.closeProof=false;r.status='unavailable';r.error='ssh_close_cleanup_unconfirmed';r.revision++;}}
   return {...view(r),closed:r.closeProof===true,closedSessionIds,closedServiceIds};
  })();r.closing=operation;try{return await operation;}finally{if(r.closing===operation)r.closing=null;}
 }
 // A broker lock orders environment-only adoption against new slave/service
 // starts. It never freezes independent human shell input or terminates a job.
 function profileBody(p){const {version,serviceEnvironment,...rest}=p;return rest;}
 function finishProfileUpdate(token,status){const record=profileUpdates.get(token);if(!record||record.status!=='prepared')return;clearTimeout(record.timer);for(const r of record.rows)if(r.profileUpdate===token)r.profileUpdate=null;record.status=status;record.valid=false;record.rows=[];record.snapshot=[];record.next=null;record.timer=null;}
 function expireProfileUpdates(){for(const [token,record]of profileUpdates)if(record.status==='prepared'&&now()>=record.expiresAt)finishProfileUpdate(token,'expired');}
 function prepareProfileUpdate(value){
  exact(value,['token','profileId','previousVersion','next']);if(!id(value.token)||value.next?.id!==value.profileId||!Number.isSafeInteger(value.previousVersion))fail('invalid_request');expireProfileUpdates();
  const signature=digest([value.profileId,value.previousVersion,value.next]),previous=profileUpdates.get(value.token);if(previous){if(previous.signature!==signature&&previous.signature!==null)fail('request_changed');if(previous.status!=='prepared')fail('ssh_connection_changed');return structuredClone(previous.result);}
  if(profileUpdates.size>=256)fail('request_limit',429);
  const rows=[...records.values()].filter(r=>r.profile.id===value.profileId&&!['closed','unsupported','requires_review'].includes(r.status));for(const r of rows){if(r.profile.version!==value.previousVersion||r.status!=='authenticated'||r.profileUpdate||r.service&&!r.service.session||r.service?.session?.serviceState().serviceActive||!equal(profileBody(r.profile),profileBody(value.next)))fail('service_active',423);}
  const token=value.token,snapshot=rows.map(r=>({id:r.id,revision:r.revision})),result={token,connectionIds:rows.map(r=>r.id)},record={rows,snapshot,next:structuredClone(value.next),signature,result,status:'prepared',expiresAt:now()+profileUpdateLeaseMs,valid:true,invalid(){finishProfileUpdate(token,'invalid');}};
  for(const r of rows)r.profileUpdate=token;profileUpdates.set(token,record);record.timer=setTimeout(()=>finishProfileUpdate(token,'expired'),profileUpdateLeaseMs);record.timer.unref?.();return structuredClone(result);
 }
 function abortProfileUpdate(value){exact(value,['token']);if(!id(value.token))fail('invalid_request');expireProfileUpdates();if(!profileUpdates.has(value.token)){if(profileUpdates.size>=256)fail('request_limit',429);profileUpdates.set(value.token,{signature:null,status:'aborted'});}else finishProfileUpdate(value.token,'aborted');return {aborted:true};}
 function commitProfileUpdate(value){
  exact(value,['token','profile']);expireProfileUpdates();const record=profileUpdates.get(value.token);if(!record||record.status!=='prepared'||!record.valid||!equal(record.next,value.profile)||record.snapshot.some(({id,revision})=>{const r=records.get(id);return !r||r.revision!==revision||r.profileUpdate!==value.token||r.status!=='authenticated'||r.service?.session?.serviceState().serviceActive;}))fail('ssh_connection_changed');
  const ids=record.rows.map(r=>r.id);for(const r of record.rows){r.managedShells?.closeAll();r.managedShells=null;r.profile=structuredClone(value.profile);r.generation++;r.revision++;}finishProfileUpdate(value.token,'committed');return {connectionIds:ids};
 }
 // Profile transactions call these only after saving an environment-only edit.
 function profileFacts(profileId){return [...records.values()].filter(r=>r.profile.id===profileId&&r.status!=='closed').map(r=>({connectionId:r.id,profileVersion:r.profile.version,revision:r.revision,status:r.status,serviceActive:!!(r.service?.shared?r.service.shared.view().serviceActive:r.service?.session?.serviceState().serviceActive),servicePending:!!r.service&&!r.service.shared&&!r.service.session}));}
 function updateProfile(value){exact(value,['connectionIds','previousVersion','profile'],['connectionIds','previousVersion','profile']);if(!Array.isArray(value.connectionIds))fail('invalid_request');const body=p=>{const {version,serviceEnvironment,...rest}=p;return rest;};const rows=value.connectionIds.map(id=>{const r=records.get(id);if(!r||r.profile.id!==value.profile.id||r.profile.version!==value.previousVersion||r.status!=='authenticated'||r.service?.session?.serviceState().serviceActive||r.service&&!r.service.session||!equal(body(r.profile),body(value.profile)))fail('ssh_connection_changed');return r;});for(const r of rows){r.profile=structuredClone(value.profile);r.generation++;r.revision++;}return {connectionIds:rows.map(r=>r.id)};}
 return {withShell(sessionId,fn){for(const r of records.values())if(r.service?.shared?.sessionId===sessionId)return r.service.shared.shell(fn);return fn();},open,list:()=>({connections:[...records.values()].map(view)}),state,confirm,completeLogin,loginStatus,authRead,authInput,authResize,openShell,managedShell,workspace,jobInventory,runWorkspaceCommand,openService,serviceState,serviceRequest,privateServiceRequest,closeService,cancelServiceStart,close,profileFacts,updateProfile,prepareProfileUpdate,commitProfileUpdate,abortProfileUpdate,async closeAll(){closing=true;for(const token of profileUpdates.keys())finishProfileUpdate(token,'closed');await Promise.allSettled([...records.values()].map(r=>close({connectionId:r.id})));}};
}
