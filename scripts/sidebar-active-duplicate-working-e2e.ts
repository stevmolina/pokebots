// Checks that the Active sidebar shows one Working row when only a side thread runs. Seen on a
// joined server: the main chat and its last turn were 11 days old, yet the main row showed Working
// with 0m beside the running side thread, so the same work appeared twice.
//
// The chain that the desktop and web clients run for the Active shelves runs here against the real
// mailbox store on a temporary profile: a side-thread delivery moves queued -> starting -> running
// through the real store, then the real runtime-work read, the real client queue reconcile, and the
// real shelf chain place the rows. The main chat keeps the observed November times; the queue and
// the runtime work come from the store. The agent service is not initialized, so no provider CLI starts.
// `typecheck:node` cannot follow the renderer graph into its `.tsx` imports, so the two renderer
// leaves load at runtime, as `live-activity-server-mute-e2e` loads mobile sources. The runtime code
// stays the real production code.
// Run: `bun scripts/sidebar-active-duplicate-working-e2e.ts`.
// Writes .openbot-build/sidebar-active-duplicate-working-e2e/report.json.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AgentTask, QueueDelivery } from "@pokebots/contracts/ipc";
import { reconcileQueuesWithRuntimeWork } from "@pokebots/team-client/dynamic-island-coordinator";
import {
  type SidebarThreadActivity,
  type SidebarThreadPreference,
  sidebarThreadActivity,
  sidebarThreadShelfGroups,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";

interface ShelfMessageInput {
  author: string;
  body?: string | undefined;
  text?: string | undefined;
  trace?: { startedAt: string; endedAt: string | null; steps: readonly unknown[] } | undefined;
  createdAt?: string | undefined;
  turnId?: string | undefined;
  status?: string | undefined;
}

const rendererUrl = (path: string) => pathToFileURL(resolve(import.meta.dirname, "..", path)).href;
const {
  sidebarMainThreadActivity,
}: {
  sidebarMainThreadActivity: (input: {
    state: unknown;
    updatedAt: string | null | undefined;
    hasHistory: boolean;
    failed?: boolean | undefined;
    limited?: boolean | undefined;
    workId?: string | undefined;
    messages: readonly ShelfMessageInput[];
    userAuthor: "you" | "user";
    queue: readonly QueueDelivery[];
    unread: boolean;
  }) => SidebarThreadActivity;
} = await import(rendererUrl("src/renderer/src/features/sidebar/sidebar-active-threads.ts"));
const {
  sidebarTaskActivity,
}: {
  sidebarTaskActivity: (
    task: AgentTask,
    options: {
      waiting?: unknown;
      messages?: readonly ShelfMessageInput[] | undefined;
      unread: number;
      sending?: boolean | undefined;
      reconnecting?: boolean | undefined;
    },
  ) => { id: string; title: string; activity: SidebarThreadActivity };
} = await import(rendererUrl("src/renderer/src/features/agent-threads/sidebar-agent-threads.ts"));

const OUT = resolve(import.meta.dirname, "../.openbot-build/sidebar-active-duplicate-working-e2e");

// The observed state: a November main chat, an agent profile touched 2d 21h earlier, and a side
// delivery that runs now. The side task row mirrors the observed December thread.
const LAST_USER_MESSAGE = "2026-11-26T23:21:17.568Z";
const LAST_MAIN_TURN = "2026-11-26T23:22:07.162Z";
const AGENT_UPDATED = "2026-12-05T03:44:33.047Z";
const SIDE_UPDATED = "2026-12-08T00:25:53.394Z";
const DETECTED_AT = Date.parse("2026-12-08T00:26:53.000Z");
const SHOWN_AT = Date.parse("2026-12-08T00:27:23.000Z");
const MAIN_KEY = "november-main";
const SIDE_KEY = "december-side";

interface Step {
  name: string;
  passed: boolean;
  detail?: unknown;
  error?: string;
}

const report: { passed: boolean; unverified: string[]; steps: Step[] } = {
  passed: false,
  unverified: [
    "The rendered Active sidebar. This check runs the shared shelf chain against the backend; it does not render rows or click them.",
    "A real provider turn. The deliveries move through the real store instead; the turn lifecycle that starts them is not covered here.",
    "The November main chat and the side task row keep the observed times; the store holds fresh rows.",
  ],
  steps: [],
};

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  process.stdout.write(`- ${name}\n`);
  try {
    const value = await run();
    report.steps.push({ name, passed: true, detail: value });
    return value;
  } catch (error) {
    report.steps.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

const unused = () => Effect.die(new Error("Not used by this check."));
const agentBrowser: AgentBrowserHost = {
  listTabs: () => [],
  beginTakeover: unused,
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

const root = await mkdtemp(join(tmpdir(), "openbot-sidebar-duplicate-working-"));
const userData = join(root, "user-data");
const home = join(root, "home");

const database = new OpenBotDatabase(userData);
const agentStore = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
await runCauseEffect(sidebar.initialize());
await runCauseEffect(agentStore.initialize());
await runCauseEffect(mailbox.initialize());
const agents = new AgentService({ store: agentStore, mailbox, browser: agentBrowser, sidebarLayout: sidebar });

async function createAgent(name: string): Promise<{ id: string }> {
  return runCauseEffect(
    agents.createAgentProfile({
      name,
      description: `${name} helps.`,
      avatarSeed: name.toLowerCase().replace(/[^a-z0-9]/g, ""),
      avatarHue: null,
    }),
  );
}

/** A delivery of the agent moves queued -> starting -> running through the real store. */
async function startDelivery(agentId: string, text: string, taskId?: string): Promise<{ turnId: string }> {
  const receipt = await runCauseEffect(
    mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agentId], text, ...(taskId ? { taskId } : {}) }),
  );
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, "The store gave no delivery.");
  await runCauseEffect(mailbox.markStarting(deliveryId));
  const turnId = crypto.randomUUID();
  await runCauseEffect(mailbox.markRunning(deliveryId, turnId));
  return { turnId };
}

function sideTask(input: { id: string; agentId: string; turnId: string; updatedAt: string }): AgentTask {
  return {
    id: input.id,
    agentId: input.agentId,
    threadId: input.id,
    origin: "user",
    title: "December side session",
    state: "running",
    outcome: null,
    hold: null,
    activeTurnId: input.turnId,
    progress: null,
    error: null,
    queuedMessages: [],
    createdAt: input.updatedAt,
    updatedAt: input.updatedAt,
    closedAt: null,
  };
}

const mainMessages = [
  { author: "you", body: "November Photos", createdAt: LAST_USER_MESSAGE },
  {
    author: "assistant",
    status: "completed",
    createdAt: LAST_MAIN_TURN,
    trace: { startedAt: LAST_USER_MESSAGE, endedAt: LAST_MAIN_TURN, steps: [] },
  },
];

function placementOf(
  rows: readonly { key: string; activity: SidebarThreadActivity; preference: SidebarThreadPreference }[],
  now: number,
): Record<string, string[]> {
  const groups = sidebarThreadShelfGroups(rows, now);
  return Object.fromEntries(
    groups.filter((group) => group.rows.length).map((group) => [group.shelf, group.rows.map((row) => row.key)]),
  );
}

try {
  const setup = await step("setup: one agent with only side work, one with main and side work", async () => {
    const november = await createAgent("November Photos");
    const both = await createAgent("Both Chats");
    const novemberSideId = crypto.randomUUID();
    const bothSideId = crypto.randomUUID();
    const novemberSide = await startDelivery(november.id, "December side session", novemberSideId);
    const bothSide = await startDelivery(both.id, "December side session", bothSideId);
    const bothMain = await startDelivery(both.id, "Main chat work");
    // The main queue hides the side delivery, as the queue route shows it.
    assert.deepEqual(mailbox.listQueue(november.id).deliveries, [], "The side delivery leaks into the main queue.");
    const novemberWork = mailbox.listRuntimeWork([november.id], new Map());
    assert.equal(novemberWork.length, 1, "The runtime snapshot carries no side work.");
    assert.equal(novemberWork[0]?.turnId, novemberSide.turnId);
    const bothQueue = mailbox.listQueue(both.id).deliveries;
    assert.equal(bothQueue.length, 1, "The main queue misses the main delivery.");
    assert.equal(bothQueue[0]?.turnId, bothMain.turnId);
    return {
      november: { agentId: november.id, sideTaskId: novemberSideId, sideTurnId: novemberSide.turnId },
      both: { agentId: both.id, sideTaskId: bothSideId, sideTurnId: bothSide.turnId, mainTurnId: bothMain.turnId },
    };
  });

  /** The November rows through the real client chain, as a joined server shows them. */
  function novemberRows() {
    const scoped = mailbox.listQueue(setup.november.agentId);
    const work = mailbox.listRuntimeWork([setup.november.agentId], new Map());
    // The runtime snapshot names no main turn: the builder reads the main chat alone.
    const merged = reconcileQueuesWithRuntimeWork({ [setup.november.agentId]: scoped }, work, new Map());
    const base = {
      state: undefined,
      updatedAt: AGENT_UPDATED,
      hasHistory: true,
      messages: mainMessages,
      userAuthor: "you" as const,
      unread: false,
    };
    const before = sidebarMainThreadActivity({ ...base, queue: scoped.deliveries });
    const next = sidebarMainThreadActivity({ ...base, queue: merged[setup.november.agentId]?.deliveries ?? [] });
    const main = sidebarThreadActivity(next, before, DETECTED_AT);
    const side = sidebarTaskActivity(
      sideTask({
        id: setup.november.sideTaskId,
        agentId: setup.november.agentId,
        turnId: setup.november.sideTurnId,
        updatedAt: SIDE_UPDATED,
      }),
      { unread: 0 },
    ).activity;
    return { main, side };
  }

  await step("guard: a main chat that truly runs stays Working beside its side thread", async () => {
    const scoped = mailbox.listQueue(setup.both.agentId);
    const work = mailbox.listRuntimeWork([setup.both.agentId], new Map());
    const merged = reconcileQueuesWithRuntimeWork({ [setup.both.agentId]: scoped }, work, new Map());
    const nowIso = new Date().toISOString();
    const base = {
      state: undefined,
      updatedAt: nowIso,
      hasHistory: true,
      messages: [{ author: "you", body: "Main chat work", createdAt: nowIso }],
      userAuthor: "you" as const,
      unread: false,
    };
    const before = sidebarMainThreadActivity({ ...base, queue: [] });
    const next = sidebarMainThreadActivity({ ...base, queue: merged[setup.both.agentId]?.deliveries ?? [] });
    assert.equal(next.phase, "working", "A true main delivery no longer marks the main row.");
    const now = Date.now();
    const main = sidebarThreadActivity(next, before, now);
    const side = sidebarTaskActivity(
      sideTask({
        id: setup.both.sideTaskId,
        agentId: setup.both.agentId,
        turnId: setup.both.sideTurnId,
        updatedAt: nowIso,
      }),
      { unread: 0 },
    ).activity;
    const placement = placementOf(
      [
        { key: "both-main", activity: main, preference: {} },
        { key: "both-side", activity: side, preference: {} },
      ],
      now,
    );
    assert.deepEqual(placement, { working: ["both-main", "both-side"] });
    return { placement, phase: next.phase };
  });

  await step("guard: selection does not reorder the November rows", async () => {
    const { main, side } = novemberRows();
    const first = placementOf(
      [
        { key: MAIN_KEY, activity: main, preference: {} },
        { key: SIDE_KEY, activity: side, preference: {} },
      ],
      SHOWN_AT,
    );
    // The same rows in the other input order, as a selection rebuilds them.
    const second = placementOf(
      [
        { key: SIDE_KEY, activity: side, preference: {} },
        { key: MAIN_KEY, activity: main, preference: {} },
      ],
      SHOWN_AT,
    );
    assert.deepEqual(second, first, "The shelf order follows the input order.");
    const again = novemberRows();
    const third = placementOf(
      [
        { key: MAIN_KEY, activity: again.main, preference: {} },
        { key: SIDE_KEY, activity: again.side, preference: {} },
      ],
      SHOWN_AT,
    );
    assert.deepEqual(third, first, "A rebuild moves a row.");
    return { placement: first };
  });

  await step("regression: only the side thread shows Working, the November main stays Settled", async () => {
    const { main, side } = novemberRows();
    const placement = placementOf(
      [
        { key: MAIN_KEY, activity: main, preference: {} },
        { key: SIDE_KEY, activity: side, preference: {} },
      ],
      SHOWN_AT,
    );
    const mainElapsedMinutes = main.startedAt === undefined ? null : Math.floor((SHOWN_AT - main.startedAt) / 60_000);
    const evidence = `placement ${JSON.stringify(placement)}, main phase ${main.phase}, main elapsed minutes ${mainElapsedMinutes}`;
    assert.deepEqual(
      placement,
      { working: [SIDE_KEY], settled: [MAIN_KEY] },
      `The main row duplicates the side work. ${evidence}`,
    );
    assert.ok(main.eventAt <= Date.parse(AGENT_UPDATED), `The main row takes the side time. ${evidence}`);
    assert.equal(main.startedAt, undefined, `The main row starts now. ${evidence}`);
    return { placement, mainElapsedMinutes, mainEventAt: main.eventAt };
  });

  report.passed = true;
} finally {
  await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}
