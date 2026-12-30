@echo off
cd /d "%~dp0"
echo Stopping HL Dual-Internet Load Balancer...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'balancer\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Write-Host ('Stopped PID ' + $_.ProcessId) }"
echo Disabling Windows System Proxy...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0disable-windows-proxy.ps1"
echo Done! Normal direct internet is restored. (Other Node.js apps were NOT touched.)
echo.
pause
