// Run with Bun. Only native storage and the host are simulated. No screen time is inferred.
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
const uri = (path) => path.replace("file://", "");

class SealedData {
  bytes;
  constructor(bytes) {
    this.bytes = bytes;
  }
  static fromCombined(text) {
    return new SealedData(Buffer.from(text, "base64"));
  }
  async combined() {
    return this.bytes.toString("base64");
  }
}
Bun.plugin({
  name: "phone-native-modules",
  setup(build) {
    build.module("expo", () => ({ loader: "object", exports: { requireOptionalNativeModule: () => null } }));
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
            return { bytes, encoded: async () => bytes.toString("base64") };
          },
          import: async (text) => ({ bytes: Buffer.from(text, "base64") }),
        },
        aesEncryptAsync: async (plain, key, options) => {
          const iv = randomBytes(12);
          const cipher = createCipheriv("aes-256-gcm", key.bytes, iv).setAAD(options.additionalData);
          const body = Buffer.concat([cipher.update(plain), cipher.final()]);
          return new SealedData(Buffer.concat([iv, cipher.getAuthTag(), body]));
        },
        aesDecryptAsync: async (sealed, key, options) => {
          const decipher = createDecipheriv("aes-256-gcm", key.bytes, sealed.bytes.subarray(0, 12))
            .setAAD(options.additionalData)
            .setAuthTag(sealed.bytes.subarray(12, 28));
          return Buffer.concat([decipher.update(sealed.bytes.subarray(28)), decipher.final()]);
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
  const pending = cache.write(SERVER, server);
  await deleteWorkspaceCache(SCOPE);
  await pending;
  assert.equal(await cache.write(SERVER, server), false);
  assert.equal(await createWorkspaceCache(SCOPE).read(SERVER), null);
  await deleteWorkspaceCaches();
  assert.equal(keychain.size, 0);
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
  const report = { samples: SAMPLES, measuredMs, requests, unique: accepted.size, screenMeasured: false };
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  console.log("PASS", report);
} finally {
  rmSync(profile, { recursive: true, force: true });
}
