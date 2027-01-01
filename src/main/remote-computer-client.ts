import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  type CallToolResult,
  CallToolResultSchema,
  type ListToolsResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import type { McpServerConfig, RemoteComputerServer, RemoteComputerSession } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  REMOTE_COMPUTER_REPLY_MAX_LENGTH,
  REMOTE_COMPUTER_STATE_INTERVAL_MS,
  REMOTE_COMPUTER_USE_ROUTES,
  type RemoteComputerCallEvent,
} from "@pokebots/contracts/team-protocol/remote-computer-use-v1";
import { createPokebotsLogger, redactText, toLogValue } from "@pokebots/logging";
import { Cause, Effect, Schema } from "effect";
import { causeHelpers } from "../backend/effect-boundary";
import {
  describeTerminalCall,
  RemoteComputerTerminal,
  TERMINAL_TOOL_NAMES,
  terminalAvailableHere,
  terminalTools,
} from "./remote-computer-terminal";
import type { RemoteWorkflowError } from "./remote-service-effects";

// The desktop end of `remote-computer-use-v1`: the agents of a joined server use Computer Use on this
// computer, when the user turned that on for that server.
//
// While the switch is on, the server is connected and this computer's own Computer Use has its
// grants, the app tells the host that the computer is available, and repeats it. Each
// `remote-computer-call` from that host runs on this computer's driver, through one MCP connection
// of Pokebots's own, and the answer goes back on the reply route. A call from a server whose switch
// is off is refused here too, so a host cannot use a computer that the user did not offer.
//
// A server whose terminal switch is also on (`remote-computer-terminal-v1`) gets two more tools, answered
// by `RemoteComputerTerminal` and not by the driver: run one shell command, and read one chunk of a
// file. They are listed and run only while that switch, the main switch and the host's capability
// are all there. A running command ends when the switch goes off, on Stop, or when the call is cancelled.
//
// What the user sees: Pokebots's own agent cursor and rim, because the calls go through the same tap
// as a local agent's, and the sessions list below, which the window shows with a Stop button.

const logger = createPokebotsLogger("remote-computer-client");

/**
 * Tools that change the driver itself or Pokebots's copy of it, not the desktop: its settings, its
 * updates, its extensions, and its recordings, which write files and replay earlier sessions. An
 * agent on another computer does not get them.
 */
const BLOCKED_TOOLS: ReadonlySet<string> = new Set([
  "set_config",
  "check_for_update",
  "install_extension",
  "install_ffmpeg",
  "start_recording",
  "stop_recording",
  "replay_trajectory",
  "set_agent_cursor_theme",
]);

/**
 * The long edge of a screenshot that the app sends, when the agent asks for none. The driver maps the
 * coordinates of a smaller picture back to the screen, so an agent clicks the same place.
 */
const DEFAULT_IMAGE_DIMENSION = 1568;
const JPEG_QUALITIES = [80, 65, 50, 35] as const;
/** A server stays in the sessions list this long after its last request. */
const SESSION_IDLE_MS = 2 * 60_000;
/**
 * A session reads as busy while a call runs and this long after the last one, so the window's
 * indicator does not blink off while the agent thinks between two steps.
 */
const SESSION_BUSY_MS = 10_000;
const SESSION_CHECK_MS = 5_000;
const CALL_TIMEOUT_MS = 2 * 60_000;
/** The reply body's limit on an HTTPS host is 1 MiB; this leaves room for the rest of the body. */
const REPLY_MAX_BYTES = 1_000_000;
/**
 * Periodic state refresh interval. Older hosts expire state after 3 * REMOTE_COMPUTER_STATE_INTERVAL_MS
 * (90 s), so 45 s gives a 2x safety margin while cutting periodic keepalives by a third.
 */
const HEARTBEAT_INTERVAL_MS = Math.floor(REMOTE_COMPUTER_STATE_INTERVAL_MS * 1.5);
/** Skip a periodic keepalive if this server was announced within this window with the same state. */
const HEARTBEAT_MIN_GAP_MS = HEARTBEAT_INTERVAL_MS - 5_000;
/** Stagger periodic keepalives across multiple servers so they do not burst on one tick. */
const HEARTBEAT_STAGGER_MS = 250;

export class RemoteComputerClientError extends Schema.TaggedError<RemoteComputerClientError>()(
  "RemoteComputerClientError",
  { cause: Schema.Defect() },
) {}

const { io: clientCall } = causeHelpers(RemoteComputerClientError);

/** The two bodies that `remote-computer-use-v1` sends: the state, and the answer to one call. */
type RemoteComputerBody =
  | { available: boolean; computerName: string }
  | { requestId: string; ok: boolean; payload: string };

export interface RemoteComputerClientOptions {
  /** The joined servers and the switch of each, from the remote server manager. */
  servers: () => readonly RemoteComputerServer[];
  /** Turns the switch of a server off, for Stop. */
  disable: (serverId: string) => Effect.Effect<void, RemoteWorkflowError>;
  send: (serverId: string, path: string, body: RemoteComputerBody) => Effect.Effect<unknown, RemoteWorkflowError>;
  /** This computer's Computer Use entry while the driver runs with its grants, or null. */
  driver: () => McpServerConfig | null;
  computerName: () => string;
  /** Answers the terminal tools. Tests give their own. */
  terminal?: RemoteComputerTerminal;
  /** A screenshot as JPEG at the same size, in base64, or null when it cannot be read. */
  toJpeg: (data: string, mimeType: string, quality: number) => string | null;
  now?: () => number;
}

interface Session {
  serverName: string;
  /** Most recent call timestamp per agent name on this server, for the activity bar. */
  readonly agentLastCallAt: Map<string, number>;
  startedAt: number;
  lastCallAt: number;
  running: number;
  /** Whether the last sessions list that the listeners got showed this session as busy. */
  shownBusy: boolean;
  readonly calls: Set<AbortController>;
  /** The calls of the terminal tools, which also end when the terminal switch goes off. */
  readonly terminalCalls: Set<AbortController>;
}

interface Connection {
  readonly key: string;
  readonly client: Client;
  readonly ready: Promise<void>;
  tools: Tool[] | null;
}

export class RemoteComputerClient {
  readonly #options: RemoteComputerClientOptions;
  readonly #now: () => number;
  readonly #terminal: RemoteComputerTerminal;
  /** The servers that were last told that this computer is available. */
  readonly #announced = new Set<string>();
  readonly #lastAnnouncedAt = new Map<string, number>();
  readonly #lastAnnouncedName = new Map<string, string>();
  readonly #staggerTimers = new Set<ReturnType<typeof setTimeout>>();
  readonly #sessions = new Map<string, Session>();
  /**
   * Servers stopped by the user whose switch may still read on until the write lands. A call from one
   * is refused at once. It leaves the set when the switch reads off.
   */
  readonly #stopped = new Set<string>();
  readonly #sessionListeners = new Set<(sessions: RemoteComputerSession[]) => void>();
  #connection: Connection | null = null;
  #heartbeat: ReturnType<typeof setInterval> | null = null;
  #sessionCheck: ReturnType<typeof setInterval> | null = null;
  #started = false;
  #disposed = false;

  constructor(options: RemoteComputerClientOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#terminal = options.terminal ?? new RemoteComputerTerminal();
  }

  start(): void {
    if (this.#started || this.#disposed) return;
    this.#started = true;
    this.reconcile();
  }

  /** The servers, the switches or the driver changed: tell each host what is true now. */
  readonly reconcile = (): void => {
    if (this.#disposed) return;
    this.#announce(false);
    // A server whose switch went off loses its session at once, and its running calls stop.
    const enabled = new Set(
      this.#options
        .servers()
        .filter((server) => server.enabled)
        .map((server) => server.serverId),
    );
    for (const serverId of [...this.#sessions.keys()]) if (!enabled.has(serverId)) this.#endSession(serverId);
    // A server whose terminal switch went off keeps its session, but its running commands end now.
    for (const [serverId, session] of this.#sessions) {
      if (this.#terminalAllowed(serverId)) continue;
      for (const controller of session.terminalCalls) controller.abort();
      session.terminalCalls.clear();
    }
    for (const serverId of [...this.#stopped]) if (!enabled.has(serverId)) this.#stopped.delete(serverId);
    if (!this.#options.driver()) this.#closeConnection();
  };

  /** Told when a server starts or stops using this computer. */
  onSessionsChanged(listener: (sessions: RemoteComputerSession[]) => void): () => void {
    this.#sessionListeners.add(listener);
    return () => this.#sessionListeners.delete(listener);
  }

  #emitSessions(): void {
    const sessions = this.sessions();
    for (const listener of this.#sessionListeners) {
      try {
        listener(sessions);
      } catch (error) {
        logger.warn("A remote computer session listener failed.", toLogValue(error));
      }
    }
  }

  /** When the oldest session started, or null while no agent on a server uses this computer. */
  activeSince(): number | null {
    let earliest: number | null = null;
    for (const session of this.#sessions.values())
      if (earliest === null || session.startedAt < earliest) earliest = session.startedAt;
    return earliest;
  }

  sessions(): RemoteComputerSession[] {
    return [...this.#sessions].map(([serverId, session]) => {
      const agentNames = [...session.agentLastCallAt.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([name]) => name);
      return {
        serverId,
        serverName: session.serverName,
        ...(agentNames.length > 0 ? { agentNames } : {}),
        startedAt: session.startedAt,
        busy: this.#busy(session),
      };
    });
  }

  #busy(session: Session): boolean {
    return session.running > 0 || this.#now() - session.lastCallAt < SESSION_BUSY_MS;
  }

  /** The user turned the switch of a stopped server on again: its calls are taken again. */
  resume(serverId: string): void {
    this.#stopped.delete(serverId);
    this.reconcile();
  }

  /** Stop: the switch of that server goes off, and its session ends now. */
  readonly stop = Effect.fn("RemoteComputerClient.stop")(function* (this: RemoteComputerClient, serverId: string) {
    this.#stopped.add(serverId);
    this.#endSession(serverId);
    yield* this.#options.disable(serverId);
    this.reconcile();
  }).bind(this);

  readonly handleCall = (serverId: string, event: RemoteComputerCallEvent): void => {
    if (this.#disposed) return;
    void Effect.runPromise(
      this.#answer(serverId, event).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => logger.warn("A remote computer answer was not sent.", toLogValue(cause))),
        ),
      ),
    );
  };

  /** Stops the client. It waits up to two seconds for the hosts to hear that the computer is gone. */
  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#started = false;
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    this.#heartbeat = null;
    for (const timer of this.#staggerTimers) clearTimeout(timer);
    this.#staggerTimers.clear();
    if (this.#sessionCheck) clearInterval(this.#sessionCheck);
    this.#sessionCheck = null;
    for (const serverId of [...this.#sessions.keys()]) this.#endSession(serverId);
    // A host that does not hear it forgets this computer when its state expires.
    const goodbyes = [...this.#announced].map((serverId) =>
      Effect.runPromise(
        this.#options
          .send(serverId, REMOTE_COMPUTER_USE_ROUTES.state, {
            available: false,
            computerName: this.#options.computerName(),
          })
          .pipe(
            Effect.timeoutOrElse({ duration: 2_000, orElse: () => Effect.void }),
            Effect.catchCause(() => Effect.void),
          ),
      ),
    );
    this.#announced.clear();
    this.#lastAnnouncedAt.clear();
    this.#lastAnnouncedName.clear();
    this.#closeConnection();
    await Promise.all(goodbyes);
  }

  /**
   * Whether `serverId` may use this computer now. Computer Use tools need the driver; the terminal
   * tools do not, so a user who allowed only commands needs no screen grants.
   */
  #allowed(serverId: string, needsDriver = true): RemoteComputerServer | null {
    if ((needsDriver && !this.#options.driver()) || this.#stopped.has(serverId)) return null;
    const server = this.#options.servers().find((candidate) => candidate.serverId === serverId);
    return server?.enabled && server.supported && server.connected ? server : null;
  }

  /** Whether `serverId` may also run commands here and copy files now. */
  #terminalAllowed(serverId: string): boolean {
    if (!terminalAvailableHere()) return false;
    const server = this.#allowed(serverId, false);
    return server?.terminalSupported === true && server.terminalEnabled;
  }

  #syncHeartbeat(hasActiveTarget: boolean): void {
    const needed = this.#started && !this.#disposed && (this.#announced.size > 0 || hasActiveTarget);
    if (needed && !this.#heartbeat) {
      this.#heartbeat = setInterval(() => this.#announce(true), HEARTBEAT_INTERVAL_MS);
      this.#heartbeat.unref?.();
    } else if (!needed && this.#heartbeat) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
  }

  #sendState(serverId: string, wanted: boolean, computerName: string): void {
    if (this.#disposed) return;
    void Effect.runPromise(
      this.#options.send(serverId, REMOTE_COMPUTER_USE_ROUTES.state, { available: wanted, computerName }).pipe(
        Effect.catch((failure) =>
          Effect.sync(() => {
            // Sent again at the next change or heartbeat.
            if (wanted) {
              this.#announced.delete(serverId);
              this.#lastAnnouncedAt.delete(serverId);
              this.#lastAnnouncedName.delete(serverId);
            }
            logger.warn("A server was not told whether this computer is available.", toLogValue(failure.cause));
          }),
        ),
      ),
    );
  }

  #announce(repeat: boolean): void {
    const computerName = this.#options.computerName();
    const driverReady = this.#options.driver() !== null;
    const now = this.#now();
    let hasActiveTarget = false;
    let staggerIndex = 0;
    for (const server of this.#options.servers()) {
      if (!server.supported || !server.connected) {
        // A host that is not connected forgets this computer by itself.
        if (!server.connected) {
          this.#announced.delete(server.serverId);
          this.#lastAnnouncedAt.delete(server.serverId);
          this.#lastAnnouncedName.delete(server.serverId);
        }
        continue;
      }
      const terminalOnly = terminalAvailableHere() && server.terminalSupported && server.terminalEnabled;
      const wanted = server.enabled && (driverReady || terminalOnly) && !this.#stopped.has(server.serverId);
      if (wanted) hasActiveTarget = true;
      const announced = this.#announced.has(server.serverId);
      if (!wanted && !announced) continue;
      const nameUnchanged = this.#lastAnnouncedName.get(server.serverId) === computerName;
      if (wanted && announced && nameUnchanged) {
        if (!repeat) continue;
        const lastSentAt = this.#lastAnnouncedAt.get(server.serverId) ?? 0;
        if (now - lastSentAt < HEARTBEAT_MIN_GAP_MS) continue;
      }
      if (wanted) {
        this.#announced.add(server.serverId);
        this.#lastAnnouncedAt.set(server.serverId, now);
        this.#lastAnnouncedName.set(server.serverId, computerName);
      } else {
        this.#announced.delete(server.serverId);
        this.#lastAnnouncedAt.delete(server.serverId);
        this.#lastAnnouncedName.delete(server.serverId);
      }
      const delayMs = repeat ? staggerIndex * HEARTBEAT_STAGGER_MS : 0;
      if (repeat) staggerIndex += 1;
      if (delayMs > 0) {
        const timer = setTimeout(() => {
          this.#staggerTimers.delete(timer);
          this.#sendState(server.serverId, wanted, computerName);
        }, delayMs);
        timer.unref?.();
        this.#staggerTimers.add(timer);
      } else {
        this.#sendState(server.serverId, wanted, computerName);
      }
    }
    this.#syncHeartbeat(hasActiveTarget);
  }

  readonly #answer = Effect.fn("RemoteComputerClient.answer")(function* (
    this: RemoteComputerClient,
    serverId: string,
    event: RemoteComputerCallEvent,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    const server = this.#allowed(serverId, false);
    const reply = (ok: boolean, payload: string) =>
      this.#options
        .send(serverId, REMOTE_COMPUTER_USE_ROUTES.reply, { requestId: event.requestId, ok, payload })
        .pipe(Effect.asVoid);
    if (!server) return yield* reply(false, "This computer does not let the agents of this server use it now.");
    const controller = new AbortController();
    const agentName = event.operation === "call-tool" ? event.agentName : undefined;
    const session = this.#begin(serverId, server.serverName, controller, agentName);
    const terminalCall = event.operation === "call-tool" && TERMINAL_TOOL_NAMES.has(event.tool);
    if (terminalCall) session.terminalCalls.add(controller);
    // Every end gets an answer, a defect included, so the agent never waits for the host's timeout.
    const outcome = yield* this.#run(serverId, event, controller.signal).pipe(
      Effect.map((value) => ({ ok: true as const, value })),
      Effect.catchCause((cause) => {
        const failure = Cause.squash(cause);
        const inner = failure instanceof RemoteComputerClientError ? failure.cause : failure;
        return Effect.succeed({
          ok: false as const,
          value: inner instanceof Error ? inner.message : "The request failed on this computer.",
        });
      }),
      Effect.ensuring(Effect.sync(() => this.#finish(session, controller))),
    );
    session.terminalCalls.delete(controller);
    // Stop ends the session: a call that was running then gets no result.
    if (controller.signal.aborted) return yield* reply(false, "The user stopped agents from using this computer.");
    if (!outcome.ok) return yield* reply(false, outcome.value.slice(0, 2_000));
    // A host can still refuse the answer (its body limit), so the agent then hears why.
    yield* reply(true, outcome.value).pipe(
      Effect.catch(() => reply(false, "The answer of this computer could not reach the server.")),
    );
  });

  /** The JSON text of the answer, small enough for the reply route. */
  readonly #run = Effect.fn("RemoteComputerClient.run")(function* (
    this: RemoteComputerClient,
    serverId: string,
    event: RemoteComputerCallEvent,
    signal: AbortSignal,
  ): Effect.fn.Return<string, RemoteComputerClientError> {
    if (event.operation === "call-tool" && TERMINAL_TOOL_NAMES.has(event.tool))
      return yield* this.#runTerminal(serverId, event, signal);
    if (event.operation === "list-tools" && !this.#options.driver() && this.#terminalAllowed(serverId)) {
      // No Computer Use grants here: the agent still gets the terminal tools.
      const result: ListToolsResult = { tools: terminalTools() };
      return JSON.stringify(result);
    }
    const connection = yield* this.#connect();
    const options = { signal, timeout: CALL_TIMEOUT_MS };
    if (event.operation === "list-tools") {
      const driverTools = yield* this.#tools(connection, signal);
      const tools = this.#terminalAllowed(serverId) ? [...driverTools, ...terminalTools()] : driverTools;
      const result: ListToolsResult = { tools };
      return JSON.stringify(result);
    }
    if (BLOCKED_TOOLS.has(event.tool))
      return yield* new RemoteComputerClientError({
        cause: new Error(`The tool "${event.tool}" is not available to agents on another computer.`),
      });
    let input: unknown;
    try {
      input = JSON.parse(event.arguments);
    } catch {
      return yield* new RemoteComputerClientError({ cause: new Error("The tool arguments are not JSON.") });
    }
    if (!isDynamicRecord(input))
      return yield* new RemoteComputerClientError({ cause: new Error("The tool arguments are not an object.") });
    const tools = yield* this.#tools(connection, signal);
    const tool = tools.find((candidate) => candidate.name === event.tool);
    if (!tool)
      return yield* new RemoteComputerClientError({ cause: new Error(`This computer has no tool "${event.tool}".`) });
    const properties = isDynamicRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
    // A screenshot comes at a size the reply carries, unless the agent named a size.
    const smaller =
      "max_image_dimension" in properties &&
      (input.max_image_dimension === undefined || input.max_image_dimension === 0);
    const args: DynamicRecord = smaller ? { ...input, max_image_dimension: DEFAULT_IMAGE_DIMENSION } : { ...input };
    const raw = yield* clientCall(() =>
      connection.client.callTool({ name: event.tool, arguments: args }, undefined, options),
    ).pipe(Effect.tapError(() => Effect.sync(() => this.#dropIfClosed(connection))));
    const parsed = CallToolResultSchema.safeParse(raw);
    if (!parsed.success)
      return yield* new RemoteComputerClientError({
        cause: new Error("Computer Use sent a result that is not valid."),
      });
    const result = parsed.data;
    return yield* this.#fit(result);
  });

  /** One terminal tool, only while the terminal switch of that server is on. */
  readonly #runTerminal = Effect.fn("RemoteComputerClient.runTerminal")(function* (
    this: RemoteComputerClient,
    serverId: string,
    event: Extract<RemoteComputerCallEvent, { operation: "call-tool" }>,
    signal: AbortSignal,
  ): Effect.fn.Return<string, RemoteComputerClientError> {
    if (!this.#terminalAllowed(serverId))
      return yield* new RemoteComputerClientError({
        cause: new Error("This computer does not let the agents of this server run commands or copy files."),
      });
    let input: unknown;
    try {
      input = JSON.parse(event.arguments);
    } catch {
      return yield* new RemoteComputerClientError({ cause: new Error("The tool arguments are not JSON.") });
    }
    if (!isDynamicRecord(input))
      return yield* new RemoteComputerClientError({ cause: new Error("The tool arguments are not an object.") });
    logger.info("An agent on a joined server uses the terminal of this computer.", {
      tool: event.tool,
      request: describeTerminalCall(event.tool, input, redactText),
    });
    const result = yield* clientCall(() => this.#terminal.call(event.tool, input, signal));
    return yield* this.#fit(result);
  });

  /** The tool list without the blocked tools, read once for each connection. */
  #tools(connection: Connection, signal: AbortSignal): Effect.Effect<Tool[], RemoteComputerClientError> {
    if (connection.tools) return Effect.succeed(connection.tools);
    return clientCall(() => connection.client.listTools(undefined, { signal, timeout: CALL_TIMEOUT_MS })).pipe(
      Effect.map((result) => {
        // A driver tool never takes the name of a terminal tool, so a name has one owner.
        const tools = result.tools.filter(
          (tool) => !BLOCKED_TOOLS.has(tool.name) && !TERMINAL_TOOL_NAMES.has(tool.name),
        );
        connection.tools = tools;
        return tools;
      }),
      Effect.tapError(() => Effect.sync(() => this.#dropIfClosed(connection))),
    );
  }

  /**
   * The answer as JSON, under the reply limit. A screenshot that is too large is sent again as JPEG at
   * the same size, so its coordinates stay true; a lower quality follows until it fits.
   */
  #fit(result: CallToolResult): Effect.Effect<string, RemoteComputerClientError> {
    return Effect.suspend(() => {
      let text = JSON.stringify(result);
      if (fitsReply(text)) return Effect.succeed(text);
      const images = result.content.filter(
        (item): item is Extract<CallToolResult["content"][number], { type: "image" }> => item.type === "image",
      );
      if (images.length === 0)
        return Effect.fail(
          new RemoteComputerClientError({ cause: new Error("The answer is too large to send to the server.") }),
        );
      const originals = images.map((image) => ({ data: image.data, mimeType: image.mimeType }));
      for (const quality of JPEG_QUALITIES) {
        images.forEach((image, index) => {
          const original = originals[index];
          if (!original) return;
          let jpeg: string | null = null;
          try {
            jpeg = this.#options.toJpeg(original.data, original.mimeType, quality);
          } catch {
            jpeg = null;
          }
          if (jpeg) {
            image.data = jpeg;
            image.mimeType = "image/jpeg";
          }
        });
        text = JSON.stringify(result);
        if (fitsReply(text)) return Effect.succeed(text);
      }
      return Effect.fail(
        new RemoteComputerClientError({
          cause: new Error(
            "The screenshot is too large to send to the server. Ask again with a smaller max_image_dimension.",
          ),
        }),
      );
    });
  }

  #connect(): Effect.Effect<Connection, RemoteComputerClientError> {
    return Effect.suspend(() => {
      const config = this.#options.driver();
      if (!config)
        return Effect.fail(
          new RemoteComputerClientError({ cause: new Error("Computer Use is not ready on this computer.") }),
        );
      const key = JSON.stringify([config.command, config.args, config.env]);
      if (this.#connection?.key !== key) {
        this.#closeConnection();
        const client = new Client({ name: "openbot-remote-computer", version: "1" }, { capabilities: {} });
        const passthrough = Object.fromEntries(
          config.envPassthrough.flatMap((name) => {
            const value = process.env[name];
            return value === undefined ? [] : [[name, value]];
          }),
        );
        const transport = new StdioClientTransport({
          command: config.command,
          args: config.args,
          env: {
            ...getDefaultEnvironment(),
            ...passthrough,
            ...Object.fromEntries(config.env.map((pair) => [pair.key, pair.value])),
          },
          stderr: "ignore",
        });
        const connection: Connection = { key, client, ready: client.connect(transport), tools: null };
        client.onclose = () => {
          if (this.#connection === connection) this.#connection = null;
        };
        this.#connection = connection;
      }
      const connection = this.#connection;
      if (!connection)
        return Effect.fail(
          new RemoteComputerClientError({ cause: new Error("Computer Use closed on this computer.") }),
        );
      return clientCall(() => connection.ready).pipe(
        Effect.as(connection),
        Effect.tapError(() => Effect.sync(() => this.#dropIfClosed(connection, true))),
      );
    });
  }

  #dropIfClosed(connection: Connection, always = false): void {
    if (this.#connection !== connection) return;
    if (!always && connection.client.transport) return;
    this.#closeConnection();
  }

  #closeConnection(): void {
    const connection = this.#connection;
    this.#connection = null;
    if (connection) void connection.client.close().catch(() => undefined);
  }

  #begin(serverId: string, serverName: string, controller: AbortController, agentName?: string): Session {
    const now = this.#now();
    let session = this.#sessions.get(serverId);
    const started = !session;
    if (!session) {
      session = {
        serverName,
        agentLastCallAt: new Map(),
        startedAt: now,
        lastCallAt: now,
        running: 0,
        shownBusy: true,
        calls: new Set(),
        terminalCalls: new Set(),
      };
      this.#sessions.set(serverId, session);
    }
    session.serverName = serverName;
    session.lastCallAt = now;
    session.running += 1;
    session.calls.add(controller);
    let agentsChanged = false;
    const trimmedAgent = agentName?.trim();
    if (trimmedAgent) {
      if (!session.agentLastCallAt.has(trimmedAgent)) agentsChanged = true;
      session.agentLastCallAt.set(trimmedAgent, now);
    }
    if (started) {
      this.#startSessionCheck();
      this.#emitSessions();
    } else if (!session.shownBusy || agentsChanged) {
      session.shownBusy = true;
      this.#emitSessions();
    }
    return session;
  }

  #finish(session: Session, controller: AbortController): void {
    session.calls.delete(controller);
    session.running = Math.max(0, session.running - 1);
    session.lastCallAt = this.#now();
  }

  #endSession(serverId: string): void {
    const session = this.#sessions.get(serverId);
    if (!session) return;
    this.#sessions.delete(serverId);
    for (const controller of session.calls) controller.abort();
    session.calls.clear();
    session.terminalCalls.clear();
    this.#emitSessions();
  }

  #startSessionCheck(): void {
    if (this.#sessionCheck) return;
    this.#sessionCheck = setInterval(() => {
      const cutoff = this.#now() - SESSION_IDLE_MS;
      for (const [serverId, session] of [...this.#sessions])
        if (session.running === 0 && session.lastCallAt < cutoff) this.#endSession(serverId);
      // A session that went quiet or dropped an idle agent tells the window once.
      let changed = false;
      for (const session of this.#sessions.values()) {
        for (const [name, seenAt] of [...session.agentLastCallAt]) {
          if (seenAt < cutoff) {
            session.agentLastCallAt.delete(name);
            changed = true;
          }
        }
        const busy = this.#busy(session);
        if (busy !== session.shownBusy) {
          session.shownBusy = busy;
          changed = true;
        }
      }
      if (changed) this.#emitSessions();
      if (this.#sessions.size === 0 && this.#sessionCheck) {
        clearInterval(this.#sessionCheck);
        this.#sessionCheck = null;
      }
    }, SESSION_CHECK_MS);
    this.#sessionCheck.unref?.();
  }
}

/**
 * Whether an answer fits the reply route: the wire limit counts UTF-16 units, and an HTTPS host reads
 * at most 1 MiB of UTF-8 for the whole body, where the answer is escaped once more as a string.
 */
function fitsReply(text: string): boolean {
  return text.length <= REMOTE_COMPUTER_REPLY_MAX_LENGTH && Buffer.byteLength(JSON.stringify(text)) <= REPLY_MAX_BYTES;
}
