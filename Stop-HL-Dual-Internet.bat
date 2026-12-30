@echo off
echo Stopping HL Dual-Internet Load Balancer...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'balancer\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Write-Host ('Stopped PID ' + $_.ProcessId) }"
echo Done! Only balancer.mjs was stopped; other Node.js apps were left untouched.
echo.
pause
