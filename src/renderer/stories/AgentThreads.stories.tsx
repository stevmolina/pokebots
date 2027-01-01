import { LOCAL_SERVER_ID } from "@pokebots/contracts/ipc";
import { onSettled } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import type { MockPokebotsOptions } from "../src/preview/mock-pokebots";
import {
  AGENT_ID,
  endedWorkerOptions,
  SERVER_BUSY_OPTIONS,
  STEERED_THREAD_OPTIONS,
  SUBAGENT_THREAD_FALLBACK_OPTIONS,
  SUBAGENT_THREAD_OPTIONS,
  TABS_KEY,
  THREAD_OPTIONS,
  THREAD_QUEUE_OPTIONS,
  THREAD_WAIT_OPTIONS,
  UNREAD_OPTIONS,
  UNREAD_SUBAGENT_THREAD_OPTIONS,
  workerOptions,
} from "./agent-threads-fixtures";
import { createAppDom, openChat, PrototypeApp } from "./prototype-support";
import "./agent-threads-story.css";

/**
 * The real app on Chief, with the main session that this device stored. `open` is the chat tab list of
 * older versions: the app ignores it. `panel` opens the agent panel with its Sessions card.
 */
function AgentThreadsApp(props: {
  open: string[];
  active: string | null;
  /** The threads with a tab in the side panel, beside the agent's own chat. */
  side?: string[];
  options?: MockPokebotsOptions;
  startNew?: boolean;
  panel?: boolean;
}) {
  const options = props.options ?? THREAD_OPTIONS;
  localStorage.setItem(
    TABS_KEY,
    JSON.stringify({
      [LOCAL_SERVER_ID]: { [AGENT_ID]: { open: props.open, active: props.active, side: props.side ?? [] } },
    }),
  );
  const app = createAppDom();
  onSettled(() => {
    const root = app.dom.root;
    if (!root) return;
    let openedChat = false;
    const observer = new MutationObserver(() => {
      if (!openedChat) openedChat = openChat(root, AGENT_ID);
      if (!openedChat) return;
      if (!props.startNew && !props.panel) {
        observer.disconnect();
        return;
      }
      const button = root.querySelector<HTMLButtonElement>(
        props.startNew ? ".conversation-new-session" : ".conversation-session-pill .conversation-title",
      );
      if (button) {
        button.click();
        observer.disconnect();
      }
    });
    observer.observe(root, { subtree: true, childList: true });
    return () => observer.disconnect();
  });
  return (
    <div class="agent-threads-story" ref={app.attach}>
      <PrototypeApp options={options} />
    </div>
  );
}

const meta = {
  title: "Conversation/Agent threads",
  parameters: {
    layout: "fullscreen",
    a11y: { test: "error" },
    // The narrowest main window, and the narrowest separate chat window (`src/main/main-window.ts`).
    viewport: {
      options: {
        threadWindow: { name: "Main window — 960 × 720", styles: { width: "960px", height: "720px" } },
        threadChatWindow: { name: "Chat window — 390 × 720", styles: { width: "390px", height: "720px" } },
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The agent's own chat as the main session. The header shows Chief as a pill, with "+" for a new session. */
export const MainChat: Story = {
  render: () => <AgentThreadsApp open={["pricing", "competitors", "release", "links"]} active={null} />,
};

/**
 * The pill opens the agent panel. Its Sessions card lists the main session first, then the newest
 * others, each with its state: done, working, failed and queued.
 */
export const SessionsPanel: Story = {
  render: () => <AgentThreadsApp open={[]} active="pricing" panel />,
};

/**
 * Unread agent messages in three side threads: a blue dot on their session rows, and the count on
 * Chief's sidebar row. A state badge outranks the dot. Open a session to read it.
 */
export const UnreadThreads: Story = {
  render: () => <AgentThreadsApp open={[]} active={null} options={UNREAD_OPTIONS} panel />,
};

/**
 * A side thread has the message box of the agent's own chat: voice on Send, the "+" menu, and the
 * notices above the box, here an open wait of the thread. The narrowest main window.
 */
export const ThreadSurfaceWindow: Story = {
  globals: { viewport: { value: "threadWindow", isRotated: false } },
  render: () => <AgentThreadsApp open={["pricing"]} active="pricing" options={THREAD_WAIT_OPTIONS} />,
};

/** The same thread in the narrowest separate chat window. */
export const ThreadSurfaceChatWindow: Story = {
  globals: { viewport: { value: "threadChatWindow", isRotated: false } },
  render: () => <AgentThreadsApp open={["pricing"]} active="pricing" options={THREAD_WAIT_OPTIONS} />,
};

/** A side thread with an unread answer: the unread line before it, as in the agent's own chat. */
export const UnreadSideThread: Story = {
  render: () => <AgentThreadsApp open={["pricing"]} active="pricing" options={UNREAD_OPTIONS} />,
};

/**
 * A side thread whose running turn the person steered twice, on a "natural" server: each progress
 * update shows under the message that it answers.
 */
export const SteeredSideThread: Story = {
  render: () => <AgentThreadsApp open={["pricing"]} active="pricing" options={STEERED_THREAD_OPTIONS} />,
};

/**
 * The same thread in the side panel, beside the agent's own chat. Open the panel with "Open Activity",
 * then select the thread tab.
 */
export const SteeredSidePanel: Story = {
  render: () => <AgentThreadsApp open={[]} active={null} side={["pricing"]} options={STEERED_THREAD_OPTIONS} />,
};

/** A side thread as the main session, with its title in the pill and its context meter. */
export const SideThread: Story = {
  render: () => <AgentThreadsApp open={["pricing", "competitors"]} active="pricing" />,
};

/**
 * A thread that works, with two messages in its queue above the input. Reply to a message: the reply
 * card comes out from behind the input, under the queue.
 */
export const ThreadWithQueue: Story = {
  render: () => <AgentThreadsApp open={["competitors"]} active="competitors" options={THREAD_QUEUE_OPTIONS} />,
};

/** A thread that the agent started, held by the limit of parallel threads. */
export const QueuedThread: Story = {
  render: () => <AgentThreadsApp open={["links"]} active="links" />,
};

/** A thread held while the server is low on memory: the reason, and the messages that wait. */
export const ServerBusyThread: Story = {
  render: () => <AgentThreadsApp open={["hackathon-bot"]} active="hackathon-bot" options={SERVER_BUSY_OPTIONS} />,
};

/**
 * A side thread whose turn ended while its background subagent works. The worker row above the
 * message box shows what the subagent does now; click it for its newest steps. It goes away when
 * the subagent ends.
 */
export const BackgroundSubagent: Story = {
  render: () => <AgentThreadsApp open={["fix-buttons"]} active="fix-buttons" options={SUBAGENT_THREAD_OPTIONS} />,
};

/**
 * A longer side thread with unread messages above the fold and a running background subagent.
 */
export const UnreadWithBackgroundSubagent: Story = {
  render: () => (
    <AgentThreadsApp open={["fix-buttons"]} active="fix-buttons" options={UNREAD_SUBAGENT_THREAD_OPTIONS} />
  ),
};

/**
 * The same thread from a server without agent-task-subagents-v1. The subagents message arrives as its
 * text only, so the thread shows no bar and no worker row.
 */
export const BackgroundSubagentOlderServer: Story = {
  render: () => (
    <AgentThreadsApp open={["fix-buttons"]} active="fix-buttons" options={SUBAGENT_THREAD_FALLBACK_OPTIONS} />
  ),
};

/**
 * A branch of "Pricing page copy". The line after the copied messages opens the source at the
 * answer that the branch came from. Open the thread menu: each branch shows under its source.
 * Hover the last answer of a turn for "Branch in new thread", or right-click it for "Branch from here".
 */
export const Branch: Story = {
  render: () => <AgentThreadsApp open={["pricing", "pricing-short"]} active="pricing-short" />,
};

/** A branch whose source thread was deleted: the line has no link. */
export const BranchOfDeletedThread: Story = {
  render: () => <AgentThreadsApp open={["pricing-orphan"]} active="pricing-orphan" />,
};

/** No side thread is open: the header shows only "New thread" and the menu. */
export const NoTabs: Story = { render: () => <AgentThreadsApp open={[]} active={null} /> };

/** A new side thread before its first message: the centered agent avatar and prompt. */
export const NewThread: Story = {
  render: () => <AgentThreadsApp open={["pricing"]} active={null} startNew />,
};

/**
 * A side thread whose host echoes the user's message 2.5 seconds after Send: the optimistic bubble
 * appears immediately and hands off to the host message with no flicker or duplication.
 */
export const DelayedSend: Story = {
  render: () => (
    <AgentThreadsApp open={["pricing"]} active="pricing" options={{ ...THREAD_OPTIONS, taskSendDelayMs: 2500 }} />
  ),
};

/**
 * A side thread whose send fails: the optimistic bubble stays in the timeline with Retry, Edit, and
 * Dismiss actions matching the main chat.
 */
export const FailedSend: Story = {
  render: () => (
    <AgentThreadsApp
      open={["pricing"]}
      active="pricing"
      options={{ ...THREAD_OPTIONS, taskSendError: "Host unreachable" }}
    />
  ),
};

export const WorkerProgress: Story = {
  render: () => <AgentThreadsApp open={["pricing"]} active="pricing" options={workerOptions(true)} />,
};
/** The details of a chat with workers at work and ended ones. */
export const LineageRunning: Story = {
  render: () => <AgentThreadsApp open={["pricing"]} active="pricing" options={workerOptions(true)} panel />,
};
/** All workers ended: "Ran N" above the message box, and Previous agents in the details. */
export const LineagePrevious: Story = {
  render: () => <AgentThreadsApp open={["pricing"]} active="pricing" options={endedWorkerOptions()} panel />,
};
/** The chat of a worker: the "From" bar opens its parent. */
export const LineageChild: Story = {
  render: () => <AgentThreadsApp open={["worker-0"]} active="worker-0" options={workerOptions(true)} />,
};
export const WorkersWithoutPlans: Story = {
  render: () => <AgentThreadsApp open={["pricing"]} active="pricing" options={workerOptions(false)} />,
};
