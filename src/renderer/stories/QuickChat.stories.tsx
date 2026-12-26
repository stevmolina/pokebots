import type { QuickChatPick, QuickChatPickError } from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import type { AgentDockChatModel } from "@pokebots/ui/features/agent-dock/AgentDockChatLog";
import { QuickChat } from "@pokebots/ui/features/quick-chat/QuickChat";
import { createSignal, createStore, onCleanup } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { requireFixture, STORY_AGENTS } from "./fixtures";

const FIRST = requireFixture(STORY_AGENTS[0], "first agent");

const PICKS: QuickChatPick[] = [
  {
    id: "pick-1",
    kind: "item",
    appName: "Notes",
    title: "Release checklist",
    iconUrl: null,
    previewUrl: null,
    pending: false,
    includes: { windowTitle: true, page: false, selectedText: true },
  },
  {
    id: "pick-2",
    kind: "region",
    appName: "Terminal",
    title: null,
    iconUrl: null,
    previewUrl: null,
    pending: true,
    includes: { windowTitle: false, page: false, selectedText: false },
  },
];

function message(id: string, author: AgentMessage["author"], body: string): AgentMessage {
  return { id, author, body, time: "09:12" };
}

/** The bar with fixture agents. Each message gets a short answer. Close it, and it opens again. */
function QuickChatStory(props: {
  picks?: QuickChatPick[];
  pickError?: QuickChatPickError;
  wait?: boolean;
  failSends?: boolean;
}) {
  const [openCount, setOpenCount] = createSignal(1);
  const [open, setOpen] = createSignal(true);
  const [agentId, setAgentId] = createSignal(FIRST.id);
  const [picking, setPicking] = createSignal(false);
  const [state, setState] = createStore<{
    chats: Record<string, AgentMessage[]>;
    working: boolean;
    picks: QuickChatPick[];
  }>({
    chats: {
      [FIRST.id]: [
        message("m1", "you", "Is the launch plan ready for Thursday?"),
        message("m2", "agent", "Almost. **Two tasks** are open: the price page and the email to the team."),
      ],
    },
    working: false,
    picks: props.picks ?? [],
  });
  const timers = new Set<number>();
  onCleanup(() => {
    for (const timer of timers) window.clearTimeout(timer);
  });
  const later = (run: () => void, delay: number) => {
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      run();
    }, delay);
    timers.add(timer);
  };
  let nextId = 0;
  const chat = (id: string): AgentDockChatModel => ({
    messages: state.chats[id] ?? [],
    working: state.working,
    wait: props.wait ? "question" : null,
  });
  return (
    <div style={{ position: "relative", width: "100%", height: "100dvh" }}>
      <QuickChat
        open={open()}
        openCount={openCount()}
        agents={STORY_AGENTS}
        agentId={agentId()}
        chat={chat}
        picker="ready"
        picking={picking()}
        picks={state.picks}
        pickError={props.pickError ?? null}
        onSelectAgent={setAgentId}
        onSend={async ({ agentId: id, text }) => {
          if (props.failSends) return { error: "The message was not sent. Try again." };
          const messageId = `sent-${++nextId}`;
          setState((draft) => {
            draft.chats[id] = [...(draft.chats[id] ?? []), message(messageId, "you", text)];
            draft.working = true;
            draft.picks = [];
          });
          later(() => {
            setState((draft) => {
              draft.chats[id] = [
                ...(draft.chats[id] ?? []),
                message(`${messageId}-answer`, "agent", "I am on it. I will write here when it is done."),
              ];
              draft.working = false;
            });
          }, 1_200);
          return { messageId };
        }}
        onStartPick={() => setPicking(true)}
        onStopPick={() => setPicking(false)}
        onRemovePick={(pickId) =>
          setState((draft) => {
            draft.picks = draft.picks.filter((pick) => pick.id !== pickId);
          })
        }
        onOpenPermission={() => undefined}
        onOpenInApp={() => undefined}
        onOpenLink={() => undefined}
        onClose={() => {
          setOpen(false);
          later(() => {
            setOpenCount((count) => count + 1);
            setOpen(true);
          }, 600);
        }}
      />
    </div>
  );
}

const meta = {
  title: "Agents/Quick Chat",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** One row. Send a message: the bar grows into the chat. Click the agent to change it. */
export const Bar: Story = { render: () => <QuickChatStory /> };

/** The agent waits for an answer, so the bar opens as a chat. */
export const Waiting: Story = { render: () => <QuickChatStory wait /> };

/** Two parts of the screen go with the message. The picture of the second one is on its way. */
export const Picks: Story = { render: () => <QuickChatStory picks={PICKS} /> };

/** A macOS permission is missing, so the picker cannot take a picture. */
export const MissingPermission: Story = { render: () => <QuickChatStory pickError="permission-screen" /> };

/** A failed send puts the text back in the input. */
export const FailedSend: Story = { render: () => <QuickChatStory failSends /> };
