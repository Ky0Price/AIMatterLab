param([Parameter(Mandatory)][string]$Workspace)
$ErrorActionPreference = 'Stop'
# Use the active package, not a registry or runtime marker that can lag an app-only update.
try {
    if ($Workspace -notmatch '^[A-Za-z]:[\\/]' -or $Workspace -match '[\r\n]') { exit 1 }
    $root = [IO.DirectoryInfo]::new('\\?\' + [IO.Path]::GetFullPath($Workspace))
    if (!$root.Parent) { exit 1 }
    for ($dir = $root; $dir; $dir = $dir.Parent) {
        if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { exit 1 }
    }
    $marker = [IO.FileInfo]::new([IO.Path]::Combine($root.FullName, '.aimatterlab-workspace'))
    if (!$marker.Exists -or $marker.Length -gt 64 -or ($marker.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        [IO.File]::ReadAllText($marker.FullName) -cne 'AIMatterLab workspace v1') { exit 1 }
    $resources = [IO.DirectoryInfo]::new([IO.Path]::Combine($root.FullName, 'resources'))
    $archive = [IO.FileInfo]::new([IO.Path]::Combine($resources.FullName, 'app.asar'))
    if (!$resources.Exists -or !$archive.Exists -or (($resources.Attributes -bor $archive.Attributes) -band [IO.FileAttributes]::ReparsePoint)) { exit 1 }
    $stream = [IO.File]::Open($archive.FullName, 'Open', 'Read', 'ReadWrite')
    try {
        $binary = [IO.BinaryReader]::new($stream)
        $pickle = $binary.ReadUInt32()
        $headerSize = $binary.ReadUInt32()
        $payloadSize = $binary.ReadUInt32()
        $jsonSize = $binary.ReadInt32()
        if ($pickle -ne 4 -or $headerSize -gt 4MB -or 8 + $headerSize -gt $stream.Length -or
            $payloadSize + 4 -ne $headerSize -or $jsonSize -lt 2 -or $jsonSize -gt $payloadSize - 4) { exit 1 }
        $utf8 = [Text.UTF8Encoding]::new($false, $true)
        $header = ConvertFrom-Json $utf8.GetString($binary.ReadBytes($jsonSize))
        $file = $header.files.'package.json'
        if (!$file -or $file.unpacked -or $file.link -or $file.offset -isnot [string] -or $file.offset -cnotmatch '^\d{1,10}$' -or
            ($file.size -isnot [int] -and $file.size -isnot [long]) -or $file.size -lt 2 -or $file.size -gt 64KB) { exit 1 }
        $start = 8L + $headerSize + [long]$file.offset
        if ($start + $file.size -gt $stream.Length) { exit 1 }
        $stream.Position = $start
        $bytes = $binary.ReadBytes($file.size)
        if ($bytes.Length -ne $file.size -or $file.integrity.algorithm -cne 'SHA256' -or
            $file.integrity.hash -cnotmatch '^[a-f0-9]{64}$') { exit 1 }
        $sha256 = [Security.Cryptography.SHA256]::Create()
        try { $hash = [BitConverter]::ToString($sha256.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant() }
        finally { $sha256.Dispose() }
        if ($hash -cne $file.integrity.hash) { exit 1 }
        $manifest = ConvertFrom-Json $utf8.GetString($bytes)
        if ($manifest.name -cne 'aimatterlab' -or $manifest.version -isnot [string] -or
            $manifest.version -cnotmatch '^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(-[0-9A-Za-z.-]{1,64})?$') { exit 1 }
        $base, $preview = $manifest.version.Split('-', 2)
        [Console]::Write($base + '|' + [int][bool]$preview)
    } finally { $stream.Dispose() }
} catch { exit 1 }
