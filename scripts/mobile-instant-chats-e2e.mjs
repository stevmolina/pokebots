// Run with Bun. Only native storage and the host are simulated. No screen time is inferred.

import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const NAME = "mobile-instant-chats-e2e";
const OUT = resolve(import.meta.dirname, "../.openbot-build", NAME);
const profile = mkdtempSync(join("/tmp", `${NAME}-`));
const SAMPLES = 21;
const SCOPE = "synthetic-account";
const SERVER = "synthetic-server";
const AGENT = "synthetic-agent";
const TOKEN_A = "synthetic-session-alpha";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const keychain = new Map();
let sqliteAvailable = false;
let selectedRows = 0;
let rejectInsert = false;
const uri = (path) => path.replace("file://", "");

class SealedData {
  bytes;
  constructor(bytes) {
    this.bytes = bytes;
  }
  static fromCombined(data) {
    return new SealedData(Buffer.from(data, "base64"));
  }
  async combined(encoding) {
    return encoding === "base64" ? this.bytes.toString("base64") : this.bytes;
  }
}
Bun.plugin({
  name: "phone-native-modules",
  setup(build) {
    build.module("expo", () => ({
      loader: "object",
      exports: { requireOptionalNativeModule: (name) => (name === "ExpoSQLite" && sqliteAvailable ? {} : null) },
    }));
    build.module("expo-secure-store", () => ({ loader: "object", exports: { getItemAsync: async () => null } }));
    build.module("react-native", () => ({
      loader: "object",
      exports: {
        Platform: { OS: "ios" },
        AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
      },
    }));
    build.module("@/shared/lib/locked-keychain", () => ({
      loader: "object",
      exports: {
        getItemAsync: async (key) => keychain.get(key) ?? null,
        setItemAsync: async (key, value) => void keychain.set(key, value),
        deleteItemAsync: async (key) => void keychain.delete(key),
      },
    }));
    build.module("expo-crypto", () => ({
      loader: "object",
      exports: {
        AESKeySize: { AES256: 256 },
        CryptoDigestAlgorithm: { SHA256: "SHA-256" },
        digestStringAsync: async (_algorithm, text) => createHash("sha256").update(text).digest("hex"),
        randomUUID,
        AESSealedData: SealedData,
        AESEncryptionKey: {
          generate: async () => {
            const bytes = randomBytes(32);
            return { material: bytes, bytes: async () => bytes, encoded: async () => bytes.toString("base64") };
          },
          import: async (text) => ({
            material: Buffer.from(text, "base64"),
            bytes: async () => Buffer.from(text, "base64"),
          }),
        },
        aesEncryptAsync: async (plain, key, options) => {
          const iv = randomBytes(12);
          const cipher = createCipheriv("aes-256-gcm", key.material, iv).setAAD(options.additionalData);
          const body = Buffer.concat([cipher.update(plain), cipher.final()]);
          return new SealedData(Buffer.concat([iv, cipher.getAuthTag(), body]));
        },
        aesDecryptAsync: async (sealed, key, options) => {
          const decipher = createDecipheriv("aes-256-gcm", key.material, sealed.bytes.subarray(0, 12))
            .setAAD(options.additionalData)
            .setAuthTag(sealed.bytes.subarray(12, 28));
          return Buffer.concat([decipher.update(sealed.bytes.subarray(28)), decipher.final()]);
        },
      },
    }));
    build.module("expo-sqlite", () => ({
      loader: "object",
      exports: {
        openDatabaseAsync: async (name, _options, directory) => {
          mkdirSync(uri(directory), { recursive: true });
          const db = new Database(join(uri(directory), name), { strict: true });
          return {
            closeAsync: async () => db.close(),
            execAsync: async (sql) => db.exec(sql),
            getFirstAsync: async (sql, ...args) => {
              if (sql.startsWith("SELECT sealed")) selectedRows++;
              return db.query(sql).get(...args);
            },
            runAsync: async (sql, ...args) => {
              if (rejectInsert && sql.startsWith("INSERT INTO chat_pages")) {
                rejectInsert = false;
                throw new Error("Synthetic storage failure");
              }
              return db.query(sql).run(...args);
            },
            withTransactionAsync: async (operation) => {
              db.exec("BEGIN");
              try {
                await operation();
                db.exec("COMMIT");
              } catch (error) {
                db.exec("ROLLBACK");
                throw error;
              }
            },
          };
        },
      },
    }));
    build.module("expo-file-system/legacy", () => ({
      loader: "object",
      exports: {
        cacheDirectory: `file://${profile}/`,
        documentDirectory: `file://${profile}/`,
        EncodingType: { Base64: "base64" },
        getInfoAsync: async (path) => ({ exists: exists(uri(path)) }),
        readAsStringAsync: async (path) => readFileSync(uri(path), "utf8"),
        writeAsStringAsync: async (path, text) => writeFileSync(uri(path), text),
        deleteAsync: async (path) => rmSync(uri(path), { recursive: true, force: true }),
        moveAsync: async ({ from, to }) => renameSync(uri(from), uri(to)),
        makeDirectoryAsync: async (path) => void mkdirSync(uri(path), { recursive: true }),
        readDirectoryAsync: async (path) => readdirSync(uri(path)),
      },
    }));
  },
});
function exists(path) {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

const { createWorkspaceCache, deleteWorkspaceCache, deleteWorkspaceCaches } = await import(
  "../apps/mobile/src/features/workspace/model/workspace-cache.ts"
);
const { MobileConversationStore } = await import("../apps/mobile/src/features/workspace/model/conversation-store.ts");
const { OutboxStore } = await import("../apps/mobile/src/features/chat/model/outbox-store.ts");
const { createOutboxFiles } = await import("../apps/mobile/src/features/chat/model/outbox-files.ts");
const { outboxChatMessage } = await import("../apps/mobile/src/features/chat/model/outbox.ts");
const { createLocalSessionId } = await import("../apps/mobile/src/features/chat/model/local-session.ts");
const measuredMs = {};
async function measure(name, run) {
  const values = [];
  for (let n = 0; n < SAMPLES; n++) {
    const start = performance.now();
    await run();
    values.push(performance.now() - start);
  }
  values.sort((a, b) => a - b);
  measuredMs[name] = { p50: values[Math.ceil(SAMPLES * 0.5) - 1], p95: values[Math.ceil(SAMPLES * 0.95) - 1] };
}
const page = {
  agentId: AGENT,
  threadId: "main",
  activeTurnId: null,
  revision: 1,
  messages: [
    { id: "message", author: "user", text: TOKEN_A, status: "completed", createdAt: new Date().toISOString() },
  ],
  pageInfo: { hasOlder: false, olderCursor: null },
  references: {},
};
const server = {
  agents: [],
  hidden: null,
  colors: null,
  sidebar: null,
  capabilities: null,
  drawer: null,
  channels: null,
  conversations: [page],
};
const target = () => ({
  kind: "task",
  agentId: AGENT,
  serverId: SERVER,
  taskId: null,
  localId: createLocalSessionId(randomUUID),
  reopen: false,
  expectedTurnId: null,
});
const image = {
  id: "dot",
  name: "dot.png",
  mimeType: "image/png",
  base64: PNG,
  size: Buffer.from(PNG, "base64").length,
};
const input = (text, files = []) => ({ text, files, replyToMessageId: null });
const storage = createOutboxFiles(SCOPE, "task-outbox");
const requests = [];
const accepted = new Set();
const lost = Object.assign(new Error("lost reply"), { reference: "http/503/remote_disconnected" });
function phone(disk = storage) {
  return new OutboxStore({
    storage: disk,
    randomId: randomUUID,
    describeError: String,
    async deliver(message, controls) {
      await controls.beforeStore(false);
      requests.push([message.text, message.target.taskId]);
      assert.ok(!accepted.has(message.clientMessageId));
      accepted.add(message.clientMessageId);
      if (message.text === "lost") throw lost;
      if (message.text === "photo") assert.equal(controls.files[0].base64, PNG);
      return { messageId: message.target.taskId ?? "assigned" };
    },
  });
}
function waitFor(store, predicate) {
  return new Promise((resolve, reject) => {
    const alarm = setTimeout(() => {
      unsubscribe();
      reject(new Error("outbox did not reach expected state"));
    }, 5000);
    const check = () => {
      if (!predicate(store.snapshot().messages)) return;
      clearTimeout(alarm);
      unsubscribe();
      resolve();
    };
    const unsubscribe = store.subscribe(check);
    check();
  });
}
try {
  const cache = createWorkspaceCache(SCOPE);
  assert.ok(await cache.write(SERVER, server));
  assert.equal(await createWorkspaceCache("other").read(SERVER), null);
  const folder = join(profile, "workspace-cache-v1", createHash("sha256").update(SCOPE).digest("hex"));
  const file = join(folder, readdirSync(folder)[0]);
  assert.ok(!readFileSync(file, "utf8").includes(TOKEN_A));
  const store = new MobileConversationStore(() => () => undefined);
  store.restore((await cache.read(SERVER)).conversations[0]);
  const delayed = Promise.withResolvers();
  const refreshing = store.loadLatest(
    AGENT,
    () => delayed.promise,
    () => true,
  );
  await measure("cachedLookup", () => assert.equal(store.get(AGENT).messages[0].text, TOKEN_A));
  delayed.resolve({ ...page, revision: 2, messages: [] });
  await refreshing;
  assert.equal(store.get(AGENT).messages.length, 0);
  await measure("encryptedRead", async () => assert.equal((await cache.read(SERVER)).conversations.length, 1));
  writeFileSync(file, "broken");
  assert.equal(await cache.read(SERVER), null);
  const task = {
    id: "session",
    agentId: AGENT,
    threadId: "thread",
    title: "Fixture",
    origin: "user",
    state: "running",
    activeTurnId: "turn",
    progress: null,
    error: null,
    hold: null,
    outcome: null,
    queuedMessages: [],
    createdAt: "2026-01-01",
    updatedAt: "2026-01-02",
    closedAt: null,
  };
  const copy = {
    savedAt: Date.now(),
    lists: [{ agentId: AGENT, tasks: [task], limit: 4 }],
    pages: [{ taskId: task.id, conversation: { ...page, threadId: task.threadId } }],
  };
  const many = Array.from({ length: 11 }, (_, i) => ({
    ...task,
    id: `session-${i}`,
    activeTurnId: i === 10 ? "turn" : null,
    state: i === 10 ? "running" : "closed",
  }));
  const oversized = {
    ...copy,
    lists: [{ ...copy.lists[0], tasks: many, limit: 11 }],
    pages: many.map((item, i) => ({
      taskId: item.id,
      conversation: i === 0 ? { ...page, messages: [{ ...page.messages[0], text: "x".repeat(1600000) }] } : page,
    })),
  };
  assert.ok(await cache.writeSessions(SERVER, oversized));
  const bounded = await cache.readSessions(SERVER);
  assert.equal(bounded.pages[0].taskId, "session-10");
  assert.ok(bounded.pages.length <= 8 && bounded.pages.length > 1);
  assert.ok(!bounded.pages.some((item) => item.taskId === "session-0"));
  assert.ok(await cache.write(SERVER, server));
  assert.equal((await cache.read(SERVER)).conversations.length, 1);
  assert.deepEqual(await cache.readSessions(SERVER), bounded);
  assert.ok(await cache.writeSessions(SERVER, copy));
  const reopened = createWorkspaceCache(SCOPE);
  assert.deepEqual(await reopened.readSessions(SERVER), copy);
  const { createChatQueryClient } = await import("../apps/mobile/scripts/chat-query-client.ts");
  const { readTaskList, readTaskPage } = await import(
    "../apps/mobile/src/features/workspace/model/session-requests.ts"
  );
  const {
    hydrateSessions,
    collectSessions,
    tasksToPrefetch,
    SESSION_PREFETCH_LIMIT,
    removeSessionMessage,
    restoreTaskPage,
    sessionSignature,
  } = await import("../apps/mobile/src/features/workspace/model/session-copy.ts");
  const plan = tasksToPrefetch(
    [{ ...copy.lists[0], tasks: [{ ...task, id: "hidden", purpose: "internal" }, ...many] }],
    SESSION_PREFETCH_LIMIT,
  );
  assert.equal(plan.length, 6);
  assert.equal(plan[0].id, "session-10");
  assert.ok(!plan.some((item) => item.id === "hidden"));
  const { queryKeys } = await import("../apps/mobile/src/features/workspace/model/query-keys.ts");
  const { sessionMarks } = await import("../apps/mobile/src/features/workspace/model/session-freshness.ts");
  const { client } = createChatQueryClient();
  const scope = ["synthetic", SCOPE, 1];
  const listKey = queryKeys.agentTasks(scope, SERVER, AGENT);
  const pageKey = queryKeys.agentTaskConversation(scope, SERVER, task.id);
  hydrateSessions(client, scope, SERVER, await reopened.readSessions(SERVER));
  assert.equal(sessionMarks.page(SERVER, task.id), "saved");
  assert.deepEqual(client.getQueryData(pageKey), copy.pages[0].conversation);
  const stale = Promise.withResolvers();
  const late = readTaskPage(client, scope, SERVER, AGENT, task.id, () => stale.promise);
  const empty = await readTaskList(client, scope, SERVER, AGENT, async () => ({ ...copy.lists[0], tasks: [] }));
  client.setQueryData(listKey, empty);
  stale.resolve(copy.pages[0].conversation);
  await assert.rejects(late, /Expired task page/);
  hydrateSessions(client, scope, SERVER, copy);
  assert.equal(client.getQueryData(pageKey), undefined);
  assert.equal(sessionMarks.page(SERVER, task.id), "gone");
  assert.ok(await cache.writeSessions(SERVER, collectSessions(client, scope, SERVER)));
  assert.deepEqual((await reopened.readSessions(SERVER)).pages, []);
  sessionMarks.forgetServer(SERVER);
  client.clear();
  hydrateSessions(client, scope, SERVER, copy);
  const unseen = Promise.withResolvers();
  const unseenPage = readTaskPage(client, scope, SERVER, AGENT, "not-on-list", () => unseen.promise);
  const refuse = async () => {
    throw Object.assign(new Error("denied"), { status: 403 });
  };
  await assert.rejects(readTaskList(client, scope, SERVER, AGENT, refuse), /denied/);
  hydrateSessions(client, scope, SERVER, copy);
  assert.equal(client.getQueryData(listKey), undefined);
  assert.equal(client.getQueryData(pageKey), undefined);
  unseen.resolve(copy.pages[0].conversation);
  await assert.rejects(unseenPage, /Expired task page/);
  assert.equal(sessionMarks.isListGone(SERVER, AGENT), true);
  sessionMarks.forgetServer(SERVER);
  const started = Promise.withResolvers();
  const lateList = readTaskList(client, scope, SERVER, AGENT, () => started.promise);
  client.setQueryData(listKey, { ...copy.lists[0] });
  started.resolve(empty);
  assert.deepEqual(await lateList, copy.lists[0]);
  hydrateSessions(client, scope, SERVER, copy);
  await assert.rejects(
    readTaskPage(client, scope, SERVER, AGENT, task.id, async () => {
      throw new Error("offline");
    }),
    /offline/,
  );
  assert.ok(client.getQueryData(pageKey));
  const signature = sessionSignature(collectSessions(client, scope, SERVER));
  const pendingPage = Promise.withResolvers();
  const outstanding = client
    .fetchQuery({ queryKey: pageKey, queryFn: () => pendingPage.promise, staleTime: 0 })
    .catch(() => undefined);
  await removeSessionMessage(client, scope, SERVER, task.id, page.messages[0].id);
  pendingPage.resolve(copy.pages[0].conversation);
  await outstanding;
  const cleaned = collectSessions(client, scope, SERVER);
  assert.notEqual(sessionSignature(cleaned), signature);
  assert.ok(await cache.writeSessions(SERVER, cleaned));
  assert.deepEqual((await reopened.readSessions(SERVER)).pages[0].conversation.messages, []);
  const old = readTaskPage(client, scope, SERVER, AGENT, task.id, async () => copy.pages[0].conversation);
  sessionMarks.clear();
  await assert.rejects(old, /Expired task page/);
  assert.equal(sessionMarks.page(SERVER, task.id), undefined);
  client.clear();
  assert.equal(await createWorkspaceCache("other").readSessions(SERVER), null);
  await cache.remove(SERVER);
  assert.equal(await reopened.readSessions(SERVER), null);
  assert.ok(await cache.writeSessions(SERVER, copy));
  await cache.retain([]);
  assert.equal(await reopened.readSessions(SERVER), null);
  const pending = cache.write(SERVER, server);
  await deleteWorkspaceCache(SCOPE);
  await pending;
  assert.equal(await cache.write(SERVER, server), false);
  assert.equal(await createWorkspaceCache(SCOPE).read(SERVER), null);
  await deleteWorkspaceCaches();
  assert.equal(keychain.size, 0);
  // Upgrade released snapshots, then reopen the real on-disk SQLite database with fresh view stores.
  const legacy = createWorkspaceCache(SCOPE);
  assert.equal(legacy.history, null);
  assert.ok(await legacy.write(SERVER, server));
  assert.ok(await legacy.writeSessions(SERVER, copy));
  sqliteAvailable = true;
  const upgraded = createWorkspaceCache(SCOPE);
  assert.deepEqual((await upgraded.read(SERVER)).conversations, []);
  assert.deepEqual((await upgraded.readSessions(SERVER)).pages, []);
  const { deleteChatHistory } = await import("../apps/mobile/src/features/workspace/model/chat-history.ts");
  await deleteChatHistory();
  const disk = createWorkspaceCache(SCOPE);
  const history = disk.history;
  assert.ok(history);
  const database = join(profile, "workspace-cache-v1", "chat-history-v1.sqlite");
  assert.ok(exists(database));
  const other = createWorkspaceCache("other-synthetic-account");
  assert.equal(await other.readTaskHistory(SERVER, AGENT, task.id), null);
  assert.equal(await disk.readTaskHistory("different-server", AGENT, task.id), null);
  assert.equal(await disk.readTaskHistory(SERVER, "different-agent", task.id), null);
  assert.equal(await disk.readMainHistory(SERVER, task.id), null);

  const main = new MobileConversationStore(() => () => {});
  const unsubscribe = main.subscribe(AGENT, () => {});
  const hostWait = Promise.withResolvers();
  const latency = performance.now();
  const hostDelayMs = 30_000;
  const hostTimer = setTimeout(() => hostWait.resolve(), hostDelayMs);
  const refresh = { ...page, revision: 0, messages: [{ ...page.messages[0], text: "host updated history" }] };
  const hostMain = main.loadLatest(
    AGENT,
    () => hostWait.promise.then(() => refresh),
    () => true,
  );
  const hostSide = client.fetchQuery({
    queryKey: pageKey,
    queryFn: () => readTaskPage(client, scope, SERVER, AGENT, task.id, () => hostWait.promise.then(() => refresh)),
  });
  const selectedBefore = selectedRows;
  main.restore(await disk.readMainHistory(SERVER, AGENT));
  const mainSavedMs = Math.round(performance.now() - latency);
  await restoreTaskPage(
    client,
    scope,
    SERVER,
    AGENT,
    task.id,
    () => disk.readTaskHistory(SERVER, AGENT, task.id),
    () => true,
  );
  const sideSavedMs = Math.round(performance.now() - latency);
  assert.equal(selectedRows - selectedBefore, 2);
  assert.equal(main.get(AGENT).messages[0].text, TOKEN_A);
  assert.equal(client.getQueryData(pageKey).messages[0].text, TOKEN_A);
  assert.equal(main.freshness(AGENT), "updating");
  assert.equal(client.getQueryState(pageKey).fetchStatus, "fetching");
  assert.ok(sideSavedMs < hostDelayMs);
  await Promise.all([hostMain, hostSide]);
  clearTimeout(hostTimer);
  const hostReplyMs = Math.round(performance.now() - latency);
  assert.equal(main.get(AGENT).messages[0].text, refresh.messages[0].text);
  assert.equal(client.getQueryData(pageKey).messages[0].text, refresh.messages[0].text);
  assert.equal(sessionMarks.page(SERVER, task.id), "current");
  const lateDisk = Promise.withResolvers();
  client.removeQueries({ queryKey: pageKey, exact: true });
  const lateRestore = restoreTaskPage(
    client,
    scope,
    SERVER,
    AGENT,
    task.id,
    () => lateDisk.promise,
    () => true,
  );
  client.setQueryData(pageKey, refresh);
  lateDisk.resolve(copy.pages[0].conversation);
  await lateRestore;
  assert.deepEqual(client.getQueryData(pageKey), refresh);
  const forbidden = Promise.withResolvers();
  client.removeQueries({ queryKey: pageKey, exact: true });
  const revoked = restoreTaskPage(
    client,
    scope,
    SERVER,
    AGENT,
    task.id,
    () => forbidden.promise,
    () => true,
  );
  sessionMarks.refuseTask(SERVER, task.id);
  forbidden.resolve(copy.pages[0].conversation);
  await revoked;
  assert.equal(client.getQueryData(pageKey), undefined);
  unsubscribe();
  client.clear();
  sessionMarks.clear();

  // An interrupted write rolls back. A damaged row cannot affect an unrelated chat.
  rejectInsert = true;
  assert.equal(await history.write([SERVER, AGENT], refresh), false);
  assert.equal((await history.readMain(SERVER, AGENT)).messages[0].text, TOKEN_A);
  const bytes = readFileSync(database);
  for (const secret of [TOKEN_A, SCOPE, SERVER, AGENT, task.id]) assert.equal(bytes.includes(secret), false);
  const inspector = new Database(database, { strict: true });
  inspector.query("UPDATE chat_pages SET sealed = zeroblob(length(sealed)) WHERE task = 1").run();
  assert.equal(await disk.readTaskHistory(SERVER, AGENT, task.id), null);
  assert.equal((await history.readMain(SERVER, AGENT)).messages[0].text, TOKEN_A);
  assert.ok(await history.write([SERVER, AGENT, task.id], copy.pages[0].conversation));
  await history.remove([SERVER, AGENT, task.id]);
  assert.equal(await disk.readTaskHistory(SERVER, AGENT, task.id), null);
  const latest = { ...page, messages: [{ ...page.messages[0], text: "z".repeat(3_750_000) }] };
  for (let n = 0; n < 25; n++) {
    const id = `synthetic-archive-${n}`;
    assert.ok(await history.write([SERVER, id], { ...latest, agentId: id }));
  }
  assert.equal(await history.readMain(SERVER, AGENT), null);
  assert.equal(await history.readMain(SERVER, "synthetic-archive-0"), null);
  assert.equal((await history.readMain(SERVER, "synthetic-archive-24")).messages[0].text.length, 3_750_000);
  const bytesOnDisk = statSync(database).size;
  assert.ok(bytesOnDisk <= 100_000_000);
  await history.retainAgents(SERVER, [AGENT]);
  assert.equal(await history.readMain(SERVER, "synthetic-archive-24"), null);
  assert.ok(await history.write([SERVER, AGENT], page));
  assert.ok(await history.write([SERVER, AGENT, task.id], copy.pages[0].conversation));
  await history.retainTasks(SERVER, AGENT, []);
  assert.equal(await disk.readTaskHistory(SERVER, AGENT, task.id), null);
  assert.ok(await other.history.write([SERVER, AGENT], page));
  await disk.remove(SERVER);
  assert.equal(await disk.readMainHistory(SERVER, AGENT), null);
  await disk.retain([SERVER]);
  const inFlight = history.write([SERVER, AGENT], page);
  await deleteWorkspaceCache(SCOPE);
  await inFlight;
  assert.equal(await history.readMain(SERVER, AGENT), null);
  assert.equal(await createWorkspaceCache(SCOPE).readMainHistory(SERVER, AGENT), null);
  assert.ok(await other.readMainHistory(SERVER, AGENT));
  await other.retain([]);
  assert.equal(await other.readMainHistory(SERVER, AGENT), null);
  inspector.close();
  await deleteWorkspaceCaches();
  assert.equal(exists(database), false);
  assert.equal(keychain.size, 0);
  const sqliteHistory = { mainSavedMs, sideSavedMs, hostReplyMs, bytesOnDisk, selectedRows: 2 };
  const a = target(),
    b = target();
  assert.notEqual(a.localId, b.localId);
  await measure("newLocalId", target);
  for (const files of [[], [image]]) {
    const offline = phone(null);
    await offline.load();
    await measure(files.length ? "imageRow" : "textRow", () => {
      const message = offline.add(a, input("preview", files));
      const row = outboxChatMessage(message, (file) => offline.previewUri(message, file));
      assert.equal(row.attachments.length, files.length);
      if (files.length) assert.ok(row.attachments[0].previewUrl.endsWith(PNG));
    });
  }
  const offline = phone();
  await offline.load();
  const saved = Promise.withResolvers();
  const save = storage.save;
  storage.save = async (value) => {
    await save(value);
    if (value.messages.length === 4) saved.resolve();
  };
  offline.add(a, input("lost"));
  offline.add(a, input("blocked"));
  offline.add(b, input("first"));
  offline.add(b, input("photo", [image]));
  await saved.promise;
  assert.equal(requests.length, 0);
  const reload = phone();
  await reload.load();
  assert.equal(reload.snapshot().messages.length, 4);
  const settled = waitFor(reload, (rows) => rows[0]?.state === "failed" && rows[3]?.state === "sent");
  reload.setOnline(new Set([SERVER]));
  await settled;
  const rows = reload.snapshot().messages;
  assert.equal(rows[1].state, "waiting");
  assert.equal(rows[2].messageId, "assigned");
  // The host has replied but the route can still hold the phone id until the next render.
  reload.setOnline(new Set());
  reload.settle([rows[2].clientMessageId]);
  const lateSend = reload.add(b, input("after receipt"));
  assert.equal(lateSend.target.taskId, "assigned");
  const delivered = waitFor(reload, (messages) =>
    messages.some((item) => item.clientMessageId === lateSend.clientMessageId && item.state === "sent"),
  );
  reload.setOnline(new Set([SERVER]));
  await delivered;
  reload.retry(rows[0].clientMessageId);
  assert.equal(reload.snapshot().messages[0].state, "failed");
  assert.equal(accepted.size, 4);
  assert.deepEqual(
    requests.filter(([text]) => text !== "lost"),
    [
      ["first", null],
      ["photo", "assigned"],
      ["after receipt", "assigned"],
    ],
  );
  mkdirSync(OUT, { recursive: true });
  const report = {
    samples: SAMPLES,
    measuredMs,
    sqliteHistory,
    requests,
    unique: accepted.size,
    screenMeasured: false,
  };
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  console.log("PASS", report);
} finally {
  rmSync(profile, { recursive: true, force: true });
}
