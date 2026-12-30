# start-tun2socks.ps1
# Checks Administrator rights, verifies tun2socks.exe and wintun.dll exist,
# then runs tun2socks.exe -device wintun -proxy socks5://127.0.0.1:1080
#
# Safety notes:
#   - This creates new routing entries to redirect TCP traffic through the SOCKS5 proxy.
#   - To cleanup/routes revert, run: Remove-NetRoute -InterfaceAlias "Wi-Fi" -RemoveRoute (or restart PC).
#   - Our Dual-Internet Load Balancer does TCP CONNECT proxy load balancing.
#   - Steam downloads work great through SOCKS5, but UDP gaming still benefits most from
#     direct router connection (split DNS split-tunnel).
#
# Required beside tun2socks.exe:
#   - wintun.dll from https://www.wintun.net/

Write-Host "=== tun2socks Startup Script ===" -ForegroundColor Cyan
Write-Host ""

# Check for Administrator rights
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Error "Please run this script as Administrator (use start-tun2socks.bat)."
    Write-Host "Exiting." -ForegroundColor Red
    exit 1
}
Write-Host "OK: Administrator rights confirmed." -ForegroundColor Green

# Verify tun2socks.exe exists
$tunExe = Join-Path $PSScriptRoot "tun2socks.exe"
if (-not (Test-Path $tunExe)) {
    Write-Error "tun2socks.exe not found in this folder: $tunExe"
    Write-Host "Run download-tun2socks.bat first, then place wintun.dll beside it." -ForegroundColor Red
    exit 1
}
Write-Host "OK: tun2socks.exe found: $tunExe" -ForegroundColor Green

# Verify wintun.dll exists
$wintunDll = Join-Path $PSScriptRoot "wintun.dll"
if (-not (Test-Path $wintunDll)) {
    Write-Error "wintun.dll not found in this folder. Download from https://www.wintun.net/ and place beside tun2socks.exe"
    exit 1
}
Write-Host "OK: wintun.dll found: $wintunDll" -ForegroundColor Green

Write-Host ""
Write-Host "Starting tun2socks with SOCKS5 proxy 127.0.0.1:1080..." -ForegroundColor Yellow
Write-Host "This will create network routes to redirect TCP traffic through the proxy."
Write-Host "To stop and clean up routes, either:" -ForegroundColor Yellow
Write-Host "  1. Press Ctrl+C to stop the process"
Write-Host "  2. Or restart your PC to clear routes." -ForegroundColor Yellow
Write-Host ""

& $tunExe -device wintun -proxy socks5://127.0.0.1:1080