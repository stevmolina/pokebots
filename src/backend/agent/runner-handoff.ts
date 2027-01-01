/**
 * The turns that `pokebots-runner` keeps over a restart into an update.
 *
 * The app that stops writes one record, in one transaction with the messages of its running turns.
 * For the session of each provider it says how far the app read the events, which chats it has, and
 * the turn maps of `TurnLifecycle`. The next app takes them over and handles only the later events,
 * so each event changes the database one time. It deletes the record before it uses it. With no
 * record, such as after a crash, or with a session that does not match, it stops the runner or that
 * session, and the turns go the usual way.
 *
 * A provider can have two clients: the one of an earlier build of the runner, which drains, and the
 * one of new work. Each has its own entry, with the epoch of its runner.
 *
 * Also owns the answers of tool calls that a restart can lose, and what a tool call that comes again
 * gets.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Option, Schema } from "effect";
import type { AgentClient } from "../agent-client";
import { deleteAggregateHistory } from "../database/database-core";
import { withTransaction } from "../database/sqlite-transaction";
import type { MailboxStore } from "../mailbox-store";
import type { PokebotsDatabase } from "../pokebots-database";
import { type AppServerRequest, getRecord, getString } from "../protocol";
import { BrokerAgentClient } from "../runner-client/broker-agent-client";
import type { ProviderRunner } from "../runner-client/provider-runner";
import { RUNNER_PROVIDERS, type RunnerProvider } from "../runner-client/runner-connection";
import type { AttentionRegistry } from "./attention-registry";
import type { ConversationRuntime } from "./conversation-runtime";
import { pokebotsToolFailure } from "./routine-tools";
import { decodeRunnerTurns, encodeRunnerTurns } from "./runner-turns";
import type { TurnLifecycle } from "./turn-lifecycle";

const logger = createPokebotsLogger("runner-handoff");

/** The shape of the record. An app that reads another one does not adopt. */
const RUNNER_HANDOFF_VERSION = 2;
/** How long the app that stops waits for the calls that run. */
const DRAIN_LIMIT_MS = 5_000;
const DRAIN_POLL_MS = 20;
const AGGREGATE = "runner-handoff";
const RECORD = "record";
const RECORD_COMMAND = "runner-handoff";
/** A longer answer of a tool is not kept: its call then gets "result unknown". */
const ANSWER_LIMIT_BYTES = 256 * 1024;

/** Tools of the app that only read, so a second run changes nothing, whichever provider calls them. */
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
  /** Null for a chat with no turn, whose work runs in the background. */
  turnId: string | null;
}

/** What the record says of the session of one provider. */
const HandoffSession = Schema.Struct({
  provider: Schema.Literals(RUNNER_PROVIDERS),
  session: Schema.String,
  /** Set when its runner is not the one of the record. An earlier app then adopts neither. */
  epoch: Schema.optionalKey(Schema.String),
  seq: Schema.Number,
  threads: Schema.Array(
    Schema.Struct({
      agentId: Schema.String,
      externalThreadId: Schema.String,
      publicThreadId: Schema.String,
      turnId: Schema.NullOr(Schema.String),
    }),
  ),
  /** The open tool calls that waited for a person, so their tools did nothing yet. */
  waiting: Schema.Array(Schema.Union([Schema.String, Schema.Number])),
  /** `RunnerTurns` as `encodeRunnerTurns` wrote it. */
  turns: Schema.String,
});

/** Our own record. The turns have a schema of their own, and the version covers the rest. */
const HandoffRecord = Schema.Struct({
  version: Schema.Literal(RUNNER_HANDOFF_VERSION),
  epoch: Schema.String,
  /** When the earlier app stopped to read events, in epoch milliseconds. */
  at: Schema.Number,
  sessions: Schema.Array(HandoffSession),
  /** The answers that the earlier app sent while it stopped, by call: the socket can lose them. */
  answers: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
});

const decodeRecord = Schema.decodeUnknownOption(HandoffRecord, { onExcessProperty: "error" });

export interface RunnerHandoffOptions {
  runner: ProviderRunner | undefined;
  database: PokebotsDatabase;
  mailbox: MailboxStore;
  conversation: ConversationRuntime;
  attention: AttentionRegistry;
  turn: TurnLifecycle;
  /** The clients of the app's own sign-in of the provider: a draining one first. */
  clients(provider: RunnerProvider): readonly AgentClient[];
  /** True while a drain or the handler of an event still runs. */
  working(): boolean;
  /** The runner has the turn of this chat again. */
  adopted(thread: RunnerThread, client: AgentClient): void;
  /** The turns of an adoption that did not happen, or of a client that stopped before it was ready. */
  abandoned(turnIds: ReadonlySet<string>, client: AgentClient | null): void;
}

/** A client whose work can move to the next app. */
interface Leaving {
  provider: RunnerProvider;
  client: BrokerAgentClient;
}

export class RunnerHandoff {
  readonly #options: RunnerHandoffOptions;
  /** The calls of the adopted sessions that waited for a person, by call. */
  #waiting: ReadonlySet<string> = new Set();
  /** The kept answers of tool calls, by call. */
  readonly #answers = new Map<string, string>();
  /** The turns of each adoption that waits for its client, by session. */
  readonly #pending = new Map<string, ReadonlySet<string>>();

  constructor(options: RunnerHandoffOptions) {
    this.#options = options;
  }

  /**
   * What a restart into an update now would leave in the runner, so it does not hold an automatic
   * update: the running turns, and the chats whose background work runs with no turn. It asks the
   * same questions as `handOff`, for each provider on its own. A tool call that runs could lose its
   * answer, so its provider holds the update too.
   */
  kept(): { turns: ReadonlySet<string>; threads: ReadonlySet<string> } {
    const turns = new Set<string>();
    const threads = new Set<string>();
    if (!this.#options.runner) return { turns, threads };
    for (const { client } of this.#runnerClients()) {
      if (!client.runnerEpoch || !this.#idle()) continue;
      if (this.#waitingForPerson(client).length < client.openToolCalls().length) continue;
      const movable = this.#movable(client);
      if (typeof movable === "string") continue;
      for (const thread of movable.threads) {
        threads.add(thread.externalThreadId);
        if (thread.turnId !== null) turns.add(thread.turnId);
      }
    }
    return { turns, threads };
  }

  #runnerClients(): Leaving[] {
    return RUNNER_PROVIDERS.flatMap((provider) =>
      this.#options
        .clients(provider)
        .flatMap((client) => (client instanceof BrokerAgentClient ? [{ provider, client }] : [])),
    );
  }

  #idle(): boolean {
    return this.#options.turn.settled && !this.#options.working();
  }

  #waitingForPerson(client: BrokerAgentClient): (string | number)[] {
    return client.openToolCalls().filter((id) => this.#options.attention.waitsForPerson(client, id));
  }

  #deliveries(client: AgentClient) {
    const { mailbox, turn } = this.#options;
    return mailbox
      .unresolvedDeliveries()
      .flatMap(({ delivery }) => (turn.deliveryClient(delivery.id, delivery.turnId) === client ? [delivery] : []));
  }

  /** A start or an end that is half done would be lost: its turn must be known. */
  #known(client: BrokerAgentClient): boolean {
    const { turn } = this.#options;
    return (
      client.pendingCommands === 0 &&
      this.#deliveries(client).every(
        (delivery) => delivery.turnId !== null && turn.turnStartedAt(delivery.turnId) !== null,
      )
    );
  }

  /** The chats of the client that the next app can take over as they are now, or why it cannot. */
  #movable(client: BrokerAgentClient) {
    const { turn, conversation } = this.#options;
    const turns = this.#known(client) ? turn.exportRunnerTurns(client) : null;
    if (!turns) return "unknown-turns";
    const running = [...turns.running].map(([turnId, { agentId, threadId }]) => ({
      agentId,
      externalThreadId: threadId,
      turnId,
    }));
    const withTurn = new Set(running.map((thread) => thread.externalThreadId));
    const background = client.backgroundThreads().flatMap((externalThreadId) => {
      const agentId = conversation.agentForThread(externalThreadId);
      return agentId && !withTurn.has(externalThreadId) ? [{ agentId, externalThreadId, turnId: null }] : [];
    });
    const threads = [...running, ...background];
    // The session of a routine run is known in memory only.
    if (threads.some((thread) => conversation.isRoutineSession(thread.externalThreadId))) return "routine-run";
    return { turns, threads };
  }

  /**
   * Before the app stops its providers for a restart into an update: leaves the running turns and the
   * background work of the clients in the runner and writes the record. Gives the turns that it left.
   * A client whose turns or work cannot move is stopped as at any end.
   */
  readonly handOff = Effect.fn("RunnerHandoff.handOff")(function* (this: RunnerHandoff) {
    const { runner, turn, attention, conversation, database } = this.#options;
    const left = new Set<string>();
    if (!runner) return left;
    let epoch: string | null = null;
    const leaving: Leaving[] = [];
    for (const { provider, client } of this.#runnerClients()) {
      if (!client.runnerEpoch) continue;
      const now = turn.exportRunnerTurns(client);
      if (!now) {
        logger.warn("The turns of a provider cannot move to the next app.", { provider });
        continue;
      }
      if (now.running.size === 0 && this.#deliveries(client).length === 0 && client.backgroundThreads().length === 0)
        continue;
      epoch ??= client.runnerEpoch;
      leaving.push({ provider, client });
    }
    if (!epoch) return left;
    this.#answers.clear();

    for (const { client } of leaving) client.prepareRestart((call, result) => this.#keepAnswer(call, result));
    const deadline = performance.now() + DRAIN_LIMIT_MS;
    const idle = () => this.#idle();
    const answered = ({ client }: Leaving) => this.#waitingForPerson(client).length === client.openToolCalls().length;
    const wait = (ready: () => boolean) =>
      Effect.promise(async () => {
        while (!ready() && performance.now() < deadline) await sleep(DRAIN_POLL_MS);
      });
    yield* wait(() => idle() && leaving.every((each) => this.#known(each.client) && answered(each)));
    const cut = leaving.flatMap((each) => {
      const read = each.client.cut();
      return read ? [{ ...each, ...read }] : [];
    });
    yield* wait(idle);

    const sessions: (typeof HandoffSession.Type)[] = [];
    const moved: BrokerAgentClient[] = [];
    for (const { provider, client, session, seq } of cut) {
      const movable = idle() ? this.#movable(client) : "unknown-turns";
      if (movable === "unknown-turns") {
        logger.warn("The turns of a provider cannot move to the next app.", { provider });
        continue;
      }
      if (movable === "routine-run") {
        logger.warn("A routine run cannot move to the next app.", { provider });
        continue;
      }
      const threads = movable.threads.map(
        (thread): RunnerThread => ({
          ...thread,
          publicThreadId: conversation.publicThreadId(thread.agentId, thread.externalThreadId),
        }),
      );
      if (threads.length === 0) continue;
      sessions.push({
        provider,
        session,
        ...(client.runnerEpoch && client.runnerEpoch !== epoch ? { epoch: client.runnerEpoch } : {}),
        seq,
        threads,
        waiting: this.#waitingForPerson(client),
        turns: encodeRunnerTurns(movable.turns),
      });
      moved.push(client);
    }
    if (sessions.length === 0) return left;
    const record: typeof HandoffRecord.Type = {
      version: RUNNER_HANDOFF_VERSION,
      epoch,
      at: Date.now(),
      sessions,
      answers: [...this.#answers],
    };
    const threads = sessions.flatMap((session) => session.threads);
    withTransaction(database.connection, () => {
      for (const { agentId, publicThreadId, turnId } of threads) {
        if (turnId === null) continue;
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
    for (const client of moved) {
      attention.forgetRunnerClient(client);
      client.release();
    }
    runner.keepForRestart();
    for (const { turnId } of threads) if (turnId !== null) left.add(turnId);
    logger.info("The running turns stay in the runner.", { turns: left.size, chats: threads.length });
    return left;
  });

  /**
   * At the start of the app, before the recovery of its turns: takes over the sessions of the record,
   * or stops the runner. Gives the chats that the recovery must leave open.
   */
  readonly adopt = Effect.fn("RunnerHandoff.adopt")(function* (this: RunnerHandoff) {
    const { runner, database, conversation } = this.#options;
    const stored = database.commandResult(RECORD_COMMAND);
    const record = Option.getOrUndefined(decodeRecord(stored));
    // One start uses a record. A crash after this goes the usual way.
    // With the switch off and no record, the start stays as it was.
    if (!runner && stored === undefined) return [];
    if (stored !== undefined) this.#drop();
    const found = runner?.found() ?? [];
    const epochOf = (entry: typeof HandoffSession.Type) => entry.epoch ?? record?.epoch;
    const kept = (record?.sessions ?? []).flatMap((entry) => {
      const hello = found.find((candidate) => candidate.epoch === epochOf(entry));
      const session = hello?.sessions.find((candidate) => candidate.session === entry.session);
      const turns = decodeRunnerTurns(entry.turns);
      const matches =
        hello !== undefined &&
        turns !== null &&
        runner?.runs(entry.provider) &&
        session?.provider === entry.provider &&
        session.running &&
        session.turns.every((each) => each.replayable) &&
        entry.threads.every(
          (thread) =>
            (database.readConversationRuntime(thread.agentId, thread.publicThreadId).activeTurnId ?? null) ===
            thread.turnId,
        );
      // The older runner first: its client drains, and the next one takes the other session.
      return matches ? [{ entry, session, turns, epoch: hello.epoch, order: found.indexOf(hello) }] : [];
    });
    kept.sort((a, b) => a.order - b.order);
    if (stored !== undefined && kept.length < (record?.sessions.length ?? 1))
      logger.warn("The turns of the runner cannot be adopted.");
    if (!runner || !record || kept.length === 0) {
      if (runner) yield* runner.discard();
      return [];
    }
    // Two CLIs must never run one chat, so each other runner and session ends now.
    yield* runner.discard(new Set(kept.map((each) => each.epoch)));
    const taken = new Set(kept.map((each) => each.entry.session));
    for (const other of runner.found().flatMap((hello) => hello.sessions))
      if (!taken.has(other.session)) yield* runner.stopSession(other.session);
    for (const [call, answer] of record.answers) this.#answers.set(call, answer);
    this.#waiting = new Set(kept.flatMap(({ entry }) => entry.waiting.map((id) => `${entry.session}:${id}`)));
    for (const { entry, session, turns, epoch } of kept) {
      const turnIds = new Set(entry.threads.flatMap((thread) => (thread.turnId === null ? [] : [thread.turnId])));
      this.#pending.set(entry.session, turnIds);
      runner.adopt({
        provider: entry.provider,
        session: entry.session,
        epoch,
        openThreads: entry.threads.map((thread) => thread.externalThreadId),
        seq: entry.seq,
        background: session.background,
        unknownTurns: session.turns.filter((each) => !each.completed && !turnIds.has(each.turnId)),
        attached: (client) => {
          this.#pending.delete(entry.session);
          for (const thread of entry.threads) {
            conversation.bindThread(thread.externalThreadId, thread.agentId, thread.publicThreadId);
            conversation.ensureSnapshot(thread.agentId, thread.publicThreadId);
            conversation.markThreadLoaded(thread.externalThreadId, client);
          }
          this.#options.turn.restoreRunnerTurns(turns, client);
          for (const thread of entry.threads) this.#options.adopted(thread, client);
          logger.info("Adopted the turns of the runner.", {
            provider: entry.provider,
            turns: turnIds.size,
            gapMs: Date.now() - record.at,
          });
        },
        stopped: (client) => this.#options.abandoned(turnIds, client),
      });
    }
    return kept.flatMap(({ entry }) => entry.threads);
  });

  /** When the providers started and one took no session over: its turns go the usual way. */
  readonly abandonUnused = Effect.fn("RunnerHandoff.abandonUnused")(function* (this: RunnerHandoff) {
    const { runner } = this.#options;
    if (!runner || runner.adopting().length === 0) return;
    const unused = yield* runner.abandon();
    if (unused.length === 0) return;
    logger.warn("No provider took over the turns of the runner.");
    const turnIds = new Set(unused.flatMap(({ session }) => [...(this.#pending.get(session) ?? [])]));
    for (const { session } of unused) this.#pending.delete(session);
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
    if (this.#waiting.has(call) || (tool && REPEATABLE_TOOLS.has(tool))) return null;
    return { result: pokebotsToolFailure(sourceText("error.agent.toolResultUnknown")) };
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
