<#
  Updates Corkboard to the newest version on GitHub, then reinstalls it. Your boards and files are kept.
  The "Update Corkboard" shortcut on the desktop runs this; it asks for administrator access itself.
#>
$ErrorActionPreference = "Stop"

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  exit
}

$Repo = Split-Path -Parent $PSScriptRoot
Write-Host "Updating Corkboard..." -ForegroundColor Cyan
try {
  Set-Location $Repo
  git pull --ff-only
  if ($LASTEXITCODE -ne 0) { throw "Couldn't get the latest version from GitHub (git pull failed). Check the internet connection, or send this window to Claude." }
  & (Join-Path $PSScriptRoot "install.ps1")
  Write-Host ""
  Write-Host "Corkboard is up to date. Refresh it on your devices." -ForegroundColor Green
} catch {
  Write-Host ""
  Write-Host "The update stopped: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Send a screenshot of this window to Claude. If Corkboard doesn't open meanwhile, restarting this PC starts it again." -ForegroundColor Yellow
}
Write-Host ""
Read-Host "Press Enter to close"
