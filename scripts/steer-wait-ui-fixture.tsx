// Draws the real chats on a mock server for `steer-wait-ui-e2e.ts`: the desktop app (`?view=app`), the browser
// client (`?view=web`), the browser client on a server without `agent-steer-waits-v1` (`?view=older`) and a
// side thread (`?view=thread`). A long step runs, and the person already sent a message into the turn.
import type { AgentSteerWait, SendSteerNowInput } from "@pokebots/contracts/ipc";
import { AGENT_STEER_WAITS_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-steer-waits-v1";
import { Toaster } from "@pokebots/ui";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { App } from "../src/renderer/src/App";
import { toAgentMessage } from "../src/renderer/src/app-message-projection";
import { WebWorkspace } from "../src/renderer/src/features/web-client/WebWorkspace";
import type { WebRuntimeFactory } from "../src/renderer/src/features/web-client/web-client-context";
import { STORY_AGENT } from "../src/renderer/src/preview/fixtures";
import { mockAccountCatalogFetch } from "../src/renderer/src/preview/mock-account-catalog";
import { createMockPokebots } from "../src/renderer/src/preview/mock-pokebots";
import { mockWebRuntimeFor } from "../src/renderer/src/preview/mock-web-runtime";
import { PokebotsPlayground } from "../src/renderer/src/preview/PokebotsPlayground";
import { steerWait, steerWaitMessages, steerWaitOptions } from "../src/renderer/stories/steer-wait-fixtures";
import "../src/renderer/src/styles.css";
import "../src/renderer/src/features/web-client/web-client.css";

const view = new URL(location.href).searchParams.get("view");
const mock = createMockPokebots({ ...steerWaitOptions(), steerWaits: [] });
const [waits, setWaits] = createSignal<AgentSteerWait[]>([]);
let current: AgentSteerWait[] = [];
let refuses = false;
function show(next: AgentSteerWait[]): void {
  current = next;
  setWaits(next);
  mock.emitAgentEvent({ type: "steer-waits-changed" });
}
const steer: Window["steer"] = {
  openWait: (open) => {
    const agentId = STORY_AGENT.id;
    const wait = {
      id: "wait-release",
      agentId,
      note: "Check release",
      requestMessageId: "message-steer-ask",
      requestText: "Run the tests",
      routineId: null,
      createdAt: new Date().toISOString(),
      wokenAt: null,
      wakeDeliveryId: null,
    };
    mock.emitAgentEvent({ type: "waits-changed", snapshot: { agentId, waits: open ? [wait] : [] } });
  },
  reads: 0,
  sent: [],
  begin: () => show([{ ...steerWait(view === "thread" ? "task-1" : null), since: new Date().toISOString() }]),
  end: () => show([]),
  refuse: () => {
    refuses = true;
  },
};
window.steer = steer;
async function sendSteerNow(input: SendSteerNowInput): Promise<void> {
  steer.sent.push(input);
  if (refuses) {
    refuses = false;
    throw new Error("The host is away.");
  }
}
mock.api.agent.listSteerWaits = async () => {
  steer.reads += 1;
  return { waits: current, now: new Date().toISOString() };
};
mock.api.agent.sendSteerNow = sendSteerNow;

const createRuntime: WebRuntimeFactory = (_accountId, events) => {
  const base = mockWebRuntimeFor(mock, events);
  if (view !== "older") return base;
  return {
    ...base,
    connect: async (host) => (await base.connect(host)).filter((name) => name !== AGENT_STEER_WAITS_CAPABILITY),
  };
};

function Web() {
  return (
    <div class="web-app">
      <Toaster />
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
  );
}

function Thread() {
  return (
    <div class="conversation" style={{ height: "100vh", display: "flex", "flex-direction": "column" }}>
      <Toaster />
      <AgentThreadView
        task={{
          id: "task-1",
          agentId: STORY_AGENT.id,
          threadId: "thread-1",
          origin: "user",
          title: "Run the test suite",
          state: "running",
          outcome: null,
          hold: null,
          activeTurnId: "turn-steer-wait",
          progress: null,
          error: null,
          queuedMessages: [],
          createdAt: "2026-12-28T08:00:00.000Z",
          updatedAt: "2026-12-28T08:00:00.000Z",
          closedAt: null,
        }}
        limit={4}
        agent={STORY_AGENT}
        agents={[STORY_AGENT]}
        messages={steerWaitMessages().map((message) => toAgentMessage(message))}
        steerWaits={waits()}
        onSendSteerNow={(wait) =>
          sendSteerNow({ agentId: wait.agentId, deliveryId: wait.deliveryId, expectedTurnId: wait.turnId })
        }
        draft=""
        onDraftChange={() => undefined}
        onSend={async () => false}
        onStop={() => undefined}
        onRespondApproval={async () => false}
        onOpenLink={() => undefined}
        onPreview={() => undefined}
        onAttachmentAction={() => undefined}
        onCopyMessage={() => undefined}
      />
    </div>
  );
}

render(() => {
  if (view === "app") return <PokebotsPlayground dependencies={{ createMock: () => mock, renderApp: () => <App /> }} />;
  return view === "thread" ? <Thread /> : <Web />;
}, document.body);
