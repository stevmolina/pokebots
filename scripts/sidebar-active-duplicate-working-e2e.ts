// Replays the duplicate Working rows through the real mailbox store and sidebar projections.
// Run: bun scripts/sidebar-active-duplicate-working-e2e.ts
// Writes .openbot-build/sidebar-active-duplicate-working-e2e/report.json.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AgentRuntimeWorkItem, AgentTask, ConversationTurnTrace, QueueDelivery } from "@pokebots/contracts/ipc";
import { reconcileQueuesWithRuntimeWork } from "@pokebots/team-client/dynamic-island-coordinator";
import { groupSidebarChats } from "@pokebots/ui/features/sidebar/sidebar-chat-sections";
import {
  type SidebarThreadActivity,
  sidebarThreadActivity,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";

// Load the renderer modules at runtime to keep their JSX dependencies out of the Node type checker.
const rendererUrl = (path: string) =>
  pathToFileURL(resolve(import.meta.dirname, "../src/renderer/src/features", path)).href;
const {
  sidebarMainThreadActivity,
}: {
  sidebarMainThreadActivity: (input: {
    state: undefined;
    workId?: string;
    progress?: { turnId: string; activity: string };
    updatedAt: string;
    lastMessageAt?: string;
    messages: readonly {
      author: string;
      body?: string;
      status?: string;
      createdAt: string;
      trace?: ConversationTurnTrace;
    }[];
    userAuthor: "you";
    queue: readonly QueueDelivery[];
    unread: boolean;
  }) => SidebarThreadActivity;
} = await import(rendererUrl("sidebar/sidebar-active-threads.ts"));
const {
  sidebarTaskActivity,
}: {
  sidebarTaskActivity: (task: AgentTask, options: { unread: number }) => { activity: SidebarThreadActivity };
} = await import(rendererUrl("agent-threads/sidebar-agent-threads.ts"));

const lastUserMessage = "2026-11-26T23:21:17.568Z";
const lastMainReply = "2026-11-26T23:22:07.162Z";
const profileUpdatedAt = "2026-12-05T03:44:33.047Z";
const sideUpdatedAt = "2026-12-08T00:25:53.394Z";
const detectedAt = Date.parse("2026-12-08T00:26:53.000Z");
const shownAt = Date.parse("2026-12-08T00:27:23.000Z");
const mainChat = {
  state: undefined,
  updatedAt: profileUpdatedAt,
  userAuthor: "you",
  unread: false,
} as const;
const mainMessages = [
  { author: "you", body: "November Photos", createdAt: lastUserMessage },
  {
    author: "assistant",
    status: "completed",
    createdAt: lastMainReply,
    trace: { startedAt: lastUserMessage, endedAt: lastMainReply, steps: [] },
  },
];

const output = resolve(import.meta.dirname, "../.openbot-build/sidebar-active-duplicate-working-e2e");
const root = await mkdtemp(join(tmpdir(), "sidebar-duplicate-working-"));
const userData = join(root, "user-data");
const database = new PokebotsDatabase(userData);
const store = new AgentStore(userData, join(root, "home"), database);
const mailbox = new MailboxStore(userData, store.sharedRoot, database);
const report: { passed: boolean; placement?: Record<string, string[]>; mainElapsedMinutes?: number | null } = {
  passed: false,
};

/** The sidebar sections of the two chats, from the shared chat rule. A quiet chat of an earlier day goes to Settled. */
function placementOf(main: SidebarThreadActivity, side: SidebarThreadActivity, now: number) {
  const rows = [
    { key: "november-main", activity: main, preference: {} },
    { key: "december-side", activity: side, preference: {} },
  ];
  const sections = groupSidebarChats(rows, now);
  const placement: Record<string, string[]> = {};
  for (const [name, items] of Object.entries(sections)) {
    if (items.length) placement[name] = items.map((item) => item.key);
  }
  return placement;
}

async function startDelivery(agentId: string, text: string, taskId?: string): Promise<string> {
  const receipt = await runCauseEffect(
    mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agentId], text, ...(taskId ? { taskId } : {}) }),
  );
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId);
  await runCauseEffect(mailbox.markStarting(deliveryId));
  return deliveryId;
}

try {
  await runCauseEffect(store.initialize());
  await runCauseEffect(mailbox.initialize());
  const agent = await runCauseEffect(
    store.createAgent({ name: "Fixture agent", description: "", avatarSeed: "fixture-agent", avatarHue: null }),
  );
  const taskId = crypto.randomUUID();
  const sideDeliveryId = await startDelivery(agent.id, "December side session", taskId);
  const reconcile = (work: AgentRuntimeWorkItem[], mainTurns: ReadonlyMap<string, string> = new Map()) =>
    reconcileQueuesWithRuntimeWork({ [agent.id]: mailbox.listQueue(agent.id) }, work, mainTurns)[agent.id]
      ?.deliveries ?? [];

  const starting = mailbox.listRuntimeWork([agent.id], new Map());
  const sideTurnId = crypto.randomUUID();
  await runCauseEffect(mailbox.markRunning(sideDeliveryId, sideTurnId));
  const work = mailbox.listRuntimeWork([agent.id], new Map());
  assert.equal(work[0]?.turnId, sideTurnId);
  assert.deepEqual(mailbox.listQueue(agent.id).deliveries, []);

  const task: AgentTask = {
    id: taskId,
    agentId: agent.id,
    threadId: taskId,
    origin: "user",
    title: "December side session",
    state: "running",
    outcome: null,
    hold: null,
    activeTurnId: sideTurnId,
    activity: "editing",
    progress: null,
    error: null,
    queuedMessages: [],
    createdAt: sideUpdatedAt,
    updatedAt: sideUpdatedAt,
    closedAt: null,
  };
  const side = sidebarTaskActivity(task, { unread: 0 }).activity;
  assert.equal(side.step, "editing");
  assert.equal(sidebarTaskActivity({ ...task, activeTurnId: null }, { unread: 0 }).activity.step, undefined);
  const before = sidebarMainThreadActivity({ ...mainChat, messages: mainMessages, queue: [] });
  const next = sidebarMainThreadActivity({ ...mainChat, messages: mainMessages, queue: reconcile(work) });
  const main = sidebarThreadActivity(next, before, detectedAt);
  const placement = placementOf(main, side, shownAt);
  report.placement = placement;
  report.mainElapsedMinutes = main.startedAt === undefined ? null : Math.floor((shownAt - main.startedAt) / 60_000);
  process.stdout.write(`${JSON.stringify({ placement, mainElapsedMinutes: report.mainElapsedMinutes })}\n`);
  assert.deepEqual(placement, { working: ["december-side"], settled: ["november-main"] });
  assert.equal(main.eventAt, Date.parse(lastMainReply));
  assert.equal(main.startedAt, undefined);
  assert.deepEqual(reconcile(starting), []);

  const fromProfile = sidebarThreadActivity(
    sidebarMainThreadActivity({ ...mainChat, messages: [], queue: [] }),
    undefined,
    detectedAt,
  );
  const fromRuntime = sidebarThreadActivity(
    sidebarMainThreadActivity({ ...mainChat, lastMessageAt: lastMainReply, messages: [], queue: [] }),
    fromProfile,
    detectedAt,
  );
  const opened = sidebarThreadActivity(next, fromRuntime, shownAt);
  assert.deepEqual(placementOf(fromRuntime, side, shownAt), placement);
  assert.deepEqual(placementOf(opened, side, shownAt), placement);
  assert.equal(opened.eventAt, fromRuntime.eventAt);

  const mainDeliveryId = await startDelivery(agent.id, "Main chat work");
  const mainTurnId = crypto.randomUUID();
  await runCauseEffect(mailbox.markRunning(mainDeliveryId, mainTurnId));
  const simultaneous = reconcile(mailbox.listRuntimeWork([agent.id], new Map()), new Map([[agent.id, mainTurnId]]));
  assert.deepEqual(
    simultaneous.map((delivery) => delivery.id),
    [mainDeliveryId],
  );
  const mainWorking = sidebarMainThreadActivity({ ...mainChat, messages: mainMessages, queue: simultaneous });
  assert.deepEqual(placementOf(mainWorking, side, shownAt).working?.sort(), ["december-side", "november-main"]);

  const liveMain = { ...mainChat, messages: mainMessages, queue: simultaneous, workId: mainTurnId };
  const progress = { turnId: mainTurnId, activity: "reading" };
  assert.equal(sidebarMainThreadActivity({ ...liveMain, progress }).step, "reading");
  assert.equal(
    sidebarMainThreadActivity({ ...liveMain, progress: { ...progress, turnId: sideTurnId } }).step,
    "working",
  );
  assert.equal(
    sidebarMainThreadActivity({ ...liveMain, progress: { ...progress, activity: "unknown" } }).step,
    "working",
  );

  report.passed = true;
  process.stdout.write(
    "Passed: side-only work, side launch before a turn ID, opening the old chat, and simultaneous work.\n",
  );
} finally {
  database.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}
