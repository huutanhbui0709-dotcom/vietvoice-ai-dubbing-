param(
  [ValidateSet("lan", "lan-slim", "online", "online-slim", "remove", "status")]
  [string]$Action = "status"
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$StartupDir = [Environment]::GetFolderPath("Startup")
$ShortcutPath = Join-Path $StartupDir "VietVoice_Studio_Server.lnk"

if ($Action -eq "status") {
  if (Test-Path $ShortcutPath) {
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($ShortcutPath)
    Write-Host "[Trang thai] DANG BAT tu dong chay khi khoi dong Windows:" -ForegroundColor Green
    Write-Host "  Lenh: $($sc.TargetPath) $($sc.Arguments)" -ForegroundColor Cyan
  } else {
    Write-Host "[Trang thai] CHUA BAT tu dong chay khi khoi dong Windows." -ForegroundColor Yellow
  }
  exit 0
}

if ($Action -eq "remove") {
  if (Test-Path $ShortcutPath) {
    Remove-Item -Force $ShortcutPath
    Write-Host "[OK] Da TAT tu dong chay VietVoice Studio khi khoi dong Windows." -ForegroundColor Green
  } else {
    Write-Host "[Thong bao] Hien khong co cau hinh tu dong chay nao de go." -ForegroundColor Yellow
  }
  exit 0
}

switch ($Action) {
  "lan" {
    $targetBat = Join-Path $ProjectRoot "Run_VietVoice_Studio.bat"
    $argsStr = "--autostart"
    $label = "LAN noi bo (Run_VietVoice_Studio.bat)"
  }
  "lan-slim" {
    $targetBat = Join-Path $ProjectRoot "Run_VietVoice_Studio.bat"
    $argsStr = "--autostart --slim"
    $label = "LAN noi bo + tu tat ung dung thua"
  }
  "online" {
    $targetBat = Join-Path $ProjectRoot "Run_VietVoice_Online.bat"
    $argsStr = "--autostart"
    $label = "Online / Cloudflare Tunnel (Run_VietVoice_Online.bat)"
  }
  "online-slim" {
    $targetBat = Join-Path $ProjectRoot "Run_VietVoice_Online.bat"
    $argsStr = "--autostart --slim"
    $label = "Online / Cloudflare Tunnel + tu tat ung dung thua"
  }
}

if (-not (Test-Path $targetBat)) {
  throw "Khong tim thay file: $targetBat"
}

$wsh = New-Object -ComObject WScript.Shell
$shortcut = $wsh.CreateShortcut($ShortcutPath)
$shortcut.TargetPath = $targetBat
$shortcut.Arguments = $argsStr
$shortcut.WorkingDirectory = $ProjectRoot
$shortcut.Description = "Tu dong chay VietVoice Studio Server khi mo may"
$shortcut.WindowStyle = 7  # Minimized (khong che man hinh khi khoi dong)
$shortcut.Save()

Write-Host "[OK] Da BAT tu dong chay khi khoi dong Windows!" -ForegroundColor Green
Write-Host "  Che do   : $label" -ForegroundColor Cyan
Write-Host "  Shortcut : $ShortcutPath" -ForegroundColor DarkGray
Write-Host "  (Lan sau khoi dong may va dang nhap Windows, server se tu bat o thanh Taskbar.)" -ForegroundColor Gray
