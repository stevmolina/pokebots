// "Update all" on the phone, without a device. The phone's own update list (`update-all.ts`) runs with
// the shared Team API requests and wire decoders against one host process for each server. The saved
// requests go through the phone's real encrypted cache, with the Expo modules it needs replaced by
// Node ones. It checks the rows of each server, one failing server beside the others, an offline
// server over a restart of the app, server removal, sign-out, and the reload of the phone.
//
// Run: `bun scripts/mobile-update-all-e2e.ts`. Writes .openbot-build/mobile-update-all-e2e/report.json.
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { HostUpdateProgress, HostUpdateStatus } from "@pokebots/contracts/ipc";
import { createPokebotsLogger } from "@pokebots/logging";
import type { ServerUpdateRequests } from "@pokebots/team-client/server-update-requests";
import {
  checkHostForUpdate,
  getHostUpdateProgress,
  getHostUpdateStatus,
  startHostUpdate,
} from "@pokebots/team-client/team-admin-requests";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import { Effect } from "effect";

const NAME = "mobile-update-all-e2e";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", NAME);
const profile = mkdtempSync(join(tmpdir(), `${NAME}-`));
const logger = createPokebotsLogger(NAME);

// The Expo modules of `workspace-cache.ts`, on the files of this run. The keychain is in memory.
const keychain = new Map<string, string>();
const uri = (path: string) => path.replace("file://", "");
class SealedData {
  constructor(readonly bytes: Buffer) {}
  static fromCombined(text: string) {
    return new SealedData(Buffer.from(text, "base64"));
  }
  async combined() {
    return this.bytes.toString("base64");
  }
}
Bun.plugin({
  name: "phone-native-modules",
  setup(build) {
    // The cache imports decoders whose modules read these; none of them run here.
    build.module("expo", () => ({ loader: "object", exports: { requireOptionalNativeModule: () => null } }));
    build.module("expo-secure-store", () => ({ loader: "object", exports: { getItemAsync: async () => null } }));
    // A decoder that the cache imports reads the platform only.
    build.module("react-native", () => ({
      loader: "object",
      exports: { Platform: { OS: "ios" }, AppState: { addEventListener: () => ({ remove() {} }) } },
    }));
    build.module("@/shared/lib/locked-keychain", () => ({
      loader: "object",
      exports: {
        getItemAsync: async (key: string) => keychain.get(key) ?? null,
        setItemAsync: async (key: string, value: string) => void keychain.set(key, value),
        deleteItemAsync: async (key: string) => void keychain.delete(key),
      },
    }));
    build.module("expo-crypto", () => ({
      loader: "object",
      exports: {
        AESKeySize: { AES256: 256 },
        CryptoDigestAlgorithm: { SHA256: "SHA-256" },
        digestStringAsync: async (_: string, text: string) => createHash("sha256").update(text).digest("hex"),
        randomUUID,
        AESSealedData: SealedData,
        AESEncryptionKey: {
          generate: async () => {
            const bytes = randomBytes(32);
            return { bytes, encoded: async () => bytes.toString("base64") };
          },
          import: async (text: string) => ({ bytes: Buffer.from(text, "base64") }),
        },
        aesEncryptAsync: async (plain: Uint8Array, key: { bytes: Buffer }, options: { additionalData: Uint8Array }) => {
          const iv = randomBytes(12);
          const cipher = createCipheriv("aes-256-gcm", key.bytes, iv).setAAD(options.additionalData);
          const body = Buffer.concat([cipher.update(plain), cipher.final()]);
          return new SealedData(Buffer.concat([iv, cipher.getAuthTag(), body]));
        },
        aesDecryptAsync: async (
          sealed: SealedData,
          key: { bytes: Buffer },
          options: { additionalData: Uint8Array },
        ) => {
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
        getInfoAsync: async (path: string) => ({ exists: existsSync(uri(path)) }),
        readAsStringAsync: async (path: string) => readFileSync(uri(path), "utf8"),
        writeAsStringAsync: async (path: string, text: string) => writeFileSync(uri(path), text),
        deleteAsync: async (path: string) => rmSync(uri(path), { recursive: true, force: true }),
        moveAsync: async ({ from, to }: { from: string; to: string }) => rename(uri(from), uri(to)),
        makeDirectoryAsync: async (path: string) => void mkdirSync(uri(path), { recursive: true }),
        readDirectoryAsync: async (path: string) => readdirSync(uri(path)),
      },
    }));
  },
});

const { createPhoneUpdates, updateAllThenApp } = await import("../apps/mobile/src/features/servers/model/update-all");
// A path in a variable: the type check of the scripts must not follow it into the phone app's types.
const CACHE_MODULE: string = "../apps/mobile/src/features/workspace/model/workspace-cache";
const {
  createWorkspaceCache,
  deleteWorkspaceCache,
}: {
  createWorkspaceCache: (scope: string) => {
    readUpdateRequests: () => Promise<ServerUpdateRequests | null>;
    writeUpdateRequests: (requests: ServerUpdateRequests) => Promise<void>;
    retain: (serverIds: readonly string[]) => Promise<void>;
  } | null;
  deleteWorkspaceCache: (scope: string) => Promise<void>;
} = await import(CACHE_MODULE);
type Phone = ReturnType<typeof createPhoneUpdates>;
type Server = NonNullable<Parameters<Phone["setServers"]>[0]>[number];

const BEHAVIORS = ["new", "old", "refuses", "denied", "broken", "away", "removed"] as const;
type Id = (typeof BEHAVIORS)[number];
const hosts = new Map<string, { url: string; process: ReturnType<typeof Bun.spawn> }>();
await Promise.all(
  BEHAVIORS.map(async (id) => {
    const child = Bun.spawn(
      [process.execPath, join(import.meta.dirname, "mobile-update-all-host.ts"), id === "removed" ? "new" : id],
      { stdout: "pipe", stderr: "inherit" },
    );
    const reader = child.stdout.getReader();
    const { value } = await reader.read();
    reader.releaseLock();
    const { port }: { port: number } = JSON.parse(new TextDecoder().decode(value));
    hosts.set(id, { url: `http://127.0.0.1:${port}`, process: child });
  }),
);
const host = (id: string) => {
  const value = hosts.get(id);
  assert(value, id);
  return value;
};
async function control(
  id: Id,
  body: { status?: Partial<HostUpdateStatus>; progress?: Partial<HostUpdateProgress> } = {},
): Promise<{ calls: string[] }> {
  const response = await fetch(`${host(id).url}/control`, { method: "POST", body: JSON.stringify(body) });
  return response.json();
}
const calls = async (id: Id) => (await control(id)).calls;

const request =
  (id: string): TeamApiRequest =>
  async (method, path, decode, body) => {
    const response = await fetch(`${host(id).url}${path}`, { method, body: JSON.stringify(body ?? {}) });
    if (!response.ok) throw new Error(await response.text());
    return decode(await response.json());
  };
const run = <A>(effect: Effect.Effect<A, { cause: unknown }>) =>
  Effect.runPromise(effect.pipe(Effect.mapError((error) => error.cause)));

// The servers as the phone's workspace shows them.
const servers = new Map<Id, Server>(
  (
    [
      ["new", "Personal"],
      ["old", "Office"],
      ["refuses", "Studio"],
      ["denied", "Lounge"],
      ["broken", "Attic"],
      ["away", "Depot"],
      ["removed", "Shed"],
    ] as const
  ).map(([id, name]) => [
    id,
    {
      id,
      name,
      online: id !== "away",
      canManage: id !== "denied",
      access: id === "away" ? null : id === "denied" ? ("member" as const) : ("admin" as const),
      hostRestarting: false,
    },
  ]),
);
const scope = "https://account.test:user-1";

/** A start of the app: the saved requests come from the encrypted cache. */
async function startPhone() {
  const cache = createWorkspaceCache(scope);
  assert(cache);
  let saved: ServerUpdateRequests = (await cache.readUpdateRequests()) ?? {};
  let written: Promise<void> = Promise.resolve();
  const phone = createPhoneUpdates({
    calls: {
      status: (id, access) => run(getHostUpdateStatus(request(id), access === "member")),
      check: (id, access) => run(checkHostForUpdate(request(id), access === "member")),
      start: (id, access, mode) => run(startHostUpdate(request(id), mode, access === "member", true)),
      // As the app: only a host with the capability is asked.
      progress: async (id) => (id === "old" ? null : run(getHostUpdateProgress(request(id)))),
    },
    requests: {
      read: () => saved,
      write: (next) => {
        saved = next;
        written = cache.writeUpdateRequests(next);
      },
    },
  });
  const show = () => phone.setServers([...servers.values()]);
  show();
  return { phone, cache, show, saved: () => saved, written: () => written };
}

const rows = (phone: Phone) => Object.fromEntries(phone.rows().map((row) => [row.id, row]));
const states = (phone: Phone) => Object.fromEntries(phone.rows().map((row) => [row.id, row.state]));
/** Resolves when the list shows it. A read of the servers moves it on. */
function until(phone: Phone, what: string, met: () => boolean): Promise<void> {
  if (met()) return Promise.resolve();
  return new Promise((done, fail) => {
    const limit = setTimeout(() => fail(new Error(`Not shown: ${what}: ${JSON.stringify(phone.rows())}`)), 10_000);
    const stop = phone.subscribe(() => {
      if (!met()) return;
      clearTimeout(limit);
      stop();
      done();
    });
  });
}

const report: { check: string; evidence: unknown }[] = [];
function check(name: string, evidence: () => unknown): void {
  report.push({ check: name, evidence: evidence() ?? "ok" });
  logger.info(`ok - ${name}`);
}

try {
  let app = await startPhone();
  let { phone } = app;
  await until(phone, "the first reads", () => ["new", "old", "removed"].every((id) => rows(phone)[id]?.state));
  check("each server that the user can update is listed; a server that turned updates off is not", () => {
    const list = states(phone);
    assert.equal(list.new, "available");
    assert.equal(list.old, "available");
    assert.equal(list.refuses, undefined);
    assert.equal(list.away, undefined);
    return list;
  });

  // The reload of the phone comes last, and not while the user writes.
  const order: string[] = [];
  const install = async () => {
    order.push("app:install");
  };
  const updateAll = async () => {
    await phone.updateAll();
    order.push("servers:answered");
  };
  const held = await updateAllThenApp({
    servers: { updateAll },
    app: { restarts: true, install },
    mayRestart: () => false,
  });
  check("the phone does not restart while the user writes a message or records", () => {
    assert.equal(held, "held");
    assert.deepEqual(order, ["servers:answered"]);
    return { held, order: [...order] };
  });
  await until(phone, "the running servers", () => rows(phone).new?.state === "updating");
  const after = states(phone);
  check("Update all asks each server; one failure does not stop the others", () => {
    assert.equal(after.new, "updating");
    assert.equal(after.old, "updating");
    assert.equal(after.refuses, "refused");
    assert.equal(after.denied, "denied");
    assert.equal(after.away, "offline");
    // The server that fails each request keeps its request, and the phone has no status of it to show.
    assert.equal(after.broken, undefined);
    assert(app.saved().broken);
    return after;
  });
  await Promise.all([calls("new"), calls("old"), calls("refuses"), calls("denied")]).then((all) =>
    check("the click starts with the timed restart, a member's waits for idle, a refusal gets no start", () => {
      assert.deepEqual(all, [["start:timed"], ["start:timed"], [], ["start:when-idle"]]);
      return all;
    }),
  );

  await control("new", { progress: { step: "download", percent: 42, restartSeconds: 40 } });
  await until(phone, "percent", () => rows(phone).new?.percent === 42);
  await control("new", { status: { phase: "ready" }, progress: { step: "backup", percent: null } });
  await control("old", { status: { phase: "installing" } });
  await until(phone, "backup", () => rows(phone).new?.step === "backup");
  await until(phone, "phase", () => rows(phone).old?.step === "restart");
  check("a host with the capability shows its step and percent, an older one the phase only", () => {
    const { new: newer, old } = rows(phone);
    assert.equal(old?.percent, null);
    return { newer, older: old };
  });

  // Both restart: the newer host said that it restarts, and then neither can be reached.
  await control("new", { status: { phase: "installing" }, progress: { step: "restart" } });
  await until(phone, "installing", () => rows(phone).new?.step === "restart");
  for (const id of ["new", "old"] as const) {
    const server = servers.get(id);
    assert(server);
    servers.set(id, { ...server, online: false, access: null, hostRestarting: id === "new" });
  }
  app.show();
  await until(phone, "restarting", () => rows(phone).new?.state === "restarting");
  check("an away server says that it restarts, with the time left that its host gave before", () => {
    const { new: newer, old } = rows(phone);
    assert(newer?.secondsLeft && newer.secondsLeft > 30 && newer.secondsLeft <= 40, String(newer?.secondsLeft));
    assert.equal(old?.state, "restarting");
    assert.equal(old?.secondsLeft, null);
    return { newer, older: old };
  });

  // Personal is back with the new version, Office with the old one.
  const done: Partial<HostUpdateStatus> = { phase: "up-to-date", availableVersion: null, restart: null };
  await control("new", { status: { ...done, currentVersion: "0.81.0" } });
  await control("old", { status: { ...done, phase: "available", availableVersion: "0.81.0" } });
  for (const id of ["new", "old"] as const) {
    const server = servers.get(id);
    assert(server);
    servers.set(id, { ...server, online: true, access: "admin", hostRestarting: false });
  }
  app.show();
  await until(phone, "done", () => rows(phone).new?.state === "updated" && rows(phone).old?.state === "failed");
  check("a server back on the new version shows updated, one on the old version shows failed", () => states(phone));

  // The app restarts while Depot is still offline.
  await app.written();
  const folder = readdirSync(join(profile, "workspace-cache-v1"))[0] ?? "";
  const file = join(profile, "workspace-cache-v1", folder, "~updates.bin");
  assert(existsSync(file));
  const sealed = readFileSync(file, "utf8");
  await app.cache.retain([...servers.keys()]);
  phone.dispose();
  app = await startPhone();
  phone = app.phone;
  await until(phone, "offline", () => rows(phone).away?.state === "offline");
  check("the request of an offline server is saved encrypted and stays over a restart of the app", () => {
    assert(app.saved().away);
    assert(!Buffer.from(sealed, "base64").includes("away"));
    return { offline: rows(phone).away, saved: Object.keys(app.saved()) };
  });
  const depot = servers.get("away");
  assert(depot);
  servers.set("away", { ...depot, online: true, access: "admin" });
  app.show();
  await until(phone, "asked", () => app.saved().away === undefined && rows(phone).away?.state === "updating");
  const asked = await calls("away");
  check("the server gets the update when it is back, with no click, and waits for idle agents", () => {
    assert.deepEqual(asked, ["start:when-idle"]);
    assert.equal(app.saved().away, undefined);
    return asked;
  });

  // The host holds that update for a quiet time. The backup copy is a step of the update.
  await control("away", {
    status: { phase: "ready", restart: { mode: "when-idle", requestedBy: "Sam", waitingFor: ["backup"] } },
  });
  await phone.refresh();
  const copying = rows(phone).away;
  await control("away", {
    status: { phase: "ready", restart: { mode: "when-idle", requestedBy: "Sam", waitingFor: ["other"] } },
  });
  await until(phone, "scheduled", () => rows(phone).away?.state === "scheduled");
  const waits = rows(phone).away;
  const manager = servers.get("away");
  assert(manager);
  servers.set("away", { ...manager, canManage: false });
  app.show();
  const memberWaits = rows(phone).away;
  servers.set("away", manager);
  app.show();
  await phone.update("away");
  await until(phone, "started now", () => rows(phone).away?.state === "updating");
  const started = await calls("away");
  check("a server that only waits says so, and the button of an admin starts the update now", () => {
    assert.equal(copying?.state, "updating");
    assert.equal(waits?.startable, true);
    assert.deepEqual([memberWaits?.state, memberWaits?.startable], ["scheduled", false]);
    assert.deepEqual(started, ["start:when-idle", "start:timed"]);
    return { copying, waits, memberWaits, started };
  });

  // A server that the user removes takes its request with it.
  assert(app.saved().broken);
  servers.delete("broken");
  app.show();
  await until(phone, "removed", () => app.saved().broken === undefined);
  await app.written();
  check("a removed server has no row and no saved request", () => Object.keys(app.saved()));

  await app.cache.writeUpdateRequests({ away: { at: Date.now() } });
  phone.dispose();
  await deleteWorkspaceCache(scope);
  const signedOut = await createWorkspaceCache(scope)?.readUpdateRequests();
  check("sign-out deletes the saved requests", () => {
    assert.equal(signedOut, null);
    assert(!existsSync(file));
    return null;
  });

  // The reload of the phone, when nothing holds it.
  order.length = 0;
  const free = await updateAllThenApp({
    servers: {
      updateAll: async () => {
        await Promise.resolve();
        order.push("servers:answered");
      },
    },
    app: { restarts: true, install },
    mayRestart: () => true,
  });
  const silent = await updateAllThenApp({
    servers: { updateAll: () => new Promise<void>(() => undefined) },
    app: { restarts: true, install },
    mayRestart: () => true,
    waitMs: 100,
  });
  const store = await updateAllThenApp({
    servers: { updateAll: async () => undefined },
    app: { restarts: false, install },
    mayRestart: () => false,
  });
  check("the phone reloads after the servers answered, also after a silent one; the store page always opens", () => {
    assert.deepEqual([free, silent, store], ["done", "done", "done"]);
    assert.deepEqual(order, ["servers:answered", "app:install", "app:install", "app:install"]);
    return order;
  });

  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
} finally {
  for (const value of hosts.values()) value.process.kill();
  rmSync(profile, { recursive: true, force: true });
}
process.exit(0);
