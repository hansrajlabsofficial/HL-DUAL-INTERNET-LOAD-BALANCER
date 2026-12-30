# HL Dual-Internet Load Balancer — Quick Commands Guide

All commands assume you are inside the `HL-DUAL-INTERNET-LOAD-BALANCER` folder.
**No Administrator rights are needed** for the Load Balancer or Windows Proxy (`HKCU`) scripts.

---

## One-Line PowerShell Commands

### Enable Everything (Windows Proxy + Hidden App + Dashboard)
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ".\enable-windows-proxy.ps1"; Start-Process wscript.exe "`"$PWD\HL-Dual-Internet-App.vbs`""
```

### Disable Everything (Stop Background Service + Restore Normal Internet)
```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'balancer\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; powershell -NoProfile -ExecutionPolicy Bypass -File ".\disable-windows-proxy.ps1"
```

### Delete / Complete Uninstall (Stop + Restore Normal Internet + Delete Folder)
```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'balancer\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; powershell -NoProfile -ExecutionPolicy Bypass -File ".\disable-windows-proxy.ps1"; $p=(Get-Location).Path; Set-Location ..; Remove-Item -Recurse -Force "$p"
```

---

## One-Click Batch & App Files

| Action | File to Double-Click |
| :--- | :--- |
| Start with Terminal | `start.bat` |
| Start Hidden + Standalone App Window | `HL-Dual-Internet-App.vbs` |
| Stop Background Load Balancer | `Stop-HL-Dual-Internet.bat` |
| Enable Windows Proxy (`127.0.0.1:8888`) | `enable-proxy.bat` |
| Disable Windows Proxy (restore normal net) | `disable-proxy.bat` |
| Launch Chrome with QUIC Disabled (100% balanced) | `launch-chrome-balanced.bat` |

---

## Optional: `tun2socks`
- Download `tun2socks.exe`: run `.\tun2socks\download-tun2socks.bat`
- Place `wintun.dll` (`bin/amd64/wintun.dll` from https://www.wintun.net/) inside `.\tun2socks\`
- Start (Admin): run `.\tun2socks\start-tun2socks.bat`
- Stop: press `Ctrl+C` in the `tun2socks` window

---

## Local Ports
- **Dashboard & Live Speed Test:** `http://127.0.0.1:8899`
- **HTTP / HTTPS Proxy:** `127.0.0.1:8888`
- **SOCKS5 Proxy (No Auth):** `127.0.0.1:1080`
