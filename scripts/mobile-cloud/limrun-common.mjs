// Shared helpers for the Limrun cloud-phone scripts.
// Imported by limrun-bench.mjs and limrun-session.mjs. No new deps.

import { execFileSync } from "node:child_process";
import { createServer } from "node:net";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- lim wrapper with retries ----------------------------------------------
export const retryCounts = {};
export function lim(args, { timeoutMs = 120_000, step = "misc" } = {}) {
  const maxTries = 3;
  for (let tryNo = 1; tryNo <= maxTries; tryNo++) {
    try {
      const out = execFileSync("lim", args, {
        encoding: "utf8",
        timeout: timeoutMs,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (tryNo > 1) retryCounts[step] = (retryCounts[step] ?? 0) + 1;
      return out;
    } catch (e) {
      const last = tryNo === maxTries;
      console.error(
        `lim ${args.slice(0, 3).join(" ")} try ${tryNo}/${maxTries} failed: ${String(e.stderr ?? e.message).slice(0, 300)}`,
      );
      if (last) throw e;
      retryCounts[step] = (retryCounts[step] ?? 0) + 1;
    }
  }
}

export function elementTreeContains(out, needle) {
  if (out.includes(needle)) return true;
  try {
    const j = JSON.parse(out);
    const stack = [j];
    while (stack.length) {
      const v = stack.pop();
      if (typeof v === "string") {
        if (v.includes(needle)) return true;
      } else if (Array.isArray(v)) stack.push(...v);
      else if (v && typeof v === "object") stack.push(...Object.values(v));
    }
  } catch {}
  return false;
}

// Poll the element tree for a needle, tapping through Expo dev-client
// overlays on the way: the dev-menu intro ("Continue"), the dev-menu
// sheet and the transient "Link unavailable" interstitial (both
// dismissed with "Close"). Taps stop as soon as the needle shows.
export async function pollScreen(phoneId, needle, { everyMs, maxMs, step }) {
  const t0 = Date.now();
  let attempts = 0;
  let taps = 0;
  while (Date.now() - t0 < maxMs) {
    attempts++;
    let out = "";
    try {
      out = lim(["ios", "element-tree", "--id", phoneId, "--json"], { timeoutMs: 60_000, step });
    } catch {
      await sleep(everyMs);
      continue;
    }
    if (elementTreeContains(out, needle)) return { found: true, ms: Date.now() - t0, attempts, taps };
    if (taps < 8) {
      try {
        if (out.includes("This is the developer menu")) {
          lim(["ios", "tap-element", "--ax-label", "Continue", "--id", phoneId], { step });
          taps++;
        } else if (out.includes("Link unavailable") || out.includes("Open DevTools") || out.includes("TOOLS")) {
          lim(["ios", "tap-element", "--ax-label", "Close", "--id", phoneId], { step });
          taps++;
        }
      } catch {
        /* tap missed a disappearing overlay; keep polling */
      }
    }
    await sleep(everyMs);
  }
  return { found: false, ms: Date.now() - t0, attempts, taps };
}

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

// On macOS an IPv4 loopback bind can succeed while Metro listens on the IPv6
// wildcard. Check both addresses before assigning a port.
export async function findFreePort(from) {
  for (let port = from; port <= 65535; port++) {
    if ((await canListen(port, "127.0.0.1")) && (await canListen(port, "::"))) return port;
  }
  throw new Error(`no free TCP port at or above ${from}`);
}

function canListen(port, host) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", (error) => {
      if (error.code === "EADDRINUSE") resolve(false);
      else if (error.code === "EAFNOSUPPORT" && host === "::") resolve(true);
      else reject(error);
    });
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

// Wait until Metro answers /status with packager-status:running.
export async function waitForMetro(port, { maxMs = 300_000 } = {}) {
  const t0 = Date.now();
  for (;;) {
    try {
      const out = execFileSync("curl", ["-sS", "--max-time", "10", `http://127.0.0.1:${port}/status`], {
        encoding: "utf8",
        timeout: 15_000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (out.includes("packager-status:running")) return Date.now() - t0;
    } catch {}
    if (Date.now() - t0 > maxMs) throw new Error(`Metro on :${port} never became healthy`);
    await sleep(2000);
  }
}

// True when a PID is alive. Never throws.
export function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function killPid(pid) {
  if (!pidAlive(pid)) return false;
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
  return true;
}
