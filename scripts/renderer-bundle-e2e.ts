// Signed UI updates in the built app (`src/main/renderer-bundles.ts`), against a local update server
// with its own signing key:
//   1. A manifest that is wrong in any way is refused, and the embedded UI stays.
//   2. A new UI shows after a window reload, with the same main process. Only changed files are
//      downloaded. Typed text in the message box holds the reload back, and stays after it.
//   3. A changed file on disk is never served.
//   4. A UI that never reports its start goes back to the one before.
//   5. A restart keeps the good UI.
//
//   xvfb-run -a bun scripts/renderer-bundle-e2e.ts [--no-build]
//
// Linux or macOS. It builds the app of the checked-out commit first. Each profile, home folder,
// account service and provider CLI is the script's own. Writes
// .openbot-build/renderer-bundle-e2e/report.json and two screenshots.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPrivateKey, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { realpathSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { createPokebotsLogger } from "@pokebots/logging";
import { type Browser, chromium, type Page } from "playwright-core";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { developmentInstanceIdForWorktree, developmentUserDataName } from "../src/main/development-profile";
import { type ManifestPayload, sha256, signingKeyId } from "../src/main/renderer-bundle-manifest";
import { writeSetupState } from "../src/main/setup-store";
import { signInBenchAccount } from "./dev-automation/bench-auth";
import { writeFakeCodex } from "./dev-automation/bench-fake-codex";
import { type BenchApp, launchBenchApp } from "./dev-automation/bench-launch";
import { InspectorClient } from "./dev-automation/inspector-client";
import { buildSequence, ipcContractVersion } from "./ipc-contract-version";
import { signUpdate, uploadUpdate } from "./publish-update-manifest";
import { readScriptArguments } from "./script-arguments";
import { NO_SCALE, scaleAgentId, seedScale } from "./seed-dev-scale";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const OUT = join(PROJECT_ROOT, ".openbot-build", "renderer-bundle-e2e");
const RENDERER = join(PROJECT_ROOT, "out", "renderer");
const INSTANCE_ID = developmentInstanceIdForWorktree(`${PROJECT_ROOT}#renderer-bundle`);
const CHECK_MS = 500;
const AGENT = scaleAgentId(0);
const CHAT_ROW = `[data-chat-id="${AGENT}"] > button`;
const MESSAGE_BOX = `[aria-label="Message Scale 1"]`;
const TYPED = "A draft that the reload must keep";

const parsed = readScriptArguments({
  usage: "Usage: xvfb-run -a bun scripts/renderer-bundle-e2e.ts [--no-build]",
  options: { "no-build": { type: "boolean" } } as const,
});
if (parsed === null) process.exit(0);

const logger = createPokebotsLogger("renderer-bundle-e2e", (line) => process.stderr.write(`${line}\n`), "info");
const wait = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds));
const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: PROJECT_ROOT, encoding: "utf8" }).trim();

if (!parsed.values["no-build"]) {
  execFileSync("bunx", ["electron-vite", "build"], {
    cwd: PROJECT_ROOT,
    stdio: "inherit",
    env: { ...process.env, POKEBOTS_BUILD_COMMIT: commit },
  });
}
const buildNumber = buildSequence(PROJECT_ROOT, commit);
assert.ok(buildNumber, "The clone is shallow.");
const contract = ipcContractVersion(PROJECT_ROOT);

async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe().catch(() => null);
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await wait(100);
  }
}

async function listen(handler: RequestListener) {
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
      return answer(200, { challengeId: "challenge-1", expiresAt: Date.now() + 600_000, developmentCode: "123456" });
    if (request.url === "/v1/auth/email/verify")
      return answer(200, { sessionToken: "s".repeat(43), user, expiresAt: "2099-01-01T00:00:00.000Z" });
    if (request.url === "/v1/me") return answer(200, user);
    return answer(404, { error: "not_found" });
  });
};

const root = await mkdtemp(join(tmpdir(), "pokebots-renderer-bundle-"));
const published = join(root, "published");
const requests: { path: string; bytes: number; at: number; headers: string[] }[] = [];

/** The update server: the published folder, with an ETag for the channel. */
const updateHandler: RequestListener = (request, response) => {
  const path = (request.url ?? "/").slice(1);
  void readFile(join(published, path)).then(
    (body) => {
      const etag = `"${sha256(body)}"`;
      const fresh = request.headers["if-none-match"] === etag;
      requests.push({
        path,
        bytes: fresh ? 0 : body.byteLength,
        at: Date.now(),
        headers: Object.keys(request.headers),
      });
      response.writeHead(fresh ? 304 : 200, { etag });
      response.end(fresh ? undefined : body);
    },
    () => {
      requests.push({ path, bytes: 0, at: Date.now(), headers: Object.keys(request.headers) });
      response.writeHead(404);
      response.end();
    },
  );
};

// A local fake of the publish Worker and of the GitHub token endpoint. It writes what the update
// server above serves.
const OIDC_REQUEST_TOKEN = "request-token";
const OIDC_TOKEN = "oidc-token";
let publishUrl = "";
/** Makes the next channel upload fail, as a job that stops in the middle. */
let failChannel = false;
const publishHandler: RequestListener = (request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    void (async () => {
      const answer = (status: number, body: { value?: string; missing?: string[] } = {}) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/token") {
        const allowed =
          request.headers.authorization === `Bearer ${OIDC_REQUEST_TOKEN}` &&
          url.searchParams.get("audience") === "pokebots-updates";
        return allowed ? answer(200, { value: OIDC_TOKEN }) : answer(401);
      }
      if (request.headers.authorization !== `Bearer ${OIDC_TOKEN}`) return answer(401);
      const key = url.pathname.slice(1);
      const body = Buffer.concat(chunks);
      const stored = (path: string) => readFile(join(published, path)).catch(() => null);
      if (request.method === "POST" && key === "missing") {
        const keys: string[] = JSON.parse(body.toString("utf8")).keys;
        const found = await Promise.all(keys.map(stored));
        return answer(200, { missing: keys.filter((_, index) => found[index] === null) });
      }
      if (key === "channels/main.json" && failChannel) {
        failChannel = false;
        return answer(500);
      }
      const there = await stored(key);
      if (key.startsWith("files/") && there) return answer(200);
      if (key.startsWith("commits/") && there) return answer(there.equals(body) ? 200 : 409);
      if (key === "channels/main.json" && there && sequenceOf(there) > sequenceOf(body)) return answer(409);
      await mkdir(dirname(join(published, key)), { recursive: true });
      await writeFile(join(published, key), body);
      return answer(key === "channels/main.json" ? 200 : 201);
    })().catch(() => {
      response.writeHead(500);
      response.end();
    });
  });
};
const sequenceOf = (envelope: Buffer): number =>
  JSON.parse(Buffer.from(JSON.parse(envelope.toString("utf8")).payload, "base64").toString("utf8")).sequence;
const upload = (signed: string) =>
  uploadUpdate(
    signed,
    publishUrl,
    { url: `${publishUrl}/token?run=1`, token: OIDC_REQUEST_TOKEN },
    { url: updates.url, publicKeys: [publicKey] },
  );
const uploads = new Map<string, { signed: string } & Awaited<ReturnType<typeof uploadUpdate>>>();

const signing = generateKeyPairSync("ed25519");
const publicKey = signing.publicKey.export({ type: "spki", format: "der" }).toString("base64");
let released = 0;

/**
 * A copy of the built UI with a mark that names it. `broken` leaves out the app script, so that the UI
 * never reports its start.
 */
async function buildUi(name: string, broken = false): Promise<string> {
  const folder = join(root, `ui-${name}`);
  await cp(RENDERER, folder, { recursive: true });
  const index = await readFile(join(folder, "index.html"), "utf8");
  const withoutApp = broken ? index.replace(/<script type="module"[^>]*><\/script>/u, "") : index;
  assert.ok(!broken || withoutApp !== index, "The app script was not found in index.html.");
  await writeFile(
    join(folder, "index.html"),
    withoutApp.replace("</body>", `<script type="module" src="./mark-${name}.js"></script></body>`),
  );
  await writeFile(
    join(folder, `mark-${name}.js`),
    `document.documentElement.dataset.ui = ${JSON.stringify(name)};
const badge = document.createElement("div");
badge.textContent = ${JSON.stringify(`UI update ${name}`)};
badge.style.cssText = "position:fixed;right:16px;top:64px;z-index:99999;padding:8px 14px;border-radius:8px;background:#2563eb;color:#fff;font:600 14px sans-serif";
document.body.append(badge);
`,
  );
  return folder;
}

interface Release {
  commit: string;
  sequence: number;
  folder: string;
}

async function publish(
  name: string,
  options: {
    broken?: boolean;
    sequence?: number;
    contract?: string;
    key?: KeyObject;
    /** An earlier run stored the commit and failed before the channel. This run made other bytes. */
    halfPublished?: boolean;
    /** Runs after the slow signing, immediately before the app can see the update. */
    beforeUpload?: () => Promise<void>;
  } = {},
): Promise<Release> {
  released += 1;
  const release = {
    commit: released.toString(16).padStart(40, "a"),
    sequence: options.sequence ?? (buildNumber ?? 0) + released,
    folder: await buildUi(name, options.broken),
  };
  const sign = async (folderName: string, rendererFolder: string, createdAt: string) => {
    const signed = join(root, `signed-${folderName}`);
    await signUpdate({
      rendererFolder,
      folder: signed,
      commit: release.commit,
      createdAt,
      sequence: release.sequence,
      ipcContractVersion: options.contract ?? contract,
      privateKey: options.key ?? signing.privateKey,
      compressionLevel: 1,
    });
    return signed;
  };
  let signed = await sign(name, release.folder, "2026-12-29T00:00:00.000Z");
  const firstRun = signed;
  if (options.halfPublished) {
    failChannel = true;
    await assert.rejects(upload(signed), /channels\/main.json: HTTP 500/u);
    signed = await sign(`${name}-rebuild`, await buildUi(`${name}-rebuild`), "2026-12-29T00:00:01.000Z");
  }
  await options.beforeUpload?.();
  const result = await upload(signed);
  uploads.set(name, { signed: firstRun, ...result });
  if (options.halfPublished) {
    assert.ok(result.recovered && result.channelUpdated, "The second run did not recover.");
    assert.deepEqual(
      await readFile(join(published, "channels", "main.json")),
      await readFile(join(firstRun, "channels", "main.json")),
      "The channel does not have the stored manifest.",
    );
  }
  // The script also serves the channel when the sequence went down, as a bad server would.
  await cp(join(published, "commits", `${release.commit}.json`), join(published, "channels", "main.json"));
  return release;
}

/** A manifest that the publisher refuses to make, signed with the right key. */
async function publishByHand(change: (payload: ManifestPayload) => void, corrupt = false): Promise<void> {
  const channel = join(published, "channels", "main.json");
  const envelope = JSON.parse(await readFile(channel, "utf8"));
  const payload = JSON.parse(Buffer.from(envelope.payload, "base64").toString("utf8"));
  change(payload);
  const bytes = Buffer.from(JSON.stringify(payload));
  const signature = sign(null, bytes, createPrivateKey(signing.privateKey.export({ type: "pkcs8", format: "pem" })));
  if (corrupt) signature[0] = (signature[0] ?? 0) ^ 1;
  await writeFile(
    channel,
    JSON.stringify({
      keyId: signingKeyId(signing.publicKey),
      payload: bytes.toString("base64"),
      signature: signature.toString("base64"),
    }),
  );
}

// The profile: one agent with a short chat, a fake Codex and a signed-in account.
const home = join(root, "home");
const configRoot = join(home, ".config");
const userData = join(configRoot, developmentUserDataName("app", INSTANCE_ID));
await mkdir(userData, { recursive: true, mode: 0o700 });
await mkdir(published, { recursive: true });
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
const fake = await writeFakeCodex(join(root, "fake-codex"), { deltaMs: 10, deltas: 5 });
const bin = join(root, "bin");
await mkdir(bin);
await symlink(realpathSync(execFileSync("which", ["node"], { encoding: "utf8" }).trim()), join(bin, "node"));

const account = await listen(accountHandler);
const updates = await listen(updateHandler);
const publisher = await listen(publishHandler);
publishUrl = publisher.url;
const environment = {
  ...fake.environment,
  OPENBOT_AUTH_API_URL: account.url,
  POKEBOTS_UPDATE_TEST_URL: updates.url,
  POKEBOTS_UPDATE_TEST_PUBLIC_KEY: publicKey,
  POKEBOTS_UPDATE_TEST_CHECK_MS: String(CHECK_MS),
  HOME: home,
  XDG_CONFIG_HOME: configRoot,
  XDG_CACHE_HOME: join(home, ".cache"),
  XDG_DATA_HOME: join(home, ".local", "share"),
  XDG_STATE_HOME: join(home, ".local", "state"),
  PATH: `${bin}:/usr/bin:/bin`,
  DBUS_SESSION_BUS_ADDRESS: "disabled:",
  ELECTRON_DISABLE_SANDBOX: "1",
};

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
    return { app, browser, page, inspector };
  } catch (error) {
    await app.stop();
    throw error;
  }
}

async function stop(session: Session): Promise<void> {
  session.inspector.close();
  await session.app.stop();
  await session.browser.close().catch(() => undefined);
}

const uiName = (page: Page) => page.evaluate(() => document.documentElement.dataset.ui ?? "embedded");
const blockers = (page: Page) => page.evaluate<string[]>("window.pokebotsReload?.blockers() ?? ['not-started']");
const mainPid = (session: Session) => session.inspector.evaluate("process.pid");
const messageText = (page: Page) => page.locator(MESSAGE_BOX).textContent();

async function showsUi(page: Page, name: string, timeoutMs?: number): Promise<void> {
  await until(`the UI "${name}"`, async () => (await uiName(page)) === name, timeoutMs);
}

async function openChat(page: Page): Promise<void> {
  await page.locator(CHAT_ROW).click();
  await page.locator(MESSAGE_BOX).waitFor();
  // The chat can open at its first unread message. A reload waits while the user reads older ones.
  await page.locator(".conversation-scroll [data-chat-search-message]").first().waitFor();
  await page.locator(".conversation-scroll").evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
}

/** Waits until the app asked for the channel two more times, so it saw what is there now. */
async function appChecked(): Promise<void> {
  const since = Date.now();
  await until(
    "two checks",
    async () => requests.filter((entry) => entry.path === "channels/main.json" && entry.at > since).length >= 2,
  );
}

const readState = async () => JSON.parse(await readFile(join(userData, "renderer-bundles", "state.json"), "utf8"));
const fileRequests = (since: number) =>
  requests.filter((entry) => entry.at >= since && entry.path.startsWith("files/"));

const report: { passed: boolean; checks: { name: string; detail?: unknown }[]; error?: string } = {
  passed: false,
  checks: [],
};
const record = (name: string, detail?: unknown) => {
  report.checks.push({ name, detail });
  logger.info(`passed: ${name}`, detail ?? {});
};

let session: Session | undefined;
try {
  session = await start("first");
  const { page } = session;
  await until("the preload API", () => page.evaluate<boolean>("typeof window.pokebots === 'object'"));
  await signInBenchAccount(page, logger);
  await until("the agent list", () => page.locator(CHAT_ROW).isVisible());
  await openChat(page);
  const pid = await mainPid(session);
  await until("an idle window", async () => (await blockers(page)).length === 0, 60_000);
  await page.screenshot({ path: join(OUT, "before.png") });

  // 1. Refusals. The embedded UI stays, and no file of a refused manifest is asked for.
  const refusalsStart = Date.now();
  const refusals: [string, () => Promise<unknown>][] = [
    ["unknown key", () => publish("unknown-key", { key: generateKeyPairSync("ed25519").privateKey })],
    ["another IPC contract version", () => publish("contract", { contract: "0".repeat(64) })],
    ["a sequence that is not newer", () => publish("old", { sequence: buildNumber })],
    [
      "a wrong signature",
      () => publishByHand((payload) => Object.assign(payload, { sequence: buildNumber + 50 }), true),
    ],
    [
      "a path that leaves the bundle",
      () =>
        publishByHand((payload) =>
          Object.assign(payload, {
            sequence: buildNumber + 51,
            renderer: {
              files: [
                { path: "index.html", sha256: "0".repeat(64), size: 1 },
                { path: "../../escaped.js", sha256: "0".repeat(64), size: 1 },
              ],
            },
          }),
        ),
    ],
  ];
  // Before the first publish the server has no channel: one line in the log, and only that request.
  await appChecked();
  await appChecked();
  const failures = (await readFile(join(OUT, "first.log"), "utf8")).split("The UI update check failed").length - 1;
  assert.equal(failures, 1, "The app logs each missing channel.");
  assert.ok(requests.every((entry) => entry.path === "channels/main.json"));
  record("no published update is one log line", { checks: requests.length, lines: failures });

  // The first publish needs a channel folder.
  await mkdir(join(published, "channels"), { recursive: true });
  for (const [name, release] of refusals) {
    await release();
    await appChecked();
    assert.equal(await uiName(page), "embedded", name);
    assert.equal(fileRequests(refusalsStart).length, 0, `${name}: a file was downloaded`);
    record(`refused: ${name}`);
  }

  // 2. A good update, while a draft is in the message box.
  let typedAt = 0;
  let downloadsSince = 0;
  const first = await publish("v2", {
    sequence: buildNumber + 100,
    beforeUpload: async () => {
      await page.locator(MESSAGE_BOX).click();
      await page.keyboard.type(TYPED);
      typedAt = Date.now();
      downloadsSince = typedAt;
    },
  });
  const publishedAt = Date.now();
  await until("the download", async () => (await readState()).pending === first.commit, 30_000);
  assert.ok((await blockers(page)).includes("typing"));
  assert.equal(await uiName(page), "embedded", "The window reloaded while the user typed.");
  await showsUi(page, "v2");
  const newUiMs = Date.now() - publishedAt;
  assert.ok(Date.now() - typedAt >= 29_000, "The window reloaded less than 30 s after typing.");
  await page.locator(MESSAGE_BOX).waitFor();
  assert.equal(await messageText(page), TYPED);
  assert.equal(await mainPid(session), pid, "The main process restarted.");
  const downloaded = fileRequests(downloadsSince);
  const changed = await Promise.all(
    ["index.html", "mark-v2.js"].map(async (path) => `files/${sha256(await readFile(join(first.folder, path)))}.zst`),
  );
  assert.deepEqual(downloaded.map((entry) => entry.path).sort(), changed.sort());
  await page.screenshot({ path: join(OUT, "after.png") });
  const uiFiles = (await readdir(first.folder, { recursive: true, withFileTypes: true })).filter((entry) =>
    entry.isFile(),
  );
  record("new UI after a reload, same main process, the draft kept", { msFromPublishWithDraft: newUiMs, pid });
  record("only changed files downloaded", {
    filesInUi: uiFiles.length,
    filesDownloaded: downloaded.length,
    bytesDownloaded: downloaded.reduce((total, entry) => total + entry.bytes, 0),
  });
  await until("the confirmed start", async () => (await readState()).activating === null, 30_000);

  // The time with nothing to wait for. The draft from before is only in storage now.
  await until("an idle window", async () => (await blockers(page)).length === 0, 60_000);
  const second = await publish("v3", { sequence: buildNumber + 101, halfPublished: true });
  const idleAt = Date.now();
  await showsUi(page, "v3");
  record("time from publish to new UI in an idle window", { ms: Date.now() - idleAt, checkIntervalMs: CHECK_MS });
  record("a second run after a half-finished publish gives the channel the stored manifest");
  await until("the confirmed start", async () => (await readState()).activating === null, 30_000);

  // 4. A UI that never reports its start.
  await until("an idle window", async () => (await blockers(page)).length === 0, 60_000);
  const broken = await publish("broken", { broken: true, sequence: buildNumber + 102 });
  const brokenAt = Date.now();
  await showsUi(page, "broken");
  await showsUi(page, "v3", 45_000);
  const state = await readState();
  assert.equal(state.active, second.commit);
  assert.ok(state.bad.includes(broken.commit));
  await appChecked();
  assert.equal(await uiName(page), "v3", "The bad update came back.");
  record("a UI that does not start goes back", { msUntilBack: Date.now() - brokenAt });

  // The channel now names an older one than the app activated: no downgrade.
  await publish("downgrade", { sequence: buildNumber + 101 });
  assert.equal(uploads.get("downgrade")?.channelUpdated, false, "The publish server took an older channel.");
  await appChecked();
  assert.equal(await uiName(page), "v3");
  record("refused: a lower sequence than one that was active");

  // A second run of one publish job sends no file again.
  const uploaded = uploads.get("v3");
  assert.ok(uploaded?.channelUpdated);
  const again = await upload(uploaded.signed);
  assert.equal(again.uploadedFiles, 0);
  record("a second upload of one update sends no file", { first: uploaded.uploadedFiles, files: uploaded.files });

  // 5. A restart keeps the good UI.
  await stop(session);
  session = await start("second");
  await showsUi(session.page, "v3");
  record("a restart keeps the good UI");

  // 3. A file that changed on disk is not served: the app goes back to its own UI.
  const mark = join(userData, "renderer-bundles", "files", sha256(await readFile(join(second.folder, "mark-v3.js"))));
  await writeFile(mark, "document.documentElement.dataset.ui = 'tampered';");
  await session.page.reload().catch(() => undefined);
  await showsUi(session.page, "embedded");
  await until("the bad mark", async () => (await readState()).bad.includes(second.commit), 10_000);
  await wait(2_000);
  assert.equal(await uiName(session.page), "embedded");
  record("a changed file on disk is never served");

  const sent = new Set(requests.flatMap((entry) => entry.headers));
  assert.ok(!sent.has("cookie") && !sent.has("authorization"));
  record("the request has no user data", { headers: [...sent].sort() });
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  await session?.page.screenshot({ path: join(OUT, "failed.png") }).catch(() => undefined);
  logger.error("failed", { error: report.error });
  logger.error("last requests", { last: requests.slice(-12).map(({ path, bytes }) => `${path} ${bytes}`) });
  logger.error("state", { state: await readState().catch(() => null) });
  process.exitCode = 1;
} finally {
  if (session) await stop(session);
  account.close();
  updates.close();
  publisher.close();
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
