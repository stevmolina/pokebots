// One-command cloud-iPhone loop for the Pokebots native app (Expo dev client).
// A coding agent runs `start`, edits JS, sees it on screen in seconds via
// Fast Refresh, then runs `stop`. No local simulator needed.
//
// Usage:
//   node scripts/mobile-cloud/limrun-session.mjs start [--run-id ID] [--app-path DIR]
//     [--metro-port P] [--proxy-port P] [--remote-port R] [--phone-model M] [--hold]
//   node scripts/mobile-cloud/limrun-session.mjs status
//   node scripts/mobile-cloud/limrun-session.mjs screenshot <file>
//   node scripts/mobile-cloud/limrun-session.mjs tree [--json-out F]
//   node scripts/mobile-cloud/limrun-session.mjs reload
//   node scripts/mobile-cloud/limrun-session.mjs stop
//
// start: newest successful mobile-dev-client workflow run (any branch;
// --run-id overrides) or --app-path. The .app is cached under
// .openbot-build/limrun-ios/apps/<run-id>/, so the second start is instant.
// Then: Metro (log to file, big heap) + buffering proxy + phone + reverse
// tunnel + install + open dev-client URL + tap through overlays until the
// home screen shows. State lands in .openbot-build/limrun-ios/state.json.
// stop: delete the phone, kill Metro/proxy/tunnel, verify list is clean.
//
// --hold: after start, keep this process running until Metro or the proxy exits. On a Mac
// with a dev-server reaper (Steven's dev-orphan-stop), a server whose starting process is gone
// is stopped about 3 minutes later, which breaks the phone's hidden pages and leaves every
// server on "Reconnecting". Run `start --hold` in the background so the agent holds Metro.
//
// Phones cost credits. Use the displayed phone ID to clean up a failed start.
// Never print ~/.lim/config.yaml or any key.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findFreePort, killPid, lim, pidAlive, pollScreen, sleep, waitForMetro } from "./limrun-common.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIR = path.join(ROOT, ".openbot-build", "limrun-ios");
const STATE_FILE = path.join(DIR, "state.json");
const METRO_LOG = path.join(DIR, "metro.log");
const PROXY_LOG = path.join(DIR, "proxy-access.log");
const APPS_DIR = path.join(DIR, "apps");

const HOME_NEEDLE = "Connect to Pokebots on your computer.";
const DISPLAY_PREFIX = "limrun-ios-";
const PHONE_LABEL = "limrun-ios-session";
const WORKFLOW_NAME = "Mobile dev client for cloud phones";
const REMOTE_PORTS = [57094, 57095, 57096, 57097, 57098, 57099, 57093, 57090, 57091, 57092];

const err = (m) => console.error(m);
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

function usage() {
  console.error(`usage:
  limrun-session.mjs start [--run-id ID] [--app-path DIR] [--metro-port P] [--proxy-port P] [--remote-port R] [--phone-model M] [--hold]
  limrun-session.mjs status | screenshot <file> | tree [--json-out F] | reload | stop`);
  process.exit(2);
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return null;
  }
}

function repoSlug() {
  try {
    const url = execFileSync("git", ["config", "--get", "remote.origin.url"], { encoding: "utf8" }).trim();
    const m = url.match(/github\.com[/:]([^/]+\/[^/]+?)(\.git)?$/);
    if (m) return m[1];
  } catch {}
  return "stevmolina/pokebots";
}

// Newest successful run of the dev-client workflow, any branch.
function newestGoodRun() {
  const slug = repoSlug();
  const out = execFileSync("gh", ["api", `repos/${slug}/actions/runs?status=success&per_page=50`], {
    encoding: "utf8",
    timeout: 60_000,
  });
  const runs = JSON.parse(out).workflow_runs ?? [];
  const hit = runs.find((r) => r.name === WORKFLOW_NAME && r.conclusion === "success");
  return hit ? String(hit.id) : null;
}

function unzipApp(zipFile, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  execFileSync("unzip", ["-q", "-o", zipFile, "-d", destDir], { timeout: 300_000 });
  const found = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name.endsWith(".app")) found.push(p);
        else walk(p);
      }
    }
  };
  walk(destDir);
  if (!found.length) throw new Error(`no .app inside ${zipFile}`);
  return found[0];
}

// Resolve the dev-client .app: run-id cache, GH artifact download, or --app-path.
function resolveApp({ runId, appPath }) {
  let key = runId;
  if (!key && !appPath) {
    key = newestGoodRun();
    if (!key)
      throw new Error(
        "no successful dev-client run found; pass --app-path or dispatch the mobile-dev-client workflow first",
      );
  }
  if (key) {
    const hit = path.join(APPS_DIR, key);
    const cands = fs.existsSync(hit)
      ? fs
          .readdirSync(hit)
          .filter((e) => e.endsWith(".app"))
          .map((e) => path.join(hit, e))
      : [];
    if (cands.length) return { app: cands[0], runId: key, cached: true };
    err(`downloading ios-dev-client artifact of run ${key} ...`);
    const dl = path.join(DIR, `dl-${key}`);
    fs.rmSync(dl, { recursive: true, force: true });
    fs.mkdirSync(dl, { recursive: true });
    execFileSync("gh", ["run", "download", key, "-R", repoSlug(), "-n", "ios-dev-client", "-D", dl], {
      timeout: 600_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const zips = fs
      .readdirSync(dl)
      .filter((e) => e.endsWith(".zip"))
      .map((e) => path.join(dl, e));
    if (!zips.length) throw new Error(`artifact of run ${key} holds no zip`);
    fs.mkdirSync(hit, { recursive: true });
    const app = unzipApp(zips[0], hit);
    fs.rmSync(dl, { recursive: true, force: true });
    return { app, runId: key, cached: false };
  }
  const st = fs.statSync(appPath);
  if (!st.isDirectory() || !appPath.endsWith(".app")) throw new Error(`--app-path is not a .app dir: ${appPath}`);
  const hit = path.join(APPS_DIR, "local");
  if (fs.existsSync(path.join(hit, path.basename(appPath))))
    return { app: path.join(hit, path.basename(appPath)), runId: "local", cached: true };
  fs.mkdirSync(hit, { recursive: true });
  execFileSync("cp", ["-R", appPath, hit], { timeout: 300_000 });
  return { app: path.join(hit, path.basename(appPath)), runId: "local", cached: false };
}

function spawnDetached(cmd, args, { cwd, env, outFile }) {
  const fd = fs.openSync(outFile, "a");
  const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", fd, fd], detached: false });
  child.unref();
  return child.pid;
}

function startMetro(metroPort, app) {
  if (pidAliveRunning(metroPort)) throw new Error(`something already answers on :${metroPort}`);
  const fingerprintPath = path.join(app, "EXUpdates.bundle", "fingerprint");
  const fingerprint = fs.existsSync(fingerprintPath) ? fs.readFileSync(fingerprintPath, "utf8").trim() : "";
  return spawnDetached("bunx", ["expo", "start", "--port", String(metroPort), "--dev-client"], {
    cwd: path.join(ROOT, "apps/mobile"),
    // The tunnel serves Metro directly. Expo account requests can delay its manifest.
    env: {
      ...process.env,
      EXPO_OFFLINE: "1",
      NODE_OPTIONS: "--max-old-space-size=8192",
      POKEBOTS_LIMRUN_IOS_RUNTIME_VERSION: fingerprint,
    },
    outFile: METRO_LOG,
  });
}

async function warmIosBundle(metroPort) {
  const metro = new URL(`http://127.0.0.1:${metroPort}`);
  const manifest = await fetch(metro, {
    headers: { "expo-platform": "ios", accept: "application/expo+json" },
    signal: AbortSignal.timeout(120_000),
  });
  if (!manifest.ok) throw new Error(`Metro iOS manifest returned HTTP ${manifest.status}`);
  const launchAsset = new URL((await manifest.json()).launchAsset.url, metro);
  const bundle = await fetch(new URL(launchAsset.pathname + launchAsset.search, metro), {
    signal: AbortSignal.timeout(600_000),
  });
  if (!bundle.ok || !bundle.body) throw new Error(`Metro iOS bundle returned HTTP ${bundle.status}`);
  await bundle.body.pipeTo(new WritableStream());
}

function pidAliveRunning(port) {
  try {
    execFileSync("curl", ["-sS", "--max-time", "5", `http://127.0.0.1:${port}/status`], {
      timeout: 10_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return true;
  } catch {
    return false;
  }
}

function startProxy({ metroPort, proxyPort, publicHost }) {
  return spawnDetached("node", [path.join(ROOT, "scripts/mobile-cloud/limrun-proxy.mjs")], {
    cwd: ROOT,
    env: {
      ...process.env,
      TARGET_PORT: String(metroPort),
      LISTEN_PORT: String(proxyPort),
      PUBLIC_HOST: publicHost,
      PROXY_LOG,
    },
    outFile: path.join(DIR, "proxy.log"),
  });
}

async function phoneReady(phoneId) {
  const t0 = Date.now();
  while (Date.now() - t0 < 600_000) {
    const list = lim(["ios", "list", "--json"], { step: "phone_ready" });
    if (list.includes(phoneId) && !/creating|provisioning/i.test(list)) return Date.now() - t0;
    await sleep(5000);
  }
  throw new Error("phone never became ready");
}

function parsePhoneId(createOut) {
  const m = createOut.match(/"id"\s*:\s*"([^"]+)"/) ?? createOut.match(/[0-9a-f-]{36}/);
  if (!m) throw new Error(`could not parse phone id from: ${createOut.slice(0, 200)}`);
  return m[1];
}

async function openTunnel(phoneId, proxyPort, wanted) {
  const ports = wanted ? [wanted, ...REMOTE_PORTS.filter((p) => p !== wanted)] : REMOTE_PORTS;
  let lastErr = null;
  for (const rp of ports) {
    try {
      const revOut = lim(["ios", "reverse", `${rp}:${proxyPort}`, "--id", phoneId], { step: "tunnel" });
      const ep = revOut.match(/\d+\.\d+\.\d+\.\d+:\d+/);
      if (!ep) throw new Error(`could not parse reverse endpoint from: ${revOut.slice(0, 200)}`);
      const kp = revOut.match(/kill (\d+)/);
      return { publicHost: ep[0], remotePort: rp, tunnelPid: kp ? Number(kp[1]) : null };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`no reverse port worked: ${lastErr?.message}`);
}

function cleanup(state) {
  if (!state) return;
  if (state.tunnelPid) killPid(state.tunnelPid);
  if (state.phoneId) {
    try {
      lim(["ios", "delete", state.phoneId], { step: "cleanup" });
      err(`phone ${state.phoneId} deleted`);
    } catch (e) {
      err(`phone delete failed: ${e.message}`);
    }
  }
  killPid(state.proxyPid);
  killPid(state.metroPid);
  try {
    fs.rmSync(STATE_FILE, { force: true });
  } catch {}
}

async function cmdStart(args) {
  const o = {
    runId: null,
    appPath: null,
    metroPort: 0,
    proxyPort: 0,
    remotePort: 0,
    phoneModel: "iphone",
    hold: false,
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const next = () => args[++i];
    if (a === "--run-id") o.runId = next();
    else if (a === "--app-path") o.appPath = next();
    else if (a === "--metro-port") o.metroPort = Number(next());
    else if (a === "--proxy-port") o.proxyPort = Number(next());
    else if (a === "--remote-port") o.remotePort = Number(next());
    else if (a === "--phone-model") o.phoneModel = next();
    else if (a === "--hold") o.hold = true;
    else usage();
  }
  if (o.metroPort === 8090 || o.proxyPort === 8090) throw new Error("port 8090 belongs to another agent");
  const live = readState();
  if (live?.phoneId) {
    try {
      if (lim(["ios", "list", "--json"], { step: "start" }).includes(live.phoneId)) {
        err(`session already runs (phone ${live.phoneId}); stop it first`);
        process.exit(1);
      }
    } catch {}
  }
  fs.mkdirSync(DIR, { recursive: true });
  const timings = {};
  let t0 = Date.now();

  t0 = Date.now();
  const { app, runId, cached } = resolveApp(o);
  timings.appResolveMs = Date.now() - t0;

  const metroPort = o.metroPort || (await findFreePort(8091));
  if (metroPort === 8090) throw new Error("port 8090 belongs to another agent");
  const proxyPort = o.proxyPort || (await findFreePort(metroPort + 1));

  const state = {
    runId,
    app,
    metroPort,
    proxyPort,
    phoneId: null,
    metroPid: null,
    proxyPid: null,
    tunnelPid: null,
    metroPublic: null,
    devUrl: null,
    displayName: null,
    startedAt: new Date().toISOString(),
  };
  const onSignal = () => {
    err("\ninterrupted; cleaning up ...");
    cleanup(state);
    process.exit(130);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    err(`metro :${metroPort} starting ...`);
    state.metroPid = startMetro(metroPort, app);
    t0 = Date.now();
    await waitForMetro(metroPort);
    err("warming the iOS bundle ...");
    await warmIosBundle(metroPort);
    timings.metroUpMs = Date.now() - t0;

    state.proxyPid = startProxy({ metroPort, proxyPort, publicHost: "" });
    await sleep(1500);

    const stamp = new Date().toISOString().slice(5, 19).replace(/[-:T]/g, "");
    state.displayName = `${DISPLAY_PREFIX}${stamp}`;
    err("phone creating ...");
    t0 = Date.now();
    const createOut = lim(
      [
        "ios",
        "create",
        "--model",
        o.phoneModel,
        "--display-name",
        state.displayName,
        "--label",
        PHONE_LABEL,
        "--inactivity-timeout",
        "30m",
        "--json",
      ],
      { timeoutMs: 300_000, step: "phone_ready" },
    );
    state.phoneId = parsePhoneId(createOut);
    timings.phoneCreateMs = Date.now() - t0;
    timings.phoneReadyMs = await phoneReady(state.phoneId);

    t0 = Date.now();
    const tun = await openTunnel(state.phoneId, proxyPort, o.remotePort || 0);
    state.metroPublic = `http://${tun.publicHost}`;
    state.tunnelPid = tun.tunnelPid;
    timings.tunnelMs = Date.now() - t0;
    err(`tunnel: phone ${state.metroPublic} -> local :${proxyPort}`);
    killPid(state.proxyPid);
    await sleep(500);
    state.proxyPid = startProxy({ metroPort, proxyPort, publicHost: tun.publicHost });
    await sleep(1500);

    t0 = Date.now();
    lim(["ios", "install", app, "--id", state.phoneId], { timeoutMs: 300_000, step: "install" });
    timings.installMs = Date.now() - t0;

    state.devUrl = `openbot://expo-development-client/?url=${encodeURIComponent(state.metroPublic)}`;
    t0 = Date.now();
    lim(["ios", "open-url", state.devUrl, "--id", state.phoneId], { step: "first_load" });
    const fl = await pollScreen(state.phoneId, HOME_NEEDLE, { everyMs: 2000, maxMs: 240_000, step: "first_load" });
    if (!fl.found) throw new Error("home screen never appeared");
    timings.firstLoadMs = fl.ms;
    timings.taps = fl.taps;

    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
    const total =
      timings.appResolveMs +
      timings.metroUpMs +
      timings.phoneCreateMs +
      timings.phoneReadyMs +
      timings.tunnelMs +
      timings.installMs +
      timings.firstLoadMs;
    console.log(`SESSION start ok in ${secs(total)} (app ${cached ? "cache" : "fresh"} run ${runId})`);
    console.log(
      `phone ${state.phoneId} (${state.displayName}) · metro :${metroPort} pid ${state.metroPid} · proxy :${proxyPort} pid ${state.proxyPid}`,
    );
    console.log(
      `app_resolve=${secs(timings.appResolveMs)} metro_up=${secs(timings.metroUpMs)} phone_create=${secs(timings.phoneCreateMs)} phone_ready=${secs(timings.phoneReadyMs)} tunnel=${secs(timings.tunnelMs)} install=${secs(timings.installMs)} first_load=${secs(timings.firstLoadMs)} taps=${fl.taps}`,
    );
    console.log(`state ${STATE_FILE} · metro log ${METRO_LOG}`);
  } catch (e) {
    cleanup(state);
    throw e;
  }
  if (!o.hold) {
    err("note: without --hold, a dev-server reaper may stop Metro once this process exits");
    return;
  }
  // Holding: the phone stays up after this process ends (run `stop` to end the session).
  process.off("SIGINT", onSignal);
  process.off("SIGTERM", onSignal);
  console.log(`SESSION holding Metro pid ${state.metroPid} and proxy pid ${state.proxyPid}; run stop to end`);
  while (pidAlive(state.metroPid) && pidAlive(state.proxyPid)) await sleep(5000);
  console.log("SESSION hold ended: Metro or the proxy exited");
}

function cmdStatus() {
  const s = readState();
  if (!s) {
    err("no session state; start one first");
    process.exit(1);
  }
  let phone = "gone";
  try {
    phone = lim(["ios", "list", "--json"], { step: "status" }).includes(s.phoneId) ? "up" : "gone";
  } catch (e) {
    phone = `list failed: ${e.message}`;
  }
  let metro = "down";
  try {
    const out = execFileSync("curl", ["-sS", "--max-time", "10", `http://127.0.0.1:${s.metroPort}/status`], {
      encoding: "utf8",
      timeout: 15_000,
    });
    metro = out.includes("packager-status:running") ? "healthy" : `odd: ${out.slice(0, 80)}`;
  } catch {}
  const procs = `metro pid ${s.metroPid} ${pidAlive(s.metroPid) ? "alive" : "dead"} · proxy pid ${s.proxyPid} ${pidAlive(s.proxyPid) ? "alive" : "dead"}`;
  console.log(`SESSION phone ${s.phoneId} ${phone} · metro :${s.metroPort} ${metro} · ${procs}`);
  try {
    const log = fs.readFileSync(METRO_LOG, "utf8").trimEnd().split("\n").slice(-8).join("\n");
    console.log(`--- metro log tail ---\n${log}`);
  } catch {}
}

function needState() {
  const s = readState();
  if (!s?.phoneId) {
    err("no live session; run start first");
    process.exit(1);
  }
  return s;
}

async function cmdScreenshot(file) {
  if (!file) usage();
  const s = needState();
  lim(["ios", "screenshot", file, "--id", s.phoneId], { timeoutMs: 120_000, step: "screenshot" });
  console.log(`SESSION screenshot ${file}`);
}

async function cmdTree(jsonOut) {
  const s = needState();
  const out = lim(["ios", "element-tree", "--id", s.phoneId, "--json"], { timeoutMs: 60_000, step: "tree" });
  if (jsonOut) fs.writeFileSync(jsonOut, out);
  else console.log(out);
}

async function cmdReload() {
  const s = needState();
  const t0 = Date.now();
  lim(["ios", "open-url", s.devUrl, "--id", s.phoneId], { step: "reload" });
  const r = await pollScreen(s.phoneId, HOME_NEEDLE, { everyMs: 2000, maxMs: 120_000, step: "reload" });
  console.log(`SESSION reload ${r.found ? `ok in ${secs(Date.now() - t0)}` : "MISS"} taps=${r.taps}`);
  if (!r.found) process.exit(1);
}

async function cmdStop() {
  const s = readState();
  if (!s) {
    console.log("SESSION stop ok (no session in this worktree)");
    return;
  }
  cleanup(s);
  await sleep(2000);
  const phoneLeft = lim(["ios", "list", "--json"], { step: "stop" }).includes(s.phoneId);
  const procsLeft = [s.metroPid, s.proxyPid].filter(pidAlive);
  if (phoneLeft || procsLeft.length) {
    err(`SESSION stop INCOMPLETE: phones ${phoneLeft ? s.phoneId : "-"} pids ${procsLeft.join(",") || "-"}`);
    process.exit(1);
  }
  console.log("SESSION stop ok (phone gone, Metro and proxy dead)");
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "start") await cmdStart(rest);
  else if (cmd === "status") cmdStatus();
  else if (cmd === "screenshot") await cmdScreenshot(rest[0]);
  else if (cmd === "tree") await cmdTree(rest[0] === "--json-out" ? rest[1] : null);
  else if (cmd === "reload") await cmdReload();
  else if (cmd === "stop") await cmdStop();
  else usage();
}

await main();
