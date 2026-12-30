@echo off
cd /d "%~dp0"
echo === Download tun2socks.exe (Official GitHub Release) ===
echo Note: Also download wintun.dll from https://www.wintun.net/ and place it in this folder.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0download-tun2socks.ps1"
echo.
pause
