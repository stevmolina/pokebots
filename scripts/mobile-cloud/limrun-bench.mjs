// Repeatable timing script for the Pokebots native app (Expo dev client)
// on a Limrun cloud iPhone. Measures, does not fix.
//
// Usage:
//   node scripts/mobile-cloud/limrun-bench.mjs --metro-url <url> --runs N
//
// --metro-url  Public base URL the phone fetches, e.g.
//              http://10.244.66.194:57093  (Limrun reverse tunnel endpoint).
//              A later run can point this at a remote Metro instead.
// --runs N     Phone iterations (default 3).
//
// Optional:
//   --app-path <dir>       Dev-client .app to install (default: looks for
//                          Pokebots.app under /tmp/limbench-dl).
//   --local-metro-port P   Local Metro port for direct bundle curl (default 8091).
//   --proxy-port P         Local buffering-proxy port (default 8092).
//                          Use --no-proxy for a remote Metro run.
//   --remote-port R        Tunnel remote port, must be 57090-57099 (default 57093).
//   --no-tunnel            Skip `lim ios reverse` (remote Metro run).
//   --bundle-path P        Metro bundle path (default below).
//   --json-out F           Where to write the JSON report
//                          (default docs/mobile-cloud/limrun-bench-result.json).
//   --phone-model M        `lim ios create --model` (default iphone).
//
// The script manages the whole lifecycle: proxy, phone, tunnel, install,
// N measurement iterations, marker revert, phone delete. Metro itself must
// already run (locally on --local-metro-port, or remote behind --metro-url).
//
// Stages per iteration:
//   install, first_load, save_to_screen_auto, save_to_screen_reload.
// Plus one global metro_build_cold / metro_build_warm pair (direct curl,
// no phone, free).
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MARKER_FILE = path.join(ROOT, "packages/i18n/src/messages/en/mobile/auth.ts");
const MARKER_SRC = "Connect to Pokebots on your computer.";
const HOME_NEEDLE = "Connect to Pokebots on your computer.";
const DEFAULT_BUNDLE_PATH =
  "node_modules/expo-router/entry.bundle?platform=ios&dev=true&hot=false&lazy=true&transform.engine=hermes&transform.bytecode=1&transform.routerRoot=src%2Fapp&transform.reactCompiler=true&unstable_transformProfile=hermes-stable";

function parseArgs(argv) {
  const o = {
    runs: 3,
    localMetroPort: 8091,
    proxyPort: 8092,
    remotePort: 57093,
    tunnel: true,
    bundlePath: DEFAULT_BUNDLE_PATH,
    jsonOut: path.join(ROOT, "docs/mobile-cloud/limrun-bench-result.json"),
    phoneModel: "iphone",
    metroUrl: null,
    appPath: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--metro-url") o.metroUrl = next();
    else if (a === "--runs") o.runs = Number(next());
    else if (a === "--app-path") o.appPath = next();
    else if (a === "--local-metro-port") o.localMetroPort = Number(next());
    else if (a === "--proxy-port") o.proxyPort = Number(next());
    else if (a === "--remote-port") o.remotePort = Number(next());
    else if (a === "--no-tunnel") o.tunnel = false;
    else if (a === "--no-proxy") o.proxyPort = 0;
    else if (a === "--bundle-path") o.bundlePath = next();
    else if (a === "--json-out") o.jsonOut = next();
    else if (a === "--phone-model") o.phoneModel = next();
    else if (a === "--report-only") o.reportOnly = next();
    else {
      console.error(`unknown flag ${a}`);
      process.exit(2);
    }
  }
  if (!o.metroUrl && !o.tunnel) {
    console.error("missing --metro-url (required with --no-tunnel)");
    process.exit(2);
  }
  return o;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

// ---- lim wrapper with retries ------------------------------------------------
const retryCounts = {};
function lim(args, { timeoutMs = 120_000, step = "misc" } = {}) {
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

function elementTreeContains(out, needle) {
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

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

function findApp() {
  const cands = ["/tmp/limbench-dl/ios-dev-client/iosapp/Pokebots.app", "/tmp/ios-dev-client/iosapp/Pokebots.app"];
  for (const c of cands) {
    try {
      if (fs.statSync(c).isDirectory()) return c;
    } catch {}
  }
  return null;
}

function setMarker(token) {
  const src = fs.readFileSync(MARKER_FILE, "utf8");
  if (!src.includes(MARKER_SRC)) throw new Error("marker source string missing");
  if (token === null) return src; // just read
  if (src.includes("bench-")) throw new Error("marker already present, refusing");
  return src;
}

function writeMarker(token) {
  const src = fs.readFileSync(MARKER_FILE, "utf8");
  if (src.includes("(bench-")) throw new Error("marker already present, refusing");
  fs.writeFileSync(MARKER_FILE, src.replace(MARKER_SRC, `${MARKER_SRC} (bench-${token})`));
}

// Poll for a needle, tapping through Expo dev-client overlays on the way:
// the dev-menu intro ("Continue"), the dev-menu sheet and the transient
// "Link unavailable" interstitial (both dismissed with "Close"). The app
// home screen sits underneath; taps stop as soon as the needle shows.
async function pollScreen(phoneId, needle, { everyMs, maxMs, step }) {
  const t0 = Date.now();
  let attempts = 0;
  let taps = 0;
  while (Date.now() - t0 < maxMs) {
    attempts++;
    let out = "";
    try {
      out = lim(["ios", "element-tree", "--id", phoneId, "--json"], {
        timeoutMs: 60_000,
        step,
      });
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

function curlBundle(localPort, bundlePath, outFile) {
  const t0 = Date.now();
  execFileSync("curl", ["-sS", "--max-time", "600", "-o", outFile, `http://127.0.0.1:${localPort}/${bundlePath}`], {
    timeout: 620_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const bytes = fs.statSync(outFile).size;
  return { ms: Date.now() - t0, bytes };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.reportOnly) {
    printReport(JSON.parse(fs.readFileSync(o.reportOnly, "utf8")));
    return;
  }
  const appPath = o.appPath ?? findApp();
  if (!appPath) {
    console.error("no .app found; pass --app-path");
    process.exit(2);
  }
  let metroPublic = (o.metroUrl ?? "").replace(/\/$/, "");
  let devUrl = metroPublic ? `openbot://expo-development-client/?url=${encodeURIComponent(metroPublic)}` : null;
  let publicHost = metroPublic.replace(/^https?:\/\//, "");
  let tunnelPid = null;

  const report = {
    startedAt: nowIso(),
    metroUrl: metroPublic,
    runs: o.runs,
    appPath,
    bundlePath: o.bundlePath,
    bundle: null,
    phone: null,
    iterations: [],
    retries: retryCounts,
    endedAt: null,
  };

  // 0. Direct Metro bundle fetch: cold then warm (no phone, free).
  console.error("== metro_build (direct curl, no phone) ==");
  const dlTmp = "/tmp/limbench-bundle.js";
  const cold = curlBundle(o.localMetroPort, o.bundlePath, dlTmp);
  console.error(`cold: ${cold.ms} ms, ${cold.bytes} bytes`);
  const warm = curlBundle(o.localMetroPort, o.bundlePath, dlTmp);
  console.error(`warm: ${warm.ms} ms, ${warm.bytes} bytes`);
  report.bundle = {
    coldMs: cold.ms,
    warmMs: warm.ms,
    bytes: warm.bytes,
  };

  // Proxy + phone lifecycle inside try/finally so cleanup always runs.
  let proxyProc = null;
  let phoneId = null;
  const originalMarkerSrc = setMarker(null);
  try {
    if (o.proxyPort) {
      proxyProc = spawn("node", [path.join(ROOT, "scripts/mobile-cloud/limrun-proxy.mjs")], {
        env: {
          ...process.env,
          TARGET_PORT: String(o.localMetroPort),
          LISTEN_PORT: String(o.proxyPort),
          PUBLIC_HOST: publicHost,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      await sleep(1500);
      if (proxyProc.exitCode !== null && proxyProc.exitCode !== 0)
        throw new Error(`proxy exited early with ${proxyProc.exitCode}`);
      console.error(`proxy up: 127.0.0.1:${o.proxyPort} -> Metro :${o.localMetroPort}`);
    }

    // 1. phone_ready: create to ready.
    console.error("== phone_ready ==");
    const tCreate = Date.now();
    const createOut = lim(
      ["ios", "create", "--model", o.phoneModel, "--display-name", "limbench", "--inactivity-timeout", "30m", "--json"],
      { timeoutMs: 300_000, step: "phone_ready" },
    );
    const m = createOut.match(/"id"\s*:\s*"([^"]+)"/) ?? createOut.match(/[0-9a-f-]{36}/);
    phoneId = m ? m[1] : createOut.trim().split(/\s+/).pop();
    // Wait until list shows it ready/running (up to 10 min).
    let ready = false;
    const tReady0 = Date.now();
    while (Date.now() - tReady0 < 600_000) {
      const list = lim(["ios", "list", "--json"], { step: "phone_ready" });
      if (list.includes(phoneId) && !/creating|provisioning/i.test(list)) {
        ready = true;
        break;
      }
      await sleep(5000);
    }
    if (!ready) throw new Error("phone never became ready");
    report.phone = { id: phoneId, createMs: Date.now() - tCreate };
    console.error(`phone ${phoneId} ready in ${report.phone.createMs} ms`);

    if (o.tunnel) {
      const revOut = lim(["ios", "reverse", `${o.remotePort}:${o.proxyPort || o.localMetroPort}`, "--id", phoneId], {
        step: "tunnel",
      });
      const ep = revOut.match(/\d+\.\d+\.\d+\.\d+:\d+/);
      if (!ep) throw new Error(`could not parse reverse endpoint from: ${revOut.slice(0, 200)}`);
      metroPublic = `http://${ep[0]}`;
      publicHost = ep[0];
      devUrl = `openbot://expo-development-client/?url=${encodeURIComponent(metroPublic)}`;
      report.metroUrl = metroPublic;
      const kp = revOut.match(/kill (\d+)/);
      if (kp) tunnelPid = Number(kp[1]);
      console.error(
        `tunnel: phone ${metroPublic} -> local :${o.proxyPort || o.localMetroPort} (pid ${tunnelPid ?? "?"})`,
      );
    }
    if (!devUrl) throw new Error("no dev URL (pass --metro-url with --no-tunnel)");
    // Proxy needs the live public host for Forwarded headers; restart it with it.
    if (proxyProc) {
      proxyProc.kill();
      await sleep(1000);
      proxyProc = spawn("node", [path.join(ROOT, "scripts/mobile-cloud/limrun-proxy.mjs")], {
        env: {
          ...process.env,
          TARGET_PORT: String(o.localMetroPort),
          LISTEN_PORT: String(o.proxyPort),
          PUBLIC_HOST: publicHost,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      await sleep(1500);
    }

    for (let n = 1; n <= o.runs; n++) {
      console.error(`== run ${n}/${o.runs} ==`);
      const it = {
        n,
        installMs: null,
        firstLoadMs: null,
        autoMs: null,
        autoFound: false,
        reloadMs: null,
        attempts: {},
      };

      // 2. install.
      const tI = Date.now();
      lim(["ios", "install", appPath, "--id", phoneId], {
        timeoutMs: 300_000,
        step: `install_r${n}`,
      });
      it.installMs = Date.now() - tI;

      // 4. first_load: open URL until the home subtitle shows.
      lim(["ios", "open-url", devUrl, "--id", phoneId], { step: `first_load_r${n}` });
      const fl = await pollScreen(phoneId, HOME_NEEDLE, {
        everyMs: 2000,
        maxMs: 240_000,
        step: `first_load_r${n}`,
      });
      it.firstLoadMs = fl.found ? fl.ms : null;
      it.attempts.firstLoad = fl.attempts;
      it.tapsFirstLoad = fl.taps;
      if (!fl.found) throw new Error(`run ${n}: home screen never appeared`);

      // 5. save_to_screen_auto: write marker, poll 60 s without reload.
      writeMarker(`${n}`);
      const auto = await pollScreen(phoneId, `(bench-${n})`, {
        everyMs: 1000,
        maxMs: 60_000,
        step: `auto_r${n}`,
      });
      it.autoMs = auto.found ? auto.ms : null;
      it.autoFound = auto.found;
      it.attempts.auto = auto.attempts;

      // 6. save_to_screen_reload: only if auto failed.
      if (!auto.found) {
        const tR = Date.now();
        lim(["ios", "open-url", devUrl, "--id", phoneId], { step: `reload_r${n}` });
        const rl = await pollScreen(phoneId, `(bench-${n})`, {
          everyMs: 1000,
          maxMs: 120_000,
          step: `reload_r${n}`,
        });
        it.reloadMs = rl.found ? Date.now() - tR : null;
        it.attempts.reload = rl.attempts;
      }

      // Revert the marker after every run.
      fs.writeFileSync(MARKER_FILE, originalMarkerSrc);
      console.error(
        `run ${n}: install=${it.installMs} first_load=${it.firstLoadMs} auto=${it.autoFound ? it.autoMs : "MISS"} reload=${it.reloadMs ?? "-"}`,
      );
      report.iterations.push(it);
    }
  } finally {
    try {
      fs.writeFileSync(MARKER_FILE, originalMarkerSrc);
    } catch {}
    if (phoneId) {
      try {
        lim(["ios", "delete", phoneId], { step: "cleanup" });
        console.error(`phone ${phoneId} deleted`);
      } catch (e) {
        console.error(`phone delete failed: ${e.message}`);
      }
    }
    if (tunnelPid) {
      try {
        process.kill(tunnelPid, "SIGTERM");
        console.error(`tunnel pid ${tunnelPid} stopped`);
      } catch {}
    }
    if (proxyProc) proxyProc.kill();
  }

  report.endedAt = nowIso();
  report.retries = retryCounts;
  fs.mkdirSync(path.dirname(o.jsonOut), { recursive: true });
  fs.writeFileSync(o.jsonOut, JSON.stringify(report, null, 2));
  printReport(report);
}

export function printReport(report) {
  const med = (k) => median(report.iterations.map((i) => i[k]).filter((v) => v !== null));
  const ms = (v) => (v === null || v === undefined ? "-" : `${(v / 1000).toFixed(1)}s`);
  const heads = report.iterations.map((i) => `run ${i.n}`).join(" | ");
  const divs = [...report.iterations, 0].map(() => "---").join("|");
  console.log("# limrun bench");
  console.log("");
  console.log(`Metro: ${report.metroUrl} · app: ${path.basename(report.appPath)} · ${report.startedAt}`);
  console.log("");
  console.log("Global stages (measured once, no phone minutes for the bundle rows):");
  console.log("");
  console.log(`- phone_ready: ${ms(report.phone?.createMs)}`);
  console.log(`- metro_build_cold: ${ms(report.bundle?.coldMs)} (${report.bundle?.bytes} bytes)`);
  console.log(`- metro_build_warm: ${ms(report.bundle?.warmMs)} (${report.bundle?.bytes} bytes)`);
  console.log("");
  console.log(`| stage | ${heads} | median |`);
  console.log(`|${divs}|---|`);
  console.log(`| install | ${report.iterations.map((i) => ms(i.installMs)).join(" | ")} | ${ms(med("installMs"))} |`);
  console.log(
    `| first_load | ${report.iterations.map((i) => ms(i.firstLoadMs)).join(" | ")} | ${ms(med("firstLoadMs"))} |`,
  );
  console.log(
    `| save_to_screen_auto | ${report.iterations.map((i) => (i.autoFound ? ms(i.autoMs) : "MISS")).join(" | ")} | ${ms(med("autoMs"))} |`,
  );
  console.log(
    `| save_to_screen_reload | ${report.iterations.map((i) => (i.reloadMs === null ? (i.autoFound ? "n/a" : "MISS") : ms(i.reloadMs))).join(" | ")} | ${ms(med("reloadMs"))} |`,
  );
  console.log("");
  console.log(`retries: ${JSON.stringify(report.retries ?? {})}`);
}

await main();
