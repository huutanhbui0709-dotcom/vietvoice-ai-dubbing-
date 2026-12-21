@echo off
chcp 65001 >nul
title VietVoice Studio Server
cd /d "%~dp0"

set "PORT=3456"
if not defined MDNS_HOST set "MDNS_HOST=vietvoice.local"
set "AUTO_GIT_UPDATE=1"

rem Tu dong keo ban cap nhat tu GitHub va nap lai file .bat de tranh lech byte neu .bat thay doi
if "%~1"=="--pulled" goto :after_git_pull
if not exist ".git" goto :after_git_pull
where git >nul 2>&1
if errorlevel 1 goto :after_git_pull
echo [Git] Dang kiem tra cap nhat tu GitHub...
git pull --ff-only
"%~f0" --pulled %*
exit /b %errorlevel%

:after_git_pull
set "AUTOSTART=0"
set "SLIM_MODE=0"
:parse_args
if "%~1"=="" goto :args_done
if /i "%~1"=="--autostart" set "AUTOSTART=1"
if /i "%~1"=="--slim" set "SLIM_MODE=1"
shift
goto :parse_args
:args_done

rem Tat che do QuickEdit de click chuot nham vao cua so den khong bao gio treo server
if exist "%~dp0scripts\disable-quickedit.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\disable-quickedit.ps1"
)

if "%SLIM_MODE%"=="1" (
  if exist "%~dp0scripts\slim-processes.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\slim-processes.ps1"
  )
)
rem Tu dong mo cong Firewall (TCP %PORT% + mDNS UDP 5353) neu dang chay quyen Admin
net session >nul 2>&1
if not errorlevel 1 (
  netsh advfirewall firewall show rule name="VietVoice Studio (%PORT%)" >nul 2>&1
  if errorlevel 1 netsh advfirewall firewall add rule name="VietVoice Studio (%PORT%)" dir=in action=allow protocol=TCP localport=%PORT% profile=private,domain >nul 2>&1
  netsh advfirewall firewall show rule name="VietVoice Studio mDNS" >nul 2>&1
  if errorlevel 1 netsh advfirewall firewall add rule name="VietVoice Studio mDNS" dir=in action=allow protocol=UDP localport=5353 profile=private,domain >nul 2>&1
)

rem Tu dong tai runtime portable (Node.js v22, FFmpeg, Python) neu may chua co
if exist "%~dp0scripts\bootstrap-runtime.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap-runtime.ps1"
  if errorlevel 1 (
    echo [LOI] Khong the tu dong chuan bi runtime! Kiem tra ket noi mang roi thu lai.
    pause
    exit /b 1
  )
)

rem Uu tien runtime portable neu co trong thu muc; neu khong se dung Node/Python/FFmpeg he thong
if exist "%~dp0runtime\node\node.exe" (
  set "NODE_EXE=%~dp0runtime\node\node.exe"
  set "PATH=%~dp0runtime\node;%PATH%"
) else (
  where node >nul 2>&1
  if errorlevel 1 (
    echo [LOI] Khong tim thay Node.js! Hay kiem tra ket noi mang hoac cai Node.js v22+.
    pause
    exit /b 1
  )
  set "NODE_EXE=node"
)

if exist "%~dp0runtime\python\python.exe" (
  set "PYTHON_PATH=%~dp0runtime\python\python.exe"
  set "PATH=%~dp0runtime\python;%~dp0runtime\python\Scripts;%PATH%"
)

if exist "%~dp0runtime\ffmpeg\ffmpeg.exe" (
  set "FFMPEG_PATH=%~dp0runtime\ffmpeg\ffmpeg.exe"
  set "FFPROBE_PATH=%~dp0runtime\ffmpeg\ffprobe.exe"
  set "PATH=%~dp0runtime\ffmpeg;%PATH%"
)

if not exist "node_modules" (
  echo [1/2] Dang cai node_modules lan dau...
  call npm install --omit=dev
  if errorlevel 1 (
    echo [LOI] Cai node_modules that bai!
    pause
    exit /b 1
  )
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

if not "%AUTOSTART%"=="1" (
  start "" cmd /c "timeout /t 2 /nobreak >nul && start http://%MDNS_HOST%:%PORT%"
)

:run_server
"%NODE_EXE%" server\index.js
if "%errorlevel%"=="42" (
  echo.
  echo [AutoUpdate] Dang khoi dong lai server voi phien ban moi...
  if not exist "node_modules" call npm install --omit=dev
  timeout /t 1 /nobreak >nul
  goto :run_server
)

echo.
echo Server da dung.
pause
