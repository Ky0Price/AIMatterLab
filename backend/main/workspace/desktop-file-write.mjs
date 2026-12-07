import {spawn} from 'node:child_process';
import {constants} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
// Hold the canonical directory chain without FILE_SHARE_DELETE. A junction or directory swap
// during approval cannot redirect a create/replace outside the reviewed directory.
const windowsWriter=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class DirectoryLock {
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
 public static extern SafeFileHandle CreateFile(string path,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
}
'@
[Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false)
function FileDigest($name){
 $f=[IO.File]::OpenRead($name)
 $hash=[Security.Cryptography.SHA256]::Create()
 try{return [BitConverter]::ToString($hash.ComputeHash($f)).Replace('-','')}finally{$f.Dispose();$hash.Dispose()}
}
$request=[Console]::ReadLine() | ConvertFrom-Json
$target=[string]$request.path
$directory=[IO.DirectoryInfo][IO.Path]::GetDirectoryName($target)
$chain=New-Object System.Collections.Stack
while($directory){$chain.Push($directory.FullName);$directory=$directory.Parent}
$locks=New-Object System.Collections.ArrayList
$tmp=$null
try {
 while($chain.Count){
  $component=$chain.Pop()
  $h=[DirectoryLock]::CreateFile($component,0,3,[IntPtr]::Zero,3,0x02200000,[IntPtr]::Zero)
  if($h.IsInvalid){throw ("Cannot pin directory "+$component+" (win32 "+[Runtime.InteropServices.Marshal]::GetLastWin32Error()+")")}
  [void]$locks.Add($h)
  if(([IO.File]::GetAttributes($component) -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'Destination directory changed'}
 }
 if([IO.File]::Exists($target)){
  if($null -eq $request.expected -or ([IO.File]::GetAttributes($target) -band [IO.FileAttributes]::ReparsePoint)){throw 'Destination changed'}
  if((FileDigest $target) -ne $request.expected){throw 'Destination contents changed'}
 }elseif($null -ne $request.expected){throw 'Destination no longer exists'}
 $tmp=[IO.Path]::Combine([IO.Path]::GetDirectoryName($target),'.aimatterlab-'+[guid]::NewGuid().ToString('N'))
 $bytes=[Convert]::FromBase64String($request.bytes)
 $f=New-Object IO.FileStream($tmp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$f.Write($bytes,0,$bytes.Length);$f.Flush($true)}finally{$f.Dispose()}
 [Console]::WriteLine('ready')
 if([Console]::ReadLine() -ne 'commit'){exit 2}
 if($null -eq $request.expected){[IO.File]::Move($tmp,$target)}
 else{
  if((FileDigest $target) -ne $request.expected){throw 'Destination contents changed'}
  [IO.File]::Replace($tmp,$target,[NullString]::Value)
 }
 [Console]::WriteLine('written')
}finally{
 if($tmp -and [IO.File]::Exists($tmp)){[IO.File]::Delete($tmp)}
 foreach($h in $locks){$h.Dispose()}
}`;

export async function replaceDesktopFile(target,bytes,expected,check,onDispatch){
 const directory=path.dirname(target),base=path.basename(target);
 if(process.platform==='win32'){
  const executable=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve,reject)=>{
   const child=spawn(executable,['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(windowsWriter,'utf16le').toString('base64')],{windowsHide:true,stdio:'pipe'});
   const timer=setTimeout(()=>child.kill(),30000);timer.unref?.();
   let out='',err='',sent=false,guardError;
   child.stdin.on('error',()=>{});
   child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
   child.stdout.on('data',s=>{
    out=(out+s).slice(-256);
    if(sent||!out.includes('ready\r\n'))return;
    try{check();onDispatch();sent=true;child.stdin.end('commit\n');}catch(error){guardError=error;child.stdin.end();}
   });
   child.stderr.on('data',s=>{err=(err+s).slice(-1200);});
   child.once('error',error=>{clearTimeout(timer);reject(error);});
   child.once('close',code=>{
    clearTimeout(timer);
    if(code===0&&out.includes('written'))resolve();
    else reject(guardError??Object.assign(Error(/contents changed|Destination changed/i.test(err)?'Destination contents changed':'The desktop file write could not be confirmed: '+err.slice(-1000)),{operationDispatched:sent}));
   });
   child.stdin.write(JSON.stringify({path:target,bytes:bytes.toString('base64'),expected})+'\n');
  });
 }
 if(process.platform!=='linux')throw Error('This host has no supported directory-pinned file writer');
 const dir=await fs.open(directory,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 const anchor='/proc/self/fd/'+dir.fd,temp=path.join(anchor,'.aimatterlab-'+randomUUID()),file=path.join(anchor,base);
 let created=false;
 try{
  if(await fs.realpath(anchor)!==directory)throw Error('Destination directory changed');
  const handle=await fs.open(temp,'wx',0o600);created=true;
  try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
  if(expected!==null){
   const previous=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
   try{const stat=await previous.stat();if(!stat.isFile()||stat.nlink!==1||stat.size>262144||digest(await previous.readFile())!==expected)throw Error('Destination contents changed');}finally{await previous.close();}
  }
  if(await fs.realpath(anchor)!==directory)throw Error('Destination directory changed');
  check();onDispatch();
  if(expected===null)await fs.link(temp,file);
  else{await fs.rename(temp,file);created=false;}
 }finally{
  try{if(created)await fs.unlink(temp);}finally{await dir.close();}
 }
}
