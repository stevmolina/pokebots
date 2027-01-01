import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, AgentSummary } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentClient } from "../agent-client";
import { AgentStore } from "../agent-store";
import { AgentThreadStore } from "../agent-threads/agent-thread-store";
import { AgentWaitStore } from "../agent-waits/agent-wait-store";
import { AgentWaits } from "../agent-waits/agent-waits";
import { runCauseEffect } from "../effect-boundary";
import { MailboxStore } from "../mailbox-store";
import { PokebotsDatabase } from "../pokebots-database";
import { NO_PROVIDER_CREDENTIALS } from "../provider-drivers";
import { RoutineTimer } from "../routine-timer";
import { AgentMemories } from "./agent-memories";
import { brainLookupFor } from "./brain-start-context";
import { ContextCompaction } from "./context-compaction";
import { ConversationRuntime } from "./conversation-runtime";
import { DrainScheduler } from "./drain-scheduler";
import { DuplicationGate } from "./duplication-gate";
import { MailboxSync } from "./mailbox-sync";
import { MemoryHold } from "./memory-hold";
import { PlanContinuation } from "./plan-continuation";
import { ProfileSave } from "./profile-save";
import { ProviderOperationFailed, ProviderRuntime } from "./provider-runtime";
import { RoutineScheduler } from "./routine-scheduler";
import { ThreadLifecycle } from "./thread-lifecycle";
import { UsageLimitGate } from "./usage-limit-gate";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

function makeAgent(id: string, root: string): AgentSummary & { threadId: string } {
  return {
    id,
    provider: "codex",
    name: "Alice",
    title: "Alice",
    description: "",
    notifications: true,
    model: "gpt-5.6-luna",
    reasoningEffort: "medium",
    threadId: `openbot-thread-${id}`,
    workspacePath: root,
    preview: "",
    updatedAt: "2026-12-30T10:00:00.000Z",
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
  };
}

class FakeAgentClient extends EventEmitter implements AgentClient {
  readonly provider = "codex" as const;
  readonly running = true;
  start(): void {}
  stop() {
    return Effect.void;
  }
  request<T>(_method: string, _params?: unknown): Effect.Effect<T, never> {
    return Effect.die(new Error("unexpected request"));
  }
  notify(_method: string, _params?: unknown): void {}
  respond(_id: string | number, _result: unknown): void {}
  respondError(_id: string | number, _error: { code: number; message: string }): void {}
}

async function createFixture(options: {
  ensureAgentClient: () => Effect.Effect<AgentClient, ProviderOperationFailed>;
  brainStartContext?: (input: {
    agent: AgentSummary;
    question: string;
  }) => Effect.Effect<{ kind: "text"; text: string } | null>;
}) {
  const root = await mkdtemp(join(tmpdir(), "openbot-drain-side-thread-"));
  const database = new PokebotsDatabase(root);
  cleanup.push(async () => {
    database.close();
    await rm(root, { recursive: true, force: true });
  });
  await runCauseEffect(database.initialize());

  const alice = makeAgent("alice", root);
  database.replaceAgents("seed", [alice], "agents.updated");

  const agentStore = new AgentStore(root, root, database);
  await runCauseEffect(agentStore.initialize());
  const mailbox = new MailboxStore(root, join(root, "shared"), database);
  await runCauseEffect(mailbox.initialize());
  const threadStore = new AgentThreadStore(database);
  const taskRecord = threadStore.create({
    agentId: alice.id,
    title: "Side thread",
    titleSource: "auto",
    origin: "agent",
  });

  const events: AgentEvent[] = [];
  const conversation = new ConversationRuntime(
    agentStore,
    (event) => events.push(event),
    () => [alice],
  );
  const timer = new RoutineTimer(
    () => [],
    () => false,
    vi.fn(),
  );
  const waits = new AgentWaits({
    store: new AgentWaitStore({ database }),
    mailbox,
    hooks: {
      emit: (event) => events.push(event),
      ownsRoutine: () => false,
      hasRoutine: () => false,
      requireKnownAgent: vi.fn(),
    },
  });
  const routines = new RoutineScheduler({
    store: agentStore,
    mailbox,
    conversation,
    timer,
    waits,
    hooks: {
      emit: (event) => events.push(event),
      emitError: vi.fn(),
      emitQueue: vi.fn(),
      scheduleDrain: vi.fn(),
      interrupt: () => Effect.void,
      awaitDrain: () => undefined,
      syncMailboxMessages: vi.fn(),
      listAgents: () => [alice],
      excludedAgents: () => new Set(),
      isRunning: () => false,
      usageLimited: () => false,
      routineThread: () => Effect.succeed(null),
      openThread: () => null,
      routineDeleted: () => Effect.void,
    },
  });
  const mailboxSync = new MailboxSync({
    database,
    mailbox,
    conversation,
    routines,
    scope: () => {
      throw new Error("unused");
    },
    hooks: {
      emit: (event) => events.push(event),
      emitError: vi.fn(),
      queueHold: () => null,
      threadRequestsChanged: vi.fn(),
    },
  });
  const providers = new ProviderRuntime({
    offProviders: [],
    conversation,
    emit: (event) => events.push(event),
    emitError: vi.fn(),
    requestTimeoutMs: 2_500,
    preferredProvider: "codex",
    clientFactory: null,
    bundledExecutables: {},
    credentials: NO_PROVIDER_CREDENTIALS,
    redactMcp: (text) => text,
    hooks: {
      bindClient: vi.fn(),
      onProvidersReady: () => Effect.void,
      onProviderLost: vi.fn(),
      onClientStopped: () => Effect.void,
      isStopping: () => false,
      isProviderBusy: () => false,
      isAgentBusy: () => false,
      isProviderAssigned: () => true,
      onAgentClientLost: () => Effect.void,
      sharedRoot: () => join(root, "shared"),
      onProviderResumed: vi.fn(),
      onProviderActivated: () => Effect.void,
      captureConfigRevision: () => 0,
    },
  });
  vi.spyOn(providers, "ensureAgentClient").mockImplementation(() => options.ensureAgentClient());
  vi.spyOn(providers, "agentClientRunning").mockReturnValue(false);
  vi.spyOn(providers, "agentClientCurrent").mockReturnValue(false);
  vi.spyOn(providers, "signInRequired").mockReturnValue(false);
  vi.spyOn(providers, "status").mockReturnValue({
    phase: "ready",
    cliVersion: null,
    auth: { kind: "chatgpt", email: null },
    providers: [],
    capabilities: { chat: "ready", browser: "ready", computerUse: "ready" },
    message: null,
    fullAccess: true,
  });
  vi.spyOn(providers, "accountModels").mockReturnValue([]);
  vi.spyOn(providers, "listModels").mockReturnValue([]);

  const memories = new AgentMemories({
    store: agentStore,
    conversation,
    emit: (event) => events.push(event),
    emitError: vi.fn(),
    limit: () => 50,
  });
  const compaction = new ContextCompaction({
    store: agentStore,
    providers,
    emitError: vi.fn(),
    scheduleDrain: vi.fn(),
    rotateSession: () => Effect.succeed(null),
    loadSession: () => Effect.succeed(false),
    agentForThread: (agent) => agent,
    rotatesSession: () => false,
    isStopping: () => false,
  });
  const threads = new ThreadLifecycle({
    store: agentStore,
    mailbox,
    conversation,
    memories,
    compaction,
    hooks: {
      logRecovery: vi.fn(),
      logReleaseFailure: vi.fn(),
      reportMcpDrops: vi.fn(),
      logHandoffReadFailure: vi.fn(),
    },
  });
  vi.spyOn(threads, "applyPendingRuntimeRefresh").mockReturnValue(Effect.void);
  vi.spyOn(threads, "holdRuntimeRefresh").mockReturnValue(() => {});
  vi.spyOn(threads, "ensureThread").mockReturnValue(Effect.succeed(taskRecord.threadId));
  vi.spyOn(threads, "consumePendingHandoff").mockReturnValue(undefined);
  vi.spyOn(threads, "deletePendingHandoff").mockReturnValue(Effect.void);
  vi.spyOn(threads, "requestWithArchivedThreadRecovery").mockImplementation(
    (_agent, _client, _threadId, _method, buildParams) => {
      buildParams();
      return Effect.succeed({ turn: { id: "turn-1" } });
    },
  );
  const duplication = new DuplicationGate({
    store: agentStore,
    mailbox,
    conversation,
    memories,
    routines,
    hooks: {
      emit: (event) => events.push(event),
      listAgents: () => [alice],
      deleteAgentData: () => Effect.void,
      hasAttentionFor: () => false,
      scheduleDrain: vi.fn(),
    },
  });
  const profileSave = new ProfileSave(agentStore, {
    create: () => Effect.succeed(alice),
    changed: vi.fn(),
    delete: () => Effect.void,
  });
  const memory = new MemoryHold({
    memory: null,
    hooks: {
      scheduleAll: vi.fn(),
      retryWaiting: vi.fn(),
      releaseIdleThreads: () => Effect.void,
      releaseQuietBackgroundThreads: () => Effect.void,
      emitError: vi.fn(),
    },
  });
  const usageLimits = new UsageLimitGate({
    store: { list: () => [alice] },
    hooks: {
      emit: (event) => events.push(event),
      emitRuntimeSnapshot: vi.fn(),
      scheduleDrain: vi.fn(),
      readUsage: () => Effect.succeed(null),
      held: () => Effect.void,
      released: () => Effect.void,
    },
  });
  const planContinuation = new PlanContinuation({ limit: 0 });
  cleanup.push(async () => {
    await Effect.runPromise(usageLimits.dispose());
  });

  const taskStartFailed = vi.fn();
  const drain = new DrainScheduler({
    memoryRecall: memories.recall,
    store: agentStore,
    mailbox,
    mailboxSync,
    conversation,
    providers,
    duplication,
    profileSave,
    compaction,
    routines,
    threads,
    memory,
    usageLimits,
    planContinuation,
    tasks: {
      threadId: (taskId) => (taskId === taskRecord.taskId ? taskRecord.threadId : null),
      openTaskIds: () => [taskRecord.taskId],
      limit: () => 4,
      oneTurnAtATime: () => false,
      isRoutineThread: () => false,
      startFailed: taskStartFailed,
    },
    hooks: {
      emitError: vi.fn(),
      isStopping: () => false,
      turnsHeldForRestart: () => false,
      isDeleting: () => false,
      servesModel: () => true,
      redactMcp: (text) => text,
      mayRunAgentTask: () => true,
      backgroundLaunchStopping: () => false,
      interruptStoppedLaunch: () => Effect.void,
      postAgentTaskResult: vi.fn(),
      tagReferences: () => ({ tab: () => null, thread: () => null }),
      requeueChannelDelivery: () => Effect.succeed(false),
      mayContinueOnBackup: () => false,
      mayFailOver: () => false,
      followUsageLimit: () => false,
      pendingRuntimeTaskIds: () => [],
      followPendingRuntime: () => false,
      followPendingTaskRuntime: () => false,
      followThreadUsageLimit: () => false,
      turnEnded: () => false,
      turnRestarting: vi.fn(),
      deliveriesStarting: vi.fn(),
      startRequestedNewChat: () => Effect.void,
      dropRequestedNewChat: vi.fn(),
      ...(options.brainStartContext ? { brainStartContext: options.brainStartContext } : {}),
      autoPlacement: () => ({ state: "ready", runOn: null }),
      commitAutoPlacement: vi.fn(),
      runnerStartRoom: () => 1,
      reserveHostTurn: () => () => {},
      turnRefusedAsFull: vi.fn(),
    },
  });

  const receipt = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "user" },
      taskId: taskRecord.taskId,
      recipientAgentIds: [alice.id],
      text: "Hello from the side thread",
      draftIds: [],
      replyToMessageId: null,
    }),
  );
  const firstDelivery = receipt.deliveries[0];
  if (!firstDelivery) throw new Error("Expected a queued delivery receipt.");
  const deliveryId = firstDelivery.id;
  const context = mailbox.getDelivery(deliveryId);
  if (!context) throw new Error("Expected the enqueued delivery context.");

  return { alice, mailbox, conversation, drain, taskRecord, deliveryId, context, events, taskStartFailed };
}

describe("DrainScheduler side-thread early user message publishing", () => {
  it("emits the user message before slow provider startup and keeps brain start context working", async () => {
    const providerEntered = Promise.withResolvers<void>();
    const releaseProvider = Promise.withResolvers<void>();
    let sawMessageBeforeProvider = false;
    let brainSawStartContext = false;

    const fixture = await createFixture({
      ensureAgentClient: () =>
        Effect.promise(async () => {
          const snapshot = fixture.conversation.loadedExecutionSnapshot(fixture.taskRecord.threadId);
          sawMessageBeforeProvider =
            snapshot?.messages.some(
              (message) => message.id === fixture.deliveryId && message.text === "Hello from the side thread",
            ) ?? false;
          providerEntered.resolve();
          await releaseProvider.promise;
          return new FakeAgentClient();
        }),
      brainStartContext: () => {
        const snapshot = fixture.conversation.loadedExecutionSnapshot(fixture.taskRecord.threadId);
        brainSawStartContext =
          brainLookupFor(snapshot?.messages ?? [], new Set([fixture.deliveryId]), "") === "chat-start";
        return Effect.succeed({ kind: "text", text: "Prior context" });
      },
    });

    const startPromise = runCauseEffect(fixture.drain.startDelivery(fixture.context));
    await providerEntered.promise;

    // Before provider startup finishes, the conversation event already carried the user message.
    expect(sawMessageBeforeProvider).toBe(true);
    const emittedConversation = fixture.events.find(
      (event): event is Extract<AgentEvent, { type: "conversation" }> =>
        event.type === "conversation" && event.snapshot.threadId === fixture.taskRecord.threadId,
    );
    expect(emittedConversation?.snapshot.messages.map((message) => message.id)).toContain(fixture.deliveryId);
    expect(
      emittedConversation?.snapshot.messages.find((message) => message.id === fixture.deliveryId)?.delivery?.status,
    ).toBe("starting");

    releaseProvider.resolve();
    await startPromise;

    expect(brainSawStartContext).toBe(true);
    const finalSnapshot = fixture.conversation.loadedExecutionSnapshot(fixture.taskRecord.threadId);
    if (!finalSnapshot) throw new Error("Expected the side-thread snapshot.");
    const copies = finalSnapshot.messages.filter((message) => message.id === fixture.deliveryId);
    expect(copies).toHaveLength(1);
    expect(copies[0]?.delivery?.status).toBe("running");
  });

  it("removes the early user message when the delivery returns to the queue before turn/start", async () => {
    const fixture = await createFixture({
      ensureAgentClient: () => {
        // Simulate a concurrent turn starting on the side thread while the provider starts.
        const snapshot = fixture.conversation.ensureSnapshot(fixture.alice.id, fixture.taskRecord.threadId);
        snapshot.activeTurnId = "other-turn";
        return Effect.succeed(new FakeAgentClient());
      },
    });

    await runCauseEffect(fixture.drain.startDelivery(fixture.context));

    expect(fixture.mailbox.getDelivery(fixture.deliveryId)?.delivery.status).toBe("queued");
    const snapshot = fixture.conversation.loadedExecutionSnapshot(fixture.taskRecord.threadId);
    expect(snapshot?.messages.some((message) => message.id === fixture.deliveryId)).toBe(false);
  });

  it("marks the early user message as failed when provider startup fails", async () => {
    const fixture = await createFixture({
      ensureAgentClient: () => Effect.fail(new ProviderOperationFailed({ cause: new Error("provider crashed") })),
    });

    await runCauseEffect(fixture.drain.startDelivery(fixture.context));

    expect(fixture.mailbox.getDelivery(fixture.deliveryId)?.delivery.status).toBe("failed");
    expect(fixture.taskStartFailed).toHaveBeenCalledWith(fixture.taskRecord.taskId, "provider crashed");
    const snapshot = fixture.conversation.loadedExecutionSnapshot(fixture.taskRecord.threadId);
    const entry = snapshot?.messages.find((message) => message.id === fixture.deliveryId);
    expect(entry?.delivery?.status).toBe("failed");
  });
});
