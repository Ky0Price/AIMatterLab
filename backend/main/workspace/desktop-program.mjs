import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const limit=32768;
const unavailable=message=>Object.assign(Error(message),{operationNotStarted:true});
const driver=`
import json,os,signal,subprocess,sys,tempfile
record=json.loads(sys.stdin.readline())
req=record['request']
req['namespaces']={name:os.readlink('/proc/self/ns/'+name) for name in ('user','mnt','pid','net','ipc')}
with tempfile.TemporaryDirectory(prefix='aimatterlab-isolation-') as jail:
 try:
  proc=subprocess.Popen(['/usr/bin/unshare','--user','--map-root-user','--mount','--pid','--fork','--kill-child=KILL','--net','--ipc','--propagation','private','--','/usr/bin/python3','-I','-c',record['helper'],jail],stdin=subprocess.PIPE,env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','HOME':'/tmp','TMPDIR':'/tmp'})
  try: proc.communicate(input=json.dumps(req).encode(),timeout=req['timeout'])
  except subprocess.TimeoutExpired:
   proc.kill();proc.wait();print('AIMatterLab desktop run time limit',file=sys.stderr);sys.exit(124)
  sys.exit(proc.returncode)
 except OSError as error:
  print('AIMatterLab workspace isolation unavailable: '+str(error),file=sys.stderr);sys.exit(125)`;

/** Each process gets private kernel namespaces and mounts; it cannot change another desktop sandbox policy. */
export async function runDesktopProgram({root,program,args,systemProgram,protectedRoots,readOnlyRoots=[],files=[],distribution,timeout,signal,check,onDispatch}){
 const windows=process.platform==='win32';
 if(!windows&&process.platform!=='linux')throw unavailable('This host has no supported local program runner.');
 const isWindowsNative=windows&&(/^[A-Za-z]:[\\/]/.test(program)||/\.(?:exe|com|cmd|bat|ps1)$/i.test(program));
 if(isWindowsNative){
  check();
  return new Promise((resolve,reject)=>{
   let stdout=Buffer.alloc(0),stderr=Buffer.alloc(0),truncated=false,interrupted=false;
   const collect=(prior,chunk)=>{if(prior.length+chunk.length>limit)truncated=true;return Buffer.concat([prior,chunk.subarray(0,Math.max(0,limit-prior.length))]);};
   const resolvedArgs=args.map(arg=>{const match=files.find(f=>f.argument===arg);return match?match.path:arg;});
   const runner=spawn(program,resolvedArgs,{cwd:root,env:process.env,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});
   runner.once('spawn',()=>{try{check();onDispatch();}catch{runner.kill();}});
   runner.stdout.on('data',chunk=>{stdout=collect(stdout,chunk);});
   runner.stderr.on('data',chunk=>{stderr=collect(stderr,chunk);});
   const stop=()=>{interrupted=true;runner.kill();};
   const timer=setTimeout(stop,Math.max(1,timeout)*1000);timer.unref?.();
   const guardTimer=setInterval(()=>{try{check();}catch{stop();}},250);guardTimer.unref?.();
   signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
   function finish(){clearTimeout(timer);clearInterval(guardTimer);signal?.removeEventListener('abort',stop);}
   runner.once('error',error=>{finish();reject(unavailable('Local Windows runner could not start: '+error.message));});
   runner.once('close',(code,killed)=>{
    finish();
    if(interrupted||killed||code===null){resolve({status:'unknown',operation_state:'unconfirmed',automatic_retry:false});return;}
    resolve({status:code===0?'completed':'failed',operation_state:'finished',exit_code:code,stdout:stdout.toString('utf8'),stderr:stderr.toString('utf8'),truncated,runtime:'windows-native',cwd:root});
   });
  });
 }
 if(windows&&!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(distribution??''))throw unavailable('Select the installed WSL distribution for local Linux program execution.');
 const marker='aimatterlab-workspace-'+randomUUID();
 const helper=await fs.readFile(new URL('./desktop-program-sandbox.py',import.meta.url),'utf8');
 const executable=windows?path.join(process.env.SystemRoot,'System32','wsl.exe'):'/usr/bin/python3';
 const launch=windows?['--distribution',distribution,'--exec','/usr/bin/python3','-I','-c',driver]:['-I','-c',driver];
 const env=windows?Object.fromEntries(['SystemRoot','WINDIR','USERPROFILE','LOCALAPPDATA','ProgramData'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])):
  {PATH:'/usr/bin:/bin',LANG:'C.UTF-8'};
 check();
 return new Promise((resolve,reject)=>{
  let stdout=Buffer.alloc(0),stderr=Buffer.alloc(0),truncated=false,interrupted=false;
  const collect=(prior,chunk)=>{if(prior.length+chunk.length>limit)truncated=true;return Buffer.concat([prior,chunk.subarray(0,Math.max(0,limit-prior.length))]);};
  const runner=spawn(executable,launch,{cwd:windows?path.join(env.SystemRoot,'System32'):'/',env,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
  runner.stdin.on('error',()=>{});
  runner.once('spawn',()=>{
   try{check();onDispatch();runner.stdin.end(JSON.stringify({helper,request:{root,windows,program,args,protectedRoots,readOnlyRoots,files,timeout,marker,systemPrograms:systemProgram?[program]:[]}})+'\n');}
   catch{runner.stdin.end();runner.kill();}
  });
  runner.stdout.on('data',chunk=>{stdout=collect(stdout,chunk);});
  runner.stderr.on('data',chunk=>{stderr=collect(stderr,chunk);});
  const stop=()=>{interrupted=true;runner.kill();};
  const timer=setTimeout(stop,(timeout+10)*1000);timer.unref?.();
  const guardTimer=setInterval(()=>{try{check();}catch{stop();}},250);guardTimer.unref?.();
  signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)stop();
  function finish(){clearTimeout(timer);clearInterval(guardTimer);signal?.removeEventListener('abort',stop);}
  runner.once('error',error=>{finish();reject(unavailable('Local Linux runner could not start: '+error.message));});
  runner.once('close',(code,killed)=>{
   finish();
   const output=stdout.toString().replaceAll('\r\n','\n'),start=output.indexOf(marker+'\n');
   if(interrupted||killed||code===124||code===null){resolve({status:'unknown',operation_state:'unconfirmed',automatic_retry:false});return;}
   if(start<0){
    const diagnostic=(stderr.toString()||output.replaceAll('\0','')).slice(-1200);
    // The trusted first-stage verifier precedes every program. Only report known launch failures as not started.
    if(code===125||/isolation unavailable|unshare:|setpriv:|Wsl\/|WslRegisterDistribution|WSL_E_|python3.*not found|execvpe.*failed/i.test(diagnostic))reject(unavailable('The selected local Linux sandbox did not start the program: '+diagnostic));
    else resolve({status:'unknown',operation_state:'unconfirmed',automatic_retry:false});
    return;
   }
   resolve({status:code===0?'completed':'failed',operation_state:'finished',exit_code:code,stdout:output.slice(start+marker.length+1),stderr:stderr.toString(),truncated,
    runtime:windows?'wsl':'linux',...(windows?{distribution}:{}),cwd:'/workspace'});
  });
 });
}
