import type { ConversationMessageSender, ThreadSettlementFacts } from "@pokebots/contracts/ipc";
import type { DynamicRecord } from "@pokebots/contracts/runtime-values";
import { createOpenBotLogger, toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import type { AttentionRegistry } from "../agent/attention-registry";
import { CODING_WORK_BLOCK_END, CODING_WORK_BLOCK_START } from "../agent/developer-instructions";
import type { AgentStore } from "../agent-store";
import { type PullRequestRef, pullRequestKey, threadPullRequests } from "../agent-tasks/thread-pull-requests";
import {
  databaseRow,
  databaseRows,
  decodeConversationMessageJson,
  optionalStringColumn,
  requiredStringColumn,
} from "../database/database-rows";
import { cachedStatement } from "../database/statement-cache";
import type { DeliveryContext, MailboxChatMessage, MailboxStore } from "../mailbox-store";
import type { OpenBotDatabase } from "../openbot-database";
import { codingBrief, loadShipSkill, workerBrief } from "./coding-brief";
import type { CodingCompletion } from "./coding-completion";
import type { CodingChat, CodingHost, CodingWork } from "./types";

const logger = createOpenBotLogger("coding-completion");

/** The sender id of a wake. The message has the author of a person, and no person wrote it. */
export const CODING_SENDER_ID = "coding-completion";
/** Senders of the host that the mailbox stores as people. Their text never starts, continues or changes work. */
const HOST_SENDER_IDS: ReadonlySet<string> = new Set([CODING_SENDER_ID, "verified-work", "rooms"]);
const WAKE_KEY_PREFIX = "coding-wake:";
/** Longer than the engine keeps an unsettled wake. A key that goes too early would send its wake again. */
const WAKE_KEY_MS = 90 * 24 * 60 * 60_000;
const READ_LIMIT = 500;
const OPENED_CACHE_LIMIT = 500;
/** Only a chat with activity in this time can have a pull request that no sweep saw yet. */
const ENROLL_WINDOW_MS = 24 * 60 * 60_000;
const QUOTE_MIN = 8;

/** The engine as the agent service uses it. */
export type CodingCompletionPort = Omit<CodingCompletion, "reconcile">;

export interface CodingChatsOptions {
  store: AgentStore;
  database: OpenBotDatabase;
  mailbox: MailboxStore;
  /** Read late: it is built after this. */
  attention: () => Pick<AttentionRegistry, "askHostQuestion" | "closeHostQuestion">;
  /** The chats of this agent as the settle rules see them, without the hold of open coding work. */
  facts: (agentIds?: ReadonlySet<string>) => ReadonlyArray<ThreadSettlementFacts & { storageThreadId: string }>;
  /** The message texts of a thread that name a pull request; `opened` gets the ones that it opened. */
  pullRequestTexts: (threadId: string, opened: Map<string, number>) => string[];
  /** Sends the text as a turn of its own. The same key sends it once. */
  send: (input: {
    agentId: string;
    taskId: string | null;
    text: string;
    key: string;
    name: string;
  }) => Effect.Effect<unknown, { readonly cause: unknown }>;
  /** Gives clients a new snapshot. */
  changed: (agentId: string) => void;
}

/** The connection of the engine that `main` sets before the service starts. */
export interface CodingCompletionSetup {
  port: CodingCompletionPort;
  /** The folders with skills of an agent, the first one wins. */
  skillFolders: (agentId: string) => readonly string[];
  /** The name of the host on a wake and on a question, in the language of this computer. */
  senderName: () => string;
  verification: CodingHost["verification"];
}

interface CodingThread {
  taskId: string;
  agentId: string;
  threadId: string;
  updatedAt: string;
  archived: boolean;
  /** Null when no chat can hold its work: the thread is a chat of its own. */
  parent: { agentId: string; threadId: string | null } | null;
  internal: boolean;
  routine: boolean;
}

/** The block for the first turn that needs it. `sent` records it once the provider has the turn. */
export interface CodingTurnBlock {
  text: string;
  sent: () => void;
}

/** Whether a person wrote this message. The host and agents also write messages with the author `user`. */
export function isPersonSender(memberId: string | undefined): boolean {
  return memberId === undefined || !HOST_SENDER_IDS.has(memberId);
}

/** Whether the host wrote this message for coding work, so it must not count as activity of a person. */
export function isCodingSender(sender: ConversationMessageSender | undefined): boolean {
  return sender?.id === CODING_SENDER_ID;
}

/**
 * Connects the coding completion engine to the chats: which messages it reads, which chats it holds in
 * Working, what a turn gets in front of its message, and what the engine sees and does on this host.
 *
 * It never imports the agent service facade.
 */
export class CodingChats implements CodingHost {
  readonly #options: CodingChatsOptions;
  #setup: CodingCompletionSetup | null = null;
  /** The deliveries that the engine read, so the queue does not give it a request again. */
  readonly #read = new Set<string>();
  /** Deliveries that a script of this computer sent. Nothing in the mailbox marks them. */
  readonly #scripted = new Set<string>();
  /** The block that each chat has now, by its thread. A restart sends it once more. */
  readonly #sent = new Map<string, string>();
  readonly #opened = new Map<string, { stamp: string; refs: PullRequestRef[] }>();

  constructor(options: CodingChatsOptions) {
    this.#options = options;
  }

  connect(setup: CodingCompletionSetup | null): void {
    this.#setup = setup;
  }

  get port(): CodingCompletionPort | null {
    return this.#setup?.port ?? null;
  }

  // Requests of people.

  /**
   * Gives a message of a person to the engine, which stores it before this returns. Called right after the
   * message is queued, and again before a provider gets it: a request that a restart or a faster drain
   * took first is then stored too. Each delivery is read once.
   */
  readRequest(context: DeliveryContext | null, input: { scripted?: boolean } = {}): void {
    const port = this.port;
    if (!port || !context || !this.#chatRequest(context)) return;
    const { delivery } = context;
    if (input.scripted) this.#remember(this.#scripted, delivery.id);
    if (this.#read.has(delivery.id) || this.#scripted.has(delivery.id)) return;
    this.#remember(this.#read, delivery.id);
    try {
      port.personMessage({
        agentId: delivery.recipientAgentId,
        taskId: this.#options.mailbox.taskIdForDelivery(delivery.id),
        requestId: delivery.id,
        text: delivery.text,
      });
    } catch (cause) {
      // A full disk must not stop the chat. The next step that sends this message reads it again.
      this.#read.delete(delivery.id);
      logger.error("Could not store a coding request.", toLogValue(cause));
    }
  }

  /** A person canceled a message that still waited in the queue. */
  requestCanceled(context: DeliveryContext | null): void {
    if (!context || !this.#chatRequest(context)) return;
    const { delivery } = context;
    this.port?.requestCanceled(
      delivery.recipientAgentId,
      this.#options.mailbox.taskIdForDelivery(delivery.id),
      delivery.id,
    );
  }

  /** A person saved another text for a message that still waits in the queue. */
  requestEdited(deliveryId: string): void {
    const context = this.#options.mailbox.getDelivery(deliveryId);
    if (!context || !this.#chatRequest(context)) return;
    this.#remember(this.#read, deliveryId);
    this.port?.requestEdited({
      agentId: context.delivery.recipientAgentId,
      taskId: this.#options.mailbox.taskIdForDelivery(deliveryId),
      requestId: deliveryId,
      text: context.delivery.text,
    });
  }

  personStopped(agentId: string, taskId: string | null): void {
    this.port?.personStopped(agentId, taskId);
  }

  /** Skip on a question of the host is "not now": the work waits for the next message of the person. */
  questionSkipped(agentId: string, taskId: string | null): void {
    this.port?.questionSkipped(agentId, taskId);
  }

  #chatRequest({ delivery, channelId }: DeliveryContext): boolean {
    const { mailbox } = this.#options;
    return (
      delivery.sender.kind === "user" &&
      channelId === undefined &&
      isPersonSender(mailbox.senderMember(delivery.messageId)?.id) &&
      mailbox.messagingOrigin(delivery.id) === null &&
      !mailbox.isWelcomeDelivery(delivery.id) &&
      !mailbox.isAgentSetupDelivery(delivery.id)
    );
  }

  #remember(set: Set<string>, id: string): void {
    set.add(id);
    if (set.size <= READ_LIMIT) return;
    const [oldest] = set;
    if (oldest !== undefined) set.delete(oldest);
  }

  // The state that clients see.

  /** The chats that must stay in Working. Work that waits for a person shows its question instead. */
  heldChats(): { agentId: string; taskId: string | null; since: number }[] {
    return this.port?.openChats() ?? [];
  }

  // The turn input.

  /**
   * The block that this turn needs, or null. The owner of open work gets the criteria once for each
   * provider session, and again when the criteria change. A worker below open work gets a short one.
   */
  turnBlock(agentId: string, taskId: string | null, providerThreadId: string): CodingTurnBlock | null {
    const setup = this.#setup;
    const threadId = setup && this.#threadId(agentId, taskId);
    if (!setup || !threadId) return null;
    const own = setup.port.needsBrief(agentId, taskId);
    const work = own ?? this.#workAbove(taskId);
    if (!work) return null;
    const key = JSON.stringify([providerThreadId, work.id, own !== undefined, work.criteria]);
    if (this.#sent.get(threadId) === key) return null;
    const text = own ? codingBrief(work, loadShipSkill(setup.skillFolders(agentId))) : workerBrief(work);
    if (!text) return null;
    return {
      // A turn context block: each history reader takes it out of the person's message.
      text: [
        CODING_WORK_BLOCK_START,
        text.replaceAll(CODING_WORK_BLOCK_START, "").replaceAll(CODING_WORK_BLOCK_END, "").trim(),
        CODING_WORK_BLOCK_END,
      ].join("\n"),
      sent: () => {
        this.#sent.set(threadId, key);
      },
    };
  }

  /** The work that this chat or a chat above it owns, and whether it is a chat below. */
  workFor(agentId: string, taskId: string | null): { work: CodingWork; worker: boolean } | null {
    const own = this.port?.get(agentId, taskId);
    if (own) return { work: own, worker: false };
    const above = this.#workAbove(taskId);
    return above ? { work: above, worker: true } : null;
  }

  #workAbove(taskId: string | null): CodingWork | undefined {
    const port = this.port;
    let thread = taskId === null || !port ? null : this.#thread(taskId);
    const seen = new Set<string>();
    while (port && thread?.parent && !seen.has(thread.threadId)) {
      seen.add(thread.threadId);
      const { agentId, threadId } = thread.parent;
      const above: CodingThread | null = threadId === null ? null : this.#threadOf(threadId);
      if (threadId !== null && !above) return undefined;
      const work = port.get(agentId, above?.taskId ?? null);
      if (work) return work;
      thread = above;
    }
    return undefined;
  }

  /**
   * Whether a person wrote this quote in the chat, at or after the request. The quote of a question card
   * in an answer is text of the host, so quoted lines do not count.
   */
  personWrote(work: CodingWork, quote: string): boolean {
    const wanted = plain(quote);
    if (wanted.length < QUOTE_MIN) return false;
    const messages = this.#options.mailbox.chatMessages(work.agentId, work.taskId);
    const from = messages.find(({ deliveryId }) => deliveryId === work.requestId)?.createdAt ?? work.createdAt;
    return messages.some(
      (message) =>
        message.createdAt >= from &&
        this.#fromPerson(message) &&
        plain(message.text.replaceAll(/^\s*>.*$/gmu, "")).includes(wanted),
    );
  }

  #fromPerson({ deliveryId, sender, memberId, status }: MailboxChatMessage): boolean {
    return sender === "user" && isPersonSender(memberId) && !this.#scripted.has(deliveryId) && status !== "cancelled";
  }

  // The host that the engine reads (`CodingHost`).

  chat(agentId: string, taskId: string | null): CodingChat | null | undefined {
    if (!this.#options.store.get(agentId)) return undefined;
    const thread = taskId === null ? null : this.#thread(taskId);
    if (taskId !== null && thread?.agentId !== agentId) return undefined;
    if (thread?.archived) return null;
    const fact = this.#options.facts(new Set([agentId])).find((candidate) => candidate.threadId === (taskId ?? "main"));
    if (!fact) {
      // A new agent has no thread until its first turn starts.
      const { mailbox } = this.#options;
      const busy = mailbox.laneActive(agentId, taskId) || mailbox.laneQueuedIds(agentId, taskId).length > 0;
      return { agentId, taskId, status: busy ? "busy" : "other", lastReply: null, opened: [] };
    }
    return {
      agentId,
      taskId,
      status: fact.status,
      lastReply: this.#lastReply(fact.storageThreadId),
      opened: this.#openedBelow(fact, this.port?.get(agentId, taskId)?.createdAt ?? 0),
    };
  }

  readonly wake: CodingHost["wake"] = Effect.fn("CodingChats.wake")(
    { self: this },
    function* (this: CodingChats, { agentId, taskId, key, text }) {
      const { mailbox } = this.#options;
      const wakeKey = `${WAKE_KEY_PREFIX}${key}`;
      const known = () => mailbox.receiptForKey(wakeKey);
      if (!known()) {
        const chat = this.chat(agentId, taskId);
        if (!chat || chat.status === "limited" || chat.status === "needs-user") return "refused" as const;
        mailbox.forgetIdempotencyKeys(WAKE_KEY_PREFIX, new Date(Date.now() - WAKE_KEY_MS));
        yield* this.#options
          .send({ agentId, taskId, text, key: wakeKey, name: this.#setup?.senderName() ?? "Pokebots" })
          .pipe(
            Effect.catch((failure) =>
              Effect.sync(() => logger.warn("Could not wake the owner of coding work.", toLogValue(failure.cause))),
            ),
          );
        if (!known()) return "refused" as const;
      }
      // A person can delete the message. The wake then ended.
      const status = mailbox.deliveryForKey(wakeKey)?.delivery.status ?? "completed";
      if (status === "queued") return "queued" as const;
      if (status === "starting" || status === "running") return "running" as const;
      return status === "completed" ? ("completed" as const) : ("failed" as const);
    },
  );

  askPerson({ agentId, taskId, key, explanation, options }: Parameters<CodingHost["askPerson"]>[0]): void {
    const threadId = this.#threadId(agentId, taskId);
    if (!threadId || !this.#setup) return;
    const shown = this.#options.attention().askHostQuestion({
      agentId,
      publicThreadId: threadId,
      key,
      header: this.#setup.senderName(),
      explanation,
      options,
    });
    // The engine asks again later, when the question of the agent in this chat has its answer.
    if (!shown) throw new Error("The question of the host cannot show now.");
  }

  closeQuestion(_agentId: string, _taskId: string | null, key: string): void {
    this.#options.attention().closeHostQuestion(key);
  }

  changed(agentId: string): void {
    this.#options.changed(agentId);
  }

  verification(agentId: string, taskId: string | null): "pending" | "failed" | "verified" | undefined {
    return this.#setup?.verification(agentId, taskId);
  }

  // Work that only a pull request shows.

  /**
   * Starts work for each chat that a person started, that has no open work, and that opened a pull request.
   * The person's last message before the pull request says how it must end.
   */
  enrollOpened(): void {
    const port = this.port;
    if (!port) return;
    const since = Date.now() - ENROLL_WINDOW_MS;
    for (const fact of this.#options.facts()) {
      if (fact.activityAt < since) continue;
      const taskId = fact.threadId === "main" ? null : fact.threadId;
      if (port.get(fact.agentId, taskId)) continue;
      const thread = taskId === null ? null : this.#thread(taskId);
      if (thread?.routine || thread?.internal) continue;
      const times = this.#openedBelow(fact, since)
        .flatMap(({ openedAt }) => (openedAt !== undefined && openedAt >= since ? [openedAt] : []))
        .sort((left, right) => left - right);
      if (times.length === 0) continue;
      const messages = this.#options.mailbox
        .chatMessages(fact.agentId, taskId)
        .filter(({ sender, memberId }) => sender !== "user" || isPersonSender(memberId));
      for (const openedAt of times) {
        // The work belongs to who asked last: a routine or another agent has its own way to finish.
        const request = messages.findLast(({ createdAt }) => createdAt <= openedAt);
        if (!request || !this.#fromPerson(request)) continue;
        if (port.enroll({ agentId: fact.agentId, taskId, openedAt, text: request.text })) break;
      }
    }
  }

  #lastReply(threadId: string): CodingChat["lastReply"] {
    const row = databaseRow(
      cachedStatement(
        this.#options.database.connection,
        `SELECT message_json FROM projection_thread_messages
         WHERE thread_id = ? AND author = 'assistant' AND status = 'completed'
           AND json_extract(message_json, '$.itemType') IN ('agentMessage', 'final_answer')
         ORDER BY created_at DESC, ordinal DESC LIMIT 1`,
      ).get(threadId),
    );
    if (!row) return null;
    try {
      const message = decodeConversationMessageJson(requiredStringColumn(row, "message_json"));
      return { text: message.text, at: Date.parse(message.trace?.endedAt ?? message.createdAt) || 0 };
    } catch {
      return null;
    }
  }

  /**
   * The pull requests that the chat or a worker below it opened. Workers of other agents count too, also
   * archived ones. A worker that owns work of its own keeps its pull requests.
   */
  #openedBelow(
    fact: Pick<ThreadSettlementFacts, "agentId" | "threadId" | "status" | "activityAt"> & { storageThreadId: string },
    since: number,
  ): PullRequestRef[] {
    const refs = [...this.#openedIn(fact.storageThreadId, `${fact.status}:${fact.activityAt}`)];
    const seen = new Set([fact.storageThreadId]);
    const from = new Date(since).toISOString();
    const queue = this.#workers(fact.agentId, fact.threadId === "main" ? null : fact.storageThreadId, from);
    for (let worker = queue.shift(); worker; worker = queue.shift()) {
      if (seen.has(worker.threadId) || this.port?.get(worker.agentId, worker.taskId)) continue;
      seen.add(worker.threadId);
      refs.push(...this.#openedIn(worker.threadId, worker.updatedAt));
      queue.push(...this.#workers(worker.agentId, worker.threadId, from));
    }
    return refs;
  }

  /** The threads that a chat started for its work. A thread that a person wrote in stays the work of the chat. */
  #workers(agentId: string, threadId: string | null, updatedFrom: string): CodingThread[] {
    return databaseRows(
      cachedStatement(
        this.#options.database.connection,
        `${SELECT_THREAD} WHERE parent_agent_id = ?1 AND parent_thread_id IS ?2
           AND COALESCE(purpose, '') != 'independent' AND updated_at >= ?3`,
      ).all(agentId, threadId, updatedFrom),
    ).map(codingThread);
  }

  /** The pull requests with evidence that this thread opened them, read again after new activity. */
  #openedIn(threadId: string, stamp: string): PullRequestRef[] {
    const cached = this.#opened.get(threadId);
    if (cached?.stamp === stamp) return cached.refs;
    const refs = openedPullRequests(this.#options.pullRequestTexts, threadId);
    this.#opened.delete(threadId);
    this.#opened.set(threadId, { stamp, refs });
    if (this.#opened.size > OPENED_CACHE_LIMIT) {
      const [oldest] = this.#opened.keys();
      if (oldest !== undefined) this.#opened.delete(oldest);
    }
    return refs;
  }

  #threadId(agentId: string, taskId: string | null): string | null {
    if (taskId === null) return this.#options.store.get(agentId)?.threadId ?? null;
    const thread = this.#thread(taskId);
    return thread?.agentId === agentId ? thread.threadId : null;
  }

  #thread(taskId: string): CodingThread | null {
    const row = databaseRow(
      cachedStatement(
        this.#options.database.connection,
        `${SELECT_THREAD} WHERE COALESCE(legacy_task_id, thread_id) = ?`,
      ).get(taskId),
    );
    return row ? codingThread(row) : null;
  }

  #threadOf(threadId: string): CodingThread | null {
    const row = databaseRow(
      cachedStatement(this.#options.database.connection, `${SELECT_THREAD} WHERE thread_id = ?`).get(threadId),
    );
    return row ? codingThread(row) : null;
  }
}

const SELECT_THREAD = `SELECT COALESCE(legacy_task_id, thread_id) AS task_id, agent_id, thread_id, updated_at, archived_at,
  purpose, parent_agent_id, parent_thread_id, routine_id FROM projection_agent_threads`;

function codingThread(row: DynamicRecord): CodingThread {
  const purpose = optionalStringColumn(row, "purpose");
  const parentAgentId = optionalStringColumn(row, "parent_agent_id");
  return {
    taskId: requiredStringColumn(row, "task_id"),
    agentId: requiredStringColumn(row, "agent_id"),
    threadId: requiredStringColumn(row, "thread_id"),
    updatedAt: requiredStringColumn(row, "updated_at"),
    archived: optionalStringColumn(row, "archived_at") !== null,
    parent:
      parentAgentId === null || purpose === "independent"
        ? null
        : { agentId: parentAgentId, threadId: optionalStringColumn(row, "parent_thread_id") },
    internal: purpose === "internal",
    routine: optionalStringColumn(row, "routine_id") !== null,
  };
}

function openedPullRequests(texts: CodingChatsOptions["pullRequestTexts"], threadId: string): PullRequestRef[] {
  const opened = new Map<string, number>();
  const refs = new Map<string, PullRequestRef>();
  // Each text on its own: a chat that names many pull requests still has the ones that it opened.
  for (const text of texts(threadId, opened)) {
    for (const ref of threadPullRequests([text]) ?? []) {
      const openedAt = opened.get(`https://github.com/${ref.owner}/${ref.repo}/pull/${ref.number}`.toLowerCase());
      if (openedAt) refs.set(pullRequestKey(ref), { ...ref, openedAt });
    }
  }
  return [...refs.values()];
}

function plain(text: string): string {
  return text.normalize("NFKC").replaceAll(/\s+/gu, " ").trim().toLowerCase();
}
