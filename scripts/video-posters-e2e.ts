// Makes the poster of real videos with the real decode window of the host (`src/main/video-posters.ts`):
// an upright video, one with its index at the end, one that a phone recorded on its side, one that starts
// black, and a file that does not decode. Then it checks that a poster is kept, that requests share one
// decode, and that a new video waits while the computer is under load.
// Run: `bun run test:video-posters` (Linux without a display: `xvfb-run -a bun run test:video-posters`).
// Writes .openbot-build/video-posters-e2e/report.json and the posters.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env";

const project = resolve(import.meta.dirname, "..");
const out = join(project, ".openbot-build/video-posters-e2e");
const reportPath = join(out, "report.json");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

function run(command: string, args: string[]): number {
  const env = withoutElectronRuntimeFlags(process.env);
  return spawnSync(command, args, { cwd: project, env, stdio: "inherit", timeout: 90_000 }).status ?? 1;
}

const entry = join(out, "video-posters.mjs");
const built = run(process.execPath, [
  "build",
  join(project, "scripts/video-posters-electron.ts"),
  "--target=node",
  "--format=esm",
  "--external=electron",
  `--outfile=${entry}`,
]);
if (built !== 0) throw new Error("The check did not build.");
const status = run(join(project, "node_modules/.bin/electron"), [
  ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  entry,
  `--fixtures=${join(project, "scripts/fixtures/video-posters")}`,
  `--root=${mkdtempSync(join(tmpdir(), "openbot-video-posters-"))}`,
  `--report-path=${reportPath}`,
]);
process.stdout.write(readFileSync(reportPath, "utf8"));
process.exit(status);
