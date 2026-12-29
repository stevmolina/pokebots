/**
 * Writes `out/main/pokebots-runner.js` with each build of the main process: the runner as one script
 * that needs no `node_modules`, so that Bun can run a copy of it outside the app. It is part of
 * `out/**`, so the app, the Mac small update and the server image carry it.
 */
import { execFileSync } from "node:child_process";
import type { Plugin } from "vite";

export function pokebotsRunnerBundle(root: string): Plugin {
  return {
    name: "pokebots-runner-bundle",
    closeBundle() {
      // Inherited, so the build output shows why it failed.
      execFileSync("bun", ["run", "build:pokebots-runner"], { cwd: root, stdio: "inherit" });
    },
  };
}
