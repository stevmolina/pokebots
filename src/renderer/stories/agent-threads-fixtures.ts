import {
  type AgentTask,
  type AgentTaskParent,
  CONVERSATION_SUBAGENTS_ITEM_TYPE,
  type ConversationMessage,
  type ConversationSnapshot,
  type ConversationSubagent,
  conversationSubagentsText,
  type QueueDelivery,
} from "@pokebots/contracts/ipc";
import type { MockPokebotsOptions } from "../src/preview/mock-pokebots";

/** Side threads of Chief for the desktop and web thread stories. */
export const AGENT_ID = "chief";
export const TABS_KEY = "openbot:thread-tabs:v1";

function message(id: string, author: "user" | "assistant", text: string, createdAt: string): ConversationMessage {
  return { id, author, source: author, text, createdAt, status: "completed" };
}

function thread(id: string, title: string, updatedAt: string, fields: Partial<AgentTask> = {}): AgentTask {
  return {
    id,
    agentId: AGENT_ID,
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
    createdAt: updatedAt,
    updatedAt,
    closedAt: null,
    ...fields,
  };
}

const PRICING = thread("pricing", "Pricing page copy", "2026-08-19T09:58:00.000Z");

/** A branch of "Pricing page copy" through its headline answer. The menu nests it under its source. */
const PRICING_SHORT = thread("pricing-short", "Pricing page copy #2", "2026-08-19T10:04:00.000Z", {
  branch: {
    sourceTaskId: PRICING.id,
    sourceTitle: PRICING.title,
    sourceMessageId: "pricing-2",
    throughMessageId: "pricing-short-2",
  },
});

/** A branch whose source thread was deleted. Its divider has no link. */
const PRICING_ORPHAN = thread("pricing-orphan", "Pricing FAQ", "2026-08-19T08:20:00.000Z", {
  branch: {
    sourceTaskId: "deleted-thread",
    sourceTitle: null,
    sourceMessageId: "deleted-2",
    throughMessageId: "pricing-orphan-2",
  },
});

const THREADS: AgentTask[] = [
  PRICING_SHORT,
  PRICING,
  thread("pricing-long", "Pricing page copy #3", "2026-08-19T10:01:00.000Z", {
    branch: {
      sourceTaskId: PRICING.id,
      sourceTitle: PRICING.title,
      sourceMessageId: "pricing-2",
      throughMessageId: "pricing-long-2",
    },
  }),
  // A branch of a branch: the line of "#2" runs on past it to "#3".
  thread("pricing-short-alt", "Pricing page copy #4", "2026-08-19T10:06:00.000Z", {
    branch: {
      sourceTaskId: PRICING_SHORT.id,
      sourceTitle: PRICING_SHORT.title,
      sourceMessageId: "pricing-short-2",
      throughMessageId: "pricing-short-alt-2",
    },
  }),
  thread("competitors", "Competitor scan", "2026-08-19T09:50:00.000Z", {
    state: "running",
    outcome: null,
    activeTurnId: "turn-competitors",
    progress: "Reading three pricing pages",
  }),
  thread("release", "Release notes draft", "2026-08-19T09:40:00.000Z", {
    outcome: "failed",
    error: "The provider stopped the turn: usage limit reached.",
  }),
  thread("links", "Check broken links", "2026-08-19T09:30:00.000Z", {
    origin: "agent",
    state: "queued",
    outcome: null,
    hold: "task-limit",
    queuedMessages: [
      { deliveryId: "links-1", text: "Check every link on the docs site.", createdAt: "2026-08-19T09:30:00.000Z" },
    ],
  }),
  PRICING_ORPHAN,
  thread("onboarding", "Old onboarding copy", "2026-08-18T16:00:00.000Z", {
    state: "closed",
    closedAt: "2026-08-18T17:00:00.000Z",
  }),
];

function snapshot(task: AgentTask, messages: ConversationMessage[]): ConversationSnapshot {
  return { agentId: AGENT_ID, threadId: task.threadId, activeTurnId: task.activeTurnId, revision: 1, messages };
}

export const THREAD_OPTIONS: MockPokebotsOptions = {
  tasks: { [AGENT_ID]: THREADS },
  // The open thread shows its context meter, with the Compact action.
  runtimeSnapshot: {
    threadContextStates: [
      {
        agentId: AGENT_ID,
        threadId: PRICING.threadId,
        usage: { usedTokens: 148_000, windowTokens: 258_000, autoCompactAt: 0.8, nativeManaged: false },
        compaction: null,
      },
    ],
    agents: [],
    activeTurns: [],
    work: [],
    latestMessages: [],
    attentionComplete: true,
    pendingPrompts: [],
    pendingApprovals: [],
    pendingBrowserTakeovers: [],
    failedTurns: [],
  },
  taskConversations: {
    pricing: snapshot(PRICING, [
      message(
        "pricing-1",
        "user",
        "Write two headline options for the pricing page. Keep them under eight words.",
        "2026-08-19T09:55:00.000Z",
      ),
      message(
        "pricing-2",
        "assistant",
        "Two headline options are in `pricing.md`:\n\n1. **Your team of agents, on your computer.**\n2. **Hire agents. Keep your data.**",
        "2026-08-19T09:58:00.000Z",
      ),
    ]),
    "pricing-short": snapshot(PRICING_SHORT, [
      message(
        "pricing-short-1",
        "user",
        "Write two headline options for the pricing page. Keep them under eight words.",
        "2026-08-19T09:55:00.000Z",
      ),
      message(
        "pricing-short-2",
        "assistant",
        "Two headline options are in `pricing.md`:\n\n1. **Your team of agents, on your computer.**\n2. **Hire agents. Keep your data.**",
        "2026-08-19T09:58:00.000Z",
      ),
      message("pricing-short-3", "user", "Make the second one shorter.", "2026-08-19T10:03:00.000Z"),
      message("pricing-short-4", "assistant", "**Agents that keep your data.**", "2026-08-19T10:04:00.000Z"),
    ]),
    "pricing-orphan": snapshot(PRICING_ORPHAN, [
      message("pricing-orphan-1", "user", "List the questions people ask about pricing.", "2026-08-19T08:10:00.000Z"),
      message(
        "pricing-orphan-2",
        "assistant",
        "The top three: can I pay yearly, what counts as a member, and can I move my license.",
        "2026-08-19T08:12:00.000Z",
      ),
      message("pricing-orphan-3", "user", "Answer each in one sentence.", "2026-08-19T08:18:00.000Z"),
      message(
        "pricing-orphan-4",
        "assistant",
        "Yes, with the yearly switch. A member is a person who signs in. Yes, from Settings.",
        "2026-08-19T08:20:00.000Z",
      ),
    ]),
  },
};

/** A row of a turn that the person steers twice while it runs. */
function steered(
  id: string,
  author: "user" | "assistant",
  text: string,
  minute: number,
  fields: Partial<ConversationMessage> = {},
): ConversationMessage {
  const createdAt = `2026-08-19T09:${minute}:00.000Z`;
  return { ...message(id, author, text, createdAt), turnId: "turn-pricing", ...fields };
}

function note(n: number, text: string, minute: number, fields: Partial<ConversationMessage> = {}) {
  return steered(`turn-pricing:narration:${n}`, "assistant", text, minute, { itemType: "commentary", ...fields });
}

/**
 * "Pricing page copy" runs a turn that the person steered twice. The agent answers each steer with a
 * progress update while it works. The last update still streams, so it waits until it is complete.
 */
export const STEERED_THREAD_OPTIONS: MockPokebotsOptions = {
  ...THREAD_OPTIONS,
  tasks: {
    [AGENT_ID]: THREADS.map((task) =>
      task.id === "pricing" ? { ...task, state: "running", outcome: null, activeTurnId: "turn-pricing" } : task,
    ),
  },
  taskConversations: {
    pricing: {
      ...snapshot({ ...PRICING, activeTurnId: "turn-pricing" }, [
        steered("steer-0", "user", "Rewrite the pricing page headline.", 50),
        note(1, "I will read the current page first.", 51),
        steered("steer-1", "user", "Keep it under eight words.", 52, { steered: true }),
        note(2, "Understood. I will keep each option to eight words or less.", 53),
        steered("steer-2", "user", "And do not say AI.", 54, { steered: true }),
        note(3, "OK, no AI in the headline. I am writing three options now.", 55),
        note(4, "This update still", 56, { status: "streaming" }),
      ]),
    },
  },
};

const COMPETITORS = requireThread("competitors");

function requireThread(id: string): AgentTask {
  const task = THREADS.find((candidate) => candidate.id === id);
  if (!task) throw new Error(`No thread fixture: ${id}`);
  return task;
}

function queued(id: string, position: number, text: string): QueueDelivery {
  return {
    id,
    messageId: `message-${id}`,
    recipientAgentId: AGENT_ID,
    sender: { kind: "user" },
    text,
    attachments: [],
    replyToMessageId: null,
    status: "queued",
    position,
    turnId: null,
    error: null,
    createdAt: "2026-08-19T10:01:00.000Z",
    expectsReply: false,
  };
}

/**
 * "Competitor scan" works, and two messages wait in its queue. Reply to a message of the thread to see
 * the reply card under the queue.
 */
export const THREAD_QUEUE_OPTIONS: MockPokebotsOptions = {
  ...THREAD_OPTIONS,
  tasks: {
    [AGENT_ID]: THREADS.map((task) =>
      task.id === COMPETITORS.id
        ? {
            ...task,
            queue: [
              queued("competitors-queue-1", 1, "Also add the two newest competitors."),
              queued("competitors-queue-2", 2, "Keep the summary under one page."),
            ],
          }
        : task,
    ),
  },
  taskConversations: {
    ...THREAD_OPTIONS.taskConversations,
    competitors: snapshot(COMPETITORS, [
      message(
        "competitors-queue-message-1",
        "user",
        "Compare the pricing pages of our three closest competitors.",
        "2026-08-19T09:50:00.000Z",
      ),
      message(
        "competitors-queue-message-2",
        "assistant",
        "I have the first two pages. The third one loads its prices late, so I read it again.",
        "2026-08-19T09:56:00.000Z",
      ),
    ]),
  },
};

const COMPETITORS_DONE = thread("competitors", "Competitor scan", "2026-08-19T10:07:00.000Z");

/**
 * Chief has unread agent messages in three side threads. "Competitor scan" has finished, so Chief does
 * not work and the sidebar shows the unread count. "Pricing FAQ" has no tab: only the menu shows its dot.
 */
export const UNREAD_OPTIONS: MockPokebotsOptions = {
  ...THREAD_OPTIONS,
  tasks: { [AGENT_ID]: THREADS.map((task) => (task.id === COMPETITORS_DONE.id ? COMPETITORS_DONE : task)) },
  taskConversations: {
    ...THREAD_OPTIONS.taskConversations,
    competitors: snapshot(COMPETITORS_DONE, [
      message(
        "competitors-1",
        "user",
        "Compare the pricing pages of our three closest competitors.",
        "2026-08-19T09:50:00.000Z",
      ),
      message(
        "competitors-2",
        "assistant",
        "All three charge per seat. Only one has a free plan, and none keeps data on the computer. The table is in `competitors.md`.",
        "2026-08-19T10:07:00.000Z",
      ),
    ]),
  },
  taskUnread: { pricing: 1, competitors: 1, "pricing-orphan": 2 },
};

function serverBusyQueued(id: string, text: string, createdAt: string, position: number): QueueDelivery {
  return {
    id,
    messageId: `${id}-message`,
    recipientAgentId: AGENT_ID,
    sender: { kind: "user" },
    text,
    attachments: [],
    replyToMessageId: null,
    status: "queued",
    position,
    turnId: null,
    error: null,
    createdAt,
  };
}

const SERVER_BUSY_QUEUE = [
  serverBusyQueued("busy-1", "Help me create a bot for our hackathon space, please.", "2026-08-19T10:10:00.000Z", 0),
  serverBusyQueued("busy-2", "What happened?", "2026-08-19T10:14:00.000Z", 1),
  serverBusyQueued("busy-3", "What?", "2026-08-19T10:15:00.000Z", 2),
];

const SERVER_BUSY = thread("hackathon-bot", "Hackathon bot", "2026-08-19T10:15:00.000Z", {
  state: "queued",
  outcome: null,
  hold: "server-busy",
  queuedMessages: SERVER_BUSY_QUEUE.map((delivery) => ({
    deliveryId: delivery.id,
    text: delivery.text,
    createdAt: delivery.createdAt,
  })),
  queue: SERVER_BUSY_QUEUE,
});

/**
 * A side thread on a server that is low on memory, with no other thread running. The host names the
 * memory as the hold, so the thread says why it waits and lists the three messages that wait.
 */
export const SERVER_BUSY_OPTIONS: MockPokebotsOptions = {
  ...THREAD_OPTIONS,
  tasks: { [AGENT_ID]: [SERVER_BUSY, PRICING] },
  taskConversations: { ...THREAD_OPTIONS.taskConversations, "hackathon-bot": snapshot(SERVER_BUSY, []) },
};

/** A time some minutes before the story opens, so the clocks of a working subagent read as in the app. */
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/**
 * A background subagent that works on after the turn of "The button to go back on a bot is not
 * working" ended, as on the Personal VPS on 2026-11-16.
 */
const BACKGROUND_SUBAGENT: ConversationSubagent = {
  id: "toolu_fix_header_buttons",
  title: "Fix bot header buttons",
  agentType: "general-purpose",
  prompt: "Fix the Back and More buttons of the phone chat header. Push, open a PR and merge when the checks pass.",
  status: "running",
  startedAt: minutesAgo(21),
  endedAt: null,
  background: true,
  error: null,
  steps: [
    { id: "fix-step-1", kind: "text", text: "Back sits under the transparent header. Raising it." },
    { id: "fix-step-2", kind: "edit", text: "web-phone-chat.css" },
    { id: "fix-step-3", kind: "text", text: "Desktop unchanged. Now the no-threads phone." },
    { id: "fix-step-4", kind: "command", text: "bunx biome check --write ThreadMenu.tsx web-phone-chat.css" },
    { id: "fix-step-5", kind: "text", text: "Format failure fixed. Running the tests again." },
    {
      id: "fix-step-6",
      kind: "command",
      text: "bun run test:desktop packages/ui src/renderer/src/features/web-client",
    },
  ],
};

const FIX_BUTTONS = thread("fix-buttons", "The button to go back on a bot is not working", minutesAgo(9));

/**
 * The thread's messages. With `subagents: false`, the subagents message is what a server without
 * agent-task-subagents-v1 sends: its fallback text, with no list.
 */
function fixButtonsMessages(subagents: boolean): ConversationMessage[] {
  return [
    { ...message("fix-1", "user", "Send a sonnet sub agent to do the fix", minutesAgo(21)), turnId: "turn-fix" },
    {
      ...message("fix-2", "assistant", conversationSubagentsText([BACKGROUND_SUBAGENT]), minutesAgo(21)),
      turnId: "turn-fix",
      itemType: CONVERSATION_SUBAGENTS_ITEM_TYPE,
      ...(subagents ? { subagents: [BACKGROUND_SUBAGENT] } : {}),
    },
    {
      ...message(
        "fix-3",
        "assistant",
        "A Sonnet sub agent is making the fix now. I'll report back when it's done.",
        minutesAgo(21),
      ),
      turnId: "turn-fix",
    },
  ];
}

function fixButtonsOptions(subagents: boolean): MockPokebotsOptions {
  return {
    ...THREAD_OPTIONS,
    // Only threads that do not work, so the worker row above the message box shows only the subagent.
    tasks: { [AGENT_ID]: [FIX_BUTTONS, PRICING] },
    taskConversations: {
      ...THREAD_OPTIONS.taskConversations,
      [FIX_BUTTONS.id]: snapshot(FIX_BUTTONS, fixButtonsMessages(subagents)),
    },
  };
}

/** A side thread whose turn ended while its background subagent works. */
export const SUBAGENT_THREAD_OPTIONS = fixButtonsOptions(true);

/**
 * A longer side thread with both unread answers above the fold and a running background subagent.
 * Used to verify the single-bar header with the compact unread chip and the bottom worker tree.
 */
export const UNREAD_SUBAGENT_THREAD_OPTIONS: MockPokebotsOptions = {
  ...THREAD_OPTIONS,
  tasks: { [AGENT_ID]: [FIX_BUTTONS, PRICING] },
  taskConversations: {
    ...THREAD_OPTIONS.taskConversations,
    [FIX_BUTTONS.id]: snapshot(FIX_BUTTONS, [
      ...fixButtonsMessages(true),
      {
        ...message(
          "fix-4",
          "assistant",
          "I checked the header layout on desktop and mobile. The back button sits below the translucent header layer, so pointer events were intercepted.",
          minutesAgo(18),
        ),
        turnId: "turn-fix-2",
      },
      {
        ...message("fix-5", "user", "Can you verify the narrow window and light theme too?", minutesAgo(16)),
        turnId: "turn-fix-3",
      },
      {
        ...message(
          "fix-6",
          "assistant",
          "Checked both themes:\n\n- **Dark theme:** contrast is clear on the pill and trailing actions.\n- **Light theme:** the hairline border separates the chip cleanly from the canvas.\n- **Narrow window:** the session title truncates before the action chip.",
          minutesAgo(14),
        ),
        turnId: "turn-fix-3",
      },
      {
        ...message(
          "fix-7",
          "assistant",
          "Also confirmed that clicking a running worker row above the composer opens its live steps in the side panel.",
          minutesAgo(11),
        ),
        turnId: "turn-fix-3",
      },
      {
        ...message(
          "fix-8",
          "assistant",
          "Desktop test suite is running now. I will post the final summary and open the pull request as soon as checks finish.",
          minutesAgo(9),
        ),
        turnId: "turn-fix-3",
      },
      {
        ...message(
          "fix-9",
          "assistant",
          "Build and typechecks passed on the branch:\n\n- `bun run typecheck:renderer` — 0 errors\n- `bun run test:desktop` — 48 tests passed\n- `bunx biome check` — clean",
          minutesAgo(7),
        ),
        turnId: "turn-fix-3",
      },
      {
        ...message(
          "fix-10",
          "assistant",
          "Captured before-and-after screenshots from Storybook and verified both light and dark themes. Ready for your review whenever you want to take a look.",
          minutesAgo(5),
        ),
        turnId: "turn-fix-3",
      },
    ]),
  },
  taskUnread: { [FIX_BUTTONS.id]: 6 },
};

/** The same thread from a server without agent-task-subagents-v1: no subagent list arrives. */
export const SUBAGENT_THREAD_FALLBACK_OPTIONS = fixButtonsOptions(false);

/** A thread whose request waits for an event outside the turn: the wait shows above its message box. */
export const THREAD_WAIT_OPTIONS: MockPokebotsOptions = {
  ...THREAD_OPTIONS,
  waits: {
    [AGENT_ID]: [
      {
        id: "wait-pricing",
        agentId: AGENT_ID,
        note: "Waiting for the design review of the pricing page on Friday.",
        requestMessageId: "pricing-1",
        requestText: "Write two headline options for the pricing page. Keep them under eight words.",
        routineId: null,
        createdAt: "2026-08-19T10:00:00.000Z",
        wokenAt: null,
        wakeDeliveryId: null,
      },
    ],
  },
};

export function workerOptions(plans: boolean): MockPokebotsOptions {
  const parent = {
    parentAgentId: AGENT_ID,
    parentTaskId: PRICING.id,
    parentThreadId: PRICING.threadId,
    parentTitle: PRICING.title,
  };
  const workers = ["Headroom", "Notch Tasks"].map((title, i) =>
    thread(`worker-${i}`, title, new Date(Date.now() - (i ? 9 : 14) * 60000).toISOString(), {
      state: "running",
      origin: "agent",
      activeTurnId: `run-${i}`,
      outcome: null,
      progress: i ? "Checking the app signature" : "Testing the menu bar",
      parent,
      worker: {
        parentAgentId: AGENT_ID,
        parentThreadId: PRICING.threadId,
        step: plans ? 3 - i : 0,
        total: plans ? 4 : 0,
      },
    }),
  );
  return workerTaskOptions([...workers, ...endedWorkers(parent)]);
}

/** The chat after its workers ended: their rows stay as "Ran N", and in Previous agents. */
export function endedWorkerOptions(): MockPokebotsOptions {
  return workerTaskOptions(
    endedWorkers({
      parentAgentId: AGENT_ID,
      parentTaskId: PRICING.id,
      parentThreadId: PRICING.threadId,
      parentTitle: PRICING.title,
    }),
  );
}

function endedWorkers(parent: AgentTaskParent): AgentTask[] {
  const at = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
  return [
    thread("worker-done", "Compare plan limits", at(22), { origin: "agent", outcome: "completed", parent }),
    thread("worker-failed", "Read the billing export", at(31), { origin: "agent", outcome: "failed", parent }),
  ];
}

function workerTaskOptions(workers: AgentTask[]): MockPokebotsOptions {
  return {
    ...THREAD_OPTIONS,
    tasks: { [AGENT_ID]: [...workers, ...THREADS] },
    taskConversations: {
      ...THREAD_OPTIONS.taskConversations,
      ...Object.fromEntries(
        workers.map((task) => [task.id, snapshot(task, [message(task.id, "user", task.title, task.createdAt)])]),
      ),
    },
  };
}
