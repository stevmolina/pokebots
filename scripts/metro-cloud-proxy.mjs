// Buffering proxy for a cloud-hosted Expo Metro server.
//
// Origin: copy of /tmp/limrun-my-proxy.mjs supplied with the Limrun harness,
// parametrized through environment variables so the same file works behind any
// tunnel (Limrun reverse tunnel, cloudflared quick tunnel, ...).
//
// What it does: fully reads Metro's response, then re-sends it with an
// explicit Content-Length, so the tunnel leg sees one framed response instead
// of a chunked stream that some tunnels buffer poorly. It also stamps
// Forwarded / X-Forwarded-Host headers so the Expo manifest points at the
// public host instead of localhost.
//
// Env:
//   TARGET_PORT  Metro/Expo port (default 8092)
//   LISTEN_PORT  this proxy's port (default 8093)
//   PUBLIC_HOST  public host, e.g. xyz.trycloudflare.com (no scheme).
//                When set it wins. When unset, the proxy reuses the incoming
//                X-Forwarded-Host (set by most tunnels) or Host header.
//   LOG          access log path (default metro-cloud-proxy-access.log
//                in the current directory)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const TARGET_PORT = Number(process.env.TARGET_PORT ?? 8092);
const LISTEN_PORT = Number(process.env.LISTEN_PORT ?? 8093);
const PUBLIC_HOST = (process.env.PUBLIC_HOST ?? "").trim() || null;
const LOG =
  process.env.LOG ?? path.join(process.cwd(), "metro-cloud-proxy-access.log");

function log(line) {
  try {
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // Logging must never break proxying.
  }
}

function publicHostFor(req) {
  if (PUBLIC_HOST) return PUBLIC_HOST;
  const forwarded = req.headers["x-forwarded-host"];
  if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0].trim();
  const host = req.headers.host;
  if (typeof host === "string" && host) return host;
  return `127.0.0.1:${TARGET_PORT}`;
}

const server = http.createServer((req, res) => {
  const t0 = Date.now();
  const chunks = [];
  const publicHost = publicHostFor(req);
  const headers = {
    ...req.headers,
    host: `127.0.0.1:${TARGET_PORT}`,
    "x-forwarded-host": publicHost,
    "x-forwarded-proto": "https",
    forwarded: `host=${publicHost};proto=https`,
  };
  delete headers["content-length"];
  const proxyReq = http.request(
    {
      host: "127.0.0.1",
      port: TARGET_PORT,
      path: req.url,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      proxyRes.on("error", (e) => {
        log(`${req.method} ${req.url} upstream-error ${e.message}`);
        if (!res.headersSent) res.writeHead(502);
        try {
          res.end();
        } catch {}
      });
      proxyRes.on("data", (c) => chunks.push(c));
      proxyRes.on("end", () => {
        const body = Buffer.concat(chunks);
        const out = { ...proxyRes.headers };
        delete out["transfer-encoding"];
        delete out["content-length"];
        out["content-length"] = String(body.length);
        out["connection"] = "close";
        try {
          res.writeHead(proxyRes.statusCode, out);
          res.end(body);
        } catch {}
        log(
          `${req.method} ${req.url.split("?")[0]} -> ${proxyRes.statusCode} bytes=${body.length} ms=${Date.now() - t0}`,
        );
      });
    },
  );
  const quiet = () => {};
  proxyReq.on("error", (err) => {
    log(`${req.method} ${req.url} proxy-error ${err.message}`);
    if (!res.headersSent) res.writeHead(502);
    try {
      res.end("bad gateway");
    } catch {}
  });
  req.on("error", quiet);
  res.on("error", quiet);
  req.pipe(proxyReq);
});

server.on("upgrade", (req, socket, head) => {
  const quiet = () => {};
  socket.on("error", quiet);
  const proxyReq = http.request({
    host: "127.0.0.1",
    port: TARGET_PORT,
    path: req.url,
    method: req.method,
    headers: req.headers,
  });
  proxyReq.on("upgrade", (proxyRes, proxySocket, proxyHead) => {
    proxySocket.on("error", quiet);
    try {
      const statusLine = `HTTP/${proxyRes.httpVersion} ${proxyRes.statusCode} ${proxyRes.statusMessage}\r\n`;
      socket.write(statusLine);
      for (const [k, v] of Object.entries(proxyRes.headers)) {
        if (v !== undefined) socket.write(`${k}: ${Array.isArray(v) ? v.join(", ") : v}\r\n`);
      }
      socket.write("\r\n");
      if (proxyHead && proxyHead.length) proxySocket.unshift(proxyHead);
    } catch {
      proxySocket.destroy();
      try {
        socket.destroy();
      } catch {}
      return;
    }
    log(`WS upgrade ${req.url} -> 101`);
    proxySocket.pipe(socket);
    socket.pipe(proxySocket);
  });
  proxyReq.on("error", (e) => {
    log(`WS upgrade ${req.url} failed: ${e.message}`);
    try {
      socket.destroy();
    } catch {}
  });
  proxyReq.end();
});

server.listen(LISTEN_PORT, "127.0.0.1", () =>
  console.log(
    `buffering proxy up on 127.0.0.1:${LISTEN_PORT} -> 127.0.0.1:${TARGET_PORT} (public host: ${PUBLIC_HOST ?? "per-request"})`,
  ),
);
