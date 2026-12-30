@echo off
cd /d "%~dp0"
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator privileges...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
echo === Starting tun2socks (Routes PC TCP through SOCKS5 127.0.0.1:1080) ===
echo Make sure start.bat (Load Balancer) is already running!
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-tun2socks.ps1"
echo.
pause
