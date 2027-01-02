/**
 * The shared rooms of this server: what the owner asks for in `SharedRoomsRequest`, the invitations
 * that wait, and the list of my agents in each room. A shared room is a bridged channel whose record
 * holds `bridge.room`; `shared-rooms-sync.ts` moves its messages. Only the owner of the server, or
 * the person at this computer, calls `execute` (the Team API route and the IPC handler check it).
 * See `docs/architecture/rooms.md`.
 */
import { createHash, randomUUID } from "node:crypto";
import { type ChannelBridge, newBridgeKey, storedBridge } from "@pokebots/contracts/channel-bridge";
import type { Channel } from "@pokebots/contracts/ipc";
import {
  applySharedRoomSettings,
  SHARED_ROOM_AGENT_LIMIT,
  SHARED_ROOM_DEFAULT_SETTINGS,
  type SharedRoomAgent,
  type SharedRoomConnection,
  type SharedRoomContact,
  type SharedRoomFeature,
  type SharedRoomGuests,
  type SharedRoomInvitation,
  type SharedRoomInvitee,
  type SharedRoomInviteFailure,
  type SharedRoomMe,
  type SharedRoomPendingInvite,
  type SharedRoomsRequest,
  type SharedRoomsResult,
  sharedRoomBotGuestPermission,
  sharedRoomLook,
} from "@pokebots/contracts/shared-rooms";
import {
  SHARED_ROOM_GUEST_PREFIX,
  type StoredSharedRoom,
  sharedRoomBotsElsewhere,
  sharedRoomStopped,
  sharedRoomView,
  storedSharedRoom,
} from "@pokebots/contracts/shared-rooms-stored";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger } from "@pokebots/logging";
import { Deferred, Effect, Exit, Scope, Semaphore } from "effect";
import type { ChannelBridgeService } from "./channel-bridge-service";
import type { RoomsCallReply } from "./rooms-service";
import {
  contactOf,
  decodeContact,
  decodeContacts,
  decodeInvitations,
  decodeLink,
  decodeMe,
  decodeMessages,
  decodeRoom,
  decodeRoomDetail,
  decodeRoomInvites,
  knownFeatures,
} from "./shared-rooms-api";
import { SharedRoomsError, type SharedRoomsHost, SharedRoomsSync } from "./shared-rooms-sync";

const logger = createPokebotsLogger("shared-rooms");

const STATE_CACHE_MS = 10_000;
const INVITATION_POLL_MS = 60_000;
const LINK_USES = 25;
const LINK_HOURS = 24 * 7;
const NAME_LIMIT = 80;
const LISTED_LIMIT = 200;

type ErrorKey =
  | "error.team.roomsRequestFailed"
  | "error.team.bridgeRoomsBusy"
  | "error.team.bridgeRoomsRefused"
  | "error.team.bridgeInviteInvalid"
  | "error.team.bridgeWaitingForOwner"
  | "error.team.bridgeInviteOwnerOnly"
  | "error.team.bridgeNotLinked"
  | "error.team.bridgeRoomLinked"
  | "error.team.sharedRoomAliasTaken"
  | "error.team.sharedRoomBotsFull"
  | "error.team.sharedRoomFeatureMissing"
  | "error.backend.channelMemberUnavailable"
  | "error.backend.channelArchiveRunning";
const refused = (key: ErrorKey) => new SharedRoomsError({ cause: new Error(sourceText(key)) });

interface Account {
  me: SharedRoomMe;
  features: SharedRoomFeature[];
}

interface Owner {
  id: string;
  name: string;
}

export interface SharedRoomsServiceOptions extends SharedRoomsHost {
  bridge: ChannelBridgeService;
  /** Tells the clients that the invitations or the rooms changed. */
  notify: () => void;
  timing?: { invitations?: number; cache?: number };
}

export class SharedRoomsService {
  readonly sync: SharedRoomsSync;
  readonly #scope = Scope.makeUnsafe();
  #account: { at: number; value: Account | null } | null = null;
  #invitations: { at: number; value: SharedRoomInvitation[] } | null = null;
  /** What this server last wrote for each room: its own bots, and the list that the write made. */
  readonly #bots = new Map<string, { signature: string; list: string }>();
  readonly #botWrites = Semaphore.makeUnsafe(1);
  readonly #memberWrites = Semaphore.makeUnsafe(1);
  /** The accepts and opens that run now, by invitation or room. */
  readonly #opening = new Map<string, Deferred.Deferred<string, SharedRoomsError>>();

  constructor(readonly options: SharedRoomsServiceOptions) {
    this.sync = new SharedRoomsSync(options);
    this.sync.onChanged = (channelId) => this.#run(this.#botWrites.withPermit(this.#publishBots(channelId)));
    options.bridge.useSharedRooms(this.sync);
  }

  /** Starts the watch for invitations. It asks the service only when this computer has a sign-in. */
  readonly start = Effect.fn("SharedRoomsService.start")(function* (this: SharedRoomsService) {
    yield* this.#applyDefaults();
    const interval = this.options.timing?.invitations ?? INVITATION_POLL_MS;
    const poll = Effect.gen({ self: this }, function* () {
      for (;;) {
        yield* this.#readInvitations().pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => logger.warn("The room invitations could not be read.", { cause: String(cause) })),
          ),
        );
        for (const channelId of this.#rooms().values())
          yield* this.#botWrites.withPermit(this.#publishBots(channelId)).pipe(Effect.ignore);
        yield* Effect.sleep(interval);
      }
    });
    yield* Effect.forkIn(poll, this.#scope);
  });

  /** Rooms from before agents worked together by default get it once. A later change by the person stays. */
  readonly #applyDefaults = Effect.fn("SharedRoomsService.applyDefaults")(function* (this: SharedRoomsService) {
    const { together, togetherLimit } = SHARED_ROOM_DEFAULT_SETTINGS;
    for (const channelId of this.options.channels.store.ids()) {
      const room = storedSharedRoom(this.options.channels.store.get(channelId));
      if (!room || room.defaults) continue;
      yield* this.sync
        .patch(channelId, (bridge, stored) => ({
          ...bridge,
          room: {
            ...stored,
            defaults: 1,
            settings: stored.settings.together ? stored.settings : { ...stored.settings, together, togetherLimit },
          },
        }))
        .pipe(Effect.ignore);
    }
  });

  readonly stop = () => Scope.close(this.#scope, Exit.void);

  #run(effect: Effect.Effect<unknown, unknown>): void {
    Effect.runFork(
      Effect.forkIn(
        effect.pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => logger.warn("A shared room could not be updated.", { cause: String(cause) })),
          ),
        ),
        this.#scope,
      ),
    );
  }

  readonly #call = Effect.fn("SharedRoomsService.call")(function* (
    this: SharedRoomsService,
    path: string,
    body?: object,
  ) {
    return yield* this.options.rooms
      .call({ path, ...(body ? { body } : {}) })
      .pipe(Effect.mapError(() => refused("error.team.roomsRequestFailed")));
  });

  /** A call that the service must accept. */
  readonly #ask = Effect.fn("SharedRoomsService.ask")(function* <A>(
    this: SharedRoomsService,
    decode: (value: unknown) => A,
    path: string,
    body?: object,
    refusal: ErrorKey = "error.team.bridgeRoomsRefused",
  ) {
    const reply = yield* this.#call(path, body);
    if (!reply) return yield* refused("error.team.roomsRequestFailed");
    return yield* this.#read(decode, reply, refusal);
  });

  #read<A>(decode: (value: unknown) => A, reply: RoomsCallReply, refusal: ErrorKey) {
    if (reply.status === 429) return Effect.fail(refused("error.team.bridgeRoomsBusy"));
    if (reply.status === 409) return Effect.fail(refused("error.team.sharedRoomAliasTaken"));
    if ([400, 403, 404, 410].includes(reply.status)) return Effect.fail(refused(refusal));
    if (reply.status >= 400) return Effect.fail(refused("error.team.roomsRequestFailed"));
    return Effect.try({
      try: () => decode(reply.json),
      catch: () => refused("error.team.roomsRequestFailed"),
    });
  }

  /** Who I am on the service and what it can do. Null without a sign-in. */
  readonly #readAccount = Effect.fn("SharedRoomsService.account")(function* (this: SharedRoomsService) {
    const cached = this.#account;
    if (cached && Date.now() - cached.at < (this.options.timing?.cache ?? STATE_CACHE_MS)) return cached.value;
    const reply = yield* this.#call("/me");
    if (!reply || reply.status === 401) {
      this.#account = { at: Date.now(), value: null };
      return null;
    }
    const { user, features } = yield* this.#read(decodeMe, reply, "error.team.roomsRequestFailed");
    const value: Account = {
      me: {
        id: user.id.slice(0, 128),
        name: user.name.slice(0, 120),
        // The tag that the service shows after a name: four characters from the account id.
        tag: createHash("sha256").update(user.id).digest("hex").slice(0, 4),
        code: user.code ?? null,
        handle: user.handle ?? null,
      },
      features: knownFeatures(features),
    };
    this.#account = { at: Date.now(), value };
    return value;
  });

  readonly #requireAccount = Effect.fn("SharedRoomsService.requireAccount")(function* (this: SharedRoomsService) {
    const account = yield* this.#readAccount();
    if (!account) return yield* refused("error.team.roomsRequestFailed");
    return account;
  });

  readonly #readInvitations = Effect.fn("SharedRoomsService.invitations")(function* (this: SharedRoomsService) {
    const cached = this.#invitations;
    if (cached && Date.now() - cached.at < (this.options.timing?.cache ?? STATE_CACHE_MS)) return cached.value;
    const reply = yield* this.#call("/invites");
    if (!reply || reply.status >= 400) return cached?.value ?? [];
    const value = (yield* this.#read(decodeInvitations, reply, "error.team.roomsRequestFailed")).invites
      .slice(0, 200)
      .map((invite) => ({
        id: invite.id,
        roomName: invite.room_name.slice(0, 100),
        from: contactOf(invite.inviter),
        createdAt: invite.created_at ?? null,
        expiresAt: invite.expires_at ?? null,
      }));
    this.#invitations = { at: Date.now(), value };
    const ids = (list: SharedRoomInvitation[] | undefined) => (list ?? []).map((item) => item.id).join(",");
    if (ids(cached?.value) !== ids(value)) this.options.notify();
    return value;
  });

  /** The shared rooms with an open chat here, as room id to channel id. */
  #rooms(): Map<string, string> {
    const rooms = new Map<string, string>();
    const store = this.options.channels.store;
    const archived = store.archivedIds();
    for (const id of store.ids()) {
      if (archived.has(id)) continue;
      const channel = store.get(id);
      const bridge = storedBridge(channel);
      if (bridge && storedSharedRoom(channel)) rooms.set(bridge.roomId, id);
    }
    return rooms;
  }

  /** Whether an open bridged channel, not a shared room, is linked to the room. */
  #bridged(roomId: string): boolean {
    const store = this.options.channels.store;
    const archived = store.archivedIds();
    return store.ids().some((id) => {
      if (archived.has(id)) return false;
      const channel = store.get(id);
      return storedBridge(channel)?.roomId === roomId && !storedSharedRoom(channel);
    });
  }

  #linked(
    channelId: string,
  ): Effect.Effect<
    { channel: Channel; bridge: ChannelBridge; room: StoredSharedRoom; root: string },
    SharedRoomsError
  > {
    const store = this.options.channels.store;
    const channel = store.exists(channelId) ? store.get(channelId) : null;
    const bridge = channel ? storedBridge(channel) : null;
    const room = channel ? storedSharedRoom(channel) : null;
    return channel && bridge && room
      ? Effect.succeed({ channel, bridge, room, root: `/rooms/${encodeURIComponent(bridge.roomId)}` })
      : Effect.fail(refused("error.team.bridgeNotLinked"));
  }

  #view(channelId: string) {
    const channel = this.options.channels.store.get(channelId);
    return sharedRoomView(
      channel,
      sharedRoomStopped(this.options.channels.store.conversation(channelId, null, undefined, 30)),
    );
  }

  #answer(channelId: string, more: Partial<SharedRoomsResult> = {}): SharedRoomsResult {
    const room = this.#view(channelId);
    return { connected: true, ...(room ? { room } : {}), ...more };
  }

  /**
   * Lists my agents of a room on the service, when it keeps such a list and it changed. The service keeps
   * one list for my account and each write replaces it, so this server keeps the bots of my other machines
   * in it, and puts its own back when a host with an older version replaced the list.
   */
  readonly #publishBots = Effect.fn("SharedRoomsService.publishBots")(function* (
    this: SharedRoomsService,
    channelId: string,
  ): Effect.fn.Return<void, SharedRoomsError> {
    const found = yield* this.#linked(channelId).pipe(Effect.catch(() => Effect.succeed(null)));
    if (!found) return;
    const { channel, bridge, room, root } = found;
    if (channel.archived || room.connection === "removed") return;
    const agents = this.options.agents();
    const previous = room.people.find((person) => person.you)?.agents ?? [];
    const bots = channel.members
      .flatMap((member) => agents.find((agent) => agent.id === member.agentId) ?? [])
      .map((agent) => ({ agent, name: agent.name.trim().slice(0, 60) }))
      .filter(({ name }) => name)
      .slice(0, SHARED_ROOM_AGENT_LIMIT)
      .map(({ agent, name }) => {
        const open = !room.settings.paused && sharedRoomBotGuestPermission(room.settings, agent.id) !== "off";
        const look =
          sharedRoomLook(agent) ?? previous.find((bot) => (bot.id ? bot.id === agent.id : bot.name === name))?.look;
        return { id: agent.id, name, open, ...(look ? { look } : {}) };
      });
    const signature = JSON.stringify(bots);
    const written = this.#bots.get(channelId);
    if (written?.signature === signature && written.list === listKey(previous)) return;
    let list: SharedRoomAgent[] = bots;
    if (room.features.includes("bots")) {
      if (room.connection !== "ok") return;
      // A host from before `listed` kept no record: what it listed of its own bots is in the last list.
      const local = new Set(agents.map((agent) => agent.id));
      const listedBefore = room.listed ?? previous.flatMap((bot) => (bot.id && local.has(bot.id) ? [bot.id] : []));
      const members = bots.map((bot) => ({ id: bot.id, name: bot.name }));
      const others = yield* this.#otherBots(root, room.me.id, { listed: listedBefore }, members);
      if (!others) return;
      // What is listed already stays first, so two machines do not push each other out at the limit.
      const listedNow = new Set(previous.map((bot) => bot.id));
      list = [
        ...others,
        ...bots.filter((bot) => listedNow.has(bot.id)),
        ...bots.filter((bot) => !listedNow.has(bot.id)),
      ].slice(0, SHARED_ROOM_AGENT_LIMIT);
      const reply = yield* this.#call(`${root}/bots`, { bots: list }).pipe(Effect.catch(() => Effect.succeed(null)));
      if (!reply || reply.status < 200 || reply.status >= 300) return;
    }
    const listed = [...new Set([...(room.listed ?? []), ...bots.map((bot) => bot.id)])].slice(-LISTED_LIMIT);
    this.#bots.set(channelId, { signature, list: listKey(list) });
    yield* this.sync.patch(channelId, (current, record) => ({
      ...current,
      room: {
        ...record,
        listed,
        people: record.people.map((person) => (person.you ? { ...person, agents: list } : person)),
      },
    }));
    if (room.features.includes("bots"))
      logger.info("The agents of a shared room were listed.", { roomId: bridge.roomId, count: bots.length });
  });

  /** The bots that my other machines listed. Null when the list cannot be read: a write then would drop them. */
  readonly #otherBots = Effect.fn("SharedRoomsService.otherBots")(function* (
    this: SharedRoomsService,
    root: string,
    personId: string,
    record: Pick<StoredSharedRoom, "listed">,
    members: { id: string; name: string }[],
  ): Effect.fn.Return<SharedRoomAgent[] | null, SharedRoomsError> {
    const detail = yield* this.#ask(decodeRoomDetail, root).pipe(Effect.catch(() => Effect.succeed(null)));
    if (!detail) return null;
    const mine = detail.members.find((member) => member.id === personId)?.bots ?? [];
    return sharedRoomBotsElsewhere(
      mine.map((bot) => ({
        ...(bot.id ? { id: bot.id } : {}),
        name: bot.name,
        open: bot.open === true,
        ...(bot.look ? { look: bot.look } : {}),
      })),
      record,
      members,
    );
  });

  /**
   * Puts chosen bots in a chat that does not have them: one that was there already, or one that another
   * request made while this one waited.
   */
  readonly #addBots = Effect.fn("SharedRoomsService.addBots")(function* (
    this: SharedRoomsService,
    channelId: string,
    agentIds: string[],
    owner: Owner,
    guests: SharedRoomGuests,
  ) {
    const add = Effect.gen({ self: this }, function* () {
      const { channel, room } = yield* this.#linked(channelId);
      const members = channel.members.map((member) => member.agentId);
      const added = [...new Set(agentIds)].filter((id) => !members.includes(id));
      if (!added.length) return false;
      // The list holds the bots of all my machines. A bot past the limit would not get in, with no word.
      const listed = room.people.find((person) => person.you)?.agents ?? [];
      const total = new Set([...listed.flatMap((bot) => bot.id ?? []), ...members, ...added]).size;
      if (total > SHARED_ROOM_AGENT_LIMIT) return yield* refused("error.team.sharedRoomBotsFull");
      // The default of the room stays. A person who asks for "only me" gets that for the new bots.
      if (guests === "off" && room.settings.guests !== "off")
        yield* this.sync.patch(channelId, (bridge, record) => ({
          ...bridge,
          room: {
            ...record,
            settings: applySharedRoomSettings(record.settings, {
              botGuests: Object.fromEntries(added.map((id) => [id, "off" as const])),
            }),
          },
        }));
      yield* this.options.channels
        .command(
          {
            type: "save",
            operationId: randomUUID(),
            channelId,
            update: true,
            draft: {
              name: channel.name,
              title: channel.title,
              instructions: channel.instructions,
              members: [...members, ...added].map((agentId) => ({ agentId })),
              leadAgentId: null,
              isolated: true,
            },
          },
          owner,
        )
        .pipe(Effect.mapError((failure) => new SharedRoomsError({ cause: failure.cause })));
      return true;
    });
    if (!(yield* this.#memberWrites.withPermit(add))) return;
    yield* this.#botWrites.withPermit(this.#publishBots(channelId)).pipe(Effect.ignore);
    this.options.notify();
  });

  /** Runs one open for each key. A second caller gets the result of the first one. */
  #once(key: string, open: Effect.Effect<string, SharedRoomsError>): Effect.Effect<string, SharedRoomsError> {
    return Effect.suspend(() => {
      const running = this.#opening.get(key);
      if (running) return Deferred.await(running);
      const result = Deferred.makeUnsafe<string, SharedRoomsError>();
      this.#opening.set(key, result);
      return open.pipe(
        Effect.onExit((exit) => {
          this.#opening.delete(key);
          return Deferred.done(result, exit);
        }),
      );
    });
  }

  /**
   * The last message of a room now. What the room holds shows in the chat, and starts nothing.
   * The service gives only the messages after a position, so the step doubles until it is past the end
   * and then halves back: a few small reads, also in a long room, and no clock to compare.
   */
  readonly #joinPoint = Effect.fn("SharedRoomsService.joinPoint")(function* (this: SharedRoomsService, root: string) {
    let last = 0;
    let growing = true;
    for (let step = 1; step >= 1; step = growing ? step * 2 : step / 2) {
      const next = (yield* this.#ask(decodeMessages, `${root}/messages?since=${last + step - 1}&limit=1`)).messages[0];
      if (next && next.id > last) last = next.id;
      else growing = false;
    }
    return last;
  });

  /** The chat of a room that I joined again: my state starts new, and old events do not change it. */
  readonly #rejoin = Effect.fn("SharedRoomsService.rejoin")(function* (
    this: SharedRoomsService,
    channelId: string,
    account: Account,
    owner: Owner,
    agentIds: string[],
    guests: SharedRoomGuests,
  ) {
    const { root, channel } = yield* this.#linked(channelId);
    const detail = yield* this.#ask(decodeRoomDetail, root);
    const joinedThrough = yield* this.#joinPoint(root);
    yield* this.sync.patch(channelId, (bridge, room) => {
      const { botGuests: _cleared, ...restSettings } = room.settings;
      const next: StoredSharedRoom = {
        ...room,
        joinedThrough,
        me: { id: account.me.id, name: account.me.name, tag: account.me.tag },
        role: detail.room.role === "owner" ? "owner" : "member",
        settings: { ...restSettings, guests },
        connection: "ok",
        features: account.features,
      };
      return {
        ...bridge,
        paused: detail.room.paused === true,
        room: { ...next, people: this.sync.people(detail, next) },
      };
    });
    if (agentIds.length)
      yield* this.options.channels
        .command(
          {
            type: "save",
            operationId: randomUUID(),
            channelId,
            update: true,
            draft: {
              name: channel.name,
              title: channel.title,
              instructions: channel.instructions,
              members: agentIds.map((agentId) => ({ agentId })),
              leadAgentId: null,
              isolated: true,
            },
          },
          owner,
        )
        .pipe(Effect.mapError((failure) => new SharedRoomsError({ cause: failure.cause })));
    this.#bots.delete(channelId);
    this.options.bridge.watch(channelId);
    yield* this.#botWrites.withPermit(this.#publishBots(channelId)).pipe(Effect.ignore);
    this.options.notify();
  });

  /** The chat of a room on this server: the one that exists, or a new one that is linked to it. */
  readonly #makeRoom = Effect.fn("SharedRoomsService.makeRoom")(function* (
    this: SharedRoomsService,
    account: Account,
    owner: Owner,
    target: { id: string; name: string },
    agentIds: string[],
    guests: SharedRoomGuests,
    fresh: boolean,
    accepted: boolean,
  ) {
    const existing = this.#rooms().get(target.id);
    if (existing) {
      // An accepted invitation means that I was not in the room, also when the chat does not show it yet.
      const removed = storedSharedRoom(this.options.channels.store.get(existing))?.connection === "removed";
      if (accepted || removed) yield* this.#rejoin(existing, account, owner, agentIds, guests);
      return existing;
    }
    // A channel that "Share across servers" linked to this room stays as it is: a room has one chat here.
    if (this.#bridged(target.id)) return yield* refused("error.team.bridgeRoomLinked");
    const root = `/rooms/${encodeURIComponent(target.id)}`;
    const detail = yield* this.#ask(decodeRoomDetail, root);
    const joinedThrough = fresh ? 0 : yield* this.#joinPoint(root);
    const channelId = randomUUID();
    const name = detail.room.name.slice(0, NAME_LIMIT);
    yield* this.options.channels
      .command(
        {
          type: "save",
          operationId: randomUUID(),
          channelId,
          draft: {
            name: channelName(name),
            title: name,
            instructions: "",
            members: agentIds.map((agentId) => ({ agentId })),
            leadAgentId: null,
            isolated: true,
          },
        },
        owner,
      )
      .pipe(Effect.mapError((failure) => new SharedRoomsError({ cause: failure.cause })));
    const stored: StoredSharedRoom = {
      role: detail.room.role === "owner" ? "owner" : "member",
      me: { id: account.me.id, name: account.me.name, tag: account.me.tag },
      settings: { ...SHARED_ROOM_DEFAULT_SETTINGS, guests },
      defaults: 1,
      people: [],
      connection: "ok",
      features: account.features,
      joinedThrough,
    };
    const people = this.sync.people(detail, stored);
    const sentAfter = this.options.channels.store.messages(channelId, undefined, 1).at(-1)?.sequence ?? 0;
    const bridge: ChannelBridge = {
      roomId: target.id,
      roomName: detail.room.name.slice(0, 100),
      key: newBridgeKey(),
      startAfter: 0,
      sentAfter,
      servers: [],
      paused: detail.room.paused === true,
      room: { ...stored, people, role: people.find((person) => person.you)?.role ?? stored.role },
    };
    yield* this.options.channels
      .setBridge(channelId, () => bridge)
      .pipe(Effect.mapError((failure) => new SharedRoomsError({ cause: failure.cause })));
    this.options.bridge.watch(channelId);
    yield* this.#botWrites.withPermit(this.#publishBots(channelId)).pipe(Effect.ignore);
    this.options.notify();
    return channelId;
  });

  #openRoom(
    account: Account,
    owner: Owner,
    target: { id: string; name: string },
    agentIds: string[],
    guests: SharedRoomGuests,
    { fresh = false, accepted = false } = {},
  ): Effect.Effect<string, SharedRoomsError> {
    return this.#once(
      `room:${target.id}`,
      this.#makeRoom(account, owner, target, agentIds, guests, fresh, accepted),
    ).pipe(Effect.tap((channelId) => this.#addBots(channelId, agentIds, owner, guests)));
  }

  /** Invites each person. One failure leaves the others, and the room stays. */
  readonly #invite = Effect.fn("SharedRoomsService.invite")(function* (
    this: SharedRoomsService,
    account: Account,
    roomId: string,
    people: SharedRoomInvitee[],
  ) {
    const failed: { value: string; reason: SharedRoomInviteFailure }[] = [];
    for (const invitee of people) {
      const value = "contactId" in invitee ? invitee.contactId : invitee.address;
      const reason = yield* this.#inviteOne(account, roomId, invitee).pipe(
        Effect.catch(() => Effect.succeed("failed" as const)),
      );
      if (reason) failed.push({ value, reason });
    }
    return failed;
  });

  readonly #inviteOne = Effect.fn("SharedRoomsService.inviteOne")(function* (
    this: SharedRoomsService,
    account: Account,
    roomId: string,
    invitee: SharedRoomInvitee,
  ): Effect.fn.Return<SharedRoomInviteFailure | null, SharedRoomsError> {
    const failure = (status: number): SharedRoomInviteFailure =>
      status === 404 ? "not-found" : status === 429 ? "limit" : status === 409 ? "already-member" : "failed";
    let userId: string;
    if ("contactId" in invitee) userId = invitee.contactId;
    else {
      const [address, other] = contactAddresses(invitee.address, account.features.includes("handles"));
      if (!address) return "not-found";
      let used = address;
      let reply = yield* this.#call("/contacts", used);
      if (other && reply?.status === 404) {
        used = other;
        reply = yield* this.#call("/contacts", used);
      }
      if (!reply || reply.status >= 400) {
        // The service answers 400 for "cannot add yourself", and for an ID or an alias it cannot read.
        if (reply?.status !== 400) return failure(reply?.status ?? 0);
        return "email" in used || isMe(used, account.me) ? "self" : "not-found";
      }
      userId = (yield* this.#read(decodeContact, reply, "error.team.roomsRequestFailed")).contact.id;
    }
    if (userId === account.me.id) return "self";
    const reply = yield* this.#call(`/rooms/${encodeURIComponent(roomId)}/invites/user`, { user_id: userId });
    if (!reply) return "failed";
    if (reply.status < 400) return null;
    const detail = yield* this.#ask(decodeRoomDetail, `/rooms/${encodeURIComponent(roomId)}`);
    return detail.members.some((member) => member.id === userId) ? "already-member" : failure(reply.status);
  });

  /** The people, the pending invitations and the live links of a room, read again. */
  readonly #people = Effect.fn("SharedRoomsService.people")(function* (this: SharedRoomsService, channelId: string) {
    const { features } = yield* this.#requireAccount();
    // The service can gain or lose features after I joined; the room shows what it can do now.
    yield* this.sync.patch(channelId, (bridge, record) =>
      record.features.join() === features.join() ? bridge : { ...bridge, room: { ...record, features } },
    );
    const { room, root } = yield* this.#linked(channelId);
    yield* this.sync.refreshPeople(channelId);
    let pending: SharedRoomPendingInvite[] = [];
    let links: string[] = [];
    if (room.role === "owner" && room.features.includes("members")) {
      const invites = yield* this.#ask(decodeRoomInvites, `${root}/invites`);
      pending = invites.invites.slice(0, 200).map((invite) => ({
        id: invite.id,
        person: contactOf(invite.invitee),
        expiresAt: invite.expires_at ?? null,
      }));
      links = invites.links.map((link) => String(link.id));
    }
    return { pending, links };
  });

  readonly execute = Effect.fn("SharedRoomsService.execute")(function* (
    this: SharedRoomsService,
    request: SharedRoomsRequest,
    owner: Owner,
  ): Effect.fn.Return<SharedRoomsResult, SharedRoomsError> {
    const account = yield* this.#readAccount();
    if (!account) return { connected: false };
    switch (request.kind) {
      case "state": {
        const invitations = yield* this.#readInvitations();
        return {
          connected: true,
          me: account.me,
          features: account.features,
          invitations,
          open: [...this.#rooms()].map(([roomId, channelId]) => ({ roomId, channelId })),
        };
      }
      case "contacts": {
        const query = request.query ? `?q=${encodeURIComponent(request.query)}` : "";
        const reply = yield* this.#ask(decodeContacts, `/contacts${query}`);
        const contacts: SharedRoomContact[] = reply.contacts.slice(0, 200).map(contactOf);
        return { connected: true, contacts };
      }
      case "alias": {
        if (!account.features.includes("handles")) return yield* refused("error.team.sharedRoomFeatureMissing");
        yield* this.#ask((value) => value, "/me/handle", { handle: request.alias });
        this.#account = null;
        const next = yield* this.#requireAccount();
        return { connected: true, me: next.me, features: next.features };
      }
      case "create": {
        yield* this.#agents(request.agentIds);
        const created = yield* this.#ask(decodeRoom, "/rooms", {
          name: request.name.slice(0, NAME_LIMIT),
          notice: sourceText("status.host.bridgeRoomNotice"),
        });
        const channelId = yield* this.#openRoom(account, owner, created.room, request.agentIds, request.guests, {
          fresh: true,
        });
        const failed = yield* this.#invite(account, created.room.id, request.people);
        return this.#answer(channelId, { channelId, failed });
      }
      case "accept": {
        yield* this.#agents(request.agentIds);
        const accept = Effect.gen({ self: this }, function* () {
          const accepted = yield* this.#ask(
            decodeRoom,
            `/invites/${encodeURIComponent(request.invitationId)}/accept`,
            {},
            "error.team.bridgeInviteInvalid",
          );
          this.#invitations = null;
          return yield* this.#openRoom(account, owner, accepted.room, request.agentIds, request.guests, {
            accepted: true,
          });
        });
        const channelId = yield* this.#once(`invite:${request.invitationId}`, accept);
        yield* this.#addBots(channelId, request.agentIds, owner, request.guests);
        return this.#answer(channelId, { channelId });
      }
      case "decline": {
        yield* this.#ask(
          (value) => value,
          `/invites/${encodeURIComponent(request.invitationId)}/decline`,
          {},
          "error.team.bridgeInviteInvalid",
        );
        this.#invitations = null;
        this.options.notify();
        return { connected: true };
      }
      case "join": {
        yield* this.#agents(request.agentIds);
        const reply = yield* this.#call("/join", { invite: request.link });
        if (!reply) return { connected: false };
        if (reply.status === 403 && waitingForOwner(reply.json))
          return yield* refused("error.team.bridgeWaitingForOwner");
        const joined = yield* this.#read(decodeRoom, reply, "error.team.bridgeInviteInvalid");
        const channelId = yield* this.#openRoom(account, owner, joined.room, request.agentIds, request.guests);
        return this.#answer(channelId, { channelId });
      }
      case "open": {
        yield* this.#agents(request.agentIds);
        const detail = yield* this.#ask(decodeRoomDetail, `/rooms/${encodeURIComponent(request.roomId)}`);
        const channelId = yield* this.#openRoom(account, owner, detail.room, request.agentIds, request.guests);
        return this.#answer(channelId, { channelId });
      }
      case "people": {
        const { pending, links } = yield* this.#people(request.channelId);
        return this.#answer(request.channelId, { pending, links: links.length });
      }
      case "invite": {
        const { bridge } = yield* this.#linked(request.channelId);
        const failed = yield* this.#invite(account, bridge.roomId, request.people);
        // A refresh failure must not discard the result of invitations already sent.
        const people = yield* this.#people(request.channelId).pipe(Effect.option);
        return this.#answer(request.channelId, {
          failed,
          ...(people._tag === "Some" ? { pending: people.value.pending } : {}),
        });
      }
      case "link": {
        const { root } = yield* this.#linked(request.channelId);
        const reply = yield* this.#ask(
          decodeLink,
          `${root}/invite`,
          { uses: LINK_USES, expires_hours: LINK_HOURS },
          "error.team.bridgeInviteOwnerOnly",
        );
        const people = yield* this.#people(request.channelId).pipe(Effect.option);
        return this.#answer(request.channelId, {
          link: reply.invite,
          ...(people._tag === "Some" ? { links: people.value.links.length } : {}),
        });
      }
      case "revoke": {
        const { root } = yield* this.#linked(request.channelId);
        yield* this.#ask((value) => value, `${root}/invites/user/${encodeURIComponent(request.inviteId)}/revoke`, {});
        const { pending } = yield* this.#people(request.channelId);
        return this.#answer(request.channelId, { pending });
      }
      case "revoke-links": {
        const { room, root } = yield* this.#linked(request.channelId);
        if (!room.features.includes("members")) return yield* refused("error.team.sharedRoomFeatureMissing");
        const { links } = yield* this.#people(request.channelId);
        for (const link of links)
          yield* this.#ask((value) => value, `${root}/invites/link/${encodeURIComponent(link)}/revoke`, {});
        return this.#answer(request.channelId, { links: 0 });
      }
      case "remove": {
        const { room, root } = yield* this.#linked(request.channelId);
        if (!room.features.includes("members")) return yield* refused("error.team.sharedRoomFeatureMissing");
        yield* this.#ask((value) => value, `${root}/members/${encodeURIComponent(request.personId)}/remove`, {});
        const { pending, links } = yield* this.#people(request.channelId);
        return this.#answer(request.channelId, { pending, links: links.length });
      }
      case "settings": {
        const { channel } = yield* this.#linked(request.channelId);
        const members = new Set(channel.members.map((member) => member.agentId));
        yield* this.sync.patch(request.channelId, (bridge, room) => ({
          ...bridge,
          room: { ...room, settings: applySharedRoomSettings(room.settings, request.settings, members) },
        }));
        yield* this.#botWrites.withPermit(this.#publishBots(request.channelId)).pipe(Effect.ignore);
        return this.#answer(request.channelId);
      }
      case "rename": {
        const { channel, root } = yield* this.#linked(request.channelId);
        const name = request.name.slice(0, NAME_LIMIT);
        yield* this.#ask((value) => value, `${root}/settings`, { name });
        yield* this.options.channels
          .command(
            {
              type: "save",
              operationId: randomUUID(),
              channelId: channel.id,
              update: true,
              draft: {
                name: channelName(name),
                title: name,
                instructions: channel.instructions,
                members: channel.members,
                leadAgentId: null,
                isolated: true,
              },
            },
            owner,
          )
          .pipe(Effect.mapError((failure) => new SharedRoomsError({ cause: failure.cause })));
        yield* this.sync.refreshPeople(request.channelId).pipe(Effect.ignore);
        return this.#answer(request.channelId);
      }
      case "pause": {
        const { root } = yield* this.#linked(request.channelId);
        yield* this.#ask((value) => value, `${root}/${request.paused ? "pause" : "resume"}`, {});
        yield* this.sync.patch(request.channelId, (bridge) => ({ ...bridge, paused: request.paused }));
        return this.#answer(request.channelId);
      }
      case "leave": {
        yield* this.#leave(request.channelId, owner);
        return { connected: true };
      }
    }
  });

  readonly #leave = Effect.fn("SharedRoomsService.leave")(function* (
    this: SharedRoomsService,
    channelId: string,
    owner: Owner,
  ) {
    const { room, root } = yield* this.#linked(channelId);
    const gone: SharedRoomConnection = "removed";
    // A service without `members` has no way to leave, and an archived chat would still be a member.
    const features = room.connection === gone ? room.features : (yield* this.#requireAccount()).features;
    if (room.connection !== gone && !features.includes("members"))
      return yield* refused("error.team.sharedRoomFeatureMissing");
    // The chat goes to Deleted channels, which a running task refuses. Say so before I leave.
    // A task for another person stops with the leave, so it does not count.
    const mine = this.options.channels.store
      .tasks(channelId)
      .filter((task) => !task.rootTaskId.startsWith(SHARED_ROOM_GUEST_PREFIX));
    if (mine.some((task) => task.state === "running")) return yield* refused("error.backend.channelArchiveRunning");
    if (room.connection !== gone) {
      const reply = yield* this.#call(`${root}/leave`, {});
      // A room that I am not in any more counts as left.
      if (reply && reply.status !== 403 && reply.status !== 404)
        yield* this.#read((value) => value, reply, "error.team.bridgeRoomsRefused");
    }
    yield* this.sync.state(channelId, gone);
    yield* this.options.channels
      .command({ type: "archive", operationId: randomUUID(), channelId }, owner)
      .pipe(Effect.mapError((failure) => new SharedRoomsError({ cause: failure.cause })));
    this.#bots.delete(channelId);
    this.options.notify();
  });

  /** Refuses an agent that this server does not have. */
  #agents(agentIds: string[]) {
    const known = new Set(this.options.agents().map((agent) => agent.id));
    return agentIds.every((id) => known.has(id))
      ? Effect.void
      : Effect.fail(refused("error.backend.channelMemberUnavailable"));
  }
}

/** Which bots a list holds, and which of them others can ask. The order does not count. */
function listKey(bots: readonly SharedRoomAgent[]): string {
  return JSON.stringify(bots.map((bot) => `${bot.id ?? bot.name}:${bot.open}`).sort());
}

function waitingForOwner(json: unknown): boolean {
  return typeof json === "object" && json !== null && "waiting_for_owner" in json && json.waiting_for_owner === true;
}

type ContactAddress = { email: string } | { code: string } | { handle: string };

/**
 * What a person typed to name someone: an email, or with `handles` an ID or an alias. Eight letters
 * and digits with no "@" and no dash can be both, so the answer is each form to try, in order.
 */
function contactAddresses(value: string, handles: boolean): ContactAddress[] {
  const typed = value.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(typed)) return [{ email: typed }];
  if (!handles) return [];
  if (typed.startsWith("@")) return [{ handle: typed.slice(1) }];
  if (/^[0-9a-z]{4}-[0-9a-z]{4}$/iu.test(typed)) return [{ code: typed }];
  // An ID has no "u": its letters are Crockford base32.
  if (/^[0-9a-tv-z]{8}$/iu.test(typed)) return [{ code: typed }, { handle: typed }];
  return [{ handle: typed }];
}

function isMe(address: ContactAddress, me: SharedRoomMe): boolean {
  const plain = (value: string) => value.replaceAll("-", "").toLowerCase();
  if ("code" in address) return me.code !== null && plain(address.code) === plain(me.code);
  return "handle" in address && me.handle !== null && address.handle.toLowerCase() === me.handle.toLowerCase();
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
