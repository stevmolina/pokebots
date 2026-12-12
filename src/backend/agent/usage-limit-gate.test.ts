// A restart must not forget the plan limits that name a reset, or each agent returns to a limited
// model and fails one turn there.
import type { AgentSummary } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UsageLimitGate, type UsageLimitHooks } from "./usage-limit-gate";
import type { PersistedLimit, UsageLimitStorage } from "./usage-limit-store";

const agent: AgentSummary = {
  id: "agent-1",
  provider: "codex",
  name: "Agent",
  title: "",
  description: "",
  notifications: true,
  model: "gpt-6-luna",
  reasoningEffort: "medium",
  threadId: "openbot-thread-agent-1",
  workspacePath: "/tmp/agent-1",
  preview: "",
  updatedAt: "2026-12-01T00:00:00.000Z",
  avatarSeed: "agent-1",
  avatarHue: null,
  avatarUrl: null,
};

function memoryStorage(initial: PersistedLimit[] = []) {
  const saved: { current: readonly PersistedLimit[] } = { current: initial };
  const storage: UsageLimitStorage = {
    load: () => Effect.succeed(saved.current),
    save: (limits) =>
      Effect.sync(() => {
        saved.current = limits;
      }),
  };
  return { saved, storage };
}

function gateOn(storage: UsageLimitStorage) {
  const hooks: UsageLimitHooks = {
    emit: () => {},
    emitRuntimeSnapshot: () => {},
    scheduleDrain: () => {},
    readUsage: () => Effect.succeed(null),
    held: () => Effect.void,
    released: () => Effect.void,
  };
  // The gate reads agents from the store only to find the one that a refusal names.
  return new UsageLimitGate({ store: { list: () => [agent] }, hooks, storage });
}

const inAnHour = () => Math.floor(Date.now() / 1_000) + 3_600;

afterEach(() => vi.useRealTimers());

describe("UsageLimitGate persistence", () => {
  it("saves a limit that names its reset and holds it after a restart", async () => {
    const resetsAt = inAnHour();
    const { saved, storage } = memoryStorage();
    const first = gateOn(storage);
    await Effect.runPromise(first.reached("agent-1", resetsAt));
    await vi.waitFor(() =>
      expect(saved.current).toEqual([{ provider: "codex", accountId: null, model: "gpt-6-luna", resetsAt }]),
    );
    await Effect.runPromise(first.dispose());

    const second = gateOn(storage);
    expect(second.mayDrain("agent-1")).toBe(true);
    await Effect.runPromise(second.restore());
    expect(second.mayDrain("agent-1")).toBe(false);
    await Effect.runPromise(second.dispose());
  });

  it("drops a limit whose reset has passed", async () => {
    const { storage } = memoryStorage([
      { provider: "codex", accountId: null, model: "gpt-6-luna", resetsAt: Math.floor(Date.now() / 1_000) - 60 },
    ]);
    const gate = gateOn(storage);
    await Effect.runPromise(gate.restore());
    expect(gate.mayDrain("agent-1")).toBe(true);
    await Effect.runPromise(gate.dispose());
  });

  it("releases a restored limit at its reset and saves the empty list", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const resetsAt = Math.floor(Date.now() / 1_000) + 60;
    const { saved, storage } = memoryStorage([{ provider: "codex", accountId: null, model: "gpt-6-luna", resetsAt }]);
    const gate = gateOn(storage);
    await Effect.runPromise(gate.restore());
    expect(gate.mayDrain("agent-1")).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000 + 31_000);
    await vi.waitFor(() => expect(gate.mayDrain("agent-1")).toBe(true));
    await vi.waitFor(() => expect(saved.current).toEqual([]));
    await Effect.runPromise(gate.dispose());
  });

  it("lets a message to a thread try a held model once", async () => {
    const gate = gateOn(memoryStorage().storage);
    await Effect.runPromise(gate.reached("agent-1", inAnHour()));
    expect(gate.holdsRuntime(agent)).toBe(true);
    gate.retryRuntime(agent);
    expect(gate.holdsRuntime(agent)).toBe(false);
    gate.runtimeTryStarted(agent);
    expect(gate.holdsRuntime(agent)).toBe(true);
    await Effect.runPromise(gate.dispose());
  });
});
