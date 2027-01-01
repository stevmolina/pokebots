import type { AgentTask, ClientAgentSummary, ConversationMessage, ConversationSnapshot } from "@pokebots/contracts/ipc";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import type { MockPokebotsOptions } from "../src/preview/mock-pokebots";
import { requireFixture, STORY_AGENT_SUMMARIES } from "./fixtures";
import { PrototypeApp } from "./prototype-support";

const base = requireFixture(STORY_AGENT_SUMMARIES[0], "Story agent summary");
const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function bot(
  id: string,
  name: string,
  title: string,
  preview: string,
  minutes: number,
  hue: ClientAgentSummary["avatarHue"],
): ClientAgentSummary {
  return {
    ...base,
    id,
    name,
    title,
    description: title,
    preview,
    threadId: `thread-${id}`,
    updatedAt: at(minutes),
    avatarSeed: id,
    avatarHue: hue,
  };
}

const BOTS = [
  bot("pokedev", "Pokedev", "Builds the app", "The chat header is merged and live on the web.", 4, 245),
  bot("shiply", "Shiply", "Release and QA partner", "The Android run passed on both phones.", 18, 150),
  bot("research", "Research", "Finds and checks sources", "Three sources are ready for your review.", 47, 185),
  bot("rooms", "Rooms", "Shared rooms", "Invites work from the phone now.", 95, 30),
  bot("portfolio", "Portfolio", "Personal website", "The new case page is ready to read.", 60 * 5, 280),
  bot("inbox", "Inbox", "Mail and calendar", "Two mails need an answer today.", 60 * 8, 55),
  bot("study", "Study Coach", "Courses and exams", "The next quiz covers chapters 4 to 6.", 60 * 27, 100),
  bot("brain", "Second Brain", "Notes and decisions", "I saved the decision about the picker.", 60 * 50, 320),
];

function chat(agentId: string, id: string, title: string, minutes: number, fields: Partial<AgentTask> = {}): AgentTask {
  return {
    id,
    agentId,
    threadId: `thread-${id}`,
    origin: "user",
    title,
    state: "idle",
    outcome: "completed",
    hold: null,
    activeTurnId: null,
    progress: null,
    error: null,
    queuedMessages: [],
    createdAt: at(minutes + 30),
    updatedAt: at(minutes),
    closedAt: null,
    ...fields,
  };
}

const running = (id: string) => ({ state: "running", outcome: null, activeTurnId: `turn-${id}` }) as const;
const TASKS: Record<string, AgentTask[]> = {
  pokedev: [
    chat("pokedev", "picker", "Better session picker", 2, running("picker")),
    chat("pokedev", "landing", "Landing page downloads", 32),
    chat("pokedev", "speed", "Make the app start faster", 60 * 3, running("speed")),
    chat("pokedev", "release", "Mac release notes", 60 * 26),
  ],
  shiply: [
    chat("shiply", "store", "Choose the store screenshots", 9, running("store")),
    chat("shiply", "android", "Android launch checks", 21),
    chat("shiply", "launch", "Launch day plan", 60 * 6),
  ],
  research: [
    chat("research", "pickers", "How other apps switch chats", 55),
    chat("research", "prices", "Price tiers", 60 * 30),
  ],
  rooms: [chat("rooms", "guests", "Guest answers", 60 * 2)],
};

function message(id: string, author: "user" | "assistant", text: string, minutes: number): ConversationMessage {
  return { id, author, source: author, text, createdAt: at(minutes), status: "completed" };
}
function snapshot(agentId: string, threadId: string, turn: string | null, messages: ConversationMessage[]) {
  return { agentId, threadId, activeTurnId: turn, revision: 1, messages } satisfies ConversationSnapshot;
}

const OPTIONS: MockPokebotsOptions = {
  agents: BOTS,
  snapshots: Object.fromEntries(
    BOTS.map((agent) => [
      agent.id,
      snapshot(agent.id, `thread-${agent.id}`, null, [
        message(`${agent.id}-1`, "user", "Where are we?", 100),
        message(`${agent.id}-2`, "assistant", agent.preview, 99),
      ]),
    ]),
  ),
  tasks: TASKS,
  taskConversations: Object.fromEntries(
    Object.values(TASKS)
      .flat()
      .map((task) => [
        task.id,
        snapshot(task.agentId, task.threadId, task.activeTurnId, [
          message(`${task.id}-1`, "user", `Let's work on this: ${task.title}.`, 60),
          message(`${task.id}-2`, "assistant", `Here is the first version of "${task.title}".`, 58),
        ]),
      ]),
  ),
  taskUnread: { android: 2, pickers: 1 },
  runtimeSnapshot: {
    agents: [],
    activeTurns: [],
    work: [],
    latestMessages: [],
    attentionComplete: true,
    pendingPrompts: [
      {
        requestId: "store-1",
        agentId: "shiply",
        threadId: "thread-store",
        turnId: "turn-store",
        questions: [
          {
            id: "q1",
            header: "Screenshots",
            question: "Which set goes to the store?",
            isSecret: false,
            options: [{ label: "Light", description: "The light theme" }],
          },
        ],
      },
    ],
    pendingApprovals: [],
    pendingBrowserTakeovers: [],
    failedTurns: [],
  },
};

const meta = { title: "App/Session picker", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;

/**
 * The real app with eight bots and ten side threads. Press ⌘K (Ctrl+K). Tab changes the filter, → opens
 * the chats of a bot, ← goes back, and Enter opens. Type `@`, `#`, `>` or `is:working` to filter.
 */
export const Workspace: StoryObj<typeof meta> = { render: () => <PrototypeApp options={OPTIONS} /> };
