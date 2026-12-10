import fs from 'node:fs';
import path from 'node:path';
import {newerRelease,validateDesktopCompatibility,validReleaseVersion} from '../desktop/platform/update-release.mjs';

// A release carries the explicitly registered history, not text scraped from worker docs.
export function readDesktopCompatibility(target, file=new URL('../installation/desktop-compatibility.json',import.meta.url)) {
  if (!validReleaseVersion(target)) throw Error('Invalid target desktop version');
  const source=JSON.parse(fs.readFileSync(file,'utf8'));
  if (!Array.isArray(source)) throw Error('Invalid desktop compatibility registry');
  return validateDesktopCompatibility(source,'999999.999999.999999').filter(entry=>!newerRelease(entry.introducedIn,target));
}

// Passed in the spawned process environment, so the review needs no temp script
// that would be deleted when NSIS exits. Neither the reviewer nor its buttons run setup.
const detachedReview=Buffer.from(`
Add-Type -AssemblyName System.Windows.Forms
$notes = @(0..15 | ForEach-Object { [Environment]::GetEnvironmentVariable('AIMLAB_REVIEW_NOTE_' + $_) } | Where-Object { $_ })
if (!$notes.Count) { exit 1 }
if ($env:AIMLAB_REVIEW_LANGUAGE -eq '2052') {
  $lead = '已停止自动交接，以便您核对更新影响。原桌面保持打开；旧更新器可能显示未能准备安装，这不表示已尝试安装。'
  $tail = '取消可保持现状。确定打开官方发布页：下载 Windows 安装程序，准备好后手动关闭桌面并运行该安装包。'
  $title = 'AIMatterLab 更新影响'
} else {
  $lead = 'Automatic handoff was stopped so you can review the update impact. Your desktop stays open. The old updater may report that setup could not prepare; installation was not attempted.'
  $tail = 'Cancel to keep working. Choose OK to open the official release page, download Windows Setup, and manually close the desktop before running Setup when you are ready.'
  $title = 'AIMatterLab update impact'
}
$body = (@($lead) + $notes + @($tail)) -join ([Environment]::NewLine * 2)
$top = New-Object System.Windows.Forms.Form
$top.TopMost = $true
try {
  $result = [System.Windows.Forms.MessageBox]::Show($top,$body,$title,'OKCancel','Warning','Button2')
  if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $env:AIMLAB_REVIEW_RELEASE -cmatch '^\\d{1,6}\\.\\d{1,6}\\.\\d{1,6}$') {
    Start-Process ('https://github.com/tensor4627/AIMatterLab/releases/tag/v' + $env:AIMLAB_REVIEW_RELEASE)
  }
} finally { $top.Dispose() }
`,'utf16le').toString('base64');

export function installerNoticeSource(entries) {
  if (!entries.length) return '';
  const quote=value=>'"'+value.replaceAll('$',()=> '$$').replaceAll('"','$\\"')+'"';
  return ['!define STUDIO_DESKTOP_COMPATIBILITY_NOTICE',
    `!if \u0024{NSIS_MAX_STRLEN} < ${detachedReview.length+512}`,
    '!error "NSIS string limit cannot hold the detached desktop review command"',
    '!endif',
    `!define AIMLAB_REVIEW_COMMAND "${detachedReview}"`,
    '!ifndef AIMLAB_REVIEW_EXECUTE',
    '!define AIMLAB_REVIEW_EXECUTE `Exec \'"$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe" -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${AIMLAB_REVIEW_COMMAND}\'`',
    '!endif',
    ...entries.flatMap((entry,index)=>[`LangString DesktopCompatibility${index} 2052 ${quote(entry.zh)}`,
      `LangString DesktopCompatibility${index} 1033 ${quote(entry.en)}`]),
    '!macro showApplicableDesktopCompatibility INSTALLED PREVIEW INTERACTIVE',
    'StrCpy $R4 0',
    // Clear unused slots too, so inherited values cannot add unregistered notices.
    '${If} "${INTERACTIVE}" == "handoff"',
    ...Array.from({length:16},(_,index)=>`  System::Call 'kernel32::SetEnvironmentVariableW(w "AIMLAB_REVIEW_NOTE_${index}", p 0)'`),
    '${EndIf}',
    ...entries.flatMap((entry,index)=>[
      `\u0024{VersionCompare} "\u0024{INSTALLED}" "${entry.introducedIn}" $R7`,
      '${If} $R7 == 0',
      '  StrCpy $R7 ${PREVIEW}',
      '  IntOp $R7 $R7 * 2',
      '${EndIf}',
      '${If} $R7 == 2',
      `  \u0024{If} "\u0024{INTERACTIVE}" == "1"`,
      `    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(DesktopCompatibility${index})" IDOK +3`,
      '    SetErrorLevel 2',
      '    Abort',
      '    SetErrorLevel 0',
      '  ${ElseIf} "${INTERACTIVE}" == "handoff"',
      `    System::Call 'kernel32::SetEnvironmentVariableW(w "AIMLAB_REVIEW_NOTE_${index}", w "$(DesktopCompatibility${index})")'`,
      '    StrCpy $R4 1',
      '  \u0024{Else}',
      `    DetailPrint "$(DesktopCompatibility${index})"`,
      '  \u0024{EndIf}',
      '\u0024{EndIf}',
    ]),
    '${If} "${INTERACTIVE}" == "handoff"',
    '${AndIf} $R4 == 1',
    `  System::Call 'kernel32::SetEnvironmentVariableW(w "AIMLAB_REVIEW_LANGUAGE", w "$LANGUAGE")'`,
    `  System::Call 'kernel32::SetEnvironmentVariableW(w "AIMLAB_REVIEW_RELEASE", w "${'${VERSION}'}")'`,
    '  ClearErrors',
    '  ${AIMLAB_REVIEW_EXECUTE}',
    '  ${If} ${Errors}',
    '    SetErrorLevel 1',
    '  ${Else}',
    '    SetErrorLevel 2',
    '  ${EndIf}',
    '  Quit',
    '${EndIf}',
    '!macroend','',
  ].join('\n');
}

export function readPackagedDesktopCompatibility(root,target) {
  const entries=readDesktopCompatibility(target,path.join(root,'installation','desktop-compatibility.json'));
  const file=path.join(root,'.studio','installer',`${target}-desktop-compatibility.nsh`);
  // afterPack writes this UTF-8 BOM even when there are no notices.
  const expected=Buffer.from('\uFEFF'+installerNoticeSource(entries),'utf8');
  let actual;
  try {
    actual=fs.readFileSync(file);
  } catch (error) {
    throw Error(`Cannot read packaged desktop compatibility notice: ${file}`,{cause:error});
  }
  if (!actual.equals(expected)) throw Error(`Packaged desktop compatibility notice differs from the registry: ${file}`);
  return entries;
}
