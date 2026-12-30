# tun2socks — Windows TUN driver + SOCKS5 proxy wrapper

This folder contains scripts to download and run **tun2socks** on Windows,
which creates a TUN virtual network interface and redirects TCP traffic
through a SOCKS5 proxy.

---

## ⚠️ Honest Caveat

**Our Dual-Internet Load Balancer is a TCP CONNECT proxy.**

- ✅ **Steam downloads** work excellently through the SOCKS5 proxy (127.0.0.1:1080).
- ✅ **BitTorrent, IDM, HTTPS browsing** all work great.
- ⚠️ **UDP gaming / real-time traffic** still benefits most from a direct router connection.
  tun2socks only redirects TCP; UDP packets generally bypass the TUN interface
  and go direct. For full tunnel UDP routing, additional setup (e.g., `netsh`
  route commands or a VPN) is required.

---

## Files

| File | Purpose |
|---|---|
| `download-tun2socks.ps1` | Downloads latest official Windows amd64 release of `xjasonlyu/tun2socks` from GitHub API and extracts `tun2socks.exe` into this folder. **Do NOT execute it directly** — it only downloads. Manually place `wintun.dll` from <https://www.wintun.net/> beside `tun2socks.exe`. |
| `start-tun2socks.ps1` | Checks Administrator rights, verifies `tun2socks.exe` and `wintun.dll` exist, then runs: `tun2socks.exe -device wintun -proxy socks5://127.0.0.1:1080`. Creates network routes to redirect TCP through the SOCKS5 proxy. |
| `README.md` | You are here. |

---

## Quick Setup (manual steps)

1. **Download tun2socks exe:**
   - Right‑click `download-tun2socks.ps1` in PowerShell and run **Run with PowerShell**.
   - This places `tun2socks.exe` in this folder.

2. **Get wintun.dll:**
   - Download the latest `wintun.dll` from <https://www.wintun.net/>.
   - Place it **beside** `tun2socks.exe` in this folder.

3. **Start tun2socks:**
   - Right‑click `start-tun2socks.ps1` in PowerShell and select **Run with PowerShell** (as Administrator).
   - A TUN adapter named **tun2socks** will appear in your network connections.
   - All TCP traffic will be routed through `127.0.0.1:1080` (your Load Balancer's SOCKS5 proxy).

4. **Stop tun2socks:**
   - Press Ctrl+C in the PowerShell window, or restart your PC to remove the routes.

---

## With our Load Balancer

- Start the balancer: `.\start.bat`
- Enable system proxy: `.\enable-windows-proxy.ps1`
- Launch Chrome balanced: `.\launch-chrome-balanced.bat`
- Start tun2socks (Admin PS): `.\tun2socks\start-tun2socks.ps1`

- Steam downloads + SOCKS5 apps: **routed through the balancer** (load‑balanced across your active internet interfaces).
- Web browsing + HTTPS: **also routed** via the HTTP CONNECT proxy (127.0.0.1:8888).
- UDP games: **mostly direct** — see caveat above.

---

## Cleanup

To remove the TUN routes run (Admin PS):
```
Remove-NetRoute -InterfaceAlias "tun2socks"
```
or simply restart your PC.