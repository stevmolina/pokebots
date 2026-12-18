import { execFile, spawnSync } from "node:child_process";
import { redactSecrets } from "@pokebots/logging";
import { Effect } from "effect";
import type { SharedAgent } from "./sync";
import type { Entry } from "./transfer";

// Start a fresh local provider session with the authoritative transcript. Never pass a home
// provider session id, a runner MCP bridge or any credentials in the prompt.
export const localTurn = Effect.fn("Independent.localTurn")(function* (
  workspace: string,
  agent: SharedAgent,
  entries: Entry[],
  signal: AbortSignal,
) {
  const prompt = JSON.stringify({ agent, entries });
  return yield* Effect.tryPromise(
    () =>
      new Promise<string>((resolve, reject) => {
        const child = execFile(
          "/usr/bin/flock",
          [
            "--nonblock",
            "--no-fork",
            workspace,
            "codex",
            "exec",
            "--skip-git-repo-check",
            "--sandbox",
            "workspace-write",
            ...(agent.model ? ["--model", agent.model] : []),
            "-",
          ],
          {
            cwd: workspace,
            signal,
            maxBuffer: 1024 * 1024,
            env: {
              HOME: process.env.HOME,
              PATH: process.env.PATH,
              CODEX_HOME: process.env.CODEX_HOME,
              LANG: process.env.LANG,
            },
          },
          (error, stdout) => {
            if (error || !stdout.trim()) reject(new Error("Local provider failed"));
            else resolve(redactSecrets(stdout.trim()));
          },
        );
        child.stdin?.on("error", () => {});
        child.stdin?.end(
          "Continue this thread. Answer the last user entry. Use only local tools. Home-only tools are unavailable.\n" +
            prompt,
        );
      }),
  );
});

// A server can be killed before its provider exits. Linux keeps the workspace lock
// until the local process exits. Never start the pending request again.
export function providerStopped(workspace: string) {
  return spawnSync("/usr/bin/flock", ["--nonblock", workspace, "/usr/bin/true"], { stdio: "ignore" }).status === 0;
}
