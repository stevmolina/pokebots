// Checks what a message does while its joined server is offline (the pending-send store that the
// desktop, the web client and side threads share). It drives the real store with a fake host that
// stores each `clientMessageId` once, as the real host route does, and a link that can drop.
// No app, server or network is started.
//
// Run: bun scripts/offline-send-e2e.ts
// Writes .openbot-build/offline-send-e2e/report.json and exits non-zero on a failure.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// The store reads `window.setTimeout`.
Object.assign(globalThis, { window: globalThis });

const { flush } = await import("solid-js");
// The store imports renderer types that this Node project cannot compile, so it loads by a computed
// path and this script names the part of it that it uses.
interface StoreTarget {
  serverId: string;
  agentId: string;
}
type Delivery = (pending: { clientMessageId: string }) => Promise<{ messageId: string } | Failure>;
interface Store {
  add(
    target: StoreTarget,
    input: { draft: { text: string; attachments: never[]; replyToMessageId: null }; text: string; retrySafe: boolean },
    deliver: Delivery,
  ): void;
  list(target: StoreTarget): readonly { text: string; state: string; clientMessageId: string; error: string | null }[];
  remove(target: StoreTarget, clientMessageId: string, forEdit?: boolean): { text: string } | undefined;
  syncServers(servers: readonly { id: string; ready: boolean; retrySafe?: boolean }[]): void;
  unsentTexts(): Record<string, string[]>;
}
const storePath = "../src/renderer/src/features/conversation/stores/pending-send-store";
const storeModule: { createPendingSendStore: () => Store } = await import(storePath);
const createPendingSendStore = storeModule.createPendingSendStore;

const OUT = resolve(import.meta.dirname, "../.openbot-build/offline-send-e2e");
type Detail = Record<string, string | readonly string[]>;
const report: { name: string; ok: boolean; detail: Detail }[] = [];

type Failure = { error: string; reference: string };
const DRAFT = (text: string) => ({ text, attachments: [], replyToMessageId: null });
const tick = async () => {
  await new Promise<void>((done) => setImmediate(done));
  flush();
};

/** One joined server: it stores each message id once and answers a repeat with the first receipt. */
function fakeHost(name: string) {
  const stored = new Map<string, string>();
  const calls: string[] = [];
  let rejection: Failure | undefined;
  const host = {
    name,
    up: true,
    /** The link drops after the host stored the message, so the reply is lost. */
    loseReply: false,
    /** The host answers with this failure for the next message. */
    reject(failure: Failure) {
      rejection = failure;
    },
    stored,
    calls,
    deliver:
      (text: string) =>
      async (pending: { clientMessageId: string }): Promise<{ messageId: string } | Failure> => {
        calls.push(`${text}#${pending.clientMessageId.slice(0, 4)}`);
        if (!host.up) return { error: "offline", reference: "signal/host_unavailable" };
        if (rejection) {
          const failure = rejection;
          rejection = undefined;
          return failure;
        }
        const first = stored.get(pending.clientMessageId);
        const id = first ?? `msg-${stored.size + 1}`;
        if (!first) stored.set(pending.clientMessageId, text);
        if (host.loseReply) {
          host.loseReply = false;
          host.up = false;
          return { error: "dropped", reference: "http/503/remote_disconnected" };
        }
        return { messageId: id };
      },
  };
  return host;
}

function send(
  store: Store,
  serverId: string,
  agentId: string,
  text: string,
  host: ReturnType<typeof fakeHost>,
  retrySafe = true,
) {
  store.add({ serverId, agentId }, { draft: DRAFT(text), text, retrySafe }, host.deliver(text));
}
const states = (store: Store, serverId: string, agentId: string) =>
  store.list({ serverId, agentId }).map((item) => `${item.text}:${item.state}`);

async function scenario(name: string, run: (detail: Detail) => Promise<void>) {
  const detail: Detail = {};
  try {
    await run(detail);
    report.push({ name, ok: true, detail });
    process.stdout.write(`ok   ${name}\n`);
  } catch (error) {
    report.push({ name, ok: false, detail: { ...detail, error: String(error) } });
    process.stdout.write(`FAIL ${name}: ${error}\n`);
  }
}

await scenario("known offline server: message waits for that server, others keep working", async (detail) => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  const b = fakeHost("B");
  store.syncServers([
    { id: "A", ready: false },
    { id: "B", ready: true },
    { id: "local", ready: true },
  ]);
  a.up = false;
  send(store, "A", "agent", "to A", a);
  send(store, "B", "agent", "to B", b);
  send(store, "local", "agent", "to local", fakeHost("local"));
  await tick();
  detail.duringA = states(store, "A", "agent");
  detail.duringB = states(store, "B", "agent");
  assert.deepEqual(states(store, "A", "agent"), ["to A:offline"]);
  assert.equal(a.calls.length, 0, "an offline server gets no request");
  assert.deepEqual(states(store, "B", "agent"), ["to B:sent"]);
  assert.deepEqual(states(store, "local", "agent"), ["to local:sent"]);
  a.up = true;
  store.syncServers([
    { id: "A", ready: true },
    { id: "B", ready: true },
    { id: "local", ready: true },
  ]);
  await tick();
  detail.afterA = states(store, "A", "agent");
  detail.stored = [...a.stored.values()];
  assert.deepEqual(states(store, "A", "agent"), ["to A:sent"]);
  assert.equal(a.stored.size, 1, "delivered once");
  // A second reconnect sends nothing again.
  store.syncServers([{ id: "A", ready: false }]);
  store.syncServers([{ id: "A", ready: true }]);
  await tick();
  assert.equal(a.calls.length, 1);
});

await scenario("two messages offline go out in order, once each", async () => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  store.syncServers([{ id: "A", ready: false }]);
  send(store, "A", "agent", "first", a);
  send(store, "A", "agent", "second", a);
  await tick();
  assert.deepEqual(states(store, "A", "agent"), ["first:offline", "second:waiting"]);
  store.syncServers([{ id: "A", ready: true }]);
  await tick();
  assert.deepEqual([...a.stored.values()], ["first", "second"]);
  assert.equal(a.calls.length, 2);
});

await scenario("list still says online but the request never left: waits, then goes out once", async (detail) => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  a.up = false;
  store.syncServers([{ id: "A", ready: true }]);
  send(store, "A", "agent", "hello", a);
  await tick();
  detail.state = states(store, "A", "agent");
  assert.deepEqual(states(store, "A", "agent"), ["hello:offline"]);
  a.up = true;
  store.syncServers([{ id: "A", ready: false }]);
  store.syncServers([{ id: "A", ready: true }]);
  await tick();
  assert.deepEqual(states(store, "A", "agent"), ["hello:sent"]);
  assert.equal(a.stored.size, 1);
});

await scenario("link dropped with the message in flight: no duplicate after reconnect", async (detail) => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  store.syncServers([{ id: "A", ready: true }]);
  a.loseReply = true;
  send(store, "A", "agent", "in flight", a);
  await tick();
  detail.afterDrop = states(store, "A", "agent");
  assert.deepEqual(states(store, "A", "agent"), ["in flight:offline"]);
  assert.equal(a.stored.size, 1, "the host stored it before the link dropped");
  store.syncServers([{ id: "A", ready: false }]);
  a.up = true;
  store.syncServers([{ id: "A", ready: true }]);
  await tick();
  detail.calls = a.calls;
  assert.deepEqual(states(store, "A", "agent"), ["in flight:sent"]);
  assert.equal(a.stored.size, 1, "the repeat id stored nothing new");
  assert.equal(a.calls.length, 2);
  assert.equal(new Set(a.calls.map((call) => call.split("#")[1])).size, 1, "both tries carried one id");
});

await scenario("host cannot drop repeats: an in-flight drop is not sent again by itself", async (detail) => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  store.syncServers([{ id: "A", ready: true }]);
  a.loseReply = true;
  send(store, "A", "agent", "maybe stored", a, false);
  await tick();
  detail.state = states(store, "A", "agent");
  assert.deepEqual(states(store, "A", "agent"), ["maybe stored:failed"]);
  store.syncServers([{ id: "A", ready: false }]);
  a.up = true;
  store.syncServers([{ id: "A", ready: true }]);
  await tick();
  assert.equal(a.calls.length, 1, "no automatic second send");
  assert.equal(a.stored.size, 1);
});

await scenario("a message the host answered with a failure is never sent again by itself", async (detail) => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  store.syncServers([{ id: "A", ready: true }]);
  a.reject({ error: "Delivery failed", reference: "http/500/delivery_failed" });
  send(store, "A", "agent", "refused", a);
  await tick();
  assert.deepEqual(states(store, "A", "agent"), ["refused:failed"]);
  assert.equal(store.list({ serverId: "A", agentId: "agent" })[0]?.error, "Delivery failed", "the error stays visible");
  store.syncServers([{ id: "A", ready: false }]);
  store.syncServers([{ id: "A", ready: true }]);
  await tick();
  detail.calls = a.calls;
  assert.deepEqual(states(store, "A", "agent"), ["refused:failed"]);
  assert.equal(a.calls.length, 1);
});

await scenario("reconnect before the in-flight failure resolves sends once", async () => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  store.syncServers([{ id: "A", ready: true }]);
  let rejectFirst: (failure: Failure) => void = () => {};
  let calls = 0;
  store.add(
    { serverId: "A", agentId: "agent" },
    { draft: DRAFT("race"), text: "race", retrySafe: true },
    async (pending) => {
      calls++;
      if (calls === 1)
        return new Promise<Failure>((resolve) => {
          rejectFirst = resolve;
        });
      return a.deliver("race")(pending);
    },
  );
  store.syncServers([{ id: "A", ready: false }]);
  store.syncServers([{ id: "A", ready: true }]);
  rejectFirst({ error: "offline", reference: "signal/host_unavailable" });
  await tick();
  assert.deepEqual(states(store, "A", "agent"), ["race:sent"]);
  assert.equal(calls, 2);
  assert.equal(a.stored.size, 1);
});

await scenario("removed server keeps the pending text and does not send", async () => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  store.syncServers([{ id: "A", ready: false }]);
  send(store, "A", "agent", "keep", a);
  store.syncServers([]);
  await tick();
  assert.deepEqual(states(store, "A", "agent"), ["keep:failed"]);
  assert.deepEqual(Object.values(store.unsentTexts()).flat(), ["keep"]);
  assert.equal(a.calls.length, 0);
});

await scenario("a lost reply cannot be edited or retried on a downgraded host", async () => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  store.syncServers([{ id: "A", ready: true, retrySafe: true }]);
  a.loseReply = true;
  send(store, "A", "agent", "maybe stored", a);
  await tick();
  const target = { serverId: "A", agentId: "agent" };
  const id = store.list(target)[0]?.clientMessageId ?? "";
  assert.equal(store.remove(target, id, true), undefined);
  store.syncServers([{ id: "A", ready: false, retrySafe: true }]);
  a.up = true;
  store.syncServers([{ id: "A", ready: true, retrySafe: false }]);
  await tick();
  assert.deepEqual(states(store, "A", "agent"), ["maybe stored:failed"]);
  assert.equal(a.calls.length, 1);
  assert.equal(a.stored.size, 1);
});

await scenario("cancel while offline: the message is never sent", async () => {
  const store = createPendingSendStore();
  const a = fakeHost("A");
  store.syncServers([{ id: "A", ready: false }]);
  send(store, "A", "agent", "never mind", a);
  await tick();
  const removed = store.remove(
    { serverId: "A", agentId: "agent" },
    store.list({ serverId: "A", agentId: "agent" })[0]?.clientMessageId ?? "",
  );
  assert.equal(removed?.text, "never mind");
  store.syncServers([{ id: "A", ready: true }]);
  await tick();
  assert.equal(a.calls.length, 0);
  assert.deepEqual(states(store, "A", "agent"), []);
});

await scenario("the text of an offline message stays with the composer drafts (kept after a restart)", async () => {
  const store = createPendingSendStore();
  store.syncServers([{ id: "A", ready: false }]);
  send(store, "A", "agent", "keep me", fakeHost("A"));
  await tick();
  const texts = Object.values(store.unsentTexts()).flat();
  assert.deepEqual(texts, ["keep me"]);
});

mkdirSync(OUT, { recursive: true });
writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
const failed = report.filter((item) => !item.ok);
process.stdout.write(`${report.length - failed.length}/${report.length} passed\n`);
process.exit(failed.length ? 1 : 0);
