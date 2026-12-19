$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $ProjectRoot "runtime"
$CfDir = Join-Path $RuntimeDir "cloudflared"
$CfExe = Join-Path $CfDir "cloudflared.exe"

if (Test-Path $CfExe) { exit 0 }
if (Get-Command cloudflared -ErrorAction SilentlyContinue) { exit 0 }

Write-Host "[Setup] Dang tai Cloudflare Tunnel (cloudflared.exe, ~40 MB, chi tai 1 lan)..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $CfDir | Out-Null
$Url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
$TmpFile = Join-Path $CfDir "cloudflared.exe.tmp"

if (Test-Path $TmpFile) { Remove-Item -Force $TmpFile }

if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
  & curl.exe -L --fail --progress-bar -o $TmpFile $Url
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $TmpFile)) {
    Remove-Item -Force -ErrorAction SilentlyContinue $TmpFile
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $Url -OutFile $TmpFile
  }
} else {
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -Uri $Url -OutFile $TmpFile
}

if (-not (Test-Path $TmpFile) -or (Get-Item $TmpFile).Length -lt 5MB) {
  Remove-Item -Force -ErrorAction SilentlyContinue $TmpFile
  throw "Tai cloudflared.exe that bai. Vui long kiem tra mang roi thu lai."
}

Move-Item -Force $TmpFile $CfExe
Write-Host "[Setup] Da cai xong Cloudflare Tunnel." -ForegroundColor Green
