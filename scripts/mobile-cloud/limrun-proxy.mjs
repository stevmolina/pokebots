#!/usr/bin/env node
// Buffering reverse proxy for a Limrun reverse tunnel.
//
// The Limrun tunnel drops raw Metro responses part-way through a download. This proxy reads the
// whole upstream response first, then re-sends it as one framed response with an explicit
// Content-Length, and tells Metro the public host through Forwarded / X-Forwarded-Host so the
// manifest keeps asset URLs on the address the phone uses.
//
// Usage:
//   node limrun-proxy.mjs --target-port 8092 --listen-port 8093 --public-host 10.0.0.5:57093

import fs from "node:fs";
import http from "node:http";

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq === -1) {
      out[arg.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const TARGET_PORT = Number(args["target-port"] ?? 8092);
const LISTEN_PORT = Number(args["listen-port"] ?? 8093);
const PUBLIC_HOST = args["public-host"] ?? `127.0.0.1:${LISTEN_PORT}`;
const LOG = args.log ?? "/tmp/limrun-proxy-access.log";
const QUIET = args.quiet === "true" || args.quiet === "1";

function log(line) {
  if (QUIET) return;
  try {
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // The log is a convenience only.
  }
}

const server = http.createServer((req, res) => {
  const t0 = Date.now();
  const chunks = [];
  const headers = {
    ...req.headers,
    host: `127.0.0.1:${TARGET_PORT}`,
    "x-forwarded-host": PUBLIC_HOST,
    "x-forwarded-proto": "http",
    forwarded: `for=${PUBLIC_HOST.split(":")[0]};host=${PUBLIC_HOST};proto=http`,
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
      proxyRes.on("error", (error) => {
        log(`${req.method} ${req.url} upstream-error ${error.message}`);
        if (!res.headersSent) res.writeHead(502);
        try {
          res.end();
        } catch {
          // The client is gone.
        }
      });
      proxyRes.on("data", (chunk) => chunks.push(chunk));
      proxyRes.on("end", () => {
        const body = Buffer.concat(chunks);
        const out = { ...proxyRes.headers };
        delete out["transfer-encoding"];
        delete out["content-length"];
        out["content-length"] = String(body.length);
        out.connection = "close";
        try {
          res.writeHead(proxyRes.statusCode, out);
          res.end(body);
        } catch {
          // The client is gone.
        }
        log(`${req.method} ${req.url.split("?")[0]} -> ${proxyRes.statusCode} bytes=${body.length} ms=${Date.now() - t0}`);
      });
    },
  );
  const quiet = () => {};
  proxyReq.on("error", (error) => {
    log(`${req.method} ${req.url} proxy-error ${error.message}`);
    if (!res.headersSent) res.writeHead(502);
    try {
      res.end("bad gateway");
    } catch {
      // The client is gone.
    }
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
      for (const [key, value] of Object.entries(proxyRes.headers)) {
        if (value !== undefined) socket.write(`${key}: ${Array.isArray(value) ? value.join(", ") : value}\r\n`);
      }
      socket.write("\r\n");
      if (proxyHead && proxyHead.length) proxySocket.unshift(proxyHead);
    } catch {
      proxySocket.destroy();
      try {
        socket.destroy();
      } catch {
        // The client is gone.
      }
      return;
    }
    log(`WS upgrade ${req.url.split("?")[0]} -> 101`);
    proxySocket.pipe(socket);
    socket.pipe(proxySocket);
  });
  proxyReq.on("error", (error) => {
    log(`WS upgrade ${req.url} failed: ${error.message}`);
    try {
      socket.destroy();
    } catch {
      // The client is gone.
    }
  });
  proxyReq.end();
});

server.listen(LISTEN_PORT, "127.0.0.1", () => {
  process.stdout.write(`buffering proxy up on ${LISTEN_PORT} -> ${TARGET_PORT} (public ${PUBLIC_HOST})\n`);
});
