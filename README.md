<div align="center">
  <img src="assets/logo.svg" alt="HL Dual-Internet Load Balancer Logo" width="120" />
  <h1>HL Dual-Internet Load Balancer</h1>
  <p><strong>100% Local, Free, Zero-Dependency Multi-WAN Load Balancer &amp; Proxy for Windows</strong></p>
  <p>Combine multiple internet connections (Ethernet + Mobile USB Tethering + Wi-Fi) with <strong>no paid servers, no subscriptions, and zero telemetry</strong>.</p>
</div>

> **Privacy First:** Everything runs locally on `127.0.0.1`. Zero traffic leaves your PC to any third-party proxy or VPN server.

---

## Dashboard Preview

![HL Dual-Internet Load Balancer Dashboard Preview](assets/dashboard-preview.svg)

*(Simulated preview image using RFC 5737 documentation placeholder IPs — no real user data.)*

---

## Benefits

- **Faster Multi-Connection Downloads:** Combine bandwidth from multiple internet connections (e.g., Broadband Ethernet + Mobile USB Tethering) in browsers, IDM, and Torrent apps.
- **Automatic Failover & Higher Uptime:** If one internet line drops or slows down, new connections automatically route over the healthy line without manual switching.
- **100% Free & Local (No VPS / No Subscription):** Runs entirely on `127.0.0.1` using built-in Node.js modules — zero monthly fees, zero third-party proxy servers, zero data caps.
- **Real-Time Visibility:** See both **PC Live Speed** (all traffic) and **Proxy Live Speed**, per-app adapter usage, and combined speed tests in one clean dashboard.
- **Zero Extra Overhead:** Lightweight script with `NoDelay` TCP sockets and zero external npm packages; safe one-click **Enable / Disable / Stop** anytime.

---

## Features

- **HTTP / HTTPS CONNECT Proxy** (`127.0.0.1:8888`) — Chrome, Edge, IDM, curl, Git, etc.
- **SOCKS5 Proxy** (`127.0.0.1:1080`, no auth) — qBittorrent, Telegram, IPv4/domain/IPv6.
- **Live Web Dashboard** (`http://127.0.0.1:8899`) — auto-refreshes every 1 second:
  - **Real PC Live Speed** (Mbps ↓/↑ per adapter via Windows `Get-NetAdapterStatistics`).
  - **Proxy Live Speed & Counters** (bytes, active/total connections, errors).
  - **Active Apps & Network Map** (shows which adapter or proxy each app uses — zero extra internet usage).
  - **Live Combined Speed Test** (parallel downloads across all enabled adapters with live Mbps, peak, progress bar & Stop button).
  - **Strategies:** `Least Connections` (default — automatically saturates faster links) and `Weighted Round-Robin` (weights `1–10`).
  - **Auto-detect & Hot-reload:** Plug in Mobile USB Tethering anytime; detected within 10 seconds (or click **Rescan Adapters**).
- **Standalone App Mode** (`HL-Dual-Internet-App.vbs`) — runs silently in the background (no black terminal) and opens the dashboard in its own app window.
- **Optional `tun2socks` Scripts** (`tun2socks/`) for advanced TUN-based TCP routing.

---

## Requirements

- **Windows 10 / 11**
- **Node.js** (v18+ or v24+): https://nodejs.org/
- **2 or more internet connections** (e.g., Broadband Ethernet + Android/iPhone USB Tethering or Wi-Fi)

---

## Quick Download & Setup

### Option A — Direct ZIP Download (Easiest for Users!)
1. Go to [**Releases**](https://github.com/hansrajlabsofficial/HL-DUAL-INTERNET-LOAD-BALANCER/releases) (or click **Code → Download ZIP**).
2. Extract **`HL-Dual-Internet-Load-Balancer-v1.0.0.zip`** anywhere.
3. Double-click **`Setup.bat`** — it checks/installs Node.js automatically, enables the proxy, and launches the standalone app window!

### Option B — Git Clone
```powershell
git clone https://github.com/hansrajlabsofficial/HL-DUAL-INTERNET-LOAD-BALANCER.git
cd HL-DUAL-INTERNET-LOAD-BALANCER
```

*(No `npm install` needed — zero external dependencies!)*

---

## One-Line Commands (Enable / Disable / Delete)

Run these inside PowerShell from the **`HL-DUAL-INTERNET-LOAD-BALANCER`** folder (**no Administrator required** for Enable/Disable):

### Enable Everything (Start Hidden App + Turn On Windows Proxy + Open Dashboard)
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
| Start with Terminal (for debugging) | `start.bat` |
| Start Hidden + Standalone App Window | `HL-Dual-Internet-App.vbs` |
| Stop Hidden Background App | `Stop-HL-Dual-Internet.bat` |
| Enable Windows Proxy (`127.0.0.1:8888`) | `enable-proxy.bat` |
| Disable Windows Proxy (normal internet) | `disable-proxy.bat` |
| Launch Chrome 100% Through Proxy (disables QUIC) | `launch-chrome-balanced.bat` |

> **Always run `disable-proxy.bat`** (or the Disable command above) when stopping the Load Balancer so Chrome/Edge return to normal direct internet!

---

## App Configuration

| App | Proxy Type | Host | Port | Auth |
| :--- | :--- | :--- | :--- | :--- |
| **Chrome / Edge / Brave** | Windows System Proxy (HTTP) | `127.0.0.1` | `8888` | None |
| **IDM (Internet Download Manager)** | HTTP / HTTPS | `127.0.0.1` | `8888` | None |
| **qBittorrent / Telegram** | SOCKS5 | `127.0.0.1` | `1080` | None |
| **Live Dashboard & Speed Test** | Web UI | `127.0.0.1` | `8899` | — |

---

## Optional: `tun2socks` Setup (Advanced)

Binaries are **not** bundled in this repository:

1. Run **`tun2socks\download-tun2socks.bat`** (downloads `tun2socks.exe` from [official releases](https://github.com/xjasonlyu/tun2socks/releases/latest)).
2. Download **`wintun.dll`** (`bin/amd64/wintun.dll`) from [https://www.wintun.net/](https://www.wintun.net/) and place it beside `tun2socks.exe`.
3. Run **`tun2socks\start-tun2socks.bat`** *(requires Administrator to create the Wintun adapter)*. Press **`Ctrl+C`** to stop.

---

## Honest Notes & Limitations

- **Load Balancing vs True Bonding:** This tool balances separate TCP connections across multiple adapters — **no VPN/VPS needed**. Multi-connection downloads (browsers, IDM, Torrents) combine speeds. A single TCP stream or single-file upload uses one adapter at a time.
- **Games (UDP) & Direct Apps:** Most online games use UDP and apps like Steam CDN downloads bypass the Windows HTTP proxy by default — they use Windows' primary network directly. For single-stream true packet bonding across the entire OS (including UDP), a remote bonding server is required (e.g., `OpenMPTCProuter` + VPS, or `Speedify`).
- **Max Speed Tips:** Keep **`Least Connections`** selected so faster links automatically carry more load, or use **`Weighted Round-Robin`** with a higher weight on your faster adapter (e.g., `3–4` vs `1`).

---

## ⭐ Support This Repository

Give this repository a ⭐ Star on GitHub:
https://github.com/hansrajlabsofficial/HL-DUAL-INTERNET-LOAD-BALANCER

---

**Owner: VAGHELA HANSRAJ SINH © 2026 | Developed by HL-Hansraj-Labs | All Rights Reserved.**

License: [MIT](LICENSE)
