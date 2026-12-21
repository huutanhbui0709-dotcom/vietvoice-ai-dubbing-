$ErrorActionPreference = "SilentlyContinue"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

# Safe allow-list of non-essential user/background apps to free RAM & CPU on a dedicated server.
# Never touches Windows core services, networking, drivers, Explorer, Node.js, FFmpeg, Python, or Cloudflared.
$TargetApps = @(
  # Browsers
  "msedge", "chrome", "firefox", "brave", "opera", "browser", "coccoc",
  # Chat & Meetings
  "Zalo", "Teams", "ms-teams", "Slack", "Discord", "Telegram", "Skype", "Zoom", "Messenger", "Viber",
  # Office & PDF
  "WINWORD", "EXCEL", "POWERPNT", "OUTLOOK", "olk", "ONENOTE", "AcroRd32", "Acrobat",
  # Media, Recording & Design
  "obs64", "obs32", "Spotify", "vlc", "PotPlayerMini64", "CapCut", "Photoshop", "Figma",
  # Game Launchers & Overlays
  "steam", "steamwebhelper", "EpicGamesLauncher", "RiotClientServices", "Battle.net",
  "GameBar", "GameBarFTServer", "XboxPcApp", "XboxGameBarWidgets",
  # Windows Consumer Widgets / Phone Link / Bloat
  "Widgets", "WidgetService", "PhoneExperienceHost", "YourPhone", "Cortana", "Copilot",
  # Cloud Sync & Updaters (OneDrive added below only if project is NOT inside OneDrive)
  "Dropbox", "GoogleDriveFS", "AdobeIPCBroker", "CCXProcess", "Creative Cloud"
)

if ($ProjectRoot -notmatch "OneDrive") {
  $TargetApps += "OneDrive"
}

$osBefore = Get-CimInstance Win32_OperatingSystem
$freeBeforeMB = [math]::Round($osBefore.FreePhysicalMemory / 1024)

$closedNames = New-Object System.Collections.Generic.HashSet[string]
$closedCount = 0

foreach ($name in $TargetApps) {
  $procs = Get-Process -Name $name -ErrorAction SilentlyContinue
  if ($procs) {
    foreach ($p in $procs) {
      try {
        Stop-Process -Id $p.Id -Force -ErrorAction Stop
        $closedCount++
        [void]$closedNames.Add($name)
      } catch {}
    }
  }
}

Start-Sleep -Milliseconds 600
$osAfter = Get-CimInstance Win32_OperatingSystem
$freeAfterMB = [math]::Round($osAfter.FreePhysicalMemory / 1024)
$totalMB = [math]::Round($osAfter.TotalVisibleMemorySize / 1024)
$freedMB = [math]::Max(0, $freeAfterMB - $freeBeforeMB)

if ($closedCount -gt 0) {
  $listStr = ($closedNames | Sort-Object) -join ", "
  Write-Host "[ToiUu] Da tat $closedCount tien trinh ($listStr)." -ForegroundColor Green
  Write-Host "[ToiUu] RAM trong: $freeAfterMB MB / $totalMB MB (giai phong ~$freedMB MB)." -ForegroundColor Cyan
} else {
  Write-Host "[ToiUu] Khong co ung dung thua nao dang chay. RAM trong: $freeAfterMB MB / $totalMB MB." -ForegroundColor Cyan
}
