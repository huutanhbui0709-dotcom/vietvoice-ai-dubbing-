@echo off
chcp 65001 >nul
title VietVoice Studio Server (Online - Cloudflare Tunnel)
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
rem Tu dong tai runtime portable (Node.js v22, FFmpeg, Python) neu may chua co
if exist "%~dp0scripts\bootstrap-runtime.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap-runtime.ps1"
  if errorlevel 1 (
    echo [LOI] Khong the tu dong chuan bi runtime! Kiem tra ket noi mang roi thu lai.
    pause
    exit /b 1
  )
)

rem Tu dong tai Cloudflare Tunnel (cloudflared.exe) neu may chua co
if exist "%~dp0scripts\bootstrap-cloudflared.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap-cloudflared.ps1"
  if errorlevel 1 (
    echo [LOI] Khong the tai Cloudflare Tunnel! Kiem tra ket noi mang roi thu lai.
    pause
    exit /b 1
  )
)

rem Uu tien runtime portable neu co trong thu muc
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

if exist "%~dp0runtime\cloudflared\cloudflared.exe" (
  set "CF_EXE=%~dp0runtime\cloudflared\cloudflared.exe"
) else (
  where cloudflared >nul 2>&1
  if errorlevel 1 (
    echo [LOI] Khong tim thay cloudflared.exe!
    pause
    exit /b 1
  )
  set "CF_EXE=cloudflared"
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

echo ============================================================
echo   VIETVOICE STUDIO - SERVER ONLINE (CLOUDFLARE TUNNEL)
echo ============================================================
echo   Local tren may server : http://127.0.0.1:%PORT%
echo   Link Online (ngoai mang): Xem trong cua so "VietVoice Cloudflare Tunnel"
echo   (Tim dong co dang https://xxxx.trycloudflare.com de gui cho team)
echo   (Giu CA 2 cua so mo khi su dung. Nhan Ctrl+C de tat)
echo ============================================================
echo.

rem Neu co file cloudflared_token.txt thi chay domain co dinh, neu khong chay Quick Tunnel mien phi
set "CF_TOKEN="
if exist "%~dp0cloudflared_token.txt" (
  set /p CF_TOKEN=<"%~dp0cloudflared_token.txt"
)

if defined CF_TOKEN (
  echo [Tunnel] Dang mo Cloudflare Tunnel co dinh bang cloudflared_token.txt...
  start "VietVoice Cloudflare Tunnel" cmd /k ""%CF_EXE%" tunnel run --token %CF_TOKEN%"
) else (
  echo [Tunnel] Dang mo Cloudflare Quick Tunnel ^(link https://....trycloudflare.com^)...
  start "VietVoice Cloudflare Tunnel" cmd /k ""%CF_EXE%" tunnel --no-autoupdate --url http://127.0.0.1:%PORT%"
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
