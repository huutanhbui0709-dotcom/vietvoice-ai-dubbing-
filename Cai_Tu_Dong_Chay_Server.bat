@echo off
chcp 65001 >nul
title Cai Dat Tu Dong Chay - VietVoice Studio Server
cd /d "%~dp0"

:menu
cls
echo ============================================================
echo   CAI DAT TU DONG CHAY VIETVOICE STUDIO KHI MO MAY WINDOWS
echo ============================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-autostart.ps1" -Action status
echo.
echo   [1] Bat tu chay che do LAN (Run_VietVoice_Studio.bat)
echo   [2] Bat tu chay che do LAN + tu tat ung dung thua (Khuyen dung)
echo   [3] Bat tu chay che do Online / Cloudflare Tunnel
echo   [4] Bat tu chay che do Online + tu tat ung dung thua
echo   [5] Tat tu dong chay khi khoi dong Windows
echo   [0] Thoat
echo.
set "CHOICE="
set /p "CHOICE=Chon so (0-5) roi nhan Enter: "

if "%CHOICE%"=="1" set "ACT=lan" & goto :apply
if "%CHOICE%"=="2" set "ACT=lan-slim" & goto :apply
if "%CHOICE%"=="3" set "ACT=online" & goto :apply
if "%CHOICE%"=="4" set "ACT=online-slim" & goto :apply
if "%CHOICE%"=="5" set "ACT=remove" & goto :apply
if "%CHOICE%"=="0" exit /b 0
goto :menu

:apply
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-autostart.ps1" -Action %ACT%
echo.
pause
goto :menu
