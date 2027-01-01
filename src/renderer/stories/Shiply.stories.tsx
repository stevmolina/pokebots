import type { ConversationMessage } from "@pokebots/contracts/ipc";
import { type DeviceSessionEvent, deviceSessionItemType } from "@pokebots/contracts/ipc";
import type { AgentMessage as RendererAgentMessage } from "@pokebots/ui/data";
import { createSignal, onCleanup, onSettled } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { toAgentMessage } from "../src/app-message-projection";
import { createConversationController } from "../src/features/conversation/Conversation";
import { ConversationView } from "../src/features/conversation/ConversationView";
import { ConversationControllerProvider } from "../src/features/conversation/conversation-controller-context";
import ShiplyPickerDialog from "../src/features/shiply/ShiplyPickerDialog";
import ShiplyRequestCard from "../src/features/shiply/ShiplyRequestCard";
import ShiplySessionCard from "../src/features/shiply/ShiplySessionCard";
import ShiplySettings from "../src/features/shiply/ShiplySettings";
import type { ShiplyCalls } from "../src/features/shiply/shiply-port";
import type { ShiplyTarget } from "../src/features/shiply/shiply-target";
import {
  createShiplyMock,
  type ShiplyMockOptions,
  shiplyMockRequest,
  shiplyMockSession,
} from "../src/preview/shiply-mock";
import { CONVERSATION_STORY_ARGS, StoryAppProviders } from "./conversation-story-support";
import { createMockPokebots } from "./mock-pokebots";

/*
 * The Shiply devices of a member: the picker, the inline cards, the Device pane and the settings.
 * Every device, price and picture here is a fixture. Nothing reaches a device or a service.
 */

const meta = {
  title: "Conversation/Shiply devices",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const targetOf = (calls: ShiplyCalls): ShiplyTarget => ({ serverId: "local", calls, ownComputer: true });

function Frame(props: { calls: ShiplyCalls; kind: "session" | "request" }) {
  return (
    <main style={{ width: "100%", padding: "var(--pokebots-space-4)", "box-sizing": "border-box" }}>
      {props.kind === "session" ? (
        <ShiplySessionCard
          target={targetOf(props.calls)}
          session={{ task: "task-preview", lease: "lease-preview" }}
          onOpen={fn()}
        />
      ) : (
        <ShiplyRequestCard target={targetOf(props.calls)} requestId="request-preview" onOpen={fn()} />
      )}
    </main>
  );
}

const card = (options: ShiplyMockOptions): Story => ({
  render: () => <Frame calls={createShiplyMock(options)} kind="session" />,
});
const approval = (options: ShiplyMockOptions): Story => ({
  render: () => <Frame calls={createShiplyMock(options)} kind="request" />,
});
const ended = (input: Parameters<typeof shiplyMockSession>[0]) =>
  card({ sessions: [shiplyMockSession({ state: "ended", endedAt: Date.now(), replay: READY_REPLAY, ...input })] });

const READY_REPLAY = { state: "ready", id: "replay-preview", mime: "video/webm" } as const;

export const CardStarting = card({ sessions: [shiplyMockSession({ state: "starting" })] });
export const CardAgentInControl = card({ sessions: [shiplyMockSession()] });
export const CardYouInControl = card({ sessions: [shiplyMockSession({ control: "you" })] });
export const CardSomeoneElse = card({ sessions: [shiplyMockSession({ control: "person" })] });
export const CardPaid = card({
  sessions: [shiplyMockSession({ free: false, maxCents: 120, actualCents: 40, estimatedCents: 40 })],
});
export const CardStopping = card({ sessions: [shiplyMockSession({ state: "stopping" })] });
export const CardSavingReplay = card({
  sessions: [
    shiplyMockSession({ state: "ended", endedAt: Date.now(), replay: { state: "saving", id: null, mime: null } }),
  ],
});
export const CardFinished = ended({});
export const CardIdle = ended({ endReason: "idle" });
export const CardStopped = ended({ endReason: "cancelled" });
export const CardFailed = ended({
  state: "failed",
  endReason: "failed",
  reason: "The browser did not start.",
  replay: { state: "none", id: null, mime: null },
});
export const CardPrivate = card({ sessions: [shiplyMockSession()], privateSessions: true });

/** The first read answers, then the connection is lost. */
export const CardReconnecting: Story = {
  render: () => {
    const calls = createShiplyMock({ sessions: [shiplyMockSession()] });
    let listener: (() => void) | undefined;
    let reads = 0;
    return (
      <Frame
        kind="session"
        calls={{
          ...calls,
          onChanged: (next) => {
            listener = next;
            return () => undefined;
          },
          session: async (ref) => {
            reads += 1;
            if (reads > 1) throw new Error("The host cannot be reached.");
            window.setTimeout(() => listener?.(), 500);
            return calls.session(ref);
          },
        }}
      />
    );
  },
};

export const ApprovalPending = approval({ requests: [shiplyMockRequest()] });
export const ApprovalExpired = approval({ requests: [shiplyMockRequest({ state: "expired" })] });

function Picker(props: { options: ShiplyMockOptions }) {
  return (
    <ShiplyPickerDialog
      target={targetOf(createShiplyMock(props.options))}
      serverName="Studio server"
      openUrl={fn()}
      onOpenSession={fn()}
      onOpenLocal={fn()}
      onClose={fn()}
    />
  );
}

const picker = (options: ShiplyMockOptions): Story => ({ render: () => <Picker options={options} /> });

export const PickerLinked = picker({});

export const PickerIncluded = picker({
  link: "unlinked",
  includedUsage: {
    remainingCents: 50,
    remainingStarts: 2,
    resetAt: Date.now() + 7 * 86_400_000,
    dailyResetAt: Date.now() + 86_400_000,
    maxMinutes: 5,
  },
});
export const PickerRunning = picker({ sessions: [shiplyMockSession()], requests: [shiplyMockRequest()] });
export const PickerUnlinked = picker({ link: "unlinked" });
export const PickerLinking = picker({ link: "linking" });
export const PickerReconnect = picker({ link: "reconnect" });
export const PickerOffline = picker({ link: "offline" });

export const Settings: Story = {
  render: () => (
    <main style={{ "max-width": "640px", padding: "var(--pokebots-space-4)" }}>
      <ShiplySettings calls={createShiplyMock()} openUrl={fn()} />
    </main>
  ),
};

function systemMessage(id: string, event: DeviceSessionEvent): RendererAgentMessage {
  const message: ConversationMessage = {
    id,
    author: "system",
    source: "system",
    status: "completed",
    text: "Device session",
    createdAt: new Date().toISOString(),
    itemType: deviceSessionItemType(event),
  };
  return toAgentMessage(message);
}

const ASK: RendererAgentMessage = {
  id: "shiply-ask",
  author: "you",
  body: "Check the order form on Huerta Humboldt.",
  time: "10:00",
  kind: "text",
};

/**
 * The real chat over the mock. As the host does, it adds the card of each session and request that
 * the mock makes, so the picker, the card and Stop work together.
 */
function ShiplyChat(props: { options: ShiplyMockOptions }) {
  const previousApi = window.pokebots;
  const mock = createMockPokebots({ shiply: props.options });
  window.pokebots = mock.api;
  const controller = createConversationController({ onTypingChange: CONVERSATION_STORY_ARGS.onTypingChange });
  const [messages, setMessages] = createSignal<RendererAgentMessage[]>([ASK]);
  const shown = new Set<string>();
  const add = async () => {
    const { sessions, requests } = await mock.api.shiply.sessions({}, "local");
    const added: RendererAgentMessage[] = [];
    for (const request of requests) {
      if (shown.has(request.requestId)) continue;
      shown.add(request.requestId);
      // An approved request shows its session in the same card.
      if (request.session) shown.add(request.session.lease);
      added.push(systemMessage(request.requestId, { kind: "request", requestId: request.requestId }));
    }
    const approved = new Set(requests.flatMap((request) => (request.session ? [request.session.lease] : [])));
    for (const session of sessions) {
      if (shown.has(session.lease) || approved.has(session.lease)) continue;
      shown.add(session.lease);
      added.push(systemMessage(session.lease, { kind: "session", task: session.task, lease: session.lease }));
    }
    if (added.length > 0) setMessages((current) => [...current, ...added]);
  };
  onSettled(() => {
    const unsubscribe = mock.api.agent.onEvent((event) => {
      if (event.type === "shiply-changed") void add();
    });
    void add();
    return unsubscribe;
  });
  onCleanup(() => {
    mock.dispose();
    window.pokebots = previousApi;
  });
  return (
    <div class="conversation-story-frame">
      <StoryAppProviders>
        <ConversationControllerProvider controller={controller}>
          <ConversationView {...CONVERSATION_STORY_ARGS} messages={messages()} />
        </ConversationControllerProvider>
      </StoryAppProviders>
    </div>
  );
}

export const Chat: Story = { render: () => <ShiplyChat options={{}} /> };
export const ChatWithSession: Story = {
  render: () => <ShiplyChat options={{ sessions: [shiplyMockSession()] }} />,
};
