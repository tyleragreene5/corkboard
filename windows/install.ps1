<#
  Corkboard setup for a Windows 10/11 PC. No Docker needed.

  Run it from an Administrator PowerShell window, in the repository folder:
      powershell -ExecutionPolicy Bypass -File .\windows\install.ps1

  It's safe to run again: later runs install the new app files and restart Corkboard, keeping your data.

  What it does:
    1. Downloads PocketBase (one .exe) into C:\Corkboard.
    2. Copies the Corkboard app files next to it.
    3. Adds a background task that starts Corkboard when the PC starts, even before anyone signs in,
       and restarts it if it stops.
    4. First run only: asks for your email and a password, creates the admin account and your
       Corkboard sign-in, and turns on nightly backups.
    5. Gives Corkboard an https address on your Tailscale network, if Tailscale is installed.
#>
#Requires -RunAsAdministrator
param(
  [string]$InstallDir = "C:\Corkboard",
  [string]$Version = "0.40.6",
  [int]$Port = 8090
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"   # makes downloads much faster in Windows PowerShell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo     = Split-Path -Parent $PSScriptRoot
$Exe      = Join-Path $InstallDir "pocketbase.exe"
$DataDir  = Join-Path $InstallDir "pb_data"
$TaskName = "Corkboard"
$Base     = "http://127.0.0.1:$Port"

function Step($msg) { Write-Host ""; Write-Host "== $msg" -ForegroundColor Cyan }
function Copy-Folder($from, $to) {
  robocopy $from $to /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Couldn't copy $from to $to (robocopy code $LASTEXITCODE)." }
  $global:LASTEXITCODE = 0
}
function Wait-Healthy {
  for ($i = 0; $i -lt 60; $i++) {
    try { Invoke-RestMethod "$Base/api/health" -TimeoutSec 2 | Out-Null; return } catch { Start-Sleep -Seconds 1 }
  }
  throw "Corkboard didn't start. Open Task Scheduler, find the task named $TaskName, and check its Last Run Result."
}

if (-not (Test-Path (Join-Path $Repo "pb_public\index.html"))) {
  throw "Run this from the Corkboard repository: the pb_public folder wasn't found next to the windows folder."
}

Step "Preparing $InstallDir"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Get-Process pocketbase -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force
  Start-Sleep -Seconds 2
}

Step "Getting PocketBase $Version"
$have = ""
if (Test-Path $Exe) { $m = [regex]::Match((& $Exe --version | Out-String), '\d+\.\d+\.\d+'); if ($m.Success) { $have = $m.Value } }
if ($have -ne $Version) {
  $zip = Join-Path $env:TEMP "pocketbase_$Version.zip"
  $url = "https://github.com/pocketbase/pocketbase/releases/download/v$Version/pocketbase_${Version}_windows_amd64.zip"
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
  $tmp = Join-Path $env:TEMP "pocketbase_$Version"
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  Copy-Item (Join-Path $tmp "pocketbase.exe") $Exe -Force
  Write-Host "Installed PocketBase $Version."
} else { Write-Host "PocketBase $Version is already installed." }

Step "Copying the app"
Copy-Folder (Join-Path $Repo "pb_public") (Join-Path $InstallDir "pb_public")
Copy-Folder (Join-Path $Repo "pb_migrations") (Join-Path $InstallDir "pb_migrations")
Copy-Folder (Join-Path $Repo "pb_hooks") (Join-Path $InstallDir "pb_hooks")   # reminders: a small hook plus the corkboard-push helper

$firstRun = -not (Test-Path (Join-Path $DataDir "data.db"))
if ($firstRun) {
  Step "Your sign-in"
  Write-Host "This email and password sign you in to Corkboard on every device."
  Write-Host "They also open the admin dashboard, so pick a strong password."
  $email = Read-Host "Email"
  $name  = Read-Host "Your name (shown on comments)"
  while ($true) {
    $p1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host "Password (10 or more characters)" -AsSecureString)))
    $p2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host "Type it again" -AsSecureString)))
    if ($p1 -ne $p2) { Write-Host "Those didn't match. Try again." -ForegroundColor Yellow; continue }
    if ($p1.Length -lt 10) { Write-Host "Use at least 10 characters." -ForegroundColor Yellow; continue }
    break
  }
  & $Exe superuser upsert $email $p1 --dir $DataDir --migrationsDir (Join-Path $InstallDir "pb_migrations") | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Couldn't create the admin account." }
}

Step "Setting Corkboard to start with the PC"
$args_ = "serve --http 127.0.0.1:$Port --dir `"$DataDir`" --publicDir `"$InstallDir\pb_public`" --migrationsDir `"$InstallDir\pb_migrations`" --hooksDir `"$InstallDir\pb_hooks`""
$action    = New-ScheduledTaskAction -Execute $Exe -Argument $args_ -WorkingDirectory $InstallDir
$trigger   = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings  = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -RestartCount 999 `
               -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Wait-Healthy
Write-Host "Corkboard is running at $Base"

if ($firstRun) {
  Step "Creating your Corkboard sign-in and turning on backups"
  $auth = Invoke-RestMethod -Method Post "$Base/api/collections/_superusers/auth-with-password" -ContentType "application/json" `
            -Body (@{ identity = $email; password = $p1 } | ConvertTo-Json)
  $h = @{ Authorization = $auth.token }
  try {
    Invoke-RestMethod -Method Post "$Base/api/collections/users/records" -Headers $h -ContentType "application/json" `
      -Body (@{ email = $email; password = $p1; passwordConfirm = $p1; name = $name; verified = $true } | ConvertTo-Json) | Out-Null
  } catch { Write-Host "A Corkboard sign-in for $email already exists; keeping it." -ForegroundColor Yellow }
  # Nightly backup at 3:00 into C:\Corkboard\pb_data\backups, keeping the last 3.
  Invoke-RestMethod -Method Patch "$Base/api/settings" -Headers $h -ContentType "application/json" `
    -Body (@{ backups = @{ cron = "0 3 * * *"; cronMaxKeep = 3 } } | ConvertTo-Json -Depth 4) | Out-Null
  $p1 = $null; $p2 = $null
}

Step "Tailscale"
$ts = Join-Path $env:ProgramFiles "Tailscale\tailscale.exe"
if (Test-Path $ts) {
  & $ts serve --bg "http://127.0.0.1:$Port"
  if ($LASTEXITCODE -eq 0) {
    Write-Host "Corkboard is shared on your Tailscale network. Its address:" -ForegroundColor Green
    & $ts serve status
  } else {
    Write-Host "Tailscale couldn't share Corkboard yet. In the Tailscale admin console, under DNS, turn on MagicDNS and HTTPS Certificates, then run this script again." -ForegroundColor Yellow
  }
} else {
  Write-Host "Tailscale isn't installed on this PC. Install it from tailscale.com/download, sign in with the same account as your other devices, then run this script again." -ForegroundColor Yellow
}

Step "Desktop shortcut"
try {
  $lnk = Join-Path ([Environment]::GetFolderPath("CommonDesktopDirectory")) "Update Corkboard.lnk"
  $sc = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
  $sc.TargetPath = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  $sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$Repo\windows\update.ps1`""
  $sc.WorkingDirectory = $Repo
  $sc.IconLocation = (Join-Path $env:SystemRoot "System32\shell32.dll") + ",238"
  $sc.Description = "Get the newest Corkboard from GitHub and install it"
  $sc.Save()
  Write-Host "Added an Update Corkboard shortcut to the desktop."
} catch { Write-Host "Couldn't add the desktop shortcut: $($_.Exception.Message)" -ForegroundColor Yellow }

Write-Host ""
Write-Host "Done. On this PC you can also open Corkboard at $Base" -ForegroundColor Green
Write-Host "The admin dashboard is at $Base/_/"
