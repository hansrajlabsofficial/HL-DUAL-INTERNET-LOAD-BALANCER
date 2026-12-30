# Enable Windows System Proxy for the Dual-Internet Load Balancer
# Sets ProxyEnable=1, ProxyServer=127.0.0.1:8888, ProxyOverride=<local>;localhost;127.0.0.1

Add-Type @"
using System;
using System.Runtime.InteropServices;

public class WinINET {
    [DllImport("wininet.dll", SetLastError = true)]
    public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferSize);

    public const int INTERNET_OPTION_SETTINGS_CHANGED = 39;
    public const int INTERNET_OPTION_REFRESH = 37;
}
"@

# Set proxy settings in HKCU
$regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings"
Set-ItemProperty -Path $regPath -Name ProxyEnable -Value 1 -Force
Set-ItemProperty -Path $regPath -Name ProxyServer -Value "127.0.0.1:8888" -Force
Set-ItemProperty -Path $regPath -Name ProxyOverride -Value "<local>;localhost;127.0.0.1" -Force

# Notify browsers to refresh proxy configuration
[intPtr] $zero = 0
[bool] $result1 = [WinINET]::InternetSetOption($zero, [WinINET]::INTERNET_OPTION_SETTINGS_CHANGED, $zero, 0)
[bool] $result2 = [WinINET]::InternetSetOption($zero, [WinINET]::INTERNET_OPTION_REFRESH, $zero, 0)

Write-Host "✅ Windows proxy enabled: 127.0.0.1:8888 (HTTP)" -ForegroundColor Green
Write-Host "   Proxy settings refreshed via WinINET (INTERNET_OPTION_SETTINGS_CHANGED + REFRESH)" -ForegroundColor Green