import { EventEmitter } from "node:events";
import { join } from "node:path";
import type { RemoteDesktopIceServer } from "@pokebots/contracts/ipc";
import type { RemoteMemberRole } from "@pokebots/contracts/signal-protocol/ticket";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger } from "@pokebots/logging";
import { Deferred, Effect, Exit, Fiber, Scope } from "effect";
import { app, type BrowserWindow } from "electron";
import { applyDevicePeerNotice, type DevicePeerCloseReason } from "./device-peer-log";
import { RemoteWorkflowError, remoteCall, remoteDecode } from "./remote-service-effects";
import { openTeamBridgeProcess, type TeamBridgeProcess, type TeamBridgeProcessOptions } from "./team-bridge-process";
import type { TeamBridgeCommand, TeamBridgeRequest, TeamBridgeStats } from "./team-bridge-protocol";
import {
  type BridgeMessage,
  parseBridgeMessage,
  type TeamWebRtcChannel,
  type TeamWebRtcIceCandidate,
} from "./team-webrtc-bridge-message";
import { createTeamWebRtcPort, createTeamWebRtcWindow, loadTeamWebRtcPage } from "./team-webrtc-window";

export { parseBridgeMessage, type TeamWebRtcChannel, type TeamWebRtcIceCandidate };

interface TeamWebRtcBridgeEvents {
  accountProfileChanged: [peerId: string];
  accountServersChanged: [peerId: string];
  signalReady: [peerId: string];
  /** The Signal socket of a peer opened. Only the connection trace reads it. */
  signalOpen: [peerId: string];
  /** Signal holds a client attempt with `waitForHost` until the offline host connects. */
  hostWaiting: [peerId: string];
  /** A host's own Signal socket closed. `terminal`: the peer does not connect it again. */
  signalClosed: [peerId: string, code: string, terminal: boolean];
  incoming: [
    peerId: string,
    connection: {
      hostId: string;
      connectionId: string;
      sessionId: string;
      userId: string;
      membershipId: string;
      role: RemoteMemberRole;
      sessionExpiresAt: number;
    },
  ];
  connected: [peerId: string, binding?: { localFingerprint: string; remoteFingerprint: string }];
  disconnected: [peerId: string, reason?: DevicePeerCloseReason];
  /** The network of this computer came back. */
  networkReturned: [];
  /**
   * A host child peer stopped getting ICE consent answers, as when iOS suspends the phone app, or a
   * client peer lost its network. The peer stays open: it can come back on the same connection.
   * `pathRestored` follows when it does, and `disconnected` when it does not.
   */
  pathLost: [peerId: string];
  pathRestored: [peerId: string];
  data: [peerId: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer];
  /** The optional `rpc-bulk-v1` channel of a peer opened. It is not part of `connected`. */
  rpcBulkOpen: [peerId: string];
  /** The optional `rpc-bulk-v1` channel of a peer closed. The connection can still be up. */
  rpcBulkClosed: [peerId: string];
  /** The optional `browser-egress-v1` channel of a peer opened. It is not part of `connected`. */
  egressOpen: [peerId: string];
  /** The egress channel of a peer closed. The connection can still be up. */
  egressClosed: [peerId: string];
  /** A frame on the egress channel: control as a string, data as binary. */
  egressData: [peerId: string, data: string | ArrayBuffer];
  path: [peerId: string, path: "p2p" | "relay", iceCandidate?: TeamWebRtcIceCandidate];
  error: [peerId: string, code: string, message: string, terminal?: boolean];
  iceServers: [peerId: string, servers: RemoteDesktopIceServer[]];
}

interface TeamWebRtcBridgeOptions {
  developmentUrl?: string | null | undefined;
  preloadPath?: string;
  iceTransportPolicy?: "all" | "relay";
  /**
   * Set: the peer connections live in a bridge process, not in a window of this one. Not set: the
   * `POKEBOTS_TEAM_BRIDGE` switch decides.
   */
  process?: Pick<TeamBridgeProcessOptions, "directory" | "appArguments" | "rendererRoot"> | null;
}

/** The process options when `POKEBOTS_TEAM_BRIDGE=process` on Linux, which the server hosts run. */
function processFromEnvironment(): TeamWebRtcBridgeOptions["process"] {
  if (process.env.POKEBOTS_TEAM_BRIDGE !== "process" || process.platform !== "linux") return null;
  return {
    directory: join(app.getPath("userData"), "team-bridge"),
    appArguments: process.defaultApp ? [app.getAppPath()] : [],
    rendererRoot: join(__dirname, "../renderer"),
  };
}

/** Where the commands go: the port of the window in this process, or the bridge process. */
interface BridgeLink {
  post(command: TeamBridgeCommand): void;
  close(): void;
  readonly process?: TeamBridgeProcess;
}

/** A bridge process that ends this often in this time is not started again: a window takes its place. */
const PROCESS_FAILURE_LIMIT = 3;
const PROCESS_FAILURE_WINDOW_MS = 10 * 60_000;

const COMMAND_TIMEOUT_MS = 15_000;
const SEND_COMMAND_TIMEOUT_MS = 75_000;

const logger = createPokebotsLogger("team-webrtc-bridge");

export class TeamWebRtcBridge extends EventEmitter<TeamWebRtcBridgeEvents> {
  readonly #options: TeamWebRtcBridgeOptions;
  readonly #pending = new Map<string, Deferred.Deferred<void, RemoteWorkflowError>>();
  #window: BrowserWindow | null = null;
  #link: BridgeLink | null = null;
  /** When a bridge process did not start or ended. */
  #processFailures: number[] = [];
  #ready: Fiber.Fiber<void, RemoteWorkflowError> | null = null;
  #scope = Scope.makeUnsafe();
  #stopping: Deferred.Deferred<void, RemoteWorkflowError> | null = null;
  readonly #iceServers = new Map<string, RemoteDesktopIceServer[]>();
  /** The peers that a `connect` opened and no `disconnect` closed. They end with the bridge window. */
  readonly #peers = new Set<string>();
  /**
   * A window whose renderer stopped. It stays until the next bridge window exists: outside macOS,
   * the close of the last window quits the app, and on a server the bridge can be the only window.
   */
  #lostWindow: BrowserWindow | null = null;
  #nextCommandId = 0;

  constructor(options: TeamWebRtcBridgeOptions = {}) {
    super();
    this.#options = options;
  }

  readonly start = Effect.fn("TeamWebRtcBridge.start")(function* (this: TeamWebRtcBridge) {
    if (this.#stopping) yield* Deferred.await(this.#stopping);
    if (this.#ready) return yield* Fiber.join(this.#ready);
    const ready = yield* Effect.forkIn(this.#start(), this.#scope, { startImmediately: false });
    this.#ready = ready;
    ready.addObserver((exit) => {
      if (Exit.isFailure(exit) && this.#ready === ready) {
        this.#reset(sourceText("error.remote.bridgeStartFailed"));
        this.#ready = null;
      }
    });
    yield* Fiber.join(ready);
  }).bind(this);

  readonly connect = Effect.fn("TeamWebRtcBridge.connect")(function* (
    this: TeamWebRtcBridge,
    input: {
      peerId: string;
      signalUrl: string;
      token: string;
      peer: "host" | "client";
      privateNetwork?: boolean;
      waitForHost?: boolean;
    },
  ) {
    yield* this.start();
    this.#peers.add(input.peerId);
    yield* this.#command({ type: "connect", ...input, iceTransportPolicy: this.#options.iceTransportPolicy ?? "all" });
  }).bind(this);

  /**
   * Turns the private network route on or off for a connected host. When it turns on, the bridge
   * closes every device connection, and each device connects again over a private network only.
   */
  readonly setPrivateNetwork = Effect.fn("TeamWebRtcBridge.setPrivateNetwork")(function* (
    this: TeamWebRtcBridge,
    peerId: string,
    privateNetwork: boolean,
  ) {
    if (this.#link) yield* this.#command({ type: "set-private-network", peerId, privateNetwork });
  }).bind(this);

  /**
   * Opens the Signal socket of a client peer before its ticket exists. The next `connect` of that
   * peer sends its hello on this socket when it names the same address. The socket closes if no
   * `connect` takes it soon. It carries nothing before the hello.
   */
  readonly prepareSignal = Effect.fn("TeamWebRtcBridge.prepareSignal")(function* (
    this: TeamWebRtcBridge,
    peerId: string,
    signalUrl: string,
  ) {
    yield* this.start();
    yield* this.#command({ type: "prepare-signal", peerId, signalUrl });
  }).bind(this);

  readonly disconnect = Effect.fn("TeamWebRtcBridge.disconnect")(function* (this: TeamWebRtcBridge, peerId: string) {
    this.#peers.delete(peerId);
    if (this.#link) yield* this.#command({ type: "disconnect", peerId });
  }).bind(this);

  readonly disconnectPeer = Effect.fn("TeamWebRtcBridge.disconnectPeer")(function* (
    this: TeamWebRtcBridge,
    peerId: string,
  ) {
    if (this.#link) yield* this.#command({ type: "disconnect-peer", peerId });
  }).bind(this);

  readonly send = Effect.fn("TeamWebRtcBridge.send")(function* (
    this: TeamWebRtcBridge,
    peerId: string,
    channel: TeamWebRtcChannel,
    data: string | ArrayBuffer,
  ) {
    if (!this.#link || this.#stopping) yield* this.start();
    yield* this.#command({ type: "send", peerId, channel, data });
  }).bind(this);

  /** A client opens the egress channel on its connection to a host. */
  readonly openEgress = Effect.fn("TeamWebRtcBridge.openEgress")(function* (this: TeamWebRtcBridge, peerId: string) {
    yield* this.#command({ type: "open-egress", peerId });
  }).bind(this);

  /** Closes the egress channel of a peer. The connection stays up. */
  readonly closeEgress = Effect.fn("TeamWebRtcBridge.closeEgress")(function* (this: TeamWebRtcBridge, peerId: string) {
    if (this.#link) yield* this.#command({ type: "close-egress", peerId });
  }).bind(this);

  /** Sends one egress frame. Frames go out in the order of the calls. */
  readonly sendEgress = Effect.fn("TeamWebRtcBridge.sendEgress")(function* (
    this: TeamWebRtcBridge,
    peerId: string,
    data: string | ArrayBuffer,
  ) {
    yield* this.#command({ type: "send-egress", peerId, data });
  }).bind(this);

  readonly restartIce = Effect.fn("TeamWebRtcBridge.restartIce")(function* (this: TeamWebRtcBridge, peerId: string) {
    yield* this.#command({ type: "restart-ice", peerId });
  }).bind(this);

  /**
   * Opens a new Signal socket for each host peer. Signal closes a socket that does not answer its
   * pings for 120 seconds, so after a sleep the old socket is gone, but its close did not reach this
   * computer. The host sends nothing on it for 45 minutes, and no device can reach it until then.
   */
  readonly renewHostSignal = Effect.fn("TeamWebRtcBridge.renewHostSignal")(function* (this: TeamWebRtcBridge) {
    if (this.#link) yield* this.#command({ type: "renew-host-signal", peerId: "all" });
  }).bind(this);

  getIceServers(peerId: string): RemoteDesktopIceServer[] {
    return structuredClone(this.#iceServers.get(peerId) ?? []);
  }

  readonly stop = Effect.fn("TeamWebRtcBridge.stop")(function* (this: TeamWebRtcBridge) {
    if (this.#stopping) return yield* Deferred.await(this.#stopping);
    const stopping = Deferred.makeUnsafe<void, RemoteWorkflowError>();
    this.#stopping = stopping;
    yield* Effect.gen({ self: this }, function* () {
      if (this.#link) yield* this.#command({ type: "close", peerId: "all" }).pipe(Effect.ignore);
      this.#ready = null;
      yield* Scope.close(this.#scope, Exit.void);
      yield* remoteDecode(() => this.#reset(sourceText("error.remote.bridgeStopped")));
      this.#scope = Scope.makeUnsafe();
    }).pipe(
      Effect.onExit((exit) =>
        Effect.gen({ self: this }, function* () {
          yield* Deferred.done(stopping, exit);
          if (this.#stopping === stopping) this.#stopping = null;
        }),
      ),
    );
  }, Effect.uninterruptible).bind(this);

  /** The memory and queue of the bridge process, or null while the window of this process holds the peers. */
  processStats(): Promise<(TeamBridgeStats & { pid: number }) | null> {
    const child = this.#link?.process;
    return child ? child.stats().then((stats) => ({ ...stats, pid: child.pid })) : Promise.resolve(null);
  }

  #reset(message: string): void {
    // Before the close: the close of the link and the end of the window must not count as a loss.
    const link = this.#link;
    this.#link = null;
    link?.close();
    this.#window?.destroy();
    this.#window = null;
    this.#lostWindow?.destroy();
    this.#lostWindow = null;
    this.#iceServers.clear();
    this.#peers.clear();
    for (const pending of this.#pending.values()) {
      Deferred.doneUnsafe(pending, Effect.fail(new RemoteWorkflowError({ cause: new Error(message) })));
    }
    this.#pending.clear();
  }

  /**
   * A crashed or killed bridge answers no command. Without this, each command waited for its timeout,
   * the joined servers stopped answering until a restart, and the quit hit its deadline (#12547). The
   * peers end with the bridge: their owners connect again, which starts a new one.
   */
  #lose(reason: string): void {
    logger.warn(`The Team WebRTC bridge stopped (${reason}). The next connection starts it again.`);
    const peers = [...this.#peers];
    const window = this.#window;
    this.#ready = null;
    this.#window = null;
    this.#reset(sourceText("error.remote.bridgeStopped"));
    this.#lostWindow = window;
    if (!this.#stopping) for (const peerId of peers) this.emit("disconnected", peerId);
  }

  #receive(raw: unknown, ready: Deferred.Deferred<void, RemoteWorkflowError> | null): void {
    const message = parseBridgeMessage(raw);
    this.#handleMessage(message);
    if (message.type === "bridge-ready" && ready) Deferred.doneUnsafe(ready, Effect.void);
  }

  #processAllowed(): boolean {
    const since = Date.now() - PROCESS_FAILURE_WINDOW_MS;
    this.#processFailures = this.#processFailures.filter((at) => at > since);
    return this.#processFailures.length < PROCESS_FAILURE_LIMIT;
  }

  readonly #start = Effect.fn("TeamWebRtcBridge.load")(function* (this: TeamWebRtcBridge) {
    const options = this.#options.process === undefined ? processFromEnvironment() : this.#options.process;
    if (options && this.#processAllowed()) {
      const started = yield* Effect.exit(this.#startProcess(options));
      if (Exit.isSuccess(started)) return;
      if (Exit.hasInterrupts(started)) return yield* Effect.interrupt;
      this.#processFailures.push(Date.now());
      logger.warn("The Team WebRTC bridge process did not start. A window of this process takes its place.");
    }
    yield* this.#startWindow();
  });

  readonly #startProcess = Effect.fn("TeamWebRtcBridge.loadProcess")(function* (
    this: TeamWebRtcBridge,
    options: NonNullable<TeamWebRtcBridgeOptions["process"]>,
  ) {
    let child: TeamBridgeProcess | null = null;
    // `bridge-ready` can arrive before the process is returned.
    const ready = Deferred.makeUnsafe<void, RemoteWorkflowError>();
    let attached = true;
    const opened = yield* remoteCall((signal) =>
      openTeamBridgeProcess(
        {
          ...options,
          preloadPath: this.#options.preloadPath ?? join(__dirname, "../preload/teamWebrtc.cjs"),
          developmentUrl: this.#options.developmentUrl ?? null,
        },
        {
          onMessage: (raw) => {
            if (attached) this.#receive(raw, ready);
          },
          onLost: (reason) => {
            attached = false;
            Deferred.doneUnsafe(
              ready,
              Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.bridgeStopped")) })),
            );
            if (this.#link?.process !== child) return;
            this.#processFailures.push(Date.now());
            this.#lose(reason);
          },
        },
        signal,
      ),
    );
    child = opened;
    this.#link = { post: opened.post, close: opened.close, process: opened };
    yield* Deferred.await(ready).pipe(
      Effect.timeoutOrElse({
        duration: 10_000,
        orElse: () =>
          Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.bridgeDidNotStart")) })),
      }),
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (Exit.isSuccess(exit)) return;
          attached = false;
          if (this.#link?.process === opened) this.#link = null;
          opened.close();
        }),
      ),
    );
  });

  readonly #startWindow = Effect.fn("TeamWebRtcBridge.loadWindow")(function* (this: TeamWebRtcBridge) {
    const window = yield* remoteDecode(() =>
      createTeamWebRtcWindow(this.#options.preloadPath ?? join(__dirname, "../preload/teamWebrtc.cjs")),
    );
    this.#window = window;
    this.#lostWindow?.destroy();
    this.#lostWindow = null;
    yield* remoteCall(() => loadTeamWebRtcPage(window, this.#options.developmentUrl));
    const { port, give } = yield* remoteDecode(() => createTeamWebRtcPort());
    const link: BridgeLink = { post: (command) => port.postMessage(command), close: () => port.close() };
    this.#link = link;
    const ready = Deferred.makeUnsafe<void, RemoteWorkflowError>();
    const listener = (event: { data: unknown }) => this.#receive(event.data, ready);
    const lost = (reason: string) => {
      if (this.#link !== link) return;
      this.#lose(reason);
      // A start that waits for this window ends now, not at its timeout.
      Deferred.doneUnsafe(
        ready,
        Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.bridgeStopped")) })),
      );
    };
    yield* remoteDecode(() => {
      port.on("message", listener);
      port.on("close", () => lost("port closed"));
      window.webContents.on("render-process-gone", (_event, details) => lost(details.reason));
      port.start();
    });
    yield* Effect.gen(function* () {
      yield* remoteDecode(() => give(window));
      yield* Deferred.await(ready).pipe(
        Effect.timeoutOrElse({
          duration: 10_000,
          orElse: () =>
            Effect.fail(new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.bridgeDidNotStart")) })),
        }),
      );
    }).pipe(
      Effect.onExit((exit) =>
        Exit.isFailure(exit) ? remoteDecode(() => port.off("message", listener)).pipe(Effect.orDie) : Effect.void,
      ),
    );
  });

  readonly #command = Effect.fn("TeamWebRtcBridge.command")(function* (
    this: TeamWebRtcBridge,
    command: TeamBridgeRequest,
  ) {
    const link = this.#link;
    if (!link) return yield* new RemoteWorkflowError({ cause: new Error(sourceText("error.remote.bridgeNotReady")) });
    const commandId = String(++this.#nextCommandId);
    yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        const pending = Deferred.makeUnsafe<void, RemoteWorkflowError>();
        this.#pending.set(commandId, pending);
        return pending;
      }),
      (pending) =>
        Effect.gen(function* () {
          yield* remoteDecode(() => link.post({ ...command, commandId }));
          yield* Deferred.await(pending).pipe(
            Effect.timeoutOrElse({
              duration:
                command.type === "send" || command.type === "send-egress"
                  ? SEND_COMMAND_TIMEOUT_MS
                  : COMMAND_TIMEOUT_MS,
              orElse: () =>
                Effect.fail(
                  new RemoteWorkflowError({
                    cause: new Error(sourceText("error.remote.bridgeCommandTimeout", { command: command.type })),
                  }),
                ),
            }),
          );
        }),
      () =>
        Effect.sync(() => {
          this.#pending.delete(commandId);
        }),
    );
  });

  #handleMessage(message: BridgeMessage): void {
    if ((message.type === "command-complete" || message.type === "command-error") && message.commandId) {
      const pending = this.#pending.get(message.commandId);
      if (!pending) return;
      this.#pending.delete(message.commandId);
      Deferred.doneUnsafe(
        pending,
        message.type === "command-complete"
          ? Effect.void
          : Effect.fail(
              new RemoteWorkflowError({
                cause: new Error(message.message ?? sourceText("error.remote.bridgeCommandFailed")),
              }),
            ),
      );
      return;
    }
    if (message.type === "network-online") this.emit("networkReturned");
    if (!message.peerId) return;
    if (
      message.type === "incoming-peer" &&
      message.hostId &&
      message.connectionId &&
      message.sessionId &&
      message.userId &&
      message.membershipId &&
      message.role &&
      message.sessionExpiresAt
    ) {
      this.emit("incoming", message.peerId, {
        hostId: message.hostId,
        connectionId: message.connectionId,
        sessionId: message.sessionId,
        userId: message.userId,
        membershipId: message.membershipId,
        role: message.role,
        sessionExpiresAt: message.sessionExpiresAt,
      });
    } else if (message.type === "account-profile-changed") this.emit("accountProfileChanged", message.peerId);
    else if (message.type === "account-servers-changed") this.emit("accountServersChanged", message.peerId);
    else if (message.type === "signal-ready") this.emit("signalReady", message.peerId);
    else if (message.type === "signal-open") this.emit("signalOpen", message.peerId);
    else if (message.type === "host-waiting") this.emit("hostWaiting", message.peerId);
    else if (message.type === "signal-closed" && message.code)
      this.emit("signalClosed", message.peerId, message.code, message.terminal === true);
    else if (message.type === "peer-connected" && message.localFingerprint && message.remoteFingerprint)
      this.emit("connected", message.peerId, {
        localFingerprint: message.localFingerprint,
        remoteFingerprint: message.remoteFingerprint,
      });
    else if (message.type === "peer-disconnected") this.emit("disconnected", message.peerId, message.reason);
    else if (message.type === "peer-path-lost") this.emit("pathLost", message.peerId);
    else if (message.type === "peer-path-restored") this.emit("pathRestored", message.peerId);
    else if (message.type === "ice-path" && message.path)
      this.emit("path", message.peerId, message.path, message.iceCandidate);
    else if (message.type === "ice-servers" && message.iceServers) {
      this.#iceServers.set(message.peerId, message.iceServers);
      this.emit("iceServers", message.peerId, structuredClone(message.iceServers));
    } else if (message.type === "data" && message.channel && message.data !== undefined)
      this.emit("data", message.peerId, message.channel, message.data);
    else if (message.type === "rpc-bulk-open") this.emit("rpcBulkOpen", message.peerId);
    else if (message.type === "rpc-bulk-closed") this.emit("rpcBulkClosed", message.peerId);
    else if (message.type === "egress-open") this.emit("egressOpen", message.peerId);
    else if (message.type === "egress-closed") this.emit("egressClosed", message.peerId);
    else if (message.type === "egress-data" && message.data !== undefined)
      this.emit("egressData", message.peerId, message.data);
    else if (message.type === "device-peer" && message.deviceEvent)
      applyDevicePeerNotice({
        peerId: message.peerId,
        deviceEvent: message.deviceEvent,
        ...(message.reason ? { reason: message.reason } : {}),
        ...(message.stage ? { stage: message.stage } : {}),
        ...(message.durationMs === undefined ? {} : { durationMs: message.durationMs }),
        ...(message.msSinceOffer === undefined ? {} : { msSinceOffer: message.msSinceOffer }),
        ...(message.iceRestarts === undefined ? {} : { iceRestarts: message.iceRestarts }),
        ...(message.iceState ? { iceState: message.iceState } : {}),
        ...(message.connectionState ? { connectionState: message.connectionState } : {}),
        ...(message.localCandidate ? { localCandidate: message.localCandidate } : {}),
        ...(message.remoteCandidate ? { remoteCandidate: message.remoteCandidate } : {}),
        ...(message.trigger ? { trigger: message.trigger } : {}),
        ...(message.client ? { client: message.client } : {}),
      });
    else if (message.type === "peer-error")
      this.emit(
        "error",
        message.peerId,
        message.code ?? "webrtc_error",
        message.message ?? sourceText("error.remote.webRtcFailed"),
        message.terminal === true,
      );
  }
}
