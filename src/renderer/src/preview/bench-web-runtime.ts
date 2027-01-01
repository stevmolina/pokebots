import type { ConversationMessage, ResponseStyle } from "@pokebots/contracts/ipc";
import { rememberServerPersonality } from "../features/servers/server-personality";
import type { WebRuntimeFactory } from "../features/web-client/web-client-context";
import type { WebWorkspaceRuntime } from "../features/web-client/web-runtime";
import { createMockPokebots } from "./mock-pokebots";
import { mockWebRuntimeFor } from "./mock-web-runtime";

/**
 * The mock host for `bun run perf:web` (`scripts/web-client-perf-e2e.ts`) and
 * `scripts/web-client-conversation-trim-e2e.ts`. The first agent has a long conversation, and the
 * scripts stream a reply into it and count the host requests that the web client makes. The scripts
 * read the driver from `globalThis.openbotWebBench`.
 */
interface WebBench {
  /** Resolves when the host has the long conversation. */
  ready: Promise<string>;
  /** Host requests per runtime method since the last reset. `conversationOlder` counts older-page reads. */
  calls: Record<string, number>;
  /** The names of the agent with the long conversation and of another agent, set when `ready` resolves. */
  agentNames: { open: string; other: string };
  resetCalls: () => void;
  holdOlder: () => void;
  releaseOlder: () => void;
  /** Resolves when no host request is running for one macrotask. */
  idle: () => Promise<void>;
  /**
   * One turn: start, `tokens` stream chunks in separate tasks, final page, completion. The turn is
   * in the open conversation, or with `other` in the conversation of another agent. With `gapMs`, the
   * chunks arrive that many milliseconds apart, as from a model, not in a burst.
   */
  stream: (tokens: number, marker: string, other?: boolean, gapMs?: number) => Promise<void>;
  /**
   * Adds `count` messages, `<prefix> <index>: ...`, to the conversation of another agent on the host
   * only, with no event, as when they arrive while that conversation is not open.
   */
  append: (count: number, prefix: string) => void;
  /** Sets the response style that the client read from the host. Call it after `idle`. */
  setStyle: (style: ResponseStyle) => void;
  /**
   * Holds the next reads of a latest page. Each held read keeps the page from the time of its request,
   * so it is older than the text that arrives before the release.
   */
  holdLatest: () => void;
  releaseLatest: () => void;
  /** Reads the open conversation again, as after an event of the host. */
  readAgain: () => void;
  /**
   * A reply that the script writes step by step in the open conversation. `startReply` starts a turn
   * and stores the empty message with `itemType`; without a type, no page describes the message. With
   * `routine`, a routine run starts the turn. Gives the id of the message.
   */
  startReply: (itemType?: string, routine?: boolean) => Promise<string>;
  /** Starts a reply that only text events tell of, as on a slow link whose page did not come yet. */
  startUnread: (itemType: string) => string;
  write: (delta: string) => void;
  endReply: (status: "completed" | "interrupted", itemType?: string) => Promise<void>;
}

const SEEDED_MESSAGES = 160;
const START = Date.parse("2026-10-01T09:00:00.000Z");

function seededText(index: number): string {
  if (index % 2 === 0)
    return `Question ${index}: can you check the release notes and the open issues for item ${index}?`;
  const body = [
    `Here is what I found for item ${index - 1}.`,
    "",
    `- **Status:** the change is ready, with ${index} files touched.`,
    "- **Risk:** low; the tests pass on every platform.",
    "",
  ];
  if (index % 6 === 1) body.push("```ts", `export const item${index} = { id: ${index}, ready: true };`, "```", "");
  body.push("I will keep watching the build and tell you when it finishes.");
  return body.join("\n");
}

function token(index: number): string {
  if (index % 40 === 39) return "\n\n";
  return `word${index % 97} `;
}

function replyMessage(
  id: string,
  turnId: string,
  createdAt: string,
  itemType: string | undefined,
): ConversationMessage {
  return {
    id,
    turnId,
    author: "assistant",
    source: "assistant",
    ...(itemType === undefined ? {} : { itemType }),
    text: "",
    createdAt,
    status: "streaming",
  };
}

const nextTask = () =>
  new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });

export const createBenchWebRuntime: WebRuntimeFactory = (_accountId, events) => {
  const mock = createMockPokebots();
  const base = mockWebRuntimeFor(mock, events);
  const calls: Record<string, number> = {};
  let running = 0;
  let olderGate: Promise<void> | undefined;
  let releaseOlder: (() => void) | undefined;
  let latestGate: Promise<void> | undefined;
  let releaseLatest: (() => void) | undefined;
  let resolveReady: (agentId: string) => void = () => {};
  const ready = new Promise<string>((resolve) => {
    resolveReady = resolve;
  });
  let agentId = "";
  let otherAgentId = "";
  const agentNames = { open: "", other: "" };

  async function seed(): Promise<void> {
    const [agent, other] = await mock.api.agent.listAgents();
    if (!agent || !other) throw new Error("The mock host needs two agents.");
    agentId = agent.id;
    otherAgentId = other.id;
    agentNames.open = agent.name;
    agentNames.other = other.name;
    mock.updateConversationSnapshot(agentId, (snapshot) => {
      const messages: ConversationMessage[] = [];
      for (let index = 0; index < SEEDED_MESSAGES; index++) {
        const user = index % 2 === 0;
        messages.push({
          id: `bench-${index}`,
          turnId: `bench-turn-${Math.floor(index / 2)}`,
          author: user ? "user" : "assistant",
          source: user ? "user" : "assistant",
          text: seededText(index),
          createdAt: new Date(START + index * 60_000).toISOString(),
          status: "completed",
        });
      }
      snapshot.messages = messages;
      snapshot.activeTurnId = null;
    });
    resolveReady(agentId);
  }

  // Count each host request on the paths the script measures, and track the ones that run, so the
  // script can wait for quiet.
  function counted<Args extends unknown[], Result>(
    name: string,
    call: (...args: Args) => Promise<Result>,
  ): (...args: Args) => Promise<Result> {
    return async (...args) => {
      calls[name] = (calls[name] ?? 0) + 1;
      running += 1;
      try {
        return await call(...args);
      } finally {
        running -= 1;
      }
    };
  }
  const runtime: WebWorkspaceRuntime = {
    ...base,
    // The fixture seeds the conversation before the web client reads it.
    connect: counted("connect", async (...args) => {
      await seed();
      return base.connect(...args);
    }),
    listHosts: counted("listHosts", base.listHosts),
    listAgents: counted("listAgents", base.listAgents),
    conversation: counted("conversation", async (id, before) => {
      if (before !== undefined) {
        calls.conversationOlder = (calls.conversationOlder ?? 0) + 1;
        await olderGate;
        return base.conversation(id, before);
      }
      const page = await base.conversation(id);
      await latestGate;
      return page;
    }),
    conversationReads: counted("conversationReads", base.conversationReads),
    markRead: counted("markRead", base.markRead),
    queue: counted("queue", base.queue),
    status: counted("status", base.status),
    models: counted("models", base.models),
    ...(base.getSidebarLayout && { getSidebarLayout: counted("getSidebarLayout", base.getSidebarLayout) }),
    ...(base.accountUsage && { accountUsage: counted("accountUsage", base.accountUsage) }),
  };

  async function idle(): Promise<void> {
    for (let quiet = 0; quiet < 3; ) {
      await nextTask();
      quiet = running === 0 ? quiet + 1 : 0;
    }
  }

  async function stream(tokens: number, marker: string, other = false, gapMs = 0): Promise<void> {
    const target = other ? otherAgentId : agentId;
    const threadId = mock.readConversationSnapshot(target).threadId ?? `thread-${target}`;
    const turnId = `bench-stream-${Date.now()}`;
    const messageId = `${turnId}-reply`;
    const createdAt = new Date().toISOString();
    mock.emitAgentEvent({ type: "turn-started", agentId: target, threadId, turnId });
    // As on a host: the message exists, with its type, before its text arrives.
    mock.updateConversationSnapshot(target, (snapshot) => {
      snapshot.activeTurnId = turnId;
      snapshot.messages = [...snapshot.messages, replyMessage(messageId, turnId, createdAt, "final_answer")];
    });
    await idle();
    let text = "";
    for (let index = 0; index < tokens; index++) {
      const delta = index === tokens - 1 ? marker : token(index);
      text += delta;
      mock.emitConversationDelta({ agentId: target, threadId, turnId, messageId, delta, createdAt });
      await (gapMs > 0 ? new Promise<void>((done) => setTimeout(done, gapMs)) : nextTask());
    }
    mock.updateConversationSnapshot(target, (snapshot) => {
      snapshot.activeTurnId = null;
      snapshot.messages = snapshot.messages.map((message) =>
        message.id === messageId ? { ...message, text, status: "completed" } : message,
      );
    });
    mock.emitAgentEvent({ type: "turn-completed", agentId: target, threadId, turnId, status: "completed" });
    await idle();
  }

  let reply: { threadId: string; turnId: string; message: ConversationMessage; text: string } | undefined;
  let replies = 0;

  async function startReply(itemType?: string, routine = false): Promise<string> {
    replies += 1;
    const turnId = `bench-reply-turn-${replies}`;
    const threadId = mock.readConversationSnapshot(agentId).threadId ?? `thread-${agentId}`;
    // Claude, Pi and the ACP agents give text the ID of a note until the next step names it.
    const id = itemType === "agentMessage" ? `${turnId}:narration:0` : `bench-reply-${replies}`;
    const message = replyMessage(id, turnId, new Date().toISOString(), itemType);
    reply = { threadId, turnId, message, text: "" };
    mock.emitAgentEvent({ type: "turn-started", agentId, threadId, turnId });
    mock.updateConversationSnapshot(agentId, (snapshot) => {
      snapshot.activeTurnId = turnId;
      if (routine)
        snapshot.messages = [
          ...snapshot.messages,
          {
            id: `${message.id}-run`,
            turnId,
            author: "user",
            source: "user",
            text: "Check the build.",
            createdAt: message.createdAt,
            status: "completed",
            routine: {
              routineId: "bench-routine",
              runId: `${message.id}-run`,
              name: "Check the build",
              scheduledFor: message.createdAt,
            },
          },
        ];
      if (itemType !== undefined) snapshot.messages = [...snapshot.messages, message];
    });
    await idle();
    return message.id;
  }

  function startUnread(itemType: string): string {
    replies += 1;
    const turnId = `bench-reply-turn-${replies}`;
    const threadId = mock.readConversationSnapshot(agentId).threadId ?? `thread-${agentId}`;
    const message = replyMessage(`bench-reply-${replies}`, turnId, new Date().toISOString(), itemType);
    reply = { threadId, turnId, message, text: "" };
    mock.emitAgentEvent({ type: "turn-started", agentId, threadId, turnId });
    return message.id;
  }

  function write(delta: string): void {
    if (!reply) throw new Error("Call startReply first.");
    reply.text += delta;
    const { threadId, turnId, message } = reply;
    mock.emitConversationDelta({
      agentId,
      threadId,
      turnId,
      messageId: message.id,
      delta,
      createdAt: message.createdAt,
      ...(message.itemType ? { itemType: message.itemType } : {}),
    });
  }

  async function endReply(status: "completed" | "interrupted", itemType?: string): Promise<void> {
    if (!reply) throw new Error("Call startReply first.");
    const { threadId, turnId, text } = reply;
    const message = { ...reply.message, itemType: itemType ?? reply.message.itemType ?? "final_answer", text, status };
    reply = undefined;
    mock.updateConversationSnapshot(agentId, (snapshot) => {
      snapshot.activeTurnId = null;
      snapshot.messages = [...snapshot.messages.filter((entry) => entry.id !== message.id), message];
    });
    mock.emitAgentEvent({ type: "turn-completed", agentId, threadId, turnId, status });
    await idle();
  }

  function append(count: number, prefix: string): void {
    const createdAt = new Date().toISOString();
    mock.updateConversationSnapshot(otherAgentId, (snapshot) => {
      const added: ConversationMessage[] = [];
      for (let index = 0; index < count; index++) {
        added.push({
          id: `bench-${prefix}-${index}`,
          turnId: `bench-${prefix}-turn-${index}`,
          author: "assistant",
          source: "assistant",
          text: `${prefix} ${index}: the build is still running.`,
          createdAt,
          status: "completed",
        });
      }
      snapshot.messages = [...snapshot.messages, ...added];
    });
  }

  const bench: WebBench = {
    ready,
    calls,
    agentNames,
    resetCalls: () => {
      for (const name of Object.keys(calls)) delete calls[name];
    },
    holdOlder: () => {
      olderGate = new Promise<void>((resolve) => {
        releaseOlder = resolve;
      });
    },
    releaseOlder: () => {
      releaseOlder?.();
      olderGate = undefined;
      releaseOlder = undefined;
    },
    idle,
    stream,
    append,
    setStyle: (style) => rememberServerPersonality("preview-host", { responseStyle: style }),
    holdLatest: () => {
      latestGate = new Promise<void>((resolve) => {
        releaseLatest = resolve;
      });
    },
    releaseLatest: () => {
      releaseLatest?.();
      latestGate = undefined;
      releaseLatest = undefined;
    },
    readAgain: () => mock.emitAgentEvent({ type: "conversation", snapshot: mock.readConversationSnapshot(agentId) }),
    startReply,
    startUnread,
    write,
    endReply,
  };
  Object.assign(globalThis, { pokebotsWebBench: bench });
  return runtime;
};
