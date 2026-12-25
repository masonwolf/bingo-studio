<#
.SYNOPSIS
    Deploys Bingo Studio files to HostMonster via encrypted FTPS (TLS),
    reading credentials from ..\env.json without echoing secrets.
#>
param(
    [string]$EnvFile = 'c:\Users\mason\CodingProjects\env.json',
    [string]$FtpHost = 'host2008.hostmonster.com',
    [string[]]$Only = @()
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $EnvFile)) { throw "Missing credentials file: $EnvFile" }
$envObj = (Get-Content -Raw -LiteralPath $EnvFile) | ConvertFrom-Json
$user = [string]$envObj.ftp_username
$pass = [string]$envObj.ftp_password
if (-not $user -or -not $pass) { throw "env.json must contain ftp_username and ftp_password." }

$repoRoot = $PSScriptRoot
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# Local -> Remote path map (deployed to https://ultimatebingo.party/ -> /home2/harriso9/public_html/website_ac9e75bb/)
$mappings = @(
    @{ Local = 'backend\src'; Remote = 'src' },
    @{ Local = 'backend\public\api\v1'; Remote = 'api/v1' },
    @{ Local = 'web\shared'; Remote = 'shared' },
    @{ Local = 'web\studio'; Remote = 'studio' },
    @{ Local = 'web\display'; Remote = 'display' },
    @{ Local = 'web\cast-receiver'; Remote = 'cast-receiver' },
    @{ Local = 'web\admin'; Remote = 'admin' },
    @{ Local = 'web\assets\badges'; Remote = 'assets/badges' },
    @{ Local = 'web\assets\curated'; Remote = 'assets/curated' }
)
$singleFiles = @(
    @{ Local = 'web\.htaccess'; Remote = '.htaccess' },
    @{ Local = 'web\.well-known\assetlinks.json'; Remote = '.well-known/assetlinks.json' },
    @{ Local = 'web\favicon.svg'; Remote = 'favicon.svg' },
    @{ Local = 'web\play\play.html'; Remote = 'play.html' },
    @{ Local = 'web\play\play.css'; Remote = 'play/play.css' },
    @{ Local = 'web\play\play.js'; Remote = 'play/play.js' }
)

function New-FtpReq([string]$relUri, [string]$method) {
    $uri = "ftp://$FtpHost/$($relUri.TrimStart('/'))"
    $req = [Net.FtpWebRequest]::Create($uri)
    $req.Credentials = New-Object Net.NetworkCredential($user, $pass)
    $req.EnableSsl = $true
    $req.UseBinary = $true
    $req.UsePassive = $true
    $req.KeepAlive = $true
    $req.Method = $method
    return $req
}

$createdDirs = New-Object 'System.Collections.Generic.HashSet[string]'
function Ensure-RemoteDir([string]$remoteDir) {
    if (-not $remoteDir) { return }
    $parts = $remoteDir.Trim('/').Split('/')
    $cur = ''
    foreach ($p in $parts) {
        if (-not $p) { continue }
        $cur = if ($cur) { "$cur/$p" } else { $p }
        if ($createdDirs.Contains($cur)) { continue }
        try {
            $req = New-FtpReq $cur ([Net.WebRequestMethods+Ftp]::MakeDirectory)
            $resp = $req.GetResponse()
            $resp.Close()
        } catch {
            # Already exists
        }
        [void]$createdDirs.Add($cur)
    }
}

function Upload-One([string]$localPath, [string]$remoteRel) {
    $dir = ($remoteRel -replace '/[^/]+$', '')
    if ($dir -and $dir -ne $remoteRel) { Ensure-RemoteDir $dir }
    $bytes = [IO.File]::ReadAllBytes($localPath)
    for ($attempt = 1; $attempt -le 4; $attempt++) {
        try {
            $req = New-FtpReq $remoteRel ([Net.WebRequestMethods+Ftp]::UploadFile)
            $req.ContentLength = $bytes.Length
            $stream = $req.GetRequestStream()
            $stream.Write($bytes, 0, $bytes.Length)
            $stream.Close()
            $resp = $req.GetResponse()
            $resp.Close()
            return $bytes.Length
        } catch {
            if ($attempt -eq 4) { throw }
            Start-Sleep -Milliseconds (350 * $attempt)
        }
    }
}

$filesToUpload = @()
foreach ($m in $mappings) {
    $srcBase = Join-Path $repoRoot $m.Local
    if (-not (Test-Path -LiteralPath $srcBase -PathType Container)) { continue }
    Get-ChildItem -LiteralPath $srcBase -Recurse -File -Force | ForEach-Object {
        $rel = $_.FullName.Substring($srcBase.Length).TrimStart('\') -replace '\\', '/'
        $remoteRel = ($m.Remote.TrimEnd('/') + '/' + $rel)
        if ($Only.Count -gt 0 -and ($Only -notcontains $remoteRel)) { return }
        $filesToUpload += [pscustomobject]@{ Local = $_.FullName; Remote = $remoteRel }
    }
}

foreach ($sf in $singleFiles) {
    $full = Join-Path $repoRoot $sf.Local
    if (Test-Path -LiteralPath $full -PathType Leaf) {
        if ($Only.Count -eq 0 -or ($Only -contains $sf.Remote)) {
            $filesToUpload += [pscustomobject]@{ Local = $full; Remote = $sf.Remote }
        }
    }
}

$idx = 0
$totalBytes = 0
foreach ($f in $filesToUpload) {
    $idx++
    $sz = Upload-One $f.Local $f.Remote
    $totalBytes += $sz
    Write-Output ("UPLOADED [$idx/$($filesToUpload.Count)] $($f.Remote) ($sz bytes)")
}
Write-Output ("DEPLOY_COMPLETE FILES=$idx BYTES=$totalBytes HOST=$FtpHost")
