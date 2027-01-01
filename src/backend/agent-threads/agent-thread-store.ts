import { randomUUID } from "node:crypto";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  AGENT_TASK_OUTCOMES,
  type AgentTaskOutcome,
  type AgentTaskRuntime,
  type AttachmentSummary,
  CONVERSATION_PLAN_ITEM_TYPE,
  type ConversationMessage,
  isAgentTaskRuntime,
  parseConversationPlanText,
} from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isOneOf, isString } from "@pokebots/contracts/runtime-values";
import { type PullRequestTextOptions, reportedPullRequests } from "../agent-tasks/thread-pull-requests";
import { UNREAD_FILTER } from "../conversation-read-store";
import { ORDER_KEY_DESC } from "../database/conversation-queries";
import { deleteAggregateHistory, deleteThreadAttachments } from "../database/database-core";
import {
  databaseRow,
  databaseRows,
  decodeConversationMessageJson,
  optionalStringColumn,
  requiredStringColumn,
} from "../database/database-rows";
import { cachedStatement } from "../database/statement-cache";
import { refreshThreadOrder } from "../database/thread-message-order";
import type { PokebotsDatabase } from "../pokebots-database";
import { newThreadId, OWNER_THREAD_PREFIX } from "./owner-thread";
import { setThreadDefaultAuto } from "./session-placement";

// `projection_agent_threads` has one row for each side thread; the agent's own chat
// (`projection_agents.thread_id`) has no row. Migrations 47, 48 and 54 make the table. Deleting the thread deletes
// the row.
//
// `legacy_task_id` is the id of a task from before migration 47; mailbox records and Team API clients still name the
// thread by it. It is null for a thread created after 47. `origin` says who started it: the person, or the agent with
// its `start_task` tool. `title_source` says where the title came from: the first message (`auto`), the agent's
// `start_task` call (`agent`), or a rename (`user`). `outcome` is the end of the last turn, null before its first turn
// ends. `error` is the redacted provider error of the last failed turn; a new turn clears it. `archived_at` is set
// when the person or the agent archives the thread; an archived thread takes no message until it is restored. The
// title lives only here: the roster rewrites `projection_threads.title` to the agent name.
//
// The `branch_*` columns (migration 48) link a branch to the place it was copied from: the source thread, the message
// the person chose there, and the last copied row in the branch. They have no foreign key, because the branch outlives
// its source. All three are null for a thread that is not a branch, or all three are set; this store keeps that rule.
//
// `routine_id` (migration 54) names the routine of the agent whose runs go to this thread. Each routine has one thread
// at most, open or archived. It has no foreign key: routines are not in this database. It is null for every other
// thread.
//
// `provider`, `model` and `reasoning_effort` (migration 66) are the runtime that the thread picked for itself. All
// three are null for a thread that follows its agent, or all three are set; this store keeps that rule. The agent's
// own chat has no row, so it always runs on the agent's runtime. `provider_account_id` (migration 71) is the provider
// account that such a thread also picked: `default` is the provider's own sign-in, and null is no account of its own.
//
// `purpose` (migration 70) says whether a thread that an agent started is a chat of its own. Each one starts as
// `internal`: work that shows only inside another chat, whatever the agent asked for and whether or not it answers. Only
// an action of a person makes it `independent`, and the event `agent-thread.own-chat` records that action. Null is a
// thread of a person or a routine. A thread from an earlier build can have null or an `independent` with no such event:
// the start of the host settles it (`AgentTasks.repairOwnership`).
// `parent_agent_id` and `parent_thread_id` name the chat that asked. The thread id is null for the own chat of that
// agent, so a new own chat keeps its work. They have no foreign key: the thread outlives its parent. Both are null when
// no agent chat asked, such as for work from a channel. Work with no parent shows in the own chat of its agent.
const AGENT_THREAD_ORIGINS = ["user", "agent"] as const;
export type AgentThreadOrigin = (typeof AGENT_THREAD_ORIGINS)[number];

const AGENT_THREAD_TITLE_SOURCES = ["auto", "agent", "user"] as const;
type AgentThreadTitleSource = (typeof AGENT_THREAD_TITLE_SOURCES)[number];

const AGENT_THREAD_PURPOSES = ["internal", "independent"] as const;
type AgentThreadPurpose = (typeof AGENT_THREAD_PURPOSES)[number];

/** The chat that asked for a thread. `threadId` is null for the own chat of the agent. */
export interface AgentThreadParent {
  agentId: string;
  threadId: string | null;
}

/** What an agent made a thread for, and the chat that asked. */
export interface AgentThreadLink {
  purpose: AgentThreadPurpose;
  /** Null when no agent chat asked, such as for work from a channel or an external conversation. */
  parent: AgentThreadParent | null;
}

/** A side thread in the list of `recent`, as its sort keys: the next page starts after it. */
export interface ThreadListPosition {
  updatedAt: string;
  threadId: string;
}

/**
 * A side thread: a second conversation of one agent, with its own thread, next to the agent's own chat.
 *
 * `taskId` is the id that mailbox records, the drain's lanes and `agent-tasks-v1` clients use: the task id
 * of a thread from before migration 47, else the thread id. The two never collide: task ids start with
 * `agent-task-` and thread ids with `openbot-thread-`.
 */
export interface AgentThreadRecord {
  taskId: string;
  agentId: string;
  threadId: string;
  origin: AgentThreadOrigin;
  title: string;
  titleSource: AgentThreadTitleSource;
  /** The end of the last turn. Null before the first turn ends. */
  outcome: AgentTaskOutcome | null;
  /** The redacted provider error of the last failed turn. A new turn clears it. */
  error: string | null;
  createdAt: string;
  updatedAt: string;
  /** An archived thread takes no message until it is restored. */
  closedAt: string | null;
  /** Where a branch was copied from. Null for a thread that is not a branch. */
  branch: AgentThreadBranch | null;
  /** The routine whose runs this thread takes. Null for every other thread. */
  routineId: string | null;
  /** The runtime this thread chose. Null when it follows its agent. */
  runtime: AgentTaskRuntime | null;
  pendingRuntime: AgentTaskRuntime | null | undefined;
  /** The runner that runs this thread's agent process (migration 67), or null for this server. */
  runOn: string | null;
  /** Null for a thread of a person or a routine. */
  purpose: AgentThreadPurpose | null;
  /** The chat that asked for this thread. Null when nothing recorded one. */
  parent: AgentThreadParent | null;
}

/** The `branch_*` columns: all three are set, or the thread is not a branch. */
interface AgentThreadBranch {
  /** The agent's own chat or a side thread. The id stays when the source is deleted. */
  sourceThreadId: string;
  /** The message in the source that the person chose. */
  sourceMessageId: string;
  /** The last copied row in the branch, by the shown order. */
  throughMessageId: string;
}

/** A branch and its copied conversation, which `copyBranchMessages` made. */
export interface AgentThreadBranchInput {
  agentId: string;
  /** The person's id for this branch action. A retry with the same id gets the same branch. */
  requestId: string;
  threadId: string;
  title: string;
  sourceThreadId: string;
  sourceMessageId: string;
  messages: readonly ConversationMessage[];
}

export interface AgentThreadInput {
  /** An id that this host reserved for the first spoken request. */
  reservedId?: string | undefined;
  agentId: string;
  origin: AgentThreadOrigin;
  title: string;
  titleSource: Exclude<AgentThreadTitleSource, "user">;
  /** Set only for the one thread of a routine. */
  routineId?: string;
  /** Only the owner of the server reads the thread (`isOwnerThread`). */
  ownerOnly?: boolean;
  /** Set for a thread that an agent starts for a chat. */
  link?: AgentThreadLink | undefined;
}

/** A person made a thread that an agent started a chat of its own, or approved it as one. */
const OWN_CHAT_EVENT = "agent-thread.own-chat";

const ownChatEvent = (threadId: string) => ({
  aggregateType: "agent-thread" as const,
  aggregateId: threadId,
  eventType: OWN_CHAT_EVENT,
  payload: {},
});

const SELECT_THREAD = "SELECT *, COALESCE(legacy_task_id, thread_id) AS task_id FROM projection_agent_threads";

/**
 * Owns `projection_agent_threads`. It never imports the database facade's callers.
 *
 * A thread creates a row in `projection_threads`, so it goes through `dispatch`, as a messaging link
 * does. Its event payload holds ids only: the event log is append-only and must not keep the title.
 */
export class AgentThreadStore {
  readonly #database: PokebotsDatabase;

  constructor(database: PokebotsDatabase) {
    this.#database = database;
  }

  /** The thread by its task id: the legacy task id, or the thread id of a newer thread. */
  task(taskId: string): AgentThreadRecord | null {
    const row = databaseRow(
      cachedStatement(
        this.#database.connection,
        `${SELECT_THREAD} WHERE legacy_task_id = ? OR (legacy_task_id IS NULL AND thread_id = ?)`,
      ).get(taskId, taskId),
    );
    return row ? decodeThread(row) : null;
  }

  /** The thread of this routine, open or archived. */
  threadForRoutine(agentId: string, routineId: string): AgentThreadRecord | null {
    const row = databaseRow(
      this.#database.connection
        .prepare(`${SELECT_THREAD} WHERE agent_id = ? AND routine_id = ?`)
        .get(agentId, routineId),
    );
    return row ? decodeThread(row) : null;
  }

  taskForThread(threadId: string): AgentThreadRecord | null {
    const row = databaseRow(this.#database.connection.prepare(`${SELECT_THREAD} WHERE thread_id = ?`).get(threadId));
    return row ? decodeThread(row) : null;
  }

  /** The open threads of this agent first, then the newest archived ones, up to `INPUT_LIMITS.agentTasks`. */
  list(agentId: string): AgentThreadRecord[] {
    return databaseRows(
      this.#database.connection
        .prepare(
          `${SELECT_THREAD} WHERE agent_id = ?
           ORDER BY archived_at IS NOT NULL, updated_at DESC, thread_id LIMIT ?`,
        )
        .all(agentId, INPUT_LIMITS.agentTasks),
    ).map(decodeThread);
  }

  /**
   * The threads of this agent, open and archived, with activity (`updated_at`: a turn start, a close
   * or a reopen) at or after `after`. The latest activity first. With `last`, the threads that come
   * after it in this order: the next page of a list that ended with `last`.
   */
  recent(
    agentId: string,
    after: string | null,
    limit: number,
    last: ThreadListPosition | null = null,
  ): AgentThreadRecord[] {
    const lastUpdatedAt = last?.updatedAt ?? null;
    return databaseRows(
      this.#database.connection
        .prepare(
          `${SELECT_THREAD} WHERE agent_id = ? AND thread_id NOT LIKE '${OWNER_THREAD_PREFIX}%'
           AND (? IS NULL OR updated_at >= ?)
           AND (? IS NULL OR updated_at < ? OR (updated_at = ? AND thread_id > ?))
           ORDER BY updated_at DESC, thread_id LIMIT ?`,
        )
        .all(agentId, after, after, lastUpdatedAt, lastUpdatedAt, lastUpdatedAt, last?.threadId ?? null, limit),
    ).map(decodeThread);
  }

  /** The agent id and thread id of every side thread, for boot recovery. */
  executionThreads(): Array<{ id: string; threadId: string }> {
    return databaseRows(
      this.#database.connection.prepare("SELECT agent_id, thread_id FROM projection_agent_threads").all(),
    ).map((row) => ({ id: requiredStringColumn(row, "agent_id"), threadId: requiredStringColumn(row, "thread_id") }));
  }

  /** The latest activity time of each agent's open side threads, by agent id. */
  latestUpdatedAtByAgent(): Map<string, string> {
    const latest = new Map<string, string>();
    for (const row of databaseRows(
      this.#database.connection
        .prepare(
          `SELECT agent_id, MAX(updated_at) AS updated_at FROM projection_agent_threads
           WHERE archived_at IS NULL GROUP BY agent_id`,
        )
        .all(),
    )) {
      latest.set(requiredStringColumn(row, "agent_id"), requiredStringColumn(row, "updated_at"));
    }
    return latest;
  }

  /** The agent id and thread id of every open side thread, the newest first. */
  openExecutionThreads(): Array<{ id: string; threadId: string }> {
    return databaseRows(
      this.#database.connection
        .prepare(
          `SELECT agent_id, thread_id FROM projection_agent_threads
           WHERE archived_at IS NULL ORDER BY updated_at DESC, thread_id`,
        )
        .all(),
    ).map((row) => ({ id: requiredStringColumn(row, "agent_id"), threadId: requiredStringColumn(row, "thread_id") }));
  }

  /** The task ids of the open threads of this agent, oldest first, so a thread that waits longer starts first. */
  openTaskIds(agentId: string, pendingRuntimeOnly = false): string[] {
    return databaseRows(
      this.#database.connection
        .prepare(
          `SELECT COALESCE(legacy_task_id, thread_id) AS task_id FROM projection_agent_threads
           WHERE agent_id = ? AND archived_at IS NULL
           AND (? = 0 OR pending_runtime IS NOT NULL) ORDER BY created_at, thread_id`,
        )
        .all(agentId, Number(pendingRuntimeOnly)),
    ).map((row) => requiredStringColumn(row, "task_id"));
  }

  /** The task ids of the archived threads of this agent, with the time of each archive. */
  archivedTasks(agentId: string): Array<{ taskId: string; archivedAt: string }> {
    return databaseRows(
      this.#database.connection
        .prepare(
          `SELECT COALESCE(legacy_task_id, thread_id) AS task_id, archived_at FROM projection_agent_threads
           WHERE agent_id = ? AND archived_at IS NOT NULL`,
        )
        .all(agentId),
    ).map((row) => ({
      taskId: requiredStringColumn(row, "task_id"),
      archivedAt: requiredStringColumn(row, "archived_at"),
    }));
  }

  taskIdsForAgent(agentId: string): string[] {
    return databaseRows(
      this.#database.connection
        .prepare(
          "SELECT COALESCE(legacy_task_id, thread_id) AS task_id FROM projection_agent_threads WHERE agent_id = ?",
        )
        .all(agentId),
    ).map((row) => requiredStringColumn(row, "task_id"));
  }

  threadIdsForAgent(agentId: string): string[] {
    return databaseRows(
      this.#database.connection
        .prepare("SELECT thread_id FROM projection_agent_threads WHERE agent_id = ?")
        .all(agentId),
    ).map((row) => requiredStringColumn(row, "thread_id"));
  }

  /**
   * The text of the person's and the agent's messages in this thread that name a GitHub pull request
   * address, oldest first. Tool output is left out: a listing of many pull requests does not belong to
   * the thread.
   */
  pullRequestTexts(
    threadId: string,
    opened?: Map<string, number>,
    { closed, from = "" }: PullRequestTextOptions = {},
  ): string[] {
    return databaseRows(
      this.#database.connection
        .prepare(
          `SELECT message_json FROM projection_thread_messages
           WHERE thread_id = ? AND author IN ('user', 'assistant', 'agent')
             AND created_at >= ? AND message_json LIKE '%github.com/%/pull/%'
           ORDER BY created_at, ordinal`,
        )
        .all(threadId, from),
    ).flatMap((row) => {
      try {
        const message = decodeConversationMessageJson(requiredStringColumn(row, "message_json"));
        const { text } = message;
        if (opened && message.author === "assistant" && message.status === "completed") {
          const links = [
            ...(message.trace?.openedPullRequests ?? []),
            ...(message.itemType === "final_answer" || message.itemType === "agentMessage"
              ? reportedPullRequests(text)
              : []),
            ...(message.subagents ?? []).flatMap((child) =>
              child.status === "completed"
                ? child.steps.flatMap((step) => (step.kind === "text" ? reportedPullRequests(step.text) : []))
                : [],
            ),
          ];
          // A close comes before the last message of its turn, so with closes a turn counts from its start.
          const openedAt = Date.parse((closed && message.trace?.startedAt) ?? message.createdAt);
          for (const link of links) opened.set(link.toLowerCase(), openedAt);
          const actions = message.trace?.closedPullRequests ?? [];
          for (const action of actions) closed?.set(action.url.toLowerCase(), action);
          return [text, ...links, ...actions.map((a) => a.url)];
        }
        return text ? [text] : [];
      } catch {
        // A row that no longer decodes names no pull request.
        return [];
      }
    });
  }

  /** The end of a thread, for a caller that needs no times. It reads two rows. Null for an empty thread. */
  lastReply(threadId: string): { replyStatus: string | null; userLast: boolean } | null {
    const row = databaseRow(
      cachedStatement(
        this.#database.connection,
        `SELECT
           (SELECT status FROM projection_thread_messages
            WHERE thread_id = ?1 AND author IN ('assistant', 'agent')
            ORDER BY created_at DESC, ordinal DESC LIMIT 1) AS reply_status,
           (SELECT author FROM projection_thread_messages WHERE thread_id = ?1
            ORDER BY created_at DESC, ordinal DESC LIMIT 1) AS last_author`,
      ).get(threadId),
    );
    const lastAuthor = row && optionalStringColumn(row, "last_author");
    return row && lastAuthor
      ? { replyStatus: optionalStringColumn(row, "reply_status"), userLast: lastAuthor === "user" }
      : null;
  }

  /**
   * The times of a thread that the automatic settle reads: the latest message of a person, the latest
   * message, the status of the latest reply of the agent, and the time and end of the latest output that
   * counts as unread. Null for a thread with no message. For output_at use the time index:
   * the covering display index groups by turn first, so MAX reads the whole thread.
   */
  settlementTimes(threadId: string): {
    /** The latest message of a person. A routine run also has the author `user`, and it is not a person. */
    userAt: string | null;
    lastAt: string;
    replyStatus: string | null;
    /** The latest message that counts as unread, of any author but a person. */
    outputAt: string | null;
    /** The start and end of the latest reply of the agent that counts as unread. */
    shownReplyAt: string | null;
    shownReplyEndedAt: string | null;
    /** The latest message is a person's: the agent has not answered it yet. */
    userLast: boolean;
  } | null {
    const row = databaseRow(
      cachedStatement(
        this.#database.connection,
        `SELECT
           (SELECT MAX(created_at) FROM projection_thread_messages WHERE thread_id = ?1 AND author = 'user'
            AND COALESCE(json_extract(message_json, '$.source'), '') != 'routine') AS user_at,
           (SELECT MAX(created_at) FROM projection_thread_messages WHERE thread_id = ?1) AS last_at,
           (SELECT created_at FROM projection_thread_messages INDEXED BY thread_messages_page_order
            WHERE thread_id = ?1 AND ${UNREAD_FILTER}
            ORDER BY created_at DESC, ordinal DESC LIMIT 1) AS output_at,
           reply.status AS reply_status,
           shown.created_at AS shown_at,
           json_extract(shown.message_json, '$.trace.endedAt') AS shown_ended_at,
           (SELECT author FROM projection_thread_messages WHERE thread_id = ?1
            ORDER BY created_at DESC, ordinal DESC LIMIT 1) AS last_author
         FROM (SELECT 1) LEFT JOIN (
           SELECT status FROM projection_thread_messages
           WHERE thread_id = ?1 AND author IN ('assistant', 'agent')
           ORDER BY created_at DESC, ordinal DESC LIMIT 1
         ) AS reply LEFT JOIN (
           SELECT created_at, message_json FROM projection_thread_messages
           WHERE thread_id = ?1 AND author IN ('assistant', 'agent') AND ${UNREAD_FILTER}
           ORDER BY created_at DESC, ordinal DESC LIMIT 1
         ) AS shown`,
      ).get(threadId),
    );
    if (!row) return null;
    const lastAt = optionalStringColumn(row, "last_at");
    if (!lastAt) return null;
    const endedAt = row.shown_ended_at;
    return {
      userAt: optionalStringColumn(row, "user_at"),
      lastAt,
      replyStatus: optionalStringColumn(row, "reply_status"),
      outputAt: optionalStringColumn(row, "output_at"),
      shownReplyAt: optionalStringColumn(row, "shown_at"),
      shownReplyEndedAt: isString(endedAt) ? endedAt : null,
      userLast: row.last_author === "user",
    };
  }

  /**
   * When a newer chat that the agent started took over the work of this thread: the first message of
   * another agent in it that names this thread, at or after `since`. A parent agent names the chat that
   * ended when it starts a worker to continue its work. Null when no chat did.
   */
  replacementTime(agentId: string, threadId: string, taskId: string, since: string): string | null {
    const row = databaseRow(
      cachedStatement(
        this.#database.connection,
        `SELECT MIN(message.created_at) AS replaced_at
         FROM projection_agent_threads AS other
         JOIN projection_thread_messages AS message ON message.thread_id = other.thread_id
         WHERE other.agent_id = ?1 AND other.origin = 'agent' AND other.thread_id != ?2
           AND other.created_at >= ?4 AND message.author = 'agent' AND message.created_at >= ?4
           AND (instr(message.message_json, ?2) > 0 OR instr(message.message_json, ?3) > 0)`,
      ).get(agentId, threadId, taskId, since),
    );
    return row ? optionalStringColumn(row, "replaced_at") : null;
  }

  /** Whether the latest turn with assistant output left an unfinished plan. */
  hasUnfinishedPlan(threadId: string): boolean {
    const row = cachedStatement(
      this.#database.connection,
      `SELECT message_json FROM projection_thread_messages
       WHERE thread_id = ? AND item_type = ? AND turn_id = (
         SELECT turn_id FROM projection_thread_messages
         WHERE thread_id = ? AND author = 'assistant' AND turn_id IS NOT NULL
         ORDER BY ${ORDER_KEY_DESC} LIMIT 1
       )
       ORDER BY ${ORDER_KEY_DESC} LIMIT 1`,
    ).get(threadId, CONVERSATION_PLAN_ITEM_TYPE, threadId);
    const planRow = databaseRow(row);
    if (!planRow) return false;
    const message = decodeConversationMessageJson(requiredStringColumn(planRow, "message_json"));
    return (
      (message.plan ?? parseConversationPlanText(message.text))?.steps.some(({ status }) => status !== "completed") ===
      true
    );
  }

  /** The titles of all threads of this agent, open and archived. */
  titles(agentId: string): string[] {
    return databaseRows(
      this.#database.connection.prepare("SELECT title FROM projection_agent_threads WHERE agent_id = ?").all(agentId),
    ).map((row) => requiredStringColumn(row, "title"));
  }

  /** The branch that an earlier call with this request id made, while it exists. */
  branchFor(agentId: string, requestId: string): AgentThreadRecord | null {
    const result = this.#database.commandResult(branchCommandId(agentId, requestId));
    if (!isDynamicRecord(result) || !isString(result.threadId)) return null;
    const thread = this.taskForThread(result.threadId);
    return thread?.agentId === agentId ? thread : null;
  }

  /**
   * The rows of a thread that a branch from `messageId` copies, in stored order: every group (a turn,
   * or a message alone) up to and with the chosen message's group. Null when the message is not a
   * finished message of the agent in this thread.
   */
  branchSource(threadId: string, messageId: string): ConversationMessage[] | null {
    const db = this.#database.connection;
    const chosen = databaseRow(
      db
        .prepare(
          `SELECT 1 FROM projection_thread_messages
           WHERE thread_id = ? AND message_id = ? AND author = 'assistant' AND status != 'streaming'
             AND group_start IS NOT NULL`,
        )
        .get(threadId, messageId),
    );
    if (!chosen) return null;
    const rows = databaseRows(
      db
        .prepare(
          `SELECT message.message_json FROM projection_thread_messages AS message
           JOIN projection_thread_messages AS chosen ON chosen.thread_id = message.thread_id AND chosen.message_id = ?
           WHERE message.thread_id = ?
             AND (message.group_start, message.group_first, message.group_id)
               <= (chosen.group_start, chosen.group_first, chosen.group_id)
           ORDER BY message.ordinal, message.message_id`,
        )
        .all(messageId, threadId),
    );
    return rows.map((row) => decodeConversationMessageJson(requiredStringColumn(row, "message_json")));
  }

  /**
   * Creates a branch: a side thread with a copy of a conversation, in one transaction. A retry with
   * the same request id returns the branch that the first call made. The thread event holds the
   * copied conversation, as each conversation write does, so a replay rebuilds it; the side-thread
   * event holds ids only.
   */
  branch(input: AgentThreadBranchInput): AgentThreadRecord {
    const result = this.#database.dispatch(
      branchCommandId(input.agentId, input.requestId),
      [
        {
          aggregateType: "agent-thread",
          aggregateId: input.threadId,
          eventType: "agent-thread.branched",
          payload: {
            agentId: input.agentId,
            origin: "user",
            sourceThreadId: input.sourceThreadId,
            sourceMessageId: input.sourceMessageId,
          },
        },
        {
          aggregateType: "thread",
          aggregateId: input.threadId,
          eventType: "thread.branched",
          payload: {
            detail: { sourceThreadId: input.sourceThreadId, sourceMessageId: input.sourceMessageId },
            snapshot: {
              agentId: input.agentId,
              threadId: input.threadId,
              activeTurnId: null,
              revision: 0,
              messages: input.messages,
            },
            recovery: { turnProviderSessionIds: {} },
          },
        },
      ],
      (db, sequences) => {
        const now = new Date().toISOString();
        const threadSequence = sequences[0] ?? 0;
        const conversationSequence = sequences[1] ?? threadSequence;
        db.prepare("INSERT INTO projection_threads VALUES (?, ?, ?, NULL, ?, ?, ?)").run(
          input.threadId,
          input.agentId,
          input.title,
          now,
          now,
          conversationSequence,
        );
        // No usage row and no turn row: the copied turns ran, and were counted, in the source.
        const insertMessage = db.prepare(`
          INSERT INTO projection_thread_messages (
            thread_id, message_id, turn_id, author, status, item_type, created_at,
            ordinal, message_json, last_event_sequence
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const insertAttachment = db.prepare(`
          INSERT INTO projection_attachments
            (attachment_id, owner_kind, owner_id, name, path, metadata_json, created_at, last_event_sequence)
          VALUES (?, 'thread-message', ?, ?, '', ?, ?, ?)
        `);
        input.messages.forEach((message, ordinal) => {
          insertMessage.run(
            input.threadId,
            message.id,
            message.turnId ?? null,
            message.author,
            message.status,
            message.itemType ?? null,
            message.createdAt,
            ordinal,
            JSON.stringify(message),
            conversationSequence,
          );
          for (const attachment of message.attachments ?? []) {
            insertAttachment.run(
              `${input.threadId}:${message.id}:${attachment.id}`,
              `${input.threadId}:${message.id}`,
              attachment.name,
              JSON.stringify(attachment),
              message.createdAt,
              conversationSequence,
            );
          }
        });
        refreshThreadOrder(db, input.threadId);
        const last = databaseRow(
          db
            .prepare(
              `SELECT message_id FROM projection_thread_messages WHERE thread_id = ? ORDER BY ${ORDER_KEY_DESC} LIMIT 1`,
            )
            .get(input.threadId),
        );
        if (!last) throw new Error("A branch needs at least one message.");
        db.prepare(
          `INSERT INTO projection_agent_threads
             (thread_id, agent_id, legacy_task_id, origin, title, title_source, outcome, error, created_at,
              updated_at, archived_at, last_event_sequence, branch_source_thread_id, branch_source_message_id,
              branch_through_message_id)
           VALUES (?, ?, NULL, 'user', ?, 'auto', NULL, NULL, ?, ?, NULL, ?, ?, ?, ?)`,
        ).run(
          input.threadId,
          input.agentId,
          input.title,
          now,
          now,
          threadSequence,
          input.sourceThreadId,
          input.sourceMessageId,
          requiredStringColumn(last, "message_id"),
        );
        return { threadId: input.threadId };
      },
    );
    const created = this.taskForThread(result.threadId);
    if (!created) throw new Error("The branch was not stored.");
    return created;
  }

  /** A new thread that names no machine waits for Auto (`session-runner-v1`). */
  defaultToAuto(threadId: string): void {
    setThreadDefaultAuto(this.#database, threadId);
  }

  /** Creates the side thread and its conversation in one transaction. */
  create(input: AgentThreadInput): AgentThreadRecord {
    const threadId = input.reservedId ?? newThreadId(input.ownerOnly === true);
    this.#database.dispatch(
      `agent-thread:${threadId}`,
      [
        {
          aggregateType: "agent-thread",
          aggregateId: threadId,
          eventType: "agent-thread.created",
          payload: { agentId: input.agentId, origin: input.origin },
        },
        ...(input.link?.purpose === "independent" ? [ownChatEvent(threadId)] : []),
      ],
      (db, sequences) => {
        const now = new Date().toISOString();
        const sequence = sequences[0] ?? 0;
        db.prepare("INSERT INTO projection_threads VALUES (?, ?, ?, NULL, ?, ?, ?)").run(
          threadId,
          input.agentId,
          input.title,
          now,
          now,
          sequence,
        );
        db.prepare(
          `INSERT INTO projection_agent_threads
             (thread_id, agent_id, legacy_task_id, origin, title, title_source, outcome, error, created_at,
              updated_at, archived_at, last_event_sequence, routine_id, purpose, parent_agent_id, parent_thread_id)
           VALUES (?, ?, NULL, ?, ?, ?, NULL, NULL, ?, ?, NULL, ?, ?, ?, ?, ?)`,
        ).run(
          threadId,
          input.agentId,
          input.origin,
          input.title,
          input.titleSource,
          now,
          now,
          sequence,
          input.routineId ?? null,
          input.link?.purpose ?? null,
          input.link?.parent?.agentId ?? null,
          input.link?.parent?.threadId ?? null,
        );
        return null;
      },
    );
    const created = this.taskForThread(threadId);
    if (!created) throw new Error("The thread was not stored.");
    return created;
  }

  /** A rename by a person. The title no longer follows the first message. */
  rename(threadId: string, title: string): void {
    this.#database.dispatch(
      `agent-thread-renamed:${threadId}:${randomUUID()}`,
      [{ aggregateType: "agent-thread", aggregateId: threadId, eventType: "agent-thread.renamed", payload: {} }],
      (db, sequences) => {
        db.prepare(
          `UPDATE projection_agent_threads SET title = ?, title_source = 'user', last_event_sequence = ?
           WHERE thread_id = ?`,
        ).run(title, sequences[0] ?? 0, threadId);
        return null;
      },
    );
  }

  /** A title that Pokebots gave, such as the name of a renamed routine. A person's title stays. */
  retitle(threadId: string, title: string): void {
    this.#database.dispatch(
      `agent-thread-retitled:${threadId}:${randomUUID()}`,
      [{ aggregateType: "agent-thread", aggregateId: threadId, eventType: "agent-thread.renamed", payload: {} }],
      (db, sequences) => {
        db.prepare(
          `UPDATE projection_agent_threads SET title = ?, last_event_sequence = ?
           WHERE thread_id = ? AND title_source <> 'user'`,
        ).run(title, sequences[0] ?? 0, threadId);
        return null;
      },
    );
  }

  /** SQL null means no pending change. JSON null means the next turn follows the agent. */
  setPendingRuntime(threadId: string, runtime: AgentTaskRuntime | null | undefined): void {
    this.#database.connection
      .prepare("UPDATE projection_agent_threads SET pending_runtime = ? WHERE thread_id = ?")
      .run(runtime === undefined ? null : JSON.stringify(runtime), threadId);
  }

  /** Changes the current runtime without changing the order of threads in the list. */
  setRuntime(threadId: string, runtime: AgentTaskRuntime | null): void {
    this.#database.connection
      .prepare(
        `UPDATE projection_agent_threads
         SET provider = ?, model = ?, reasoning_effort = ?, provider_account_id = ? WHERE thread_id = ?`,
      )
      .run(
        runtime?.provider ?? null,
        runtime?.model ?? null,
        runtime?.reasoningEffort ?? null,
        runtime?.providerAccountId ?? null,
        threadId,
      );
  }

  /**
   * The threads that an agent started in an earlier build and that no person made a chat of its own, as far as
   * this database says. `AgentTasks.repairOwnership` settles each one once.
   */
  unsettledOwnership(): AgentThreadRecord[] {
    return databaseRows(
      this.#database.connection
        .prepare(
          `${SELECT_THREAD} AS thread WHERE origin = 'agent' AND routine_id IS NULL
           AND (purpose IS NULL OR (purpose = 'independent' AND NOT EXISTS (
             SELECT 1 FROM orchestration_events AS event
             WHERE event.aggregate_type = 'agent-thread' AND event.aggregate_id = thread.thread_id
               AND event.event_type = '${OWN_CHAT_EVENT}')))`,
        )
        .all(),
    ).map(decodeThread);
  }

  /** The messages of this thread that are stored as a message of a user, not of a routine. */
  userMessages(threadId: string): ConversationMessage[] {
    return databaseRows(
      this.#database.connection
        .prepare(
          `SELECT message_json FROM projection_thread_messages WHERE thread_id = ? AND author = 'user'
           AND COALESCE(json_extract(message_json, '$.source'), 'user') = 'user'`,
        )
        .all(threadId),
    ).map((row) => decodeConversationMessageJson(requiredStringColumn(row, "message_json")));
  }

  /** Stores messages of this thread with the sender that the mailbox has for them. */
  restoreSenders(thread: AgentThreadRecord, changedMessages: readonly ConversationMessage[]): void {
    this.#database.persistConversationChanges({
      agentId: thread.agentId,
      threadId: thread.threadId,
      activeTurnId: this.#database.readActiveTurnId(thread.agentId, thread.threadId),
      changedMessages,
      eventType: "thread.senders-restored",
    });
  }

  /** The open threads that are internal work of another chat, the oldest first. */
  openInternal(): AgentThreadRecord[] {
    return databaseRows(
      cachedStatement(
        this.#database.connection,
        `${SELECT_THREAD} WHERE purpose = 'internal' AND archived_at IS NULL ORDER BY created_at, thread_id`,
      ).all(),
    ).map(decodeThread);
  }

  /** The agents that do internal work for the side thread, or for any chat of the agent. */
  internalWorkerAgents(parent: { threadId: string } | { agentId: string }): string[] {
    const [column, id] =
      "threadId" in parent ? ["parent_thread_id", parent.threadId] : ["parent_agent_id", parent.agentId];
    return databaseRows(
      this.#database.connection
        .prepare(`SELECT DISTINCT agent_id FROM projection_agent_threads WHERE ${column} = ? AND purpose = 'internal'`)
        .all(id),
    ).flatMap(({ agent_id: agentId }) => (typeof agentId === "string" ? [agentId] : []));
  }

  /** Records what a thread of an earlier build is. The thread keeps its place in the lists. */
  settleOwnership(threadId: string, { purpose, parent }: AgentThreadLink): void {
    if (purpose === "independent") this.#makeOwnChat(threadId, parent, false);
    else
      this.#database.connection
        .prepare(
          `UPDATE projection_agent_threads SET purpose = 'internal', parent_agent_id = ?, parent_thread_id = ?
           WHERE thread_id = ?`,
        )
        .run(parent?.agentId ?? null, parent?.threadId ?? null, threadId);
  }

  /** A person makes an internal thread a chat of its own. Its parent link stays. False when it was not internal. */
  promote(threadId: string): boolean {
    const thread = this.taskForThread(threadId);
    if (thread?.purpose !== "internal") return false;
    this.#makeOwnChat(threadId, thread.parent, true);
    return true;
  }

  #makeOwnChat(threadId: string, parent: AgentThreadParent | null, touch: boolean): void {
    this.#database.dispatch(`agent-thread-own-chat:${threadId}:${randomUUID()}`, [ownChatEvent(threadId)], (db) => {
      db.prepare(
        `UPDATE projection_agent_threads SET purpose = 'independent', parent_agent_id = ?, parent_thread_id = ?,
           updated_at = COALESCE(?, updated_at) WHERE thread_id = ?`,
      ).run(parent?.agentId ?? null, parent?.threadId ?? null, touch ? new Date().toISOString() : null, threadId);
      return null;
    });
  }

  /** Records the end of the thread's last turn. */
  setOutcome(taskId: string, outcome: AgentTaskOutcome): void {
    this.#database.connection
      .prepare(`UPDATE projection_agent_threads SET outcome = ?, updated_at = ? WHERE ${BY_TASK_ID}`)
      .run(outcome, new Date().toISOString(), taskId, taskId);
  }

  /** Keeps the error of the thread's last turn, or clears it when a turn starts. */
  setError(taskId: string, error: string | null): void {
    this.#database.connection
      .prepare(`UPDATE projection_agent_threads SET error = ? WHERE ${BY_TASK_ID}`)
      .run(error, taskId, taskId);
  }

  /** Marks new activity, so the thread lists first among its peers. */
  touch(taskId: string): void {
    this.#database.connection
      .prepare(`UPDATE projection_agent_threads SET updated_at = ? WHERE ${BY_TASK_ID}`)
      .run(new Date().toISOString(), taskId, taskId);
  }

  close(taskId: string): void {
    const now = new Date().toISOString();
    this.#database.connection
      .prepare(
        `UPDATE projection_agent_threads SET archived_at = ?, updated_at = ? WHERE ${BY_TASK_ID} AND archived_at IS NULL`,
      )
      .run(now, now, taskId, taskId);
  }

  reopen(taskId: string): void {
    this.#database.connection
      .prepare(`UPDATE projection_agent_threads SET archived_at = NULL, updated_at = ? WHERE ${BY_TASK_ID}`)
      .run(new Date().toISOString(), taskId, taskId);
  }

  /**
   * Removes one side thread with its conversation, attachments and history. The caller stops its turns,
   * cancels its queued messages and releases its provider sessions first.
   */
  delete(taskId: string): void {
    const thread = this.task(taskId);
    if (!thread) return;
    this.#database.dispatch(
      `agent-thread-deleted:${thread.threadId}:${randomUUID()}`,
      // Recorded on the agent: the thread's own history goes below.
      [
        {
          aggregateType: "agent-threads",
          aggregateId: thread.agentId,
          eventType: "agent-thread.deleted",
          payload: { threadIds: [thread.threadId] },
        },
      ],
      (db) => {
        deleteThreadRows(db, [thread]);
        return null;
      },
    );
  }

  /**
   * Removes every side thread of an agent, with the conversations and their history. The caller releases
   * the provider sessions of `threadIdsForAgent` first.
   */
  deleteForAgent(agentId: string): void {
    const threads = databaseRows(
      this.#database.connection.prepare(`${SELECT_THREAD} WHERE agent_id = ?`).all(agentId),
    ).map(decodeThread);
    if (threads.length === 0) return;
    this.#database.dispatch(
      `agent-threads-deleted:${agentId}:${randomUUID()}`,
      [
        {
          aggregateType: "agent-threads",
          aggregateId: agentId,
          eventType: "agent-thread.agent-deleted",
          payload: { threadIds: threads.map((thread) => thread.threadId) },
        },
      ],
      (db) => {
        deleteThreadRows(db, threads);
        return null;
      },
    );
  }
}

/** One branch action of one agent: the receipt of this command makes a retry return the same branch. */
function branchCommandId(agentId: string, requestId: string): string {
  return `agent-thread-branch:${agentId}:${requestId}`;
}

/**
 * The branch's copy of the source rows, in the same order. Each row gets a new id; its turn, author,
 * item type, time and content stay. Reactions and queue state stay in the source. A reply link names
 * the copy of its target, or goes when the target was not copied. `files` maps a source attachment id
 * to the branch's copy of the file; an attachment with no copy keeps its card as it is.
 */
export function copyBranchMessages(
  messages: readonly ConversationMessage[],
  files: ReadonlyMap<string, AttachmentSummary>,
): ConversationMessage[] {
  const ids = new Map(messages.map((message) => [message.id, randomUUID()]));
  const file = (attachment: AttachmentSummary) => files.get(attachment.id) ?? attachment;
  return messages.map((message) => {
    const { delivery: _delivery, reaction: _reaction, reactions: _reactions, replyToMessageId, ...copy } = message;
    const replyTo = replyToMessageId ? ids.get(replyToMessageId) : undefined;
    return {
      ...structuredClone(copy),
      id: ids.get(message.id) ?? message.id,
      ...(replyTo ? { replyToMessageId: replyTo } : {}),
      ...(message.attachments ? { attachments: message.attachments.map(file) } : {}),
      ...(message.voiceRecording ? { voiceRecording: file(message.voiceRecording) } : {}),
    };
  });
}

const BY_TASK_ID = "(legacy_task_id = ? OR (legacy_task_id IS NULL AND thread_id = ?))";

type Connection = PokebotsDatabase["connection"];

/** The history of a migrated thread is also under its old task aggregate. The thread row takes the side-thread row. */
function deleteThreadRows(db: Connection, threads: readonly AgentThreadRecord[]): void {
  deleteAggregateHistory(
    db,
    "agent-task",
    threads.filter((thread) => thread.taskId !== thread.threadId).map((thread) => thread.taskId),
  );
  deleteAggregateHistory(
    db,
    "agent-thread",
    threads.map((thread) => thread.threadId),
  );
  for (const { threadId } of threads) {
    deleteAggregateHistory(db, "thread", [threadId]);
    deleteThreadAttachments(db, threadId);
    db.prepare("DELETE FROM projection_threads WHERE thread_id = ?").run(threadId);
  }
}

function decodeThread(row: DynamicRecord): AgentThreadRecord {
  const origin = requiredStringColumn(row, "origin");
  const titleSource = requiredStringColumn(row, "title_source");
  const outcome = optionalStringColumn(row, "outcome");
  const purpose = optionalStringColumn(row, "purpose");
  const parentAgentId = optionalStringColumn(row, "parent_agent_id");
  const sourceThreadId = optionalStringColumn(row, "branch_source_thread_id");
  const sourceMessageId = optionalStringColumn(row, "branch_source_message_id");
  const throughMessageId = optionalStringColumn(row, "branch_through_message_id");
  const branchColumns = [sourceThreadId, sourceMessageId, throughMessageId].filter((value) => value !== null).length;
  if (branchColumns !== 0 && branchColumns !== 3) throw new Error("Incomplete branch link.");
  if (!isOneOf(AGENT_THREAD_ORIGINS, origin)) throw new Error(`Unknown thread origin: ${origin}`);
  if (!isOneOf(AGENT_THREAD_TITLE_SOURCES, titleSource)) throw new Error(`Unknown title source: ${titleSource}`);
  if (outcome !== null && !isOneOf(AGENT_TASK_OUTCOMES, outcome)) throw new Error(`Unknown thread outcome: ${outcome}`);
  return {
    taskId: requiredStringColumn(row, "task_id"),
    agentId: requiredStringColumn(row, "agent_id"),
    threadId: requiredStringColumn(row, "thread_id"),
    origin,
    title: requiredStringColumn(row, "title"),
    titleSource,
    outcome,
    error: optionalStringColumn(row, "error"),
    createdAt: requiredStringColumn(row, "created_at"),
    updatedAt: requiredStringColumn(row, "updated_at"),
    closedAt: optionalStringColumn(row, "archived_at"),
    branch:
      sourceThreadId !== null && sourceMessageId !== null && throughMessageId !== null
        ? { sourceThreadId, sourceMessageId, throughMessageId }
        : null,
    routineId: optionalStringColumn(row, "routine_id"),
    runtime: decodeRuntime(row),
    pendingRuntime: decodePendingRuntime(optionalStringColumn(row, "pending_runtime")),
    runOn: optionalStringColumn(row, "run_on") || null,
    // A purpose that this build does not know reads as none, so the thread stays a visible chat.
    purpose: isOneOf(AGENT_THREAD_PURPOSES, purpose) ? purpose : null,
    parent: parentAgentId ? { agentId: parentAgentId, threadId: optionalStringColumn(row, "parent_thread_id") } : null,
  };
}

/** The thread's own runtime. A row with a missing part, or a part that no longer decodes, follows the agent. */
function decodeRuntime(row: DynamicRecord): AgentTaskRuntime | null {
  const providerAccountId = optionalStringColumn(row, "provider_account_id");
  const runtime = {
    provider: optionalStringColumn(row, "provider"),
    model: optionalStringColumn(row, "model"),
    reasoningEffort: optionalStringColumn(row, "reasoning_effort"),
    ...(providerAccountId === null ? {} : { providerAccountId }),
  };
  return isAgentTaskRuntime(runtime) ? runtime : null;
}

function decodePendingRuntime(json: string | null): AgentTaskRuntime | null | undefined {
  if (json === null) return undefined;
  try {
    const value = JSON.parse(json);
    return value === null || isAgentTaskRuntime(value) ? value : undefined;
  } catch {
    return undefined;
  }
}
