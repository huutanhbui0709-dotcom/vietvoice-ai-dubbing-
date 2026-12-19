@echo off
chcp 65001 >nul
title VietVoice Studio Server
cd /d "%~dp0"

set "PORT=3456"
if not defined MDNS_HOST set "MDNS_HOST=vietvoice.local"
set "AUTO_GIT_UPDATE=1"

rem Tu dong keo ban cap nhat moi nhat tu GitHub neu dang dung Git
if exist ".git" (
  where git >nul 2>&1
  if not errorlevel 1 (
    echo [Git] Dang kiem tra cap nhat tu GitHub...
    git pull --ff-only
  )
)

rem Tu dong mo cong Firewall (TCP %PORT% + mDNS UDP 5353) neu dang chay quyen Admin
net session >nul 2>&1
if %errorlevel%==0 (
  netsh advfirewall firewall show rule name="VietVoice Studio (%PORT%)" >nul 2>&1
  if errorlevel 1 (
    netsh advfirewall firewall add rule name="VietVoice Studio (%PORT%)" dir=in action=allow protocol=TCP localport=%PORT% profile=private,domain >nul 2>&1
  )
  netsh advfirewall firewall show rule name="VietVoice Studio mDNS" >nul 2>&1
  if errorlevel 1 (
    netsh advfirewall firewall add rule name="VietVoice Studio mDNS" dir=in action=allow protocol=UDP localport=5353 profile=private,domain >nul 2>&1
  )
)

rem Uu tien runtime portable neu co trong thu muc; neu khong se dung Node he thong hoac tu dong tai Node portable
if exist "%~dp0runtime\node\node.exe" (
  set "NODE_EXE=%~dp0runtime\node\node.exe"
  set "PATH=%~dp0runtime\node;%PATH%"
) else (
  where node >nul 2>&1
  if errorlevel 1 (
    echo [Setup] Chua co Node.js. Dang tu dong tai Node.js v22 portable vao thu muc "runtime\node"...
    powershell -NoProfile -ExecutionPolicy Bypass -Command ^
      "$ProgressPreference='SilentlyContinue'; $ver='v22.14.0'; $zip=Join-Path $env:TEMP 'node-v22-win-x64.zip'; $ext=Join-Path $env:TEMP 'node-v22-ext'; $dest=Join-Path $PWD 'runtime\node'; New-Item -ItemType Directory -Force -Path (Join-Path $PWD 'runtime') | Out-Null; Invoke-WebRequest -Uri ('https://nodejs.org/dist/' + $ver + '/node-' + $ver + '-win-x64.zip') -OutFile $zip; if (Test-Path $ext) { Remove-Item -Recurse -Force $ext }; Expand-Archive -Path $zip -DestinationPath $ext -Force; $inner=Get-ChildItem -Path $ext -Directory | Select-Object -First 1; if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }; Move-Item -Path $inner.FullName -Destination $dest; Remove-Item -Force $zip; Remove-Item -Recurse -Force $ext"
    if exist "%~dp0runtime\node\node.exe" (
      set "NODE_EXE=%~dp0runtime\node\node.exe"
      set "PATH=%~dp0runtime\node;%PATH%"
    ) else (
      echo [LOI] Tu dong tai Node.js that bai! Kiem tra mang hoac cai Node.js v22+.
      pause
      exit /b 1
    )
  ) else (
    set "NODE_EXE=node"
  )
)

if exist "%~dp0runtime\python\python.exe" (
  set "PYTHON_PATH=%~dp0runtime\python\python.exe"
  set "PYTHONHOME=%~dp0runtime\python"
  set "PATH=%~dp0runtime\python;%PATH%"
)

if exist "%~dp0runtime\ffmpeg\ffmpeg.exe" (
  set "FFMPEG_PATH=%~dp0runtime\ffmpeg\ffmpeg.exe"
  set "FFPROBE_PATH=%~dp0runtime\ffmpeg\ffprobe.exe"
  set "PATH=%~dp0runtime\ffmpeg;%PATH%"
)

if not exist "node_modules" (
  echo [1/2] Dang cai node_modules lan dau...
  call npm install
)
if not exist "client\dist\index.html" (
  echo [2/2] Dang build giao dien lan dau...
  call npm --prefix client install
  call npm run build
)

for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4 Address"') do (
  for /f "tokens=* delims= " %%b in ("%%a") do set "LAN_IP=%%b"
)

echo ============================================================
echo   VIETVOICE STUDIO - SERVER NOI BO
echo ============================================================
echo   Link co dinh (moi may): http://%MDNS_HOST%:%PORT%
echo   Link theo ten may     : http://%COMPUTERNAME%.local:%PORT%
if defined LAN_IP echo   Link theo IP hien tai : http://%LAN_IP%:%PORT%
echo   (Tat/mo doi IP hay doi may chu van dung dung http://%MDNS_HOST%:%PORT%)
echo   (Giu cua so nay mo khi su dung. Nhan Ctrl+C de tat server)
echo ============================================================
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://%MDNS_HOST%:%PORT%"

:run_server
"%NODE_EXE%" server\index.js
if "%errorlevel%"=="42" (
  echo.
  echo [AutoUpdate] Dang khoi dong lai server voi phien ban moi...
  if not exist "node_modules" call npm install
  timeout /t 1 /nobreak >nul
  goto :run_server
)

echo.
echo Server da dung.
pause
