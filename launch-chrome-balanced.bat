@echo off
rem ==========================================================================
rem Launch Chrome forced to use the Dual-Internet Load Balancer proxy
rem ==========================================================================
echo.
echo Closing existing Chrome windows first if any are running...
echo.
timeout /t 2 /nobreak >nul
rem Launch Chrome with proxy + QUIC disabled + loopback bypass list
start "Chrome Balanced" chrome.exe --proxy-server=http://127.0.0.1:8888 --disable-quic --proxy-bypass-list="<-loopback>"
echo.
echo Chrome launched forced to use HTTP proxy 127.0.0.1:8888 (all HTTP/HTTPS traffic routed through the Load Balancer).
echo QUIC disabled, loopback bypass list applied.
echo.
echo To revert: close Chrome and run "disable-windows-proxy.ps1"
echo.