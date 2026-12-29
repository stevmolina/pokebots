// Gathers real WebRTC host candidates in Electron and checks the opt-in UDP range.
// No STUN server and no TURN server. Writes .openbot-build/team-webrtc-udp-port-range-e2e/report.json.
// Run: bun scripts/team-webrtc-udp-port-range-e2e.ts
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "team-webrtc-udp-port-range-e2e");
const REPORT = join(OUT, "report.json");
const LIMIT_MS = 60_000;

function isReport(value: unknown): value is { status: string } {
  return typeof value === "object" && value !== null && "status" in value && typeof value.status === "string";
}

function electronBinary(): string {
  const root = join(ROOT, "node_modules", "electron");
  const relative = readFileSync(join(root, "path.txt"), "utf8").trim();
  const binary = join(root, "dist", relative);
  if (!existsSync(binary)) throw new Error(`Electron is not installed at ${binary}.`);
  return binary;
}

function sharedPath(): {
  inProcessCallsLoad: true;
  bridgeChildCallsLoad: true;
  appliedBeforeLoad: true;
  bridgeChildInheritsEnv: true;
  bridgeChildSpawned: false;
} {
  const windowSource = readFileSync(join(ROOT, "src/main/team-webrtc-window.ts"), "utf8");
  const loadAt = windowSource.indexOf("export function loadTeamWebRtcPage");
  const applyAt = windowSource.indexOf("applyTeamWebRtcUdpPortRange(window.webContents)", loadAt);
  const loadUrlAt = windowSource.indexOf("window.loadURL", loadAt);
  if (loadAt < 0 || applyAt < 0 || loadUrlAt < 0 || applyAt > loadUrlAt) {
    throw new Error("The port range is not applied before the team page loads.");
  }
  const bridge = readFileSync(join(ROOT, "src/main/team-webrtc-bridge.ts"), "utf8");
  const child = readFileSync(join(ROOT, "src/main/team-bridge-child.ts"), "utf8");
  const spawned = readFileSync(join(ROOT, "src/main/team-bridge-process.ts"), "utf8");
  if (!bridge.includes("loadTeamWebRtcPage(")) throw new Error("The in-process host does not load the shared page.");
  if (!child.includes("loadTeamWebRtcPage(")) throw new Error("The bridge child does not load the shared page.");
  if (!/env:\s*\{[^}]*\.\.\.process\.env/u.test(spawned)) {
    throw new Error("The bridge child does not inherit the host environment.");
  }
  return {
    inProcessCallsLoad: true,
    bridgeChildCallsLoad: true,
    appliedBeforeLoad: true,
    bridgeChildInheritsEnv: true,
    bridgeChildSpawned: false,
  };
}

await mkdir(OUT, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), "team-udp-range-"));
const bundle = join(scratch, "team-webrtc-udp-port-range-electron.mjs");
const userData = join(scratch, "user-data");
let failed = false;

try {
  const built = spawnSync(
    process.execPath,
    [
      "build",
      join(ROOT, "scripts/team-webrtc-udp-port-range-electron.ts"),
      "--target=node",
      "--format=esm",
      "--external=electron",
      `--outfile=${bundle}`,
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
  if (built.status !== 0) {
    throw new Error(`bun build failed: ${built.stderr}`);
  }

  const binary = electronBinary();
  const electronArgs = [
    ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []),
    bundle,
    `--user-data=${userData}`,
    `--report=${REPORT}`,
  ];
  const command = process.env.DISPLAY ? binary : "xvfb-run";
  const args = process.env.DISPLAY
    ? electronArgs
    : ["-a", "--server-args=-screen 0 1280x800x24", binary, ...electronArgs];
  const env = withoutElectronRuntimeFlags(process.env);
  delete env.POKEBOTS_TEAM_UDP_PORT_RANGE;

  const code = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, LIMIT_MS);
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (exitCode) => {
      clearTimeout(timer);
      if (exitCode !== 0 && stderr.trim()) process.stderr.write(stderr);
      resolve(exitCode);
    });
  });

  const parsed = JSON.parse(await readFile(REPORT, "utf8"));
  if (!isReport(parsed) || parsed.status !== "passed" || code !== 0) {
    throw new Error(`Electron candidate check failed (exit ${code ?? "none"}).`);
  }
  const shared = sharedPath();
  await writeFile(REPORT, `${JSON.stringify({ ...parsed, shared }, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ status: "passed", report: REPORT })}\n`);
} catch (error) {
  failed = true;
  const reason = error instanceof Error ? error.message : "The UDP range check failed.";
  let current: unknown = { status: "failed", reason };
  try {
    const parsed = JSON.parse(await readFile(REPORT, "utf8"));
    if (isReport(parsed)) current = { ...parsed, launcherReason: reason };
  } catch {
    // Electron wrote no report.
  }
  await writeFile(REPORT, `${JSON.stringify(current, null, 2)}\n`);
  process.stderr.write(`${reason}\n`);
  process.exitCode = 1;
} finally {
  await rm(scratch, { recursive: true, force: true });
  if (failed) process.exitCode = 1;
}
