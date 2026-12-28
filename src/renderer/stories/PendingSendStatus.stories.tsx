import type { AgentMessage } from "@pokebots/ui/data";
import { ChatMessageRow } from "@pokebots/ui/features/conversation/ChatMessageRow";
import { PendingSendStatus, type PendingSendStatusProps } from "@pokebots/ui/features/conversation/PendingSendStatus";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENTS } from "./fixtures";

const LINK_DROPPED = {
  error: "The connection to the server was lost. Check whether the action finished, then try again.",
  errorReference: "http/503/remote_disconnected",
};

const meta = {
  title: "Conversation/Pending send status",
  component: PendingSendStatus,
  args: {
    state: "failed",
    error: "The agent is paused.",
    errorReference: "http/409/agent_paused",
    retrySafe: true,
    canEdit: true,
    onRetry: fn(),
    onEdit: fn(),
    onDismiss: fn(),
  },
  parameters: { layout: "centered", a11y: { test: "error" } },
} satisfies Meta<typeof PendingSendStatus>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The host answered with a failure: "Not sent", its reason, and Retry. The code is behind Details. */
export const Failed: Story = {};

/** The composer holds other text, so Edit would replace it. */
export const FailedWithDraft: Story = { args: { canEdit: false } };

/** An older host cannot drop a repeated send, so a plain failure has no Retry; Edit sends it anew. */
export const FailedOnOlderHost: Story = { args: { retrySafe: false } };

/** The connection dropped mid-send and the server is still away. The line waits, muted. */
export const Reconnecting: Story = {
  args: { ...LINK_DROPPED, retrySafe: false, deliveryUnconfirmed: true, check: "reconnecting" },
};

/** The server is back; the app looks for the message in the chat before it says anything. */
export const Checking: Story = {
  args: { ...LINK_DROPPED, retrySafe: false, deliveryUnconfirmed: true, check: "checking" },
};

/** The chat does not show the message after the reconnect: "Not delivered" with Send again. */
export const NotDelivered: Story = {
  args: { ...LINK_DROPPED, retrySafe: false, deliveryUnconfirmed: true, check: null },
};

/** A message sent while the server was away. It goes out when the server connects again. */
export const Offline: Story = { args: { state: "offline", serverName: "Personal VPS", error: null } };

/** A message behind one that failed or waits. It reads as waiting, not stuck. */
export const WaitingBehind: Story = { args: { state: "waiting", held: true, error: null } };

/** The composer shows the update notice, so the row keeps only Edit and Dismiss. */
export const UpdateRequired: Story = { args: { updateRequired: true } };

const firstMessage: AgentMessage = {
  id: "pending:first",
  author: "you",
  body: "would this be useful for me? https://x.com/MonidHQ/status/2123846591593562551",
  time: "2:32 AM",
  kind: "text",
};
const secondMessage: AgentMessage = {
  id: "pending:second",
  author: "you",
  body: "and?",
  time: "2:32 AM",
  kind: "text",
};

function PendingRow(props: { message: AgentMessage; status: Partial<PendingSendStatusProps> }) {
  return (
    <ChatMessageRow
      message={props.message}
      author={{ kind: "you", name: "You" }}
      agents={STORY_AGENTS}
      actionsBeside
      onSelectAgent={fn()}
      onOpenLink={fn()}
      onPreview={fn()}
      onAttachmentAction={fn()}
      actions={
        <PendingSendStatus
          state="failed"
          retrySafe={false}
          canEdit={false}
          onRetry={fn()}
          onEdit={fn()}
          onDismiss={fn()}
          {...props.status}
        />
      }
    />
  );
}

/**
 * The case from a joined server whose connection dropped during a send: the line stands under its
 * bubble, and the message behind it reads as waiting. Check a phone width too (390 px).
 */
export const InChat: Story = {
  parameters: { layout: "padded" },
  render: () => (
    <main class="foundation-story">
      <PendingRow message={firstMessage} status={{ ...LINK_DROPPED, deliveryUnconfirmed: true, check: null }} />
      <PendingRow message={secondMessage} status={{ state: "waiting", held: true }} />
    </main>
  ),
};

/** The same chat while the server is still away. */
export const InChatReconnecting: Story = {
  parameters: { layout: "padded" },
  render: () => (
    <main class="foundation-story">
      <PendingRow
        message={firstMessage}
        status={{ ...LINK_DROPPED, deliveryUnconfirmed: true, check: "reconnecting" }}
      />
      <PendingRow message={secondMessage} status={{ state: "waiting", held: true }} />
    </main>
  ),
};

export const AntigravitySignIn: Story = {
  args: {
    error: "Sign in with Google to use Gemini.",
    errorReference: null,
    recovery: { label: "Sign in to Antigravity", action: fn(), busy: false },
  },
};

export const RunnerUnavailable: Story = {
  args: {
    error: "Workshop cannot run Gemini. Choose another model or another machine.",
    recovery: { label: "Move to home server", action: fn(), busy: false },
  },
};
