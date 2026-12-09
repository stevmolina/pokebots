// A slow joined server must keep its saved agents.
//
// The script starts this worktree's host and test client when they are not running
// (`OPENBOT_DEV_CLIENT_TRANSPORT=webrtc` and `OPENBOT_DEV_SYNC_PROFILE=1`, so the shared
// dev profile keeps its joined server). It loads the remote workspace once, so a frame is saved.
// It then restarts the client. When the client starts the workspace read over an open link, the script
// stops the host for 20 seconds. The agent list hits its deadline. The sidebar must still list the
// saved agents and must not show "Could not read the agents". When the host continues, the list
// answers again.
//
// Writes `.openbot-build/slow-connect-saved-agents/report.json` and two sidebar screenshots.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createOpenBotLogger } from "@pokebots/logging";
import { connectToDevApp } from "./dev-automation/cdp-client";
import type { DevInstanceRecord } from "./dev-automation/instance-registry";
import { readDevInstanceRecords } from "./dev-automation/instance-registry";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", "slow-connect-saved-agents");
const PAUSE_S = 20;
const logger = createOpenBotLogger("slow-connect-saved-agents");

function records(service: DevInstanceRecord["service"]): DevInstanceRecord[] {
  return readDevInstanceRecords().filter(
    (record) => record.service === service && resolve(record.projectRoot) === ROOT,
  );
}

function hostMainPid(): number {
  const hosts = records("app");
  assert.equal(hosts.length, 1, "This worktree has no dev host.");
  const host = hosts[0];
  assert.ok(host);
  const children = execFileSync("pgrep", ["-P", String(host.pid)], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  const main = children.find((pid) =>
    execFileSync("ps", ["-o", "command=", "-p", pid], { encoding: "utf8" }).includes("/MacOS/Electron "),
  );
  assert.ok(main, "The dev host has no Electron main process.");
  return Number(main);
}

function pause(target: number, seconds: number): () => void {
  let paused = true;
  const resume = () => {
    if (!paused) return;
    paused = false;
    clearTimeout(timer);
    process.off("exit", resume);
    process.kill(target, "SIGCONT");
  };
  process.kill(target, "SIGSTOP");
  process.on("exit", resume);
  const timer = setTimeout(resume, seconds * 1000);
  return resume;
}

async function waitFor<T>(what: string, read: () => Promise<T | null>, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read().catch((error: unknown) => {
      logger.debug(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}.`);
    await new Promise((done) => setTimeout(done, 250));
  }
}

async function connect(instance: DevInstanceRecord) {
  return connectToDevApp(instance.remoteDebuggingPort, logger, {
    expectedRendererPort: instance.rendererPort,
    ownerPid: instance.pid,
  });
}

function run(command: string, args: string[], env?: NodeJS.ProcessEnv): Promise<void> {
  const child = spawn(command, args, { cwd: ROOT, stdio: "inherit", env: env ?? process.env });
  return new Promise((done, fail) => {
    child.once("error", fail);
    child.once("exit", (code) =>
      code === 0 ? done() : fail(new Error(`${command} ${args.join(" ")} exited ${code}.`)),
    );
  });
}

async function ensureStack(): Promise<boolean> {
  if (records("test-client").length === 1 && records("app").length === 1) return false;
  logger.info("Starting the dev host and the test client.");
  const child = spawn("bun", ["scripts/dev-services.ts", "test-client", "--shared"], {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      OPENBOT_DEV_CLIENT_TRANSPORT: "webrtc",
      OPENBOT_DEV_SYNC_PROFILE: "1",
    },
    detached: true,
  });
  child.unref();
  await waitFor(
    "the test client",
    async () => (records("test-client").length === 1 && records("app").length === 1 ? true : null),
    180_000,
  );
  return true;
}

interface SidebarProbe {
  names: string[];
  notices: string[];
}

const READ_SIDEBAR = `(() => {
  const names = [...document.querySelectorAll(".sidebar-agent-item")].map((row) => row.textContent ?? "");
  const notices = [...document.querySelectorAll(".sidebar-machine-notice")].map((row) => row.textContent ?? "");
  return { names, notices };
})()`;

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const startedHere = await ensureStack();
  let resume: (() => void) | undefined;
  try {
    const client = records("test-client")[0];
    assert.ok(client);
    const session = await waitFor("the test client answers", () => connect(client), 60_000);
    const page = session.page;
    await page.evaluate(`localStorage.setItem("openbot:sidebar-all-machines", "true")`);
    await page.reload({ waitUntil: "domcontentloaded" });
    const names = await waitFor(
      "saved agents",
      async () => {
        const listed = await page.evaluate<string[]>(
          `window.openbot.servers.list().then((servers) => {
          const remote = servers.find((server) => server.kind === "remote" && server.state === "online");
          if (!remote) return [];
          return window.openbot.agent.listAgents(remote.id).then((agents) => agents.map((agent) => agent.name));
        })`,
        );
        return listed.length > 0 ? listed : null;
      },
      120_000,
    );
    logger.info(`saved agents: ${names.join(", ")}`);
    await session.close();

    const previousPid = client.pid;
    void run("bun", ["scripts/dev-stack.ts", "restart-client"]);
    const next = await waitFor(
      "the test client starts again",
      async () => {
        const current = records("test-client")[0];
        return current && current.pid !== previousPid ? current : null;
      },
      120_000,
    );
    const again = await connect(next);
    const view = again.page;
    await view.evaluate(`new Promise((done) => {
      const observer = new PerformanceObserver((list) => {
        if (!list.getEntriesByName("openbot:remote-workspace-load").length) return;
        observer.disconnect();
        done(true);
      });
      observer.observe({ type: "mark", buffered: true });
    })`);
    const pausedAt = Date.now();
    resume = pause(hostMainPid(), PAUSE_S);
    // The agent-list deadline is 15 seconds. Read the sidebar after that deadline, while the host is still stopped.
    await new Promise((done) => setTimeout(done, Math.max(0, pausedAt + 16_000 - Date.now())));
    const during = await view.evaluate<SidebarProbe>(READ_SIDEBAR);
    const kept = names.every((name) => during.names.some((row) => row.includes(name)));
    const failed = during.notices.some((notice) => notice.includes("Could not read the agents"));
    assert.equal(failed, false, `failure banner: ${during.notices.join(" | ")}`);
    assert.equal(kept, true, `saved agents missing: ${during.names.join(" | ")}`);
    await view.screenshot({ path: resolve(OUT, "during-timeout.png") });
    resume();
    resume = undefined;
    const after = await waitFor(
      "the host answers the agent list",
      async () => {
        const listed = await view.evaluate<string[]>(
          `window.openbot.servers.list().then((servers) => {
            const remote = servers.find((server) => server.kind === "remote" && server.state === "online");
            if (!remote) return [];
            return window.openbot.agent.listAgents(remote.id).then((agents) => agents.map((agent) => agent.name));
          })`,
        );
        if (!names.every((name) => listed.includes(name))) return null;
        const probe = await view.evaluate<SidebarProbe>(READ_SIDEBAR);
        if (probe.notices.some((notice) => notice.includes("Could not read the agents"))) return null;
        return { listed, probe };
      },
      90_000,
    );
    await view.screenshot({ path: resolve(OUT, "after-answer.png") });
    const report = {
      savedAgents: names,
      duringTimeout: during,
      afterAnswer: after.listed,
      failureBanner: false,
    };
    writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    logger.info(`report: ${resolve(OUT, "report.json")}`);
    assert.equal(report.failureBanner, false);
  } finally {
    resume?.();
    if (startedHere)
      await run("bun", ["scripts/dev-stack.ts", "stop"]).catch((error: unknown) => logger.warn(String(error)));
  }
}

main().catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
