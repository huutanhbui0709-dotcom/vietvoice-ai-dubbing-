@echo off
chcp 65001 >nul
title Tat ung dung khong can thiet - VietVoice Server
cd /d "%~dp0"

echo ============================================================
echo   TOI UU MAY SERVER - TAT UNG DUNG KHONG CAN THIET
echo ============================================================
echo   Chi tat trinh duyet, chat, Office, game, widget thua...
echo   KHONG dung toi Windows, mang LAN/Wi-Fi, Node, FFmpeg, Tunnel.
echo ============================================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\slim-processes.ps1"

echo.
pause
