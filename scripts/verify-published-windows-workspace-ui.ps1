# Only the ordinary 0.3.7 desktop in the official in-app case. No input outside its verified window.
param(
    [Parameter(Mandatory)][ValidateSet('Inspect','Apply')][string]$Action,
    [Parameter(Mandatory)][string]$Root
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$native = Join-Path $PSScriptRoot 'verify-published-windows-workspace.ps1'
$state = [ordered]@{ status = 'blocked'; stage = 'isolated desktop scope' }
$from = '0.3.7'
$labels = $null
$scopeVerified = $false
function Refuse([string]$Reason) { throw "Desktop verifier: $Reason" }
function Assert-WorkspaceRegistration([string]$Version) {
    # Also checks official workflow identity, the exact runner-temp root and unlinked ancestors.
    $null = & $native -Action Registration -Root $Root -Version $Version
}
function Claim-Once([string]$Name) {
    $claim = [IO.File]::Open((Join-Path $Root $Name), 'CreateNew', 'Write', 'None')
    $claim.Dispose()
}
function Write-OwnJson([string]$Name, $Value) {
    $stream = [IO.File]::Open((Join-Path $Root $Name), 'CreateNew', 'Write', 'None')
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes(($Value | ConvertTo-Json -Depth 8 -Compress))
        $stream.Write($bytes, 0, $bytes.Length)
    } finally { $stream.Dispose() }
}
function Read-OwnJson([string]$Name) {
    $file = Get-Item -LiteralPath (Join-Path $Root $Name) -Force
    if ($file -isnot [IO.FileInfo] -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -gt 32KB) {
        Refuse 'Expected an unlinked, bounded verifier input.'
    }
    Get-Content -LiteralPath $file.FullName -Encoding UTF8 -Raw | ConvertFrom-Json
}
function Now { [DateTime]::UtcNow.ToString('o') }
function Assert-Desktop {
    if (![ReleaseDesktop]::Interactive($session)) { Refuse 'No active, unlocked WinSta0 Default desktop in the verifier session.' }
}
function Get-ExecutableHash {
    $file = Get-Item -LiteralPath $exe -Force
    if ($file -isnot [IO.FileInfo] -or $file.FullName -ine $exe -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Refuse 'The exact workspace executable is not a regular file.'
    }
    for ($dir = $file.Directory; $dir; $dir = $dir.Parent) {
        if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { Refuse 'The isolated program path changed.' }
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($exe)
    try { [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
    finally { $stream.Dispose(); $sha.Dispose() }
}
function Identify($Owner, [string]$Hash) {
    $Owner.Refresh()
    if ($Owner.HasExited -or $Owner.SessionId -ne $session -or $Owner.MainModule.FileName -ine $exe -or
        (Get-ExecutableHash) -cne $Hash) { Refuse 'The desktop process does not match the signed program bytes, session and exact path.' }
    @{ pid = $Owner.Id; session = $session; path = $Owner.MainModule.FileName; sha256 = $Hash
       startedAt = $Owner.StartTime.ToUniversalTime().ToString('o') }
}
function Window-Root($Owner, [switch]$Foreground) {
    Assert-Desktop
    try {
        $Owner.Refresh()
        if ($Owner.HasExited -or $Owner.SessionId -ne $session -or $Owner.MainModule.FileName -ine $exe) { return }
        $hwnd = $Owner.MainWindowHandle
        if (![ReleaseDesktop]::OwnedWindow($hwnd, $Owner.Id, 'Chrome_WidgetWin_1', 'AIMatterLab') -or
            ($Foreground -and [ReleaseDesktop]::GetForegroundWindow() -ne $hwnd)) { return }
        $el = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
        if ($el.Current.ProcessId -eq $Owner.Id -and $el.Current.NativeWindowHandle -eq $hwnd.ToInt32() -and !$el.Current.IsOffscreen) { $el }
    } catch {
        # The original process can exit between native reads. Never rebind to another PID.
        if (!$Owner.HasExited) { throw }
    }
}
function Elements($RootElement, $Condition) {
    if (!$RootElement) { return }
    $rootCurrent = $RootElement.Current
    if ($null -eq $rootCurrent -or $null -eq $rootCurrent.BoundingRectangle) { return }
    $ownerId = $rootCurrent.ProcessId
    $bounds = $rootCurrent.BoundingRectangle
    foreach ($el in $RootElement.FindAll([Windows.Automation.TreeScope]::Descendants, $Condition)) {
        $value = $el.Current
        if ($null -ne $value -and $null -ne $value.BoundingRectangle -and
            $value.ProcessId -eq $ownerId -and !$value.IsOffscreen -and !$value.BoundingRectangle.IsEmpty -and
            $value.BoundingRectangle.Width -gt 0 -and $value.BoundingRectangle.Height -gt 0 -and
            $bounds.Contains($value.BoundingRectangle)) { $el }
    }
}
function Named($RootElement, [string]$Name, $Type) {
    $nameCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Name)
    $typeCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $Type)
    $condition = [Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@($nameCondition, $typeCondition))
    Elements $RootElement $condition
}
function Button($RootElement, [string]$Name) {
    $hits = @(Named $RootElement $Name ([Windows.Automation.ControlType]::Button))
    if ($hits.Count -gt 1) { Refuse 'Ambiguous buttons in the verified desktop.' }
    if ($hits.Count -eq 1 -and $hits[0].Current.IsEnabled) { $hits[0] }
}
function Use-Button($Owner, $Window, $Button, [string]$Name, [switch]$ConfirmUpdate) {
    Assert-Desktop
    $pattern = $null
    $winCurrent = if ($Window) { $Window.Current } else { $null }
    $btnCurrent = if ($Button) { $Button.Current } else { $null }
    if ($null -eq $winCurrent -or !$winCurrent.IsEnabled -or $null -eq $winCurrent.BoundingRectangle -or
        $null -eq $btnCurrent -or !$btnCurrent.IsEnabled -or $btnCurrent.IsOffscreen -or $null -eq $btnCurrent.BoundingRectangle -or
        $btnCurrent.ProcessId -ne $Owner.Id -or $btnCurrent.ControlType -ne [Windows.Automation.ControlType]::Button -or
        $btnCurrent.Name -cne $Name -or !($winCurrent.BoundingRectangle.Contains($btnCurrent.BoundingRectangle)) -or
        !($Button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern))) {
        Refuse 'The exact visible button is no longer invokable in the original foreground window.'
    }
    # All selected controls descend from the original scoped window. Re-check
    # ownership and foreground after the cross-process accessibility reads.
    $hwnd = [IntPtr]::new($window.Current.NativeWindowHandle)
    if ([ReleaseDesktop]::GetForegroundWindow() -ne $hwnd -or
        ![ReleaseDesktop]::OwnedWindow($hwnd, $Owner.Id, 'Chrome_WidgetWin_1', 'AIMatterLab')) {
        Refuse 'The button or its original foreground window changed before invocation.'
    }
    if ($ConfirmUpdate) {
        Assert-Desktop
        if ([ReleaseDesktop]::GetForegroundWindow() -ne $hwnd) { Refuse 'The desktop focus changed during final approval.' }
        try { Claim-Once 'ui-apply.started' }
        catch { $state.status = 'unknown'; Refuse 'The original once-only approval could not be claimed. No retry.' }
        $state.click = @{ at = (Now); label = $Name; attempts = 1 }
        Write-OwnJson 'ui-apply-attempt.json' $state
    }
    ([Windows.Automation.InvokePattern]$pattern).Invoke()
}
function Text-Rows($Panel) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Text)
    foreach ($el in (Elements $Panel $condition)) {
        $current = $el.Current
        $name = if ($null -ne $current) { $current.Name } else { $null }
        if ($name -and $name.Trim()) { $name }
    }
}
function Row-Index([string[]]$Rows, [string]$Name) {
    $at = -1
    for ($i = 0; $i -lt $Rows.Count; $i++) {
        if ($Rows[$i] -cne $Name) { continue }
        if ($at -ge 0) { Refuse 'The update panel has ambiguous text labels.' }
        $at = $i
    }
    $at
}
function Read-Version([string[]]$Rows, [string]$Name) {
    $at = Row-Index $Rows $Name
    if ($at -ge 0 -and $at + 1 -lt $Rows.Count -and $Rows[$at + 1] -cmatch $stable) { $Rows[$at + 1] }
}
function Panel($Window) {
    # SoftwareUpdate is a labelled region. Never resolve its actions from the whole desktop.
    $regions = @(Named $Window $labels.title ([Windows.Automation.ControlType]::Group) | Where-Object {
        (Row-Index @(Text-Rows $_) $labels.current) -ge 0
    })
    if ($regions.Count -gt 1) { Refuse 'Multiple visible software update regions.' }
    if ($regions.Count -eq 1) { $regions[0] }
}
function Read-Mode([string[]]$Rows, [bool]$Downloading) {
    $found = @()
    $amountPattern = '[0-9]+\.[0-9] MiB'
    if ($Downloading) { $amountPattern += '\s*/\s*' + $amountPattern }
    foreach ($mode in @('app','delta','full')) {
        $label = $labels.modes.$mode
        $pattern = '^' + [regex]::Escape($label) + '\s*' + [regex]::Escape($labels.separator) + '\s*(' + $amountPattern + ')$'
        for ($i = 0; $i -lt $Rows.Count; $i++) {
            # Chromium can split the label, separator and amounts into adjacent text nodes.
            if (!$Rows[$i].StartsWith($label, [StringComparison]::Ordinal)) { continue }
            $line = ''
            for ($j = $i; $j -lt [Math]::Min($i + 6, $Rows.Count); $j++) {
                $line += $Rows[$j]
                if ($line -cmatch $pattern) {
                    $found += @{ index = $i; mode = $mode; label = $label; amount = $Matches[1] }
                    break
                }
            }
        }
    }
    if ($found.Count -gt 1) { Refuse 'Multiple visible update package methods.' }
    if ($found.Count -eq 1) { $found[0] }
}
function Read-Offer($Panel, [switch]$Downloading) {
    if (!$Panel) { return }
    $rows = @(Text-Rows $Panel)
    $current = Read-Version $rows $labels.current
    $target = Read-Version $rows $labels.target
    if (($current -and $current -cne $from) -or ($target -and $target -cne $spec.to)) { Refuse 'The displayed version range differs from the authorized release pair.' }
    $phase = $labels.available
    if ($Downloading) { $phase = $labels.downloading }
    $at = Row-Index $rows $phase
    if (!$current -or !$target -or $at -lt 0) { return }
    $method = Read-Mode $rows $Downloading.IsPresent
    if (!$method) { return }
    $sourceIndex = Row-Index $rows 'GitHub'
    # Load feedback may insert elapsed seconds between phase and source.
    if ($sourceIndex -le $at -or $sourceIndex -ge $method.index -or (Row-Index $rows $labels.mirror) -ge 0) {
        Refuse 'The update surface does not uniquely show GitHub as its source.'
    }
    $impact = Row-Index $rows $labels.impact
    $notes = @($spec.notices | Where-Object { $_ } | ForEach-Object { if ($labels.locale -ceq 'en') { $_.en } else { $_.zh } })
    if ($notes.Count) {
        if ($impact -le $sourceIndex -or $impact + $notes.Count + 1 -ne $method.index) {
            # 0.3.7 may not understand the signed versioned impact extension.
            # Its detached NSIS reviewer only offers a manual install; never click it.
            Refuse 'The whole registered impact is not visible in the original update panel; use manual review.'
        }
        for ($i = 0; $i -lt $notes.Count; $i++) {
            if ($rows[$impact + 1 + $i] -cne $notes[$i]) { Refuse 'The visible update impact differs from the registered signed text.' }
        }
    } elseif ($impact -ge 0) { Refuse 'Unregistered desktop update impact. No confirmation.' }
    @{ at = (Now); current = $current; target = $target; source = $rows[$sourceIndex]; mode = $method.mode
       label = $method.label; amount = $method.amount; notices = $notes }
}
function In-UpdateCache([string]$Name) {
    # File identity across the original updater's rename ties the downloading label to the installed NSIS cache.
    # An unreadable or copied file cannot prove the actual differential/full method.
    for ($dir = [IO.DirectoryInfo]::new($cache); $dir; $dir = $dir.Parent) {
        if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
    }
    $file = [IO.FileInfo]::new((Join-Path $cache $Name))
    if ($file.Exists -and !($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { [ReleaseDesktop]::FileIdentity($file.FullName) }
}
function Assert-DisposableProfile {
    # The real NSIS relaunch can use Explorer's session environment, not our child environment.
    # Refuse known ambient data locations without opening or listing them.
    if (!$env:USERPROFILE -or !$env:LOCALAPPDATA) { Refuse 'Cannot identify the disposable VM profile.' }
    foreach ($name in @('.codex','.ssh','.qwen','.kimi')) {
        if (Test-Path -LiteralPath (Join-Path $env:USERPROFILE $name)) { Refuse 'The hosted VM profile is not empty of ambient account/SSH state.' }
    }
    foreach ($name in @('CODEX_HOME','SSH_AUTH_SOCK','OPENAI_API_KEY','CODEX_API_KEY','DEEPSEEK_API_KEY','QWEN_API_KEY','KIMI_API_KEY')) {
        if ([Environment]::GetEnvironmentVariable($name)) { Refuse 'The hosted VM has ambient account/SSH environment; no update confirmed.' }
    }
    if (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'GPU Sampling Studio')) { Refuse 'An existing legacy terminal runtime was found.' }
}
function Start-OldDesktop {
    # Ordinary installed app, no args or product/agent configuration overrides. Do not inherit CI credentials or user homes.
    $box = Join-Path $Root 'desktop-home'
    if (Test-Path -LiteralPath $box) { Refuse 'Refusing to reuse a desktop home.' }
    foreach ($name in @('Documents','AppData\Local','AppData\Roaming','Temp')) { [void][IO.Directory]::CreateDirectory((Join-Path $box $name)) }
    $start = [Diagnostics.ProcessStartInfo]::new($exe)
    $start.UseShellExecute = $false
    $start.WorkingDirectory = $workspace
    $start.EnvironmentVariables.Clear()
    foreach ($name in @('SystemRoot','WINDIR','SystemDrive','ComSpec','PATHEXT','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432','PUBLIC','USERNAME','USERDOMAIN','OS','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS')) {
        $value = [Environment]::GetEnvironmentVariable($name)
        if ($null -ne $value) { $start.EnvironmentVariables[$name] = $value }
    }
    $environment = @{ HOME = $box; USERPROFILE = $box; HOMEDRIVE = $box.Substring(0,2); HOMEPATH = $box.Substring(2)
        LOCALAPPDATA = (Join-Path $box 'AppData\Local'); APPDATA = (Join-Path $box 'AppData\Roaming')
        TEMP = (Join-Path $box 'Temp'); TMP = (Join-Path $box 'Temp'); PATH = (Join-Path $env:SystemRoot 'System32') }
    foreach ($pair in $environment.GetEnumerator()) {
        $start.EnvironmentVariables[$pair.Key] = $pair.Value
    }
    [Diagnostics.Process]::Start($start)
}
function Read-Restart($Old, [datetime]$ExitedAt) {
    $end = [DateTime]::UtcNow.AddMinutes(2)
    do {
        Assert-Desktop
        $new = @(Get-Process -Name AIMatterLab -ErrorAction SilentlyContinue | Where-Object {
            $st = $_.StartTime
            $_.Id -ne $Old.Id -and $_.SessionId -eq $session -and $null -ne $st -and $st.ToUniversalTime() -ge $ExitedAt -and $_.MainWindowHandle -ne [IntPtr]::Zero
        })
        if ($new.Count -gt 1) { Refuse 'Multiple new candidate desktop processes.' }
        if ($new.Count -eq 1) {
            $owner = $new[0]
            $window = Window-Root $owner
            $winCurrent = if ($window) { $window.Current } else { $null }
            if ($window -and $null -ne $winCurrent) {
                $foreground = [ReleaseDesktop]::GetForegroundWindow()
                $version = $null
                $surface = 'software update panel'
                $hwnd = [IntPtr]::new($winCurrent.NativeWindowHandle)
                # GW_OWNER must be the new product window, not just a matching title.
                if ([ReleaseDesktop]::GetWindow($foreground, 4) -eq $hwnd -and
                    [ReleaseDesktop]::OwnedWindow($foreground, $owner.Id, '#32770', $labels.announcement)) {
                    $announcement = [Windows.Automation.AutomationElement]::FromHandle($foreground)
                    $expectedMessage = $labels.installed.Replace('{version}', $spec.to)
                    $message = @(Text-Rows $announcement | Where-Object { $_ -ceq $expectedMessage })
                    $annCurrent = if ($announcement) { $announcement.Current } else { $null }
                    if ($message.Count -eq 1 -and $null -ne $annCurrent -and $annCurrent.ProcessId -eq $owner.Id) {
                        $version = $spec.to; $surface = $message[0]
                    }
                    # Observe, never dismiss or approve a native dialog.
                } elseif ($foreground -eq $hwnd) {
                    $panel = Panel $window
                    if ($panel) { $version = Read-Version @(Text-Rows $panel) $labels.current }
                    elseif (($button = Button $window $labels.title)) {
                        # After restart, read a visible version without initiating another check/apply.
                        $titleText = @(Text-Rows $button)
                        if ($titleText.Count -eq 1 -and $titleText[0] -cmatch $stable) {
                            $version = $titleText[0]; $surface = 'title version button'
                        }
                    }
                }
                if ($version) {
                    if ([ReleaseDesktop]::GetForegroundWindow() -ne $foreground) { Refuse 'Restarted UI focus changed before evidence could be bound.' }
                    $hash = Get-ExecutableHash
                    if ($hash -cnotin @($spec.oldSha256, $spec.targetSha256)) { Refuse 'The restarted program is not from a verified release.' }
                    $identity = Identify $owner $hash
                    $identity.version = $version; $identity.surface = $surface; $identity.window = $hwnd.ToInt64()
                    return $identity
                }
            }
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $end)
    Refuse 'No verifiable automatic restart and visible target version. No relaunch.'
}

try {
    if ($env:VERIFY_CASE -cne 'in-app' -or $env:FROM_VERSION -cne $from) {
        Refuse 'Only the independent in-app matrix case for the original 0.3.7 may use desktop automation.'
    }
    Assert-WorkspaceRegistration $from
    $scopeVerified = $true
    $spec = Read-OwnJson 'ui-expectation.json'
    $stable = '\A(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\z'
    if ($spec.from -cne $from -or $spec.to -cne $env:TO_VERSION -or $spec.to -cnotmatch $stable -or [version]$spec.to -le [version]$from -or
        $spec.oldSha256 -cnotmatch '\A[a-f0-9]{64}\z' -or $spec.targetSha256 -cnotmatch '\A[a-f0-9]{64}\z') { Refuse 'Invalid verifier release scope.' }
    $workspace = Join-Path $Root 'workspace'
    $exe = Join-Path $workspace 'AIMatterLab.exe'
    $cache = Join-Path $workspace 'user-cache\updates'
    $session = ([Diagnostics.Process]::GetCurrentProcess()).SessionId
    $state.stage = 'interactive session and UIAutomation'
    if (![Environment]::UserInteractive -or $session -eq 0) { Refuse 'Hosted runner has no interactive desktop in its own session.' }
    $compileTemp = Join-Path $Root 'uia-temp'
    if (!(Test-Path -LiteralPath $compileTemp)) { [void][IO.Directory]::CreateDirectory($compileTemp) }
    $tempInfo = [IO.DirectoryInfo]::new($compileTemp)
    if (!$tempInfo.Exists -or ($tempInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { Refuse 'Expected an isolated UIAutomation build temp directory.' }
    $env:TEMP = $compileTemp; $env:TMP = $compileTemp
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

public static class ReleaseDesktop {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder text, int limit);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int limit);
    [DllImport("user32.dll")] private static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll")] private static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern bool GetUserObjectInformation(IntPtr obj, int index, StringBuilder text, uint length, out uint needed);
    [DllImport("wtsapi32.dll", CharSet=CharSet.Unicode)] private static extern bool WTSQuerySessionInformation(IntPtr server, int session, int info, out IntPtr data, out uint size);
    [DllImport("wtsapi32.dll")] private static extern void WTSFreeMemory(IntPtr data);
    private static string ObjectName(IntPtr handle) {
        uint needed;
        var name = new StringBuilder(128);
        return GetUserObjectInformation(handle, 2, name, 256, out needed) ? name.ToString() : null;
    }
    public static bool Interactive(int session) {
        IntPtr data; uint size;
        if (session == 0 || !WTSQuerySessionInformation(IntPtr.Zero, session, 8, out data, out size)) return false;
        try { if (size < 4 || Marshal.ReadInt32(data) != 0) return false; } // WTSActive
        finally { WTSFreeMemory(data); }
        if (ObjectName(GetProcessWindowStation()) != "WinSta0" || ObjectName(GetThreadDesktop(GetCurrentThreadId())) != "Default") return false;
        var desktop = OpenInputDesktop(0, false, 1); // DESKTOP_READOBJECTS, no switching desktops
        if (desktop == IntPtr.Zero) return false;
        try { return ObjectName(desktop) == "Default"; } finally { CloseDesktop(desktop); }
    }
    public static bool OwnedWindow(IntPtr window, int pid, string windowClass, string title) {
        uint owner;
        if (window == IntPtr.Zero || GetAncestor(window, 2) != window || !IsWindowVisible(window) || IsIconic(window) ||
            GetWindowThreadProcessId(window, out owner) == 0 || owner != pid) return false;
        var text = new StringBuilder(128);
        if (GetClassName(window, text, text.Capacity) == 0 || text.ToString() != windowClass) return false;
        return GetWindowText(window, text, text.Capacity) != 0 && text.ToString() == title;
    }
    [StructLayout(LayoutKind.Sequential)] private struct FileInfo {
        public uint flags, createdLow, createdHigh, accessedLow, accessedHigh, writtenLow, writtenHigh;
        public uint volume, sizeHigh, sizeLow, links, indexHigh, indexLow;
    }
    [DllImport("kernel32.dll")] private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInfo info);
    public static string FileIdentity(string path) {
        try {
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
                FileInfo info;
                if (!GetFileInformationByHandle(file.SafeFileHandle, out info) || info.links != 1 || (info.flags & 0x400) != 0) return null;
                return String.Format("{0:x8}:{1:x8}{2:x8}:{3:x8}{4:x8}", info.volume, info.indexHigh, info.indexLow, info.createdHigh, info.createdLow);
            }
        } catch (IOException) { return null; }
    }
}
'@
    [void][ReleaseDesktop]::SetProcessDPIAware()
    Assert-Desktop
    $languages = @($spec.languages)
    if ($languages.Count -ne 2 -or $languages[0].locale -cne 'en' -or $languages[1].locale -cne 'zh-CN') { Refuse 'Unexpected language selector set.' }
    $state.observer = 'Windows UI Automation'; $state.session = $session
    $state.stage = 'disposable hosted profile scope'
    Assert-DisposableProfile
    if ($Action -eq 'Inspect') {
        $state.stage = 'ordinary first launch and first-run setup'
        Claim-Once 'ui-inspect.started'
        if (Get-Process | Where-Object { $_.ProcessName -match 'AIMatterLab|GPU[ -]Sampling[ -]Studio|science\.gpusampling\.studio' }) {
            Refuse 'A product process was already running. No desktop launched.'
        }
        if ((Get-ExecutableHash) -cne $spec.oldSha256 -or (Test-Path -LiteralPath (Join-Path $workspace '.config\studio\catalog.sqlite'))) {
            Refuse 'The installed baseline bytes or clean first-run profile changed.'
        }
        Assert-Desktop
        $owner = Start-OldDesktop
        $null = $owner.Handle
        $identity = Identify $owner $spec.oldSha256
        $state.baseline = $identity
        $end = [DateTime]::UtcNow.AddSeconds(75)
        do {
            if ($owner.HasExited) { Refuse 'The original desktop exited before its first-run UI appeared.' }
            $window = Window-Root $owner -Foreground
            if ($window) {
                foreach ($language in $languages) {
                    $setup = @(Named $window $language.welcome ([Windows.Automation.ControlType]::Group))
                    if ($setup.Count -eq 1 -and ($skip = Button $setup[0] $language.skip)) {
                        if ($labels) { Refuse 'Ambiguous first-run setup surface.' }
                        $labels = $language; $skipButton = $skip
                    }
                }
                if ($labels) { break }
            }
            Start-Sleep -Milliseconds 250
        } while ([DateTime]::UtcNow -lt $end)
        if (!$labels) { Refuse 'No visible original first-run UIAutomation surface.' }
        $identity.window = $window.Current.NativeWindowHandle
        Use-Button $owner $window $skipButton $labels.skip
        $state.setup = $labels.skip
        $state.language = $labels.locale
        $state.stage = 'title version button and update offer'
        $opened = $false; $checked = $false
        $checkAfter = [DateTime]::UtcNow.AddSeconds(6)
        $end = [DateTime]::UtcNow.AddSeconds(100)
        do {
            $window = Window-Root $owner -Foreground
            if ($window -and $window.Current.NativeWindowHandle -ne $identity.window) { Refuse 'The original setup window changed.' }
            if ($window -and !$opened -and (Button $window $labels.guide) -and !(Button $window $labels.skip)) {
                # App's title version button is named Software update; UpdateButton's icon is Check/Update.
                $titleButton = Button $window $labels.title
                if ($titleButton) {
                    $opened = $true
                    Use-Button $owner $window $titleButton $labels.title
                    $state.entry = $labels.title
                }
            }
            if ($window -and $opened) {
                $panel = Panel $window
                $offer = Read-Offer $panel
                if ($offer -and (Button $panel $labels.apply)) { break }
                # Prefer the desktop's normal startup check; do not re-check on error/unknown.
                if ($panel -and !$checked -and [DateTime]::UtcNow -ge $checkAfter -and
                    (Row-Index @(Text-Rows $panel) $labels.idle) -ge 0 -and ($button = Button $panel $labels.check)) {
                    $checked = $true
                    Use-Button $owner $window $button $labels.check
                }
            }
            Start-Sleep -Milliseconds 250
        } while ([DateTime]::UtcNow -lt $end)
        if (!$offer -or !(Button $panel $labels.apply)) { Refuse 'The exact GitHub offer, method and upgrade button were not readable.' }
        $identity.version = $offer.current
        $state.offer = $offer
        $state.checkButtonUsed = $checked
        $state.status = 'offered'
        Write-OwnJson 'ui-inspected.json' $state
    } else {
        $state.stage = 'one original desktop confirmation'
        if (Test-Path -LiteralPath (Join-Path $Root 'ui-apply.started')) {
            $state.status = 'unknown'
            Refuse 'The update action was already attempted. No retry.'
        }
        $before = Read-OwnJson 'ui-inspected.json'
        if ($before.status -cne 'offered') { Refuse 'Missing the completed original UI inspection.' }
        $labels = @($languages | Where-Object { $_.locale -ceq $before.language })[0]
        if (!$labels) { Refuse 'The original UI language could not be identified.' }
        $owner = [Diagnostics.Process]::GetProcessById([int]$before.baseline.pid)
        $null = $owner.Handle # Pin the original OS process; HasExited/ExitTime refer to this instance, not just a PID lookup.
        $identity = Identify $owner $spec.oldSha256
        $window = Window-Root $owner -Foreground
        if (!$window -or $identity.startedAt -cne $before.baseline.startedAt -or $identity.session -ne $before.baseline.session -or
            $window.Current.NativeWindowHandle -ne $before.baseline.window) { Refuse 'The original approved desktop window changed.' }
        $panel = Panel $window
        $offer = Read-Offer $panel
        if (!$offer -or $offer.mode -cne $before.offer.mode -or $offer.amount -cne $before.offer.amount -or !($button = Button $panel $labels.apply)) {
            Refuse 'The original signed update offer or its one confirmation button changed.'
        }
        Assert-WorkspaceRegistration $from
        if (!(In-UpdateCache 'installer.exe')) { Refuse 'The original update cache is not a regular file in the synthetic workspace.' }
        foreach ($name in @('download.part','pending.exe','pending.json','restart.ready','staging')) {
            if (Test-Path -LiteralPath (Join-Path $cache $name)) { Refuse 'Existing update work in the synthetic workspace. No second attempt.' }
        }
        $state.offer = $offer
        Use-Button $owner $window $button $labels.apply -ConfirmUpdate
        $state.stage = 'observe the original download and exit'
        $parts = @{}; $layer = $null
        $end = [DateTime]::UtcNow.AddMinutes(10)
        while (!$owner.HasExited -and [DateTime]::UtcNow -lt $end) {
            $part = In-UpdateCache 'download.part'
            try {
                $window = Window-Root $owner -Foreground
                $winCurrent = if ($window) { $window.Current } else { $null }
                if ($winCurrent -and $winCurrent.NativeWindowHandle -ne $before.baseline.window) { Refuse 'The original download window changed.' }
                $transfer = Read-Offer (Panel $window) -Downloading
            } catch [Windows.Automation.ElementNotAvailableException], [Runtime.InteropServices.COMException], [InvalidOperationException] { $transfer = $null }
            if ($transfer -and [ReleaseDesktop]::GetForegroundWindow() -ne [IntPtr]::new($before.baseline.window)) { $transfer = $null }
            if ($transfer) {
                if ($transfer.mode -ceq 'app') { $layer = $transfer }
                elseif ($part -and $part -ceq (In-UpdateCache 'download.part')) {
                    if ($parts.ContainsKey($part) -and $parts[$part].mode -cne $transfer.mode) { Refuse 'Ambiguous transfer method on the same installer download.' }
                    $parts[$part] = $transfer
                }
                $state.lastVisibleDownload = $transfer
            }
            Start-Sleep -Milliseconds 125
        }
        if (!$owner.HasExited) { Refuse 'Original desktop exit was not observed. No retry or native-dialog confirmation.' }
        $exit = $owner.ExitTime.ToUniversalTime()
        $state.oldExit = @{ pid = $owner.Id; at = $exit.ToString('o'); code = $owner.ExitCode }
        $state.stage = 'observe automatic restart without launching a second process'
        $state.restart = Read-Restart $owner $exit
        if ($state.restart.version -cne $spec.to) { Refuse 'A new window opened without the target UI version. No retry.' }
        $end = [DateTime]::UtcNow.AddSeconds(20)
        do {
            $fileId = In-UpdateCache 'installer.exe'
            if ($fileId -and $parts.ContainsKey($fileId)) {
                $state.transfer = $parts[$fileId]
                $state.installerFileIdentity = $fileId
                break
            }
            if (!$parts.Count -and $layer -and $state.restart.sha256 -ceq $spec.oldSha256) {
                $state.transfer = $layer
                break
            }
            Start-Sleep -Milliseconds 250
        } while ([DateTime]::UtcNow -lt $end)
        if (!$state.transfer) { Refuse 'The actual transfer could not be correlated with the restarted program and promoted cache.' }
        $state.status = 'observed'
    }
} catch {
    $failure = $_.Exception
    $claimed = $scopeVerified -and $Action -eq 'Apply' -and (Test-Path -LiteralPath (Join-Path $Root 'ui-apply.started') -ErrorAction SilentlyContinue)
    $state.status = if ($state.click -or $claimed -or $state.status -ceq 'unknown') { 'unknown' } else { 'blocked' }
    $state.reason = if ($failure.Message.StartsWith('Desktop verifier: ')) { $failure.Message } else { 'The guarded native observation did not complete at this stage.' }
    $state.exceptionType = ($failure.GetType()).FullName
    $state.scriptLine = $_.InvocationInfo.ScriptLineNumber
}
# Write only the selected evidence fields to an exclusive result file so surviving desktop child processes never hold stdout pipes open.
Write-OwnJson "ui-result-$($Action.ToLowerInvariant()).json" $state
