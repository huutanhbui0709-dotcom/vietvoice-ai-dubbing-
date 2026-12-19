$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $ProjectRoot "runtime"

function Download-File {
  param(
    [string]$Url,
    [string]$OutFile
  )
  if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
    & curl.exe -L --fail --progress-bar -o $OutFile $Url
    if ($LASTEXITCODE -eq 0 -and (Test-Path $OutFile)) { return }
  }
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -Uri $Url -OutFile $OutFile
}

function Extract-Zip {
  param(
    [string]$ZipPath,
    [string]$DestDir
  )
  New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
  if (Get-Command tar.exe -ErrorAction SilentlyContinue) {
    & tar.exe -xf $ZipPath -C $DestDir
    if ($LASTEXITCODE -eq 0) { return }
  }
  $ProgressPreference = 'SilentlyContinue'
  Expand-Archive -Path $ZipPath -DestinationPath $DestDir -Force
}

function Has-CompatibleGlobalNode {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { return $false }
  try {
    $v = (& $cmd.Source -v 2>$null).Trim()
    if ($v -match '^v(\d+)\.(\d+)') {
      $major = [int]$Matches[1]
      $minor = [int]$Matches[2]
      return ($major -gt 22) -or ($major -eq 22 -and $minor -ge 5)
    }
  } catch {}
  return $false
}

function Has-CompatibleGlobalPython {
  $cmd = Get-Command python -ErrorAction SilentlyContinue
  if (-not $cmd) { return $false }
  try {
    & $cmd.Source -c "import edge_tts, PIL" 2>$null
    return ($LASTEXITCODE -eq 0)
  } catch {}
  return $false
}

# 1. Portable Node.js v22.14.0 (required for node:sqlite)
$NodeExe = Join-Path $RuntimeDir "node\node.exe"
if (-not (Test-Path $NodeExe) -and -not (Has-CompatibleGlobalNode)) {
  Write-Host "[Setup 1/3] Dang tai Node.js v22.14.0 portable (~30 MB)..." -ForegroundColor Cyan
  $ver = "v22.14.0"
  $zip = Join-Path $env:TEMP "vietvoice-node-$ver.zip"
  $ext = Join-Path $env:TEMP "vietvoice-node-ext"
  if (Test-Path $ext) { Remove-Item -Recurse -Force $ext }
  Download-File -Url "https://nodejs.org/dist/$ver/node-$ver-win-x64.zip" -OutFile $zip
  Write-Host "[Setup 1/3] Dang giai nen Node.js..." -ForegroundColor Cyan
  Extract-Zip -ZipPath $zip -DestDir $ext
  $inner = Get-ChildItem -Path $ext -Directory | Select-Object -First 1
  if (-not $inner) { throw "Khong tim thay thu muc Node.js sau khi giai nen." }
  New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
  $nodeDest = Join-Path $RuntimeDir "node"
  if (Test-Path $nodeDest) { Remove-Item -Recurse -Force $nodeDest }
  Move-Item -Path $inner.FullName -Destination $nodeDest
  Remove-Item -Force -ErrorAction SilentlyContinue $zip
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $ext
  Write-Host "[Setup 1/3] Da cai xong Node.js portable." -ForegroundColor Green
}

# 2. Portable FFmpeg & FFprobe
$FfmpegExe = Join-Path $RuntimeDir "ffmpeg\ffmpeg.exe"
$FfprobeExe = Join-Path $RuntimeDir "ffmpeg\ffprobe.exe"
$hasGlobalFfmpeg = (Get-Command ffmpeg -ErrorAction SilentlyContinue) -and (Get-Command ffprobe -ErrorAction SilentlyContinue)
if ((-not (Test-Path $FfmpegExe) -or -not (Test-Path $FfprobeExe)) -and -not $hasGlobalFfmpeg) {
  Write-Host "[Setup 2/3] Dang tai FFmpeg portable (~80 MB, chi tai 1 lan)..." -ForegroundColor Cyan
  $zip = Join-Path $env:TEMP "vietvoice-ffmpeg.zip"
  $ext = Join-Path $env:TEMP "vietvoice-ffmpeg-ext"
  if (Test-Path $ext) { Remove-Item -Recurse -Force $ext }
  Download-File -Url "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip" -OutFile $zip
  Write-Host "[Setup 2/3] Dang giai nen FFmpeg..." -ForegroundColor Cyan
  Extract-Zip -ZipPath $zip -DestDir $ext
  $ffBin = Get-ChildItem -Path $ext -Recurse -Filter "ffmpeg.exe" | Select-Object -First 1
  $fpBin = Get-ChildItem -Path $ext -Recurse -Filter "ffprobe.exe" | Select-Object -First 1
  if (-not $ffBin -or -not $fpBin) { throw "Khong tim thay ffmpeg.exe/ffprobe.exe sau khi giai nen." }
  $ffDest = Join-Path $RuntimeDir "ffmpeg"
  New-Item -ItemType Directory -Force -Path $ffDest | Out-Null
  Copy-Item -Force $ffBin.FullName (Join-Path $ffDest "ffmpeg.exe")
  Copy-Item -Force $fpBin.FullName (Join-Path $ffDest "ffprobe.exe")
  Remove-Item -Force -ErrorAction SilentlyContinue $zip
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $ext
  Write-Host "[Setup 2/3] Da cai xong FFmpeg portable." -ForegroundColor Green
}

# 3. Portable Python 3.12 + edge-tts + Pillow + pycapcut
$PyExe = Join-Path $RuntimeDir "python\python.exe"
if (-not (Test-Path $PyExe) -and -not (Has-CompatibleGlobalPython)) {
  Write-Host "[Setup 3/3] Dang tai Python 3.12 portable (~11 MB, chi tai 1 lan)..." -ForegroundColor Cyan
  $pyVer = "3.12.9"
  $zip = Join-Path $env:TEMP "vietvoice-python-$pyVer.zip"
  $pyDest = Join-Path $RuntimeDir "python"
  Download-File -Url "https://www.python.org/ftp/python/$pyVer/python-$pyVer-embed-amd64.zip" -OutFile $zip
  if (Test-Path $pyDest) { Remove-Item -Recurse -Force $pyDest }
  Extract-Zip -ZipPath $zip -DestDir $pyDest
  Remove-Item -Force -ErrorAction SilentlyContinue $zip

  # Enable site-packages in embeddable Python ._pth file
  $pthFile = Get-ChildItem -Path $pyDest -Filter "python*._pth" | Select-Object -First 1
  if ($pthFile) {
    $pthText = Get-Content -Path $pthFile.FullName -Raw
    $pthText = $pthText -replace '#import site', 'import site'
    if ($pthText -notmatch 'Lib\\site-packages') {
      $pthText = $pthText.TrimEnd() + "`r`nLib\site-packages`r`n"
    }
    Set-Content -Path $pthFile.FullName -Value $pthText -Encoding ASCII
  }

  Write-Host "[Setup 3/3] Dang cai goi Python (edge-tts, Pillow, pycapcut)..." -ForegroundColor Cyan
  $getPip = Join-Path $env:TEMP "vietvoice-get-pip.py"
  Download-File -Url "https://bootstrap.pypa.io/get-pip.py" -OutFile $getPip
  & $PyExe $getPip --no-warn-script-location -q
  if ($LASTEXITCODE -ne 0) { throw "Cai dat pip that bai." }
  Remove-Item -Force -ErrorAction SilentlyContinue $getPip

  & $PyExe -m pip install --no-warn-script-location -q edge-tts Pillow pycapcut
  if ($LASTEXITCODE -ne 0) { throw "Cai dat goi Python (edge-tts, Pillow, pycapcut) that bai." }
  Write-Host "[Setup 3/3] Da cai xong Python portable." -ForegroundColor Green
}
