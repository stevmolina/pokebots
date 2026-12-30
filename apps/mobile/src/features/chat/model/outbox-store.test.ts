import { AUTO_MACHINE_ID, HOME_MACHINE_ID } from "@pokebots/contracts/ipc";
import { describe, expect, it, vi } from "vitest";
import {
  decodePersistedOutbox,
  type OutboxMessage,
  type OutboxTarget,
  outboxTargetKey,
  queuedTaskRunOn,
} from "./outbox";
import { type OutboxDelivery, OutboxStore } from "./outbox-store";

const task: OutboxTarget = {
  kind: "task",
  serverId: "server",
  agentId: "agent",
  taskId: "task",
  reopen: false,
  expectedTurnId: null,
};
const input = { text: "Continue the task", replyToMessageId: null, files: [] };

describe("task outbox", () => {
  it("queues messages offline and sends them in order when the host returns", async () => {
    let count = 0;
    const complete = Promise.withResolvers<void>();
    const deliver = vi.fn(async (_message: OutboxMessage) => ({ messageId: null }));
    const store = new OutboxStore({ storage: null, randomId: () => String(++count), deliver, describeError: String });
    await store.load();
    const first = store.add(task, input);
    const second = store.add(task, { ...input, text: "Then finish" });
    const unsubscribe = store.subscribe(() => {
      if (!store.snapshot().messages.length) complete.resolve();
    });
    try {
      expect(store.snapshot().messages.map((message) => message.state)).toEqual(["waiting", "waiting"]);
      expect(deliver).not.toHaveBeenCalled();
      expect(decodePersistedOutbox({ version: 1, messages: [first] }).messages[0]?.target).toEqual(task);
      expect(outboxTargetKey(task)).not.toBe(outboxTargetKey({ ...task, taskId: null }));
      store.setOnline(new Set(["server"]));
      await complete.promise;
      expect(deliver.mock.calls.map(([message]) => message.clientMessageId)).toEqual([
        first.clientMessageId,
        second.clientMessageId,
      ]);
    } finally {
      unsubscribe();
    }
  });

  it("preserves the machine of a queued first message, including drafts saved before Auto", async () => {
    const store = new OutboxStore({
      storage: null,
      randomId: () => "first",
      deliver: async () => ({ messageId: null }),
      describeError: String,
    });
    await store.load();
    const first = store.add({ ...task, taskId: null }, input);
    for (const runOn of [undefined, HOME_MACHINE_ID, AUTO_MACHINE_ID, "server-two"]) {
      const target = { ...first.target, ...(runOn ? { runOn } : {}) };
      const saved = decodePersistedOutbox({ version: 1, messages: [{ ...first, target }] });
      expect(queuedTaskRunOn(saved.messages, "server", "agent")).toBe(runOn ?? HOME_MACHINE_ID);
      expect(queuedTaskRunOn(saved.messages, "other", "agent")).toBeUndefined();
    }
  });

  it.each(["host", "http"])("permits a same-message Home retry after an explicit %s refusal", async (kind) => {
    const failed = Promise.withResolvers<void>();
    const deliver = vi.fn(async (_message: OutboxMessage, delivery: OutboxDelivery) => {
      await delivery.beforeStore(false);
      store.setOnline(new Set());
      throw Object.assign(new Error("No available machine"), { reference: `${kind}/409/auto_unavailable` });
    });
    const store = new OutboxStore({ storage: null, randomId: () => "first", deliver, describeError: String });
    await store.load();
    const first = store.add({ ...task, taskId: null, runOn: AUTO_MACHINE_ID }, input);
    const stop = store.subscribe(() => {
      if (store.snapshot().messages[0]?.state === "failed") failed.resolve();
    });
    try {
      store.setOnline(new Set(["server"]));
      await failed.promise;
      store.retry(first.clientMessageId, HOME_MACHINE_ID);
      expect(store.snapshot().messages).toMatchObject([
        { clientMessageId: first.clientMessageId, state: "waiting", target: { runOn: HOME_MACHINE_ID } },
      ]);
      expect(deliver).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("keeps an unconfirmed task start from sending twice", async () => {
    const failed = Promise.withResolvers<void>();
    const deliver = vi.fn(async (_message: OutboxMessage, delivery: OutboxDelivery) => {
      await delivery.beforeStore(false);
      store.setOnline(new Set());
      throw new Error("The connection dropped after the request");
    });
    const store = new OutboxStore({ storage: null, randomId: () => "start", deliver, describeError: String });
    await store.load();
    const start = store.add({ ...task, taskId: null }, input);
    const unsubscribe = store.subscribe(() => {
      if (store.snapshot().messages[0]?.state === "failed") failed.resolve();
    });
    try {
      store.setOnline(new Set(["server"]));
      await failed.promise;
      store.setOnline(new Set(["server"]));
      store.retry(start.clientMessageId);
      expect(store.snapshot().messages[0]?.state).toBe("failed");
      expect(deliver).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });
});

describe("a resend with a fixed id", () => {
  it("queues one message however often it is asked for", async () => {
    const store = new OutboxStore({
      storage: null,
      randomId: () => "random",
      deliver: async () => ({ messageId: null }),
      describeError: String,
    });
    await store.load();
    const resend = { ...input, clientMessageId: "sign-in-resend-delivery-1" };
    const first = store.add(task, resend);
    expect(store.add(task, resend)).toBe(first);
    expect(store.snapshot().messages.map((message) => message.clientMessageId)).toEqual(["sign-in-resend-delivery-1"]);
  });
});

describe("interrupted background uploads", () => {
  it.each(["http/503/remote_disconnected", "timeout/upload", "timeout/upload/backpressure"])(
    "auto-resumes an upload interrupted before store with %s once the server reconnects",
    async (reference) => {
      let attempts = 0;
      const waiting = Promise.withResolvers<void>();
      const sent = Promise.withResolvers<void>();
      const deliver = vi.fn(async (_message: OutboxMessage, delivery: OutboxDelivery) => {
        attempts += 1;
        if (attempts === 1) {
          // Upload interrupted before beforeStore (e.g. OS suspended the app or connection closed mid-upload).
          throw Object.assign(new Error("Upload interrupted"), { reference });
        }
        await delivery.beforeStore(true);
        return { messageId: "host-msg-1" };
      });
      const store = new OutboxStore({
        storage: null,
        randomId: () => "img-1",
        deliver,
        describeError: String,
      });
      await store.load();
      const unsubscribe = store.subscribe(() => {
        const state = store.snapshot().messages[0]?.state;
        if (attempts === 1 && state === "waiting") waiting.resolve();
        if (state === "sent") sent.resolve();
      });
      try {
        store.setOnline(new Set(["server"]));
        store.add(
          { kind: "agent", serverId: "server", agentId: "agent" },
          {
            text: "check this screenshot",
            replyToMessageId: null,
            files: [
              {
                id: "att-1",
                name: "photo.jpg",
                mimeType: "image/jpeg",
                base64: "AAAA",
                size: 3,
              },
            ],
          },
        );
        await waiting.promise;
        // Does not spin-loop on the same connection; waits for reconnect.
        expect(deliver).toHaveBeenCalledTimes(1);
        store.setOnline(new Set());
        store.setOnline(new Set(["server"]));
        await sent.promise;
        expect(deliver).toHaveBeenCalledTimes(2);
        expect(store.snapshot().messages[0]).toMatchObject({ state: "sent", messageId: "host-msg-1" });
      } finally {
        unsubscribe();
      }
    },
  );

  it("keeps an upload timeout failed if it happened after the message send already started", async () => {
    const failed = Promise.withResolvers<void>();
    const deliver = vi.fn(async (_message: OutboxMessage, delivery: OutboxDelivery) => {
      await delivery.beforeStore(true);
      throw Object.assign(new Error("Upload timed out"), { reference: "timeout/upload" });
    });
    const store = new OutboxStore({
      storage: null,
      randomId: () => "post-store",
      deliver,
      describeError: String,
    });
    await store.load();
    const unsubscribe = store.subscribe(() => {
      if (store.snapshot().messages[0]?.state === "failed") failed.resolve();
    });
    try {
      store.setOnline(new Set(["server"]));
      store.add({ kind: "agent", serverId: "server", agentId: "agent" }, input);
      await failed.promise;
      store.setOnline(new Set());
      store.setOnline(new Set(["server"]));
      expect(store.snapshot().messages[0]?.state).toBe("failed");
      expect(deliver).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("keeps a host-rejected attachment failed on reconnect", async () => {
    const failed = Promise.withResolvers<void>();
    const deliver = vi.fn(async () => {
      throw new Error("The host rejected the attachment.");
    });
    const store = new OutboxStore({
      storage: null,
      randomId: () => "rejected-att",
      deliver,
      describeError: String,
    });
    await store.load();
    const unsubscribe = store.subscribe(() => {
      if (store.snapshot().messages[0]?.state === "failed") failed.resolve();
    });
    try {
      store.setOnline(new Set(["server"]));
      store.add({ kind: "agent", serverId: "server", agentId: "agent" }, input);
      await failed.promise;
      store.setOnline(new Set());
      store.setOnline(new Set(["server"]));
      expect(store.snapshot().messages[0]?.state).toBe("failed");
      expect(deliver).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });
});
