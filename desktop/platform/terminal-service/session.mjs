/** In-memory PTY session. TTY bytes and input are never persisted or logged. */
import path from 'node:path';
import {checkedSshLocations} from './ssh-service-locations.mjs';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {deflateSync,gzipSync} from 'node:zlib';
import {deltaBundle} from './worker-delta.mjs';
import {decodeGzipResponse} from './response-codec.mjs';
import {isRunObservationRequest,runObservationRequestPrefix} from './run-observation-request.mjs';
import {serviceLaunch,validateServiceEnvironment} from './service-launch.mjs';
function validateUpdateReview({updateReview:proof,payload,transport,reuseOnly}){
 const fields=['source_runtime_id','source_root','source_port','target_runtime_id','fingerprint'];
 exact(proof,fields,fields);
 if(!transport||reuseOnly||!payload||proof.source_port!==payload.port||proof.target_runtime_id!==payload.expected_runtime_id||
    !/^[a-f0-9]{20}$/.test(proof.source_runtime_id)||!/^[a-f0-9]{20}$/.test(proof.target_runtime_id)||
    !/^[a-f0-9]{64}$/.test(proof.fingerprint)||typeof proof.source_root!=='string'||proof.source_root.length>4096||
    !proof.source_root.startsWith('/')||path.posix.normalize(proof.source_root)!==proof.source_root||
    /[\x00-\x1f\x7f]/.test(proof.source_root)||(payload.workspace_root===undefined ? path.posix.basename(proof.source_root)!==payload.profile_id : proof.source_root!==payload.workspace_root+'/.aimatterlab/job-service'))fail('invalid_request');
}
export class TerminalFault extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
// The bundled node-pty ConPTY DLL waits for a final console byte to drain its
// worker. An owned SSH PTY can exit silently, leaving that worker's pipe alive.
export function drainOwnedConpty(terminal){terminal._agent?._conoutSocketWorker?.dispose?.();}
const pendingConptyStops=new WeakSet();
export function terminateOwnedPty(terminal,useConptyDll=false){
 if(pendingConptyStops.has(terminal))return;
 if(terminal._isReady!==false||typeof terminal._agent?.kill!=='function')return terminal.kill();
 // Public kill waits for terminal output, which a silent child may never send.
 // The output worker must have connected its pipe before the native stop.
 const stop=()=>{
  terminal._agent.kill();
  if(useConptyDll)drainOwnedConpty(terminal);
 };
 if(terminal.pid>0)return stop();
 pendingConptyStops.add(terminal);
 terminal.once('ready_datapipe',()=>{
  // A natural exit can win this race. The caller confirms closure from
  // onExit; a failed stop must leave a subsequent close free to retry.
  try{if(terminal.pid>0&&terminal._agent.exitCode===undefined)stop();}
  catch{pendingConptyStops.delete(terminal);}
 });
}
const fail=(code,status)=>{throw new TerminalFault(code,status);};
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export function exact(value,keys,required=keys){if(!object(value)||Object.keys(value).some(k=>!keys.includes(k))||required.some(k=>!Object.hasOwn(value,k)))fail('invalid_request');}
const bounded=(v,max)=>typeof v==='string'&&!v.includes('\0')&&Buffer.byteLength(v)<=max;
export function terminalScope(value){exact(value,['provider','threadId','taskId'],['provider','threadId']);if(!bounded(value.provider,80)||!value.provider||!bounded(value.threadId,200)||!value.threadId||value.taskId!==undefined&&(!bounded(value.taskId,200)||!value.taskId))fail('invalid_scope');return {provider:value.provider,threadId:value.threadId,...value.taskId!==undefined?{taskId:value.taskId}:{}};}
const scopeKey=v=>JSON.stringify(terminalScope(v));
export function validateOpen(value){exact(value,['kind','mode','name','launch','ttlMs'],['kind','mode','name','launch']);if(!['local','ssh'].includes(value.kind)||!['interactive','key'].includes(value.mode)||!bounded(value.name,120)||!value.name||/[\r\n]/.test(value.name))fail('invalid_open');const l=value.launch;exact(l,['file','args','cwd','env'],['file','args','cwd']);if(!bounded(l.file,4096)||!path.isAbsolute(l.file)||!bounded(l.cwd,4096)||!path.isAbsolute(l.cwd)||!Array.isArray(l.args)||l.args.length>128||l.args.some(x=>!bounded(x,8192))||Buffer.byteLength(JSON.stringify(l.args))>32768)fail('invalid_launch');if(l.env!==undefined){if(!object(l.env)||Object.keys(l.env).length>128||Object.entries(l.env).some(([k,v])=>! /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)||!bounded(v,8192))||Buffer.byteLength(JSON.stringify(l.env))>32768)fail('invalid_launch');}if(value.ttlMs!==undefined&&(!Number.isSafeInteger(value.ttlMs)||value.ttlMs<1000||value.ttlMs>86400000))fail('invalid_expiry');return structuredClone(value);}
const MAX_RING=512*1024,CHUNK=16384,MAX_READ_CHUNKS=512;
export function terminalOutputChunks(text){const out=[];let current='',bytes=0;for(const c of text){const n=Buffer.byteLength(c);if(bytes+n>CHUNK){out.push(current);current='';bytes=0;}current+=c;bytes+=n;}if(current)out.push(current);return out;}
const SERVICE_PREFIX='__STUDIO_SERVICE_V1__:',MAX_INSTALL=16*1024*1024,MAX_REPLY=8*1024*1024;
const SERVICE_PHASES=new Set(['preparing_environment','waiting_python','checking_cache','transferring_transport','transferring_worker','preparing_runtime','starting_worker','checking_health','ready','stopping','returning_terminal']);
const REMOTE_ERRORS=new Set(['environment_activation_failed','python_start_failed','python_unsupported','sqlite_unavailable','tty_unavailable','invalid_hello','protocol_failed','transport_hash_mismatch','transport_cache_invalid','worker_hash_mismatch','worker_cache_invalid','namespace_unsafe','permission_denied','storage_unavailable','worker_start_timeout','worker_start_failed','service_update_review_changed','service_update_inventory_unavailable','job_format_requires_finished_tasks','worker_identity_unavailable','worker_health_invalid','worker_protocol_incompatible','service_request_unconfirmed','internal_error']);
REMOTE_ERRORS.add('maintenance_required');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const version=value=>Array.isArray(value)&&value.length===3&&value.every(n=>Number.isInteger(n)&&n>=0&&n<=65535);
const serviceId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const shellQuote=value=>"'"+value.replaceAll("'","'\\''")+"'";

// This is a new, private PTY. OpenSSH and ConPTY can report it open before the
// remote shell starts reading input. Only a response from that shell grants it.
export async function confirmFreshSshShell({read,write,assertCurrent,clock=Date.now}){
 const prefix='__STUDIO_FRESH_SHELL_',suffix=randomBytes(12).toString('hex')+'__';
 const marker=prefix+suffix;
 // Separate the two arguments so even a wrapped or repainted command echo
 // cannot contain the proof. The sole retry repeats only this harmless printf.
 const probe="printf '\\n%s%s\\n' '"+prefix+"' '"+suffix+"'\r";
 const started=clock(),deadline=started+15000;
 let cursor=0,tail='',attempts=0,lastProbe=0,lastOutput=started,interactiveQuestion=false;
 while(clock()<deadline){
  assertCurrent();
  const page=await read(cursor);
  assertCurrent();
  cursor=page.cursor;
  const data=page.chunks.map(chunk=>chunk.data).join('');
  if(data)lastOutput=clock();
  const raw=tail+data;
  // ConPTY may repaint a new screen row instead of emitting a line feed.
  const visible=raw.replace(/\x1b\][^\x07\x1b]{0,512}(?:\x07|\x1b\\)/g,'')
   .replace(/\x1b\[[0-9;]{0,12}[HfE]/g,'\n').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
  const lines=visible.split(/[\r\n]/),lastLine=lines.at(-1).trimEnd();
  if(/(?:^|[\r\n])(?:(?:mux_client_request_session:\s*)?session request failed: session open refused(?: by peer)?|channel \d+: open failed: administratively prohibited[^\r\n]*|pty allocation request failed on channel \d+)\s*(?=[\r\n]|$)/i.test(visible))
   fail('ssh_channel_refused',502);
  if(!page.state.alive||page.state.closed||page.state.expired)fail('session_exited',410);
  if(attempts&&lines.slice(0,-1).some(line=>line.trimEnd()===marker))return;
  const shellPrompt=/[$#%❯λ➜]$/u.test(lastLine);
  const currentLine=lastLine||lines.findLast(line=>line.trim())?.trimEnd()||'';
  const authQuestion=/(?:password|passphrase|passcode|verification code|one.time (?:code|password)|\botp\b|\blogin(?: as)?|username|验证码|密码|用户名|口令|是否继续连接)[^:\n：]{0,64}[:：?？]\s*$|are you sure you want to continue connecting/i.test(currentLine);
  const menuQuestion=/请选择|请输入.*(?:序号|编号)|(?:select|choose|enter).{0,40}(?:asset|selection|choice|number)|(?:^|\s)Opt[>：:]/i.test(currentLine);
  const menu=/目标资产列表|资产列表|(?:asset|host) selection|jumpserver/i.test(visible.slice(-1200));
  interactiveQuestion=authQuestion||menuQuestion||menu&&!shellPrompt;
  const time=clock();
  if(time>=deadline)break;
  const promptReady=shellPrompt||lastLine.length>0&&raw.includes('\x1b[?2004h');
  const quiet=time-started>=2200&&time-lastOutput>=900;
  const retry=attempts===1&&time-lastProbe>=3000&&(promptReady||time-lastProbe>=5000&&quiet);
  if(!interactiveQuestion&&(attempts===0&&(promptReady||quiet)||retry)){
   assertCurrent();write(probe);attempts++;lastProbe=time;
  }
  tail=raw.slice(-2048);
 }
 fail(interactiveQuestion?'ssh_shell_interaction_required':'ssh_shell_readiness_timeout',502);
}
function decode64(value,limit){if(typeof value!=='string'||value.length>Math.ceil(limit/3)*4||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))fail('service_protocol_failed',502);const bytes=Buffer.from(value,'base64');if(bytes.length>limit||bytes.toString('base64')!==value)fail('service_protocol_failed',502);return bytes;}
function bootstrapMetadata(value){
 exact(value,['protocol','python','sqlite','capabilities'],['protocol','python','sqlite']);if(value.protocol!==2||!version(value.python)||!version(value.sqlite))fail('service_protocol_failed',502);
 if(value.capabilities!==undefined){exact(value.capabilities,['responseEncodings','uploadChunkBytes','workerEncodings'],['responseEncodings','uploadChunkBytes']);const c=value.capabilities;if(!Array.isArray(c.responseEncodings)||c.responseEncodings.length>1||c.responseEncodings.some(v=>v!=='gzip-fragments-v1')||!Array.isArray(c.uploadChunkBytes)||c.uploadChunkBytes.length>3||c.uploadChunkBytes.some(v=>![2048,4096,8192].includes(v))||c.workerEncodings!==undefined&&(!Array.isArray(c.workerEncodings)||c.workerEncodings.length>2||c.workerEncodings.some(v=>!['gzip-files-v1','gzip-delta-v1'].includes(v))))fail('service_protocol_failed',502);}
}
function vtBoundary(value,prelude=false,bootstrap=false,closing=false){
 // ConPTY returns a bounded screen update stream, not the original SSH bytes.
 // Accept only display operations outside a complete private frame. Never
 // edit frame payload bytes or interpret arbitrary ANSI/OSC.
 if(value.length>(prelude?512:128))return false;let at=0,count=0;
 while(at<value.length){if(++count>(prelude?32:8))return false;if(prelude&&value[at]==='\r'){at++;continue;}
  const m=/^\x1b\[([0-9;?]*)([A-Za-z])/.exec(value.slice(at));if(!m)return false;const p=m[1],op=m[2];let allowed=op==='K'&&(p===''||p==='0')||op==='X'&&/^(?:[1-9]\d{0,2})?$/.test(p)&&(p===''||Number(p)<=500);
  if(prelude){if(op==='J'&&['2','3'].includes(p)||['h','l'].includes(op)&&(p==='?25'||bootstrap&&p==='25')||bootstrap&&op==='l'&&p==='?2004')allowed=true;if(['H','f'].includes(op)&&/^(?:[1-9]\d{0,2}(?:;[1-9]\d{0,2})?)?$/.test(p)){const [row='1',col='1']=p.split(';');allowed=Number(row||1)<=300&&Number(col)<=500;}}
  if(closing&&(op==='m'&&/^(?:\d{0,3})(?:;\d{0,3}){0,8}$/.test(p)||op==='h'&&p==='?2004'))allowed=true;
  if(!allowed)return false;at+=m[0].length;
 }return true;
}
function serviceHealth(value){
 if(!object(value)||value.name!=='gpu-sampling-studio'||value.execution_policy!=='desktop-review-v1'||!['root','runtime'].every(key=>bounded(value[key],4096)&&value[key].startsWith('/')&&value[key]!=='/'&&!/[\r\n]/.test(value[key]))||! /^[a-f0-9]{20}$/.test(value.runtime_id||'')||!bounded(value.hostname,255)||!value.hostname||!Number.isSafeInteger(value.uid)||value.uid<0||!bounded(value.machineId,128)||!value.machineId||!Number.isInteger(value.port)||value.port<1024||value.port>65535||!bounded(value.transport_kind,80)||!value.transport_kind)fail('service_identity_failed',502);
 if(value.bridge_capabilities!==undefined&&(!Array.isArray(value.bridge_capabilities)||value.bridge_capabilities.length>1||value.bridge_capabilities.some(item=>item!=='scheduler-inspection-v1')))fail('service_identity_failed',502);
 if(value.runtime_manifest_sha256!==undefined&&(!/^[a-f0-9]{64}$/.test(value.runtime_manifest_sha256)||value.runtime_manifest_sha256.slice(0,20)!==value.runtime_id)||value.runtime_source_scope!==undefined&&!['observed-legacy-cache','verified-cached-manifest','shipped-manifest'].includes(value.runtime_source_scope))fail('service_identity_failed',502);
 let locations;if(value.locations!==undefined){try{locations=checkedSshLocations(value.locations);}catch{fail('service_identity_failed',502);}}
 const workerPackageVersion=value.runtime_manifest_sha256&&typeof value.worker_package_version==='string'&&
  /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value.worker_package_version)?value.worker_package_version:undefined;
 return {...locations?{locations}:{},...Object.fromEntries(['name','execution_policy','root','runtime','runtime_id','hostname','uid','machineId','port','transport_kind'].map(key=>[key,value[key]])),...value.bridge_capabilities?{bridge_capabilities:[...value.bridge_capabilities]}:{},...value.runtime_manifest_sha256?{runtime_manifest_sha256:value.runtime_manifest_sha256}:{},...value.runtime_source_scope?{runtime_source_scope:value.runtime_source_scope}:{},...workerPackageVersion?{worker_package_version:workerPackageVersion}:{}};
}
/** A private machine lane on this exact SSH PTY. No second process or login. */
function createServiceLane({terminal,kind,epoch,reserve,prepareRelease,release,available,publish,timeouts={},privateServiceChannel=false}){
 let current=null,buffer='',noise=0,fragmentBytes=0,publicCarry='',publicTimer;const starts=new Map(),cancelledStarts=new Set(),fragments=new Map(),resumeMarkers=new Set(),promptPrefixes=new Set();
 function flushPublic(){clearTimeout(publicTimer);publicTimer=null;const text=publicCarry;publicCarry='';if(text)publish(text);}
 function withoutPromptMarkers(text){for(const prefix of promptPrefixes)text=text.replace(new RegExp(prefix+'[0-9]{1,12}__'+(prefix.startsWith('\x1b]0;')?'\x07':''),'g'),'');return text;}
 function publicOutput(data){
  clearTimeout(publicTimer);publicTimer=null;let text=publicCarry+data;publicCarry='';
  // Display cleanup only: ConPTY may repaint a previously confirmed resume
  // marker. Match only exact markers generated by this session, never a general
  // prefix or user command. The STOPPED/output proof above remains unchanged.
  for(const marker of resumeMarkers)text=text.replaceAll(marker,'');text=withoutPromptMarkers(text);
  let hold=0;for(const marker of resumeMarkers)for(let size=Math.min(marker.length-1,text.length);size>hold;size--)if(text.endsWith(marker.slice(0,size))){hold=size;break;}
  for(const prefix of promptPrefixes){for(let size=Math.min(prefix.length-1,text.length);size>hold;size--)if(text.endsWith(prefix.slice(0,size))){hold=size;break;}const at=text.lastIndexOf(prefix);if(at>=0&&(prefix.startsWith('\x1b]0;')?/^[0-9]{0,12}_{0,2}$/:/^[0-9]{0,12}_?$/).test(text.slice(at+prefix.length)))hold=Math.max(hold,text.length-at);}
  if(hold){publicCarry=text.slice(-hold);text=text.slice(0,-hold);publicTimer=setTimeout(flushPublic,75);publicTimer.unref?.();}
  return text;
 }
 const active=()=>!!current?.active;
 const state=()=>({serviceActive:active(),serviceStatus:current?.status||'idle',terminalAccess:active()?(current.status==='failed'?'unknown':'reserved'):'available',...current?{serviceId:current.id,startRequestId:current.requestId,servicePhase:current.publicPhase,...current.progress?{progress:structuredClone(current.progress)}:{}}:{},...current?.health?{service:structuredClone(current.health)}:{},...current?.error?{error:structuredClone(current.error)}:{}});
 const fault=(code='service_transport_unknown')=>{
  if(!current)return;const previous=current.error;current.status='failed';current.error={code,phase:current.publicPhase,...previous?.python?{python:previous.python}:{},...previous?.sqlite?{sqlite:previous.sqlite}:{}};clearTimeout(current.timer);clearTimeout(current.firstTimer);clearTimeout(current.exitTimer);current.startReject?.(new TerminalFault(code,502));current.startReject=null;
  for(const item of current.pending.values()){clearTimeout(item.timer);item.reject(new TerminalFault(code,502));}current.pending.clear();fragments.clear();fragmentBytes=0;
  if(current.stopReject){clearTimeout(current.stopTimer);current.stopReject(new TerminalFault(code,502));current.stopReject=null;}
 };
 const write=(kind,id,value)=>{try{terminal.write(SERVICE_PREFIX+current.nonce+':'+kind+':'+id+':'+Buffer.from(JSON.stringify(value)).toString('base64')+'\n');}catch{fault();}};
 let pumping=false;
 function beginInstall(s,bytes,phase,endKind,endValue){s.install=bytes;s.count=Math.ceil(bytes.length/(s.chunkBytes||2048));s.sent=0;s.acked=0;s.phase='install';s.publicPhase=phase;s.endKind=endKind;s.endValue=endValue;s.progress={kind:'transfer',completedBytes:0,totalBytes:bytes.length};pump();}
 function armStartupTimeout(s){
  clearTimeout(s.timer);
  s.timer=setTimeout(()=>fault('service_start_unknown'),Math.min(timeouts.start??120000,Math.max(0,s.startDeadline-Date.now())));
 }
 function pump(){
  if(pumping)return;pumping=true;queueMicrotask(()=>{pumping=false;const s=current;if(!s?.active||s.phase!=='install'||s.status!=='connecting')return;
   const chunk=s.chunkBytes||2048;while(s.sent<s.count&&(s.sent-s.acked)*chunk<32768){const index=s.sent++;write('INSTALL',String(index),{chunk:s.install.subarray(index*chunk,(index+1)*chunk).toString('base64')});if(s.status!=='connecting')return;}
   if(s.acked===s.count){s.phase=s.endKind==='TRANSPORT_END'?'transport_ready':'ready';write(s.endKind||'INSTALL_END','-',s.endValue||{size:s.install.length,sha256:s.installSha});s.install=null;}
  });
 }
 function beginReturn(s,failed=false){
  if(privateServiceChannel){
   // This authenticated slave is never exposed as a human shell. The owner
   // closes it after this exact STOPPED/EXITED barrier; no public-PTY recovery
   // or shell-input proof is involved. Unknown/malformed barriers stay closed.
   clearTimeout(s.timer);clearTimeout(s.firstTimer);clearTimeout(s.exitTimer);clearTimeout(s.stopTimer);
   s.active=false;s.phase='disconnected';s.publicPhase=failed?s.publicPhase:'stopping';s.status=failed?'failed':'disconnected';if(!failed)s.error=null;s.health=null;s.transportBytes=null;s.workerPacked=null;s.install=null;fragments.clear();fragmentBytes=0;
   s.stopResolve?.(state());s.stopResolve=null;s.stopReject=null;if(failed){s.startResolve?.(state());s.startResolve=null;s.startReject=null;}return;
  }
  s.phase='returning';s.publicPhase='returning_terminal';s.status='connecting';s.returnFailed=failed;s.progress=null;s.resumeMarker='STUDIO_TERMINAL_RESUMED_'+randomBytes(16).toString('hex');resumeMarkers.add(s.resumeMarker);
  clearTimeout(s.timer);clearTimeout(s.firstTimer);clearTimeout(s.exitTimer);clearTimeout(s.stopTimer);s.stopTimer=setTimeout(()=>fault('service_stop_unknown'),timeouts.stop??10000);
  try{prepareRelease();terminal.write("printf '\\033[2J\\033[3J\\033[H%s\\n' "+shellQuote(s.resumeMarker)+'\r');}catch{fault('service_stop_unknown');}
 }
 function consume(kind,id,value){
  const s=current;if(!s?.active)return;
  if(kind==='STOPPED'&&s.stopId===id){
   exact(value,[]);
   // ConPTY may repaint its backing screen when the original width returns.
   // Keep that repaint private, then clear the remote terminal and prove that
   // the original shell has resumed before allowing any public output again.
   beginReturn(s);return;
  }
  if(s.v2&&kind==='ERROR'&&id==='-'){
   exact(value,['code','phase','errno','python','sqlite'],['code','phase']);if(!REMOTE_ERRORS.has(value.code)||!SERVICE_PHASES.has(value.phase)&&value.phase!=='request'||value.errno!==undefined&&(!Number.isInteger(value.errno)||value.errno<0||value.errno>65535)||['python','sqlite'].some(key=>value[key]!==undefined&&!version(value[key])))fail('service_protocol_failed',502);
   s.error=structuredClone(value);s.status='connecting';s.phase='remote_failed';if(value.phase!=='request')s.publicPhase=value.phase;s.health=null;clearTimeout(s.firstTimer);clearTimeout(s.exitTimer);s.exitTimer=setTimeout(()=>fault('service_transport_unknown'),timeouts.stop??10000);
   for(const item of s.pending.values()){clearTimeout(item.timer);item.reject(new TerminalFault('service_remote_failed',502));}s.pending.clear();fragments.clear();fragmentBytes=0;return;
  }
  if(s.v2&&kind==='EXITED'&&id==='-'&&s.phase==='remote_failed'){
   exact(value,['reason']);if(value.reason!=='failed')fail('service_protocol_failed',502);
   for(const item of s.pending.values()){clearTimeout(item.timer);item.reject(new TerminalFault('service_remote_failed',502));}s.pending.clear();fragments.clear();fragmentBytes=0;beginReturn(s,true);return;
  }
  if(s.status==='failed'||s.status==='disconnected')return;
  if(kind==='ERROR'){fault('service_remote_failed');return;}
  if(s.phase==='stopping'&&['COMPRESSED_BEGIN','COMPRESSED_FRAGMENT'].includes(kind)&&s.requests.has(id)){
   if(kind==='COMPRESSED_FRAGMENT'){exact(value,['kind','index','last','chunk']);if(value.kind!=='RESPONSE'||!Number.isSafeInteger(value.index)||value.index<0||typeof value.last!=='boolean')fail('service_protocol_failed',502);decode64(value.chunk,96);}
   else{exact(value,['kind','compressedBytes','uncompressedBytes','sha256']);if(value.kind!=='RESPONSE'||!Number.isSafeInteger(value.compressedBytes)||value.compressedBytes<18||value.compressedBytes>MAX_REPLY||!Number.isSafeInteger(value.uncompressedBytes)||value.uncompressedBytes<1||value.uncompressedBytes>MAX_REPLY||!/^[a-f0-9]{64}$/.test(value.sha256))fail('service_protocol_failed',502);}return;
  }
  if(s.phase==='stopping'&&kind==='RESPONSE'&&s.requests.has(id))return;
  if(s.phase==='stopping'&&kind==='FRAGMENT'&&value.kind==='RESPONSE'&&s.requests.has(id)){
   // Cancellation does not erase bytes already queued by the authenticated
   // helper. Discard a known canceled reply while waiting for its final STOPPED
   // barrier, without reassembling it or weakening the public-output fence.
   exact(value,['kind','index','last','chunk']);if(!Number.isSafeInteger(value.index)||value.index<0||typeof value.last!=='boolean')fail('service_protocol_failed',502);decode64(value.chunk,96);return;
  }
  if(s.phase==='stopping'){
   // Startup cancellation can overtake bytes the helper already queued. These
   // authenticated frames are private observations of the canceled attempt,
   // never a reason to resume input or to continue an upload/bootstrap.
   if(kind==='ACK'&&id===String(s.cancelledAck)&&s.cancelledAck<s.sent){exact(value,['accepted']);if(value.accepted!==s.cancelledAck)fail('service_protocol_failed',502);s.cancelledAck++;return;}
   if(kind==='BOOTSTRAP_READY'&&id==='-'&&s.cancelledPhase==='bootstrap'&&!s.cancelledBootstrap){if(s.v2){bootstrapMetadata(value);}else if(value.protocol!==1)fail('service_protocol_failed',502);s.cancelledBootstrap=true;return;}
   if(s.v2&&id==='-'&&['HELPER_READY','WORKER_READY'].includes(kind)){exact(value,['cached']);if(typeof value.cached!=='boolean')fail('service_protocol_failed',502);return;}
   if(s.v2&&id==='-'&&['TRANSPORT_NEEDED','WORKER_NEEDED'].includes(kind)){if(kind==='WORKER_NEEDED'&&s.hello.worker_encoding==='gzip-delta-v1'){exact(value,['files']);deltaBundle(s.workerPayload,value.files);}else exact(value,[]);return;}
   if(s.v2&&kind==='PHASE'&&id==='-'){exact(value,['phase']);if(!['preparing_runtime','starting_worker','checking_health'].includes(value.phase))fail('service_protocol_failed',502);return;}
   if(kind==='READY'&&id==='-'){serviceHealth(value);return;}
   if(kind==='FRAGMENT'&&id==='-'&&['READY','WORKER_NEEDED'].includes(value.kind)){exact(value,['kind','index','last','chunk']);if(!Number.isSafeInteger(value.index)||value.index!==s.cancelledReadyIndex++||typeof value.last!=='boolean')fail('service_protocol_failed',502);s.cancelledReadyBytes+=decode64(value.chunk,96).length;if(s.cancelledReadyBytes>MAX_REPLY)fail('service_protocol_failed',502);return;}
  }
  if(kind==='BOOTSTRAP_READY'&&s.phase==='bootstrap'&&id==='-'){
   if(!s.v2&&value.protocol===1){s.publicPhase='transferring_worker';s.progress={kind:'transfer',completedBytes:0,totalBytes:s.install.length};s.phase='install';pump();return;}
   if(s.v2){bootstrapMetadata(value);clearTimeout(s.firstTimer);s.phase='hello';s.publicPhase='checking_cache';if(value.capabilities){const desired=timeouts.uploadChunkBytes??2048;s.chunkBytes=value.capabilities.uploadChunkBytes.includes(desired)?desired:2048;if(value.capabilities.responseEncodings.includes('gzip-fragments-v1'))s.hello.response_encoding='gzip-fragments-v1';s.hello.upload_chunk_bytes=s.chunkBytes;if(value.capabilities.workerEncodings?.includes('gzip-delta-v1')&&!s.hello.reuse_only){s.hello.worker_encoding='gzip-delta-v1';}else if(value.capabilities.workerEncodings?.includes('gzip-files-v1')){const metadata=Buffer.from(JSON.stringify({...s.workerPayload,files:s.workerPayload.files.map(({base64,...row})=>row)})),header=Buffer.alloc(4);header.writeUInt32BE(metadata.length);const raw=Buffer.concat([header,metadata,...s.workerPayload.files.map(row=>Buffer.from(row.base64,'base64'))]);s.workerPacked=gzipSync(raw,{level:6});Object.assign(s.hello,{worker_encoding:'gzip-files-v1',worker_gzip_size:s.workerPacked.length,worker_gzip_sha256:hash(s.workerPacked),worker_size:raw.length,worker_sha256:hash(raw)});}}write('HELLO','-',s.hello);return;}
  }
  if(s.v2&&kind==='TRANSPORT_NEEDED'&&id==='-'&&s.phase==='hello'){exact(value,[]);beginInstall(s,s.transportBytes,'transferring_transport','TRANSPORT_END',{size:s.transportBytes.length,sha256:s.hello.transport_sha256});return;}
  if(s.v2&&kind==='HELPER_READY'&&id==='-'&&['hello','transport_ready'].includes(s.phase)){exact(value,['cached']);if(typeof value.cached!=='boolean'||s.phase==='hello'&&!value.cached||s.phase==='transport_ready'&&value.cached)fail('service_protocol_failed',502);s.phase='worker_check';s.publicPhase='checking_cache';s.progress=null;return;}
  if(s.v2&&kind==='WORKER_NEEDED'&&id==='-'&&s.phase==='worker_check'){if(s.hello.cache_only||s.hello.reuse_only)fail('service_protocol_failed',502);if(s.hello.worker_encoding==='gzip-delta-v1'){exact(value,['files']);let delta;try{delta=deltaBundle(s.workerPayload,value.files);}catch{fail('service_protocol_failed',502);}beginInstall(s,delta.packed,'transferring_worker','INSTALL_END',delta.end);}else{exact(value,[]);beginInstall(s,s.workerPacked,'transferring_worker','INSTALL_END',{encoding:'gzip',size:s.workerPacked.length,sha256:s.hello.worker_gzip_sha256,uncompressed_size:s.hello.worker_size,uncompressed_sha256:s.hello.worker_sha256});}return;}
  if(s.v2&&kind==='WORKER_READY'&&id==='-'&&['worker_check','ready'].includes(s.phase)){exact(value,['cached']);if(typeof value.cached!=='boolean'||s.phase==='worker_check'&&!value.cached||s.phase==='ready'&&value.cached)fail('service_protocol_failed',502);s.phase='ready';s.publicPhase='preparing_runtime';s.progress=null;return;}
  if(s.v2&&kind==='PHASE'&&id==='-'){exact(value,['phase']);if(!SERVICE_PHASES.has(value.phase)||!['preparing_runtime','starting_worker','checking_health'].includes(value.phase)||s.phase!=='ready')fail('service_protocol_failed',502);s.publicPhase=value.phase;return;}
  if(kind==='ACK'&&s.phase==='install'&&id===String(s.acked)&&value.accepted===s.acked&&s.acked<s.sent){exact(value,['accepted']);s.acked++;armStartupTimeout(s);s.progress.completedBytes=Math.min(s.install.length,s.acked*(s.chunkBytes||2048));pump();return;}
  if(kind==='READY'&&s.phase==='ready'&&id==='-'){s.health=serviceHealth(value);s.status='connected';s.phase='connected';s.publicPhase='ready';s.progress=null;s.transportBytes=null;s.workerPacked=null;s.workerPayload=null;clearTimeout(s.timer);s.startResolve(state());s.startResolve=null;s.startReject=null;return;}
  if(kind==='RESPONSE'&&s.phase==='connected'){
   const item=s.pending.get(id);if(!item)return;if(!Number.isInteger(value.status)||value.status<100||value.status>599||!Object.hasOwn(value,'data'))fail('service_protocol_failed',502);
   clearTimeout(item.timer);s.pending.delete(id);const result=structuredClone(value),bytes=Buffer.byteLength(JSON.stringify(result));
    // Completed observations have a bounded receipt window. Mutation IDs remain
    // bound even after their response bytes are discarded.
    if(item.observation){
     s.completedObservations.push(id);
     if(s.completedObservations.length>64){
      const oldest=s.completedObservations.shift();
      s.cachedBytes-=s.requests.get(oldest).cachedBytes;s.requests.delete(oldest);
     }
    }
    item.promise=s.cachedBytes+bytes<=MAX_REPLY?Promise.resolve(result):null;
    item.cachedBytes=item.promise?bytes:0;s.cachedBytes+=item.cachedBytes;
   item.resolve(result);item.resolve=null;item.reject=null;return;
  }
  if(kind==='COMPRESSED_BEGIN'){
   exact(value,['kind','compressedBytes','uncompressedBytes','sha256']);
   if(s.hello?.response_encoding!=='gzip-fragments-v1'||s.phase!=='connected'||value.kind!=='RESPONSE'||!s.pending.has(id)||!Number.isSafeInteger(value.compressedBytes)||value.compressedBytes<18||!Number.isSafeInteger(value.uncompressedBytes)||value.uncompressedBytes<1024||value.uncompressedBytes>MAX_REPLY||value.compressedBytes>Math.floor(value.uncompressedBytes*.8)||!/^[a-f0-9]{64}$/.test(value.sha256)||fragments.has('RESPONSE:'+id)||fragments.size>=9||fragmentBytes+value.uncompressedBytes>16*1024*1024)fail('service_protocol_failed',502);
   fragments.set('RESPONSE:'+id,{compressed:true,index:0,bytes:0,parts:[],...value});fragmentBytes+=value.uncompressedBytes;return;
  }
  if(kind==='COMPRESSED_FRAGMENT'){
   exact(value,['kind','index','last','chunk']);const key='RESPONSE:'+id,entry=fragments.get(key);
   if(s.phase!=='connected'||value.kind!=='RESPONSE'||!s.pending.has(id)||!entry?.compressed||entry.decoding||!Number.isSafeInteger(value.index)||value.index!==entry.index++||typeof value.last!=='boolean')fail('service_protocol_failed',502);
   const part=decode64(value.chunk,96);if(part.length!==Math.min(96,entry.compressedBytes-entry.bytes)||value.last!==(entry.bytes+part.length===entry.compressedBytes))fail('service_protocol_failed',502);entry.parts.push(part);entry.bytes+=part.length;
   if(value.last){if(entry.bytes!==entry.compressedBytes)fail('service_protocol_failed',502);const packed=Buffer.concat(entry.parts);if(hash(packed)!==entry.sha256)fail('service_protocol_failed',502);entry.decoding=true;entry.parts=[];
    decodeGzipResponse(packed,entry.uncompressedBytes).then(raw=>{if(current!==s||s.phase!=='connected'||fragments.get(key)!==entry)return;fragments.delete(key);fragmentBytes-=entry.uncompressedBytes;try{const decoded=JSON.parse(raw.toString('utf8'));if(!object(decoded))throw Error();consume('RESPONSE',id,decoded);}catch{fault('service_protocol_failed');}},()=>{if(current===s&&s.phase==='connected'&&fragments.get(key)===entry)fault('service_protocol_failed');});
   }return;
  }
  if(kind==='FRAGMENT'){
   exact(value,['kind','index','last','chunk']);if(!['READY','RESPONSE','WORKER_NEEDED'].includes(value.kind)||!Number.isSafeInteger(value.index)||value.index<0||typeof value.last!=='boolean'||value.kind==='READY'&&(id!=='-'||s.phase!=='ready')||value.kind==='WORKER_NEEDED'&&(id!=='-'||s.phase!=='worker_check'||s.hello.worker_encoding!=='gzip-delta-v1')||value.kind==='RESPONSE'&&!s.pending.has(id))fail('service_protocol_failed',502);
   const key=value.kind+':'+id,part=decode64(value.chunk,96);let entry=fragments.get(key);
   if(!entry){if(value.index!==0||fragments.size>=9)fail('service_protocol_failed',502);entry={index:0,bytes:0,parts:[]};fragments.set(key,entry);}
   if(entry.compressed||value.index!==entry.index++||entry.bytes+part.length>MAX_REPLY||fragmentBytes+part.length>16*1024*1024)fail('service_protocol_failed',502);entry.parts.push(part);entry.bytes+=part.length;fragmentBytes+=part.length;
   if(value.last){fragments.delete(key);fragmentBytes-=entry.bytes;const result=JSON.parse(Buffer.concat(entry.parts).toString('utf8'));if(!object(result))fail('service_protocol_failed',502);consume(value.kind,id,result);}return;
  }
  fail('service_protocol_failed',502);
 }
 function receive(data){
  if(!active())return false;
  // Suppress every byte from reservation through confirmed STOPPED, before the
  // terminal ring sees it. Unknown/error phases remain private and unreplayed.
  if(Buffer.byteLength(data)>512*1024){fault('service_protocol_failed');return true;}buffer+=data;
  while(buffer.includes('\n')){const end=buffer.indexOf('\n');let line=buffer.slice(0,end).replace(/\r+$/,'');buffer=buffer.slice(end+1);
   if(current.phase==='returning'&&withoutPromptMarkers(line).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replaceAll('\r','').trim()===current.resumeMarker){
    const s=current;clearTimeout(s.stopTimer);s.active=false;s.status=s.returnFailed?'failed':'disconnected';if(!s.returnFailed)s.error=null;s.health=null;s.transportBytes=null;s.workerPacked=null;s.install=null;fragments.clear();fragmentBytes=0;release();if(s.borrowed)starts.delete(s.requestId);s.stopResolve?.(state());s.stopResolve=null;s.stopReject=null;if(s.returnFailed){s.startResolve?.(state());s.startResolve=null;s.startReject=null;}
    const output=buffer;buffer='';return {output};
   }
   if(current.phase==='returning')continue;
   // A shell may disable bracketed paste immediately before Python takes over,
   // without a newline. Only the nonce-bearing first handshake may follow that
   // startup prefix; authenticated response frames retain exact line grammar.
   if(current.phase==='bootstrap'&&!current.v2){const prefix=SERVICE_PREFIX+current.nonce+':',at=line.indexOf(prefix+'BOOTSTRAP_READY:-:');if(at>0)line=line.slice(at);}
   // Readline may repaint prompt colors on the exact empty closing barrier.
   // Authenticate its nonce/id first; only bounded display suffixes are removed.
   // The separate fresh resume marker still gates release of the original shell.
   if(['stopping','remote_failed'].includes(current.phase)){
    const barrier=SERVICE_PREFIX+current.nonce+(current.phase==='stopping'?':STOPPED:'+current.stopId+':e30=':':EXITED:-:'+Buffer.from('{"reason":"failed"}').toString('base64')),at=line.indexOf(barrier);
    const tail=at<0?'':line.slice(at+barrier.length),display=vtBoundary(tail)||tail==='\r\x1b[?2004h'||tail==='\x1b[?2004h'||tail.includes('\x1b[K')&&vtBoundary(tail,true,false,true);
    if(at>=0&&tail.length<=128&&display)line=barrier;
   }
   const ownedPrefix=SERVICE_PREFIX+current.nonce+':',ownedAt=line.indexOf(ownedPrefix);
   if(ownedAt>0){
    const rawPrelude=line.slice(0,ownedAt);
    // Reusing this shell can repaint its registered zero-width prompt title
    // immediately before the loader handshake. Remove only that exact local
    // metadata, within the original prelude bound; arbitrary OSC stays invalid.
    const prelude=current.v2&&current.phase==='bootstrap'&&rawPrelude.length<=512&&line.startsWith(ownedPrefix+'BOOTSTRAP_READY:-:',ownedAt)?withoutPromptMarkers(rawPrelude):rawPrelude;
    if(vtBoundary(prelude,true,current.v2&&current.phase==='bootstrap'))line=line.slice(ownedAt);else{fault('service_protocol_failed');continue;}
   }
   // ConPTY may first emit a partial row, erase its remaining cells, then
   // overwrite that same row. Its erase count covers the old visible text,
   // not necessarily all 500 reserved cells. Require the identical owned prefix
   // expanded to a full frame, with a bounded erase covering that entire frame.
   const repaint=current.v2&&/^(.*)\x1b\[([1-9][0-9]{0,2})X\r([^\r]*)$/.exec(line);
   if(repaint&&repaint[1].startsWith(ownedPrefix)&&repaint[1].length+Number(repaint[2])>=repaint[3].length&&repaint[1].length+Number(repaint[2])<=500&&repaint[3].startsWith(repaint[1])&&/^[A-Za-z0-9_:+/=-]+$/.test(repaint[1]))line=repaint[3];
   if(['stopping','remote_failed'].includes(current.phase)){
    const barrier=SERVICE_PREFIX+current.nonce+(current.phase==='stopping'?':STOPPED:'+current.stopId+':e30=':':EXITED:-:'+Buffer.from('{"reason":"failed"}').toString('base64')),at=line.indexOf(barrier);if(at>0)line=line.slice(at);
    // Real OpenSSH + ConPTY can append Readline's exact bracketed-paste enable
    // at the final control line. Normalize only this observed suffix on this
    // exact owned barrier; the separate fresh-shell output proof still gates
    // all public output and input. Other CSI/printable tails fail closed.
    if(line===barrier+'\r\x1b[?2004h')line=barrier;
   }
   if(line.startsWith(ownedPrefix)){
    const frame=/^([A-Z_]+):(-|[A-Za-z0-9_-]{1,100}):([A-Za-z0-9+/=]+)(.*)$/.exec(line.slice(ownedPrefix.length));
    // ConPTY repaints a shorter screen row with trailing ASCII erase cells.
    // They are outside the complete owned frame and fit the reserved 500-column
    // screen. Never trim/edit payload bytes or mix spaces with other controls;
    // canonical base64 and all frame/state/value checks still run below.
    const displayPadding=frame&&current.v2&&line.length<=500&&/^ +$/.test(frame[4]);
    if(frame&&frame[4]&&(displayPadding||vtBoundary(frame[4])))line=ownedPrefix+frame[1]+':'+frame[2]+':'+frame[3];
   }
   if(!line.startsWith(SERVICE_PREFIX+current.nonce+':')){noise+=Buffer.byteLength(line);if(noise>131072)fault('service_protocol_failed');continue;}
   try{const fields=line.slice((SERVICE_PREFIX+current.nonce+':').length).split(':');if(fields.length!==3||! /^[A-Z_]+$/.test(fields[0])||fields[1]!=='-'&&!serviceId(fields[1]))fail('service_protocol_failed',502);const value=JSON.parse(decode64(fields[2],16384).toString('utf8'));if(!object(value))fail('service_protocol_failed',502);consume(fields[0],fields[1],value);}catch{fault('service_protocol_failed');}
   if(!active()){buffer='';break;}
  }if(Buffer.byteLength(buffer)>32768){buffer='';fault('service_protocol_failed');}return true;
 }
 function start(request){
  exact(request,['ownerEpoch','requestId','bootstrap','borrowed','scope'],['ownerEpoch','requestId','bootstrap']);if(request.borrowed!==undefined&&request.borrowed!==true||request.borrowed!==true&&request.scope!==undefined)fail('invalid_request');if(!serviceId(request.requestId)||!Number.isSafeInteger(request.ownerEpoch))fail('invalid_request');exact(request.bootstrap,['source','payload','transport','serviceEnvironment','reuseOnly','startCached','updateReview'],['source','payload']);
  if(request.bootstrap.updateReview!==undefined)validateUpdateReview(request.bootstrap);
  if(cancelledStarts.has(request.requestId))fail('service_start_cancelled',409);
  const {source,payload,transport,serviceEnvironment,reuseOnly,startCached,updateReview}=request.bootstrap,v2=transport!==undefined;if(!bounded(source,v2?32768:16384)||!source.trim()||!object(payload)||reuseOnly!==undefined&&typeof reuseOnly!=='boolean'||reuseOnly&&!v2||startCached!==undefined&&typeof startCached!=='boolean'||startCached&&!reuseOnly)fail('invalid_request');let environment;try{environment=validateServiceEnvironment(serviceEnvironment);}catch{fail('invalid_request');}if(environment&&!v2)fail('invalid_request');let install;try{install=Buffer.from(JSON.stringify(payload));}catch{fail('invalid_request');}if(install.length>MAX_INSTALL)fail('request_too_large',413);
  if(payload.workspace_root!==undefined&&(!bounded(payload.workspace_root,4096)||!payload.workspace_root.startsWith('/')||payload.workspace_root.endsWith('/')||path.posix.normalize(payload.workspace_root)!==payload.workspace_root||/[\x00-\x1f\x7f]/.test(payload.workspace_root)))fail('invalid_request');
  let transportBytes,workerPacked,hello,launcher=source;
  if(v2){
   exact(transport,['source','sha256']);if(!bounded(transport.source,128*1024)||!transport.source||!/^[a-f0-9]{64}$/.test(transport.sha256)||hash(Buffer.from(transport.source))!==transport.sha256)fail('invalid_request');
   const cacheOnly=reuseOnly===true&&Array.isArray(payload.files)&&payload.files.length===0;
   if(payload.schema_version!==1||!serviceId(payload.profile_id)||!Number.isInteger(payload.port)||payload.port<1024||payload.port>65535||!/^[a-f0-9]{20}$/.test(payload.expected_runtime_id)||!Array.isArray(payload.files)||!payload.files.length&&!cacheOnly||payload.files.length>512||payload.runtime_manifest_sha256!==undefined&&(!/^[a-f0-9]{64}$/.test(payload.runtime_manifest_sha256)||payload.runtime_manifest_sha256.slice(0,20)!==payload.expected_runtime_id))fail('invalid_request');
   const manifest=createHash('sha256'),names=new Set();let bytes=0;
   for(const file of [...payload.files].sort((a,b)=>Buffer.compare(Buffer.from(a?.path||''),Buffer.from(b?.path||'')))){
    exact(file,['path','size','sha256','base64']);if(!bounded(file.path,512)||!file.path||file.path.startsWith('/')||file.path.split('/').some(p=>!p||p==='.'||p==='..')||/[\\\r\n]/.test(file.path)||names.has(file.path)||!Number.isSafeInteger(file.size)||file.size<0||file.size>2*1024*1024||!/^[a-f0-9]{64}$/.test(file.sha256))fail('invalid_request');
    const raw=decode64(file.base64,2*1024*1024);if(raw.length!==file.size||hash(raw)!==file.sha256)fail('invalid_request');bytes+=raw.length;if(bytes>8*1024*1024)fail('request_too_large',413);names.add(file.path);manifest.update(file.path);manifest.update(raw);
   }
   const workerManifest=cacheOnly?(payload.runtime_manifest_sha256??null):manifest.digest('hex');if(!cacheOnly&&workerManifest.slice(0,20)!==payload.expected_runtime_id)fail('invalid_request');
   transportBytes=Buffer.from(transport.source);workerPacked=gzipSync(install,{level:6});if(workerPacked.length>8*1024*1024)fail('request_too_large',413);
   hello={schema_version:2,profile_id:payload.profile_id,...payload.workspace_root!==undefined?{workspace_root:payload.workspace_root}:{},port:payload.port,expected_runtime_id:payload.expected_runtime_id,worker_manifest_sha256:workerManifest,transport_sha256:transport.sha256,transport_size:transportBytes.length,worker_gzip_size:workerPacked.length,worker_gzip_sha256:hash(workerPacked),worker_size:install.length,worker_sha256:hash(install),...updateReview?{update_review:updateReview}:{},...reuseOnly?{reuse_only:true,...cacheOnly?{cache_only:true}:{},...startCached?{start_cached:true}:{}}:{}};
   launcher='import base64,zlib;exec(zlib.decompress(base64.b64decode("'+deflateSync(Buffer.from(source),{level:9}).toString('base64')+'")))';
   if(Buffer.byteLength('python3 -I -u -c '+shellQuote(launcher)+' '+shellQuote('0'.repeat(64))+'\r')>=4096||/[^\x20-\x7e]/.test(launcher))fail('invalid_request');
  }
  const digest=createHash('sha256').update(source).update(install).update(transport?.sha256||'').update(JSON.stringify(environment??null)).update(String(reuseOnly===true)).update(String(startCached===true)).update(JSON.stringify(updateReview??null)).digest('hex'),previous=starts.get(request.requestId);if(previous){if(previous.digest!==digest)fail('request_changed',409);return previous.promise;}
  const nonce=randomBytes(32).toString('hex');let launch;try{launch=serviceLaunch((v2?'python3 -I -u -c ':'python3 -u -c ')+shellQuote(launcher)+' '+shellQuote(nonce),nonce,environment);}catch{fail('invalid_request');}
  available();if(kind!=='ssh')fail('service_requires_ssh',409);if(active())fail('service_active',423);if(request.ownerEpoch!==epoch())fail('owner_changed',409);if(starts.size>=16)fail('request_limit',429);
  flushPublic();reserve(request);buffer='';noise=0;fragments.clear();fragmentBytes=0;
  const s=current={id:randomUUID(),requestId:request.requestId,active:true,status:'connecting',phase:'bootstrap',publicPhase:'waiting_python',borrowed:request.borrowed===true,v2,hello,workerPayload:v2?payload:null,transportBytes,workerPacked,nonce,install:v2?null:install,installSha:hash(install),count:Math.ceil(install.length/2048),sent:0,acked:0,cachedBytes:0,pending:new Map(),requests:new Map(),completedObservations:[]};
  const promise=new Promise((resolve,reject)=>{s.startResolve=resolve;s.startReject=reject;});promise.catch(()=>{});starts.set(request.requestId,{digest,promise});
  if(environment)s.publicPhase='preparing_environment';
  if(v2)s.firstTimer=setTimeout(()=>fault('python_response_timeout'),Math.min(environment?30000:15000,timeouts.start??120000));
  // A verified upload may progress for several minutes over an interactive gateway.
  // Every in-order ACK renews the idle timeout, within one absolute start deadline.
  s.startDeadline=Date.now()+(timeouts.startMax??600000);
  armStartupTimeout(s);
  try{terminal.write(launch);}catch{fault('service_start_unknown');}
  return promise;
 }
 function request(value){
  exact(value,['serviceId','requestId','method','target','data','mcp','timeoutMs'],['serviceId','requestId','method','target','mcp']);available();
  if(value.timeoutMs!==undefined&&(!Number.isInteger(value.timeoutMs)||value.timeoutMs<250||value.timeoutMs>245000))fail('invalid_request');
  if(!serviceId(value.requestId)||!['GET','POST'].includes(value.method)||typeof value.mcp!=='boolean'||!bounded(value.target,8192)||!value.target.startsWith(value.mcp?'/mcp':'/api/')||value.target.startsWith('//')||/[\r\n#\\]/.test(value.target)||value.mcp&&value.target!=='/mcp')fail('invalid_request');
  const s=current;if(!s?.active||s.status!=='connected'||s.phase!=='connected')fail('service_unavailable',409);if(value.serviceId!==s.id)fail('service_changed',409);
  const observation=value.requestId.startsWith(runObservationRequestPrefix);
  if(observation&&!isRunObservationRequest(value.method,value.target,value.mcp))fail('invalid_request');
  const packet={method:value.method,target:value.target,...Object.hasOwn(value,'data')?{data:value.data}:{},mcp:value.mcp};let encoded;try{encoded=JSON.stringify(packet);}catch{fail('invalid_request');}if(Buffer.byteLength(encoded)>4*1024*1024)fail('request_too_large',413);
  const digest=createHash('sha256').update(encoded).digest('hex'),previous=s.requests.get(value.requestId);if(previous){if(previous.digest!==digest)fail('request_changed',409);if(!previous.promise)fail('service_reply_unavailable',409);return previous.promise;}
  if(s.requests.size>=4096)fail('request_limit',429);if(s.pending.size>=8)fail('service_busy',429);
  let item;const promise=new Promise((resolve,reject)=>{item={resolve,reject,observation};});promise.catch(()=>{});item.digest=digest;item.promise=promise;s.requests.set(value.requestId,item);s.pending.set(value.requestId,item);
  item.timer=setTimeout(()=>fault('service_request_unknown'),Math.min(value.timeoutMs??245000,timeouts.request??245000));write('REQUEST',value.requestId,packet);return promise;
 }
 function stop(value){
  exact(value,['serviceId']);if(value.serviceId!==current?.id)fail('service_changed',409);if(!current?.active)return Promise.resolve(state());if(current.stopPromise)return current.stopPromise;
  const s=current;s.cancelledPhase=s.phase;s.cancelledAck=s.acked;s.cancelledReadyIndex=fragments.get('READY:-')?.index||0;s.cancelledReadyBytes=fragments.get('READY:-')?.bytes||0;fault('service_disconnected');s.status='connecting';s.phase='stopping';s.publicPhase='stopping';s.progress=null;s.stopId=randomUUID();
  s.stopPromise=new Promise((resolve,reject)=>{s.stopResolve=resolve;s.stopReject=reject;});s.stopPromise.catch(()=>{});
  s.stopTimer=setTimeout(()=>fault('service_stop_unknown'),timeouts.stop??10000);write('STOP',s.stopId,{});return s.stopPromise;
 }
 function cancelStart(value){
  exact(value,['requestId']);if(!serviceId(value.requestId))fail('invalid_request');
  if(!cancelledStarts.has(value.requestId)&&cancelledStarts.size>=32)fail('request_limit',429);
  // A tombstone is recorded synchronously even if the POST /start body has not
  // arrived. A late body can therefore never reserve or write to this PTY.
  cancelledStarts.add(value.requestId);
  if(current?.requestId===value.requestId&&current.active)return stop({serviceId:current.id});
  return Promise.resolve(state());
 }
 function dispose(){flushPublic();if(!current)return;fault('service_disconnected');clearTimeout(current.stopTimer);current.stopReject?.(new TerminalFault('service_disconnected',410));current.active=false;current.status='disconnected';}
 return {active,state,start,request,stop,cancelStart,receive,publicOutput,flushPublic,dispose,hideMarker:value=>promptPrefixes.add(value)};
}
// Windows ConPTY connects asynchronously. Attach the session's output and exit
// listeners immediately, and publish it only once the real child PID is known.
export async function openTerminalSession(options,assertCurrent=()=>{}){
 const session=createTerminalSession(options);
 try{
  const deadline=Date.now()+8000;
  for(;;){
   assertCurrent();
   const {pid,alive}=session.state();
   if(Number.isSafeInteger(pid)&&pid>0)return session;
   if(pid!==0||!alive||Date.now()>=deadline)fail('spawn_failed',502);
   await new Promise(resolve=>setTimeout(resolve,20));
  }
 }catch(error){session.dispose();throw error;}
}

export function createTerminalSession({pty,plan,id=randomUUID(),now=Date.now,serviceTimeouts,connectionId,privateServiceChannel=false,useConptyDll=false}){
 if(typeof privateServiceChannel!=='boolean'||privateServiceChannel&&connectionId!==undefined)fail('invalid_request');
 if(connectionId!==undefined&&(typeof connectionId!=='string'||!/^[a-f0-9-]{36}$/i.test(connectionId)))fail('invalid_request');
 const value=validateOpen(plan);let terminal;try{terminal=pty.spawn(value.launch.file,value.launch.args,{name:'xterm-256color',cols:100,rows:30,cwd:value.launch.cwd,env:value.launch.env??Object.fromEntries(['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE'].filter(k=>typeof process.env[k]==='string').map(k=>[k,process.env[k]])),...useConptyDll?{useConptyDll:true}:{}});}catch{fail('spawn_failed',502);}if(!Number.isSafeInteger(terminal.pid)||terminal.pid<0){try{terminal.kill();}catch{}fail('spawn_failed',502);}
 const createdAt=now(),expiresAt=createdAt+(value.ttlMs??86400000);let alive=true,exitCode=null,exitSignal=null,owner='human',ownerEpoch=1,scope=null,readFloor=0,sequence=0,ringBytes=0,ring=[],closed=false,dimensions={cols:100,rows:30},borrowing=false;const requests=new Map(),readWaiters=new Set();let humanInputSequence=0,lastHumanInput=null;
 let terminating=false;
 function terminate(){
  if(!alive||terminating)return;
  terminating=true;
  try{terminateOwnedPty(terminal,useConptyDll);}catch(error){terminating=false;throw error;}
 }
 const wakeReaders=()=>{for(const wake of [...readWaiters])wake();};
 const shellMarker='__STUDIO_SHELL_READY_'+randomBytes(12).toString('hex')+'_',shellCounter='STUDIO_PROMPT_'+randomBytes(8).toString('hex');let shellIntegrated=false,shellReady=false,shellTail='',shellSequence=0;
 const expired=()=>now()>=expiresAt;
 const state=()=>({id,...connectionId?{connectionId}:{},kind:value.kind,mode:value.mode,name:value.name,pid:terminal.pid,alive,exitCode,exitSignal,owner,ownerEpoch,sequence,humanInputSequence,outputWait:true,createdAt,expiresAt,expired:expired(),closed,serviceActive:service.active(),serviceBorrowed:service.active()&&borrowing,serviceStatus:service.state().serviceStatus,...scope?{scope:structuredClone(scope)}:{}});
 const available=(allowExited=false)=>{if(expired())fail('session_expired',410);if(closed||!alive&&!allowExited)fail('session_exited',410);};
 const authorize=(request,write=false)=>{if(!['human','agent'].includes(request.actor)||!Number.isSafeInteger(request.ownerEpoch))fail('invalid_request');if(write&&service.active())fail('service_active',423);if(request.actor==='agent'){if(owner!=='agent')fail('human_owns_session',423);if(!request.scope||scopeKey(request.scope)!==scopeKey(scope))fail('scope_mismatch',403);}else{if(request.scope!==undefined)fail('invalid_scope');if(write&&owner!=='human')fail('agent_owns_session',423);}if(request.ownerEpoch!==ownerEpoch)fail('owner_changed',409);available(!write);};
 const appendPublic=data=>{if(!alive||closed)return;for(const text of terminalOutputChunks(data)){const item={sequence:++sequence,data:text},bytes=Buffer.byteLength(text);ring.push(item);ringBytes+=bytes;while(ringBytes>MAX_RING){const first=ring.shift();ringBytes-=Buffer.byteLength(first.data);}}if(data)wakeReaders();};
 const service=createServiceLane({terminal:{write(data){if(borrowing&&!shellIntegrated){shellIntegrated=true;const split=24;terminal.write(shellCounter+'=0; export '+shellCounter+'; PS1="${PS1-}"'+shellQuote('\\[\\e]0;')+shellQuote(shellMarker.slice(0,split))+shellQuote(shellMarker.slice(split))+shellQuote('$(( '+shellCounter+' += 1 ))__')+shellQuote('\\a\\]')+'; export PS1\r');}terminal.write(data);}},kind:value.kind,epoch:()=>ownerEpoch,available,publish:appendPublic,privateServiceChannel,reserve(request){if(request.borrowed){if(owner!=='agent'||scopeKey(request.scope)!==scopeKey(scope))fail('scope_mismatch',403);borrowing=true;shellReady=false;}else{if(owner!=='human')fail('agent_owns_session',423);borrowing=false;}try{terminal.resize(500,dimensions.rows);}catch{fail('resize_failed',502);}if(!borrowing){scope=null;ownerEpoch++;readFloor=sequence;requests.clear();humanInputSequence=0;lastHumanInput=null;wakeReaders();}},prepareRelease(){terminal.resize(Math.max(100,dimensions.cols),dimensions.rows);},release(){if(!borrowing){ownerEpoch++;readFloor=sequence;requests.clear();humanInputSequence=0;lastHumanInput=null;wakeReaders();}borrowing=false;try{terminal.resize(dimensions.cols,dimensions.rows);}catch{}},timeouts:serviceTimeouts});
 service.hideMarker('\x1b]0;'+shellMarker);
 terminal.onData(data=>{if(typeof data!=='string'||!alive||closed)return;shellTail=(shellTail+data).slice(-2048);if(shellIntegrated){for(const match of shellTail.matchAll(new RegExp(shellMarker+'([0-9]{1,12})__','g')))if(Number(match[1])>shellSequence){shellSequence=Number(match[1]);shellReady=true;}shellTail=shellTail.slice(-128);}const observation=service.receive(data);if(observation===true)return;if(observation)data=observation.output;appendPublic(service.publicOutput(data));});
 terminal.onExit(event=>{if(useConptyDll)drainOwnedConpty(terminal);service.dispose();alive=false;wakeReaders();exitCode=Number.isInteger(event.exitCode)?event.exitCode:null;exitSignal=Number.isInteger(event.signal)?event.signal:null;});
 return {state,
  async confirmFreshShell(assertCurrent){
   assertCurrent();available();
   await confirmFreshSshShell({assertCurrent,
    read:cursor=>this.waitRead({actor:'human',ownerEpoch,cursor,maxBytes:65536,waitMs:250}),
    write:data=>this.input({actor:'human',ownerEpoch,requestId:randomUUID(),data})
   });
  },
  async waitShellReady(assertCurrent){const deadline=Date.now()+10000;while(Date.now()<deadline){assertCurrent();available();if(!service.active()&&(shellIntegrated?shellReady:/(?:^|[\r\n])[^\r\n]{0,300}[#$%>]\s*$/.test(shellTail.replace(/\x1b\](?:0|2);[^\x00-\x1f\x7f]{0,512}\x07/g,'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,''))))return;await new Promise(resolve=>setTimeout(resolve,20));}fail('terminal_busy',423);},
  async waitRead(request){
   exact(request,['actor','ownerEpoch','cursor','maxBytes','waitMs'],['actor','ownerEpoch','waitMs']);
   const {waitMs,...args}=request;if(args.actor!=='human'||!Number.isInteger(waitMs)||waitMs<1||waitMs>1500)fail('invalid_request');
   const first=this.read(args);if(first.chunks.length||first.dropped||!alive||closed)return first;
   if(readWaiters.size>=8)fail('request_limit',429);
   await new Promise(resolve=>{const wake=()=>{clearTimeout(timer);readWaiters.delete(wake);resolve();};const timer=setTimeout(wake,waitMs);readWaiters.add(wake);});
   return this.read(args);
  },
  read(request){exact(request,['actor','scope','ownerEpoch','cursor','maxBytes'],['actor','ownerEpoch']);authorize(request);const cursor=request.cursor??0,max=request.maxBytes??65536;if(!Number.isSafeInteger(cursor)||cursor<0||cursor>sequence||!Number.isSafeInteger(max)||max<CHUNK||max>262144)fail('invalid_cursor');const floor=request.actor==='agent'?readFloor:0,after=Math.max(cursor,floor),first=ring[0]?.sequence??sequence+1,dropped=after<first-1;let bytes=0,output=[];for(const item of ring){if(item.sequence<=after)continue;const n=Buffer.byteLength(item.data);if(bytes+n>max||output.length>=MAX_READ_CHUNKS)break;output.push({...item});bytes+=n;}return{state:state(),chunks:output,cursor:output.at(-1)?.sequence??Math.max(after,first-1),dropped};},
  input(request){
   exact(request,['actor','scope','ownerEpoch','requestId','data','inputSequence'],['actor','ownerEpoch','requestId','data']);authorize(request,true);
   if(typeof request.requestId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(request.requestId)||!bounded(request.data,8192)||!request.data)fail('invalid_input');
   const digest=createHash('sha256').update(JSON.stringify([request.actor,request.actor==='agent'?scopeKey(request.scope):null,request.data])).digest('hex');
   const seq=request.inputSequence;
   if(seq!==undefined){
    if(request.actor!=='human'||!Number.isSafeInteger(seq)||seq<1)fail('invalid_input');
    if(seq===humanInputSequence&&lastHumanInput?.requestId===request.requestId&&lastHumanInput.digest===digest)return {...lastHumanInput.result,duplicate:true};
    if(seq!==humanInputSequence+1)fail('request_changed',409);
   }else{
    const prior=requests.get(request.requestId);if(prior){if(prior.digest!==digest)fail('request_changed',409);return {...prior.result,duplicate:true};}
    if(requests.size>=2048)fail('request_limit',429);
   }
   service.flushPublic();shellReady=false;shellTail='';try{terminal.write(request.data);}catch{fail('input_failed',502);}
   const result={accepted:true,id,ownerEpoch,requestId:request.requestId,...seq!==undefined?{inputSequence:seq}:{}};
   if(seq===undefined)requests.set(request.requestId,{digest,result});else{humanInputSequence=seq;lastHumanInput={requestId:request.requestId,digest,result};}
   return result;
  },
  owner(request){exact(request,['owner','ownerEpoch','scope'],['owner','ownerEpoch']);available();if(service.active())fail('service_active',423);if(!['human','agent'].includes(request.owner)||request.ownerEpoch!==ownerEpoch)fail('owner_changed',409);const next=request.owner==='agent'?terminalScope(request.scope):null;if(request.owner==='human'&&request.scope!==undefined)fail('invalid_scope');service.flushPublic();owner=request.owner;scope=next;ownerEpoch++;readFloor=sequence;requests.clear();humanInputSequence=0;lastHumanInput=null;wakeReaders();return state();},
  resize(request){exact(request,['actor','scope','ownerEpoch','cols','rows'],['actor','ownerEpoch','cols','rows']);if(service.active())fail('service_active',423);authorize(request);available();if(!Number.isInteger(request.cols)||request.cols<10||request.cols>500||!Number.isInteger(request.rows)||request.rows<2||request.rows>300)fail('invalid_size');try{terminal.resize(request.cols,request.rows);dimensions={cols:request.cols,rows:request.rows};}catch{fail('resize_failed',502);}return{resized:true,id};},
  close(request){exact(request,['actor','scope','ownerEpoch'],['actor','ownerEpoch']);if(!['human','agent'].includes(request.actor)||!Number.isSafeInteger(request.ownerEpoch))fail('invalid_request');if(request.actor==='agent'&&(!request.scope||scopeKey(request.scope)!==scopeKey(scope)))fail('scope_mismatch',403);if(request.ownerEpoch!==ownerEpoch)fail('owner_changed',409);if(!closed){closed=true;ownerEpoch++;}service.dispose();try{terminate();}catch{fail('close_failed',502);}return state();},
  serviceStart:service.start,serviceRequest:service.request,serviceStop:service.stop,serviceCancelStart:service.cancelStart,serviceState:()=>({...state(),...service.state()}),
  dispose(){if(!closed){closed=true;ownerEpoch++;}service.dispose();try{terminate();}catch{}return state();},
  bufferedBytes:()=>ringBytes
 };
}
