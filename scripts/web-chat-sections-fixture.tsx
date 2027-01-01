// Runs the browser client on one mock server for `web-chat-sections-e2e.ts`. Builder works, a subagent of
// Researcher works on after its turn, the last run of Tester failed, and Writer and Planner finished. The member
// did not read Tester and Writer.
import type { AgentRuntimeSnapshot, ConversationMessage } from "@pokebots/contracts/ipc";
import { render } from "@solidjs/web";
import { WebWorkspace } from "../src/renderer/src/features/web-client/WebWorkspace";
import type { WebRuntimeFactory } from "../src/renderer/src/features/web-client/web-client-context";
import { requireFixture, STORY_AGENT_SUMMARIES } from "../src/renderer/src/preview/fixtures";
import { mockAccountCatalogFetch } from "../src/renderer/src/preview/mock-account-catalog";
import { createMockPokebots } from "../src/renderer/src/preview/mock-pokebots";
import { mockWebRuntimeFor } from "../src/renderer/src/preview/mock-web-runtime";
import "../src/renderer/src/styles.css";
import "../src/renderer/src/features/web-client/web-client.css";

const NAMES = ["Planner", "Builder", "Researcher", "Tester", "Writer"] as const;
type Name = (typeof NAMES)[number];

const named = (id: string) =>
  requireFixture(
    NAMES.find((name) => name === id),
    "Chat",
  );
const now = Date.now();
const turnId = (name: Name) => `turn-${name}`;
const threadId = (name: Name) => `thread-${name}`;
const createdAt = (name: Name) => new Date(now - (NAMES.indexOf(name) + 1) * 60_000).toISOString();
const running = new Set<Name>(["Builder"]);
const failed = new Set<Name>(["Tester"]);

const agents = NAMES.map((name) => ({
  ...requireFixture(STORY_AGENT_SUMMARIES[0], "Story agent"),
  id: name,
  name,
  title: "",
  threadId: threadId(name),
  preview: `${name} chat`,
  updatedAt: createdAt(name),
  avatarSeed: name,
}));
function messages(name: Name): ConversationMessage[] {
  const base = { turnId: turnId(name), createdAt: createdAt(name), status: "completed" as const };
  const prompt: ConversationMessage = {
    ...base,
    id: `${name}-1`,
    author: "user",
    source: "user",
    text: "Do the work.",
  };
  if (name === "Builder") return [prompt];
  const status = failed.has(name) ? ("failed" as const) : base.status;
  return [prompt, { ...base, id: `${name}-2`, author: "assistant", source: "assistant", text: "My reply.", status }];
}
const snapshot = (): AgentRuntimeSnapshot => ({
  agents,
  activeTurns: [...running].map((name) => ({ agentId: name, threadId: threadId(name), turnId: turnId(name) })),
  failedTurns: [...failed].map((name) => ({ agentId: name, turnId: turnId(name) })),
  backgroundWork: [{ agentId: "Researcher", taskId: null, since: now - 60_000 }],
  work: [],
  latestMessages: NAMES.map((name) => ({
    agentId: name,
    id: `${name}-2`,
    text: "My reply.",
    createdAt: createdAt(name),
  })),
  attentionComplete: true,
  pendingPrompts: [],
  pendingApprovals: [],
  pendingBrowserTakeovers: [],
});
const unread = (name: Name) => ({ unreadCount: 1, firstUnreadMessageId: `${name}-2`, throughMessageId: `${name}-1` });
const mock = createMockPokebots({
  agents,
  snapshots: Object.fromEntries(
    NAMES.map((name) => [
      name,
      {
        agentId: name,
        threadId: threadId(name),
        activeTurnId: running.has(name) ? turnId(name) : null,
        revision: 1,
        messages: messages(name),
      },
    ]),
  ),
  conversationReads: { Tester: unread("Tester"), Writer: unread("Writer") },
  runtimeSnapshot: snapshot(),
});

let online = Promise.resolve();
let connected = () => {};
const createRuntime: WebRuntimeFactory = (_accountId, events) => {
  const base = mockWebRuntimeFor(mock, events);
  const webChats: Window["webChats"] = {
    drop: () => {
      online = new Promise((resolve) => {
        connected = resolve;
      });
      events.connection({ hostId: "preview-host", state: "offline", message: null });
    },
    online: () => connected(),
    start: (id) => {
      const name = named(id);
      running.add(name);
      failed.delete(name);
      mock.setRuntimeSnapshot(snapshot());
    },
    end: (id, status) => {
      const name = named(id);
      running.delete(name);
      if (status === "failed") failed.add(name);
      mock.setRuntimeSnapshot(snapshot());
    },
  };
  window.webChats = webChats;
  return {
    ...base,
    connect: async (host) => {
      await online;
      const capabilities = await base.connect(host);
      // A server sends its snapshot when a client connects.
      setTimeout(() => mock.setRuntimeSnapshot(snapshot()));
      return capabilities;
    },
  };
};

render(
  () => (
    <div class="web-app">
      <WebWorkspace
        accountId="preview-account"
        accountEmail="you@example.com"
        accountName="Preview User"
        accountFetch={mockAccountCatalogFetch()}
        onSessionCheck={async () => {}}
        onLogout={async () => {}}
        accountSwitcher={{ listSavedAccounts: async () => [], addAccount: () => {}, switchAccount: async () => {} }}
        createRuntime={createRuntime}
        language="system"
        onChangeLanguage={() => {}}
      />
    </div>
  ),
  document.body,
);
