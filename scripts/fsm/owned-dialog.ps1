param(
 [Parameter(Mandatory=$true)][long]$OwnerHandle,
 [Parameter(Mandatory=$true)][uint32]$ExpectedProcess,
 [Parameter(Mandatory=$true)][ValidateSet('Photograph','Cancel')][string]$Operation,
 [Parameter(Mandatory=$true)][string]$CancelLabel,
 [Parameter(Mandatory=$true)][string]$InstallLabel,
 [Parameter(Mandatory=$true)][string]$PackageName,
 [string]$OutputFile
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Diagnostics;
using System.Collections.Generic;
public static class FixtureWindow {
 [StructLayout(LayoutKind.Sequential)] public struct Bounds { public int left,top,right,bottom; }
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr handle);
 [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr handle,uint command);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr handle,uint flags);
 public delegate bool EnumProc(IntPtr handle, IntPtr param);
 [DllImport("user32.dll")] public static extern bool EnumThreadWindows(uint thread,EnumProc callback,IntPtr param);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle,out uint process);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr handle,out Bounds bounds);
 [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr handle,IntPtr dc,uint flags);
 [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr handle,uint msg,IntPtr argument,IntPtr unused);
 public static bool ClickCancelCommand(IntPtr owner,IntPtr dialog,uint pid,int verifiedCancelId) {
  return Owned(owner,dialog,pid) && PostMessage(dialog,0x0400+102,new IntPtr(verifiedCancelId),IntPtr.Zero);
 }
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr handle,StringBuilder name,int length);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
 public static bool Owned(IntPtr owner,IntPtr popup,uint pid) {
  uint a,b; GetWindowThreadProcessId(owner,out a);GetWindowThreadProcessId(popup,out b);
  if(a!=pid||b!=pid||popup==IntPtr.Zero||owner==popup||!IsWindowVisible(popup))return false;
  if(GetWindow(popup,4)!=owner && GetAncestor(popup,3)!=owner)return false;
  var cls=new StringBuilder(64);GetClassName(popup,cls,cls.Capacity);return cls.ToString()=="#32770";
 }
 public static IntPtr FindOwnedDialog(IntPtr owner,uint pid) {
  uint actual;GetWindowThreadProcessId(owner,out actual);
  if(actual!=pid)throw new Exception("Expected owner process "+pid+"; actual "+actual);
  IntPtr match=IntPtr.Zero;
  foreach(ProcessThread thread in Process.GetProcessById((int)pid).Threads) {
   EnumThreadWindows((uint)thread.Id,delegate(IntPtr h,IntPtr arg){if(Owned(owner,h,pid)){match=h;return false;}return true;},IntPtr.Zero);
   if(match!=IntPtr.Zero)break;
  }
  return match;
 }
 public static string FixtureWindowClasses(uint pid) {
  var list=new List<string>();
  foreach(ProcessThread thread in Process.GetProcessById((int)pid).Threads) {
   EnumThreadWindows((uint)thread.Id,delegate(IntPtr h,IntPtr arg){if(IsWindowVisible(h)){var cls=new StringBuilder(64);GetClassName(h,cls,cls.Capacity);list.Add(cls+"("+h+", owner="+GetWindow(h,4)+", root="+GetAncestor(h,3)+")");}return true;},IntPtr.Zero);
  }
  return string.Join(", ",list);
 }
}
'@
[void][FixtureWindow]::SetProcessDPIAware()
$owner=[IntPtr]::new($OwnerHandle)
$deadline=[DateTime]::UtcNow.AddSeconds(12)
do {
 $dialog=[FixtureWindow]::GetLastActivePopup($owner)
 if([FixtureWindow]::Owned($owner,$dialog,$ExpectedProcess)){break}
 $dialog=[FixtureWindow]::GetWindow($owner,6)
 if([FixtureWindow]::Owned($owner,$dialog,$ExpectedProcess)){break}
 $dialog=[FixtureWindow]::FindOwnedDialog($owner,$ExpectedProcess)
 if([FixtureWindow]::Owned($owner,$dialog,$ExpectedProcess)){break}
 Start-Sleep -Milliseconds 80
} while([DateTime]::UtcNow -lt $deadline)
if(![FixtureWindow]::Owned($owner,$dialog,$ExpectedProcess)){throw "No native dialog for owner $owner. Fixture window classes: $([FixtureWindow]::FixtureWindowClasses($ExpectedProcess))"}
$root=[System.Windows.Automation.AutomationElement]::FromHandle($dialog)
$controls=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
$cancel=$null
$cancelCommand=0
$install=$false
$package=$false
$observed=@()
foreach($el in $controls) {
 $name=$el.Current.Name.Trim().Replace('&','')
 $observed+=@{name=$name;type=$el.Current.ControlType.ProgrammaticName;id=$el.Current.AutomationId}
 if($name.Contains($PackageName)){$package=$true}
 if($el.Current.AutomationId -notmatch '^CommandLink_(\d+)$'){continue}
 if($name -eq $CancelLabel){$cancel=$el;$cancelCommand=[int]$Matches[1]}
 if($name -eq $InstallLabel){$install=$true}
}
if($Operation -eq 'Photograph'){[IO.File]::WriteAllText($OutputFile+'.uia.json',($observed|ConvertTo-Json -Compress))}
if(!$cancel -or !$install -or !$package){throw "Owned dialog does not match all package confirmation identifiers. Cancel=$([bool]$cancel) Install=$install Package=$package"}
if(![FixtureWindow]::Owned($owner,$dialog,$ExpectedProcess)){throw 'Fixture dialog changed.'}
if($Operation -eq 'Cancel'){
 if(![FixtureWindow]::ClickCancelCommand($owner,$dialog,$ExpectedProcess,$cancelCommand)){throw 'Verified cancel command could not be dispatched to its owner.'}
} else {
 $rect=[FixtureWindow+Bounds]::new()
 if(![FixtureWindow]::GetWindowRect($dialog,[ref]$rect)){throw 'No dialog bounds.'}
 $width=$rect.right-$rect.left
 $height=$rect.bottom-$rect.top
 if($width -le 0 -or $height -le 0){throw 'Invalid dialog bounds.'}
 $image=[Drawing.Bitmap]::new($width,$height)
 try{
  $graphics=[Drawing.Graphics]::FromImage($image)
  try{
   $dc=$graphics.GetHdc()
   try{if(![FixtureWindow]::PrintWindow($dialog,$dc,2)){throw 'PrintWindow did not render this dialog.'}}finally{$graphics.ReleaseHdc($dc)}
  }finally{$graphics.Dispose()}
  $tones=[Collections.Generic.HashSet[int]]::new()
  for($x=0;$x -lt $width;$x+=5){for($y=0;$y -lt $height;$y+=5){[void]$tones.Add($image.GetPixel($x,$y).ToArgb())}}
  if($tones.Count -lt 12){throw 'Captured native dialog has no legible content.'}
  $image.Save($OutputFile,[Drawing.Imaging.ImageFormat]::Jpeg)
 }finally{$image.Dispose()}
}
[pscustomobject]@{ownerProcess=$ExpectedProcess;owner=$OwnerHandle;dialog=$dialog.ToInt64();operation=$Operation;cancelLabelVerified=$true;installLabelVerified=$true;packageVerified=$true}|ConvertTo-Json -Compress
