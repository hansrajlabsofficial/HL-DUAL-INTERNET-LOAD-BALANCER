// balancer.mjs - Zero-dependency Windows Dual-Internet Load Balancer & Proxy
// Uses only built-in Node.js modules (Node 24+). 100% local & free.
// - HTTP / HTTPS CONNECT Proxy : 127.0.0.1:8888
// - SOCKS5 Proxy (no-auth)     : 127.0.0.1:1080
// - Live Web Dashboard & API   : http://127.0.0.1:8899

import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import { execSync, execFile } from "node:child_process";

// ============================================================================
// Configuration & State
// ============================================================================
const HTTP_PROXY_PORT = 8888;
const SOCKS5_PROXY_PORT = 1080;
const DASHBOARD_PORT = 8899;
const RESCAN_INTERVAL_MS = 10_000;
const CONNECT_TIMEOUT_MS = 10_000;
const SPEEDTEST_DURATION_MS = 8000;

let strategy = "least-connections"; // "round-robin" | "least-connections" (least-connections naturally maxes out faster links!)
let interfaces = [];
let weightedList = [];
let rrIndex = 0;

// Speed test state (OS adapter polling state declared near pollOsAdapterSpeeds)
let speedTest = {
  running: false,
  startedAt: null,
  finishedAt: null,
  elapsedSec: 0,
  combinedMbps: 0,
  combinedPeakMbps: 0,
  totalBytes: 0,
  results: [] // [{ name, ip, status, bytes, mbps, peakMbps, error }]
};

// ============================================================================
// Windows Default Gateway Detection
// ============================================================================
function getGatewayInfo() {
  const map = new Map();
  if (process.platform !== "win32") return map;

  try {
    const ps =
      'powershell -NoProfile -NonInteractive -Command "Get-NetRoute -AddressFamily IPv4 -DestinationPrefix \'0.0.0.0/0\' -ErrorAction SilentlyContinue | Select-Object InterfaceAlias,NextHop | ConvertTo-Json -Compress"';
    const out = execSync(ps, { encoding: "utf8", timeout: 8000, windowsHide: true }).trim();
    if (!out) return map;
    const parsed = JSON.parse(out);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const cfg of items) {
      const alias = cfg?.InterfaceAlias;
      const gw = typeof cfg?.NextHop === "string" ? cfg.NextHop.trim() : "";
      if (alias && gw && gw !== "0.0.0.0" && !map.has(alias)) {
        map.set(alias, gw);
      }
    }
  } catch (err) {
    console.error("[rescan] Failed to query gateways:", err.message);
  }
  return map;
}

// ============================================================================
// Interface Discovery & Hot-Reload (preserves stats & settings)
// ============================================================================
function rebuildWeightedList() {
  weightedList = [];
  interfaces.forEach((iface, idx) => {
    if (!iface.enabled) return;
    const w = Math.max(1, Math.min(10, Math.round(iface.weight || 1)));
    for (let i = 0; i < w; i++) weightedList.push(idx);
  });
  if (rrIndex >= weightedList.length) rrIndex = 0;
}

function rescanInterfaces() {
  const gateways = getGatewayInfo();
  const nets = os.networkInterfaces();
  const existingMap = new Map(interfaces.map((i) => [i.name, i]));
  const updated = [];

  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      if (addr.address.startsWith("169.254.") || addr.address.startsWith("127.")) continue;

      const gateway = gateways.get(name) || null;
      if (!gateway) continue;

      const prev = existingMap.get(name);
      if (prev) {
        prev.ip = addr.address;
        prev.gateway = gateway;
        updated.push(prev);
      } else {
        updated.push({
          name,
          ip: addr.address,
          gateway,
          enabled: true,
          weight: 1,
          activeConnections: 0,
          totalConnections: 0,
          errors: 0,
          bytesSent: 0,
          bytesReceived: 0,
          lastSpeedSent: 0,
          lastSpeedRecv: 0,
          _prevSent: 0,
          _prevRecv: 0,
        });
      }
      break;
    }
  }

  interfaces = updated;
  rebuildWeightedList();
  const summary = interfaces.map((i) => `${i.name} (${i.ip} -> ${i.gateway})`).join(", ");
  console.log(`[${new Date().toISOString()}] Interfaces (${interfaces.length}): ${summary || "none"}`);
}

// Single global 1-second timer for live TX/RX speed calculation
const speedTimer = setInterval(() => {
  for (const iface of interfaces) {
    const sent = iface.bytesSent - iface._prevSent;
    const recv = iface.bytesReceived - iface._prevRecv;
    iface.lastSpeedSent = sent > 0 ? sent : 0;
    iface.lastSpeedRecv = recv > 0 ? recv : 0;
    iface._prevSent = iface.bytesSent;
    iface._prevRecv = iface.bytesReceived;
  }
}, 1000);
speedTimer.unref();

let osPollBusy = false;
let osRxBytes = {};
let osTxBytes = {};
let osRxSpeedBps = {};
let osTxSpeedBps = {};
let _prevOsRx = {};
let _prevOsTx = {};
let _prevOsTs = 0;
let appPollBusy = false;
let activeApps = [];

function pollOsAdapterSpeeds() {
  if (osPollBusy) return;
  osPollBusy = true;
  const now = Date.now();
  try {
    execFile(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command",
        "Get-NetAdapterStatistics | Select-Object Name,ReceivedBytes,SentBytes | ConvertTo-Json -Compress"],
      { timeout: 4000, windowsHide: true },
      (error, stdout) => {
        if (!error && stdout && stdout.trim()) {
          try {
            const parsed = JSON.parse(stdout.trim());
            const items = Array.isArray(parsed) ? parsed : [parsed];
            const dt = _prevOsTs > 0 ? Math.max(0.2, (now - _prevOsTs) / 1000) : 0;
            for (const item of items) {
              const name = item?.Name?.trim();
              if (!name) continue;
              const recv = Number(item?.ReceivedBytes ?? 0);
              const sent = Number(item?.SentBytes ?? 0);
              osRxBytes[name] = recv;
              osTxBytes[name] = sent;
              if (dt > 0 && _prevOsRx[name] !== undefined) {
                osRxSpeedBps[name] = Math.max(0, (recv - _prevOsRx[name]) / dt);
                osTxSpeedBps[name] = Math.max(0, (sent - _prevOsTx[name]) / dt);
              }
              _prevOsRx[name] = recv;
              _prevOsTx[name] = sent;
            }
            _prevOsTs = now;
          } catch {}
        }
        osPollBusy = false;
      }
    );
  } catch {
    osPollBusy = false;
  }
}

function pollActiveApps() {
  if (appPollBusy) return;
  appPollBusy = true;
  try {
    const ipToName = {};
    for (const i of interfaces) ipToName[i.ip] = i.name;
    const ps = "$p=@{};Get-Process|ForEach-Object{$p[[int]$_.Id]=$_.ProcessName};" +
      "@(Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue|ForEach-Object{" +
      "$a=$p[[int]$_.OwningProcess];if($a){@{App=$a;Local=$_.LocalAddress;Remote=$_.RemoteAddress;Port=[int]$_.RemotePort}}" +
      "})|ConvertTo-Json -Compress";
    execFile(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", ps],
      { timeout: 6000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (!error && stdout && stdout.trim()) {
          try {
            const parsed = JSON.parse(stdout.trim());
            const rows = Array.isArray(parsed) ? parsed : [parsed];
            const map = new Map();
            for (const r of rows) {
              const app = r?.App;
              if (!app) continue;
              let via = "Direct";
              if (r.Remote === "127.0.0.1" && Number(r.Port) === HTTP_PROXY_PORT) via = "Proxy (8888)";
              else if (r.Remote === "127.0.0.1" && Number(r.Port) === SOCKS5_PROXY_PORT) via = "SOCKS5 (1080)";
              else if (r.Remote === "127.0.0.1" || r.Remote === "::1" || r.Local === "127.0.0.1" || r.Local === "::1") continue;
              else if (ipToName[r.Local]) via = ipToName[r.Local];
              else if (r.Local && r.Local.includes(":")) {
                const matchIface = interfaces.find((i) => i.name.includes("4"));
                via = matchIface ? `${matchIface.name} (IPv6)` : "IPv6";
              } else {
                via = r.Local || "Other";
              }
              if (!map.has(app)) map.set(app, { app, total: 0, routes: {} });
              const entry = map.get(app);
              entry.total++;
              entry.routes[via] = (entry.routes[via] || 0) + 1;
            }
            activeApps = [...map.values()].sort((a, b) => b.total - a.total).slice(0, 15);
          } catch {}
        }
        appPollBusy = false;
      }
    );
  } catch {
    appPollBusy = false;
  }
}

const osPollTimer = setInterval(pollOsAdapterSpeeds, 1000);
osPollTimer.unref();
const appPollTimer = setInterval(pollActiveApps, 2500);
appPollTimer.unref();
pollOsAdapterSpeeds();
pollActiveApps();

// ============================================================================
// Load Balancing Selection & Failover Ordering
// ============================================================================
function pickPrimaryInterface() {
  const enabled = interfaces.filter((i) => i.enabled);
  if (enabled.length === 0) return null;

  if (strategy === "least-connections") {
    let best = enabled[0];
    for (let i = 1; i < enabled.length; i++) {
      if (enabled[i].activeConnections < best.activeConnections) best = enabled[i];
    }
    return best;
  }

  // Weighted round-robin
  if (weightedList.length === 0) rebuildWeightedList();
  if (weightedList.length === 0) return enabled[0];
  const idx = weightedList[rrIndex % weightedList.length];
  rrIndex = (rrIndex + 1) % weightedList.length;
  const candidate = interfaces[idx];
  return candidate && candidate.enabled ? candidate : enabled[0];
}

function getOrderedInterfaces() {
  const primary = pickPrimaryInterface();
  if (!primary) return [];
  const ordered = [primary];
  for (const iface of interfaces) {
    if (iface.enabled && iface !== primary) ordered.push(iface);
  }
  return ordered;
}

// ============================================================================
// Shared TCP Connect + Tunnel Helper (per-connection safe cleanup!)
// ============================================================================
function connectUpstream(host, port, localAddress, onConnect, onError) {
  let done = false;
  const socket = net.connect({ host, port, localAddress, family: 4 });

  const timer = setTimeout(() => {
    if (done) return;
    done = true;
    socket.destroy();
    onError(new Error("Connect timeout"));
  }, CONNECT_TIMEOUT_MS);
  timer.unref();

  socket.once("connect", () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 15000);
    onConnect(socket);
  });

  socket.once("error", (err) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    onError(err);
  });

  return socket;
}

function pipeTunnel(clientSocket, upstream, iface, initialBytes) {
  iface.activeConnections++;
  iface.totalConnections++;
  clientSocket.setNoDelay(true);
  upstream.setNoDelay(true);

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    iface.activeConnections = Math.max(0, iface.activeConnections - 1);
    if (!upstream.destroyed) upstream.destroy();
    if (!clientSocket.destroyed) clientSocket.destroy();
  };

  upstream.on("data", (chunk) => {
    iface.bytesReceived += chunk.length;
  });
  clientSocket.on("data", (chunk) => {
    iface.bytesSent += chunk.length;
  });

  upstream.on("error", () => {
    iface.errors++;
    cleanup();
  });
  clientSocket.on("error", () => {
    cleanup();
  });
  upstream.once("close", cleanup);
  clientSocket.once("close", cleanup);

  if (initialBytes && initialBytes.length > 0) {
    iface.bytesSent += initialBytes.length;
    upstream.write(initialBytes);
  }

  clientSocket.pipe(upstream);
  upstream.pipe(clientSocket);
}

function dialWithFailover(host, port, attemptList, onConnected, onAllFailed) {
  if (attemptList.length === 0) {
    onAllFailed();
    return;
  }
  const iface = attemptList.shift();
  connectUpstream(
    host,
    port,
    iface.ip,
    (upstream) => onConnected(upstream, iface),
    () => {
      iface.errors++;
      dialWithFailover(host, port, attemptList, onConnected, onAllFailed);
    }
  );
}

// ============================================================================
// HTTP / HTTPS CONNECT Proxy Server (127.0.0.1:8888)
// ============================================================================
function parseHostPort(authority, defaultPort = 80) {
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    if (end === -1) return null;
    const host = authority.slice(1, end);
    const rest = authority.slice(end + 1);
    const port = rest.startsWith(":") ? Number(rest.slice(1)) : defaultPort;
    return host && Number.isInteger(port) && port > 0 && port <= 65535 ? { host, port } : null;
  }
  const lastColon = authority.lastIndexOf(":");
  if (lastColon === -1) {
    return { host: authority, port: defaultPort };
  }
  const host = authority.slice(0, lastColon);
  const port = Number(authority.slice(lastColon + 1));
  return host && Number.isInteger(port) && port > 0 && port <= 65535 ? { host, port } : null;
}

const httpProxyServer = http.createServer((req, res) => {
  // Handle regular HTTP proxy requests (e.g. GET http://example.com/path HTTP/1.1)
  req.on("error", () => {});
  res.on("error", () => {});

  let targetUrl;
  try {
    targetUrl = new URL(req.url.startsWith("http") ? req.url : `http://${req.headers.host}${req.url}`);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Bad Request");
    return;
  }

  const ordered = getOrderedInterfaces();
  if (ordered.length === 0) {
    res.writeHead(503, { "Content-Type": "text/plain" });
    res.end("No active internet interfaces");
    return;
  }

  const headers = { ...req.headers };
  delete headers["proxy-connection"];
  delete headers["proxy-authorization"];
  headers.host = targetUrl.host;

  // Buffer request body so we can cleanly failover if the first interface fails before response
  const bodyChunks = [];
  req.on("data", (c) => bodyChunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(bodyChunks);

    const tryHttp = (list) => {
      if (list.length === 0) {
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "text/plain" });
          res.end("Bad Gateway: all interfaces failed");
        } else {
          res.end();
        }
        return;
      }

      const iface = list.shift();
      let settled = false;
      iface.activeConnections++;
      iface.totalConnections++;
      iface.bytesSent += body.length;

      const finishConn = () => {
        if (settled) return;
        settled = true;
        iface.activeConnections = Math.max(0, iface.activeConnections - 1);
      };

      const upstreamReq = http.request(
        {
          hostname: targetUrl.hostname,
          port: targetUrl.port ? Number(targetUrl.port) : 80,
          path: targetUrl.pathname + targetUrl.search,
          method: req.method,
          headers,
          localAddress: iface.ip,
          family: 4,
          timeout: CONNECT_TIMEOUT_MS,
        },
        (upstreamRes) => {
          if (!res.headersSent) {
            res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
          }
          upstreamRes.on("data", (chunk) => {
            iface.bytesReceived += chunk.length;
          });
          upstreamRes.on("end", finishConn);
          upstreamRes.on("close", finishConn);
          upstreamRes.on("error", () => {
            iface.errors++;
            finishConn();
            if (!res.destroyed) res.end();
          });
          upstreamRes.pipe(res);
        }
      );

      upstreamReq.on("timeout", () => {
        upstreamReq.destroy(new Error("Upstream timeout"));
      });

      upstreamReq.on("error", () => {
        iface.errors++;
        finishConn();
        if (!res.headersSent) {
          tryHttp(list);
        } else if (!res.destroyed) {
          res.end();
        }
      });

      if (body.length > 0) upstreamReq.write(body);
      upstreamReq.end();
    };

    tryHttp(ordered);
  });
});

httpProxyServer.on("connect", (req, clientSocket, head) => {
  clientSocket.on("error", () => {});

  const parsed = parseHostPort(req.url || "", 443);
  if (!parsed) {
    clientSocket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    clientSocket.end();
    return;
  }

  const ordered = getOrderedInterfaces();
  if (ordered.length === 0) {
    clientSocket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    clientSocket.end();
    return;
  }

  dialWithFailover(
    parsed.host,
    parsed.port,
    ordered,
    (upstream, iface) => {
      if (clientSocket.destroyed) {
        upstream.destroy();
        return;
      }
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      pipeTunnel(clientSocket, upstream, iface, head);
    },
    () => {
      if (!clientSocket.destroyed) {
        clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        clientSocket.end();
      }
    }
  );
});

httpProxyServer.on("clientError", (_err, socket) => {
  if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
});
httpProxyServer.on("error", (err) => console.error("[HTTP proxy error]", err.message));

// ============================================================================
// SOCKS5 Proxy Server (127.0.0.1:1080, no-auth, CONNECT IPv4/domain/IPv6)
// ============================================================================
const SOCKS_VERSION = 0x05;
const SOCKS_CMD_CONNECT = 0x01;
const ATYP_IPV4 = 0x01;
const ATYP_DOMAIN = 0x03;
const ATYP_IPV6 = 0x04;

function formatIPv6(buf) {
  const parts = [];
  for (let i = 0; i < 16; i += 2) {
    parts.push(buf.readUInt16BE(i).toString(16));
  }
  return parts.join(":");
}

const socksServer = net.createServer((client) => {
  client.on("error", () => {});

  let stage = "greeting";
  let buffer = Buffer.alloc(0);

  const sendReply = (rep) => {
    if (!client.destroyed && client.writable) {
      client.write(Buffer.from([SOCKS_VERSION, rep, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0]));
    }
  };

  const onData = (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);

    if (stage === "greeting") {
      if (buffer.length < 2) return;
      if (buffer[0] !== SOCKS_VERSION) {
        client.destroy();
        return;
      }
      const nmethods = buffer[1];
      if (buffer.length < 2 + nmethods) return;
      const methods = buffer.subarray(2, 2 + nmethods);
      buffer = buffer.subarray(2 + nmethods);

      if (!methods.includes(0x00)) {
        client.write(Buffer.from([SOCKS_VERSION, 0xff]));
        client.end();
        return;
      }
      client.write(Buffer.from([SOCKS_VERSION, 0x00]));
      stage = "request";
    }

    if (stage === "request") {
      if (buffer.length < 4) return;
      if (buffer[0] !== SOCKS_VERSION) {
        client.destroy();
        return;
      }
      const cmd = buffer[1];
      const atyp = buffer[3];
      let host;
      let offset = 4;

      if (atyp === ATYP_IPV4) {
        if (buffer.length < 10) return;
        host = `${buffer[4]}.${buffer[5]}.${buffer[6]}.${buffer[7]}`;
        offset = 8;
      } else if (atyp === ATYP_DOMAIN) {
        if (buffer.length < 5) return;
        const len = buffer[4];
        if (buffer.length < 5 + len + 2) return;
        host = buffer.subarray(5, 5 + len).toString("utf8");
        offset = 5 + len;
      } else if (atyp === ATYP_IPV6) {
        if (buffer.length < 22) return;
        host = formatIPv6(buffer.subarray(4, 20));
        offset = 20;
      } else {
        sendReply(0x08); // Address type not supported
        client.end();
        return;
      }

      const port = buffer.readUInt16BE(offset);
      const initialBytes = buffer.subarray(offset + 2);
      buffer = Buffer.alloc(0);

      client.removeListener("data", onData);
      stage = "connecting";

      if (cmd !== SOCKS_CMD_CONNECT) {
        sendReply(0x07); // Command not supported
        client.end();
        return;
      }

      const ordered = getOrderedInterfaces();
      if (ordered.length === 0) {
        sendReply(0x01); // General failure
        client.end();
        return;
      }

      dialWithFailover(
        host,
        port,
        ordered,
        (upstream, iface) => {
          if (client.destroyed) {
            upstream.destroy();
            return;
          }
          sendReply(0x00);
          pipeTunnel(client, upstream, iface, initialBytes);
        },
        () => {
          sendReply(0x04); // Host unreachable
          client.end();
        }
      );
    }
  };

  client.on("data", onData);
});

socksServer.on("error", (err) => console.error("[SOCKS5 proxy error]", err.message));

// ============================================================================
// Web Dashboard & JSON API (http://127.0.0.1:8899)
// ============================================================================
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>HL Dual-Internet Load Balancer</title>
<style>
  :root {
    --bg: #0b0f17;
    --panel: #131b2b;
    --border: #23314d;
    --text: #e6edf7;
    --muted: #8ea0be;
    --accent: #38bdf8;
    --ok: #22c55e;
    --warn: #f59e0b;
    --danger: #ef4444;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    background: var(--bg);
    color: var(--text);
    padding: 24px;
  }
  .wrap { max-width: 1080px; margin: 0 auto; }
  header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 18px;
  }
  h1 { margin: 0; font-size: 1.5rem; letter-spacing: -0.02em; }
  .subtitle { color: var(--muted); font-size: 0.9rem; margin-top: 4px; }
  .notice {
    background: rgba(245, 158, 11, 0.12);
    border: 1px solid rgba(245, 158, 11, 0.45);
    color: #fde68a;
    padding: 12px 14px;
    border-radius: 10px;
    margin-bottom: 16px;
    font-size: 0.92rem;
    display: none;
  }
  .stats-row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 12px;
    margin-bottom: 16px;
  }
  .card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 16px;
  }
  .metric-label { color: var(--muted); font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em; }
  .metric-value { font-size: 1.45rem; font-weight: 700; margin-top: 4px; color: var(--accent); }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin-bottom: 16px;
  }
  select, button {
    background: #1a2438;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 0.9rem;
    cursor: pointer;
  }
  button:hover { border-color: var(--accent); }
  button.primary { background: #0284c7; border-color: #0284c7; font-weight: 600; }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 12px;
    margin-bottom: 16px;
  }
  .iface-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
  .badge { padding: 3px 9px; border-radius: 999px; font-size: 0.75rem; font-weight: 600; }
  .badge.ok { background: rgba(34, 197, 94, 0.18); color: #86efac; }
  .badge.off { background: rgba(239, 68, 68, 0.18); color: #fca5a5; }
  .kv { color: var(--muted); font-size: 0.88rem; margin: 4px 0; }
  .kv b { color: var(--text); }
  .iface-actions { display: flex; align-items: center; gap: 10px; margin-top: 12px; }
  code {
    background: #0d1320;
    border: 1px solid var(--border);
    padding: 2px 7px;
    border-radius: 6px;
    font-family: Consolas, monospace;
    color: #7dd3fc;
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>HL Dual-Internet Load Balancer</h1>
      <div class="subtitle">100% Local &amp; Free Multi-WAN Proxy for Windows</div>
    </div>
    <div id="connCount" class="subtitle">Scanning...</div>
  </header>

  <div id="singleNotice" class="notice">
    Only <strong>1 active internet adapter</strong> detected right now. Plug in your phone via <strong>USB Tethering</strong> (or connect a Wi-Fi adapter) — it will be detected automatically within 10 seconds, or click <strong>Rescan Adapters</strong>.
  </div>

  <div class="stats-row">
    <div class="card">
      <div class="metric-label">Combined Download</div>
      <div class="metric-value" id="totalRx">0 KB/s</div>
    </div>
    <div class="card">
      <div class="card-inner">
        <div class="metric-label">Combined Upload</div>
        <div class="metric-value" id="totalTx">0 KB/s</div>
      </div>
    </div>
    <div class="card">
      <div class="metric-label">Active Connections</div>
      <div class="metric-value" id="totalActive">0</div>
    </div>
    <div class="card">
      <div class="metric-label">Total Transferred</div>
      <div class="metric-value" id="totalBytes">0 MB</div>
    </div>
  </div>

  <!-- Live Combined Speed Test Card -->
  <div class="card" style="margin-top:16px;">
    <div class="metric-label" style="font-size:0.85rem; margin-bottom:8px;">Live Combined Speed Test</div>
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
      <span>Combined: <strong id="liveCombinedMbps">0.00</strong> Mbps</span>
      <span>Peak: <strong id="livePeakMbps">0.00</strong> Mbps</span>
    </div>
    <div>
      <progress id="speedProgress" min="0" max="8" value="0" style="width:100%; margin:8px 0;"></progress>
    </div>
    <div id="speedTestBreakdown" style="display:flex; flex-wrap:wrap; gap:8px; margin-top:8px;">
      <!-- Per-interface rows will be injected by JS -->
    </div>
    <div style="margin-top:8px; display:flex; gap:8px;">
      <button id="runSpeedTest" class="primary" style="flex:1;">Run Live Speed Test</button>
      <button id="stopSpeedTest" style="flex:1; opacity:0.5; pointer-events:none;" disabled>Stop</button>
    </div>
  </div>

  <div class="card controls">
    <label>Strategy:
      <select id="strategy">
        <option value="round-robin">Weighted Round-Robin</option>
        <option value="least-connections">Least Connections</option>
      </select>
    </label>
    <button id="rescan" class="primary">Rescan Adapters</button>
  </div>

  <div id="ifaces" class="grid"></div>

  <div class="card" style="margin-bottom:16px;">
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
      <strong>Active Apps &amp; Network Map (Live — 0 extra data)</strong>
      <span class="subtitle">Shows which Ethernet / Proxy each app uses</span>
    </div>
    <div id="appsTable" class="kv">Loading active apps...</div>
  </div>

  <div class="grid">
    <div class="card">
      <strong>HTTP / HTTPS Proxy (Chrome, Edge, IDM)</strong>
      <div class="kv" style="margin-top:8px;">Host: <code>127.0.0.1</code> &nbsp; Port: <code>8888</code></div>
      <div class="kv">Or run <code>enable-windows-proxy.ps1</code> / <code>disable-windows-proxy.ps1</code></div>
    </div>
    <div class="card">
      <strong>SOCKS5 Proxy (qBittorrent, Telegram, Apps)</strong>
      <div class="kv" style="margin-top:8px;">Host: <code>127.0.0.1</code> &nbsp; Port: <code>1080</code> &nbsp; Auth: <code>None</code></div>
      <div class="kv">All traffic stays strictly local on your PC.</div>
    </div>
  </div>
</div>

<script>
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function fmtSpeed(bps) {
  if (bps >= 1024 * 1024) return (bps / (1024 * 1024)).toFixed(2) + ' MB/s';
  return (bps / 1024).toFixed(1) + ' KB/s';
}
function fmtBytes(b) {
  if (b >= 1024 * 1024 * 1024) return (b / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' MB';
  return (b / 1024).toFixed(1) + ' KB';
}

let currentInterfaces = [];

async function load() {
  try {
    const res = await fetch('/api/stats');
    const data = await res.json();
    currentInterfaces = data.interfaces || [];

    const rx = currentInterfaces.reduce((s, i) => s + (i.osRxSpeedBps || 0), 0);
    const tx = currentInterfaces.reduce((s, i) => s + (i.osTxSpeedBps || 0), 0);
    const prx = currentInterfaces.reduce((s, i) => s + i.lastSpeedRecv, 0);
    const ptx = currentInterfaces.reduce((s, i) => s + i.lastSpeedSent, 0);
    const act = currentInterfaces.reduce((s, i) => s + i.activeConnections, 0);
    const tot = currentInterfaces.reduce((s, i) => s + (i.osRxBytes || 0) + (i.osTxBytes || 0), 0);

    document.getElementById('totalRx').textContent = (rx * 8 / 1e6).toFixed(2) + ' Mbps';
    document.getElementById('totalTx').textContent = (tx * 8 / 1e6).toFixed(2) + ' Mbps';
    document.getElementById('totalActive').textContent = String(act);
    document.getElementById('totalBytes').textContent = fmtBytes(tot);
    document.getElementById('connCount').textContent = currentInterfaces.length + ' adapter(s) • Proxy: ' + (prx * 8 / 1e6).toFixed(2) + ' Mbps ↓ / ' + (ptx * 8 / 1e6).toFixed(2) + ' Mbps ↑';
    document.getElementById('singleNotice').style.display = currentInterfaces.length <= 1 ? 'block' : 'none';
    document.getElementById('strategy').value = data.strategy;

    const wrap = document.getElementById('ifaces');
    if (currentInterfaces.length === 0) {
      wrap.innerHTML = '<div class="card">No active internet interfaces detected yet.</div>';
    } else {
      wrap.innerHTML = currentInterfaces.map(i => {
        let opts = '';
        for (let w = 1; w <= 10; w++) {
          opts += '<option value="' + w + '"' + (i.weight === w ? ' selected' : '') + '>' + w + '</option>';
        }
        const cls = i.enabled ? 'ok' : 'off';
        const label = i.enabled ? 'Enabled' : 'Disabled';
        const btnText = i.enabled ? 'Disable' : 'Enable';
        const osRxMbps = ((i.osRxSpeedBps || 0) * 8 / 1e6).toFixed(2);
        const osTxMbps = ((i.osTxSpeedBps || 0) * 8 / 1e6).toFixed(2);
        return '<div class="card">'
          + '<div class="iface-head"><strong>' + esc(i.name) + '</strong><span class="badge ' + cls + '">' + label + '</span></div>'
          + '<div class="kv">IP: <b>' + esc(i.ip) + '</b> &nbsp; Gateway: <b>' + esc(i.gateway) + '</b></div>'
          + '<div class="kv">PC Live: <b>' + osRxMbps + ' Mbps ↓</b> &nbsp; <b>' + osTxMbps + ' Mbps ↑</b></div>'
          + '<div class="kv">Proxy Live: <b>' + fmtSpeed(i.lastSpeedRecv) + ' ↓</b> &nbsp; <b>' + fmtSpeed(i.lastSpeedSent) + ' ↑</b></div>'
          + '<div class="kv">PC Total: <b>' + fmtBytes((i.osRxBytes || 0) + (i.osTxBytes || 0)) + '</b> &nbsp; Proxy Total: <b>' + fmtBytes(i.bytesReceived + i.bytesSent) + '</b></div>'
          + '<div class="kv">Active: <b>' + i.activeConnections + '</b> &nbsp; Total: <b>' + i.totalConnections + '</b> &nbsp; Errors: <b>' + i.errors + '</b></div>'
          + '<div class="iface-actions">'
          + '<label>Weight <select class="weight" data-name="' + esc(i.name) + '">' + opts + '</select></label>'
          + '<button class="toggle" data-name="' + esc(i.name) + '" data-enabled="' + i.enabled + '">' + btnText + '</button>'
          + '</div></div>';
      }).join('');
    }

    const appsEl = document.getElementById('appsTable');
    if (appsEl) {
      const apps = data.apps || [];
      if (apps.length === 0) {
        appsEl.innerHTML = 'No external TCP app connections right now.';
      } else {
        appsEl.innerHTML = '<div style="display:grid; gap:6px;">' + apps.map(a => {
          const badges = Object.entries(a.routes || {}).map(([k, v]) => '<code>' + esc(k) + ': ' + v + '</code>').join(' ');
          return '<div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px; padding:6px 8px; background:#0d1320; border:1px solid var(--border); border-radius:6px;">'
            + '<strong>' + esc(a.app) + ' <span style="color:var(--muted); font-weight:400;">(' + a.total + ')</span></strong>'
            + '<div>' + badges + '</div></div>';
        }).join('') + '</div>';
      }
    }
  } catch (e) {
    document.getElementById('connCount').textContent = 'Disconnected';
  }
}

document.getElementById('rescan').addEventListener('click', async () => {
  await fetch('/api/rescan', { method: 'POST' });
  await load();
});

document.getElementById('strategy').addEventListener('change', async (e) => {
  await fetch('/api/strategy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ strategy: e.target.value })
  });
  await load();
});

document.addEventListener('click', async (e) => {
  if (!e.target.classList.contains('toggle')) return;
  const name = e.target.dataset.name;
  const current = e.target.dataset.enabled === 'true';
  await fetch('/api/interface', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, enabled: !current })
  });
  await load();
});

document.addEventListener('change', async (e) => {
  if (!e.target.classList.contains('weight')) return;
  const name = e.target.dataset.name;
  const weight = Number(e.target.value);
  await fetch('/api/interface', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, weight })
  });
  await load();
});

load();

// Live Combined Speed Test UI logic
let speedTestPollTimer = null;
function updateSpeedTestUI() {
  fetch('/api/speedtest')
    .then(r => r.json())
    .then(st => {
      const running = st.running;
      const combined = st.combinedMbps || 0;
      const peak = st.combinedPeakMbps || 0;
      const elapsed = st.elapsedSec || 0;
      const results = st.results || [];

      document.getElementById('liveCombinedMbps').textContent = combined.toFixed(2);
      document.getElementById('livePeakMbps').textContent = peak.toFixed(2);
      document.getElementById('speedProgress').value = Math.min(elapsed, 8).toFixed(1);

      // Per-interface breakdown
      const breakdownDiv = document.querySelector('#speedTestBreakdown');
      if (breakdownDiv) {
        const rows = results.length ? results : currentInterfaces.map(i => ({ name: i.name, ip: i.ip, status: 'idle', bytes: 0, mbps: 0, peakMbps: 0, error: null }));
        const maxRef = Math.max(combined, peak, ...rows.map(r => r.mbps || 0), 1);
        breakdownDiv.innerHTML = rows.map(result => {
          const status = result.status || 'idle';
          const mbps = result.mbps || 0;
          const isOk = status === 'done' || status === 'running';
          const isErr = status === 'error';
          const barColor = isErr ? 'var(--danger)' : (status === 'done' ? 'var(--ok)' : 'var(--accent)');
          const pct = Math.max(0, Math.min(100, (mbps / maxRef) * 100));
          return '<div style="flex:1 1 260px; background:#0d1320; border:1px solid var(--border); border-radius:8px; padding:10px;">'
            + '<div style="display:flex; justify-content:space-between; font-size:0.82rem; margin-bottom:4px;">'
            + '<strong>' + esc(result.name) + '</strong>'
            + '<span style="color:' + (isErr ? '#fca5a5' : (isOk ? '#86efac' : 'var(--muted)')) + ';">' + esc(status.toUpperCase()) + '</span></div>'
            + '<div style="height:8px; background:rgba(255,255,255,0.08); border-radius:4px; margin-bottom:5px; overflow:hidden;">'
            + '<span style="width:' + pct.toFixed(1) + '%; background:' + barColor + '; height:100%; display:block; transition:width 0.2s;"></span></div>'
            + '<div style="display:flex; justify-content:space-between; font-size:0.8rem;">'
            + '<b>' + (mbps > 0 ? mbps.toFixed(2) + ' Mbps' : (isErr ? esc(result.error || 'Error') : '0.00 Mbps')) + '</b>'
            + '<span style="color:var(--muted);">' + (result.bytes ? fmtBytes(result.bytes) : '0 KB') + '</span></div></div>';
        }).join('');
      }

      // Control buttons
      const runBtn = document.getElementById('runSpeedTest');
      const stopBtn = document.getElementById('stopSpeedTest');
      if (running) {
        runBtn.disabled = true;
        runBtn.style.opacity = '0.5';
        stopBtn.disabled = false;
        stopBtn.style.opacity = '1';
        stopBtn.style.pointerEvents = 'auto';
        if (!speedTestPollTimer) {
          speedTestPollTimer = setInterval(updateSpeedTestUI, 300);
        }
      } else {
        runBtn.disabled = false;
        runBtn.style.opacity = '1';
        stopBtn.disabled = true;
        stopBtn.style.opacity = '0.5';
        stopBtn.style.pointerEvents = 'none';
        if (speedTestPollTimer) {
          clearInterval(speedTestPollTimer);
          speedTestPollTimer = null;
        }
      }
    })
    .catch(err => console.error('[speed test UI fetch error]', err));
}

// Initial draw so previous results stay visible
updateSpeedTestUI();

document.getElementById('runSpeedTest').addEventListener('click', async () => {
  await fetch('/api/speedtest', { method: 'POST' });
  updateSpeedTestUI();
});

document.getElementById('stopSpeedTest').addEventListener('click', async () => {
  await fetch('/api/speedtest/stop', { method: 'POST' });
  updateSpeedTestUI();
});

// Add breakdown container after the speed test card in the DOM will be handled by the initial updateSpeedTestUI
// but we need to ensure the container exists. The HTML already has a placeholder div reference via the card.

setInterval(load, 1000);
</script>
</body>
</html>`;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString("utf8");
      if (body.length > 64 * 1024) {
        req.destroy();
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

// Send speed test result to all connected HTTP clients (for polling)
let speedTestLastSent = null;
function sendSpeedTestUpdates(resOrIo, status, st) {
  const payload = JSON.stringify(st);
  if (resOrIo && resOrIo.writeHead) {
    // Direct response
    resOrIo.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    resOrIo.end(payload);
  } else {
    // If we had an IO object (like web sockets), we'd broadcast here
    // For now just update the static variable for polling
    speedTestLastSent = st;
  }
}

function getStatsPayload() {
  return {
    strategy,
    proxies: {
      http: `127.0.0.1:${HTTP_PROXY_PORT}`,
      socks5: `127.0.0.1:${SOCKS5_PROXY_PORT}`,
      dashboard: `http://127.0.0.1:${DASHBOARD_PORT}`,
    },
    apps: activeApps,
    interfaces: interfaces.map((i) => ({
      name: i.name,
      ip: i.ip,
      gateway: i.gateway,
      enabled: i.enabled,
      weight: i.weight,
      activeConnections: i.activeConnections,
      totalConnections: i.totalConnections,
      errors: i.errors,
      bytesSent: i.bytesSent,
      bytesReceived: i.bytesReceived,
      lastSpeedSent: i.lastSpeedSent,
      lastSpeedRecv: i.lastSpeedRecv,
      osRxBytes: osRxBytes[i.name] || 0,
      osTxBytes: osTxBytes[i.name] || 0,
      osRxSpeedBps: osRxSpeedBps[i.name] || 0,
      osTxSpeedBps: osTxSpeedBps[i.name] || 0,
    })),
  };
}

const apiServer = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

    if (url.pathname === "/" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(DASHBOARD_HTML);
      return;
    }

    if (url.pathname === "/api/stats" && req.method === "GET") {
      sendJson(res, 200, getStatsPayload());
      return;
    }

    if (url.pathname === "/api/rescan" && req.method === "POST") {
      rescanInterfaces();
      sendJson(res, 200, getStatsPayload());
      return;
    }

    if (url.pathname === "/api/interface" && req.method === "POST") {
      const data = await readJsonBody(req);
      const iface = interfaces.find((i) => i.name === data.name || i.ip === data.ip);
      if (!iface) {
        sendJson(res, 404, { error: "Interface not found" });
        return;
      }
      if (typeof data.enabled === "boolean") iface.enabled = data.enabled;
      if (typeof data.weight === "number" && Number.isFinite(data.weight)) {
        iface.weight = Math.max(1, Math.min(10, Math.round(data.weight)));
      }
      rebuildWeightedList();
      sendJson(res, 200, getStatsPayload());
      return;
    }

    if (url.pathname === "/api/strategy" && req.method === "POST") {
      const data = await readJsonBody(req);
      if (data.strategy === "round-robin" || data.strategy === "weighted") {
        strategy = "round-robin";
      } else if (data.strategy === "least-connections") {
        strategy = "least-connections";
      } else {
        sendJson(res, 400, { error: "Invalid strategy" });
        return;
      }
      sendJson(res, 200, getStatsPayload());
      return;
    }

    if (url.pathname === "/api/speedtest" && req.method === "POST") {
      if (speedTest.running) {
        sendJson(res, 202, speedTest);
        return;
      }

      const enabledIfaces = interfaces.filter((i) => i.enabled);
      if (enabledIfaces.length === 0) {
        sendJson(res, 400, { error: "No enabled internet interfaces to test." });
        return;
      }

      const startedAt = Date.now();
      speedTest = {
        running: true,
        startedAt,
        finishedAt: null,
        elapsedSec: 0,
        combinedMbps: 0,
        combinedPeakMbps: 0,
        totalBytes: 0,
        results: enabledIfaces.map((iface) => ({
          name: iface.name,
          ip: iface.ip,
          status: "running",
          bytes: 0,
          mbps: 0,
          peakMbps: 0,
          error: null,
        })),
      };

      const recomputeSpeedTest = () => {
        const endTs = speedTest.finishedAt || Date.now();
        const elapsedSec = Math.max(0.05, (endTs - startedAt) / 1000);
        speedTest.elapsedSec = Math.round(elapsedSec * 100) / 100;
        let totalBytes = 0;
        let combinedMbps = 0;
        for (const r of speedTest.results) {
          totalBytes += r.bytes;
          combinedMbps += r.mbps;
        }
        speedTest.totalBytes = totalBytes;
        speedTest.combinedMbps = Math.round(combinedMbps * 100) / 100;
        if (speedTest.combinedMbps > speedTest.combinedPeakMbps) {
          speedTest.combinedPeakMbps = speedTest.combinedMbps;
        }
      };

      const speedUrl = "https://speed.cloudflare.com/__down?bytes=25000000";
      const activeControllers = [];

      const promises = enabledIfaces.map((iface, idx) => new Promise((resolve) => {
        const entry = speedTest.results[idx];
        const ac = new AbortController();
        iface._speedTestAbortController = ac;
        activeControllers.push(ac);
        let finished = false;
        let stoppedByTimer = false;
        let lastWindowBytes = 0;
        let lastWindowTs = startedAt;

        const finish = (status, errMsg = null) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          entry.status = status;
          if (errMsg) entry.error = errMsg;
          const totalElapsed = Math.max(0.05, (Date.now() - startedAt) / 1000);
          entry.mbps = Math.round(((entry.bytes * 8) / (totalElapsed * 1_000_000)) * 100) / 100;
          if (entry.mbps > entry.peakMbps) entry.peakMbps = entry.mbps;
          recomputeSpeedTest();
          resolve();
        };

        const timer = setTimeout(() => {
          stoppedByTimer = true;
          try { ac.abort(); } catch {}
          finish("done");
        }, SPEEDTEST_DURATION_MS);
        timer.unref();

        try {
          const dlReq = https.get(
            speedUrl,
            {
              localAddress: iface.ip,
              family: 4,
              signal: ac.signal,
              timeout: CONNECT_TIMEOUT_MS,
            },
            (dlRes) => {
              if (dlRes.statusCode !== 200) {
                dlRes.resume();
                finish("error", `HTTP ${dlRes.statusCode}`);
                return;
              }
              dlRes.on("data", (chunk) => {
                entry.bytes += chunk.length;
                const now = Date.now();
                const dt = (now - lastWindowTs) / 1000;
                const totalElapsed = Math.max(0.05, (now - startedAt) / 1000);
                entry.mbps = Math.round(((entry.bytes * 8) / (totalElapsed * 1_000_000)) * 100) / 100;
                if (dt >= 0.35) {
                  const instMbps = ((entry.bytes - lastWindowBytes) * 8) / (dt * 1_000_000);
                  if (instMbps > entry.peakMbps) entry.peakMbps = Math.round(instMbps * 100) / 100;
                  lastWindowBytes = entry.bytes;
                  lastWindowTs = now;
                }
                recomputeSpeedTest();
              });
              dlRes.on("end", () => finish("done"));
              dlRes.on("error", (err) => {
                if (stoppedByTimer || err.name === "AbortError" || !speedTest.running) finish("done");
                else finish("error", err.message);
              });
            }
          );
          dlReq.on("timeout", () => {
            dlReq.destroy(new Error("Timeout"));
          });
          dlReq.on("error", (err) => {
            if (stoppedByTimer || err.name === "AbortError" || !speedTest.running) finish("done");
            else finish("error", err.message);
          });
        } catch (err) {
          finish("error", err.message);
        }
      }));

      Promise.allSettled(promises).then(() => {
        speedTest.running = false;
        speedTest.finishedAt = Date.now();
        recomputeSpeedTest();
        for (const iface of enabledIfaces) iface._speedTestAbortController = null;
      });

      sendJson(res, 202, speedTest);
      return;
    }

    if (url.pathname === "/api/speedtest/stop" && req.method === "POST") {
      speedTest.running = false;
      speedTest.finishedAt = Date.now();
      for (const iface of interfaces) {
        try { iface._speedTestAbortController?.abort(); } catch {}
        iface._speedTestAbortController = null;
      }
      sendJson(res, 200, speedTest);
      return;
    }

    if (url.pathname === "/api/speedtest" && req.method === "GET") {
      if (speedTest.running && speedTest.startedAt) {
        speedTest.elapsedSec = Math.round(Math.max(0, (Date.now() - speedTest.startedAt) / 1000) * 100) / 100;
      }
      sendJson(res, 200, speedTest);
      return;
    }
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
});

apiServer.on("error", (err) => console.error("[Dashboard server error]", err.message));

// ============================================================================
// Startup & Graceful Shutdown
// ============================================================================
process.on("uncaughtException", (err) => console.error("[uncaughtException]", err));
process.on("unhandledRejection", (err) => console.error("[unhandledRejection]", err));

rescanInterfaces();
const rescanTimer = setInterval(rescanInterfaces, RESCAN_INTERVAL_MS);
rescanTimer.unref();

httpProxyServer.listen(HTTP_PROXY_PORT, "127.0.0.1", () => {
  console.log(`HTTP/HTTPS proxy : http://127.0.0.1:${HTTP_PROXY_PORT}`);
});
socksServer.listen(SOCKS5_PROXY_PORT, "127.0.0.1", () => {
  console.log(`SOCKS5 proxy     : socks5://127.0.0.1:${SOCKS5_PROXY_PORT}`);
});
apiServer.listen(DASHBOARD_PORT, "127.0.0.1", () => {
  console.log(`Dashboard & API  : http://127.0.0.1:${DASHBOARD_PORT}`);
});

function shutdown() {
  console.log("\nShutting down...");
  clearInterval(speedTimer);
  clearInterval(rescanTimer);
  clearInterval(osPollTimer);
  clearInterval(appPollTimer);
  httpProxyServer.close();
  socksServer.close();
  apiServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
