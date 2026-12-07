// Buffering proxy for the Limrun reverse tunnel.
// Reads the full upstream (Metro) response, then re-sends it with an
// explicit Content-Length. Raw Metro responses break mid-download
// through the tunnel; one framed response survives.
// Env: TARGET_PORT (Metro), LISTEN_PORT (this proxy), PUBLIC_HOST
// (the phone-visible host:port, forwarded as X-Forwarded-Host).

import fs from "node:fs";
import http from "node:http";

const TARGET_PORT = Number(process.env.TARGET_PORT ?? "8091");
const LISTEN_PORT = Number(process.env.LISTEN_PORT ?? "8092");
const PUBLIC_HOST = process.env.PUBLIC_HOST ?? "";
const LOG = process.env.PROXY_LOG ?? "/tmp/limbench-proxy-access.log";

function log(line) {
  try {
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`);
  } catch {}
}

const server = http.createServer((req, res) => {
  const t0 = Date.now();
  const chunks = [];
  const headers = {
    ...req.headers,
    // Metro writes absolute URLs from the Host header, such as the bundle script of an Expo DOM
    // component page (`//<host>/node_modules/expo/dom/entry.bundle`). With 127.0.0.1 the phone's
    // WebView looks for Metro on its own loopback, the page never loads, and every server stays on
    // "Reconnecting · Attempt 1/5", because the peer lives in that hidden page.
    host: PUBLIC_HOST || req.headers.host || `127.0.0.1:${TARGET_PORT}`,
    ...(PUBLIC_HOST
      ? {
          "x-forwarded-host": PUBLIC_HOST,
          "x-forwarded-proto": "http",
          forwarded: `for=127.0.0.1;host=${PUBLIC_HOST};proto=http`,
        }
      : {}),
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
          `${req.method} ${String(req.url).split("?")[0]} -> ${proxyRes.statusCode} bytes=${body.length} ms=${Date.now() - t0}`,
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
  console.log(`limbench buffering proxy up on ${LISTEN_PORT} -> ${TARGET_PORT}`),
);
