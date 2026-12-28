// Checks the saved chats of joined servers and the order of the requests to a joined server.
//
// 1. `cache`: the real `RemoteServerManager`, with its real request path, cache and read gate, against a
//    slow host that can go away. The keychain cipher is a real AES cipher, because Electron does not run.
// 2. `gate`: the real `RemoteServerClient` and `RemoteReadGate` against a transport that records each send.
// 3. `ui`: the real desktop renderer in a headless Chrome, on the preview API, with a held live page.
// 4. `proof`: each check runs again with one part broken, and must then fail.
//
// Run: `bun scripts/saved-chats-e2e.ts [--only=cache|gate|ui] [--check=<words>] [--no-proof]`. It starts no app and touches no profile.
// Writes .openbot-build/saved-chats/report.json and screenshots.
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { AgentSummary, AgentTask, ConversationPage } from "@pokebots/contracts/ipc";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { AGENT_FAST_MODE_ROUTES } from "@pokebots/contracts/team-protocol/agent-fast-mode-v1";
import { AGENT_SPEED_ROUTES } from "@pokebots/contracts/team-protocol/agent-speed-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { MESSAGE_DELETE_ROUTES } from "@pokebots/contracts/team-protocol/message-delete-v1";
import { MODEL_STEERING_ROUTES } from "@pokebots/contracts/team-protocol/model-steering-v1";
import { MODEL_VISIBILITY_ROUTES } from "@pokebots/contracts/team-protocol/model-visibility-v1";
import { sourceText } from "@pokebots/i18n/source";
import { createOpenBotLogger } from "@pokebots/logging";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { plugin } from "bun";
import { Effect } from "effect";
import { type Browser, type BrowserContext, chromium, type JSHandle, type Page } from "playwright-core";
import { build } from "vite";
import { argument } from "./channel-e2e-support";
import { tailwindPropertyFallbackRemoval } from "./tailwind-property-fallback";

declare global {
  interface Window {
    /** From `saved-chats-fixture.tsx`. */
    savedChats: {
      release: (answer: "live" | "error") => void;
      liveReads: () => number;
      readMarks: () => string[];
      stream: (delta: string) => void;
      dropCopy: () => void;
      connect: (state: "online" | "offline" | "connecting") => void;
      loadWorkspace: () => void;
    };
  }
}

const NAME = "saved-chats";
const OUT = resolve(import.meta.dirname, "../.openbot-build", NAME);
const logger = createOpenBotLogger(`${NAME}-e2e`);
const SERVER = "vps";
const OTHER_SERVER = "other";
const EMAIL = "owner@example.invalid";
const SECRET_TEXT = "The launch code of the fixture is saffron-otter.";
const SAVED_READ_LIMIT_MS = 50;
const CHECK_DEADLINE_MS = 60_000;

/** One broken part for each group of checks. The checks named here must then fail. */
const BREAKS = {
  "no-copy": ["cache: a saved chat returns while the host is unreachable"],
  "no-delete": ["cache: a sign-out deletes the copies", "cache: a server removal deletes the copies"],
  "late-write": ["cache: a read that ends after a delete saves nothing"],
  "no-events": [
    "cache: an event of a side thread changes its copy, and a thread that is gone loses it",
    "cache: a chat that changes with no window on it is read again",
    "cache: a chat that changed while the app was away is read after the connection",
  ],
  "keep-missing": ["cache: a chat that the host does not have any more loses its copy"],
  "join-old-read": ["cache: a read after a delete does not join a read from before it"],
  "clear-once": ["cache: a read that starts while the sessions close saves nothing"],
  "plain-text": ["cache: the files on the disk hold no plain text"],
  "no-gate": [
    "gate: a chat read is not delayed by 60 background reads",
    "gate: the chat page arrives before model discovery uses the link",
  ],
  "hold-writes": ["gate: writes and sends are never held"],
  "no-cap": ["gate: a chat read that never ends does not starve the background reads"],
  "no-saved-ui": ["ui: a saved chat shows while the live page loads"],
} satisfies Record<string, string[]>;
type Break = keyof typeof BREAKS;

function isBreak(value: string): value is Break {
  return Object.hasOwn(BREAKS, value);
}

const requestedBreak = argument("break");
assert.ok(requestedBreak === undefined || isBreak(requestedBreak), `--break is one of ${Object.keys(BREAKS)}.`);
const broken = requestedBreak ?? null;

// The main process imports Electron. No check here opens a window or uses the keychain.
plugin({
  name: "saved-chats-electron-boundary",
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => "0.0.0", isPackaged: false, on: () => undefined },
        BrowserWindow: Inert,
        MessageChannelMain: Inert,
        Notification: Inert,
        clipboard: {},
        desktopCapturer: {},
        dialog: {},
        ipcMain: {},
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: { isEncryptionAvailable: () => false },
        screen: {},
        session: {},
        shell: {},
        systemPreferences: {},
        webContents: {},
      },
    }));
  },
});
const { RemoteServerManager } = await import("../src/main/remote-server-manager");
const { RemoteServerClient } = await import("../src/main/remote-server-client");
const { RemoteConversationCache } = await import("../src/main/remote-conversation-cache");
const { RemoteConversationFreshness } = await import("../src/main/remote-conversation-freshness");
const { REMOTE_READ_GATE_LIMITS, RemoteReadGate, remoteReadPriority } = await import("../src/main/remote-read-gate");
const { TeamWebRtcBridge } = await import("../src/main/team-webrtc-bridge");
const { TeamWebRtcClientTransport, TeamWebRtcRequestError } = await import("../src/main/team-webrtc-client-transport");
const { RemoteWorkflowError } = await import("../src/main/remote-service-effects");

type Transport = InstanceType<typeof TeamWebRtcClientTransport>;
type HostAnswer = Effect.Success<ReturnType<Transport["request"]>>;
type RequestInit = Parameters<Transport["request"]>[2];

interface Check {
  name: string;
  passed: boolean;
  detail?: unknown;
  error?: string;
}
const checks: Check[] = [];

/** `--check=<words>` runs only the checks with these words in the name. `|` separates more than one. */
const onlyCheck = argument("check");

async function check(name: string, run: () => Promise<unknown>): Promise<void> {
  if (onlyCheck && !onlyCheck.split("|").some((words) => name.includes(words))) return;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    // A bound on failure only: a missing answer must fail and not hang.
    const detail = await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error("No result.")), CHECK_DEADLINE_MS);
      }),
    ]);
    checks.push({ name, passed: true, detail });
    logger.info(`passed: ${name}`);
  } catch (error) {
    checks.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
    logger.info(`failed: ${name}: ${error instanceof Error ? `${error.message} ${error.cause ?? ""}` : error}`);
  } finally {
    clearTimeout(deadline);
  }
}

const delay = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const ran = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect);
async function timed<T>(run: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const startedAt = performance.now();
  const value = await run();
  return { value, ms: Math.round((performance.now() - startedAt) * 10) / 10 };
}

// ---------------------------------------------------------------------------------------------------
// The cache, through the real manager.
// ---------------------------------------------------------------------------------------------------

/** AES in the place of the keychain. It has a version mark, as the format of the keychain has. */
function testCipher() {
  const key = randomBytes(32);
  if (broken === "plain-text")
    return { available: () => true, encrypt: (text: string) => Buffer.from(text), decrypt: String };
  return {
    available: () => true,
    encrypt: (text: string) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), sealed]);
    },
    decrypt: (bytes: Buffer) => {
      const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8");
    },
  };
}

if (broken === "no-copy") RemoteConversationCache.prototype.save = () => Effect.void;
if (broken === "no-delete") {
  RemoteConversationCache.prototype.forget = () => Effect.void;
  RemoteConversationCache.prototype.clear = () => Effect.void;
}
if (broken === "late-write") {
  // A save with the state of now, and not with the state from before the read.
  const save = RemoteConversationCache.prototype.save;
  RemoteConversationCache.prototype.save = function (ticket, page) {
    return save.call(this, this.ticket(ticket.key), page);
  };
}

if (broken === "no-events") {
  RemoteConversationCache.prototype.update = () => Effect.void;
  RemoteConversationCache.prototype.keepThreads = () => Effect.void;
  RemoteConversationFreshness.prototype.changed = () => undefined;
  RemoteConversationFreshness.prototype.connected = () => undefined;
}
if (broken === "keep-missing") RemoteConversationCache.prototype.forgetAgent = () => Effect.void;
if (broken === "join-old-read") RemoteServerClient.prototype.startNewChatReads = () => undefined;
if (broken === "clear-once") {
  const forget = RemoteServerManager.prototype.forgetSavedCopies;
  let calls = 0;
  // The second call is the one after the disconnects.
  RemoteServerManager.prototype.forgetSavedCopies = function () {
    calls += 1;
    return calls === 1 ? forget.call(this) : Effect.void;
  };
}

const message = (id: string, text: string) => ({
  id,
  turnId: `turn-${id}`,
  author: "assistant" as const,
  text,
  createdAt: "2026-12-20T10:00:00.000Z",
  status: "completed" as const,
});

function hostPage(agentId: string, text = SECRET_TEXT, revision = 7): ConversationPage {
  return {
    agentId,
    threadId: `thread-${agentId}`,
    activeTurnId: "turn-running",
    revision,
    messages: [message("m1", "Hello"), message("m2", text)],
    references: {},
    pageInfo: { hasOlder: false, olderCursor: null },
  };
}

/** The times of the app, shorter. The order of the steps stays the same. */
const FRESHNESS = { settleMs: 100, maxSettleMs: 400, connectMs: 50, pauseMs: 20, repeatMs: 3_600_000 };

const unused = () => Effect.die(new Error("Not used by this check."));

const agentSummary = (id: string): AgentSummary => ({
  id,
  provider: "codex",
  name: id,
  title: "",
  description: "",
  notifications: true,
  model: "gpt-5",
  reasoningEffort: "medium",
  threadId: `thread-${id}`,
  workspacePath: "/tmp",
  avatarSeed: id,
  avatarHue: null,
  avatarUrl: null,
  updatedAt: null,
  preview: "",
});

const isChatRead = (path: string) => path.includes("/conversation-page") || path === AGENT_TASKS_ROUTES.read;

/** A host behind the real transport class. It answers after a delay, waits for a release, or is away. */
class SlowHost extends TeamWebRtcClientTransport {
  delayMs = 40;
  away = false;
  requests = 0;
  /** Set, a chat read waits for it before it answers. */
  held: Promise<void> | null = null;
  /** Set, each chat read fails with this answer of the host. */
  refusal: { status: number; message: string } | null = null;
  /** The chats that changed on another device: the text of the newest message, and the revision. */
  readonly changedChats = new Map<string, { text: string; revision: number }>();
  /** The agents of the host. */
  agents = ["agent-1", "agent-2", "agent-3"];
  /** The path of each request, and the most chat reads that were out at the same time. */
  readonly paths: string[] = [];
  mostOut = 0;
  #out = 0;
  override readonly request: Transport["request"] = (_hostId, path, init) =>
    Effect.tryPromise({
      try: async () => {
        this.requests += 1;
        this.paths.push(path);
        // A host that is away does not answer at all: the request waits for the connection.
        if (this.away) await new Promise(() => undefined);
        if (isChatRead(path)) this.#out += 1;
        this.mostOut = Math.max(this.mostOut, this.#out);
        // The answer is what the host has when the request comes.
        const answer = this.#answer(path, init);
        await delay(this.delayMs);
        if (this.held) await this.held;
        if (isChatRead(path)) this.#out -= 1;
        if (this.refusal && isChatRead(path))
          throw new TeamWebRtcRequestError(this.refusal.status, "refused", this.refusal.message);
        return answer;
      },
      catch: (cause) => new RemoteWorkflowError({ cause }),
    });
  override readonly leaveHost: Transport["leaveHost"] = () => Effect.void;
  onDisconnect: () => Promise<void> = async () => undefined;
  override readonly disconnect: Transport["disconnect"] = () => Effect.promise(() => this.onDisconnect());
  override forgetStoredSessions(): Effect.Effect<void> {
    return Effect.void;
  }

  #answer(path: string, init: RequestInit): HostAnswer {
    const chat = /^\/v1\/agents\/([^/]+)\/conversation-page/u.exec(path)?.[1];
    if (chat) {
      const changed = this.changedChats.get(chat);
      return JSON.parse(JSON.stringify(hostPage(chat, changed?.text, changed?.revision)));
    }
    if (path === AGENT_TASKS_ROUTES.read) {
      const { references: _, pageInfo: __, ...snapshot } = hostPage("agent-1", "Text of a side thread.");
      return JSON.parse(JSON.stringify(snapshot));
    }
    if (path === TEAM_API_ROUTES.agents.all) return JSON.parse(JSON.stringify(this.agents.map(agentSummary)));
    // An older host: it does not have the other routes that a connection reads.
    if (path === "/v1/remote-screen/capabilities") throw new TeamWebRtcRequestError(404, "not_found", "Not found.");
    if (init?.method === "GET") return [];
    return {};
  }
}

async function openDesktop(root: string, cipher: ReturnType<typeof testCipher> | null, signedIn = () => true) {
  const host = new SlowHost({
    bridge: new TeamWebRtcBridge(),
    listHosts: unused,
    startSession: unused,
    issueTicket: unused,
    endSession: unused,
    createInvite: unused,
    listInvites: unused,
    previewInvite: unused,
    acceptInvite: unused,
    revokeInvite: unused,
    listMembers: unused,
    updateMember: unused,
    removeMember: unused,
    removeOwnedHost: unused,
    getPrincipalId: () => "owner",
    controlPlaneUrl: "https://example.invalid",
    downloadHostLogo: unused,
    transferDirectory: root,
  });
  const manager = new RemoteServerManager(
    join(root, "remote-servers.json"),
    { encrypt: (value) => Buffer.from(value), decrypt: (value) => value.toString() },
    {
      createTeamAuthTicket: unused,
      getEmail: () => {
        if (!signedIn()) throw new Error("Signed out.");
        return EMAIL;
      },
    },
    {
      webrtcTransport: host,
      accountReady: Effect.never,
      savedConversationFreshness: FRESHNESS,
      ...(cipher ? { savedConversationCipher: cipher } : {}),
    },
  );
  await ran(manager.initialize());
  const readLive = (agentId: string, serverId = SERVER) =>
    ran(manager.readAgentConversationPage(agentId, { type: "latest" }, 50, serverId));
  const readSaved = (agentId: string, taskId: string | null = null, serverId = SERVER) =>
    ran(manager.readSavedConversationPage(agentId, taskId, serverId));
  const readThread = (taskId: string, agentId = "agent-1") =>
    ran(
      manager.request(SERVER, AGENT_TASKS_ROUTES.read, (value: unknown) => value, {
        method: "POST",
        body: { agentId, taskId },
      }),
    );
  return { host, manager, readLive, readSaved, readThread, stop: () => ran(manager.stop()) };
}

async function profile(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "pokebots-saved-chats-"));
  const server = (id: string) => ({
    id,
    name: id,
    role: "member",
    transport: "webrtc-v2",
    apiUrl: `webrtc://${id}`,
    fingerprint: "",
    username: "owner",
    encryptedToken: "",
  });
  writeFileSync(
    join(root, "remote-servers.json"),
    JSON.stringify({ version: 1, activeServerId: SERVER, servers: [server(SERVER), server(OTHER_SERVER)] }),
  );
  return root;
}

async function savedFiles(root: string): Promise<string[]> {
  const directory = join(root, "remote-conversations");
  const names = await readdir(directory, { recursive: true }).catch(() => []);
  return names.filter((name) => /\.(?:chat|thread|tmp)$/u.test(name)).map((name) => join(directory, name));
}

/** Runs one check on its own profile, and deletes the profile after it. */
async function withProfile<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await profile();
  try {
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** Until the deletes and writes that started are done. It polls the files and not the clock. */
async function untilFiles(root: string, count: number): Promise<void> {
  const until = performance.now() + 5_000;
  for (;;) {
    const files = await savedFiles(root);
    if (files.length === count) return;
    assert.ok(performance.now() < until, `Expected ${count} saved files and found ${files.length}.`);
    await delay(20);
  }
}

async function until(done: () => Promise<boolean>, failure: string): Promise<void> {
  const end = performance.now() + 5_000;
  while (!(await done())) {
    assert.ok(performance.now() < end, failure);
    await delay(10);
  }
}

/** The reads of one message, which only compare the revision. */
const probes = (host: SlowHost) => host.paths.filter((path) => /conversation-page.*limit=1(?:&|$)/u.test(path));

const sideThread = (id: string): AgentTask => ({
  id,
  agentId: "agent-1",
  threadId: `thread-${id}`,
  origin: "user",
  title: id,
  state: "idle",
  outcome: null,
  hold: null,
  activeTurnId: null,
  progress: null,
  error: null,
  queuedMessages: [],
  createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
  closedAt: null,
});

const deleteMessage = (manager: InstanceType<typeof RemoteServerManager>) =>
  ran(
    manager.request(SERVER, MESSAGE_DELETE_ROUTES.agent, () => undefined, {
      method: "POST",
      body: { agentId: "agent-1", messageId: "m2" },
    }),
  );

async function cacheChecks(): Promise<void> {
  await check("cache: a saved chat returns while the host is unreachable", () =>
    withProfile(async (root) => {
      const cipher = testCipher();
      const first = await openDesktop(root, cipher);
      const live = await timed(() => first.readLive("agent-1"));
      first.host.away = true;
      const requestsBefore = first.host.requests;
      const memory = await timed(() => first.readSaved("agent-1"));
      assert.equal(memory.value?.messages.at(-1)?.text, SECRET_TEXT, "No saved chat in memory.");
      assert.ok(memory.ms < SAVED_READ_LIMIT_MS, `The read from memory took ${memory.ms} ms.`);
      await first.stop();

      // The next start of the app, with the host still away.
      const second = await openDesktop(root, cipher);
      second.host.away = true;
      const disk = await timed(() => second.readSaved("agent-1"));
      assert.equal(disk.value?.messages.at(-1)?.text, SECRET_TEXT, "No saved chat after a restart.");
      assert.ok(disk.ms < SAVED_READ_LIMIT_MS, `The read from the disk took ${disk.ms} ms.`);
      assert.equal(first.host.requests, requestsBefore);
      assert.equal(second.host.requests, 0);
      await second.stop();
      return { liveMs: live.ms, memoryMs: memory.ms, afterRestartMs: disk.ms };
    }),
  );

  await check("cache: a saved chat holds no live state", () =>
    withProfile(async (root) => {
      const desktop = await openDesktop(root, testCipher());
      const live = await desktop.readLive("agent-1");
      const saved = await desktop.readSaved("agent-1");
      assert.equal(live.activeTurnId, "turn-running");
      assert.equal(saved?.activeTurnId, null);
      assert.equal(saved?.readState, undefined);
      await desktop.stop();
      return { liveTurn: live.activeTurnId, savedTurn: saved?.activeTurnId };
    }),
  );

  await check("cache: a side thread has its own copy", () =>
    withProfile(async (root) => {
      const cipher = testCipher();
      const first = await openDesktop(root, cipher);
      await first.readLive("agent-1");
      await first.readThread("task-1");
      await first.stop();
      const second = await openDesktop(root, cipher);
      const thread = await second.readSaved("agent-1", "task-1");
      const chat = await second.readSaved("agent-1");
      assert.equal(thread?.messages.at(-1)?.text, "Text of a side thread.");
      assert.equal(chat?.messages.at(-1)?.text, SECRET_TEXT);
      await second.stop();
      return { files: (await savedFiles(root)).length };
    }),
  );

  await check("cache: the files on the disk hold no plain text", () =>
    withProfile(async (root) => {
      const desktop = await openDesktop(root, testCipher());
      await desktop.readLive("agent-1");
      await desktop.stop();
      const files = await savedFiles(root);
      assert.equal(files.length, 1);
      for (const file of files) {
        const bytes = await readFile(file);
        for (const plain of [SECRET_TEXT, "Hello", "agent-1", SERVER, EMAIL, '"messages"']) {
          assert.ok(!bytes.includes(plain), "A saved file holds plain text.");
          assert.ok(!file.slice(root.length).includes(plain), "The name of a saved file holds plain text.");
        }
      }
      return { files: files.length };
    }),
  );

  await check("cache: without a keychain nothing goes to the disk", () =>
    withProfile(async (root) => {
      for (const cipher of [null, { ...testCipher(), available: () => false }]) {
        const desktop = await openDesktop(root, cipher);
        await desktop.readLive("agent-1");
        assert.equal((await desktop.readSaved("agent-1"))?.messages.length, 2);
        await desktop.stop();
        assert.deepEqual(await savedFiles(root), []);
      }
      return { files: 0 };
    }),
  );

  await check("cache: a damaged file is a miss", () =>
    withProfile(async (root) => {
      const cipher = testCipher();
      const first = await openDesktop(root, cipher);
      await first.readLive("agent-1");
      await first.stop();
      const [file] = await savedFiles(root);
      assert.ok(file);
      for (const bytes of [Buffer.from("not a chat"), cipher.encrypt("{}\n{}"), Buffer.alloc(0)]) {
        writeFileSync(file, bytes);
        const second = await openDesktop(root, cipher);
        assert.equal(await second.readSaved("agent-1"), null, "A copy is still there.");
        await second.stop();
      }
      return { shapes: 3 };
    }),
  );

  await check("cache: a sign-out deletes the copies", () =>
    withProfile(async (root) => {
      const cipher = testCipher();
      const desktop = await openDesktop(root, cipher);
      await desktop.readLive("agent-1");
      await desktop.readLive("agent-1", OTHER_SERVER);
      await untilFiles(root, 2);
      await ran(desktop.manager.disconnectRemoteSessions());
      assert.equal(await desktop.readSaved("agent-1"), null, "A copy is still there.");
      assert.deepEqual(await savedFiles(root), []);
      await desktop.stop();
      const next = await openDesktop(root, cipher);
      assert.equal(await next.readSaved("agent-1"), null, "A copy is still there.");
      await next.stop();
      return { files: 0 };
    }),
  );

  await check("cache: a server removal deletes the copies", () =>
    withProfile(async (root) => {
      const desktop = await openDesktop(root, testCipher());
      await desktop.readLive("agent-1");
      await desktop.readLive("agent-1", OTHER_SERVER);
      await untilFiles(root, 2);
      await ran(desktop.manager.remove(SERVER));
      assert.equal(await desktop.readSaved("agent-1"), null, "A copy is still there.");
      await untilFiles(root, 1);
      assert.ok(await desktop.readSaved("agent-1", null, OTHER_SERVER), "The other server lost its copy.");
      await desktop.stop();
      return { filesOfOtherServers: 1 };
    }),
  );

  await check("cache: the end of access deletes the copies", () =>
    withProfile(async (root) => {
      const desktop = await openDesktop(root, testCipher());
      await desktop.readLive("agent-1");
      await untilFiles(root, 1);
      desktop.host.emit("error", SERVER, "session_revoked", "Access ended.");
      assert.equal(await desktop.readSaved("agent-1"), null, "A copy is still there.");
      await untilFiles(root, 0);
      await desktop.stop();
      return { files: 0 };
    }),
  );

  await check("cache: a read that ends after a delete saves nothing", () =>
    withProfile(async (root) => {
      const outcomes: Record<string, null> = {};
      const deletes: Record<string, (desktop: Awaited<ReturnType<typeof openDesktop>>) => Promise<unknown>> = {
        signOut: ({ manager }) => ran(manager.disconnectRemoteSessions()),
        accessEnded: async ({ host }) => host.emit("error", SERVER, "session_revoked", "Access ended."),
        messageDelete: ({ manager }) => deleteMessage(manager),
        agentDelete: ({ manager }) =>
          ran(manager.request(SERVER, TEAM_API_ROUTES.agent.one("agent-1"), () => undefined, { method: "DELETE" })),
      };
      for (const [name, remove] of Object.entries(deletes)) {
        const desktop = await openDesktop(root, testCipher());
        const release = Promise.withResolvers<void>();
        desktop.host.held = release.promise;
        const late = desktop.readLive("agent-1");
        await delay(desktop.host.delayMs * 2);
        // The read has its answer on the way. Only the read stays held: the delete must reach the host.
        desktop.host.held = null;
        await remove(desktop);
        release.resolve();
        assert.equal((await late).messages.length, 2);
        assert.equal(await desktop.readSaved("agent-1"), null, `${name}: the late read came back.`);
        await desktop.stop();
        assert.deepEqual(await savedFiles(root), [], `${name}: the late read is on the disk.`);
        outcomes[name] = null;
      }
      return outcomes;
    }),
  );

  await check("cache: a read after a delete does not join a read from before it", () =>
    withProfile(async (root) => {
      const desktop = await openDesktop(root, testCipher());
      const release = Promise.withResolvers<void>();
      desktop.host.held = release.promise;
      const old = desktop.readLive("agent-1");
      await delay(desktop.host.delayMs * 2);
      desktop.host.held = null;
      desktop.host.changedChats.set("agent-1", { text: "The message is gone.", revision: 8 });
      await deleteMessage(desktop.manager);
      // The first read is still out.
      const fresh = desktop.readLive("agent-1");
      await delay(1);
      release.resolve();
      assert.equal((await old).messages.at(-1)?.text, SECRET_TEXT);
      assert.equal((await fresh).messages.at(-1)?.text, "The message is gone.", "The read joined the old one.");
      assert.equal((await desktop.readSaved("agent-1"))?.messages.at(-1)?.text, "The message is gone.");
      await desktop.stop();
      return { chatReads: desktop.host.paths.filter(isChatRead).length };
    }),
  );

  await check("cache: a read that starts while the sessions close saves nothing", () =>
    withProfile(async (root) => {
      const desktop = await openDesktop(root, testCipher());
      let late: Promise<unknown> = Promise.resolve();
      // The sign-out disconnects the host after the first clear. The host answers one more read there.
      desktop.host.onDisconnect = async () => {
        late = desktop.readLive("agent-1");
        await late;
      };
      await ran(desktop.manager.disconnectRemoteSessions());
      await late;
      assert.equal(await desktop.readSaved("agent-1"), null, "The late read is saved for the next account.");
      await desktop.stop();
      assert.deepEqual(await savedFiles(root), []);
      return { files: 0 };
    }),
  );

  await check("cache: a chat that the host does not have any more loses its copy", () =>
    withProfile(async (root) => {
      const desktop = await openDesktop(root, testCipher());
      const outcomes: Record<string, string> = {};
      const refusals = {
        "403": { status: 403, message: "Not for this person." },
        "404": { status: 404, message: "Not found." },
        "thread not found": { status: 500, message: sourceText("error.backend.threadNotFound") },
        "500": { status: 500, message: "The host failed." },
        "503": { status: 503, message: "The host is away." },
      };
      for (const [name, refusal] of Object.entries(refusals)) {
        await desktop.readLive("agent-1");
        await desktop.readThread("task-1");
        await untilFiles(root, 2);
        desktop.host.refusal = refusal;
        const thread = await desktop.readThread("task-1").catch(() => "failed");
        const chat = await desktop.readLive("agent-1").catch(() => "failed");
        assert.deepEqual([thread, chat], ["failed", "failed"]);
        desktop.host.refusal = null;
        const kept = [await desktop.readSaved("agent-1"), await desktop.readSaved("agent-1", "task-1")].map(Boolean);
        const gone = refusal.status < 500 || name === "thread not found";
        assert.deepEqual(kept, [!gone, !gone], `${name}: the copies are ${gone ? "still there" : "gone"}.`);
        await untilFiles(root, gone ? 0 : 2);
        outcomes[name] = gone ? "deleted" : "kept";
      }
      await desktop.stop();
      return outcomes;
    }),
  );

  await check("cache: an event of a side thread changes its copy, and a thread that is gone loses it", () =>
    withProfile(async (root) => {
      const cipher = testCipher();
      const desktop = await openDesktop(root, cipher);
      for (const id of ["task-1", "task-2"]) await desktop.readThread(id);
      const changed = (taskId: string) => {
        const { references: _, pageInfo: __, ...snapshot } = hostPage("agent-1", "A shorter thread.", 8);
        desktop.host.emit("event", SERVER, { type: "agent-task-conversation", taskId, snapshot });
      };
      const listed = (ids: string[]) =>
        desktop.host.emit("event", SERVER, {
          type: "agent-tasks-changed",
          snapshot: { agentId: "agent-1", tasks: ids.map(sideThread), limit: 3 },
        });
      changed("task-1");
      changed("task-never-opened");
      await until(
        async () => (await desktop.readSaved("agent-1", "task-1"))?.messages.at(-1)?.text === "A shorter thread.",
        "The copy keeps the deleted message.",
      );
      assert.equal(await desktop.readSaved("agent-1", "task-never-opened"), null, "An event made a new copy.");

      // A list that is full does not name each thread, so a thread that it misses can be there.
      listed(Array.from({ length: INPUT_LIMITS.agentTasks }, (_, index) => `other-${index}`));
      await delay(100);
      assert.ok(await desktop.readSaved("agent-1", "task-2"), "A full list deleted a copy.");
      listed(["task-1"]);
      await until(
        async () => (await desktop.readSaved("agent-1", "task-2")) === null,
        "The copy of a thread that is gone is still there.",
      );
      await untilFiles(root, 1);
      await desktop.stop();
      const next = await openDesktop(root, cipher);
      const saved = await next.readSaved("agent-1", "task-1");
      assert.equal(saved?.messages.at(-1)?.text, "A shorter thread.", "The disk keeps the deleted message.");
      await next.stop();
      return { files: 1 };
    }),
  );

  await check("cache: an agent that is gone loses its copy, also while its file is read", () =>
    withProfile(async (root) => {
      const cipher = testCipher();
      const first = await openDesktop(root, cipher);
      for (const id of ["agent-1", "agent-2"]) await first.readLive(id);
      await first.stop();
      const second = await openDesktop(root, cipher);
      const early = second.readSaved("agent-1");
      const agents = [agentSummary("agent-2")];
      second.host.emit("event", SERVER, { type: "agents-changed", agents });
      await early;
      assert.equal(await second.readSaved("agent-1"), null, "The read put the copy back.");
      await untilFiles(root, 1);
      assert.equal(await second.readSaved("agent-1"), null);
      assert.ok(await second.readSaved("agent-2"));
      await second.stop();
      return { files: 1 };
    }),
  );

  await check("cache: a chat that changes with no window on it is read again", () =>
    withProfile(async (root) => {
      const desktop = await openDesktop(root, testCipher());
      for (const id of ["agent-1", "agent-2", "agent-3"]) await desktop.readLive(id);
      desktop.host.emit("connected", SERVER);
      await until(async () => probes(desktop.host).length === 3, "The first comparison did not end.");
      desktop.host.paths.length = 0;
      desktop.host.mostOut = 0;
      // A busy agent: many changes, one after the other.
      for (let revision = 8; revision < 28; revision += 1) {
        for (const id of ["agent-1", "agent-2", "agent-never-opened"]) {
          desktop.host.changedChats.set(id, { text: `Text ${revision}`, revision });
          desktop.host.emit("event", SERVER, { type: "conversation-invalidated", agentId: id, revision });
        }
        await delay(2);
      }
      const stale = await timed(() => desktop.readSaved("agent-1"));
      assert.equal(stale.value?.messages.at(-1)?.text, SECRET_TEXT, "An old copy must show at once.");
      assert.ok(stale.ms < SAVED_READ_LIMIT_MS);
      for (const id of ["agent-1", "agent-2"])
        await until(
          async () => (await desktop.readSaved(id))?.messages.at(-1)?.text === "Text 27",
          "The copy keeps the old messages.",
        );
      await delay(FRESHNESS.maxSettleMs);
      const reads = desktop.host.paths.filter(isChatRead);
      assert.ok(reads.length <= 4, `20 changes of 2 chats made ${reads.length} reads.`);
      assert.ok(!reads.some((path) => path.includes("agent-never-opened")), "A chat with no copy was read.");
      assert.equal(desktop.host.mostOut, 1, `The reads were not one at a time: ${desktop.host.paths.join(" ")}`);
      await desktop.stop();
      return { changes: 40, reads: reads.length, mostOut: desktop.host.mostOut };
    }),
  );

  await check("cache: a chat that changed while the app was away is read after the connection", () =>
    withProfile(async (root) => {
      const cipher = testCipher();
      const first = await openDesktop(root, cipher);
      for (let index = 0; index < 8; index += 1) await first.readLive(`agent-${index}`);
      await first.stop();

      const second = await openDesktop(root, cipher);
      second.host.agents = Array.from({ length: 8 }, (_, index) => `agent-${index}`);
      second.host.changedChats.set("agent-3", { text: "Changed on the phone.", revision: 9 });
      await delay(FRESHNESS.connectMs * 3);
      assert.equal(second.host.paths.filter(isChatRead).length, 0, "A read went out with no connection.");
      second.host.emit("connected", SERVER);
      // A link that drops: the copies that are left wait for the next connection.
      await until(async () => probes(second.host).length === 2, "The comparison did not start.");
      second.host.emit("disconnected", SERVER, true);
      await delay(second.host.delayMs + FRESHNESS.pauseMs * 10);
      assert.ok(probes(second.host).length <= 3, "The comparison went on with no connection.");
      second.host.emit("connected", SERVER);
      await until(
        async () => (await second.readSaved("agent-3"))?.messages.at(-1)?.text === "Changed on the phone.",
        "The copy keeps the deleted message.",
      );
      await until(async () => new Set(probes(second.host)).size === 8, "The comparison did not reach each copy.");
      await delay(FRESHNESS.pauseMs * 10);
      const full = second.host.paths.filter((path) => isChatRead(path) && !probes(second.host).includes(path));
      assert.deepEqual(
        full.map((path) => path.split("?")[0]),
        [TEAM_API_ROUTES.agent.conversationPage("agent-3")],
        "A chat with no change was read.",
      );
      await second.stop();
      return { copies: 8, smallReads: probes(second.host).length, fullReads: full.length };
    }),
  );

  await check("cache: 60 chats of each server stay, and the oldest go first", () =>
    withProfile(async (root) => {
      const desktop = await openDesktop(root, testCipher());
      desktop.host.delayMs = 0;
      for (let index = 0; index < 65; index += 1) await desktop.readLive(`agent-${index}`);
      assert.equal(await desktop.readSaved("agent-0"), null);
      assert.ok(await desktop.readSaved("agent-64"));
      await desktop.stop();
      const files = await savedFiles(root);
      assert.equal(files.length, 60);
      return { files: files.length };
    }),
  );
}

// ---------------------------------------------------------------------------------------------------
// The gate, through the real client.
// ---------------------------------------------------------------------------------------------------

/** Each request takes this long alone. Requests share one link, as they share one data channel. */
const LINK_MS = 15;

function openClient(gate: InstanceType<typeof RemoteReadGate>) {
  const startedAt = performance.now();
  const sends: { path: string; at: number; repliesAtSend: number }[] = [];
  const firstSend = Promise.withResolvers<void>();
  let replies = 0;
  const now = () => Math.round(performance.now() - startedAt);
  let link: Promise<void> = Promise.resolve();
  const never = new Set<string>();
  const client = new RemoteServerClient({
    // Null: the client then assumes the protocol, so each request here is a request of the check.
    appVersion: null,
    servers: {
      require: (id) => ({
        id,
        name: id,
        role: "member",
        transport: "webrtc-v2",
        apiUrl: `webrtc://${id}`,
        fingerprint: "",
        username: "owner",
        encryptedToken: "",
        remoteDesktopAvailable: false,
      }),
      token: () => "",
    },
    connections: {
      compatibilityFor: () => null,
      issueFor: () => null,
      setCompatibility: () => undefined,
      clearStaleIssue: () => undefined,
      reportError: () => undefined,
    },
    transport: {
      request: (_hostId, path) =>
        Effect.promise(async () => {
          sends.push({ path, at: now(), repliesAtSend: replies });
          firstSend.resolve();
          if (never.has(path)) await new Promise(() => undefined);
          const turn = link.then(() => delay(LINK_MS));
          link = turn;
          await turn;
          replies += 1;
          return {};
        }),
      requestResponse: unused,
    },
    readGate: gate,
  });
  const call = (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
    const request = client.request(SERVER, path, (value: unknown) => value, {
      method,
      ...(body === undefined ? {} : { body }),
    });
    // A client that puts its writes behind the chat reads too.
    const held = broken === "hold-writes" && remoteReadPriority(path, method, body) === "other";
    return ran(held ? gate.run(SERVER, "background", request) : request);
  };
  return { call, sends, now, never, firstSend: firstSend.promise };
}

function testGate(): InstanceType<typeof RemoteReadGate> {
  if (broken === "no-gate") return new RemoteReadGate({ chatHoldMs: 0, concurrency: 1_000, slotMs: 0, maxHoldMs: 0 });
  if (broken === "no-cap")
    return new RemoteReadGate({ chatHoldMs: 3_600_000, concurrency: 6, slotMs: 3_600_000, maxHoldMs: 3_600_000 });
  return new RemoteReadGate();
}

const chatPath = `${TEAM_API_ROUTES.agent.conversationPage("agent-1")}?limit=50`;
const backgroundRead = (index: number) => TEAM_API_ROUTES.agent.memories(`agent-${index}`);

async function gateChecks(): Promise<void> {
  await check("gate: a chat read is not delayed by 60 background reads", async () => {
    const alone = await timed(() => openClient(testGate()).call(chatPath));
    const client = openClient(testGate());
    // The click starts the chat read, and the panels start their reads in the same moment.
    const chat = timed(() => client.call(chatPath));
    const background = Array.from({ length: 60 }, (_, index) => client.call(backgroundRead(index)));
    const { ms } = await chat;
    const sentBefore = client.sends.findIndex(({ path }) => path === chatPath);
    await Promise.all(background);
    assert.equal(sentBefore, 0);
    // 60 reads take 900 ms of the link. The margin is for a busy computer; the order above is the proof.
    assert.ok(ms < alone.ms + 300, `The chat read took ${ms} ms and ${alone.ms} ms alone.`);
    assert.equal(client.sends.length, 61);

    // 60 reads that wait already, then the click: only the reads that are out go before the chat.
    const busy = openClient(testGate());
    const queued = Array.from({ length: 60 }, (_, index) => busy.call(backgroundRead(index)));
    await busy.firstSend;
    const late = await timed(() => busy.call(chatPath));
    const ahead = busy.sends.findIndex(({ path }) => path === chatPath);
    await Promise.all(queued);
    assert.ok(ahead <= REMOTE_READ_GATE_LIMITS.concurrency, `${ahead} reads went before the chat read.`);
    return { aloneMs: alone.ms, withQueueMs: ms, behindBusyLinkMs: late.ms, readsAhead: ahead };
  });

  await check("gate: the chat page arrives before model discovery uses the link", async () => {
    const results = [];
    for (const speed of [AGENT_SPEED_ROUTES.models, AGENT_FAST_MODE_ROUTES.models]) {
      const client = openClient(testGate());
      const models = TEAM_API_ROUTES.agents.models;
      const posts = [speed, MODEL_VISIBILITY_ROUTES.listing, MODEL_STEERING_ROUTES.list];
      // Two windows ask for the picker first. The click follows in the same turn.
      const discover = () => [client.call(models), ...posts.map((path) => client.call(path, {}))];
      const requests = [...discover(), ...discover(), client.call(chatPath)];
      await Promise.all(requests);
      const beforeReply = client.sends.filter((send) => send.repliesAtSend === 0).map((send) => send.path);
      assert.deepEqual(beforeReply, [chatPath]);
      const afterPage = client.sends.slice(1).map((send) => send.path);
      assert.deepEqual(afterPage.toSorted(), [models, ...posts].toSorted());
      results.push({ beforeReply, afterPage });
    }
    return results;
  });

  await check("gate: a side-thread read goes first too", async () => {
    const client = openClient(testGate());
    const background = Array.from({ length: 20 }, (_, index) => client.call(backgroundRead(index)));
    const thread = client.call(AGENT_TASKS_ROUTES.read, { agentId: "agent-1", taskId: "task-1" });
    const more = Array.from({ length: 20 }, (_, index) => client.call(backgroundRead(index + 20)));
    await thread;
    const place = client.sends.findIndex(({ path }) => path === AGENT_TASKS_ROUTES.read);
    await Promise.all([...background, ...more]);
    assert.ok(place <= REMOTE_READ_GATE_LIMITS.concurrency);
    return { place };
  });

  await check("gate: writes and sends are never held", async () => {
    const client = openClient(testGate());
    client.never.add(chatPath);
    void client.call(chatPath);
    void Array.from({ length: 20 }, (_, index) => client.call(backgroundRead(index)));
    const writes: [string, unknown, string?][] = [
      [TEAM_API_ROUTES.agent.messages("agent-1"), { text: "Hi" }],
      [MODEL_VISIBILITY_ROUTES.update, { provider: "fixture", shown: [] }],
      [AGENT_TASKS_ROUTES.start, { agentId: "agent-1", text: "Start" }],
      [AGENT_TASKS_ROUTES.stop, { agentId: "agent-1", taskId: "task-1" }],
      [TEAM_API_ROUTES.agent.conversationRead("agent-1"), { throughMessageId: "m1" }],
      [TEAM_API_ROUTES.agent.one("agent-1"), undefined, "DELETE"],
      [TEAM_API_ROUTES.agents.all, undefined],
      // The queue row of the open chat.
      [TEAM_API_ROUTES.agent.queue("agent-1"), undefined],
      ["/v1/route-that-no-list-names", {}],
    ];
    const askedAt = client.now();
    await Promise.all(writes.map(([path, body, method]) => client.call(path, body, method)));
    const sent = client.sends.filter(({ path }) => writes.some(([write]) => write === path));
    const slowest = Math.max(...sent.map(({ at }) => at - askedAt));
    assert.equal(sent.length, writes.length);
    assert.ok(slowest < 50, `A write waited ${slowest} ms.`);
    for (const [path, body, method] of writes) assert.equal(remoteReadPriority(path, method, body), "other", path);
    return { writes: writes.length, slowestStartMs: slowest };
  });

  await check("gate: a chat read that never ends does not starve the background reads", async () => {
    const client = openClient(testGate());
    client.never.add(chatPath);
    void client.call(chatPath);
    const askedAt = client.now();
    const background = await Promise.race([
      Promise.all(Array.from({ length: 12 }, (_, index) => client.call(backgroundRead(index)))),
      delay(REMOTE_READ_GATE_LIMITS.maxHoldMs + 2_000).then(() => null),
    ]);
    assert.ok(background, "The background reads never ended.");
    const first = Math.min(...client.sends.filter(({ path }) => path !== chatPath).map(({ at }) => at - askedAt));
    assert.ok(first >= REMOTE_READ_GATE_LIMITS.chatHoldMs - 50, `A read went after ${first} ms.`);
    assert.ok(first < REMOTE_READ_GATE_LIMITS.chatHoldMs + 500, `The first read waited ${first} ms.`);
    return { firstReadAfterMs: first, capMs: REMOTE_READ_GATE_LIMITS.chatHoldMs };
  });

  await check("gate: identical background reads that wait are one request", async () => {
    const client = openClient(testGate());
    const chat = client.call(chatPath);
    const same = Array.from({ length: 10 }, () => client.call(backgroundRead(1)));
    await Promise.all([chat, ...same]);
    const sent = client.sends.filter(({ path }) => path === backgroundRead(1)).length;
    assert.equal(sent, 1);
    return { asked: same.length, sent };
  });

  await check("gate: at most 6 background reads are out for one server", async () => {
    const client = openClient(testGate());
    for (let index = 0; index < 20; index += 1) client.never.add(backgroundRead(index));
    void Array.from({ length: 20 }, (_, index) => client.call(backgroundRead(index)));
    await delay(200);
    assert.equal(client.sends.length, REMOTE_READ_GATE_LIMITS.concurrency);
    return { out: client.sends.length };
  });
}

// ---------------------------------------------------------------------------------------------------
// The screen, through the real renderer.
// ---------------------------------------------------------------------------------------------------

async function openFixture(): Promise<{ browser: Browser; open: (query?: string, opener?: Page) => Promise<Page> }> {
  const result = await build({
    configFile: false,
    logLevel: "error",
    publicDir: false,
    plugins: [solid({ performanceTracks: false }), tailwindcss({ optimize: false }), tailwindPropertyFallbackRemoval()],
    resolve: { dedupe: ["solid-js", "@solidjs/web"] },
    build: {
      write: false,
      minify: false,
      target: "esnext",
      cssCodeSplit: false,
      rollupOptions: { input: resolve(import.meta.dirname, "saved-chats-fixture.tsx") },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => ("output" in item ? item.output : []));
  const files = new Map(outputs.map((item) => [item.fileName, item]));
  const entry = outputs.find((item) => item.type === "chunk" && item.isEntry);
  const css = outputs.find((item) => item.fileName.endsWith(".css"));
  assert.ok(entry && css, "The fixture needs an entry point and stylesheet.");
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROME_PATH ??
      (process.platform === "darwin" && !process.env.CI
        ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        : chromium.executablePath()),
  });
  const serve = (context: BrowserContext) =>
    context.route("http://fixture.local/**", (route) => {
      const path = new URL(route.request().url()).pathname.slice(1);
      if (path === "")
        return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/${css.fileName}"></head><body><script type="module" src="/${entry.fileName}"></script></body></html>`,
        });
      const file = files.get(path);
      if (!file) return route.fulfill({ status: 404 });
      if (file.type === "chunk") return route.fulfill({ contentType: "text/javascript", body: file.code });
      return route.fulfill({
        ...(file.fileName.endsWith(".css") ? { contentType: "text/css" } : {}),
        body: typeof file.source === "string" ? file.source : Buffer.from(file.source),
      });
    });
  return {
    browser,
    // Each page has its own saved workspace. With an opener it has the one of that page, as a restarted app has.
    open: async (query = "", opener) => {
      const context = opener?.context() ?? (await browser.newContext({ viewport: { width: 1280, height: 800 } }));
      if (!opener) await serve(context);
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const copies = broken === "no-saved-ui" ? "no-copy&" : "";
      await page.goto(`http://fixture.local/?${copies}${query}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      return page;
    },
  };
}

const line = (page: Page, index: number) => page.getByText(`Line ${index} of the fixture chat.`).first();
const agentRow = (page: Page) => page.getByRole("button", { name: /Three useful sources/u }).first();

interface OpenTiming {
  firstContentMs: number | null;
  firstTargetMs: number | null;
  firstAnchorMs: number | null;
  liveReleaseMs: number | null;
  releaseToAnchorMs: number | null;
  framesAtStart: number;
  settled: boolean;
}

/**
 * Sample after layout, as in server-chat-open-e2e. A virtual row can be mounted outside the pane.
 * Start at the click in the page, or at release for a live update. Record only times and counts.
 */
async function timeOpening(page: Page, phase: "cold" | "saved" | "update"): Promise<OpenTiming> {
  const timing = await page.evaluateHandle((phase) => {
    const result: OpenTiming = {
      firstContentMs: null,
      firstTargetMs: null,
      firstAnchorMs: null,
      liveReleaseMs: null,
      releaseToAnchorMs: null,
      framesAtStart: 0,
      settled: false,
    };
    const start = () => {
      const started = performance.now();
      const elapsed = () => Math.round((performance.now() - started) * 10) / 10;
      const release = () => {
        result.liveReleaseMs = elapsed();
        window.savedChats.release("live");
      };
      if (phase === "update") release();
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;left:-10px;top:-10px;width:1px;height:1px;pointer-events:none";
      document.body.append(probe);
      let anchored = false;
      const observer = new ResizeObserver(() => {
        const pane = document.querySelector(".conversation-scroll");
        if (!pane) return;
        const view = pane.getBoundingClientRect();
        const visible = (row: Element | null, whole = false) => {
          if (!row) return false;
          const box = row.getBoundingClientRect();
          if (!box.height || !box.width) return false;
          if (whole) return box.top >= view.top && box.bottom <= view.bottom;
          return box.bottom > view.top && box.top < view.bottom;
        };
        const message = (index: number) => pane.querySelector(`[data-chat-search-message="message-${index}"]`);
        const target = message(phase === "saved" ? 29 : 31);
        const now = elapsed();
        if (result.firstContentMs === null) {
          const content =
            phase === "update"
              ? [message(30), target]
              : [...pane.querySelectorAll('[data-chat-search-message^="message-"]')];
          if (content.some((row) => visible(row) && row?.textContent?.includes("of the fixture chat.")))
            result.firstContentMs = now;
        }
        if (visible(message(0))) result.framesAtStart += 1;
        const targetInView = visible(target, true) && target?.textContent?.includes("of the fixture chat.") === true;
        if (targetInView) result.firstTargetMs ??= now;
        const atAnchor = targetInView && (phase === "saved" || visible(pane.querySelector(".unread-messages-divider")));
        if (atAnchor && result.firstAnchorMs === null) {
          result.firstAnchorMs = now;
          if (result.liveReleaseMs !== null)
            result.releaseToAnchorMs = Math.round((now - result.liveReleaseMs) * 10) / 10;
        }
        // Check a second paint so a transient jump cannot pass.
        result.settled = anchored && atAnchor;
        anchored = atAnchor;
        if (result.settled) {
          observer.disconnect();
          probe.remove();
        }
      });
      observer.observe(probe);
      const tick = () => {
        if (!probe.isConnected) return;
        if (phase === "cold" && result.liveReleaseMs === null && window.savedChats.liveReads() > 0) release();
        probe.style.width = probe.style.width === "1px" ? "2px" : "1px";
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    if (phase === "update") start();
    else document.addEventListener("click", start, { capture: true, once: true });
    return result;
  }, phase);
  if (phase !== "update") await agentRow(page).click();
  await page
    .waitForFunction((result) => result.settled, timing, { timeout: 3_000 })
    .catch(async (error) => {
      throw new Error(`The ${phase} chat did not reach its anchor. ${JSON.stringify(await timing.jsonValue())}`, {
        cause: error,
      });
    });
  const result = await timing.jsonValue();
  await timing.dispose();
  assert.ok(result.firstContentMs !== null, "The selected chat had no visible text.");
  return result;
}

/** Shorter than a wait that a reader takes for an empty chat, and longer than the delay of the loading status. */
const BLANK_LIMIT_MS = 1_000;

interface ChatWatch {
  /** The longest time with no message, status, notice or empty state in the chat pane. */
  longestBlankMs: number;
  /** The longest time with no message box. */
  longestNoComposerMs: number;
}

/**
 * Samples each frame from now on: is there something to read in the chat pane, and a message box? It
 * measures boxes, so a row that is mounted out of view, or in a hidden pane, does not count.
 */
function watchChat(page: Page): Promise<JSHandle<ChatWatch>> {
  return page.evaluateHandle(() => {
    const result = { longestBlankMs: 0, longestNoComposerMs: 0 };
    const inView = (element: Element, view: DOMRect) => {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        return false;
      return box.bottom > view.top && box.top < view.bottom;
    };
    const whole = () => new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    const readable = () => {
      const pane = document.querySelector(".conversation-scroll")?.getBoundingClientRect();
      const inPane = pane && [...document.querySelectorAll("[data-chat-search-message], .agent-chat-empty")];
      if (pane && inPane?.some((element) => element.textContent?.trim() && inView(element, pane))) return true;
      return [...document.querySelectorAll(".conversation-history-status, .server-connection-notice")].some((element) =>
        inView(element, whole()),
      );
    };
    const composer = () =>
      [...document.querySelectorAll(".composer-wrap [role=textbox], .composer-wrap textarea")].some((element) =>
        inView(element, whole()),
      );
    let blankSince: number | null = null;
    let noComposerSince: number | null = null;
    const tick = () => {
      const now = performance.now();
      blankSince = readable() ? null : (blankSince ?? now);
      noComposerSince = composer() ? null : (noComposerSince ?? now);
      if (blankSince !== null) result.longestBlankMs = Math.max(result.longestBlankMs, Math.round(now - blankSince));
      if (noComposerSince !== null)
        result.longestNoComposerMs = Math.max(result.longestNoComposerMs, Math.round(now - noComposerSince));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return result;
  });
}

async function assertNeverBlank(watch: JSHandle<ChatWatch>): Promise<ChatWatch> {
  const result = await watch.jsonValue();
  assert.ok(
    result.longestBlankMs < BLANK_LIMIT_MS && result.longestNoComposerMs < BLANK_LIMIT_MS,
    `The chat pane was blank. ${JSON.stringify(result)}`,
  );
  return result;
}

const loadingStatus = (page: Page) =>
  page.getByRole("main", { name: "Chat", exact: true }).getByRole("status").filter({ hasText: "Loading Research" });
/** While a server connects, the message box names the server in place of the agent. */
const composerBox = (page: Page) => page.locator(".composer-wrap").getByRole("textbox").first();

async function uiChecks(): Promise<void> {
  const { browser, open } = await openFixture();
  /** One check on its own page. A check that fails leaves a picture. */
  const onPage = async <T>(query: string, name: string, run: (page: Page) => Promise<T>): Promise<T> => {
    const page = await open(query);
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    try {
      return await run(page);
    } catch (error) {
      if (!page.isClosed()) await shot(page, `failed-${name}`);
      if (pageErrors.length > 0) throw new Error(`Errors of the page: ${pageErrors.join("; ")}`, { cause: error });
      throw error;
    } finally {
      await page.context().close();
    }
  };
  const shot = (page: Page, name: string) =>
    page.screenshot({ path: join(OUT, `${broken ? `${broken}-` : ""}${name}.png`) });
  try {
    await check("ui: a chat without a copy opens at its first unread message", () =>
      onPage("no-copy", "cold", async (page) => {
        const cold = await timeOpening(page, "cold");
        await line(page, 31).waitFor();
        await shot(page, "cold");
        return cold;
      }),
    );

    await check("ui: the composer stays available while a chat without a copy loads", () =>
      onPage("no-copy", "cold-pending", async (page) => {
        await agentRow(page).click();
        const chat = page.getByRole("main", { name: "Chat", exact: true });
        const status = chat.getByRole("status").filter({ hasText: "Loading Research" });
        const composer = chat.getByRole("textbox", { name: "Message Research" });
        await status.waitFor();
        await composer.click({ trial: true });
        assert.equal(await line(page, 29).count(), 0, "A message appeared before the live page arrived.");
        await shot(page, "cold-pending");

        await page.evaluate(() => window.savedChats.release("live"));
        await line(page, 31).waitFor();
        await status.waitFor({ state: "hidden" });
        await composer.click({ trial: true });
        return { historyStatusShown: true, composerAvailable: true };
      }),
    );

    await check("ui: a saved chat shows while the live page loads", () =>
      onPage("", "live", async (page) => {
        const saved = await timeOpening(page, "saved");
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        await shot(page, "saved");
        assert.equal(await line(page, 31).count(), 0);
        assert.deepEqual(
          await page.evaluate(() => window.savedChats.readMarks()),
          [],
          "The saved chat marked a message.",
        );

        // Text that streams before the live page comes. The page must hold it one time, in order.
        await page.evaluate(() => {
          window.savedChats.stream("First piece,");
          window.savedChats.stream(" second piece. ");
          // The screen holds the last word of a stream until a space comes after it.
        });
        const row = await line(page, 28).elementHandle();
        assert.ok(row);
        const update = await timeOpening(page, "update");
        await line(page, 31).waitFor();
        await page.getByText("First piece, second piece.").waitFor();
        assert.ok(await row.evaluate((node) => node.isConnected), "The live page made new rows.");
        await page.waitForFunction(() => window.savedChats.readMarks().length > 0);
        await shot(page, "live");
        const marks = await page.evaluate(() => window.savedChats.readMarks());
        return { clickToShownMs: saved.firstAnchorMs, saved, update, marksAfterLivePage: marks };
      }),
    );

    await check("ui: reopening a saved chat still reaches the newest message while the host is slow", () =>
      onPage("", "reopened", async (page) => {
        const first = await timeOpening(page, "saved");
        await page
          .getByRole("button", { name: /I pulled together/u })
          .first()
          .click();
        await line(page, 29).waitFor({ state: "detached" });
        const reopened = await timeOpening(page, "saved");
        assert.deepEqual(await page.evaluate(() => window.savedChats.readMarks()), []);
        const update = await timeOpening(page, "update");
        await page.waitForFunction(() => window.savedChats.readMarks().length > 0);
        return { first, reopened, update };
      }),
    );

    await check("ui: a reader who scrolls up in a saved chat stays there when the live page arrives", () =>
      onPage("", "scrolled", async (page) => {
        await timeOpening(page, "saved");
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        await line(page, 29).hover();
        await page.mouse.wheel(0, -10_000);
        await page.waitForFunction(() => {
          const pane = document.querySelector(".conversation-scroll");
          return pane?.scrollTop === 0 && pane.querySelector('[data-chat-search-message="message-0"]');
        });
        await page.evaluate(() => window.savedChats.release("live"));
        await page.waitForFunction(() => window.savedChats.readMarks().length > 0);
        await page.evaluate(
          () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
        const atStart = await line(page, 0).evaluate((row) => {
          const pane = row.closest(".conversation-scroll");
          if (!pane) return false;
          const box = row.getBoundingClientRect();
          const view = pane.getBoundingClientRect();
          return box.bottom > view.top && box.top < view.bottom;
        });
        assert.ok(atStart, "The live page moved the reader to the unread message.");
        return { stayedAtStart: true };
      }),
    );

    await check("ui: a saved chat shows after a restart while the server is offline", () =>
      onPage("", "offline", async (before) => {
        await agentRow(before).click();
        await line(before, 29).waitFor();
        // The next start opens on the chat that was open before, so no click is necessary.
        const page = await open("state=offline", before);
        await before.close();
        await line(page, 29).waitFor();
        await shot(page, "offline");
        assert.equal(await page.evaluate(() => window.savedChats.liveReads()), 0);
        await page.evaluate(() => {
          window.savedChats.connect("online");
          window.savedChats.release("live");
        });
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        await page.evaluate(() => window.savedChats.release("live"));
        await line(page, 31).waitFor();
        return { shown: true };
      }),
    );

    await check("ui: a chat without a copy shows its state after a restart, while the workspace loads", () =>
      onPage("no-copy", "restart-cold", async (before) => {
        await agentRow(before).click();
        await before.waitForFunction(() => window.savedChats.liveReads() > 0);
        await before.evaluate(() => window.savedChats.release("live"));
        await line(before, 31).waitFor();
        // The saved sidebar shows at once. The host then takes seconds to answer the first reads.
        const page = await open("no-copy&hold-workspace", before);
        await before.close();
        // The saved rows have no preview text.
        await page
          .getByRole("button", { name: /Research/u })
          .first()
          .waitFor();
        const watch = await watchChat(page);
        try {
          await loadingStatus(page).waitFor({ timeout: 3_000 });
          await composerBox(page).click({ trial: true, timeout: 3_000 });
        } finally {
          await shot(page, "restart-cold");
        }
        // The chat page is asked for after the agents only: a read of an agent that the host does not
        // know any more would create it again. So this wait comes after the first one.
        assert.equal(await page.evaluate(() => window.savedChats.liveReads()), 0);
        await page.evaluate(() => window.savedChats.loadWorkspace());
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        assert.ok(await loadingStatus(page).isVisible(), "The status went away before the page came.");
        await page.evaluate(() => window.savedChats.release("live"));
        await line(page, 31).waitFor();
        await loadingStatus(page).waitFor({ state: "hidden" });
        return assertNeverBlank(watch);
      }),
    );

    await check("ui: a chat without a copy shows the failure and Retry when its server is unreachable", () =>
      onPage("no-copy", "unreachable", async (before) => {
        await agentRow(before).click();
        await before.waitForFunction(() => window.savedChats.liveReads() > 0);
        await before.evaluate(() => window.savedChats.release("live"));
        await line(before, 31).waitFor();
        const page = await open("no-copy&state=offline&unreachable", before);
        await before.close();
        const watch = await watchChat(page);
        try {
          await page.getByText("The computer is offline.").waitFor({ timeout: 3_000 });
          await page
            .getByRole("button", { name: /Retry|Try again/u })
            .first()
            .click({ trial: true, timeout: 3_000 });
          await composerBox(page).click({ trial: true, timeout: 3_000 });
        } finally {
          await shot(page, "unreachable");
        }
        assert.equal(await loadingStatus(page).count(), 0, "The chat says that it loads, and nothing loads.");
        return { ...(await watch.jsonValue()), retryShown: true };
      }),
    );

    await check("ui: a chat without a copy shows its state while the server reconnects", () =>
      onPage("no-copy", "reconnect-cold", async (page) => {
        await agentRow(page).waitFor();
        await page.evaluate(() => window.savedChats.connect("connecting"));
        await agentRow(page).click();
        const watch = await watchChat(page);
        try {
          await loadingStatus(page).waitFor({ timeout: 3_000 });
          await composerBox(page).click({ trial: true, timeout: 3_000 });
        } finally {
          await shot(page, "reconnect-cold");
        }
        await page.evaluate(() => window.savedChats.connect("online"));
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        await page.evaluate(() => window.savedChats.release("live"));
        await line(page, 31).waitFor();
        return assertNeverBlank(watch);
      }),
    );

    await check("ui: fast switches between chats never leave a blank chat, and a late page stays in its chat", () =>
      onPage("no-copy", "switches", async (page) => {
        const chief = page.getByRole("button", { name: /I pulled together/u }).first();
        await agentRow(page).waitFor();
        const watch = await watchChat(page);
        for (let turn = 0; turn < 4; turn += 1) {
          await agentRow(page).click();
          await chief.click();
        }
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        // The held pages of the chat that the reader left come now.
        await page.evaluate(() => window.savedChats.release("live"));
        await page.evaluate(
          () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        );
        const inChat = page.locator(".conversation-scroll").getByText("of the fixture chat.");
        assert.equal(await inChat.count(), 0, "A late page came into another chat.");
        await agentRow(page).click();
        await line(page, 31).waitFor();
        await page.evaluate(() => window.savedChats.release("live"));
        return assertNeverBlank(watch);
      }),
    );

    await check("ui: a search result that is gone does not stop the load of its chat", () =>
      onPage("no-copy&jump-fails", "jump-fails", async (page) => {
        await agentRow(page).waitFor();
        await page
          .getByRole("button", { name: /^Search/u })
          .first()
          .click();
        await page.getByRole("dialog").getByRole("combobox").fill("fixture chat");
        await page
          .getByRole("dialog")
          .getByRole("option", { name: /Line 3 of/u })
          .first()
          .click();
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        const watch = await watchChat(page);
        await page.evaluate(() => window.savedChats.release("live"));
        // A read that starts after the failed jump waits for its own answer.
        await page.waitForTimeout(300);
        await page.evaluate(() => window.savedChats.release("live"));
        try {
          await line(page, 31).waitFor({ timeout: 3_000 });
        } finally {
          await shot(page, "jump-fails");
        }
        return assertNeverBlank(watch);
      }),
    );

    await check("ui: a saved chat stays when the live read fails", () =>
      onPage("", "error", async (page) => {
        await agentRow(page).click();
        await line(page, 29).waitFor();
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        await page.evaluate(() => window.savedChats.release("error"));
        const retry = page.getByRole("button", { name: /Retry|Try again/u }).first();
        await retry.waitFor();
        await shot(page, "failed");
        assert.ok(await line(page, 29).isVisible(), "The saved chat went away.");
        assert.deepEqual(await page.evaluate(() => window.savedChats.readMarks()), []);
        return { shown: true };
      }),
    );

    await check("ui: a chat that is gone on the host leaves the screen", () =>
      onPage("", "gone", async (page) => {
        await agentRow(page).click();
        await line(page, 29).waitFor();
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        await page.evaluate(() => {
          window.savedChats.dropCopy();
          window.savedChats.release("error");
        });
        await line(page, 29).waitFor({ state: "detached" });
        await shot(page, "gone");
        return { shown: false };
      }),
    );

    await check("ui: a saved chat shows for an agent that works", () =>
      onPage("", "working", async (page) => {
        await agentRow(page).waitFor();
        // The agent writes before the click, and goes on after it.
        await page.evaluate(() => window.savedChats.stream("First piece,"));
        await agentRow(page).click();
        await line(page, 29).waitFor({ timeout: 3_000 });
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        await page.evaluate(() => window.savedChats.stream(" second piece. "));
        await shot(page, "working");
        assert.equal(await line(page, 31).count(), 0, "The stream shows without the messages before it.");
        await page.evaluate(() => window.savedChats.release("live"));
        await page.getByText("First piece, second piece.").waitFor();
        const text = await line(page, 31).innerText();
        assert.equal(text.split("piece").length - 1, 2, `The streamed text is not there one time: ${text}`);
        return { shown: true };
      }),
    );

    await check("ui: a second click while an agent works shows no text two times", () =>
      onPage("", "second-click", async (page) => {
        await agentRow(page).click();
        await line(page, 29).waitFor();
        await page.evaluate(() => window.savedChats.stream("First piece,"));
        const readsBefore = await page.evaluate(() => window.savedChats.liveReads());
        // The read of this click has the first piece, which also waits behind the saved chat.
        await page
          .getByRole("button", { name: /Research/u })
          .last()
          .click();
        await page.waitForFunction((before) => window.savedChats.liveReads() > before, readsBefore);
        await page.evaluate(() => {
          window.savedChats.stream(" second piece. ");
          window.savedChats.release("live");
        });
        await page.getByText("second piece.").waitFor();
        const text = await line(page, 31).innerText();
        assert.equal(text.split("piece").length - 1, 2, `The streamed text is not there one time: ${text}`);
        return { shown: true };
      }),
    );

    await check("ui: a long stream behind a saved chat has a limit, and loses no text", () =>
      onPage("", "long-stream", async (page) => {
        await agentRow(page).click();
        await line(page, 29).waitFor();
        await page.waitForFunction(() => window.savedChats.liveReads() > 0);
        const readsBefore = await page.evaluate(() => {
          for (let index = 0; index < 2_100; index += 1) window.savedChats.stream(`w${index} `);
          window.savedChats.release("live");
          return window.savedChats.liveReads();
        });
        // The held text went over the limit, so the chat reads the page one more time.
        await page.waitForFunction((before) => window.savedChats.liveReads() > before, readsBefore);
        await page.evaluate(() => window.savedChats.release("live"));
        await page.getByText("w2099").first().waitFor();
        const words = (await page.getByText("w2099").first().innerText()).match(/w\d+/gu) ?? [];
        assert.deepEqual(
          words,
          Array.from({ length: 2_100 }, (_, index) => `w${index}`),
        );
        return { deltas: 2_100, reads: await page.evaluate(() => window.savedChats.liveReads()) };
      }),
    );
  } finally {
    await browser.close();
  }
}

/** Runs this script again with one part broken, and expects the named checks to fail. */
async function provedBreak(
  name: Break,
): Promise<{ break: Break; expected: string[]; failed: string[]; errors: string[] }> {
  const child = Bun.spawn([process.execPath, import.meta.path, `--break=${name}`], {
    stdout: "ignore",
    stderr: "ignore",
  });
  await child.exited;
  const report: { checks: Check[] } = JSON.parse(await readFile(join(OUT, `report-${name}.json`), "utf8"));
  const failed = report.checks.filter((item) => !item.passed);
  return {
    break: name,
    expected: BREAKS[name],
    failed: failed.map((item) => item.name),
    // The message of each expected failure, so the report shows that the check failed for its own reason.
    errors: failed.filter((item) => BREAKS[name].includes(item.name)).map((item) => item.error?.split("\n")[0] ?? ""),
  };
}

mkdirSync(OUT, { recursive: true });
const reportPath = join(OUT, broken ? `report-${broken}.json` : "report.json");
await rm(reportPath, { force: true });
const only = argument("only");
const wanted = (group: string) =>
  broken ? BREAKS[broken].some((name) => name.startsWith(`${group}:`)) : only === undefined || only === group;
if (wanted("cache")) await cacheChecks();
if (wanted("gate")) await gateChecks();
if (wanted("ui")) await uiChecks();

const proofs: Awaited<ReturnType<typeof provedBreak>>[] = [];
if (!broken) {
  for (const name of (process.argv.includes("--no-proof") ? [] : Object.keys(BREAKS)).filter(isBreak)) {
    if (only && !BREAKS[name].some((expected) => expected.startsWith(`${only}:`))) continue;
    const proof = await provedBreak(name);
    proofs.push(proof);
    logger.info(`proof ${name}: ${proof.failed.length} checks failed`);
  }
}
const unproved = proofs.filter(({ expected, failed }) => !expected.every((name) => failed.includes(name)));
const passed = checks.every((item) => item.passed) && unproved.length === 0;
writeFileSync(
  reportPath,
  `${JSON.stringify({ passed, broken, limits: REMOTE_READ_GATE_LIMITS, checks, proofs }, null, 2)}\n`,
);
logger.info(
  `${passed ? "PASS" : "FAIL"} ${checks.filter((item) => item.passed).length}/${checks.length} ${reportPath}`,
);
// Held requests and timers of the checks must not keep the process.
process.exit(passed ? 0 : 1);
