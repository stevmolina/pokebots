// Runs the desktop renderer with a joined server whose live chat pages are held by `saved-chats-e2e.ts`.
// The saved pages come from the main process in the app. Here they come from the fixture.
import type { ConversationMessage, ConversationPage, ServerSummary } from "@pokebots/contracts/ipc";
import { render } from "@solidjs/web";
import { App } from "../src/renderer/src/App";
import { STORY_AGENT_SUMMARIES, STORY_SERVERS } from "../src/renderer/src/preview/fixtures";
import { createMockPokebots } from "../src/renderer/src/preview/mock-pokebots";
import "../src/renderer/src/styles.css";

declare global {
  interface Window {
    savedChats: {
      /** Lets each held live page go, or fail. */
      release: (answer: "live" | "error") => void;
      liveReads: () => number;
      readMarks: () => string[];
      stream: (delta: string) => void;
      /** The main process deletes a copy when the host says that the chat is gone. */
      dropCopy: () => void;
      connect: (state: ServerSummary["state"]) => void;
      /** Lets the first reads of the workspace go, with `hold-workspace` in the address. */
      loadWorkspace: () => void;
    };
  }
}

const options = new URLSearchParams(window.location.search);
const AGENT = "research";
const SAVED_COUNT = 30;

function chatMessage(index: number): ConversationMessage {
  const fromUser = index % 2 === 0;
  return {
    id: `message-${index}`,
    turnId: `turn-${Math.floor(index / 2)}`,
    author: fromUser ? "user" : "assistant",
    text: `Line ${index} of the fixture chat. ${"It has enough words to fill the pane. ".repeat(3)}`,
    createdAt: new Date(Date.UTC(2026, 11, 20, 10, index)).toISOString(),
    status: "completed",
  };
}

function chatPage(count: number, revision: number): ConversationPage {
  return {
    agentId: AGENT,
    threadId: `thread-${AGENT}`,
    activeTurnId: null,
    revision,
    messages: Array.from({ length: count }, (_, index) => chatMessage(index)),
    references: {},
    pageInfo: { hasOlder: false, olderCursor: null },
  };
}

const [local, team] = STORY_SERVERS;
if (!team) throw new Error("Missing joined server fixture");
let servers: ServerSummary[] = [
  { ...local, active: false },
  {
    ...team,
    name: "Work server",
    active: true,
    state: options.get("state") === "offline" ? "offline" : "online",
    connectionSequence: 1,
    // As when Signal says that the computer of the server is off.
    ...(options.has("unreachable")
      ? { issue: { code: "network_unavailable" as const, message: "The computer is offline." } }
      : {}),
  },
];
const mock = createMockPokebots({ servers, agents: STORY_AGENT_SUMMARIES.slice(0, 2) });
const { api } = mock;
const offline = () => servers[1]?.state !== "online";

/** With `hold-workspace` the server is online, but its first reads are slow, as over a bad connection. */
const workspace = Promise.withResolvers<void>();
if (!options.has("hold-workspace")) workspace.resolve();

const { listAgents } = api.agent;
api.agent.listAgents = async (serverId) => {
  if (serverId === team.id) await workspace.promise;
  if (serverId === team.id && offline()) throw new Error("The server is offline.");
  return listAgents(serverId);
};
let streamed = 90;
let streamedText = "";
/** The page that the host has now: a read holds the text that streamed before the read, and no more. */
function livePage(): ConversationPage {
  const page = chatPage(SAVED_COUNT + 2, streamed);
  return {
    ...page,
    messages: page.messages.map((message, index) =>
      index === SAVED_COUNT + 1 ? { ...message, text: message.text + streamedText } : message,
    ),
  };
}
let copyGone = options.has("no-copy");
let live = Promise.withResolvers<void>();
let liveReads = 0;
const readMarks: string[] = [];
const { readConversationPage } = api.agent;
api.agent.readConversationPage = async (input, serverId) => {
  if (input.agentId !== AGENT) return readConversationPage(input, serverId);
  // A search result opens the page around its message. With `jump-fails` the host does not find it.
  if (input.anchor?.type === "around" && options.has("jump-fails")) throw new Error("The message is not available.");
  if ((input.limit ?? 0) > 1) liveReads += 1;
  const page = livePage();
  await live.promise;
  const newest = `message-${SAVED_COUNT + 1}`;
  // The newest message is unread until the renderer marks it.
  const readState = readMarks.length
    ? { unreadCount: 0, firstUnreadMessageId: null, throughMessageId: newest }
    : { unreadCount: 1, firstUnreadMessageId: newest, throughMessageId: `message-${SAVED_COUNT - 1}` };
  return { ...page, readState };
};
api.agent.readSavedConversationPage = async ({ agentId, taskId }) =>
  copyGone || agentId !== AGENT || taskId ? null : chatPage(SAVED_COUNT, 80);
if (options.has("jump-fails"))
  api.agent.searchConversationMessages = async () => ({
    results: [{ agentId: AGENT, message: chatMessage(3) }],
    total: 1,
    nextCursor: null,
  });
const { markConversationRead } = api.agent;
api.agent.markConversationRead = async (input, serverId) => {
  if (input.agentId === AGENT) readMarks.push(input.throughMessageId ?? "all");
  return markConversationRead(input, serverId);
};
const listeners = new Set<(servers: ServerSummary[]) => void>();
api.servers.list = async () => servers;
api.servers.onEvent = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

window.savedChats = {
  loadWorkspace: () => workspace.resolve(),
  release: (answer) => {
    const held = live;
    live = Promise.withResolvers<void>();
    if (answer === "live") held.resolve();
    else held.reject(new Error("The connection to the server ended."));
  },
  liveReads: () => liveReads,
  readMarks: () => readMarks,
  stream: (delta) => {
    streamed += 1;
    streamedText += delta;
    mock.emitAgentEvent({
      type: "conversation-delta",
      agentId: AGENT,
      threadId: `thread-${AGENT}`,
      turnId: `turn-${Math.floor((SAVED_COUNT + 1) / 2)}`,
      messageId: `message-${SAVED_COUNT + 1}`,
      delta,
      createdAt: chatMessage(SAVED_COUNT + 1).createdAt,
      revision: streamed,
    });
  },
  dropCopy: () => {
    copyGone = true;
  },
  connect: (state) => {
    servers = servers.map((server) => (server.id === team.id ? { ...server, state, connectionSequence: 2 } : server));
    for (const listener of listeners) listener(servers);
  },
};
window.pokebots = api;
render(() => <App />, document.body);
