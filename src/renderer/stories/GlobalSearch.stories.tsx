import { Bot, Hash, Palette, Settings, Store } from "@pokebots/ui";
import {
  GlobalSearch,
  type GlobalSearchAction,
  type GlobalSearchChannel,
  type GlobalSearchFile,
  type GlobalSearchPage,
  type GlobalSearchRoutine,
} from "@pokebots/ui/components/GlobalSearch";
import type { SearchPaletteSession } from "@pokebots/ui/components/search-palette-mode";
import type { AgentMessage, AgentProfile } from "@pokebots/ui/data";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { requireFixture, STORY_AGENTS } from "../src/preview/fixtures";

const chief = requireFixture(STORY_AGENTS[0], "Chief agent");
const research = requireFixture(STORY_AGENTS[1], "Research agent");

function extraAgent(base: AgentProfile, id: string, name: string, hue: AgentProfile["avatarHue"]): AgentProfile {
  return { ...base, id, name, avatarSeed: id, avatarHue: hue, threadId: `thread-${id}` };
}

const agents: AgentProfile[] = [
  ...STORY_AGENTS,
  extraAgent(chief, "launch-planner", "Launch planner", 150),
  extraAgent(research, "product-research", "Product research", 100),
  extraAgent(chief, "design-critic", "Design critic", 215),
  { ...extraAgent(chief, "release-notes", "Release notes", 245), updatedAt: "2026-08-20T14:12:00.000Z" },
  extraAgent(research, "customer-signals", "Customer signals", 30),
];

function message(id: string, author: AgentMessage["author"], body: string, time: string): AgentMessage {
  return { id, author, body, time };
}

const messages: Array<{ agentId: string; message: AgentMessage }> = [
  {
    agentId: "research",
    message: message(
      "m1",
      "agent",
      "All four sources check out. The pricing link now points to the new page, and the research brief is updated.",
      "14:12",
    ),
  },
  { agentId: "research", message: message("m2", "you", "Can you research the three pricing tiers again?", "14:02") },
  {
    agentId: "sales",
    message: message("m3", "agent", "I added the research notes to the follow-up draft for Acme.", "Yesterday"),
  },
  {
    agentId: "product-research",
    message: message(
      "m4",
      "agent",
      "Before we start the interviews, here is a long note about scope, recruiting and incentives, and then the research plan for the new onboarding flow.",
      "Mon",
    ),
  },
  { agentId: "chief", message: message("m5", "you", "Ask @[Research](agent:research) for the summary.", "Mon") },
  {
    agentId: "customer-signals",
    message: message("m6", "agent", "Two research requests came from the support queue this week.", "Sep 12"),
  },
];

/** Pages of 100 from the offset in the cursor, as the conversation database gives them. */
function page<T>(items: T[], cursor: string | undefined, counted: boolean): GlobalSearchPage<T> {
  const offset = Number(cursor ?? 0);
  const end = offset + 100;
  return {
    results: items.slice(offset, end),
    ...(counted ? { total: items.length } : {}),
    nextCursor: end < items.length ? String(end) : null,
  };
}

async function searchMessages(query: string, cursor?: string) {
  const needle = query.toLocaleLowerCase();
  return page(
    messages.filter((item) => item.message.body.toLocaleLowerCase().includes(needle)),
    cursor,
    true,
  );
}

/** Sample sessions: each bot's own chat, and a few side threads. Times are relative, so the newest show a clock. */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const sessions: SearchPaletteSession[] = [
  {
    id: "main",
    agentId: "research",
    title: "Main chat",
    lastMessage: "All four sources check out.",
    updatedAt: minutesAgo(12),
    main: true,
  },
  {
    id: "s1",
    agentId: "research",
    title: "Pricing tiers comparison",
    lastMessage: "The three tiers differ by seat limits.",
    updatedAt: minutesAgo(45),
  },
  {
    id: "s2",
    agentId: "research",
    title: "Interview plan",
    lastMessage: "Draft questions for five customers.",
    updatedAt: minutesAgo(60 * 30),
  },
  { id: "s3", agentId: "research", title: "Competitor notes", updatedAt: minutesAgo(60 * 24 * 6) },
  {
    id: "main",
    agentId: "chief",
    title: "Main chat",
    lastMessage: "Morning brief is ready.",
    updatedAt: minutesAgo(90),
    main: true,
  },
  {
    id: "s4",
    agentId: "chief",
    title: "Launch checklist",
    lastMessage: "Two items still open: docs and pricing page.",
    updatedAt: minutesAgo(60 * 5),
  },
  {
    id: "main",
    agentId: "sales",
    title: "Main chat",
    lastMessage: "I added the research notes to the follow-up draft.",
    updatedAt: minutesAgo(60 * 26),
    main: true,
  },
  {
    id: "s5",
    agentId: "sales",
    title: "Acme follow-up",
    lastMessage: "Draft sent for review.",
    updatedAt: minutesAgo(60 * 50),
  },
  { id: "main", agentId: "launch-planner", title: "Main chat", updatedAt: minutesAgo(60 * 24 * 9), main: true },
  { id: "s6", agentId: "launch-planner", title: "Release date options", updatedAt: minutesAgo(60 * 24 * 12) },
];

const channels: GlobalSearchChannel[] = [
  { id: "launch", name: "launch", detail: "Launch planner: The research review moves to Thursday." },
  { id: "research-desk", name: "research-desk", detail: "You: Please share the pricing sources." },
  { id: "support", name: "support" },
];

const files: GlobalSearchFile[] = [
  { id: "f1", name: "pricing-research.pdf", agentId: "research", messageId: "m1", time: "14:12" },
  { id: "f2", name: "interview-plan.md", agentId: "product-research", messageId: "m4", time: "Mon" },
  { id: "f3", name: "acme-follow-up.docx", agentId: "sales", messageId: "m3", time: "Yesterday" },
];

const routines: GlobalSearchRoutine[] = [
  { id: "r1", name: "Weekly research digest", agentId: "research", detail: "Research" },
  { id: "r2", name: "Morning brief", agentId: "chief", detail: "Chief" },
  { id: "r3", name: "Support triage", detail: "support" },
];

const actions: GlobalSearchAction[] = [
  { id: "new-agent", label: "New agent", group: "actions", icon: Bot, run: fn() },
  { id: "new-channel", label: "New channel", group: "actions", icon: Hash, run: fn() },
  { id: "marketplace", label: "Open marketplace", group: "actions", icon: Store, run: fn() },
  { id: "general", label: "General", detail: "App settings", group: "settings", icon: Settings, run: fn() },
  { id: "appearance", label: "Appearance", detail: "App settings", group: "settings", icon: Palette, run: fn() },
];

async function searchFiles(query: string, cursor?: string) {
  const needle = query.toLocaleLowerCase();
  return page(
    files.filter((file) => file.name.toLocaleLowerCase().includes(needle)),
    cursor,
    false,
  );
}

// Thousands of rows, for the virtual list and paging. Each page takes a moment, as over a network.
const hues = [30, 55, 100, 150, 185, 215, 245, 280, 320] as const;
const manyAgents = agents.concat(
  Array.from({ length: 400 }, (_, index) =>
    extraAgent(
      index % 2 ? chief : research,
      `agent-${index}`,
      `Research agent ${index + 1}`,
      hues[index % hues.length] ?? null,
    ),
  ),
);
const manyMessages = Array.from({ length: 2500 }, (_, index) => ({
  agentId: manyAgents[index % manyAgents.length]?.id ?? "research",
  message: message(
    `many-${index}`,
    index % 3 ? "agent" : "you",
    `Research note ${index + 1}: the pricing sources and the interview plan for week ${(index % 52) + 1}.`,
    `${(index % 12) + 1}:${String(index % 60).padStart(2, "0")}`,
  ),
}));
const manyFiles = Array.from(
  { length: 800 },
  (_, index): GlobalSearchFile => ({
    id: `many-file-${index}`,
    name: `research-${index + 1}.pdf`,
    agentId: manyAgents[index % manyAgents.length]?.id ?? "research",
    messageId: `many-${index}`,
    time: "Mon",
  }),
);

function slowly<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), 300));
}

const args: Parameters<typeof GlobalSearch>[0] = {
  open: true,
  agents,
  sessions,
  channels,
  routines,
  actions,
  onSearchMessages: fn(searchMessages),
  onSearchFiles: fn(searchFiles),
  onOpenChange: fn(),
  onSelectAgent: fn(),
  onSelectSession: fn(),
  onNewSession: fn(),
  onNewBot: fn(),
  onOpenSessions: fn(),
  onSelectChannel: fn(),
  onSelectMessage: fn(),
  onSelectRoutine: fn(),
};

const meta = {
  title: "Conversation/GlobalSearch",
  component: GlobalSearch,
  args,
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof GlobalSearch>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The ⌘K search. With no query it lists the recent sessions, then the bots. Type "research" to see
 * every group: bots, sessions, channels, messages, files, routines and settings. Tab on a bot or a
 * session row scopes the search to that bot; ⌘Enter starts a new session with it.
 */
export const GlobalMixed: Story = {};

/** The ⌘⇧K search of one bot: the chip shows the scope, and the list holds that bot's sessions. Backspace in the empty input removes the chip. */
export const Scoped: Story = { args: { mode: "scoped", scopeAgentId: "research" } };

/** The ⌘⇧O picker: only bots. Enter starts a new session with the bot; ⌘1–9 jumps; ⌥⌘N starts a new bot. */
export const NewSession: Story = { args: { mode: "newSession" } };

/** The message search never answers, so a query shows the searching state. */
export const SearchingMessages: Story = {
  args: {
    onSearchMessages: fn(() => new Promise<GlobalSearchPage<{ agentId: string; message: AgentMessage }>>(() => {})),
  },
};

/**
 * 400 more agents, 2,500 messages and 800 files. Only the rows in view render. Type "research" and
 * open Messages or Files: the next page loads as the list comes near its end. Files do not count
 * their results, so the count shows "100+" until the last page.
 */
export const ManyResults: Story = {
  args: {
    agents: manyAgents,
    onSearchMessages: fn(async (query: string, cursor?: string) => {
      const needle = query.toLocaleLowerCase();
      return slowly(
        page(
          manyMessages.filter((item) => item.message.body.toLocaleLowerCase().includes(needle)),
          cursor,
          true,
        ),
      );
    }),
    onSearchFiles: fn(async (query: string, cursor?: string) => {
      const needle = query.toLocaleLowerCase();
      return slowly(
        page(
          manyFiles.filter((file) => file.name.toLocaleLowerCase().includes(needle)),
          cursor,
          false,
        ),
      );
    }),
  },
};

/** Only agents and messages, as on a web client host with no channels: no other filter shows. */
export const AgentsAndMessagesOnly: Story = {
  args: { channels: undefined, routines: undefined, actions: undefined, onSearchFiles: undefined },
};

export const NoAgents: Story = { args: { agents: [] } };

/** No agents and no channels, so the search finds nothing. Type any text: the plush watches the caret, then looks for a result. */
export const NothingFound: Story = { args: { agents: [], channels: [] } };
