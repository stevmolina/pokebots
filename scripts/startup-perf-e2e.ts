// Measures the start of the built app with 1 and 50 agents, and checks that the chat does not wait for
// optional work: the bundled skills of other agents, and the saved browser tabs.
//
// Linux only: it reads `/proc`. Build first (`bun run build`), then run it under a display:
//   xvfb-run -a bun scripts/startup-perf-e2e.ts --runs=5
// `--compare=<root>` also measures another built checkout, such as the base commit, in turns with this one.
// `--checks-only` skips the measurement.
//
// Each profile, home folder, account service, page server and provider CLI is the script's own.
// The report has numbers and names of checks only: .openbot-build/startup-perf-e2e/report.json
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { chmod, cp, mkdir, mkdtemp, open, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { createPokebotsLogger } from "@pokebots/logging";
import { type Browser, chromium, type Page } from "playwright-core";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { developmentInstanceIdForWorktree, developmentUserDataName } from "../src/main/development-profile";
import { MANAGED_SKILL_FOLDERS, MANAGED_SKILL_SLUGS } from "../src/main/managed-skill-service";
import { writeSetupState } from "../src/main/setup-store";
import { signInBenchAccount } from "./dev-automation/bench-auth";
import { writeFakeCodex } from "./dev-automation/bench-fake-codex";
import { type BenchApp, launchBenchApp } from "./dev-automation/bench-launch";
import { InspectorClient } from "./dev-automation/inspector-client";
import { readScriptArguments } from "./script-arguments";
import { NO_SCALE, scaleAgentId, seedScale } from "./seed-dev-scale";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPORT_DIRECTORY = join(PROJECT_ROOT, ".openbot-build", "startup-perf-e2e");
const INSTANCE_ID = developmentInstanceIdForWorktree(`${PROJECT_ROOT}#startup-perf`);
const READY_TIMEOUT_MS = 120_000;
/** The time after the chat shows in which deferred work ends, before the idle window. */
const SETTLE_MS = 10_000;
const IDLE_MS = 15_000;
const SKILL_FILES = MANAGED_SKILL_SLUGS.size * MANAGED_SKILL_FOLDERS.length;
const CLOCK_TICKS_PER_SECOND = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }));

const logger = createPokebotsLogger("startup-perf", (line) => process.stderr.write(`${line}\n`), "info");
const wait = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds));

const parsed = readScriptArguments({
  usage:
    "Usage: xvfb-run -a bun scripts/startup-perf-e2e.ts [--runs=5] [--agents=1,50] [--compare=<root>] [--checks-only]",
  options: {
    runs: { type: "string" },
    agents: { type: "string" },
    compare: { type: "string" },
    "checks-only": { type: "boolean" },
  } as const,
});
if (parsed === null) process.exit(0);
assert.equal(process.platform, "linux", "This script reads /proc.");
const runs = parsed.values["checks-only"] ? 0 : Number(parsed.values.runs ?? "5");
const agentCounts = (parsed.values.agents ?? "1,50").split(",").map(Number);
const compareRoot = parsed.values.compare === undefined ? null : resolve(parsed.values.compare);

interface Profile {
  agents: string[];
  home: string;
  configRoot: string;
  userData: string;
  environment: Record<string, string>;
  codexLog: string;
}

interface AppSession {
  app: BenchApp;
  browser: Browser;
  page: Page;
  inspector: InspectorClient;
  spawnedAt: number;
}

async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, stepMs = 25): Promise<T> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    const value = await probe().catch(() => null);
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await wait(stepMs);
  }
}

async function listen(handler: RequestListener): Promise<{ url: string; close: () => void }> {
  const server = createServer(handler);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** The account service, with one account and the development code in place of an email. */
const accountHandler: RequestListener = (request, response) => {
  const answer = (status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const user = { id: "user-1", email: "openbot-bench@example.com", name: "Bench", avatarUrl: null };
  request.resume();
  request.on("end", () => {
    if (request.url === "/v1/auth/email/start")
      return answer(200, {
        challengeId: "challenge-1",
        expiresAt: Date.now() + 600_000,
        developmentCode: "123456",
      });
    if (request.url === "/v1/auth/email/verify")
      return answer(200, { sessionToken: "s".repeat(43), user, expiresAt: "2099-01-01T00:00:00.000Z" });
    if (request.url === "/v1/me") return answer(200, user);
    return answer(404, { error: "not_found" });
  });
};

const pageRequests: string[] = [];
const pageHandler: RequestListener = (request, response) => {
  pageRequests.push(request.url ?? "");
  response.writeHead(200, { "content-type": "text/html" });
  response.end(`<!doctype html><title>Page ${request.url}</title><h1>Saved page</h1><button>Go</button>`);
};

/** Writes the number of bundled skill files in the workspace each time a session starts or resumes. */
const CODEX_WRAPPER = (fakePath: string, logPath: string) => `#!/usr/bin/env node
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const child = spawn(process.execPath, [${JSON.stringify(fakePath)}, ...process.argv.slice(2)], { stdio: ["pipe", "inherit", "inherit"] });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  for (let end = buffer.indexOf("\\n"); end >= 0; end = buffer.indexOf("\\n")) {
    const line = buffer.slice(0, end + 1);
    buffer = buffer.slice(end + 1);
    const message = JSON.parse(line);
    if (message.method === "thread/start" || message.method === "thread/resume") {
      let files = 0;
      for (const folder of ${JSON.stringify(MANAGED_SKILL_FOLDERS)}) for (const slug of ${JSON.stringify([...MANAGED_SKILL_SLUGS])})
        if (fs.existsSync(path.join(message.params.cwd, folder, slug, "SKILL.md"))) files += 1;
      fs.appendFileSync(${JSON.stringify(logPath)}, files + "\\n");
    }
    child.stdin.write(line);
  }
});
process.stdin.on("end", () => child.stdin.end());
child.on("exit", (code) => process.exit(code ?? 1));
process.on("SIGTERM", () => child.kill("SIGTERM"));
`;

async function createProfile(root: string, count: number, accountUrl: string): Promise<Profile> {
  const home = join(root, "home");
  const configRoot = join(home, ".config");
  const userData = join(configRoot, developmentUserDataName("app", INSTANCE_ID));
  await mkdir(userData, { recursive: true, mode: 0o700 });
  const store = new AgentStore(userData, home, new PokebotsDatabase(userData));
  await runCauseEffect(store.initialize());
  try {
    const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
    await runCauseEffect(mailbox.initialize());
    await seedScale({
      agentStore: store,
      mailbox,
      scale: { ...NO_SCALE, agents: count, messages: 40 },
      agentModel: { provider: "codex", model: "gpt-5.5", reasoningEffort: "low" },
      channelMembers: [],
      now: Date.now(),
      transferDirectories: [],
    });
  } finally {
    store.database.close();
  }
  await runCauseEffect(
    writeSetupState(join(userData, "openbot-setup-v2.json"), { preferredProvider: "codex", preferredModel: null }),
  );
  const fake = await writeFakeCodex(join(root, "fake-codex"), { deltaMs: 10, deltas: 5 });
  const fakePath = fake.environment.OPENBOT_CODEX_PATH;
  assert.ok(fakePath, "The fake Codex has no path.");
  // The folder of Node can also hold provider CLIs of this computer, so the app gets a link to Node only.
  const bin = join(root, "bin");
  await mkdir(bin);
  await symlink(realpathSync(execFileSync("which", ["node"], { encoding: "utf8" }).trim()), join(bin, "node"));
  const codexLog = join(root, "sessions.log");
  await writeFile(codexLog, "");
  const wrapper = join(root, "codex");
  await writeFile(wrapper, CODEX_WRAPPER(fakePath, codexLog));
  await chmod(wrapper, 0o700);
  return {
    agents: Array.from({ length: count }, (_, index) => scaleAgentId(index)),
    home,
    configRoot,
    userData,
    codexLog,
    environment: {
      ...fake.environment,
      OPENBOT_CODEX_PATH: wrapper,
      OPENBOT_AUTH_API_URL: accountUrl,
      HOME: home,
      XDG_CONFIG_HOME: configRoot,
      XDG_CACHE_HOME: join(home, ".cache"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_STATE_HOME: join(home, ".local", "state"),
      // Only the runtime of the fake CLI: the CLIs of this computer must not start.
      PATH: `${bin}:/usr/bin:/bin`,
      // No keyring of this computer.
      DBUS_SESSION_BUS_ADDRESS: "disabled:",
      ELECTRON_DISABLE_SANDBOX: "1",
    },
  };
}

/** One saved tab for each agent, as a profile that was used before has. */
async function saveTabs(profile: Profile, pagesUrl: string): Promise<void> {
  await writeFile(
    join(profile.userData, "openbot-browser-state-v1.json"),
    JSON.stringify({
      version: 2,
      activeTabId: `tab-${profile.agents[0]}`,
      tabs: profile.agents.map((id) => ({
        id: `tab-${id}`,
        url: `${pagesUrl}/${id}`,
        ownerThreadId: null,
        ownerAgentId: id,
        environment: {
          viewport: { mode: "fill", width: 1200, height: 800, deviceScaleFactor: 1, preset: null },
          colorScheme: "system",
          reducedMotion: false,
        },
      })),
    }),
  );
}

async function start(projectRoot: string, profile: Profile, logName: string): Promise<AppSession> {
  const spawnedAt = Date.now();
  const app = await launchBenchApp({
    projectRoot,
    instanceId: INSTANCE_ID,
    logger,
    environment: profile.environment,
    logPath: join(REPORT_DIRECTORY, "logs", `${logName}.log`),
  });
  try {
    await until("the app page", async () => {
      const response = await fetch(`http://127.0.0.1:${app.remoteDebuggingPort}/json/list`);
      const targets = await response.json();
      return (
        Array.isArray(targets) &&
        targets.some((target) => isDynamicRecord(target) && isString(target.url) && isAppUrl(target.url))
      );
    });
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${app.remoteDebuggingPort}`);
    const page = await until("the app window", async () =>
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((candidate) => isAppUrl(candidate.url())),
    );
    const inspector = await InspectorClient.connect(app.inspectorPort);
    return { app, browser, page, inspector, spawnedAt };
  } catch (error) {
    await app.stop();
    throw error;
  }
}

function isAppUrl(url: string): boolean {
  return url.startsWith("openbot-app://app/index.html") && !url.includes("surface=");
}

/** What the window showed when a step failed. The pages and names in it are the script's own. */
async function saveFailure<T>(session: AppSession, error: T): Promise<T> {
  await session.page.screenshot({ path: join(REPORT_DIRECTORY, "failed.png") }).catch(() => undefined);
  const html = await session.page.content().catch(() => "");
  await writeFile(join(REPORT_DIRECTORY, "failed.html"), html);
  return error;
}

async function stop(session: AppSession): Promise<number> {
  const stoppedAt = Date.now();
  session.inspector.close();
  await session.app.stop();
  const stopMs = Date.now() - stoppedAt;
  // After the app: a close of the connection to a running app waits for its pages.
  await session.browser.close().catch(() => undefined);
  return stopMs;
}

const chatRow = (agentId: string) => `[data-chat-id="${agentId}"] > button`;
/** Clicks the row of the agent and waits for its message box and its messages. */
async function openChat(page: Page, agentId: string): Promise<void> {
  await page.locator(chatRow(agentId)).click();
  await page.locator(`[aria-label="Message Scale ${Number(agentId.slice("scale-".length))}"]`).waitFor();
  await page.locator(".conversation-scroll [data-chat-search-message]").first().waitFor();
}

/** The marks of both processes, in milliseconds since the process was spawned. */
async function readMarks(session: AppSession): Promise<Record<string, number>> {
  const expression = `performance.getEntriesByType("mark").filter((mark) => mark.name.startsWith("openbot:")).map((mark) => [mark.name.slice(8), performance.timeOrigin + mark.startTime])`;
  const values: Record<string, number> = {};
  const lists: unknown[] = [await session.inspector.evaluate(expression), await session.page.evaluate(expression)];
  for (const mark of lists.flat()) {
    if (!Array.isArray(mark)) continue;
    const [name, at]: unknown[] = mark;
    if (isString(name) && isNumber(at)) values[name] ??= Math.round(at - session.spawnedAt);
  }
  return values;
}

interface ProcessUse {
  processes: number;
  pssMb: number;
  cpuSeconds: number;
}

/** The app's process tree. PSS counts memory that several processes share once. */
function readProcesses(rootPid: number): ProcessUse {
  const children = new Map<number, number[]>();
  const cpu = new Map<number, number>();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/u.test(entry)) continue;
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const parent = Number(fields[1]);
      children.set(parent, [...(children.get(parent) ?? []), Number(entry)]);
      cpu.set(Number(entry), (Number(fields[11]) + Number(fields[12])) / CLOCK_TICKS_PER_SECOND);
    } catch {
      // The process ended.
    }
  }
  const tree = [rootPid];
  for (const pid of tree) tree.push(...(children.get(pid) ?? []));
  let pssKb = 0;
  let processes = 0;
  for (const pid of tree) {
    try {
      pssKb += Number(/^Pss:\s+(\d+)/mu.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0);
      processes += 1;
    } catch {
      // The process ended.
    }
  }
  return {
    processes,
    pssMb: Math.round(pssKb / 1024),
    cpuSeconds: tree.reduce((total, pid) => total + (cpu.get(pid) ?? 0), 0),
  };
}

/** Browser tabs use another session than the app pages, so their contents are counted apart. */
async function countViews(session: AppSession): Promise<{ views: number; loadedViews: number }> {
  const counts = await session.inspector.evaluate(`(() => {
    const { webContents } = require("electron");
    const tabs = webContents.getAllWebContents().filter((contents) => {
      const url = contents.getURL();
      return !url.startsWith("openbot-app:") && contents.getType() !== "remote" && contents.isAudioMuted();
    });
    return { views: tabs.length, loadedViews: tabs.filter((contents) => contents.getOSProcessId() > 0).length };
  })()`);
  assert.ok(isDynamicRecord(counts) && isNumber(counts.views) && isNumber(counts.loadedViews));
  return { views: counts.views, loadedViews: counts.loadedViews };
}

async function measureStart(projectRoot: string, profile: Profile, logName: string): Promise<Record<string, number>> {
  const session = await start(projectRoot, profile, logName);
  try {
    const first = profile.agents[0] ?? "";
    await until("the agent list", () => session.page.locator(chatRow(first)).isVisible());
    const listed = Date.now() - session.spawnedAt;
    await openChat(session.page, first);
    const chatVisible = Date.now() - session.spawnedAt;
    const marks = await readMarks(session);
    const early = await countViews(session);
    await wait(SETTLE_MS);
    const before = readProcesses(session.app.pid);
    await wait(IDLE_MS);
    const after = readProcesses(session.app.pid);
    const settled = await countViews(session);
    const step = (to: string, from: string) => (marks[to] ?? 0) - (marks[from] ?? 0);
    return {
      agentListMs: listed,
      chatVisibleMs: chatVisible,
      whenReadyMs: marks["when-ready"] ?? 0,
      preStoreStepMs: step("services.pre-store", "services.start"),
      servicesBuiltMs: marks["services-built"] ?? 0,
      appStartedMs: marks["app-started"] ?? 0,
      rendererLoadedMs: marks["renderer-loaded"] ?? 0,
      storeStepMs: step("services.store", "services.pre-store"),
      skillsStepMs: step("services.skills", "services.store"),
      browserStepMs: step("services.browser", "services.skills"),
      restOfServicesMs: step("services-built", "services.browser"),
      browserViewsAtChat: early.views,
      browserViewsSettled: settled.views,
      loadedBrowserViewsSettled: settled.loadedViews,
      processes: after.processes,
      memoryPssMb: after.pssMb,
      startCpuSeconds: Math.round(before.cpuSeconds * 100) / 100,
      idleCpuPercent: Math.round(((after.cpuSeconds - before.cpuSeconds) / (IDLE_MS / 1000)) * 1000) / 10,
    };
  } catch (error) {
    throw await saveFailure(session, error);
  } finally {
    await stop(session);
  }
}

/** One start that is not measured: it signs in, and leaves the skills and caches of an earlier use. */
async function warmUp(projectRoot: string, profile: Profile, logName: string): Promise<void> {
  const session = await start(projectRoot, profile, logName);
  try {
    await until("the preload API", () => session.page.evaluate<boolean>("typeof window.pokebots === 'object'"));
    await signInBenchAccount(session.page, logger);
    await until("the agent list", () => session.page.locator(chatRow(profile.agents[0] ?? "")).isVisible());
    await until("the skills of all agents", async () =>
      profile.agents.every((id) => countSkills(profile, id) === SKILL_FILES),
    );
    // Tooltips and the first seen state of the app are stored after the workspace shows.
    await wait(2_000);
  } finally {
    await stop(session);
  }
}

const workspaces = new Map<string, string>();
/** The agent workspaces as the profile's own database names them. */
async function readWorkspaces(profile: Profile): Promise<void> {
  const store = new AgentStore(profile.userData, profile.home, new PokebotsDatabase(profile.userData));
  await runCauseEffect(store.initialize());
  for (const agent of store.list()) workspaces.set(`${profile.userData}/${agent.id}`, agent.workspacePath);
  store.database.close();
}
function workspaceOf(profile: Profile, agentId: string): string {
  const path = workspaces.get(`${profile.userData}/${agentId}`);
  if (!path?.startsWith(profile.home)) throw new Error("The workspace is not in the script's own home folder.");
  return path;
}

function countSkills(profile: Profile, agentId: string): number {
  const workspace = workspaceOf(profile, agentId);
  return MANAGED_SKILL_FOLDERS.flatMap((folder) =>
    [...MANAGED_SKILL_SLUGS].filter((slug) => existsSync(join(workspace, folder, slug, "SKILL.md"))),
  ).length;
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1 ? sorted[middle] : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return Math.round((value ?? 0) * 100) / 100;
}

function summarize(samples: Record<string, number>[]): Record<string, { median: number; min: number; max: number }> {
  return Object.fromEntries(
    Object.keys(samples[0] ?? {}).map((name) => {
      const values = samples.map((sample) => sample[name] ?? 0);
      return [name, { median: median(values), min: Math.min(...values), max: Math.max(...values) }];
    }),
  );
}

interface CheckResults {
  teardownMsWhileHeld: number;
  agentListMsWhileHeld: number;
  viewsBeforeUse: number;
  skillFilesAtFirstProviderStart: number;
  viewsMadeByFirstUse: number;
  chatSwitches: { switches: number; memoryPssMb: number; views: number; loadedViews: number }[];
  stopMs: number;
}

/** The behaviour of this checkout while the optional work is held. */
async function runChecks(profile: Profile, pagesUrl: string): Promise<CheckResults> {
  const { agents } = profile;
  // Not the first agent: its chat opens by itself and also asks for the skills of its workspace.
  const held = agents[1] ?? "";
  const used = agents.at(-1) ?? "";
  assert.notEqual(held, used);
  await saveTabs(profile, pagesUrl);
  // The skill check of this workspace stops here: a read of a pipe waits until something writes to it.
  const [slug] = MANAGED_SKILL_SLUGS;
  const pipe = join(workspaceOf(profile, held), MANAGED_SKILL_FOLDERS[0], slug ?? "", ".openbot-managed.json");
  assert.ok(existsSync(pipe), "The skill marker is not where this check expects it.");
  const marker = await readFile(pipe);
  await rm(pipe);
  execFileSync("mkfifo", [pipe]);
  // The app must also quit while the check is held. The check puts a missing skill of the same workspace back.
  await rm(join(workspaceOf(profile, held), MANAGED_SKILL_FOLDERS[1], [...MANAGED_SKILL_SLUGS].at(-1) ?? ""), {
    recursive: true,
  });
  const quitting = await start(PROJECT_ROOT, profile, "checks-quit");
  await until("the held check", async () => countSkills(profile, held) === SKILL_FILES);
  // `will-quit` comes when the teardown ended. The process itself then still waits for the read of the pipe,
  // which no program can cancel.
  const ended = join(profile.home, "teardown-ended");
  await quitting.inspector.evaluate(
    `(() => {
      // The inspector gives require() only while this runs, not to the listener.
      const { writeFileSync } = require("node:fs");
      require("electron").app.once("will-quit", () => writeFileSync(${JSON.stringify(ended)}, ""));
      return null;
    })()`,
  );
  const quitAt = Date.now();
  const stopped = stop(quitting);
  await until("the end of the teardown", async () => existsSync(ended));
  const teardownMsWhileHeld = Date.now() - quitAt;
  await stopped;
  assert.ok(teardownMsWhileHeld < 5_000, `The teardown took ${teardownMsWhileHeld} ms while the skill check was held.`);
  // The first provider start of `used` must find its skills, which are not there yet. The skills of
  // `waiting` come only from the held check, so they show that it is still held.
  const waiting = agents[2] ?? "";
  for (const id of [used, waiting]) {
    for (const folder of MANAGED_SKILL_FOLDERS)
      for (const name of MANAGED_SKILL_SLUGS)
        await rm(join(workspaceOf(profile, id), folder, name), { recursive: true, force: true });
    assert.equal(countSkills(profile, id), 0);
  }
  await writeFile(profile.codexLog, "");
  pageRequests.length = 0;

  const session = await start(PROJECT_ROOT, profile, "checks");
  try {
    const { page } = session;
    await until("the agent list", () => page.locator(chatRow(used)).isVisible());
    const agentListMsWhileHeld = Date.now() - session.spawnedAt;
    const tabs = await page.evaluate<{ tabs: { id: string; url: string; title: string }[]; activeTabId: string }>(
      "window.pokebots.browser.getDisplayState()",
    );
    assert.equal(tabs.tabs.length, agents.length, "A saved tab is not in the list.");
    assert.equal(tabs.activeTabId, `tab-${agents[0]}`);
    assert.ok(tabs.tabs.every((tab) => tab.url.startsWith(pagesUrl) && tab.title.length > 0));
    const viewsBeforeUse = (await countViews(session)).views;
    assert.equal(viewsBeforeUse, 0, "A saved tab got a view before its first use.");
    assert.equal(pageRequests.length, 0, "A saved page loaded before its first use.");

    // The first provider start, while the check of the other workspaces is held.
    await openChat(page, used);
    await page.evaluate(
      `window.pokebots.agent.sendMessage({ agentId: ${JSON.stringify(used)}, text: "Hello", attachmentDraftIds: [] }).then(() => null)`,
    );
    const sessionLine = await until(
      "the provider session",
      async () => (await readFile(profile.codexLog, "utf8")).split("\n")[0],
    );
    const skillFilesAtFirstProviderStart = Number(sessionLine);
    assert.equal(skillFilesAtFirstProviderStart, SKILL_FILES, "The provider started without all bundled skills.");
    assert.equal(countSkills(profile, waiting), 0, "The check of the other workspaces was not held.");

    // The first use of a tab makes one view and loads its page.
    const target = `tab-${agents[1]}`;
    const viewsBeforePreview = (await countViews(session)).views;
    await page.evaluate(`window.pokebots.browser.activate(${JSON.stringify(target)}).then(() => null)`);
    const preview = await until("the page of the first used tab", () =>
      page.evaluate<boolean>(`window.pokebots.browser.capturePreview(${JSON.stringify(target)}).then(() => true)`),
    );
    assert.ok(preview && pageRequests.includes(`/${agents[1]}`));
    const viewsMadeByFirstUse = (await countViews(session)).views - viewsBeforePreview;
    assert.equal(viewsMadeByFirstUse, 1);

    // The held check goes on, and all workspaces are complete.
    const writer = await open(pipe, "w");
    await rm(pipe);
    await writeFile(pipe, marker);
    await writer.writeFile(marker);
    await writer.close();
    await until("the skills of all agents", async () => agents.every((id) => countSkills(profile, id) === SKILL_FILES));

    // Repeated chat switches.
    const chatSwitches: CheckResults["chatSwitches"] = [];
    let switches = 0;
    for (let round = 0; round < 4; round += 1) {
      for (const id of agents.slice(0, 25)) {
        await openChat(page, id);
        await wait(100);
        switches += 1;
      }
      await session.inspector.collectGarbage();
      await wait(5_000);
      const { views, loadedViews } = await countViews(session);
      chatSwitches.push({ switches, memoryPssMb: readProcesses(session.app.pid).pssMb, views, loadedViews });
    }
    assert.ok((chatSwitches.at(-1)?.views ?? 0) <= agents.length, "A tab has more than one view.");
    return {
      teardownMsWhileHeld,
      agentListMsWhileHeld,
      viewsBeforeUse,
      skillFilesAtFirstProviderStart,
      viewsMadeByFirstUse,
      chatSwitches,
      stopMs: await stop(session),
    };
  } catch (error) {
    await saveFailure(session, error);
    await stop(session);
    throw error;
  }
}

assert.ok(agentCounts.every((count) => Number.isInteger(count) && count >= 1));
await mkdir(REPORT_DIRECTORY, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "pokebots-startup-perf-"));
const account = await listen(accountHandler);
const pages = await listen(pageHandler);
const variants = [
  ...(compareRoot ? [{ name: "before", root: compareRoot }] : []),
  { name: "after", root: PROJECT_ROOT },
];
const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 16);
interface Measurement {
  variant: string;
  agents: number;
  samples: number;
  summary: ReturnType<typeof summarize>;
  values: Record<string, number>[];
}
interface Report {
  runId: string;
  createdAt: string;
  sourceSha: string;
  mainBundles: Record<string, string>;
  runsPerVariant: number;
  measurements: Measurement[];
  checks?: CheckResults;
  status: "passed" | "failed";
  error?: string;
}
const report: Report = {
  runId: randomUUID(),
  createdAt: new Date().toISOString(),
  sourceSha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: PROJECT_ROOT, encoding: "utf8" }).trim(),
  mainBundles: Object.fromEntries(
    variants.map(({ name, root: path }) => [name, hash(join(path, "out/main/index.js"))]),
  ),
  runsPerVariant: runs,
  measurements: [],
  status: "failed",
};
let failure: unknown = null;
try {
  for (const count of runs > 0 ? agentCounts : []) {
    const profile = await createProfile(join(root, `agents-${count}`), count, account.url);
    await readWorkspaces(profile);
    await warmUp(variants[0]?.root ?? PROJECT_ROOT, profile, `warm-${count}`);
    const samples = new Map<string, Record<string, number>[]>(variants.map(({ name }) => [name, []]));
    for (let run = 0; run < runs; run += 1) {
      // The order changes each time, so a slow period of this computer does not always hit one variant.
      for (const variant of run % 2 === 0 ? variants : [...variants].reverse()) {
        await saveTabs(profile, pages.url);
        const values = await measureStart(variant.root, profile, `${variant.name}-${count}-${run + 1}`);
        samples.get(variant.name)?.push(values);
        logger.info(`${variant.name}, ${count} agents, run ${run + 1}: ${JSON.stringify(values)}`);
      }
    }
    for (const [variant, values] of samples)
      report.measurements.push({ variant, agents: count, samples: values.length, summary: summarize(values), values });
  }
  const checked = await createProfile(join(root, "checks"), 50, account.url);
  await readWorkspaces(checked);
  await warmUp(PROJECT_ROOT, checked, "warm-checks");
  report.checks = await runChecks(checked, pages.url);
  report.status = "passed";
} catch (error) {
  failure = error;
  report.error = (error instanceof Error && error.message.split("\n", 1)[0]) || "unknown";
} finally {
  account.close();
  pages.close();
  const reportPath = join(REPORT_DIRECTORY, "report.json");
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  if (failure)
    await cp(root, join(REPORT_DIRECTORY, "failed-profile"), { recursive: true, force: true }).catch(() => undefined);
  await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  process.stdout.write(`${JSON.stringify({ status: report.status, report: reportPath })}\n`);
}
if (failure) throw failure;
process.exit(0);
