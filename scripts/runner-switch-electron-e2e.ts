// The setting "Keep agents running during updates", in the built app:
//   1. A user turns it on in Settings > Updates. The app downloads its managed Bun.
//   2. The next start runs Codex in `pokebots-runner`, with the script from `out/main`.
//   3. In the middle of an answer the app restarts through "restart when idle", the path that an update
//      takes. The kept turn does not hold it.
//   4. The app after the restart shows the whole answer, with no lost character and no second turn.
//
//   xvfb-run -a -s "-screen 0 1920x1200x24" bun scripts/runner-switch-electron-e2e.ts [--no-build]
//
// Linux or macOS. Each profile, home folder, account service and provider CLI is the script's own.
// Bun comes from the public package registry. Writes .openbot-build/runner-switch-electron-e2e/.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { en } from "@pokebots/i18n";
import { createPokebotsLogger } from "@pokebots/logging";
import { type Browser, chromium, type Page } from "playwright-core";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { developmentInstanceIdForWorktree, developmentUserDataName } from "../src/main/development-profile";
import { writeSetupState } from "../src/main/setup-store";
import { signInBenchAccount } from "./dev-automation/bench-auth";
import { writeFakeCodex } from "./dev-automation/bench-fake-codex";
import { type BenchApp, launchBenchApp } from "./dev-automation/bench-launch";
import { InspectorClient } from "./dev-automation/inspector-client";
import { readScriptArguments } from "./script-arguments";
import { NO_SCALE, scaleAgentId, seedScale } from "./seed-dev-scale";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const OUT = join(PROJECT_ROOT, ".openbot-build", "runner-switch-electron-e2e");
const INSTANCE_ID = developmentInstanceIdForWorktree(`${PROJECT_ROOT}#runner-switch`);
const AGENT = scaleAgentId(0);
const CHAT_ROW = `[data-chat-id="${AGENT}"] > button`;
const MESSAGE_BOX = `[aria-label="Message Scale 1"]`;
const PROMPT = "Explain the server in detail";
// 25 s of streaming: time for the app to quit and to start again in the middle.
const DELTAS = 500;
const DELTA_MS = 50;

const parsed = readScriptArguments({
  usage: "Usage: xvfb-run -a bun scripts/runner-switch-electron-e2e.ts [--no-build]",
  options: { "no-build": { type: "boolean" } } as const,
});
if (parsed === null) process.exit(0);

const logger = createPokebotsLogger("runner-switch-electron-e2e", (line) => process.stderr.write(`${line}\n`), "info");
const wait = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds));

if (!parsed.values["no-build"])
  execFileSync("bunx", ["electron-vite", "build"], { cwd: PROJECT_ROOT, stdio: "inherit" });

async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe().catch(() => null);
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await wait(100);
  }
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
      return answer(200, { challengeId: "challenge-1", expiresAt: Date.now() + 600_000, developmentCode: "123456" });
    if (request.url === "/v1/auth/email/verify")
      return answer(200, { sessionToken: "s".repeat(43), user, expiresAt: "2099-01-01T00:00:00.000Z" });
    if (request.url === "/v1/me") return answer(200, user);
    return answer(404, { error: "not_found" });
  });
};
const account = createServer(accountHandler);
await new Promise<void>((done) => account.listen(0, "127.0.0.1", done));
const address = account.address();
assert.ok(address && typeof address === "object");

const root = await mkdtemp(join(tmpdir(), "pokebots-runner-switch-"));
const home = join(root, "home");
const configRoot = process.platform === "darwin" ? join(home, "Library", "Application Support") : join(home, ".config");
const userData = join(configRoot, developmentUserDataName("app", INSTANCE_ID));
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const store = new AgentStore(userData, home, new PokebotsDatabase(userData));
await runCauseEffect(store.initialize());
try {
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  await runCauseEffect(mailbox.initialize());
  await seedScale({
    agentStore: store,
    mailbox,
    scale: { ...NO_SCALE, agents: 1, messages: 4 },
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
const fake = await writeFakeCodex(join(root, "fake-codex"), { deltaMs: DELTA_MS, deltas: DELTAS });
const bin = join(root, "bin");
await mkdir(bin);
await symlink(realpathSync(execFileSync("which", ["node"], { encoding: "utf8" }).trim()), join(bin, "node"));

const environment = {
  ...fake.environment,
  OPENBOT_AUTH_API_URL: `http://127.0.0.1:${address.port}`,
  HOME: home,
  XDG_CONFIG_HOME: configRoot,
  XDG_CACHE_HOME: join(home, ".cache"),
  XDG_DATA_HOME: join(home, ".local", "share"),
  XDG_STATE_HOME: join(home, ".local", "state"),
  PATH: `${bin}:/usr/bin:/bin`,
  DBUS_SESSION_BUS_ADDRESS: "disabled:",
  ELECTRON_DISABLE_SANDBOX: "1",
};
// The setting decides, not a variable of the shell that runs this script.
delete process.env.POKEBOTS_RUNNER;

interface Session {
  app: BenchApp;
  browser: Browser;
  page: Page;
  inspector: InspectorClient;
}

const isAppUrl = (url: string) => url.startsWith("openbot-app://app/index.html") && !url.includes("surface=");

async function start(logName: string): Promise<Session> {
  const app = await launchBenchApp({
    projectRoot: PROJECT_ROOT,
    instanceId: INSTANCE_ID,
    logger,
    environment,
    logPath: join(OUT, `${logName}.log`),
  });
  try {
    await until("the app page", async () => {
      const targets = await (await fetch(`http://127.0.0.1:${app.remoteDebuggingPort}/json/list`)).json();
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
    await until("the preload API", () => page.evaluate<boolean>("typeof window.pokebots === 'object'"));
    return { app, browser, page, inspector };
  } catch (error) {
    await app.stop();
    throw error;
  }
}

async function stop(session: Session): Promise<void> {
  session.inspector.close();
  await session.app.stop();
  // After an app that quit by itself, Playwright waits a long time for this answer.
  await Promise.race([session.browser.close().catch(() => undefined), wait(1_000)]);
}

async function openChat(page: Page): Promise<void> {
  if (!(await page.locator(CHAT_ROW).isVisible())) await signInBenchAccount(page, logger);
  await until("the agent list", () => page.locator(CHAT_ROW).isVisible());
  await page.locator(CHAT_ROW).click();
  await page.locator(MESSAGE_BOX).waitFor();
}

async function resize(session: Session, width: number, height: number): Promise<void> {
  await session.inspector.send("Runtime.evaluate", {
    expression: `process.mainModule.require("electron").BrowserWindow.getAllWindows().filter((w) => w.isVisible()).forEach((w) => w.setSize(${width}, ${height}))`,
    includeCommandLineAPI: true,
  });
  await until(`a ${width} px window`, () =>
    session.page.evaluate((expected) => Math.abs(window.innerWidth - expected) < 20, width),
  );
}

async function openUpdates(page: Page): Promise<void> {
  await page.getByRole("button", { name: en["sidebar.footer.profile"].replace("{name}", "") }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${en["app.rail.settings"]}`) }).click();
  await page.getByRole("tab", { name: en["settings.tab.updates.title"], exact: true }).click();
  await page.getByText(en["settings.updates.keepAgentsRunning.title"], { exact: true }).waitFor();
}

async function screenshotSwitch(session: Session, state: "off" | "on"): Promise<void> {
  const { page } = session;
  await page.getByText(en["settings.updates.keepAgentsRunning.title"], { exact: true }).scrollIntoViewIfNeeded();
  for (const appearance of ["dark", "light"] as const) {
    await page.evaluate((next) => window.pokebots.setAppAppearancePreference({ appearance: next }), appearance);
    for (const [name, width] of [
      ["960", 960],
      ["wide", 1600],
    ] as const) {
      await resize(session, width, 900);
      await page.getByText(en["settings.updates.keepAgentsRunning.title"], { exact: true }).scrollIntoViewIfNeeded();
      await wait(300);
      await page.screenshot({ path: join(OUT, `switch-${state}-${appearance}-${name}.png`) });
    }
  }
}

/** The managed Bun, when its download is complete. */
async function managedBun(): Promise<string | undefined> {
  const entries = await readdir(configRoot, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && entry.name === "bun" && !/\.(?:downloads|staging)/u.test(entry.parentPath))
    .map((entry) => join(entry.parentPath, entry.name))[0];
}

/** The runners that this script's app started: their command names a file in the script's folder. */
function runnerPids(): number[] {
  return execFileSync("ps", ["-ww", "-A", "-o", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(root) && line.includes("pokebots-runner.js"))
    .map((line) => Number(line.trim().split(/\s+/u)[0]));
}

const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const codexLog = async () =>
  (await readFile(fake.logPath, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

const shownCharacters = (page: Page) =>
  page.evaluate(() => document.querySelector(".conversation-scroll")?.textContent?.length ?? 0);

const report: { passed: boolean; checks: { name: string; detail?: unknown }[]; error?: string } = {
  passed: false,
  checks: [],
};
const record = (name: string, detail?: unknown) => {
  report.checks.push({ name, detail });
  logger.info(`passed: ${name}`, detail ?? {});
};

const startedAt = Date.now();
let session: Session | undefined;
try {
  // 1. The switch.
  session = await start("switch");
  await openChat(session.page);
  await openUpdates(session.page);
  assert.equal(await managedBun(), undefined, "Bun was there before the switch.");
  const toggle = session.page.getByRole("switch", { name: en["settings.updates.keepAgentsRunning.title"] });
  assert.equal(await toggle.isChecked(), false, "The setting is not off by default.");
  await screenshotSwitch(session, "off");
  await session.page.getByText(en["settings.updates.keepAgentsRunning.title"], { exact: true }).click();
  const first = session;
  await until("the saved setting", () =>
    first.page.evaluate(async () => (await window.pokebots.update.getPreference()).keepAgentsRunning === true),
  );
  await screenshotSwitch(session, "on");
  const bun = await until("the managed Bun", managedBun, 90_000);
  assert.deepEqual(runnerPids(), [], "The runner started before the next start of the app.");
  record("off by default; on downloads Bun and starts no runner yet", { bun: bun.slice(root.length) });
  await stop(session);

  // 2. The next start runs Codex in the runner.
  session = await start("before-update");
  await openChat(session.page);
  await resize(session, 1280, 850);
  await session.page.locator(MESSAGE_BOX).click();
  await session.page.keyboard.type(PROMPT);
  await session.page.keyboard.press("Enter");
  const runner = await until("the runner", async () => runnerPids()[0]);
  const before = session;
  await until("part of the answer", async () => (await shownCharacters(before.page)) > 1_500);
  await session.page.screenshot({ path: join(OUT, "chat-before-update.png") });
  assert.ok(!(await codexLog()).some((entry) => "turnEnded" in entry), "The answer ended before the restart.");

  // 3. The restart. A development build quits here, and the script starts it again.
  await session.page.evaluate(() => window.pokebots.update.restartWhenIdle("relaunch"));
  // A quitting Node process waits for its debugger to disconnect.
  before.inspector.close();
  await until("the app to quit", async () => !running(before.app.pid), 30_000);
  assert.ok(running(runner), "The runner stopped with the app.");
  assert.ok(!(await codexLog()).some((entry) => "turnEnded" in entry), "The restart waited for the answer to end.");
  record("the app restarted in the middle of the answer, and the runner stayed", { runner });
  await stop(session);

  // 4. The app after the update.
  session = await start("after-update");
  await openChat(session.page);
  await resize(session, 1280, 850);
  const ended = await until(
    "the end of the answer",
    async () => (await codexLog()).find((entry) => "turnEnded" in entry),
    90_000,
  );
  assert.equal(ended.status, "completed");
  await wait(1_000);
  await session.page
    .locator(".conversation-scroll")
    .evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  await wait(500);
  await session.page.screenshot({ path: join(OUT, "chat-after-update.png") });
  await stop(session);
  session = undefined;

  const database = new PokebotsDatabase(userData);
  const agents = new AgentStore(userData, home, database);
  await runCauseEffect(agents.initialize());
  const threadId = agents.list().find((agent) => agent.id === AGENT)?.threadId ?? null;
  const messages = database.readConversation(AGENT, threadId).messages;
  database.close();
  const answer = messages.filter((message) => message.author === "assistant").at(-1);
  const sent = messages.findLastIndex((message) => message.author === "user" && message.text.includes(PROMPT));
  const after = messages.slice(sent + 1).filter((message) => message.author === "assistant");
  const lostCharacters = ended.characters - (answer?.text.length ?? 0);
  const turns = (await codexLog()).filter((entry) => "turnEnded" in entry).length;
  await writeFile(join(OUT, "answer.md"), answer?.text ?? "");
  assert.equal(after.length, 1, "The chat holds more than one answer.");
  assert.equal(lostCharacters, 0);
  assert.notEqual(answer?.status, "interrupted");
  assert.equal(turns, 1, "A second turn ran.");
  record("the whole answer after the restart", { characters: ended.characters, lostCharacters, turns });
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  logger.error(report.error);
  await session?.page.screenshot({ path: join(OUT, "failure.png") }).catch(() => undefined);
  process.exitCode = 1;
} finally {
  if (session) await stop(session);
  // The runner outlives the app. These are only the ones of this script's folder.
  for (const pid of runnerPids()) process.kill(pid, "SIGTERM");
  account.closeAllConnections();
  account.close();
  await writeFile(
    join(OUT, "report.json"),
    `${JSON.stringify({ ...report, seconds: Math.round((Date.now() - startedAt) / 1000) }, null, 2)}\n`,
  );
  await wait(500);
  await rm(root, { recursive: true, force: true });
}
