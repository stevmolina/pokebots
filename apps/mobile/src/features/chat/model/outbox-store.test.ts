import { describe, expect, it, vi } from "vitest";
import { decodePersistedOutbox, type OutboxMessage, type OutboxTarget, outboxTargetKey } from "./outbox";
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
