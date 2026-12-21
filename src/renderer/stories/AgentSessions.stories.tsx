import type { ChatPhase } from "@pokebots/team-client/chat-state";
import { ConversationHeader } from "@pokebots/ui/features/conversation/ConversationHeader";
import { AgentSessions } from "@pokebots/ui/features/conversation/threads/AgentSessions";
import { ThreadSwitcher } from "@pokebots/ui/features/conversation/threads/ThreadMenu";
import {
  DRAFT_THREAD_ID,
  MAIN_THREAD_ID,
  type ThreadHeaderProps,
  type ThreadItem,
  type ThreadStatus,
} from "@pokebots/ui/features/conversation/threads/thread-types";
import { createStore } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENT } from "./fixtures";
import "./agent-threads-story.css";

const IDLE: ThreadStatus = { kind: "idle" };
/** The row times follow the clock, so the sections hold whenever the story runs. */
const NOW = Date.now();

function item(
  id: string,
  title: string,
  minutesAgo: number,
  status: ThreadStatus = IDLE,
  phase: ChatPhase = "done",
): ThreadItem {
  return { id, kind: "side", title, updatedAt: new Date(NOW - minutesAgo * 60_000).toISOString(), status, phase };
}

const MAIN: ThreadItem = { ...item(MAIN_THREAD_ID, "Main chat", 5), kind: "main" };

const STATES: ThreadItem[] = [
  item("pricing", "Pricing page copy", 2),
  { ...item("competitors", "Competitor scan", 10, { kind: "working" }, "working"), unread: 0 },
  item("deploy", "Deploy the docs site", 14, { kind: "waiting", reason: "approval" }, "waiting"),
  { ...item("faq", "FAQ answers", 25), unread: 2 },
  item("links", "Check broken links", 30, { kind: "queued" }, "working"),
  { ...item("release", "Release notes draft", 40, { kind: "failed" }, "failed"), unread: 1 },
  { ...item("digest", "Weekly digest", 50, { kind: "queued" }, "limited"), unread: 1 },
  item("press", "Press kit", 60),
  item("kickoff", "Kickoff notes", 60 * 30),
  item("audit", "Pricing audit", 60 * 24 * 4),
];

const ARCHIVED: ThreadItem[] = [
  item("old-onboarding", "Old onboarding copy", 1440),
  item("launch", "Launch checklist", 2880),
];

/** More settled chats than one page shows. */
const MANY: ThreadItem[] = Array.from({ length: 60 }, (_, index) =>
  item(`old-${index}`, `Settled chat ${index + 1}`, 1440 * (index + 2)),
);

/**
 * The chat header with the chat switcher over the Chats tab. A click on a row, here or in the switcher,
 * opens that chat: its title shows in the switcher. "New chat" opens a new one.
 */
function SessionsStory(props: {
  active?: string;
  archived?: ThreadItem[];
  editable?: boolean;
  /** The sessions that the host settled. Missing for a host that does not keep the settle state. */
  settled?: string[];
  /** The host reads archived sessions as settled (`thread-settlement-archived-v1`). */
  archivedSettled?: boolean;
}) {
  const [state, setState] = createStore({
    sessions: [MAIN, ...STATES],
    archived: props.archived ?? [],
    active: props.active ?? "pricing",
    draft: false,
    settled: props.settled ?? [],
  });
  const ordered = (): ThreadItem[] => {
    const draft: ThreadItem[] = state.draft
      ? [{ id: DRAFT_THREAD_ID, kind: "draft", title: "New chat", updatedAt: MAIN.updatedAt, status: IDLE }]
      : [];
    const main = state.sessions.find((session) => session.id === state.active);
    const rest = state.sessions.filter((session) => session.id !== state.active);
    return [...draft, ...(main && !state.draft ? [main] : []), ...rest];
  };
  const open = (id: string) =>
    setState((draft) => {
      draft.active = id;
      draft.draft = id === DRAFT_THREAD_ID;
    });
  const startNew = () =>
    setState((draft) => {
      draft.draft = true;
      draft.active = DRAFT_THREAD_ID;
    });
  const editable = props.editable ?? true;
  const settlement = (): ThreadHeaderProps["settlement"] =>
    props.settled
      ? {
          settledBy: new Map(state.settled.map((id) => [id, "user"])),
          archivedSettled: props.archivedSettled,
          onSettle: (id) =>
            setState((draft) => {
              if (!draft.settled.includes(id)) draft.settled.push(id);
            }),
          onUnsettle: (id) =>
            setState((draft) => {
              draft.settled = draft.settled.filter((entry) => entry !== id);
              // The host restores an archived session on the unsettle.
              const session = draft.archived.find((entry) => entry.id === id);
              draft.archived = draft.archived.filter((entry) => entry.id !== id);
              if (session) draft.sessions.push(session);
            }),
        }
      : undefined;
  const header = (): ThreadHeaderProps => ({
    sessions: ordered(),
    archived: state.archived,
    activeId: state.active,
    canStartNew: true,
    onOpen: open,
    onNew: startNew,
    onArchive: (id) =>
      setState((draft) => {
        const session = draft.sessions.find((entry) => entry.id === id);
        draft.sessions = draft.sessions.filter((entry) => entry.id !== id);
        if (session) draft.archived.unshift(session);
        if (draft.active === id) draft.active = MAIN_THREAD_ID;
      }),
    onStop: fn(),
    onRestore: (id) =>
      setState((draft) => {
        const session = draft.archived.find((entry) => entry.id === id);
        draft.archived = draft.archived.filter((entry) => entry.id !== id);
        if (session) draft.sessions.push(session);
        draft.active = id;
      }),
    onRename: editable
      ? (id, value) =>
          setState((draft) => {
            const session = draft.sessions.find((entry) => entry.id === id);
            if (session) session.title = value;
          })
      : undefined,
    onDelete: editable ? fn() : undefined,
    onMoveToSide: fn(),
    settlement: settlement(),
  });
  return (
    <div class="agent-sessions-story">
      <ConversationHeader
        agent={STORY_AGENT}
        onSettingsIntent={fn()}
        onOpenSettings={fn()}
        session={{ canStartNew: true, onNew: startNew }}
        sessionsInPane
        switcher={<ThreadSwitcher {...header()} onOpenAll={fn()} />}
      />
      <div class="agent-sessions-story-panel">
        <AgentSessions {...header()} />
      </div>
    </div>
  );
}

const meta = {
  title: "Conversation/Agent sessions",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A side chat is open. Each state shows its mark: waiting, working, unread, failed and at a usage limit. */
export const SideSessionMain: Story = { render: () => <SessionsStory /> };

/** The agent's own chat is open: the switcher names it. */
export const MainChatMain: Story = { render: () => <SessionsStory active={MAIN_THREAD_ID} /> };

/** A host that does not keep the settle state: the Settled section holds the archived chats. */
export const WithArchived: Story = { render: () => <SessionsStory archived={ARCHIVED} /> };

/** More settled chats than one page: the next page loads when the list scrolls to the end of Settled. */
export const ManySettled: Story = { render: () => <SessionsStory archived={MANY} settled={[]} archivedSettled /> };

/**
 * A host that keeps the settle state for the user and reads archived chats as settled
 * (`thread-settlement-archived-v1`). Settle and Bring back in a row move a chat between the sections. A chat
 * that waits or works stays open, also when the user settled it.
 */
export const WithSettled: Story = {
  render: () => (
    <SessionsStory
      archived={ARCHIVED}
      settled={[MAIN_THREAD_ID, "press", "kickoff", "audit", "deploy"]}
      archivedSettled
    />
  ),
};

/** A host that cannot rename or delete a thread: the row menu has no Rename and no Delete. */
export const NoRenameOrDelete: Story = { render: () => <SessionsStory editable={false} /> };
