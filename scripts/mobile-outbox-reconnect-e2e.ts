// Drive the phone's real outbox with a host that loses one reply and refuses another send.
// Run with bun scripts/mobile-outbox-reconnect-e2e.ts.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

// The phone's module uses Expo path aliases outside the Node project.
const path = "../apps/mobile/src/features/chat/model/outbox-store";
interface Message {
  clientMessageId: string;
  target: { kind: "agent"; agentId: string; serverId: string };
  state: string;
  error: string | null;
}
interface Phone {
  load(): Promise<void>;
  setOnline(ids: ReadonlySet<string>): void;
  add(target: Message["target"], input: { text: string; files: never[]; replyToMessageId: null }): Message;
  snapshot(): { messages: readonly Message[] };
  subscribe(listener: () => void): () => void;
  retry(id: string): void;
}
const {
  OutboxStore,
}: {
  OutboxStore: new (options: {
    storage: null | {
      load(): Promise<null>;
      save(value: { messages: { firstAttemptAt: string | null }[] }): Promise<void>;
    };
    randomId: () => string;
    describeError: (cause: unknown) => string;
    deliver(message: Message, controls: { beforeStore(safe: boolean): Promise<void> }): Promise<{ messageId: string }>;
  }) => Phone;
} = await import(path);

const calls: string[] = [];
const receipts = new Set<string>();
const dropped = Object.assign(new Error("connection closed"), { reference: "http/503/remote_disconnected" });
const refused = Object.assign(new Error("host refused"), { reference: "host/403/access_denied" });
const online = new Set(["slow", "healthy", "refused", "legacy", "late"]);
const phone: Phone = new OutboxStore({
  storage: null,
  randomId: () => crypto.randomUUID(),
  describeError: String,
  async deliver(message, controls) {
    const { serverId } = message.target;
    await controls.beforeStore(serverId !== "legacy");
    const key = `${serverId}/${message.clientMessageId}`;
    calls.push(key);
    const first = !receipts.has(key);
    if (serverId === "refused" && calls.filter((call) => call === key).length === 1) {
      phone.setOnline(new Set([...online].filter((id) => id !== serverId)));
      throw refused;
    }
    receipts.add(key);
    if (first && serverId !== "healthy" && serverId !== "refused") {
      if (serverId !== "late") phone.setOnline(new Set([...online].filter((id) => id !== serverId)));
      if (serverId === "slow") phone.setOnline(online);
      throw dropped;
    }
    return { messageId: key };
  },
});
await phone.load();
const send = (serverId: string) =>
  phone.add({ kind: "agent", agentId: "same", serverId }, { text: "test", files: [], replyToMessageId: null });
const row = (message: Message) =>
  phone.snapshot().messages.find((entry) => entry.clientMessageId === message.clientMessageId);
const wait = (message: Message, state: string) =>
  new Promise<void>((done, reject) => {
    const timeout = setTimeout(
      () =>
        reject(
          new Error(
            "Outbox did not reach " +
              state +
              " on " +
              message.target.serverId +
              " from " +
              row(message)?.state +
              " after " +
              calls.length,
          ),
        ),
      5000,
    );
    const check = () => {
      if (row(message)?.state !== state) return;
      clearTimeout(timeout);
      unsubscribe();
      done();
    };
    const unsubscribe = phone.subscribe(check);
    check();
  });
const slow = send("slow");
phone.setOnline(new Set(["healthy"]));
await wait(send("healthy"), "sent");
assert.equal(row(slow)?.state, "waiting");
phone.setOnline(online);
await wait(slow, "sent");
assert.equal(calls[1], calls[2]);
const late = send("late");
await wait(late, "waiting");
phone.setOnline(online);
assert.equal(row(late)?.state, "waiting");
phone.setOnline(new Set());
phone.setOnline(online);
await wait(late, "sent");
assert.equal(calls[3], calls[4]);
const legacy = send("legacy");
await wait(legacy, "failed");
phone.setOnline(online);
assert.equal(row(legacy)?.state, "failed");
const rejected = send("refused");
await wait(rejected, "failed");
phone.setOnline(online);
assert.equal(row(rejected)?.state, "failed");
assert.match(row(rejected)?.error ?? "", /host refused/u);
assert.equal(calls.length, 7);
phone.retry(rejected.clientMessageId);
await wait(rejected, "sent");
assert.equal(calls.length, 8);
assert.equal(receipts.size, 5);
// Fail just the write that records a non-repeatable request. A restart
// would still see a waiting message, so no host request can leave yet.
let diskFull = true;
let accepted = 0;
const durable = new OutboxStore({
  storage: {
    load: async () => null,
    async save(value) {
      if (diskFull && value.messages.some((item) => item.firstAttemptAt)) throw new Error("storage full");
    },
  },
  randomId: () => crypto.randomUUID(),
  describeError: String,
  async deliver(message, controls) {
    await controls.beforeStore(false);
    accepted++;
    return { messageId: message.clientMessageId };
  },
});
await durable.load();
const stopped = Promise.withResolvers<void>();
const delivered = Promise.withResolvers<void>();
const unsubscribe = durable.subscribe(() => {
  const state = durable.snapshot().messages[0]?.state;
  if (state === "failed" || state === "sent") stopped.resolve();
  if (state === "sent") delivered.resolve();
});
durable.setOnline(online);
const pending = durable.add(
  { kind: "agent", agentId: "test", serverId: "healthy" },
  {
    text: "synthetic",
    files: [],
    replyToMessageId: null,
  },
);
await stopped.promise;
assert.equal(accepted, 0);
diskFull = false;
durable.retry(pending.clientMessageId);
await delivered.promise;
unsubscribe();
assert.equal(accepted, 1);
const report = {
  acceptedAfterStorageRecovery: accepted,
  servers: 5,
  requests: calls.length,
  receipts: receipts.size,
  duplicateReceipts: 0,
  automaticRetriesOfFailures: 0,
};
const folder = resolve(import.meta.dirname, "../.openbot-build/mobile-outbox-reconnect");
await mkdir(folder, { recursive: true });
await writeFile(resolve(folder, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`PASS ${JSON.stringify(report)}\n`);
