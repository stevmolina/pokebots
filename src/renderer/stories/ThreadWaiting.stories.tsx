import type { AgentQueueWait, AgentTask, QueueDelivery } from "@pokebots/contracts/ipc";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { createSignal } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { toAgentMessage } from "../src/app-message-projection";
import { STORY_AGENT } from "../src/preview/fixtures";
import { steerWait, steerWaitMessages } from "./steer-wait-fixtures";

const TEXT = "help me create a HackaSpace bot please";
const CREATED = "2026-11-11T12:00:00.000Z";

const delivery: QueueDelivery = {
  id: "delivery-1",
  messageId: "message-1",
  recipientAgentId: STORY_AGENT.id,
  sender: { kind: "user" },
  text: TEXT,
  attachments: [],
  replyToMessageId: null,
  status: "queued",
  position: 1,
  turnId: null,
  error: null,
  createdAt: CREATED,
};

/** A new thread whose first message waits, because the other threads of the agent use every slot. */
function waitingTask(rows: "queue" | "preview" | "none"): AgentTask {
  return {
    id: "task-1",
    agentId: STORY_AGENT.id,
    threadId: "thread-1",
    origin: "user",
    title: TEXT,
    state: "queued",
    outcome: null,
    hold: "task-limit",
    activeTurnId: null,
    progress: null,
    error: null,
    queuedMessages: rows === "none" ? [] : [{ deliveryId: delivery.id, text: TEXT, createdAt: CREATED }],
    ...(rows === "queue" ? { queue: [delivery] } : {}),
    createdAt: CREATED,
    updatedAt: CREATED,
    closedAt: null,
  };
}

/**
 * The real side-thread view of a new thread that waits for a free thread. `queue` is this computer,
 * `preview` a joined server that sends only the start of each message, and `none` a host that sent
 * no queued rows at all.
 */
function WaitingStage(props: { rows: "queue" | "preview" | "none"; wait?: "queued" | "starting" }) {
  const wait = (): AgentQueueWait | undefined =>
    props.wait && {
      agentId: STORY_AGENT.id,
      taskId: "task-1",
      deliveryId: delivery.id,
      state: props.wait,
      reason: props.wait === "queued" ? "server-full" : null,
      since: new Date(Date.now() - 72_000).toISOString(),
    };
  const task = () => waitingTask(props.rows);
  return (
    <AgentThreadView
      task={props.wait ? { ...task(), hold: null } : task()}
      queueWait={wait()}
      limit={4}
      agent={STORY_AGENT}
      agents={[STORY_AGENT]}
      messages={[]}
      draft=""
      onDraftChange={() => undefined}
      onSend={async () => false}
      onStop={() => undefined}
      onRespondApproval={async () => false}
      onOpenLink={() => undefined}
      onPreview={() => undefined}
      onAttachmentAction={() => undefined}
      queue={
        props.rows === "queue"
          ? {
              deliveries: task().queue ?? [],
              editingDeliveryId: null,
              editBusy: false,
              onCancel: () => undefined,
              onEdit: () => undefined,
              onCancelEdit: () => undefined,
              onReorder: () => undefined,
            }
          : undefined
      }
    />
  );
}

/** A side thread whose turn runs a long command, with a message that waits for the end of the command. */
function SteerWaitingStage() {
  const [waits, setWaits] = createSignal([steerWait("task-1")]);
  return (
    <AgentThreadView
      task={{ ...waitingTask("none"), state: "running", hold: null, activeTurnId: "turn-steer-wait" }}
      limit={4}
      agent={STORY_AGENT}
      agents={[STORY_AGENT]}
      messages={steerWaitMessages().map((message) => toAgentMessage(message))}
      steerWaits={waits()}
      onSendSteerNow={async () => {
        setWaits([]);
      }}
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
  );
}

const meta = {
  title: "Conversation/Thread waiting",
  component: WaitingStage,
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <div class="conversation" style={{ height: "100vh", display: "flex", "flex-direction": "column" }}>
      <WaitingStage {...args} />
    </div>
  ),
} satisfies Meta<typeof WaitingStage>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ThisComputer: Story = { args: { rows: "queue" } };
export const JoinedServer: Story = { args: { rows: "preview" } };
export const NoQueuedRows: Story = { args: { rows: "none" } };
/** The message waits for a free turn of the server. */
export const QueuedServerFull: Story = { args: { rows: "queue", wait: "queued" } };
export const Starting: Story = { args: { rows: "queue", wait: "starting" } };
/** A steered message waits for the running step of the agent. */
export const SteerWaiting: Story = {
  args: { rows: "none" },
  render: () => (
    <div class="conversation" style={{ height: "100vh", display: "flex", "flex-direction": "column" }}>
      <SteerWaitingStage />
    </div>
  ),
};
