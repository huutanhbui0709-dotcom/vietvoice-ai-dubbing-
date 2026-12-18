@echo off
chcp 65001 >nul
title Day Code Len GitHub - VietVoice Studio
cd /d "%~dp0"

where git >nul 2>&1
if errorlevel 1 (
  echo [LOI] May chua cai Git!
  pause
  exit /b 1
)

git remote get-url origin >nul 2>&1
if errorlevel 1 (
  echo [CHUA KET NOI GITHUB]
  echo Hay chay lenh sau 1 lan duy nhat de gan link repo GitHub cua ban:
  echo   git remote add origin https://github.com/TEN_USER/TEN_REPO.git
  echo   git push -u origin main
  pause
  exit /b 1
)

if exist "client\node_modules" (
  echo [1/3] Dang build giao dien moi nhat...
  call npm run build
  if errorlevel 1 (
    echo [LOI] Build giao dien that bai! Huy push.
    pause
    exit /b 1
  )
)

echo [2/3] Dang chuan bi file thay doi...
git add -A

git diff --cached --quiet
if %errorlevel%==0 (
  echo Khong co thay doi moi nao de day len GitHub.
  pause
  exit /b 0
)

set "MSG=%*"
if "%MSG%"=="" (
  set /p "MSG=Nhap ghi chu cap nhat (Enter de dung mac dinh): "
)
if "%MSG%"=="" (
  for /f "tokens=1-3 delims=/ " %%a in ("%date%") do set "D=%%c-%%b-%%a"
  set "MSG=Update VietVoice Studio (%date% %time:~0,5%)"
)

git commit -m "%MSG%"
if errorlevel 1 (
  echo [LOI] Commit that bai!
  pause
  exit /b 1
)

echo [3/3] Dang day len GitHub...
git push
if errorlevel 1 (
  echo [LOI] Push len GitHub that bai! Kiem tra mang hoac quyen dang nhap Git.
  pause
  exit /b 1
)

echo.
echo ============================================================
echo   DA DAY CODE LEN GITHUB THANH CONG!
echo   May server se tu dong nhan ban moi trong toi da 30 giay.
echo ============================================================
pause
