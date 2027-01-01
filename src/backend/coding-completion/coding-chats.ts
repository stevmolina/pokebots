import type { AgentTurnCompletedEvent, ConversationMessageSender } from "@pokebots/contracts/ipc";
import { CODING_SENDER_ID, SIGNED_OUT_CHANNEL_MEMBER_ID } from "@pokebots/contracts/ipc";
import type { DynamicRecord } from "@pokebots/contracts/runtime-values";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { Effect } from "effect";
import type { AttentionRegistry } from "../agent/attention-registry";
import { isAutomaticSender } from "../agent/automatic-senders";
import { CODING_WORK_BLOCK_END, CODING_WORK_BLOCK_START } from "../agent/developer-instructions";
import type { AgentStore } from "../agent-store";
import { type PullRequestRef, pullRequestKey, threadPullRequests } from "../agent-tasks/thread-pull-requests";
import {
  databaseRow,
  databaseRows,
  decodeConversationMessageJson,
  optionalStringColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "../database/database-rows";
import { cachedStatement } from "../database/statement-cache";
import type { DeliveryContext, MailboxChatMessage, MailboxStore } from "../mailbox-store";
import type { PokebotsDatabase } from "../pokebots-database";
import { codingBrief, loadShipSkill, workerBrief } from "./coding-brief";
import type { CodingCompletion } from "./coding-completion";
import type { CodingChat, CodingHost, CodingWork } from "./types";

const logger = createPokebotsLogger("coding-completion");

const WAKE_KEY_PREFIX = "coding-wake:";
/** Longer than the engine keeps an unsettled wake. A key that goes too early would send its wake again. */
const WAKE_KEY_MS = 90 * 24 * 60 * 60_000;
const READ_LIMIT = 500;
const OPENED_CACHE_LIMIT = 500;
/** Only a chat with activity in this time can have a pull request that no sweep saw yet. */
const ENROLL_WINDOW_MS = 24 * 60 * 60_000;
const QUOTE_MIN = 8;
/** The request of work that a pull request started, with the time of that pull request. */
const OPENED_REQUEST = /^pull-request:(\d+)$/u;

/** The engine as the agent service uses it. */
export type CodingCompletionPort = Omit<CodingCompletion, "reconcile">;

export interface CodingChatsOptions {
  store: AgentStore;
  database: PokebotsDatabase;
  mailbox: MailboxStore;
  /** Read late: it is built after this. */
  attention: () => Pick<AttentionRegistry, "askHostQuestion" | "closeHostQuestion">;
  /** The state of the turn in this chat, without the hold of open coding work. Null before its first message. */
  turnState: (agentId: string, taskId: string | null) => { threadId: string; status: CodingChat["status"] } | null;
  /** The texts of a thread since `from` that name a pull request; `opened` gets the ones that it opened. */
  pullRequestTexts: (threadId: string, opened: Map<string, number>, from: string) => string[];
  /**
   * Sends the text as a turn of its own. The same key sends it once. The turn has the rights that all of
   * `requesterIds` have now.
   */
  send: (input: {
    agentId: string;
    taskId: string | null;
    text: string;
    key: string;
    name: string;
    requesterIds: string[];
  }) => Effect.Effect<unknown, { readonly cause: unknown }>;
  /** Gives clients a new snapshot. */
  changed: (agentId: string) => void;
  /** Tells the person about the end of a turn that ended quietly, because its work is done now. */
  completed: (taskId: string | null, turn: EndedTurn) => void;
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

export type EndedTurn = Pick<AgentTurnCompletedEvent, "agentId" | "threadId" | "turnId" | "status">;

interface CodingThread {
  taskId: string;
  agentId: string;
  threadId: string;
  archived: boolean;
  /** Null when no chat can hold its work: the thread is a chat of its own. */
  parent: { agentId: string; threadId: string | null } | null;
  internal: boolean;
  routine: boolean;
}

/** A chat that can own coding work, with the thread that keeps its messages. */
interface WorkChat {
  agentId: string;
  taskId: string | null;
  threadId: string;
}

/** The block for the first turn that needs it. `sent` records it once the provider has the turn. */
export interface CodingTurnBlock {
  text: string;
  sent: () => void;
}

/** Whether a person wrote this message. The host and agents also write messages with the author `user`. */
function isPersonSender(memberId: string | undefined): boolean {
  return memberId === undefined || !isAutomaticSender({ id: memberId });
}

/** The id of the person who wrote the message. No sender is a person at this computer who is signed out. */
function authorOf({ senderMember }: DeliveryContext): string {
  return senderMember?.id ?? SIGNED_OUT_CHANNEL_MEMBER_ID;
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
  /** The deliveries that the engine read, with their authors, so the queue does not give it a request again. */
  readonly #read = new Map<string, string>();
  /** The block that each chat has now, by its thread, with its provider session. A restart sends it once more. */
  readonly #sent = new Map<string, { session: string; key: string }>();
  /** The last turn of each work that ended with no news for the person. */
  readonly #quietTurns = new Map<string, { taskId: string | null; turn: EndedTurn }>();
  /** The newest conversation write that `enrollOpened` looked at. */
  #lookedTo = -1;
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
  readRequest(context: DeliveryContext | null): void {
    const port = this.port;
    if (!port || !context || context.scripted || !this.#chatRequest(context)) return;
    const { delivery } = context;
    if (this.#read.has(delivery.id)) return;
    const agentId = delivery.recipientAgentId;
    const taskId = this.#options.mailbox.taskIdForDelivery(delivery.id);
    this.#remember(delivery.id, authorOf(context));
    this.#forgetQuietTurn(agentId, taskId);
    try {
      port.personMessage({ agentId, taskId, requestId: delivery.id, text: delivery.text });
    } catch (cause) {
      // A full disk must not stop the chat. The next step that sends this message reads it again.
      this.#read.delete(delivery.id);
      logger.error("Could not store a coding request.", toLogValue(cause));
    }
  }

  /**
   * This message starts its turn now, or joins a running one. "Send now" interrupts the turn before it, as
   * Stop does, so the work that the message belongs to goes on here.
   */
  requestStarts(context: DeliveryContext): void {
    if (!this.port || context.scripted || !this.#chatRequest(context)) return;
    this.readRequest(context);
    const { delivery } = context;
    const agentId = delivery.recipientAgentId;
    const taskId = this.#options.mailbox.taskIdForDelivery(delivery.id);
    // A wake can have ended since the message came.
    this.#forgetQuietTurn(agentId, taskId);
    try {
      this.port.messageStarted(agentId, taskId, delivery.id);
    } catch (cause) {
      logger.error("Could not continue coding work.", toLogValue(cause));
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
    this.#remember(deliveryId, authorOf(context));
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

  #remember(deliveryId: string, author: string): void {
    this.#read.delete(deliveryId);
    this.#read.set(deliveryId, author);
    if (this.#read.size <= READ_LIMIT) return;
    const [oldest] = this.#read.keys();
    if (oldest !== undefined) this.#read.delete(oldest);
  }

  /**
   * The people whose request a wake continues, as the host knows them in `senderMember`. The wake then has
   * the rights that they have at the time of its turn. The newest message counts, because it says what the
   * agent does now. When it is deleted, its author can still be known here or on an earlier wake. When
   * nobody knows the author, the result is the host itself, which has no rights.
   */
  #requesters(work: CodingWork): string[] {
    const { mailbox } = this.#options;
    const request = work.messages.at(-1) ?? work.requestId;
    const context = mailbox.getDelivery(request);
    if (context) return [authorOf(context)];
    const known = this.#read.get(request);
    if (known !== undefined) return [known];
    for (let wake = work.wakes; wake > work.wakesAtMessage; wake -= 1) {
      const earlier = mailbox.deliveryForKey(`${WAKE_KEY_PREFIX}coding:${work.id}:${wake}`)?.taskRequesterIds;
      if (earlier?.length) return earlier;
    }
    const openedAt = Number(OPENED_REQUEST.exec(request)?.[1] ?? Number.NaN);
    // The work does not say which message it came from, so the wake has only what each author may do.
    const authors = mailbox
      .chatMessages(work.agentId, work.taskId)
      .filter((message) => message.createdAt <= openedAt && this.#fromPerson(message))
      .map(({ memberId }) => memberId ?? SIGNED_OUT_CHANNEL_MEMBER_ID);
    return authors.length > 0 ? [...new Set(authors)] : [CODING_SENDER_ID];
  }

  // The state that clients see.

  /** The chats that must stay in Working. Work that waits for a person shows its question instead. */
  heldChats(): { agentId: string; taskId: string | null; since: number }[] {
    return this.port?.openChats() ?? [];
  }

  /**
   * Whether the end of this turn is no news for the person: the host woke the chat, and the work goes on.
   * The turn that reports the result is news.
   */
  endsQuietly(deliveries: readonly DeliveryContext[], turn: EndedTurn, editedCode = false): boolean {
    const context = deliveries.at(-1);
    if (
      editedCode &&
      turn.status === "completed" &&
      this.port &&
      context &&
      !context.scripted &&
      this.#chatRequest(context)
    ) {
      const { delivery } = context;
      const taskId = this.#options.mailbox.taskIdForDelivery(delivery.id);
      try {
        if (!this.#options.mailbox.laneQueuedIds(turn.agentId, taskId).length)
          this.port.codeEdited(
            { agentId: turn.agentId, taskId, requestId: delivery.id, text: delivery.text },
            Date.parse(delivery.createdAt),
          );
      } catch (cause) {
        logger.error("Could not track the code edit.", toLogValue(cause));
      }
    }
    const [first] = deliveries;
    if (!first || !deliveries.every(({ senderMember }) => isCodingSender(senderMember))) return false;
    const taskId = this.#options.mailbox.taskIdForDelivery(first.delivery.id);
    const work = this.port?.get(turn.agentId, taskId);
    if (!work) return false;
    this.#quietTurns.delete(work.id);
    if (work.state === "reporting" && work.wake?.reason === "report") return false;
    if (turn.status === "completed") this.#quietTurns.set(work.id, { taskId, turn });
    return true;
  }

  /** The person wrote in the chat, so the turn of that message is the news now. */
  #forgetQuietTurn(agentId: string, taskId: string | null): void {
    const work = this.#quietTurns.size > 0 ? this.port?.get(agentId, taskId) : undefined;
    if (work) this.#quietTurns.delete(work.id);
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
    if (this.#sent.get(threadId)?.key === key) return null;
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
        this.#sent.set(threadId, { session: providerThreadId, key });
      },
    };
  }

  /** The provider compacted this session in place, so its next turn needs the block again. */
  contextCompacted(providerThreadId: string): void {
    for (const [threadId, { session }] of this.#sent) if (session === providerThreadId) this.#sent.delete(threadId);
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

  #fromPerson({ sender, memberId, scripted, status }: MailboxChatMessage): boolean {
    return sender === "user" && isPersonSender(memberId) && !scripted && status !== "cancelled";
  }

  // The host that the engine reads (`CodingHost`).

  chat(agentId: string, taskId: string | null): CodingChat | null | undefined {
    if (!this.#options.store.get(agentId)) return undefined;
    const thread = taskId === null ? null : this.#thread(taskId);
    if (taskId !== null && thread?.agentId !== agentId) return undefined;
    if (thread?.archived) return null;
    const state = this.#options.turnState(agentId, taskId);
    if (!state) {
      // A new agent has no thread until its first turn starts.
      const { mailbox } = this.#options;
      const busy = mailbox.laneActive(agentId, taskId) || mailbox.laneQueuedIds(agentId, taskId).length > 0;
      return { agentId, taskId, status: busy ? "busy" : "other", lastReply: null, opened: [] };
    }
    const work = this.port?.get(agentId, taskId);
    return {
      agentId,
      taskId,
      status: state.status,
      lastReply: this.#lastReply(state.threadId),
      // Only what the chat opened for its work counts.
      opened: work ? this.#openedBelow({ agentId, taskId, threadId: state.threadId }, work.createdAt) : [],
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
        const work = this.port?.get(agentId, taskId);
        if (!work) return "refused" as const;
        mailbox.forgetIdempotencyKeys(WAKE_KEY_PREFIX, new Date(Date.now() - WAKE_KEY_MS));
        yield* this.#options
          .send({
            agentId,
            taskId,
            text,
            key: wakeKey,
            name: this.#setup?.senderName() ?? "Pokebots",
            requesterIds: this.#requesters(work),
          })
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
    // A question of the agent can be open in this chat. The engine asks again on each pass, so the card
    // comes back after that one has its answer.
    this.#options.attention().askHostQuestion({
      agentId,
      publicThreadId: threadId,
      key,
      header: this.#setup.senderName(),
      explanation,
      options,
    });
  }

  closeQuestion(_agentId: string, _taskId: string | null, key: string): void {
    this.#options.attention().closeHostQuestion(key);
  }

  changed(agentId: string): void {
    this.#options.changed(agentId);
    if (this.#quietTurns.size === 0) return;
    for (const work of this.port?.status() ?? []) {
      if (work.agentId !== agentId || (work.state !== "done" && work.state !== "canceled")) continue;
      const quiet = this.#quietTurns.get(work.id);
      if (!quiet) continue;
      this.#quietTurns.delete(work.id);
      // The turn that finished the work also reported it, before GitHub proved the merge.
      if (work.state === "done") this.#options.completed(quiet.taskId, quiet.turn);
    }
  }

  verification(agentId: string, taskId: string | null): "pending" | "failed" | "verified" | undefined {
    return this.#setup?.verification(agentId, taskId);
  }

  // Work that only a pull request shows.

  /**
   * Starts work for each chat that a person started, that has no open work, and that opened a pull request.
   * The person's last message before the pull request says how it must end. It looks only at the chats with
   * a write since its last look, in the chat or in a worker below it.
   */
  enrollOpened(): void {
    const port = this.port;
    if (!port) return;
    const since = Date.now() - ENROLL_WINDOW_MS;
    const rows = databaseRows(
      cachedStatement(
        this.#options.database.connection,
        `SELECT thread_id, agent_id, last_event_sequence FROM projection_threads
         WHERE last_event_sequence > ? AND updated_at >= ?`,
      ).all(this.#lookedTo, new Date(since).toISOString()),
    );
    if (rows.length === 0) return;
    const chats = new Map<string, WorkChat>();
    for (const row of rows)
      this.#chatsAbove(requiredStringColumn(row, "agent_id"), requiredStringColumn(row, "thread_id"), chats);
    for (const chat of chats.values()) this.#enroll(port, chat, since);
    // After the look: when the disk refuses a record, the next look sees the same chats.
    for (const row of rows) this.#lookedTo = Math.max(this.#lookedTo, requiredNumberColumn(row, "last_event_sequence"));
  }

  #enroll(port: CodingCompletionPort, chat: WorkChat, since: number): void {
    const { agentId, taskId } = chat;
    if (port.get(agentId, taskId)) return;
    const times = this.#openedBelow(chat, since)
      .flatMap(({ openedAt }) => (openedAt !== undefined && openedAt >= since ? [openedAt] : []))
      .sort((left, right) => left - right);
    if (times.length === 0) return;
    const messages = this.#options.mailbox
      .chatMessages(agentId, taskId)
      .filter(({ sender, memberId }) => sender !== "user" || isPersonSender(memberId));
    for (const openedAt of times) {
      // The work belongs to who asked last: a routine or another agent has its own way to finish.
      const request = messages.findLast(({ createdAt }) => createdAt <= openedAt);
      if (!request || !this.#fromPerson(request)) continue;
      const work = port.enroll({ agentId, taskId, openedAt, text: request.text });
      if (!work) continue;
      this.#remember(work.requestId, request.memberId ?? SIGNED_OUT_CHANNEL_MEMBER_ID);
      return;
    }
  }

  /** Adds the chat of this thread and each chat that it works for, when coding work can start there. */
  #chatsAbove(agentId: string, threadId: string, chats: Map<string, WorkChat>): void {
    let next: { agentId: string; threadId: string | null } | null = { agentId, threadId };
    const seen = new Set<string>();
    while (next) {
      const main: string | null | undefined = this.#options.store.get(next.agentId)?.threadId;
      if (next.threadId === null || next.threadId === main) {
        if (main) chats.set(main, { agentId: next.agentId, taskId: null, threadId: main });
        return;
      }
      // A thread with no row belongs to a channel or to an external conversation.
      const thread: CodingThread | null = seen.has(next.threadId) ? null : this.#threadOf(next.threadId);
      if (!thread) return;
      seen.add(thread.threadId);
      if (!thread.archived && !thread.internal && !thread.routine) chats.set(thread.threadId, thread);
      next = thread.parent;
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
  #openedBelow({ agentId, taskId, threadId }: WorkChat, since: number): PullRequestRef[] {
    const from = new Date(since).toISOString();
    const refs = [...this.#openedIn(agentId, threadId, from)];
    const seen = new Set([threadId]);
    const queue = this.#workers(agentId, taskId === null ? null : threadId, from);
    for (let worker = queue.shift(); worker; worker = queue.shift()) {
      if (seen.has(worker.threadId) || this.port?.get(worker.agentId, worker.taskId)) continue;
      seen.add(worker.threadId);
      refs.push(...this.#openedIn(worker.agentId, worker.threadId, from));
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

  /** The pull requests that this thread opened since `from`, with evidence. Read again after a write in it. */
  #openedIn(agentId: string, threadId: string, from: string): PullRequestRef[] {
    const stamp = `${from}:${this.#options.database.readConversationRevision(agentId, threadId)}`;
    const cached = this.#opened.get(threadId);
    if (cached?.stamp === stamp) return cached.refs;
    const refs = openedPullRequests(this.#options.pullRequestTexts, threadId, from);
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

const SELECT_THREAD = `SELECT COALESCE(legacy_task_id, thread_id) AS task_id, agent_id, thread_id, archived_at,
  purpose, parent_agent_id, parent_thread_id, routine_id FROM projection_agent_threads`;

function codingThread(row: DynamicRecord): CodingThread {
  const purpose = optionalStringColumn(row, "purpose");
  const parentAgentId = optionalStringColumn(row, "parent_agent_id");
  return {
    taskId: requiredStringColumn(row, "task_id"),
    agentId: requiredStringColumn(row, "agent_id"),
    threadId: requiredStringColumn(row, "thread_id"),
    archived: optionalStringColumn(row, "archived_at") !== null,
    parent:
      parentAgentId === null || purpose === "independent"
        ? null
        : { agentId: parentAgentId, threadId: optionalStringColumn(row, "parent_thread_id") },
    internal: purpose === "internal",
    routine: optionalStringColumn(row, "routine_id") !== null,
  };
}

function openedPullRequests(
  texts: CodingChatsOptions["pullRequestTexts"],
  threadId: string,
  from: string,
): PullRequestRef[] {
  const opened = new Map<string, number>();
  const refs = new Map<string, PullRequestRef>();
  // Each text on its own: a chat that names many pull requests still has the ones that it opened.
  for (const text of texts(threadId, opened, from)) {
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
