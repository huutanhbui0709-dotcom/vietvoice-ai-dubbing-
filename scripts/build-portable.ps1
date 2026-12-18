param(
  [string]$OutRoot = "dist-portable\VietVoiceStudio-Portable",
  [switch]$IncludeData,
  [switch]$Zip
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host "=== 1. Build frontend React (client/dist) ===" -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }

$OutDir = Join-Path $ProjectRoot $OutRoot
if (Test-Path $OutDir) {
  Write-Host "Dang don thu muc cu: $OutDir"
  Remove-Item -Recurse -Force $OutDir
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

Write-Host "=== 2. Copy ma nguon & node_modules ===" -ForegroundColor Cyan
Copy-Item -Recurse -Force (Join-Path $ProjectRoot "server") (Join-Path $OutDir "server")
New-Item -ItemType Directory -Force -Path (Join-Path $OutDir "client") | Out-Null
Copy-Item -Recurse -Force (Join-Path $ProjectRoot "client\dist") (Join-Path $OutDir "client\dist")
Copy-Item -Recurse -Force (Join-Path $ProjectRoot "node_modules") (Join-Path $OutDir "node_modules")
Copy-Item -Force (Join-Path $ProjectRoot "package.json") (Join-Path $OutDir "package.json")
if (Test-Path (Join-Path $ProjectRoot ".env.example")) {
  Copy-Item -Force (Join-Path $ProjectRoot ".env.example") (Join-Path $OutDir ".env.example")
}
if ($IncludeData -and (Test-Path (Join-Path $ProjectRoot "data"))) {
  Copy-Item -Recurse -Force (Join-Path $ProjectRoot "data") (Join-Path $OutDir "data")
} else {
  New-Item -ItemType Directory -Force -Path (Join-Path $OutDir "data") | Out-Null
}

Write-Host "=== 3. Dong goi Node.js & FFmpeg portable ===" -ForegroundColor Cyan
$NodeExe = (Get-Command node).Source
$FfmpegExe = (Get-Command ffmpeg).Source
$FfprobeExe = (Get-Command ffprobe).Source

$NodeOut = Join-Path $OutDir "runtime\node"
$FfmpegOut = Join-Path $OutDir "runtime\ffmpeg"
New-Item -ItemType Directory -Force -Path $NodeOut, $FfmpegOut | Out-Null

Copy-Item -Force $NodeExe (Join-Path $NodeOut "node.exe")
Copy-Item -Force $FfmpegExe (Join-Path $FfmpegOut "ffmpeg.exe")
Copy-Item -Force $FfprobeExe (Join-Path $FfmpegOut "ffprobe.exe")

Write-Host "=== 4. Dong goi Python 3.12 portable (edge-tts, Pillow, pycapcut) ===" -ForegroundColor Cyan
$PyExe = (Get-Command python).Source
$PySrcDir = Split-Path -Parent $PyExe
$PyOut = Join-Path $OutDir "runtime\python"
New-Item -ItemType Directory -Force -Path $PyOut | Out-Null

Get-ChildItem -Path $PySrcDir -File | Where-Object {
  $_.Name -match '^(python.*\.exe|python.*\.dll|vcruntime.*\.dll)$'
} | Copy-Item -Destination $PyOut -Force

if (Test-Path (Join-Path $PySrcDir "DLLs")) {
  Copy-Item -Recurse -Force (Join-Path $PySrcDir "DLLs") (Join-Path $PyOut "DLLs")
}

$PyLibOut = Join-Path $PyOut "Lib"
New-Item -ItemType Directory -Force -Path $PyLibOut | Out-Null
$SkipLibDirs = @("site-packages", "test", "tkinter", "idlelib", "turtledemo", "ensurepip", "__pycache__")
Get-ChildItem -Path (Join-Path $PySrcDir "Lib") | Where-Object {
  $SkipLibDirs -notcontains $_.Name
} | Copy-Item -Destination $PyLibOut -Recurse -Force

$SiteOut = Join-Path $PyLibOut "site-packages"
New-Item -ItemType Directory -Force -Path $SiteOut | Out-Null

& $PyExe -m pip install --no-user --upgrade --target $SiteOut edge-tts Pillow pycapcut -q
if ($LASTEXITCODE -ne 0) { throw "Failed to bundle Python packages." }

# Remove __pycache__ inside runtime/python to keep package slim
Get-ChildItem -Path $PyOut -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue |
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "=== 5. Sao chep file chay 1-click (Chay_VietVoice_Studio.bat) ===" -ForegroundColor Cyan
Copy-Item -Force (Join-Path $ProjectRoot "Chay_VietVoice_Studio.bat") (Join-Path $OutDir "Chay_VietVoice_Studio.bat")
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false

$ReadmeTxt = @"
VIETVOICE STUDIO - BAN PORTABLE CHAY NGAY (KHONG CAN CAI DAT)

Cach dung tren may moi:
1. Copy / giai nen toan bo thu muc nay sang may can chay server.
2. Nhay dup vao file: Chay_VietVoice_Studio.bat
3. Trinh duyet se tu mo http://vietvoice.local:3456
   Tat ca cac may trong cung mang Wi-Fi/LAN deu truy cap dung 1 dia chi co dinh:
   http://vietvoice.local:3456 (du tat mo may chu doi IP van khong doi link).
   Du phong: http://<TEN-MAY-CHU>.local:3456 hoac http://<IP-MAY-CHU>:3456.

Luu y:
- Lan dau chay tren may chu, neu Windows Firewall hoi quyen truy cap mang,
  hay chon "Allow access" (hoac chuot phai Chay_VietVoice_Studio.bat -> Run as administrator 1 lan duy nhat de tu mo Firewall).
- Khong xoa thu muc "runtime" va "data" (du lieu database nam trong "data").
"@
[System.IO.File]::WriteAllText((Join-Path $OutDir "HUONG_DAN_CHAY.txt"), $ReadmeTxt, $Utf8NoBom)

$SizeMB = [math]::Round(((Get-ChildItem $OutDir -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "Hoan tat dong goi tai: $OutDir ($SizeMB MB)" -ForegroundColor Green

if ($Zip) {
  $ZipPath = "$OutDir.zip"
  if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
  Write-Host "Dang nen thanh file ZIP: $ZipPath ..." -ForegroundColor Cyan
  Compress-Archive -Path "$OutDir\*" -DestinationPath $ZipPath -CompressionLevel Optimal
  $ZipMB = [math]::Round(((Get-Item $ZipPath).Length / 1MB), 1)
  Write-Host "Da tao file ZIP: $ZipPath ($ZipMB MB)" -ForegroundColor Green
}
