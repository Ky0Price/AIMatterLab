# Native Windows operations for the manually dispatched release verifier; not a standalone installer.
param(
    [Parameter(Mandatory)][ValidateSet('Clean','Signature','Extract','Install','Registration')][string]$Action,
    [Parameter(Mandatory)][string]$Root,
    [string]$Version = '',
    [long]$Size,
    [string]$Sha512,
    [string]$ZipSha256,
    [string]$Previous,
    [string]$PreviousUninstaller
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:RUNNER_OS -cne 'Windows' -or $env:RUNNER_ARCH -cne 'X64' -or
    $env:GITHUB_REPOSITORY -cne 'tensor4627/AIMatterLab' -or $env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or
    $env:GITHUB_REF -cne 'refs/heads/main' -or
    $env:GITHUB_WORKFLOW_REF -cne 'tensor4627/AIMatterLab/.github/workflows/verify-windows-release.yml@refs/heads/main' -or
    -not [Environment]::Is64BitProcess) {
    throw 'Native verification is restricted to the official hosted Windows release workflow.'
}
$projectThumbprint = '6FC78F9584D5B92C48E99398672282597AEBBCC8' # contracts/update-publisher.pem
$stable = '\A(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\z'
if ($Action -ne 'Clean' -and ([string]::IsNullOrEmpty($Version) -or $Version -cnotmatch $stable)) { throw 'Expected a stable release version.' }
if ($Previous -and ($Previous -cnotmatch $stable -or [version]$Previous -ge [version]$Version -or
    $PreviousUninstaller -cnotmatch '\A[0-9a-f]{64}\z')) { throw 'Expected the exact older verified installation.' }
if ($Root -notmatch '\A[A-Z]:\\' -or [IO.Path]::GetFullPath($Root) -ine $Root -or
    [IO.Path]::GetDirectoryName($Root) -ine $env:RUNNER_TEMP -or [IO.Path]::GetFileName($Root) -cnotmatch '\Aaml-release-[a-zA-Z0-9]+\z') {
    throw 'Expected a new verifier directory directly inside RUNNER_TEMP.'
}

function Assert-PlainDirectory([string]$Path) {
    for ($dir = [IO.DirectoryInfo]::new($Path); $dir; $dir = $dir.Parent) {
        if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Linked or missing directory in the verifier path.' }
    }
}
function Assert-PlainFile([string]$Path) {
    Assert-PlainDirectory ([IO.Path]::GetDirectoryName($Path))
    $file = Get-Item -LiteralPath $Path -Force
    if ($file -isnot [IO.FileInfo] -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Expected a regular verifier file.' }
    return $file
}
Assert-PlainDirectory $Root
$workspace = Join-Path $Root 'workspace'
$downloads = Join-Path $Root "downloads\$Version"
$setup = Join-Path $downloads "AIMatterLab-$Version-win-x64-setup.exe"
$uninstallName = 'Uninstall AIMatterLab.exe'
# electron-builder's UUID v5 of package.json build.appId under the NSIS namespace.
# Registration is also read from Windows PowerShell (the system UIAutomation host).
$identity = [byte[]](0x50,0xe0,0x65,0xbc,0x31,0x34,0x11,0xe6,0x9b,0xab,0x38,0xc9,0x86,0x2b,0xda,0xf3) + [Text.Encoding]::UTF8.GetBytes('science.gpusampling.studio')
$sha1 = [Security.Cryptography.SHA1]::Create()
try { $uuidBytes = $sha1.ComputeHash([byte[]]$identity) } finally { $sha1.Dispose() }
$uuidBytes[6] = 0x50 -bor ($uuidBytes[6] -band 15)
$uuidBytes[8] = 0x80 -bor ($uuidBytes[8] -band 63)
$installGuid = [guid]::ParseExact([BitConverter]::ToString([byte[]]($uuidBytes[0..15])).Replace('-', ''), 'N').ToString()
$installKey = "Software\$installGuid"
$uninstallBase = 'Software\Microsoft\Windows\CurrentVersion\Uninstall'
$uninstallKey = "$uninstallBase\$installGuid"
$product = 'AIMatterLab|GPU[ -]Sampling[ -]Studio|science\.gpusampling\.studio'

function Assert-Registration([string]$ExpectedVersion) {
    $found = $false
    foreach ($hive in @('CurrentUser','LocalMachine')) {
        foreach ($view in @('Registry64','Registry32')) {
            $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
            try {
                $install = $base.OpenSubKey($installKey)
                $uninstall = $base.OpenSubKey($uninstallKey)
                $list = $base.OpenSubKey($uninstallBase)
                try {
                    # HKCU Software and its uninstall key are shared between WOW64 views.
                    $owned = $ExpectedVersion -and $hive -eq 'CurrentUser'
                    if ($owned -and ($view -eq 'Registry64' -or $install -or $uninstall)) {
                        $command = '"' + (Join-Path $workspace $uninstallName) + '" /currentuser'
                        if (!$install -or !$uninstall -or $install.GetValue('InstallLocation') -ine $workspace -or
                            $uninstall.GetValue('DisplayVersion') -cne $ExpectedVersion -or $uninstall.GetValue('DisplayName') -notmatch '^AIMatterLab(?:\s|$)' -or
                            $uninstall.GetValue('UninstallString') -ine $command) {
                            throw 'Expected only the runner-owned per-user install and uninstaller at the exact workspace path.'
                        }
                        $found = $true
                    } elseif ($install -or $uninstall) { throw 'Existing AIMatterLab installation registration refused.' }
                    if ($list) {
                        foreach ($name in $list.GetSubKeyNames()) {
                            if ($owned -and $name -ieq $installGuid) { continue }
                            $row = $list.OpenSubKey($name)
                            if (!$row) { continue }
                            try {
                                if ($name -match $product -or (($row.GetValue('DisplayName'), $row.GetValue('DisplayIcon'), $row.GetValue('UninstallString')) -join ' ') -match $product) {
                                    throw 'Existing AIMatterLab or legacy product uninstall registration refused.'
                                }
                            } finally { $row.Dispose() }
                        }
                    }
                } finally {
                    if ($install) { $install.Dispose() }
                    if ($uninstall) { $uninstall.Dispose() }
                    if ($list) { $list.Dispose() }
                }
            } finally { $base.Dispose() }
        }
    }
    if ($ExpectedVersion -and !$found) { throw 'Missing in-scope AIMatterLab registration.' }
}

function Assert-NoRunningProduct {
    # Includes old product names. Read only the process list; never stop a foreign PID.
    if (Get-Process | Where-Object { $_.ProcessName -match $product }) { throw 'AIMatterLab is already running; no installation attempted.' }
}
function Assert-Clean {
    Assert-Registration ''
    Assert-NoRunningProduct
    $dirs = @($env:LOCALAPPDATA, $env:APPDATA, "$env:LOCALAPPDATA\Programs", $env:ProgramFiles, ${env:ProgramFiles(x86)})
    foreach ($dir in $dirs) {
        if (!$dir) { throw 'Cannot resolve a standard product installation/profile directory.' }
        foreach ($name in @('AIMatterLab','gpu-sampling-studio','AIMatterLab-updater','gpu-sampling-studio-updater')) {
            if (Test-Path -LiteralPath (Join-Path $dir $name)) { throw 'Existing AIMatterLab installation, profile or installer cache refused.' }
        }
    }
    foreach ($folder in @('DesktopDirectory','CommonDesktopDirectory','Programs','CommonPrograms')) {
        $dir = [Environment]::GetFolderPath([Environment+SpecialFolder]$folder)
        if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'AIMatterLab.lnk'))) { throw 'Existing AIMatterLab shortcut refused.' }
    }
}

function Get-VerifiedSetup {
    $file = Assert-PlainFile $setup
    if ($Size -lt 1 -or $file.Length -ne $Size -or $Sha512 -cnotmatch '\A[0-9a-f]{128}\z' -or
        (Get-FileHash -LiteralPath $setup -Algorithm SHA512).Hash -ine $Sha512) { throw 'Installer size or signed SHA-512 mismatch.' }
    Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1')
    $signed = Get-AuthenticodeSignature -LiteralPath $setup
    return @{ thumbprint = $signed.SignerCertificate.Thumbprint; windowsStatus = $signed.Status.ToString(); windowsStatusMessage = $signed.StatusMessage }
}

switch ($Action) {
    'Clean' { Assert-Clean }
    'Registration' {
        # Read-only repeat of the same NSIS registration guard; no repair or migration.
        Assert-PlainDirectory $workspace
        Assert-Registration $Version
        $null = Assert-PlainFile (Join-Path $workspace '.aimatterlab-workspace')
        $null = Assert-PlainFile (Join-Path $workspace $uninstallName)
        @{ scope = 'HKCU x64'; version = $Version; installLocation = $workspace } | ConvertTo-Json -Compress
    }
    'Signature' { Get-VerifiedSetup | ConvertTo-Json -Compress }
    'Extract' {
        # .NET checks containment when expanding; ban linked entries and duplicate file paths before any writes.
        $zip = Assert-PlainFile (Join-Path $downloads "AIMatterLab-$Version-win-x64.zip")
        if ($ZipSha256 -cnotmatch '\A[0-9a-f]{64}\z' -or (Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash -ine $ZipSha256) {
            throw 'ZIP SHA-256 differs from the published checksum.'
        }
        $destination = Join-Path $Root "portable\$Version"
        if (Test-Path -LiteralPath $destination) { throw 'Expected a fresh ZIP extraction directory.' }
        $archive = [IO.Compression.ZipFile]::OpenRead($zip.FullName)
        try {
            $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
            $bytes = 0L
            if ($archive.Entries.Count -gt 30000) { throw 'Too many ZIP entries.' }
            foreach ($entry in $archive.Entries) {
                $name = $entry.FullName.TrimEnd('/','\').Replace('\','/')
                $type = ($entry.ExternalAttributes -shr 16) -band 0xF000
                $bytes += $entry.Length
                if ($type -notin @(0,0x4000,0x8000) -or ($entry.ExternalAttributes -band 0x400) -or $bytes -gt 2GB -or
                    !$names.Add($name) -or ($name.Split('/') | Where-Object { !$_.Length -or $_.Length -gt 255 -or
                        $_ -match '[<>:"|?*\x00-\x1f]|[ .]$|^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(\.|$)' })) {
                    throw 'Unsafe path, type or size in the release ZIP.'
                }
            }
            [void][IO.Directory]::CreateDirectory((Join-Path $Root 'portable'))
            Assert-PlainDirectory (Join-Path $Root 'portable')
            [IO.Compression.ZipFileExtensions]::ExtractToDirectory($archive, $destination, $false)
        } finally { $archive.Dispose() }
    }
    'Install' {
        Assert-PlainDirectory $workspace
        if ($Previous) {
            Assert-NoRunningProduct
            Assert-Registration $Previous
            $null = Assert-PlainFile (Join-Path $workspace '.aimatterlab-workspace')
            $oldUninstall = Assert-PlainFile (Join-Path $workspace $uninstallName)
            if ((Get-FileHash -LiteralPath $oldUninstall.FullName -Algorithm SHA256).Hash -ine $PreviousUninstaller) {
                throw 'The runner-owned uninstaller has changed since the old setup.'
            }
        } else {
            Assert-Clean
            if (Get-ChildItem -LiteralPath $workspace -Force | Select-Object -First 1) { throw 'Nonempty fresh workspace refused.' }
        }
        $temp = Join-Path $Root "nsis-temp-$Version"
        if (Test-Path -LiteralPath $temp) { throw 'Refusing to reuse an installer temp directory.' }
        [void][IO.Directory]::CreateDirectory($temp)
        $start = [Diagnostics.ProcessStartInfo]::new($setup)
        $start.UseShellExecute = $false
        $start.WorkingDirectory = $workspace
        $start.Environment.Clear()
        foreach ($name in @('SystemRoot','WINDIR','SystemDrive','ComSpec','PATH','PATHEXT','USERPROFILE',
            'APPDATA','LOCALAPPDATA','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432','PUBLIC','USERNAME')) {
            $value = [Environment]::GetEnvironmentVariable($name)
            if ($null -ne $value) { $start.Environment[$name] = $value }
        }
        $start.Environment['TEMP'] = $temp
        $start.Environment['TMP'] = $temp
        # NSIS consumes /D= through the end of the raw command line. Keep it last and unquoted, even with spaces.
        $start.Arguments = '/S /currentuser /D=' + $workspace
        $signature = Get-VerifiedSetup
        if ($signature.thumbprint -ne $projectThumbprint -or $signature.windowsStatus -notin @('Valid','UnknownError','NotTrusted')) {
            throw "Unexpected installer Authenticode signer/status ($($signature.windowsStatus))."
        }
        $process = [Diagnostics.Process]::Start($start)
        try {
            if (!$process.WaitForExit(480000)) {
                # No retry and no process-wide kill. The disposable job VM owns any remaining processes.
                $result = @{ status = 'unknown'; pid = $process.Id; exitCode = $null; reason = 'installer_timeout'; tempPathLength = $temp.Length }
            } else {
                $result = @{ status = 'exited'; pid = $process.Id; exitCode = $process.ExitCode; tempPathLength = $temp.Length }
            }
        } finally { $process.Dispose() }
        if ($result.exitCode -eq 0) {
            try {
                Assert-Registration $Version
                $null = Assert-PlainFile (Join-Path $workspace $uninstallName)
                $result.registration = @{ scope = 'HKCU x64'; version = $Version; installLocation = $workspace }
            } catch { $result.registrationError = $_.Exception.Message }
        }
        $result | ConvertTo-Json -Depth 3 -Compress
    }
}
