// Measures the start of a server with a large profile: the time until it is online and the time until
// it answers the first agent list, with a database that is not in the page cache. It also checks the
// boot marks that the update scripts record, and that saved browser tabs stay after a restart and after
// a process that was killed during a start.
//
// The app runs as a server on this computer (`OPENBOT_LOCAL_SERVER_CHILD=1`), whose Team API listens on
// loopback, so the script signs in and asks for the list as a client does. A run "with read-ahead"
// calls `scripts/hosting/openbot-read-ahead` one second before the app, as the entrypoint of the container
// does. Both variants wait that second.
//
// Linux only. Build first (`bun run build`), then run it under a display:
//   xvfb-run -a bun scripts/boot-time-e2e.ts
// `--compare=<root>` takes the runs without read-ahead from another built checkout, such as the base
// commit. The two variants run in turns. Times are in the report only; nothing asserts them.
//
// The profile, home folder, account service and provider CLI are the script's own, in a temporary folder.
// Writes .openbot-build/boot-time-e2e/report.json
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_APP_VERSION_HEADER, TEAM_PROTOCOL_VERSION_HEADER } from "@pokebots/contracts/team-protocol/v1";
import { createPokebotsLogger } from "@pokebots/logging";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { BOOT_MARKS_FILE, PREVIOUS_BOOT_MARKS_FILE } from "../src/main/boot-marks";
import { writeFakeCodex } from "./dev-automation/bench-fake-codex";
import { readScriptArguments } from "./script-arguments";
import { NO_SCALE, scaleAgentId, seedScale } from "./seed-dev-scale";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build/boot-time-e2e");
const TABS_FILE = "openbot-browser-state-v1.json";
const PASSWORD = "boot-time-e2e-password";
const AGENTS = 30;
const MESSAGES = 1_500;
const TABS = 20;
// The entrypoint of the container starts D-Bus and the display between the read-ahead and the app.
const HEAD_START_MS = 1_000;
const START_DEADLINE_MS = 90_000;
const READY_PREFIX = "OPENBOT_LOCAL_SERVER_READY ";
const HEADERS = { [TEAM_PROTOCOL_VERSION_HEADER]: "9", [TEAM_APP_VERSION_HEADER]: "0.73.0" };
const logger = createPokebotsLogger("boot-time-e2e");

const parsed = readScriptArguments({
  usage: "xvfb-run -a bun scripts/boot-time-e2e.ts [--runs=5] [--compare=<built checkout>]",
  options: { runs: { type: "string" }, compare: { type: "string" } },
});
if (parsed === null) process.exit(0);
assert.equal(process.platform, "linux", "This script reads the page cache of Linux.");
const runs = Number(parsed.values.runs ?? "5");
const baseRoot = parsed.values.compare === undefined ? ROOT : resolve(parsed.values.compare);

const work = await mkdtemp(join(tmpdir(), "boot-time-e2e-"));
const userData = join(work, "userData");
const home = join(work, "home");
const database = join(userData, "openbot.db");

async function seed(): Promise<Record<string, string>> {
  await mkdir(userData, { recursive: true, mode: 0o700 });
  await mkdir(home, { recursive: true });
  const store = new AgentStore(userData, home, new PokebotsDatabase(userData));
  await runCauseEffect(store.initialize());
  try {
    const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
    await runCauseEffect(mailbox.initialize());
    await seedScale({
      agentStore: store,
      mailbox,
      scale: { ...NO_SCALE, agents: AGENTS, messages: MESSAGES, channels: 2, channelMessages: 500 },
      agentModel: { provider: "codex", model: "gpt-5.5", reasoningEffort: "low" },
      channelMembers: [scaleAgentId(0), scaleAgentId(1)],
      now: Date.now(),
      transferDirectories: [],
    });
  } finally {
    store.database.close();
  }
  const environment = {
    viewport: { mode: "fill", width: 1200, height: 800, deviceScaleFactor: 1, preset: null },
    colorScheme: "system",
    reducedMotion: false,
  };
  await writeFile(
    join(userData, TABS_FILE),
    JSON.stringify({
      version: 2,
      activeTabId: "tab-0",
      tabs: Array.from({ length: TABS }, (_, index) => ({
        id: `tab-${index}`,
        url: `http://127.0.0.1:9/page-${index}`,
        ownerThreadId: null,
        ownerAgentId: scaleAgentId(index),
        environment,
      })),
    }),
  );
  const fake = await writeFakeCodex(join(work, "fake-codex"), { deltaMs: 10, deltas: 5 });
  // Only the runtime of the fake CLI: the CLIs of this computer must not start.
  await mkdir(join(work, "bin"));
  await symlink(realpathSync(execFileSync("which", ["node"], { encoding: "utf8" }).trim()), join(work, "bin", "node"));
  return fake.environment;
}

/** A JSON object from a file or from the server. */
function parseObject(text: string, what: string) {
  const value = JSON.parse(text);
  assert.ok(isDynamicRecord(value), `${what} is not an object: ${text.slice(0, 200)}`);
  return value;
}

async function savedTabs(): Promise<string[]> {
  const state = parseObject(await readFile(join(userData, TABS_FILE), "utf8"), "The saved tabs file");
  assert.ok(Array.isArray(state.tabs), "The saved tabs file has no tab list.");
  return state.tabs
    .map((tab: unknown) => {
      assert.ok(isDynamicRecord(tab) && isString(tab.id) && isString(tab.url));
      return `${tab.id} ${tab.url}`;
    })
    .sort();
}

async function readMarks(file: string): Promise<Record<string, number>> {
  const marks = parseObject(await readFile(join(userData, file), "utf8"), file);
  return Object.fromEntries(
    Object.entries(marks).map(([name, value]) => {
      assert.ok(isNumber(value) && Number.isSafeInteger(value), `${file}: ${name} is not an integer.`);
      return [name, value];
    }),
  );
}

interface Server {
  ready: Promise<{ apiUrl: string; atMs: number }>;
  stop: (signal?: NodeJS.Signals) => Promise<void>;
  spawnedAt: number;
}

function startServer(projectRoot: string, fake: Record<string, string>, accountUrl: string): Server {
  const electron = createRequire(join(projectRoot, "package.json"))("electron");
  assert.ok(isString(electron) && existsSync(electron), "The electron package has no binary.");
  const spawnedAt = Date.now();
  const child = spawn(
    electron,
    // No download or other request leaves this computer.
    [
      "--proxy-server=http://127.0.0.1:1",
      "--proxy-bypass-list=127.0.0.1;localhost",
      `--user-data-dir=${userData}`,
      projectRoot,
    ],
    {
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...fake,
        HOME: home,
        XDG_CONFIG_HOME: join(home, ".config"),
        XDG_CACHE_HOME: join(home, ".cache"),
        XDG_DATA_HOME: join(home, ".local/share"),
        XDG_STATE_HOME: join(home, ".local/state"),
        PATH: `${join(work, "bin")}:/usr/bin:/bin`,
        DISPLAY: process.env.DISPLAY,
        XAUTHORITY: process.env.XAUTHORITY,
        DBUS_SESSION_BUS_ADDRESS: "disabled:",
        ELECTRON_DISABLE_SANDBOX: "1",
        OPENBOT_AUTH_API_URL: accountUrl,
        OPENBOT_LOCAL_SERVER_CHILD: "1",
        OPENBOT_LOCAL_SERVER_ROOT: join(work, "agents"),
        OPENBOT_LOCAL_SERVER_NAME: "Boot time server",
        OPENBOT_LOCAL_SERVER_SECRET: PASSWORD,
        OPENBOT_LOCAL_SERVER_RUNTIMES: join(work, "runtimes"),
      },
    },
  );
  const lines: string[] = [];
  let ready: (value: { apiUrl: string; atMs: number }) => void;
  const readyPromise = new Promise<{ apiUrl: string; atMs: number }>((done) => {
    ready = done;
  });
  for (const stream of [child.stdout, child.stderr]) {
    let buffer = "";
    stream.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        lines.push(line);
        const at = line.indexOf(READY_PREFIX);
        if (at >= 0) {
          const value = parseObject(line.slice(at + READY_PREFIX.length), "The ready line");
          assert.ok(isString(value.apiUrl));
          ready({ apiUrl: value.apiUrl, atMs: Date.now() - spawnedAt });
        }
      }
    });
  }
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  const signalGroup = (signal: NodeJS.Signals) => {
    // The group that this script made with `detached`: the signal reaches nothing else.
    try {
      if (child.pid !== undefined) process.kill(-child.pid, signal);
    } catch {
      // Already gone.
    }
  };
  const within = <T>(what: string, promise: Promise<T>) =>
    Promise.race([
      promise,
      exited.then(() => {
        throw new Error(`The server stopped before ${what}:\n${lines.slice(-20).join("\n")}`);
      }),
      wait(START_DEADLINE_MS, undefined, { ref: false }).then(() => {
        throw new Error(`Timed out waiting for ${what}:\n${lines.slice(-20).join("\n")}`);
      }),
    ]);
  const whenReady = within("ready", readyPromise);
  // A run that the script kills before it is ready has nobody who waits for this.
  whenReady.catch(() => undefined);
  return {
    spawnedAt,
    ready: whenReady,
    stop: async (signal = "SIGTERM") => {
      if (signal === "SIGKILL") signalGroup(signal);
      else child.kill(signal);
      await Promise.race([exited, wait(20_000, undefined, { ref: false })]);
      signalGroup("SIGKILL");
      await exited;
    },
  };
}

/** Signs in as the desktop app does, and asks for the agents as soon as the server is ready. */
async function firstAgentList(server: Server): Promise<{ onlineMs: number; listMs: number; agents: number }> {
  const { apiUrl, atMs } = await server.ready;
  const login = await fetch(new URL("/v1/auth/login", apiUrl), {
    method: "POST",
    headers: { ...HEADERS, "content-type": "application/json" },
    body: JSON.stringify({ username: "owner", password: PASSWORD }),
  });
  const session = parseObject(await login.text(), "The sign-in");
  assert.ok(isString(session.sessionToken), "The sign-in failed.");
  const response = await fetch(new URL("/v1/agents", apiUrl), {
    headers: { ...HEADERS, authorization: `Bearer ${session.sessionToken}` },
  });
  const body = await response.text();
  const agents = JSON.parse(body);
  assert.ok(Array.isArray(agents), `No agent list: ${body.slice(0, 200)}`);
  return { onlineMs: atMs, listMs: Date.now() - server.spawnedAt, agents: agents.length };
}

/** The pages of the database leave the cache, as after a long time or on a busy host. */
function dropFromPageCache(): void {
  execFileSync("dd", [`if=${database}`, "iflag=nocache", "count=0", "status=none"]);
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

const checks: string[] = [];
const account = createServer((request, response) => {
  request.resume();
  response.writeHead(404, { "content-type": "application/json" });
  response.end("{}");
});
await new Promise<void>((done) => account.listen(0, "127.0.0.1", done));
const address = account.address();
assert.ok(address && typeof address === "object");
const accountUrl = `http://127.0.0.1:${address.port}`;

try {
  const fake = await seed();
  const tabs = await savedTabs();
  assert.equal(tabs.length, TABS);

  // One start that is not measured: it makes the owner and the files of a used server.
  const first = startServer(ROOT, fake, accountUrl);
  try {
    assert.equal((await firstAgentList(first)).agents, AGENTS);
  } finally {
    await first.stop();
  }

  // The read-ahead reads a normal file only.
  const readAhead = join(ROOT, "scripts/hosting/openbot-read-ahead");
  await symlink("/dev/zero", join(work, "link.db"));
  for (const path of [join(work, "link.db"), join(work, "missing.db"), work, database])
    execFileSync(readAhead, [path], { timeout: 5_000 });
  checks.push("the read-ahead ignores a link, a missing file and a folder");

  const results: Record<"before" | "after", { onlineMs: number; listMs: number }[]> = { before: [], after: [] };
  for (let run = 0; run < runs; run += 1) {
    for (const variant of ["before", "after"] as const) {
      const root = variant === "before" ? baseRoot : ROOT;
      dropFromPageCache();
      if (variant === "after") execFileSync(readAhead, [database]);
      await wait(HEAD_START_MS);
      const server = startServer(root, fake, accountUrl);
      try {
        const times = await firstAgentList(server);
        assert.equal(times.agents, AGENTS);
        results[variant].push({ onlineMs: times.onlineMs, listMs: times.listMs });
        logger.info(`Run ${run + 1} ${variant}: online ${times.onlineMs} ms, agent list ${times.listMs} ms.`);
      } finally {
        await server.stop();
      }
      assert.deepEqual(await savedTabs(), tabs, "A restart changed the saved tabs.");
    }
  }
  checks.push("the saved tabs stay the same after each restart");

  // The last run was of this checkout, so its marks are there, and the run before it left the previous file.
  const marks = await readMarks(BOOT_MARKS_FILE);
  const names = ["processStartedAt", "ready", "database", "browser", "services", "online", "firstAgentList"];
  assert.deepEqual(Object.keys(marks).sort(), [...names].sort());
  assert.ok((marks.ready ?? 0) <= (marks.database ?? 0) && (marks.database ?? 0) <= (marks.browser ?? 0));
  checks.push("the boot marks file has each mark as an integer");
  // A process killed as soon as it is online, and then one killed at about the time of the tab restore.
  const online = startServer(ROOT, fake, accountUrl);
  try {
    await online.ready;
  } finally {
    await online.stop("SIGKILL");
  }
  assert.deepEqual(await readMarks(PREVIOUS_BOOT_MARKS_FILE), marks);
  checks.push("the next start keeps the earlier marks in the previous file");
  assert.deepEqual(await savedTabs(), tabs, "A kill as the server got online changed the saved tabs.");
  const restoring = startServer(ROOT, fake, accountUrl);
  try {
    await wait(marks.browser ?? 0);
  } finally {
    await restoring.stop("SIGKILL");
  }
  assert.deepEqual(await savedTabs(), tabs, "A kill in the tab restore changed the saved tabs.");
  const again = startServer(ROOT, fake, accountUrl);
  try {
    assert.equal((await firstAgentList(again)).agents, AGENTS);
  } finally {
    await again.stop();
  }
  assert.deepEqual(await savedTabs(), tabs, "The start after the kills changed the saved tabs.");
  checks.push("the saved tabs stay after a process that was killed during its start");

  const summary = Object.fromEntries(
    Object.entries(results).map(([variant, list]) => [
      variant,
      {
        onlineMs: median(list.map((item) => item.onlineMs)),
        agentListMs: median(list.map((item) => item.listMs)),
        agentListAfterOnlineMs: median(list.map((item) => item.listMs - item.onlineMs)),
        runs: list,
      },
    ]),
  );
  await mkdir(OUT, { recursive: true });
  await writeFile(
    join(OUT, "report.json"),
    `${JSON.stringify(
      {
        profile: { agents: AGENTS, messagesPerAgent: MESSAGES, tabs: TABS },
        before: baseRoot === ROOT ? "this checkout without read-ahead" : "the compare checkout",
        after: "this checkout with read-ahead",
        ...summary,
        lastMarks: marks,
        checks,
      },
      null,
      2,
    )}\n`,
  );
  for (const [variant, value] of Object.entries(summary))
    logger.info(
      `${variant}: median online ${value.onlineMs} ms, agent list ${value.agentListMs} ms, ${value.agentListAfterOnlineMs} ms after online.`,
    );
  logger.info(`Passed ${checks.length} checks.`);
} finally {
  account.close();
  await rm(work, { recursive: true, force: true });
}
