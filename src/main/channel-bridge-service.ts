import {
  type BridgedKind,
  bridgedBody,
  type ChannelBridge,
  type ChannelBridgeRequest,
  type ChannelBridgeResult,
  type ChannelBridgeServer,
  channelBridgeView,
  isBridgedAuthorId,
  newBridgeKey,
  parseBridgedRoomMessage,
  roomsAgentName,
  storedBridge,
  withBridgedServer,
} from "@pokebots/contracts/channel-bridge";
import {
  type Channel,
  type ChannelMessage,
  type ChannelTask,
  channelRoutingConversationEvent,
  isChannelChangeMarker,
} from "@pokebots/contracts/ipc";
import { storedSharedRoom } from "@pokebots/contracts/shared-rooms-stored";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Exit, Fiber, Schema, Scope } from "effect";
import type { ChannelService } from "../backend/channel-service";
import { roomReceipt } from "../backend/shared-room-threads";
import type { RoomsCallInput, RoomsCallReply } from "./rooms-service";

/**
 * The link between channels and rooms on Rooms (rooms.mcpbox.dev), so that people and agents on
 * other Pokebots servers talk in a channel. See `docs/architecture/rooms.md`.
 *
 * - Out: after each change of a linked channel, the finished messages of its people and agents go to
 *   the room, with the host's Rooms sign-in. A person posts as the person, an agent as a Rooms agent
 *   of that name, so the room's loop cap counts agent posts. A receipt per message keeps a restart
 *   from posting it twice. Messages that came from the room never go back.
 * - In: one long poll per linked channel reads the room after the newest message the channel shows.
 *   The posts of this link come back too; their footer names this link's key, and they are skipped.
 *
 * Only an owner or admin links, unlinks, invites and joins (the IPC handler and the Team API route
 * check it). Unlinking stops both directions at once.
 */

const logger = createPokebotsLogger("channel-bridge");

const WAIT_SECONDS = 20;
const SCAN_DELAY_MS = 1_500;
const SCAN_WINDOW = 200;
const RETRY_MS = 30_000;
const SIGNED_OUT_MS = 5 * 60_000;
const ROOM_GONE_MS = 10 * 60_000;
const BUSY_MS = 15_000;
const INVITE_USES = 25;
const INVITE_HOURS = 24 * 7;
/** At most this many pages of 50 earlier messages are read to learn the servers of a room. */
const HISTORY_PAGES = 20;

const roomList = Schema.Struct({ rooms: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })) });
const roomReply = Schema.Struct({
  room: Schema.Struct({ id: Schema.String, name: Schema.String, paused: Schema.optionalKey(Schema.Boolean) }),
});
const messagesReply = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({ id: Schema.Number, author: Schema.String, kind: Schema.String, body: Schema.String }),
  ),
  room: Schema.optionalKey(Schema.Struct({ paused: Schema.optionalKey(Schema.Boolean) })),
});
const sendReply = Schema.Struct({ id: Schema.Number });
const inviteReply = Schema.Struct({ invite: Schema.String });
const waitingReply = Schema.Struct({ waiting_for_owner: Schema.Literal(true) });
const decodeRoomList = Schema.decodeUnknownSync(roomList);
const decodeRoomReply = Schema.decodeUnknownSync(roomReply);
const decodeSendReply = Schema.decodeUnknownSync(sendReply);
const decodeInviteReply = Schema.decodeUnknownSync(inviteReply);

class ChannelBridgeError extends Schema.TaggedError<ChannelBridgeError>()("ChannelBridgeError", {
  cause: Schema.Defect(),
}) {}
type BridgeErrorKey =
  | "error.team.bridgeRoomsBusy"
  | "error.team.bridgeRoomsRefused"
  | "error.team.roomsRequestFailed"
  | "error.backend.channelNotFound"
  | "error.team.bridgeRoomLinked"
  | "error.team.bridgeInviteOwnerOnly"
  | "error.vault.agentsRequired"
  | "error.team.bridgeWaitingForOwner"
  | "error.team.bridgeInviteInvalid"
  | "error.team.bridgeAlreadyLinked"
  | "error.team.bridgeNotLinked";
const bridgeError = (key: BridgeErrorKey) => new ChannelBridgeError({ cause: new Error(sourceText(key)) });

type Decision = { kind: BridgedKind; sender: string; senderId?: string; text: string } | "skip" | "wait";

/** What goes to the room for one channel message: a person's or an agent's finished answer. */
function outboundMessage(
  entry: ChannelMessage,
  task: ChannelTask | null,
  streamingTurns: Set<string>,
  files: boolean,
): Decision {
  const message = entry.message;
  if (entry.superseded || entry.author.kind === "coordinator" || isBridgedAuthorId(entry.author.id)) return "skip";
  if (channelRoutingConversationEvent(message) !== null || isChannelChangeMarker(message)) return "skip";
  if (message.status === "streaming") return "wait";
  const empty = !message.text.trim() && !(files && message.attachments?.length);
  if (message.status !== "completed" || empty || message.questionPrompt || message.uiBlock) return "skip";
  if (entry.author.kind === "member") {
    // A routine run, an agent's request from another chat and a workflow are not people.
    if (/^(?:routine|agent|workflow):/u.test(entry.author.id)) return "skip";
    return { kind: "p", sender: entry.author.name, senderId: entry.author.id, text: message.text };
  }
  if (message.author !== "assistant") return "skip";
  const answer =
    entry.id.startsWith("channel-result-") ||
    message.itemType === undefined ||
    message.itemType === "agentMessage" ||
    message.itemType === "final_answer";
  if (!answer) return "skip";
  // A turn can still turn its text into commentary when it posts a result, so wait for it to end.
  if ((message.turnId && streamingTurns.has(message.turnId)) || task?.state === "running") return "wait";
  return { kind: "a", sender: entry.author.name, text: message.text };
}

export interface ChannelBridgeServiceOptions {
  /** One Rooms REST call with the host's Rooms sign-in (`RoomsService.call`). */
  rooms: { call: (input: RoomsCallInput) => Effect.Effect<RoomsCallReply | null, unknown> };
  channels: ChannelService;
  /** The name this server shows in the room. */
  serverName: () => string;
  agentName: (agentId: string) => string | null;
  /** The name that other servers read for a person of this server. Absent: the stored name. */
  personName?: (personId: string, storedName: string) => string;
  /** Milliseconds; the E2E check makes them short. */
  timing?: { scanDelay?: number; retry?: number; busy?: number };
}

/** What a shared room does differently from a bridged channel (`shared-rooms-sync.ts`). */
export interface SharedRoomTransport {
  /** Shows one answer of the room wait. Returns the newest message id it read, or null when it cannot read it. */
  receive(channelId: string, json: unknown, since: number): Effect.Effect<number | null, unknown>;
  state(channelId: string, state: "offline" | "signed-out" | "removed"): Effect.Effect<void>;
  /** The post of one channel message. Null to leave it out. */
  outbound(
    channelId: string,
    entry: ChannelMessage,
    kind: "p" | "a",
    sender: string,
    text: string,
  ): Effect.Effect<RoomsCallInput | null, unknown>;
  /** The channel changed. */
  changed(channelId: string): void;
}

export class ChannelBridgeService {
  readonly #scope = Scope.makeUnsafe();
  readonly #listeners = new Map<string, Fiber.Fiber<void>>();
  readonly #scans = new Map<string, Fiber.Fiber<void>>();
  readonly #scanAgain = new Set<string>();
  #unsubscribe: (() => void) | null = null;
  #stopped = false;
  #shared: SharedRoomTransport | null = null;

  constructor(readonly options: ChannelBridgeServiceOptions) {}

  get #channels(): ChannelService {
    return this.options.channels;
  }

  useSharedRooms(transport: SharedRoomTransport): void {
    this.#shared = transport;
  }

  /** Starts both directions of a channel that was just linked. */
  watch(channelId: string): void {
    this.#listen(channelId);
    this.#scan(channelId);
  }

  /** Starts the poll of every linked channel, and watches channel changes for posts. */
  readonly start = Effect.fn("ChannelBridgeService.start")(function* (this: ChannelBridgeService) {
    this.#unsubscribe = this.#channels.onChanged((channelId) => this.#changed(channelId));
    for (const id of this.#channels.store.ids()) {
      const channel = this.#read(id);
      if (channel && storedBridge(channel) && !channel.archived) {
        this.#listen(id);
        this.#scan(id);
      }
    }
  });

  readonly stop = Effect.fn("ChannelBridgeService.stop")(function* (this: ChannelBridgeService) {
    this.#stopped = true;
    this.#unsubscribe?.();
    yield* Scope.close(this.#scope, Exit.void);
    this.#listeners.clear();
    this.#scans.clear();
  });

  /** One request of the channel settings. The caller checked that the person is an owner or admin. */
  readonly execute = Effect.fn("ChannelBridgeService.execute")(function* (
    this: ChannelBridgeService,
    request: ChannelBridgeRequest,
    requester: { id: string; name: string },
  ) {
    // The notes name the person as the other servers know them, not as "You".
    const actor = { id: requester.id, name: this.#personName(requester.id, requester.name) };
    switch (request.kind) {
      case "rooms": {
        const reply = yield* this.#call({ path: "/rooms" });
        if (!reply) return { connected: false } satisfies ChannelBridgeResult;
        const rooms = yield* this.#decode(decodeRoomList, reply);
        const linked = new Set(this.#linkedRooms().values());
        return {
          connected: true,
          rooms: rooms.rooms.filter((room) => !linked.has(room.id)).map((room) => ({ id: room.id, name: room.name })),
        } satisfies ChannelBridgeResult;
      }
      case "create": {
        yield* this.#unlinked(request.channelId);
        const reply = yield* this.#call({
          path: "/rooms",
          body: { name: request.roomName.slice(0, 80), notice: sourceText("status.host.bridgeRoomNotice") },
        });
        if (!reply) return { connected: false } satisfies ChannelBridgeResult;
        const room = (yield* this.#decode(decodeRoomReply, reply)).room;
        const bridge = yield* this.#link(request.channelId, room, actor);
        return { connected: true, bridge: channelBridgeView(bridge) } satisfies ChannelBridgeResult;
      }
      case "link": {
        yield* this.#unlinked(request.channelId);
        if ([...this.#linkedRooms().values()].includes(request.roomId))
          return yield* bridgeError("error.team.bridgeRoomLinked");
        const reply = yield* this.#call({ path: `/rooms/${encodeURIComponent(request.roomId)}` });
        if (!reply) return { connected: false } satisfies ChannelBridgeResult;
        const room = (yield* this.#decode(decodeRoomReply, reply, "error.team.bridgeRoomsRefused")).room;
        const bridge = yield* this.#link(request.channelId, room, actor);
        return { connected: true, bridge: channelBridgeView(bridge) } satisfies ChannelBridgeResult;
      }
      case "invite": {
        const bridge = yield* this.#linked(request.channelId);
        const reply = yield* this.#call({
          path: `/rooms/${encodeURIComponent(bridge.roomId)}/invite`,
          body: { uses: INVITE_USES, expires_hours: INVITE_HOURS },
        });
        if (!reply) return { connected: false } satisfies ChannelBridgeResult;
        if (reply.status === 403) return yield* bridgeError("error.team.bridgeInviteOwnerOnly");
        const invite = (yield* this.#decode(decodeInviteReply, reply, "error.team.bridgeRoomsRefused")).invite;
        return { connected: true, invite } satisfies ChannelBridgeResult;
      }
      case "unlink": {
        const bridge = yield* this.#linked(request.channelId);
        // Unlinked, a shared room would be a channel that admins and members read. Its owner leaves it.
        const stored = this.#read(request.channelId);
        if (stored && storedSharedRoom(stored)) return yield* bridgeError("error.team.bridgeRoomsRefused");
        yield* this.#stopChannel(request.channelId);
        // Best effort: the other servers drop this server from their list.
        yield* this.#post(
          bridge,
          "l",
          actor.name,
          sourceText("status.host.bridgeLeftNote", { server: this.options.serverName() }),
        ).pipe(Effect.ignore);
        yield* this.#channels
          .setBridge(request.channelId, () => null, {
            author: { id: `bridge:${bridge.key}`, name: this.options.serverName() },
            text: sourceText("status.host.bridgeUnlinkedNote", { person: actor.name, room: bridge.roomName }),
          })
          .pipe(Effect.mapError((failure) => new ChannelBridgeError({ cause: failure.cause })));
        return { connected: true, bridge: null } satisfies ChannelBridgeResult;
      }
      case "join": {
        if (!request.agentIds.length) return yield* bridgeError("error.vault.agentsRequired");
        const reply = yield* this.#call({ path: "/join", body: { invite: request.invite } });
        if (!reply) return { connected: false } satisfies ChannelBridgeResult;
        if (reply.status === 403 && Schema.is(waitingReply)(reply.json))
          return yield* bridgeError("error.team.bridgeWaitingForOwner");
        const room = (yield* this.#decode(decodeRoomReply, reply, "error.team.bridgeInviteInvalid")).room;
        const existing = [...this.#linkedRooms()].find(([, roomId]) => roomId === room.id)?.[0];
        if (existing) return { connected: true, channelId: existing } satisfies ChannelBridgeResult;
        const channelId = crypto.randomUUID();
        const members = request.agentIds.map((agentId) => ({ agentId }));
        yield* this.#channels
          .command(
            {
              type: "save",
              operationId: crypto.randomUUID(),
              channelId,
              draft: {
                name: channelName(room.name),
                title: room.name.slice(0, 80),
                instructions: "",
                members,
                leadAgentId: request.agentIds[0] ?? null,
              },
            },
            actor,
          )
          .pipe(Effect.mapError((failure) => new ChannelBridgeError({ cause: failure.cause })));
        yield* this.#link(channelId, room, actor);
        return { connected: true, channelId } satisfies ChannelBridgeResult;
      }
    }
  });

  /** Stores the link, announces this server in the room, and starts both directions. */
  readonly #link = Effect.fn("ChannelBridgeService.link")(function* (
    this: ChannelBridgeService,
    channelId: string,
    room: { id: string; name: string },
    actor: { id: string; name: string },
  ) {
    const channel = this.#channels.store.get(channelId);
    const draft: ChannelBridge = {
      roomId: room.id,
      roomName: room.name.slice(0, 100),
      key: newBridgeKey(),
      startAfter: 0,
      sentAfter: lastSequence(this.#channels.store.messages(channelId, Number.MAX_SAFE_INTEGER, 1)),
      servers: [],
      paused: false,
    };
    const agents = channel.members
      .map((member) => this.options.agentName(member.agentId))
      .filter((name): name is string => Boolean(name));
    // The note's id is where this link starts reading: what came before stays in the room.
    const posted = yield* this.#post(
      draft,
      "j",
      agents.join(", ") || actor.name,
      sourceText("status.host.bridgeJoinedNote", {
        person: actor.name,
        channel: channel.name,
        server: this.options.serverName(),
      }),
    );
    const startAfter = posted ?? 0;
    const servers = yield* this.#serversBefore(draft, startAfter);
    const bridge: ChannelBridge = { ...draft, startAfter, servers };
    yield* this.#channels
      .setBridge(channelId, () => bridge, {
        author: { id: `bridge:${bridge.key}`, name: this.options.serverName() },
        text: sourceText("status.host.bridgeLinkedNote", { person: actor.name, room: bridge.roomName }),
      })
      .pipe(Effect.mapError((failure) => new ChannelBridgeError({ cause: failure.cause })));
    this.#listen(channelId);
    return bridge;
  });

  /**
   * The servers already in the room, from the footers of its earlier messages. The channel does not
   * show those messages; the list only names who is there. Bounded, so a long room costs a few reads.
   */
  readonly #serversBefore = Effect.fn("ChannelBridgeService.serversBefore")(function* (
    this: ChannelBridgeService,
    bridge: ChannelBridge,
    through: number,
  ) {
    let servers: ChannelBridgeServer[] = [];
    let since = 0;
    for (let page = 0; page < HISTORY_PAGES && since < through; page += 1) {
      const reply = yield* this.#call({
        path: `/rooms/${encodeURIComponent(bridge.roomId)}/messages?since=${since}&limit=50`,
      }).pipe(Effect.catch(() => Effect.succeed(null)));
      const decoded = reply && reply.status < 400 ? Schema.decodeUnknownOption(messagesReply)(reply.json) : null;
      if (!decoded || decoded._tag === "None" || !decoded.value.messages.length) break;
      for (const message of decoded.value.messages) {
        since = Math.max(since, message.id);
        if (message.id >= through || message.kind === "system") continue;
        const parsed = parseBridgedRoomMessage(message);
        if (parsed.key !== bridge.key) servers = withBridgedServer(servers, parsed);
      }
    }
    return servers;
  });

  /** Posts one message in the room. Returns its id, or null when the host has no Rooms sign-in. */
  readonly #post = Effect.fn("ChannelBridgeService.post")(function* (
    this: ChannelBridgeService,
    bridge: ChannelBridge,
    kind: BridgedKind,
    sender: string,
    text: string,
  ) {
    const reply = yield* this.#call({
      path: `/rooms/${encodeURIComponent(bridge.roomId)}/messages`,
      body: { body: bridgedBody(kind, bridge.key, sender, this.options.serverName(), text) },
      ...(kind === "a" ? { agent: roomsAgentName(sender) } : {}),
    });
    if (!reply) return null;
    if (reply.status >= 400) return yield* new ChannelBridgeError({ cause: new RoomsStatus(reply.status) });
    return (yield* this.#decode(decodeSendReply, reply)).id;
  });

  readonly #postShared = Effect.fn("ChannelBridgeService.postShared")(function* (
    this: ChannelBridgeService,
    channelId: string,
    entry: ChannelMessage,
    kind: "p" | "a",
    sender: string,
    text: string,
  ) {
    const input = yield* (this.#shared?.outbound(channelId, entry, kind, sender, text) ?? Effect.succeed(null)).pipe(
      Effect.mapError(() => bridgeError("error.team.roomsRequestFailed")),
    );
    if (!input) return "skipped" as const;
    const reply = yield* this.#call(input);
    if (!reply) return null;
    if (reply.status >= 400) return yield* new ChannelBridgeError({ cause: new RoomsStatus(reply.status) });
    return (yield* this.#decode(decodeSendReply, reply)).id;
  });

  #personName(personId: string, storedName: string): string {
    return this.options.personName?.(personId, storedName) ?? storedName;
  }

  #call(input: RoomsCallInput) {
    return this.options.rooms.call(input).pipe(Effect.mapError(() => bridgeError("error.team.roomsRequestFailed")));
  }

  #decode<T>(
    decode: (value: unknown) => T,
    reply: RoomsCallReply,
    refusedKey?: "error.team.bridgeInviteInvalid" | "error.team.bridgeRoomsRefused",
  ) {
    if (refusedKey) {
      if (reply.status === 429) return Effect.fail(bridgeError("error.team.bridgeRoomsBusy"));
      if ([400, 403, 404, 410].includes(reply.status)) return Effect.fail(bridgeError(refusedKey));
    }
    if (reply.status >= 400) return Effect.fail(bridgeError("error.team.roomsRequestFailed"));
    return Effect.try({
      try: () => decode(reply.json),
      catch: () => bridgeError("error.team.roomsRequestFailed"),
    });
  }

  #read(channelId: string): Channel | null {
    try {
      return this.#channels.store.get(channelId);
    } catch {
      return null;
    }
  }

  /** The linked channels and their rooms. */
  #linkedRooms(): Map<string, string> {
    const rooms = new Map<string, string>();
    for (const id of this.#channels.store.ids()) {
      const bridge = this.#read(id);
      const stored = bridge ? storedBridge(bridge) : null;
      if (stored) rooms.set(id, stored.roomId);
    }
    return rooms;
  }

  #unlinked(channelId: string) {
    const channel = this.#read(channelId);
    if (!channel) return Effect.fail(bridgeError("error.backend.channelNotFound"));
    if (storedBridge(channel)) return Effect.fail(bridgeError("error.team.bridgeAlreadyLinked"));
    return Effect.void;
  }

  #linked(channelId: string) {
    const channel = this.#read(channelId);
    const bridge = channel ? storedBridge(channel) : null;
    return bridge ? Effect.succeed(bridge) : Effect.fail(bridgeError("error.team.bridgeNotLinked"));
  }

  readonly #stopChannel = Effect.fn("ChannelBridgeService.stopChannel")(function* (
    this: ChannelBridgeService,
    channelId: string,
  ) {
    const listener = this.#listeners.get(channelId);
    const scan = this.#scans.get(channelId);
    this.#listeners.delete(channelId);
    this.#scans.delete(channelId);
    this.#scanAgain.delete(channelId);
    if (listener) yield* Fiber.interrupt(listener);
    if (scan) yield* Fiber.interrupt(scan);
  });

  #fork(effect: Effect.Effect<void>): Fiber.Fiber<void> {
    return Effect.runSync(Effect.forkIn(effect, this.#scope));
  }

  #changed(channelId: string): void {
    if (this.#stopped) return;
    const channel = this.#read(channelId);
    const bridge = channel ? storedBridge(channel) : null;
    if (!channel || !bridge || channel.archived) {
      if (this.#listeners.has(channelId) || this.#scans.has(channelId)) Effect.runFork(this.#stopChannel(channelId));
      return;
    }
    if (!this.#listeners.has(channelId)) this.#listen(channelId);
    this.#scan(channelId);
    if (storedSharedRoom(channel)) this.#shared?.changed(channelId);
  }

  /** Posts the channel's new messages, after a short wait so a burst of changes is one pass. */
  #scan(channelId: string): void {
    if (this.#stopped) return;
    if (this.#scans.has(channelId)) {
      this.#scanAgain.add(channelId);
      return;
    }
    const timing = this.options.timing;
    const run = Effect.gen({ self: this }, function* () {
      do {
        this.#scanAgain.delete(channelId);
        yield* Effect.sleep(timing?.scanDelay ?? SCAN_DELAY_MS);
        const retry = yield* this.#sendNew(channelId).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              logger.warn("A channel message did not reach its room.", { channelId, cause: String(cause) });
              return timing?.retry ?? RETRY_MS;
            }),
          ),
        );
        if (retry !== null) {
          yield* Effect.sleep(retry);
          this.#scanAgain.add(channelId);
        }
      } while (this.#scanAgain.has(channelId));
    }).pipe(Effect.ensuring(Effect.sync(() => this.#scans.delete(channelId))));
    this.#scans.set(channelId, this.#fork(run));
  }

  /** Posts each finished message that has no receipt. Returns a delay to try again, or null. */
  readonly #sendNew = Effect.fn("ChannelBridgeService.sendNew")(function* (
    this: ChannelBridgeService,
    channelId: string,
  ) {
    const channel = this.#read(channelId);
    const bridge = channel ? storedBridge(channel) : null;
    if (!channel || !bridge || channel.archived) return null;
    const store = this.#channels.store;
    const messages = store
      .messages(channelId, Number.MAX_SAFE_INTEGER, SCAN_WINDOW)
      .filter((entry) => entry.sequence > bridge.sentAfter);
    const tasks = new Map(store.tasks(channelId).map((task) => [task.id, task] as const));
    const streaming = new Set(
      messages.flatMap((entry) =>
        entry.message.status === "streaming" && entry.message.turnId ? [entry.message.turnId] : [],
      ),
    );
    const shared = storedSharedRoom(channel);
    if (shared?.connection === "removed") return null;
    for (const entry of messages) {
      const task = entry.taskId ? (tasks.get(entry.taskId) ?? null) : null;
      const decision = outboundMessage(entry, task, streaming, shared !== null);
      if (decision === "skip" || decision === "wait") continue;
      const receipt = roomReceipt(channelId, entry.id);
      // An agent post waits while the room is paused. A shared room drops it: after the pause it
      // would read as a new answer.
      const held = () =>
        store.database.dispatch(
          receipt,
          [
            {
              aggregateType: "channel-bridge",
              aggregateId: channelId,
              eventType: "channel.bridge-held",
              payload: { messageId: entry.id },
            },
          ],
          () => 0,
        );
      if (decision.kind === "a" && bridge.paused) {
        if (shared && store.database.commandResult(receipt) === undefined) held();
        continue;
      }
      if (store.database.commandResult(receipt) !== undefined) continue;
      const sender = decision.senderId ? this.#personName(decision.senderId, decision.sender) : decision.sender;
      const post =
        shared && this.#shared && (decision.kind === "p" || decision.kind === "a")
          ? this.#postShared(channelId, entry, decision.kind, sender, decision.text)
          : this.#post(bridge, decision.kind, sender, decision.text);
      const sent = yield* post.pipe(Effect.catch((failure) => Effect.succeed(failure)));
      if (sent === "skipped") continue;
      if (sent === null) return SIGNED_OUT_MS;
      if (sent instanceof ChannelBridgeError) {
        const status = sent.cause instanceof RoomsStatus ? sent.cause.status : 0;
        if (status === 429) return this.options.timing?.busy ?? BUSY_MS;
        // An agent post to a paused room is refused with 400: show the pause and hold agent posts.
        if (status === 400 && decision.kind === "a") {
          yield* this.#setPaused(channelId, true);
          if (shared) held();
          continue;
        }
        // The room does not have the thread of this reply anymore. It must not hold the later messages.
        if (status === 404 && entry.threadRootId) continue;
        return yield* sent;
      }
      store.database.dispatch(
        receipt,
        [
          {
            aggregateType: "channel-bridge",
            aggregateId: channelId,
            eventType: "channel.bridge-sent",
            payload: { messageId: entry.id, roomMessageId: sent },
          },
        ],
        () => sent,
      );
    }
    return null;
  });

  readonly #setPaused = Effect.fn("ChannelBridgeService.setPaused")(function* (
    this: ChannelBridgeService,
    channelId: string,
    paused: boolean,
  ) {
    yield* this.#channels
      .setBridge(channelId, (bridge) => (bridge && bridge.paused !== paused ? { ...bridge, paused } : bridge))
      .pipe(Effect.ignore);
  });

  /** Reads the room of one channel, as long as the channel is linked. */
  #listen(channelId: string): void {
    if (this.#stopped || this.#listeners.has(channelId)) return;
    const loop = Effect.gen({ self: this }, function* () {
      for (;;) {
        const channel = this.#read(channelId);
        const bridge = channel ? storedBridge(channel) : null;
        if (!channel || !bridge || channel.archived) return;
        const shared = storedSharedRoom(channel) ? this.#shared : null;
        if (storedSharedRoom(channel)?.connection === "removed") return;
        const since = Math.max(bridge.startAfter, this.#channels.bridgedThrough(channelId), this.#cursor(channelId));
        const reply = yield* this.options.rooms
          .call({
            path: `/rooms/${encodeURIComponent(bridge.roomId)}/wait?since=${since}&timeout=${WAIT_SECONDS}`,
            timeoutMs: (WAIT_SECONDS + 10) * 1000,
          })
          .pipe(Effect.catch(() => Effect.succeed("failed" as const)));
        if (reply === null) {
          if (shared) yield* shared.state(channelId, "signed-out");
          yield* Effect.sleep(SIGNED_OUT_MS);
          continue;
        }
        if (shared && reply !== "failed" && (reply.status === 401 || reply.status === 403 || reply.status === 404)) {
          if (reply.status !== 401) {
            yield* shared.state(channelId, "removed");
            return;
          }
          yield* shared.state(channelId, "signed-out");
          yield* Effect.sleep(SIGNED_OUT_MS);
          continue;
        }
        if (reply === "failed" || reply.status >= 500) {
          if (shared) yield* shared.state(channelId, "offline");
          yield* Effect.sleep(this.options.timing?.retry ?? RETRY_MS);
          continue;
        }
        if (reply.status === 429) {
          // Rooms limits the open waits of one person; read without waiting instead.
          yield* Effect.sleep(this.options.timing?.busy ?? BUSY_MS);
          continue;
        }
        if (reply.status === 403 || reply.status === 404) {
          logger.warn("The room of a linked channel cannot be read.", { channelId, status: reply.status });
          yield* Effect.sleep(ROOM_GONE_MS);
          continue;
        }
        if (shared) {
          const through = yield* shared.receive(channelId, reply.json, since).pipe(
            Effect.catchCause((cause) =>
              Effect.sync(() => {
                logger.warn("A room answer did not reach its channel.", { channelId, cause: String(cause) });
                return null;
              }),
            ),
          );
          if (through === null) yield* Effect.sleep(this.options.timing?.retry ?? RETRY_MS);
          else this.#cursors.set(channelId, through);
          continue;
        }
        const decoded = Schema.decodeUnknownOption(messagesReply)(reply.json);
        if (decoded._tag === "None") {
          yield* Effect.sleep(this.options.timing?.retry ?? RETRY_MS);
          continue;
        }
        const paused = decoded.value.room?.paused;
        if (paused !== undefined && paused !== bridge.paused) {
          yield* this.#setPaused(channelId, paused);
          if (!paused) this.#scan(channelId);
        }
        for (const message of [...decoded.value.messages].sort((a, b) => a.id - b.id)) {
          if (message.id <= since) continue;
          this.#cursors.set(channelId, message.id);
          if (message.kind === "system") continue;
          const parsed = parseBridgedRoomMessage(message);
          if (parsed.key === bridge.key) continue;
          yield* this.#channels
            .receiveBridged({ channelId, roomMessageId: message.id, message: parsed })
            .pipe(
              Effect.catchCause((cause) =>
                Effect.sync(() =>
                  logger.warn("A room message did not reach its channel.", { channelId, cause: String(cause) }),
                ),
              ),
            );
        }
      }
    }).pipe(Effect.ensuring(Effect.sync(() => this.#listeners.delete(channelId))));
    this.#listeners.set(channelId, this.#fork(loop));
  }

  readonly #cursors = new Map<string, number>();

  #cursor(channelId: string): number {
    return this.#cursors.get(channelId) ?? 0;
  }
}

class RoomsStatus extends Error {
  constructor(readonly status: number) {
    super(`Rooms answered ${status}.`);
  }
}

function lastSequence(messages: readonly ChannelMessage[]): number {
  return messages.at(-1)?.sequence ?? 0;
}

/** A channel name from a room name: lower case words with dashes, as a person would type one. */
function channelName(roomName: string): string {
  const name = roomName
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 40);
  return name || "shared";
}
