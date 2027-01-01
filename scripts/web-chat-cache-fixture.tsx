// Runs the real web client for `web-client-chat-cache-e2e.ts`: the sign-in, the workspace and the cache.
// Two hosts of the preview stand in for the servers. The script holds their chat pages, so an answer can
// come after the user left, lost access or signed out.
import type { ConversationMessage, ConversationPage } from "@pokebots/contracts/ipc";
import { referenceFrom } from "@pokebots/user-errors";
import { render } from "@solidjs/web";
import { WebApp } from "../src/renderer/src/features/web-client/WebApp";
import type { WebRuntimeFactory } from "../src/renderer/src/features/web-client/web-client-context";
import { WebHostRequestError } from "../src/renderer/src/features/web-client/web-host-connections";
import type { WebWorkspaceRuntime } from "../src/renderer/src/features/web-client/web-runtime";
import { requireFixture, STORY_AGENT_SUMMARIES } from "../src/renderer/src/preview/fixtures";
import { createMockPokebots } from "../src/renderer/src/preview/mock-pokebots";
import { mockWebRuntimeFor } from "../src/renderer/src/preview/mock-web-runtime";
import "../src/renderer/src/features/web-client/web-client.css";

const options = new URLSearchParams(window.location.search);
const CHATS = Number(options.get("chats") ?? 4);
/** Characters of a quoted original that no message on screen shows. It makes a page large. */
const PADDING = Number(options.get("padding") ?? 0);
const LONG_CHAT = 130;
const HOST_IDS = ["alpha", "beta"] as const;
const template = requireFixture(STORY_AGENT_SUMMARIES[0], "agent");

const agentsOf = (hostId: string) =>
  Array.from({ length: CHATS }, (_, index) => ({
    ...template,
    id: `${hostId}-${index}`,
    name: `${hostId === "alpha" ? "Alpha" : "Beta"}${index}`,
    threadId: `thread-${hostId}-${index}`,
    preview: "",
  }));

const text = (agentId: string, index: number) => `Secret body ${agentId} line ${index}.`;

function messages(agentId: string): ConversationMessage[] {
  // The first chat is longer than two pages, and its newest reply quotes its first message.
  const count = agentId.endsWith("-0") ? LONG_CHAT : 6;
  return Array.from({ length: count }, (_, index) => ({
    id: `${agentId}-m${index}`,
    turnId: `${agentId}-t${Math.floor(index / 2)}`,
    author: index % 2 === 0 ? "user" : "assistant",
    source: index % 2 === 0 ? "user" : "assistant",
    text: text(agentId, index),
    createdAt: new Date(Date.UTC(2026, 11, 20, 10, index)).toISOString(),
    status: "completed",
    ...(index === count - 2 ? { replyToMessageId: `${agentId}-m${count === 6 ? 3 : 0}` } : {}),
  }));
}

// They stay when the workspace mounts again after a sign-in, as the real hosts do.
const hosts = HOST_IDS.map((hostId) => {
  const agents = agentsOf(hostId);
  const mock = createMockPokebots({ agents });
  for (const agent of agents)
    mock.updateConversationSnapshot(agent.id, (snapshot) => {
      snapshot.threadId = agent.threadId;
      snapshot.activeTurnId = null;
      snapshot.messages = messages(agent.id);
    });
  return { hostId, agents, mock, listed: true, hiddenAgents: new Set<string>() };
});
type Host = (typeof hosts)[number];
const hostOf = (id: string): Host =>
  requireFixture(
    hosts.find((host) => id.startsWith(host.hostId)),
    id,
  );

let gate: PromiseWithResolvers<void> | null = null;
let heldReads = 0;
let reads: string[] = [];
let openHost: Host = requireFixture(hosts[0], "host");
let events: Parameters<WebRuntimeFactory>[1] | null = null;
const refused = new Map<string, number>();
const streams = new Map<string, { turnId: string; messageId: string; text: string }>();

async function answer(page: ConversationPage): Promise<ConversationPage> {
  const waiting = gate;
  if (!waiting) return page;
  heldReads += 1;
  await waiting.promise;
  heldReads -= 1;
  return page;
}

/** The host page. It carries the quoted originals that are not on it, as the real host does. */
function withReferences(agentId: string, page: ConversationPage): ConversationPage {
  const all = hostOf(agentId).mock.readConversationSnapshot(agentId).messages;
  const references: ConversationPage["references"] = {};
  for (const { replyToMessageId: id } of page.messages) {
    const original =
      id && !page.messages.some((message) => message.id === id) && all.find((message) => message.id === id);
    if (id && original) references[id] = original;
  }
  if (PADDING > 0) {
    const first = requireFixture(all[0], "message");
    references.padding = { ...first, id: "padding", text: `${agentId} `.padEnd(PADDING, "x") };
  }
  return { ...page, references };
}

const createRuntime: WebRuntimeFactory = (_accountId, runtimeEvents) => {
  events = runtimeEvents;
  const runtimes = new Map<Host, WebWorkspaceRuntime>(
    hosts.map((host) => [
      host,
      mockWebRuntimeFor(host.mock, {
        ...runtimeEvents,
        event: (_id, event) => {
          if (events === runtimeEvents && openHost === host) runtimeEvents.event(host.hostId, event);
        },
        connection: () => undefined,
      }),
    ]),
  );
  const own: Partial<WebWorkspaceRuntime> = {
    listHosts: async () =>
      hosts
        .filter((host) => host.listed)
        .map(({ hostId }) => ({
          hostId,
          name: hostId === "alpha" ? "Alpha server" : "Beta server",
          logoKey: null,
          devicePublicKey: `key-${hostId}`,
          membershipId: `member-${hostId}`,
          role: "owner",
        })),
    connect: async (host, ...rest) => {
      openHost = hostOf(host.hostId);
      const runtime = requireFixture(runtimes.get(openHost), host.hostId);
      const capabilities = await runtime.connect(host, ...rest);
      runtimeEvents.connection({ hostId: host.hostId, state: "online", message: null });
      // The status connections of the real client give the sidebar the agents of the other servers.
      for (const other of hosts) if (other.listed) runtimeEvents.hostAgentsChanged?.(other.hostId, listedAgents(other));
      return capabilities;
    },
    disconnect: async () => undefined,
    // The mocks outlive a sign-out.
    dispose: async () => undefined,
    listAgents: async () => listedAgents(openHost),
    conversation: async (agentId, before) => {
      if (before === undefined) reads.push(agentId);
      const page = await requireFixture(runtimes.get(hostOf(agentId)), agentId).conversation(agentId, before);
      const answered = await answer(withReferences(agentId, page));
      const status = refused.get(agentId);
      if (status) throw new WebHostRequestError("Refused.", referenceFrom("http", status));
      return answered;
    },
    conversationAround: async (agentId, messageId, limit = 50) => {
      const snapshot = hostOf(agentId).mock.readConversationSnapshot(agentId);
      const index = snapshot.messages.findIndex((message) => message.id === messageId);
      const start = Math.max(0, index - Math.floor(limit / 2));
      const part = snapshot.messages.slice(start, start + limit);
      return withReferences(agentId, {
        ...snapshot,
        messages: part,
        references: {},
        pageInfo: { hasOlder: start > 0, olderCursor: start > 0 ? (part[0]?.id ?? null) : null },
      });
    },
  };
  const base = requireFixture(runtimes.get(openHost), "runtime");
  return new Proxy(base, {
    get: (_target, key) => {
      const open = requireFixture(runtimes.get(openHost), "runtime");
      const isMethod = (name: PropertyKey): name is keyof WebWorkspaceRuntime => name in own || name in open;
      return isMethod(key) ? (own[key] ?? open[key]) : undefined;
    },
  });
};

const listedAgents = (host: Host) => host.agents.filter((agent) => !host.hiddenAgents.has(agent.id));

window.chatCache = {
  takeReads: () => {
    const taken = reads;
    reads = [];
    return taken;
  },
  hold: () => {
    gate ??= Promise.withResolvers<void>();
  },
  release: async () => {
    const count = heldReads;
    gate?.resolve();
    gate = null;
    // The client applies the answers and draws before the script looks.
    await new Promise((done) => setTimeout(done, 0));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return count;
  },
  held: () => heldReads,
  stream: (agentId, delta) => {
    const { mock } = hostOf(agentId);
    const createdAt = "2026-12-21T10:00:00.000Z";
    const stream = streams.get(agentId) ?? { turnId: `${agentId}-live`, messageId: `${agentId}-reply`, text: "" };
    const threadId = `thread-${agentId}`;
    if (!streams.has(agentId)) mock.emitAgentEvent({ type: "turn-started", agentId, threadId, turnId: stream.turnId });
    stream.text += delta;
    streams.set(agentId, stream);
    mock.emitConversationDelta({
      agentId,
      threadId,
      turnId: stream.turnId,
      messageId: stream.messageId,
      delta,
      createdAt,
    });
  },
  finishStream: (agentId) => {
    const stream = requireFixture(streams.get(agentId), "stream");
    const { mock } = hostOf(agentId);
    streams.delete(agentId);
    mock.updateConversationSnapshot(agentId, (snapshot) => {
      snapshot.activeTurnId = null;
      snapshot.messages = [
        ...snapshot.messages.filter((message) => message.id !== stream.messageId),
        {
          id: stream.messageId,
          turnId: stream.turnId,
          author: "assistant",
          source: "assistant",
          text: stream.text,
          createdAt: "2026-12-21T10:00:00.000Z",
          status: "completed",
        },
      ];
    });
    mock.emitAgentEvent({
      type: "turn-completed",
      agentId,
      threadId: `thread-${agentId}`,
      turnId: stream.turnId,
      status: "completed",
    });
  },
  refuse: (agentId, status) => {
    refused.set(agentId, status);
  },
  revokeOpen: () =>
    events?.connection({ hostId: openHost.hostId, state: "offline", message: null, code: "session_revoked" }),
  revokeClosed: (hostId) => events?.hostSessionRevoked?.(hostId),
  listHost: (hostId, listed) => {
    hostOf(hostId).listed = listed;
  },
  listAgent: (agentId, listed) => {
    const host = hostOf(agentId);
    if (listed) host.hiddenAgents.delete(agentId);
    else host.hiddenAgents.add(agentId);
    events?.event(host.hostId, { type: "agents-changed", agents: listedAgents(host) });
  },
  agentStatusChanged: () => events?.event(openHost.hostId, { type: "agents-changed", agents: listedAgents(openHost) }),
};

const root = document.createElement("div");
root.id = "root";
document.body.append(root);
render(() => <WebApp createRuntime={createRuntime} />, root);
