/**
 * The turns that `pokebots-runner` keeps over a restart into an update.
 *
 * The app that stops writes one record, in one transaction with the messages of its running turns:
 * how far it read the events of the session, and the turn maps of `TurnLifecycle`. The next app
 * takes them over and handles only the later events, so each event changes the database one time. It
 * deletes the record before it uses it. With no record, such as after a crash, or with one that does
 * not match, it stops the runner, and the turns go the usual way.
 *
 * Also owns the answers of tool calls that a restart can lose, and what a tool call that comes again
 * gets.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { sourceText } from "@pokebots/i18n/source";
import { createOpenBotLogger } from "@pokebots/logging";
import { Effect, Option, Schema } from "effect";
import type { AgentClient } from "../agent-client";
import { deleteAggregateHistory } from "../database/database-core";
import { withTransaction } from "../database/sqlite-transaction";
import type { MailboxStore } from "../mailbox-store";
import type { OpenBotDatabase } from "../openbot-database";
import { type AppServerRequest, getRecord, getString, type RequestId } from "../protocol";
import { BrokerAgentClient } from "../runner-client/broker-agent-client";
import type { CodexRunner } from "../runner-client/codex-runner";
import type { AttentionRegistry } from "./attention-registry";
import type { ConversationRuntime } from "./conversation-runtime";
import { openBotToolFailure } from "./routine-tools";
import { decodeRunnerTurns, encodeRunnerTurns } from "./runner-turns";
import type { TurnLifecycle } from "./turn-lifecycle";

const logger = createOpenBotLogger("runner-handoff");

/** The shape of the record. An app that reads another one does not adopt. */
const RUNNER_HANDOFF_VERSION = 1;
/** How long the app that stops waits for the calls that run. */
const DRAIN_LIMIT_MS = 5_000;
const DRAIN_POLL_MS = 20;
const AGGREGATE = "runner-handoff";
const RECORD = "record";
const RECORD_COMMAND = "runner-handoff";
/** A longer answer of a tool is not kept: its call then gets "result unknown". */
const ANSWER_LIMIT_BYTES = 256 * 1024;

/** Tools that only read, so a second run changes nothing. */
const REPEATABLE_TOOLS: ReadonlySet<string> = new Set([
  "history_read",
  "history_search",
  "list_agents",
  "list_api_keys",
  "list_capture_sources",
  "list_channels",
  "list_events",
  "list_library_folders",
  "list_local_skills",
  "list_logins",
  "list_mcp_servers",
  "list_memories",
  "list_models",
  "list_routine_flows",
  "list_routines",
  "list_sections",
  "list_sites",
  "list_tables",
  "list_tabs",
  "list_vault_items",
  "list_workflows",
  "read_agent",
  "read_image",
  "read_local_skill",
  "read_video",
  "read_workflow",
  "read_workflow_runs",
  "search_memories",
  "tool_describe",
  "tool_search",
]);

export interface RunnerThread {
  agentId: string;
  /** The thread of the CLI. */
  externalThreadId: string;
  publicThreadId: string;
  turnId: string;
}

/** Our own record. The turns have a schema of their own, and the version covers the rest. */
const HandoffRecord = Schema.Struct({
  version: Schema.Literal(RUNNER_HANDOFF_VERSION),
  epoch: Schema.String,
  session: Schema.String,
  seq: Schema.Number,
  /** When the earlier app stopped to read events, in epoch milliseconds. */
  at: Schema.Number,
  threads: Schema.Array(
    Schema.Struct({
      agentId: Schema.String,
      externalThreadId: Schema.String,
      publicThreadId: Schema.String,
      turnId: Schema.String,
    }),
  ),
  /** The open tool calls that waited for a person, so their tools did nothing yet. */
  waiting: Schema.Array(Schema.Union([Schema.String, Schema.Number])),
  /** The answers that the earlier app sent while it stopped, by call: the socket can lose them. */
  answers: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  /** `RunnerTurns` as `encodeRunnerTurns` wrote it. */
  turns: Schema.String,
});

const decodeRecord = Schema.decodeUnknownOption(HandoffRecord, { onExcessProperty: "error" });

export interface RunnerHandoffOptions {
  runner: CodexRunner | undefined;
  database: OpenBotDatabase;
  mailbox: MailboxStore;
  conversation: ConversationRuntime;
  attention: AttentionRegistry;
  turn: TurnLifecycle;
  codexClient(): AgentClient | null;
  /** True while a drain or the handler of an event still runs. */
  working(): boolean;
  /** The runner has the turn of this chat again. */
  adopted(thread: RunnerThread, client: AgentClient): void;
  /** The turns of an adoption that did not happen, or of a client that stopped before it was ready. */
  abandoned(turnIds: ReadonlySet<string>, client: AgentClient | null): void;
}

export class RunnerHandoff {
  readonly #options: RunnerHandoffOptions;
  /** The calls of the adopted session that waited for a person. */
  #waiting: ReadonlySet<RequestId> = new Set();
  /** The kept answers of tool calls, by call. */
  readonly #answers = new Map<string, string>();
  /** The turns of an adoption that waits for its client. */
  #pending: ReadonlySet<string> = new Set();

  constructor(options: RunnerHandoffOptions) {
    this.#options = options;
  }

  /**
   * Before the app stops its providers for a restart into an update: leaves the running Codex turns
   * in the runner and writes the record. Does nothing when there is no turn to leave or when the app
   * cannot say where one stands; the runner then stops as at any end.
   */
  readonly handOff = Effect.fn("RunnerHandoff.handOff")(function* (this: RunnerHandoff) {
    const { runner, mailbox, turn, attention, conversation, database } = this.#options;
    const client = this.#options.codexClient();
    const left = new Set<string>();
    if (!runner || !(client instanceof BrokerAgentClient)) return left;
    const epoch = client.runnerEpoch;
    if (!epoch) return left;
    const deliveries = () =>
      mailbox.unresolvedDeliveries().flatMap(({ delivery }) => {
        const owner = turn.deliveryClient(delivery.id, delivery.turnId);
        return owner === client ? [delivery] : [];
      });
    const now = turn.exportRunnerTurns(client);
    if (!now || (now.running.size === 0 && deliveries().length === 0)) return left;
    this.#answers.clear();

    client.prepareRestart((call, result) => this.#keepAnswer(call, result));
    const deadline = performance.now() + DRAIN_LIMIT_MS;
    // A start or an end that is half done would be lost: its turn must be known.
    const known = () =>
      client.pendingCommands === 0 &&
      turn.settled &&
      !this.#options.working() &&
      deliveries().every((delivery) => delivery.turnId !== null && turn.turnStartedAt(delivery.turnId) !== null);
    const answered = () => client.openToolCalls().every((id) => attention.waitsForPerson(client, id));
    const wait = (ready: () => boolean) =>
      Effect.promise(async () => {
        while (!ready() && performance.now() < deadline) await sleep(DRAIN_POLL_MS);
      });
    yield* wait(() => known() && answered());
    const read = client.cut();
    yield* wait(() => turn.settled && !this.#options.working());
    if (!read || !known()) {
      logger.warn("The running turns could not move to the next app.");
      return left;
    }
    const turns = turn.exportRunnerTurns(client);
    if (!turns || turns.running.size === 0) return left;
    const threads = [...turns.running].map(
      ([turnId, { agentId, threadId }]): RunnerThread => ({
        agentId,
        externalThreadId: threadId,
        publicThreadId: conversation.publicThreadId(agentId, threadId),
        turnId,
      }),
    );
    // The session of a routine run is known in memory only.
    if (threads.some((thread) => conversation.isRoutineSession(thread.externalThreadId))) return left;
    const record: typeof HandoffRecord.Type = {
      version: RUNNER_HANDOFF_VERSION,
      epoch,
      session: read.session,
      seq: read.seq,
      at: Date.now(),
      threads,
      waiting: client.openToolCalls().filter((id) => attention.waitsForPerson(client, id)),
      answers: [...this.#answers],
      turns: encodeRunnerTurns(turns),
    };
    withTransaction(database.connection, () => {
      for (const { agentId, publicThreadId, turnId } of threads) {
        const snapshot = conversation.ensureSnapshot(agentId, publicThreadId);
        database.persistConversationChanges({
          agentId,
          threadId: publicThreadId,
          activeTurnId: snapshot.activeTurnId,
          changedMessages: snapshot.messages.filter((message) => message.turnId === turnId),
          eventType: "runner.turn-handed-off",
        });
      }
      database.dispatch(
        RECORD_COMMAND,
        [{ aggregateType: AGGREGATE, aggregateId: RECORD, eventType: "runner.kept", payload: {} }],
        () => record,
      );
    });
    attention.forgetRunnerClient(client);
    client.release();
    runner.keepForRestart();
    logger.info("The running turns stay in the runner.", { turns: threads.length });
    for (const { turnId } of threads) left.add(turnId);
    return left;
  });

  /**
   * At the start of the app, before the recovery of its turns: takes over the turns of the record, or
   * stops the runner. Gives the chats that the recovery must leave open.
   */
  readonly adopt = Effect.fn("RunnerHandoff.adopt")(function* (this: RunnerHandoff) {
    const { runner, database, conversation } = this.#options;
    const stored = database.commandResult(RECORD_COMMAND);
    const record = Option.getOrUndefined(decodeRecord(stored));
    const turns = record ? decodeRunnerTurns(record.turns) : null;
    // One start uses a record. A crash after this goes the usual way.
    // With the switch off and no record, the start stays as it was.
    if (!runner && stored === undefined) return [];
    if (stored !== undefined) this.#drop();
    const found = runner?.found() ?? null;
    const session = found?.sessions.find((candidate) => candidate.session === record?.session);
    const matches =
      record !== undefined &&
      turns !== null &&
      found?.epoch === record.epoch &&
      session?.running === true &&
      session.turns.every((kept) => kept.replayable) &&
      record.threads.every(
        (thread) =>
          database.readConversationRuntime(thread.agentId, thread.publicThreadId).activeTurnId === thread.turnId,
      );
    if (!runner || !found || !record || !turns || !matches) {
      if (stored !== undefined) logger.warn("The turns of the runner cannot be adopted.");
      if (runner) yield* runner.discard();
      return [];
    }
    // Two CLIs must never run one chat, so each other session ends now.
    for (const other of found.sessions) if (other.session !== record.session) yield* runner.stopSession(other.session);
    const turnIds = new Set(record.threads.map((thread) => thread.turnId));
    for (const [call, answer] of record.answers) this.#answers.set(call, answer);
    this.#waiting = new Set(record.waiting);
    this.#pending = turnIds;
    runner.adopt({
      session: record.session,
      seq: record.seq,
      unknownTurns: (session?.turns ?? []).filter((kept) => !kept.completed && !turnIds.has(kept.turnId)),
      attached: (client) => {
        this.#pending = new Set();
        for (const thread of record.threads) {
          conversation.bindThread(thread.externalThreadId, thread.agentId, thread.publicThreadId);
          conversation.ensureSnapshot(thread.agentId, thread.publicThreadId);
          conversation.markThreadLoaded(thread.externalThreadId, client);
        }
        this.#options.turn.restoreRunnerTurns(turns, client);
        for (const thread of record.threads) this.#options.adopted(thread, client);
        logger.info("Adopted the turns of the runner.", { turns: turnIds.size, gapMs: Date.now() - record.at });
      },
      stopped: (client) => this.#options.abandoned(turnIds, client),
    });
    return record.threads;
  });

  /** When the providers started and none took the session over: its turns go the usual way. */
  readonly abandonUnused = Effect.fn("RunnerHandoff.abandonUnused")(function* (this: RunnerHandoff) {
    const { runner } = this.#options;
    if (!runner?.adopting()) return;
    logger.warn("No provider took over the turns of the runner.");
    yield* runner.discard();
    const turnIds = this.#pending;
    this.#pending = new Set();
    this.#options.abandoned(turnIds, null);
  });

  /** The answer of a tool call that comes again, or null when the tool can run. */
  answerAgain(request: AppServerRequest): { result: unknown } | null {
    const call = request.redelivered;
    if (!call || request.method !== "item/tool/call") return null;
    const kept = this.#answers.get(call);
    if (kept !== undefined) {
      this.#answers.delete(call);
      return { result: JSON.parse(kept) };
    }
    let tool = getString(request.params, "tool");
    if (tool === "tool_call") tool = getString(getRecord(request.params, "arguments"), "name");
    if (this.#waiting.has(request.id) || (tool && REPEATABLE_TOOLS.has(tool))) return null;
    return { result: openBotToolFailure(sourceText("error.agent.toolResultUnknown")) };
  }

  #keepAnswer(call: string, result: unknown): void {
    const answer = JSON.stringify(result);
    if (answer !== undefined && Buffer.byteLength(answer) <= ANSWER_LIMIT_BYTES) this.#answers.set(call, answer);
  }

  /** The record holds text of the user, so the space that it leaves in the file is overwritten too. */
  #drop(): void {
    const { connection } = this.#options.database;
    connection.exec("PRAGMA secure_delete = ON");
    try {
      withTransaction(connection, () => deleteAggregateHistory(connection, AGGREGATE, [RECORD]));
    } finally {
      connection.exec("PRAGMA secure_delete = OFF");
    }
  }
}
