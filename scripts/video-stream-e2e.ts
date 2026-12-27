// Plays videos from a slow fake server in the real Chromium of the app, through the real part reader of
// the desktop client (`src/main/remote-media-stream.ts`). It checks that a video starts before the whole
// file is here, with its index at the start or at the end, that a seek and a replay read only what is not
// kept, that a player that leaves stops the reads, that the chat goes first, and that a removed server
// leaves no parts behind.
// Run: `bun run test:video-stream` (Linux without a display: `xvfb-run -a bun run test:video-stream`).
// Writes .openbot-build/video-stream-e2e/report.json.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env";

const project = resolve(import.meta.dirname, "..");
const out = join(project, ".openbot-build/video-stream-e2e");
const reportPath = join(out, "report.json");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

function run(command: string, args: string[]): number {
  const env = withoutElectronRuntimeFlags(process.env);
  return spawnSync(command, args, { cwd: project, env, stdio: "inherit", timeout: 90_000 }).status ?? 1;
}

const entry = join(out, "video-stream.mjs");
const built = run(process.execPath, [
  "build",
  join(project, "scripts/video-stream-electron.ts"),
  "--target=node",
  "--format=esm",
  "--external=electron",
  `--outfile=${entry}`,
]);
if (built !== 0) throw new Error("The check did not build.");
const status = run(join(project, "node_modules/.bin/electron"), [
  ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  "--autoplay-policy=no-user-gesture-required",
  entry,
  `--fixtures=${join(project, "scripts/fixtures/video-posters")}`,
  `--report-path=${reportPath}`,
]);
process.stdout.write(readFileSync(reportPath, "utf8"));
process.exit(status);
