@echo off
cd /d "%~dp0"
echo Starting Dual-Internet Load Balancer...
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:8899"
node balancer.mjs
if errorlevel 1 (
    echo.
    echo Balancer exited with an error. Press any key to close...
    pause >nul
)
