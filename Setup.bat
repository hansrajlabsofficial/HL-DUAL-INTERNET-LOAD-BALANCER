@echo off
cd /d "%~dp0"
title HL Dual-Internet Load Balancer - Quick Setup
echo ===================================================
echo   HL Dual-Internet Load Balancer - Quick Setup
echo   HL-Hansraj-Labs ^| 100%% Local ^& Free
echo ===================================================
echo.

where node >nul 2>&1
if %errorlevel% neq 0 (
    echo [!] Node.js is NOT installed.
    echo Attempting automatic install via winget...
    where winget >nul 2>&1
    if %errorlevel% equ 0 (
        winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
        echo.
        echo Please restart Setup.bat after Node.js finishes installing.
        pause
        exit /b
    ) else (
        echo Please install Node.js LTS from: https://nodejs.org/
        start https://nodejs.org/
        pause
        exit /b
    )
)

for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
echo [OK] Node.js found: %NODE_VER%
echo.

echo [1] Start Hidden App + Enable Windows Proxy (Recommended)
echo [2] Start With Terminal Window (Debug Mode)
echo [3] Disable Windows Proxy + Stop Load Balancer
echo [4] Download Optional tun2socks.exe
echo [5] Exit
echo.
set /p CHOICE="Choose option (1-5): "

if "%CHOICE%"=="1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0enable-windows-proxy.ps1"
    wscript.exe "%~dp0HL-Dual-Internet-App.vbs"
    echo.
    echo [OK] HL Dual-Internet Load Balancer is now running!
    timeout /t 3 /nobreak >nul
    exit /b
)
if "%CHOICE%"=="2" (
    call "%~dp0start.bat"
    exit /b
)
if "%CHOICE%"=="3" (
    powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'balancer\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0disable-windows-proxy.ps1"
    echo.
    echo [OK] Stopped and restored normal internet.
    pause
    exit /b
)
if "%CHOICE%"=="4" (
    call "%~dp0tun2socks\download-tun2socks.bat"
    exit /b
)
exit /b
