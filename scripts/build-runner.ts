// Builds the headless runner program (`bun run build:runner`): one file that `bun` runs. The commit is
// compiled in, so a runner can say which program it is, and its home can compare it.
import { spawnSync } from "node:child_process";
import { isRunnerRevision } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { RUNNER_REVISION_PREFIX } from "../src/main/runner-program-file";

const [outfile = ".openbot-build/runner.js"] = process.argv.slice(2);
const git = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
const revision = process.env.POKEBOTS_BUILD_COMMIT || (git.status === 0 ? git.stdout.trim() : "");
if (!isRunnerRevision(revision))
  process.stderr.write("No commit is known. A home shows this runner as unknown and offers no update to it.\n");

const build = spawnSync(
  process.execPath,
  [
    "build",
    "scripts/pokebots-headless-runner-main.ts",
    "--target=bun",
    "--outfile",
    outfile,
    ...(isRunnerRevision(revision)
      ? ["--define", `process.env.POKEBOTS_RUNNER_BUILD=${JSON.stringify(RUNNER_REVISION_PREFIX + revision)}`]
      : []),
  ],
  { stdio: "inherit" },
);
process.exit(build.status ?? 1);
