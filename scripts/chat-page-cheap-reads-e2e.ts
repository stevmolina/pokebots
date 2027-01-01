// Checks that a repeated chat page read skips the mailbox repair and the count of older rows, and that
// it still gives the same page as a read that skips nothing. Runs the real SQLite, agent, mailbox and
// team stores, agent service and Team API server on a temporary profile. No app, provider, account or
// network is started.
//
// For a chat of 1,000 and of 50,000 messages, with completed, queued and teammate deliveries:
// - Repeated clean reads write nothing and do no second page lookup.
// - After each change (send, turn start and end, queue edit, reorder, cancel, reaction, append, edit,
//   stream, delete, replay, rollback) the page is deep-equal to two references: a new agent service on
//   the same stores, which has no record of an earlier repair, and new stores on a new connection.
// - A failed mailbox write and a failed repair write leave no "current" record: the next read repairs.
// - Another connection changes a row and keeps the revision: the next read sees it.
// - A process dies (SIGKILL) between the mailbox write and the chat write, in each order. The first
//   read after the restart repairs the chat.
// - Each Team API page read lists the agents once, and a removed agent gives 404 on the next request.
// - The older-row queries read only the order index.
// Then it times reads of 1 and 50 messages, repeated and after a change of the chat before each read.
//
// Run: bun --conditions=browser scripts/chat-page-cheap-reads-e2e.ts
// `--timings-only` skips the checks, so the same file can time an older checkout. `--sizes=1000` runs
// other chat sizes.
// Writes .openbot-build/chat-page-cheap-reads-e2e/report.json.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ConversationMessage, ConversationPage, ConversationPageAnchor } from "@pokebots/contracts/ipc";
import { teamCapabilitiesForProtocol } from "@pokebots/contracts/team-protocol/current";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { plugin } from "bun";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { withTransaction } from "../src/backend/database/sqlite-transaction";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import type { TeamApiBrowser } from "../src/main/team-api/dependencies";

plugin({
  name: "chat-page-electron-boundary",
  setup(build) {
    class Inert {}
    build.module("electron", () => ({
      loader: "object",
      exports: {
        app: { getPath: () => tmpdir(), getVersion: () => "1.0.0", isPackaged: false, on: () => undefined },
        BrowserWindow: Object.assign(class extends Inert {}, { getAllWindows: () => [] }),
        MessageChannelMain: class extends Inert {},
        Notification: Object.assign(class extends Inert {}, { isSupported: () => false }),
        clipboard: {},
        dialog: {},
        ipcMain: { handle: () => undefined, removeHandler: () => undefined, on: () => undefined },
        nativeImage: {},
        net: {},
        powerMonitor: { on: () => undefined },
        safeStorage: { isEncryptionAvailable: () => false },
        screen: {},
        session: {},
        shell: { openExternal: async () => undefined },
        systemPreferences: {},
        webContents: { getAllWebContents: () => [] },
      },
    }));
  },
});

const OUT = resolve(import.meta.dirname, "../.openbot-build/chat-page-cheap-reads-e2e");
const SAMPLES = 200;
const CLEAN_READS = 20;
const READER = "reader-1";
const timingsOnly = process.argv.includes("--timings-only");
const argument = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

const SIZES = (argument("sizes") ?? "1000,50000").split(",").map(Number);

const unused = () => Effect.die(new Error("Unused browser method."));
const agentBrowser: AgentBrowserHost = {
  listTabs: () => [],
  beginTakeover: unused,
  endTakeover: () => undefined,
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  onChanged: () => () => undefined,
  onControlChanged: () => () => undefined,
  onDocumentChanged: () => () => undefined,
  clearControls: () => undefined,
  endControl: () => undefined,
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};
const teamBrowser: TeamApiBrowser = {
  listTabs: () => [],
  getControlState: () => ({ sessions: [] }),
  open: unused,
  activate: unused,
  navigate: unused,
  reload: unused,
  stop: unused,
  setColorScheme: unused,
  takeUserControl: unused,
  startTeach: unused,
  stopTeach: () => [],
  releaseUserControl: () => undefined,
  releaseUserControlHeldBy: () => undefined,
  releaseUserControlRefused: () => undefined,
  close: unused,
  capturePreview: unused,
  setVisible: unused,
  getDisplayState: () => ({ tabs: [], activeTabId: null }),
  loadUrl: unused,
  isPrivate: () => false,
  startView: unused,
  dispatchViewInput: unused,
  copyViewSelection: unused,
  importSignIn: unused,
};

interface Counts {
  /** Page reads of the database: one for the caller, one more for each mailbox repair pass. */
  pageReads: number;
  writes: number;
}

/** The real stores and agent service on `root`. `AgentService.initialize` would start the provider CLIs. */
async function openHost(root: string) {
  const userData = join(root, "user-data");
  const database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, join(root, "home"), database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, database);
  const sidebarLayout = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  await runCauseEffect(sidebarLayout.initialize());
  await runCauseEffect(store.initialize());
  await runCauseEffect(mailbox.initialize());
  const service = () => new AgentService({ store, mailbox, browser: agentBrowser, sidebarLayout });
  const agents = service();
  const counts: Counts = { pageReads: 0, writes: 0 };
  const readConversationPage = database.readConversationPage.bind(database);
  database.readConversationPage = (...input) => {
    counts.pageReads += 1;
    return readConversationPage(...input);
  };
  const persistConversationChanges = database.persistConversationChanges.bind(database);
  database.persistConversationChanges = (input) => {
    counts.writes += 1;
    return persistConversationChanges(input);
  };
  return { root, database, store, mailbox, sidebarLayout, agents, service, counts, close: () => database.close() };
}
type Host = Awaited<ReturnType<typeof openHost>>;

const read = (
  agents: AgentService,
  agentId: string,
  limit: number,
  anchor?: ConversationPageAnchor,
  hideEvents = false,
) =>
  runCauseEffect(
    agents.readConversationPageFor(
      agentId,
      READER,
      anchor,
      limit,
      hideEvents ? { excludeRoutineEvents: true, excludeRoutineRunEvents: true, excludeHostedSiteEvents: true } : {},
    ),
  );

function message(
  id: string,
  turnId: string,
  at: number,
  extra: Partial<ConversationMessage> = {},
): ConversationMessage {
  return {
    id,
    turnId,
    author: "assistant",
    text: `Answer ${id}. ${"Some text of a usual length. ".repeat(4)}`,
    createdAt: new Date(at).toISOString(),
    status: "completed",
    reactions: [],
    reaction: null,
    ...extra,
  };
}

async function send(host: Host, agentId: string, text: string, senderAgentId?: string): Promise<string> {
  const receipt = await runCauseEffect(
    host.mailbox.enqueue({
      sender: senderAgentId ? { kind: "agent", agentId: senderAgentId } : { kind: "user" },
      recipientAgentIds: [agentId],
      text,
    }),
  );
  const id = receipt.deliveries[0]?.id;
  assert.ok(id);
  return id;
}

async function finish(host: Host, deliveryId: string, turnId: string): Promise<void> {
  await runCauseEffect(host.mailbox.markStarting(deliveryId));
  await runCauseEffect(host.mailbox.markRunning(deliveryId, turnId));
  await runCauseEffect(host.mailbox.markTerminal(deliveryId, "completed"));
}

async function seed(host: Host, size: number) {
  const create = (name: string) =>
    runCauseEffect(
      host.store.createAgent({ name, description: name, avatarSeed: name.toLowerCase(), avatarHue: null }),
    );
  const agent = await create("Writer");
  const teammate = await create("Reviewer");
  const threadId = host.store.ensureThreadIdNow(agent.id);
  const start = Date.now() - 400 * 86_400_000;
  // Turns of four messages and, at times, an event that some clients do not show.
  host.database.persistConversation(
    {
      agentId: agent.id,
      threadId,
      activeTurnId: null,
      revision: 0,
      messages: Array.from({ length: size }, (_, index) => {
        const turn = `turn-${Math.floor(index / 4)}`;
        return message(`seed-${index}`, turn, start + index * 1_000, {
          author: index % 4 === 0 ? "user" : "assistant",
          ...(index % 97 === 1 ? { itemType: "routine_event:created" } : {}),
        });
      }),
    },
    "e2e.seeded",
  );
  for (let index = 0; index < 60; index += 1) {
    const turnId = `sent-${index}`;
    const id = await send(host, agent.id, `Request ${index}`, index % 5 === 0 ? teammate.id : undefined);
    await finish(host, id, turnId);
    append(host, agent.id, threadId, message(`sent-${index}-answer`, turnId, Date.now()));
  }
  for (const text of ["Queued 1", "Queued 2"]) await send(host, agent.id, text);
  // The reader has read the chat, as most have. A long unread part costs a count of its own.
  const [newest] = (await read(host.agents, agent.id, 1)).messages.slice(-1);
  assert.ok(newest);
  await runCauseEffect(host.agents.markConversationRead(agent.id, READER, newest.id));
  return { agentId: agent.id, teammateId: teammate.id, threadId };
}
type Chat = Awaited<ReturnType<typeof seed>>;

function append(host: Host, agentId: string, threadId: string, added: ConversationMessage): void {
  host.database.appendConversationMessage({
    agentId,
    threadId,
    activeTurnId: null,
    message: added,
    eventType: "e2e.appended",
  });
}

/** Pages of several sizes, places and filters. */
async function pages(agents: AgentService, agentId: string): Promise<ConversationPage[]> {
  const latest = await read(agents, agentId, 50);
  const result = [latest];
  for (const limit of [1, 100]) result.push(await read(agents, agentId, limit));
  result.push(await read(agents, agentId, 50, undefined, true));
  const cursor = latest.pageInfo.olderCursor;
  if (cursor) result.push(await read(agents, agentId, 50, { type: "before", cursor }));
  const middle = latest.messages[Math.floor(latest.messages.length / 2)];
  if (middle) result.push(await read(agents, agentId, 20, { type: "around", messageId: middle.id }));
  return result;
}

type CheckDetail = Record<string, number | boolean | string[][]>;

interface Check {
  name: string;
  size?: number;
  detail: CheckDetail;
}
const checks: Check[] = [];

/**
 * Reads the pages as a client does, then compares them with the references. `saved` is false when the
 * mailbox holds a change that its write lost, which new stores cannot know.
 */
async function sameAsReferences(host: Host, chat: Chat, name: string, size: number, saved = true): Promise<void> {
  const before = { ...host.counts };
  const actual = await pages(host.agents, chat.agentId);
  const repairWrites = host.counts.writes - before.writes;
  // A new service on the same stores has no record of an earlier repair.
  const afterRead = host.counts.writes;
  assert.deepEqual(await pages(host.service(), chat.agentId), actual, `${name}: a read that always repairs differs.`);
  assert.equal(host.counts.writes, afterRead, `${name}: the read left a repair undone.`);
  if (saved) {
    const reference = await openHost(host.root);
    try {
      assert.deepEqual(await pages(reference.agents, chat.agentId), actual, `${name}: new stores read another page.`);
      assert.equal(reference.counts.writes, 0, `${name}: new stores found a repair to write.`);
    } finally {
      reference.close();
    }
    for (const page of actual) {
      const first = page.messages[0];
      if (first) assert.equal(page.pageInfo.hasOlder, page.pageInfo.olderCursor !== null, name);
    }
    const rows = host.database.connection
      .prepare("SELECT COUNT(*) AS count FROM projection_thread_messages WHERE thread_id = ? AND item_type IS NOT ?")
      .get(chat.threadId, "agent-welcome-v1");
    const latest = actual[0];
    assert.equal(Number(rows?.count), (latest?.pageInfo.olderCount ?? 0) + (latest?.messages.length ?? 0), name);
  }
  checks.push({ name, size, detail: { pages: actual.length, repairWrites, comparedWithNewStores: saved } });
}

async function cleanReads(host: Host, chat: Chat, name: string, size: number): Promise<void> {
  const first = await read(host.agents, chat.agentId, 50);
  await read(host.agents, chat.agentId, 50);
  const before = { ...host.counts };
  for (let index = 0; index < CLEAN_READS; index += 1)
    assert.deepEqual(await read(host.agents, chat.agentId, 50), { ...first, revision: first.revision });
  const pageReads = host.counts.pageReads - before.pageReads;
  assert.equal(host.counts.writes, before.writes, `${name}: a clean read wrote.`);
  assert.equal(pageReads, CLEAN_READS, `${name}: a clean read did a second page lookup.`);
  checks.push({ name, size, detail: { reads: CLEAN_READS, pageReads, repairWrites: 0 } });
}

async function verifyChanges(host: Host, chat: Chat, size: number): Promise<void> {
  const { agentId, threadId, teammateId } = chat;
  const { mailbox, database } = host;
  // Sent now, so the newest page shows what each step changes.
  const firstQueued = await send(host, agentId, "Queued 3");
  const secondQueued = await send(host, agentId, "Queued 4");
  await sameAsReferences(host, chat, "first read", size);
  await cleanReads(host, chat, "clean reads", size);

  /** `repairs` tells that the change is only in the mailbox, so the read must write it to the chat. */
  const step = async (name: string, change: () => unknown, repairs = false) => {
    await change();
    await sameAsReferences(host, chat, name, size);
    if (repairs) assert.ok(checks.at(-1)?.detail.repairWrites, `${name}: the read did not repair the chat.`);
    await cleanReads(host, chat, `clean reads after: ${name}`, size);
  };
  await step("reorder the queue", () =>
    runCauseEffect(mailbox.reorderQueue(agentId, mailbox.queuedDeliveryIds(agentId).reverse())),
  );
  await step(
    "edit a queued message",
    () => runCauseEffect(mailbox.updateQueuedMessage(agentId, firstQueued, "Queued 3, edited", [], [])),
    true,
  );
  await step("start a delivery", () => runCauseEffect(mailbox.markStarting(secondQueued)), true);
  await step("run a delivery", () => runCauseEffect(mailbox.markRunning(secondQueued, "turn-now")), true);
  await step("append the answer", () =>
    append(host, agentId, threadId, message("now-answer", "turn-now", Date.now(), { status: "streaming" })),
  );
  await step("stream more text", () =>
    database.persistStreamingMessage({
      snapshot: {
        ...database.readConversation(agentId, threadId),
        messages: [message("now-answer", "turn-now", Date.now(), { text: "More text", status: "streaming" })],
      },
      messageId: "now-answer",
      eventType: "e2e.streamed",
    }),
  );
  await step("end the delivery", () => runCauseEffect(mailbox.markTerminal(secondQueued, "completed")), true);
  await step("cancel a queued message", () => runCauseEffect(mailbox.cancel(agentId, firstQueued)), true);
  await step("get a teammate's message", () => send(host, agentId, "From a teammate", teammateId));
  await step("send to a teammate", () => send(host, teammateId, "To a teammate", agentId));
  await step("react", () => runCauseEffect(mailbox.setReaction(agentId, "now-answer", { kind: "user" }, "👍")), true);
  await step("edit an old message", () => {
    const [old] = database.readConversationMessages(agentId, threadId, ["seed-9"]);
    assert.ok(old);
    database.persistConversationChanges({
      agentId,
      threadId,
      activeTurnId: null,
      changedMessages: [{ ...old, text: "An old message, edited" }],
      eventType: "e2e.edited",
    });
  });
  await step("delete an old, a new and a delivered message", () =>
    database.persistConversationChanges({
      agentId,
      threadId,
      activeTurnId: null,
      changedMessages: [],
      deletedMessageIds: ["seed-10", "now-answer", secondQueued],
      eventType: "e2e.deleted",
    }),
  );
  await step("load the chat in memory", () => runCauseEffect(host.agents.readConversation(agentId)));
  await step("send with the chat in memory", () => send(host, agentId, "One more"));

  // A write that rolls back can give its revision again. Reads inside the transaction see its rows.
  const committed = await read(host.agents, agentId, 50);
  assert.throws(() =>
    withTransaction(database.connection, () => {
      append(host, agentId, threadId, message("rolled-back", "turn-rolled-back", Date.now()));
      const inside = Effect.runSync(host.agents.readConversationPageFor(agentId, READER, undefined, 50));
      assert.ok(inside.messages.some(({ id }) => id === "rolled-back"));
      throw new Error("roll back");
    }),
  );
  assert.deepEqual(await read(host.agents, agentId, 50), committed);
  await sameAsReferences(host, chat, "roll back a chat write", size);
  await step("append at the revision that rolled back", () =>
    append(host, agentId, threadId, message("after-rollback", "turn-after", Date.now())),
  );

  // The replay can write other rows under the revision that the thread had.
  database.connection
    .prepare(
      `UPDATE projection_thread_messages SET message_json = json_set(message_json, '$.text', 'Damaged')
       WHERE thread_id = ? AND message_id = 'after-rollback'`,
    )
    .run(threadId);
  await step("replay the thread", () => database.rebuildThreadProjection(threadId));
  const replayed = await read(host.agents, agentId, 50);
  assert.ok(!replayed.messages.some(({ text }) => text === "Damaged"));

  // Another program commits to the file and keeps the revision.
  await step(
    "another connection removes a delivered message",
    () => {
      const removed = replayed.messages.find(({ delivery }) => delivery?.status === "completed");
      assert.ok(removed);
      const other = new DatabaseSync(database.path);
      other
        .prepare("DELETE FROM projection_thread_messages WHERE thread_id = ? AND message_id = ?")
        .run(threadId, removed.id);
      other.close();
      assert.ok(!database.readConversationMessages(agentId, threadId, [removed.id]).length);
    },
    true,
  );

  // The mailbox write fails: memory has the change, the database does not. Each read repairs.
  const lost = await send(host, agentId, "Its start is not saved");
  await cleanReads(host, chat, "clean reads before a failed write", size);
  database.connection.exec(
    "CREATE TEMP TRIGGER fail_mailbox BEFORE UPDATE ON main.projection_deliveries BEGIN SELECT RAISE(ABORT, 'e2e'); END",
  );
  await assert.rejects(runCauseEffect(mailbox.markStarting(lost)));
  database.connection.exec("DROP TRIGGER fail_mailbox");
  await sameAsReferences(host, chat, "a mailbox write fails", size, false);
  const unsaved = host.counts.pageReads;
  for (let index = 0; index < CLEAN_READS; index += 1) await read(host.agents, agentId, 50);
  assert.equal(host.counts.pageReads - unsaved, CLEAN_READS * 2, "Each read repairs while a change is not saved.");
  checks.push({ name: "each read repairs while a change is not saved", size, detail: { reads: CLEAN_READS } });
  await step(
    "the next mailbox write saves the change",
    () => runCauseEffect(mailbox.markRunning(lost, "turn-lost")),
    true,
  );

  // The repair write fails: the read fails, and the next one tries again.
  const unrepaired = await send(host, agentId, "Its chat row is not saved");
  database.connection.exec(
    "CREATE TEMP TRIGGER fail_chat BEFORE INSERT ON main.projection_thread_messages BEGIN SELECT RAISE(ABORT, 'e2e'); END",
  );
  await assert.rejects(read(host.agents, agentId, 50));
  await assert.rejects(read(host.agents, agentId, 50));
  database.connection.exec("DROP TRIGGER fail_chat");
  assert.ok((await read(host.agents, agentId, 50)).messages.some(({ id }) => id === unrepaired));
  await step("a repair write fails, then succeeds", () => undefined);

  await step("delete the history", () => database.deleteThreadHistory({ agentId, threadId }));
}

function verifyOlderOption(host: Host, chat: Chat, size: number): void {
  const statements = new Set<string>();
  const prepare = host.database.connection.prepare.bind(host.database.connection);
  host.database.connection.prepare = (sql: string) => {
    if (/older_count|AS found/u.test(sql)) statements.add(sql);
    return prepare(sql);
  };
  for (const limit of [1, 50, 100]) {
    const full = host.database.readConversationPage(chat.agentId, chat.threadId, { type: "latest" }, limit);
    const cheap = host.database.readConversationPage(chat.agentId, chat.threadId, { type: "latest" }, limit, {
      older: "exists",
    });
    const { olderCount, oldestAt, ...pageInfo } = full.pageInfo;
    assert.ok(olderCount && oldestAt);
    assert.deepEqual(cheap, { ...full, pageInfo });
  }
  // A page that a filter empties of older rows, and the oldest page.
  const oldest = host.database.readConversationPage(
    chat.agentId,
    chat.threadId,
    { type: "around", messageId: "seed-0" },
    1,
    { older: "exists" },
  );
  assert.deepEqual(oldest.pageInfo, { hasOlder: false, olderCursor: null });
  host.database.connection.prepare = prepare;
  const plans = [...statements].map((sql) =>
    prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...Array.from(sql.matchAll(/\?/gu), () => null))
      .map((row) => String(row.detail)),
  );
  assert.equal(plans.length, 2);
  for (const plan of plans)
    assert.ok(
      plan.some((line) => line.includes("USING COVERING INDEX thread_messages_shown_order")),
      `The older rows are not read from the order index: ${plan.join("; ")}`,
    );
  checks.push({ name: "`older: exists` gives the same page without the count", size, detail: { plans } });
}

/** Runs in a child process, which dies between the two writes. */
async function crash(root: string, kind: string, agentId: string): Promise<never> {
  const host = await openHost(root);
  const threadId = host.store.ensureThreadIdNow(agentId);
  await read(host.agents, agentId, 50);
  if (kind === "mailbox-first") {
    // The mailbox says that the turn ended. The chat has no row of the request yet.
    await finish(host, await send(host, agentId, "Before the crash"), "turn-crash");
  } else {
    // The chat says that the request runs in a turn. The mailbox still has it in the queue.
    const id = await send(host, agentId, "Before the other crash");
    const sent = host.mailbox.conversationMessages(agentId).find((entry) => entry.id === id);
    assert.ok(sent?.delivery);
    append(host, agentId, threadId, {
      ...sent,
      turnId: "turn-crash-2",
      delivery: { ...sent.delivery, status: "running", position: null },
    });
  }
  process.kill(process.pid, "SIGKILL");
  return new Promise(() => {});
}

async function verifyCrashes(root: string, chat: Chat, size: number): Promise<void> {
  for (const kind of ["mailbox-first", "chat-first"]) {
    const child = spawnSync(
      process.execPath,
      ["--conditions=browser", import.meta.path, `--crash=${kind}`, `--root=${root}`, `--agent=${chat.agentId}`],
      { encoding: "utf8" },
    );
    assert.equal(child.signal, "SIGKILL", child.stderr);
    const host = await openHost(root);
    try {
      const text = kind === "mailbox-first" ? "Before the crash" : "Before the other crash";
      const stored = host.database.readConversation(chat.agentId, chat.threadId).messages;
      const storedCopy = stored.find((entry) => entry.text === text);
      assert.equal(storedCopy?.turnId, kind === "mailbox-first" ? undefined : "turn-crash-2");
      const page = await read(host.agents, chat.agentId, 50);
      const repaired = page.messages.find((entry) => entry.text === text);
      assert.equal(repaired?.delivery?.status, kind === "mailbox-first" ? "completed" : "queued");
      assert.ok(host.counts.writes > 0, "The first read after a restart repairs the chat.");
      await sameAsReferences(host, chat, `restart after a crash: ${kind}`, size);
      await cleanReads(host, chat, `clean reads after a crash: ${kind}`, size);
    } finally {
      host.close();
    }
  }
}

async function verifyTeamApi(host: Host, chat: Chat): Promise<void> {
  const { TeamApiServer } = await import("../src/main/team-api-server");
  const { TeamStore } = await import("../src/main/team-store");
  const { AGENT_ACCESS_FILE, AgentAccessStore } = await import("../src/main/agent-access-store");
  const userData = join(host.root, "user-data");
  const store = new TeamStore(join(userData, "team.json"));
  await runCauseEffect(store.initialize());
  await runCauseEffect(store.configure("E2E Host", "owner", "password-123"));
  const owner = store.listMembers()[0];
  assert.ok(owner);
  const session = store.openRemoteSession({
    sessionId: "session-1",
    userId: "user-1",
    membershipId: owner.id,
    role: "owner",
    expiresAt: Date.now() + 3_600_000,
  });
  const { agents } = host;
  const server = new TeamApiServer({
    appVersion: "1.0.0",
    store,
    agents,
    mailbox: host.mailbox,
    browser: teamBrowser,
    sidebarLayout: host.sidebarLayout,
    agentAccess: new AgentAccessStore(join(userData, AGENT_ACCESS_FILE)),
  });
  const request = async (path: string) => {
    const answer = await server.dispatchInternalRequest({
      method: "GET",
      path,
      headers: {
        Authorization: `Bearer ${session.sessionToken}`,
        "OpenBot-Protocol-Version": String(TEAM_PROTOCOL_V10),
        "OpenBot-App-Version": "1.0.0",
      },
      protocol: TEAM_PROTOCOL_V10,
      capabilities: new Set<string>(teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10)),
    });
    return answer.status;
  };
  await Effect.runPromise(server.start());
  try {
    const listAgents = agents.listAgents.bind(agents);
    let lists = 0;
    let gone = false;
    agents.listAgents = () => {
      lists += 1;
      return listAgents().filter((agent) => !gone || agent.id !== chat.agentId);
    };
    const detail: CheckDetail = {};
    for (const action of ["conversation-page?limit=50", "conversation"]) {
      lists = 0;
      assert.equal(await request(`/v1/agents/${chat.agentId}/${action}`), 200);
      detail[action] = lists;
      if (!timingsOnly) assert.equal(lists, 1, `${action} lists the agents once.`);
    }
    gone = true;
    assert.equal(await request(`/v1/agents/${chat.agentId}/conversation-page?limit=50`), 404);
    gone = false;
    assert.equal(await request(`/v1/agents/${chat.agentId}/conversation-page?limit=50`), 200);
    checks.push({ name: "Team API: agent lists for each request; a removed agent gives 404", detail });
  } finally {
    await Effect.runPromise(server.stop());
  }
}

interface Timing {
  size: number;
  limit: number;
  kind: "repeated" | "after a chat change" | "after a mailbox change";
  samples: number;
  medianMs: number;
  p95Ms: number;
  pageReads: number;
}

async function time(host: Host, chat: Chat, size: number, timings: Timing[]): Promise<void> {
  for (const kind of ["repeated", "after a chat change", "after a mailbox change"] as const) {
    for (const limit of [1, 50]) {
      for (let index = 0; index < 10; index += 1) await read(host.agents, chat.agentId, limit);
      const samples: number[] = [];
      const before = host.counts.pageReads;
      for (let index = 0; index < SAMPLES; index += 1) {
        if (kind === "after a chat change")
          append(
            host,
            chat.agentId,
            chat.threadId,
            message(`${kind}-${limit}-${index}`, `t-${limit}-${index}`, Date.now()),
          );
        else if (kind === "after a mailbox change")
          await runCauseEffect(
            host.mailbox.setReaction(chat.agentId, "seed-1", { kind: "user" }, index % 2 ? null : "👍"),
          );
        const started = performance.now();
        await read(host.agents, chat.agentId, limit);
        samples.push(performance.now() - started);
      }
      samples.sort((a, b) => a - b);
      const at = (part: number) => Number((samples[Math.floor(samples.length * part)] ?? 0).toFixed(3));
      timings.push({
        size,
        limit,
        kind,
        samples: SAMPLES,
        medianMs: at(0.5),
        p95Ms: at(0.95),
        pageReads: host.counts.pageReads - before,
      });
    }
  }
}

const crashKind = argument("crash");
if (crashKind) await crash(argument("root") ?? "", crashKind, argument("agent") ?? "");

const report: { passed: boolean; timingsOnly: boolean; error?: string; checks: Check[]; timings: Timing[] } = {
  passed: false,
  timingsOnly,
  checks,
  timings: [],
};
try {
  for (const size of SIZES) {
    const root = await mkdtemp(join(tmpdir(), "openbot-cheap-reads-"));
    let host = await openHost(root);
    try {
      const chat = await seed(host, size);
      await time(host, chat, size, report.timings);
      if (size === SIZES[0]) await verifyTeamApi(host, chat);
      if (!timingsOnly) {
        verifyOlderOption(host, chat, size);
        host.close();
        await verifyCrashes(root, chat, size);
        host = await openHost(root);
        await verifyChanges(host, chat, size);
      }
    } finally {
      host.close();
      await rm(root, { recursive: true, force: true });
    }
  }
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
}
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(
  `${JSON.stringify({ passed: report.passed, error: report.error, checks: checks.length, timings: report.timings }, null, 1)}\n`,
);
process.exit(report.passed ? 0 : 1);
