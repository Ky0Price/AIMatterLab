import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {installerNoticeSource,readDesktopCompatibility} from '../../scripts/worker-compatibility-notice.mjs';

const compiler=process.platform==='win32'&&process.env.AIMLAB_TEST_MAKENSIS;
const exe=(directory,name)=>path.join(directory,name+'.exe');
const launch=(file,args)=>{
  const child=spawn(file,args,{stdio:'ignore',windowsHide:true});
  const exit=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
  return Object.assign(exit,{pid:child.pid});
};
async function until(read,limit=10000){
  const end=Date.now()+limit;
  do { try { const found=await read(); if(found)return found; } catch(error) { if(error.code!=='ENOENT')throw error; } await delay(80); } while(Date.now()<end);
  assert.fail('Timed out waiting for isolated fixture');
}

// Real NSIS control flow, with only the spawned review UI and the post-handoff
// setup boundary replaced. The reviewer runs independently and is instructed by
// a test file instead of showing native dialogs or opening a browser.
test('old NSIS handoff exits before restart.ready while detached review can outlive the old desktop deadline',
  {skip:!compiler,timeout:100000},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'aimlab-nsis-handoff-'));
  const evidence={handoffs:[],productionGui:'not_run',realInstaller:'not_run'};
  const nsisHeader=execFileSync(compiler,['/HDRINFO'],{encoding:'utf8',windowsHide:true});
  evidence.nsisStringLimit=Number(/NSIS_MAX_STRLEN=(\d+)/.exec(nsisHeader)?.[1]);
  assert(evidence.nsisStringLimit>=8192);
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const emit=(name,source)=>fs.writeFile(path.join(dir,name),'\uFEFF'+source);
  const notices=readDesktopCompatibility('0.3.7');
  const generated=installerNoticeSource(notices);
  const invokeSource=review=>String.raw`
Unicode true
Name "AIMatterLab isolated handoff test"
RequestExecutionLevel user
SilentInstall silent
!include LogicLib.nsh
!include FileFunc.nsh
!include WordFunc.nsh
!define VERSION "0.3.7"
${review?`!define AIMLAB_REVIEW_EXECUTE \`Exec '"$EXEDIR\\review.exe"'\``:''}
!include "notices.nsh"
OutFile "${review?'setup.exe':'production-compile-only.exe'}"
Section
 §{GetParameters} $R0
 §{GetOptions} $R0 "/current=" $R6
 §{GetOptions} $R0 "/mode=" $R1
 §{If} $R1 != "reviewed"
  !insertmacro showApplicableDesktopCompatibility $R6 0 $R1
 §{EndIf}
 FileOpen $R9 "$EXEDIR\restart.ready" w
 FileClose $R9
SectionEnd`.replaceAll('§','$');
  await emit('notices.nsh',generated);
  await emit('setup.nsi',invokeSource(true));
  await emit('production-compile-only.nsi',invokeSource(false));
  await emit('review.nsi',String.raw`
Unicode true
Name "AIMatterLab isolated reviewer"
RequestExecutionLevel user
SilentInstall silent
!include LogicLib.nsh
OutFile "review.exe"
Section
 ReadEnvStr $R0 AIMLAB_REVIEW_NOTE_0
 ReadEnvStr $R1 AIMLAB_REVIEW_NOTE_1
 ReadEnvStr $R2 AIMLAB_REVIEW_NOTE_2
 ReadEnvStr $R3 AIMLAB_REVIEW_NOTE_15
 ReadEnvStr $R4 AIMLAB_REVIEW_RELEASE
 FileOpen $R9 "$EXEDIR\review.started" w
 FileWrite $R9 "$R0|$R1|$R2|$R3|$R4"
 FileClose $R9
 StrCpy $R8 0
 §{Do}
  §{If} §{FileExists} "$EXEDIR\review.choice"
   FileOpen $R9 "$EXEDIR\review.choice" r
   FileRead $R9 $R0
   FileClose $R9
   FileOpen $R9 "$EXEDIR\review.finished" w
   FileWrite $R9 "$R0"
   FileClose $R9
   Quit
  §{EndIf}
  Sleep 100
  IntOp $R8 $R8 + 1
 §{LoopUntil} $R8 >= 750
SectionEnd`.replaceAll('§','$'));
  for(const name of ['setup','review','production-compile-only'])execFileSync(compiler,['/V2',name+'.nsi'],{cwd:dir,stdio:'pipe',windowsHide:true});
  // Also ensure the exact encoded production launch is parseable without launching a GUI.
  const encoded=/!define AIMLAB_REVIEW_COMMAND "([^"]+)"/.exec(generated)[1];
  const script=Buffer.from(encoded,'base64').toString('utf16le');
  evidence.encodedLength=encoded.length;
  assert(encoded.length+512<evidence.nsisStringLimit);
  assert.match(script,/MessageBox\]::Show/);
  assert.match(script,/https:\/\/github\.com\/tensor4627\/AIMatterLab\/releases\/tag\/v/);
  await fs.writeFile(path.join(dir,'review-source.txt'),script);
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$tokens=$null;$errors=$null;[void][System.Management.Automation.Language.Parser]::ParseInput([IO.File]::ReadAllText('review-source.txt'),[ref]$tokens,[ref]$errors);if($errors.Count){exit 1}"],{cwd:dir,stdio:'pipe',windowsHide:true});
  const file=name=>path.join(dir,name), exists=name=>fs.stat(file(name)).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  // WH_CBT is not needed: find only the process spawned by this exact fixture
  // and inspect its own dialog controls. Cancel without opening the release page.
  if(process.env.AIMLAB_TEST_NATIVE_DIALOG==='1'){
    const script=String.raw`
param([int]$ParentPid)
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ReviewDialog {
 public delegate bool Each(IntPtr window, IntPtr state);
 [DllImport("user32.dll")] public static extern bool EnumWindows(Each cb, IntPtr state);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr window, Each cb, IntPtr state);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int count);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint msg, IntPtr w, IntPtr l);
 public static string Text(IntPtr hwnd) {
  var sb=new System.Text.StringBuilder(4096); GetWindowText(hwnd,sb,sb.Capacity); return sb.ToString();
 }
 public static string ReadAndCancel(uint pid) {
  string answer=null;
  EnumWindows((window,unused)=>{
   uint id; GetWindowThreadProcessId(window,out id);
   if(id!=pid || !Text(window).StartsWith("AIMatterLab ")) return true;
   EnumChildWindows(window,(child,state)=>{
    var text=Text(child);
    if(text.Contains("0.3.7") && text.Contains("WSL")) answer=text;
    return true;
   },IntPtr.Zero);
   // WM_COMMAND / IDCANCEL. Never press OK or touch other processes/windows.
   if(answer!=null) PostMessage(window,0x111,(IntPtr)2,IntPtr.Zero);
   return answer==null;
  },IntPtr.Zero);
  return answer;
 }
}
'@
$end=[DateTime]::UtcNow.AddSeconds(12)
while([DateTime]::UtcNow -lt $end){
 $p=Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' and ParentProcessId = $ParentPid" | Where-Object { $_.CommandLine -match 'EncodedCommand' } | Select-Object -First 1
 if($p){
  $text=[ReviewDialog]::ReadAndCancel($p.ProcessId)
  if($text){
   [Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
   [Console]::Write($text)
   (Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue) | Wait-Process -Timeout 5
   exit 0
  }
 }
 Start-Sleep -Milliseconds 100
}
exit 1
`;
    await emit('inspect-dialog.ps1',script);
    const native=launch(exe(dir,'production-compile-only'),['/mode=handoff','/current=0.3.6']);
    // The native UI is opt-in for interactive Windows desktop runners only.
    const text=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',file('inspect-dialog.ps1'),String(native.pid)],{cwd:dir,encoding:'utf8',windowsHide:true,timeout:20000});
    assert.equal(await native,2);
    assert.equal(await exists('restart.ready'),false);
    const english=text.includes(notices.at(-1).en);
    assert(english||text.includes(notices.at(-1).zh));
    assert(text.includes(english?'installation was not attempted':'不表示已尝试安装'));
    assert(!text.includes(notices[0].en)&&!text.includes(notices[0].zh));
    evidence.productionGui='body verified; canceled with IDM_CANCEL (2); no external browser';
  }
  await fs.writeFile(file('pending-fixture'),'unchanged setup bytes');
  await fs.writeFile(file('old-desktop-fixture'),'unchanged desktop');
  for(const [mode,current] of [['handoff','0.3.7'],['reviewed','0.3.1'],['0','0.3.1']]){
    assert.equal(await launch(exe(dir,'setup'),[`/mode=${mode}`,`/current=${current}`]),0);
    assert(await exists('restart.ready'));assert.equal(await exists('review.started'),false);
    await fs.unlink(file('restart.ready'));
  }
  for(const [current,choice,wait] of [['0.3.1','cancel',61100],['0.3.6','confirm',0]]){
    const start=Date.now();
    assert.equal(await launch(exe(dir,'setup'),['/mode=handoff',`/current=${current}`]),2);
    const exitMs=Date.now()-start;
    assert(exitMs<10000,'Legacy caller must observe exit long before its 60s deadline');
    assert.equal(await exists('restart.ready'),false);
    const contents=await until(()=>fs.readFile(file('review.started'),'utf8'));
    const [n0,n1,n2,unregistered,target]=contents.split('|');
    assert.equal(target,'0.3.7');assert.equal(unregistered,'');
    assert.equal(Boolean(n0),current==='0.3.1');assert.equal(Boolean(n1),current==='0.3.1');assert(n2);
    await delay(wait);
    assert.equal(await exists('review.finished'),false);
    await fs.writeFile(file('review.choice'),choice);
    assert.equal(await until(()=>fs.readFile(file('review.finished'),'utf8')),choice);
    assert.equal(await exists('restart.ready'),false);
    evidence.handoffs.push({current,choice,exitMs,elapsedMs:Date.now()-start,restartReady:false});
    for(const name of ['review.started','review.choice','review.finished'])await fs.unlink(file(name));
  }
  assert.equal(await fs.readFile(file('pending-fixture'),'utf8'),'unchanged setup bytes');
  assert.equal(await fs.readFile(file('old-desktop-fixture'),'utf8'),'unchanged desktop');
  t.diagnostic(JSON.stringify(evidence));
});
