/**
 * The two directions of a shared room, on the transport of `ChannelBridgeService`: what a wait of the
 * room brings (messages, people, connection, files) and what one channel message becomes in the room.
 * The author of a message comes from the service's own author fields, never from the footer: the
 * footer only tells this link's own posts apart and is cut from the text.
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename } from "node:path";
import {
  bridgedBody,
  bridgedChannelAuthor,
  type ChannelBridge,
  parseBridgedRoomMessage,
  ROOMS_SERVER_KEY,
  roomsAgentName,
  storedBridge,
} from "@pokebots/contracts/channel-bridge";
import {
  chatTagReferences,
  expandChatTagReferences,
  serializeChatTagReference,
} from "@pokebots/contracts/chat-tag-references";
import type { AttachmentSummary, Channel, ChannelMessage } from "@pokebots/contracts/ipc";
import type { AvatarColor, AvatarHue } from "@pokebots/contracts/ipc-agent-identity";
import {
  readRoomRecipientAddress,
  roomRecipientAddress,
  SHARED_ROOM_AGENT_LIMIT,
  SHARED_ROOM_FILE_BYTES,
  SHARED_ROOM_LOOK_LIMIT,
  SHARED_ROOM_PEOPLE_LIMIT,
  type SharedRoomPerson,
  sharedThumbnail,
} from "@pokebots/contracts/shared-rooms";
import { type StoredSharedRoom, storedSharedRoom } from "@pokebots/contracts/shared-rooms-stored";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Schema } from "effect";
import { sharedPersonName } from "../backend/channel-history";
import type { ChannelService } from "../backend/channel-service";
import type { MailboxStore } from "../backend/mailbox-store";
import { roomMessageIdOf } from "../backend/shared-room-threads";
import type { SharedRoomTransport } from "./channel-bridge-service";
import type { RoomsCallInput, RoomsCallReply, RoomsFileInput, RoomsFileReply } from "./rooms-service";
import {
  decodeMessages,
  decodeRoomDetail,
  decodeUploaded,
  labelTag,
  type RoomMessage,
  roomAuthor,
} from "./shared-rooms-api";

const logger = createPokebotsLogger("shared-rooms");

/** A mention older than this when it arrives shows, and starts nothing. */
const LATE_MS = 24 * 60 * 60_000;
const NOTES = {
  joined: "status.host.sharedRoomJoined",
  left: "status.host.sharedRoomLeft",
  removed: "status.host.sharedRoomMemberRemoved",
  "owner-changed": "status.host.sharedRoomNewOwner",
} as const;

export class SharedRoomsError extends Schema.TaggedError<SharedRoomsError>()("SharedRoomsError", {
  cause: Schema.Defect(),
}) {}

export interface SharedRoomsHost {
  rooms: {
    call: (input: RoomsCallInput) => Effect.Effect<RoomsCallReply | null, unknown>;
    file: (input: RoomsFileInput) => Effect.Effect<RoomsFileReply | null, unknown>;
  };
  channels: ChannelService;
  mailbox: MailboxStore;
  agents: () => readonly {
    id: string;
    name: string;
    avatarSeed?: string;
    avatarHue?: AvatarHue | null;
    avatarColor?: AvatarColor | null;
  }[];
  /** Folders of this computer whose paths never leave it in a message. */
  privateRoots: () => readonly string[];
}

/** A URL stays as it is: its path is not a path of this computer. */
const URL_PATTERN = /([a-z][a-z0-9+.-]+:\/\/[^\s"'`<>)\]]*)/giu;
/** The usual private places, a drive letter and the home shortcut. Each needs a separator after it. */
const PRIVATE_PLACES = String.raw`(?:\/(?:home|Users|root|tmp|var|srv|opt|private|data)|[A-Za-z]:|~)[\\/]`;
/** A path starts after one of these, never in the middle of a word. */
const BEFORE_PATH = "(?<=^|[\\s\"'`(\\[{<=:,])";

const lastName = (path: string) =>
  path
    .replace(/\\ /gu, " ")
    .replace(/[\\/]+$/u, "")
    .split(/[\\/]/u)
    .at(-1) ?? "";

/** The text of a message as it goes to other servers: tags as words, and no path of this computer. */
export function outgoingSharedText(value: string, privateRoots: readonly string[]): string {
  const text = expandChatTagReferences(value)
    .replace(/!?\[([^\]\n]*)\]\((?!https?:|mailto:)[^)\n]*\)/giu, "$1")
    .replace(/file:\/\/\S+/giu, "");
  const literal = (path: string) => path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const roots = [...privateRoots, homedir()]
    .map((root) => root.replace(/[\\/]+$/u, ""))
    .filter((root) => root.length > 1)
    .flatMap((root) => (root.includes(" ") ? [root, root.replaceAll(" ", "\\ ")] : [root]))
    .sort((a, b) => b.length - a.length)
    // A root ends at a separator or where the word ends: "/data" is not the start of "/database".
    .map((root) => `${literal(root)}(?=[\\\\/]|$|[\\s"'\`)\\]}>,;:!?]|\\.(?:\\s|$))`);
  const start = `(?:${[...roots, PRIVATE_PLACES].join("|")})`;
  // In quotes or backticks, a path can have spaces.
  const quoted = new RegExp(`(?<![\\p{L}\\p{N}])(["'\`])(${start}(?:(?!\\1)[^\\n])*)\\1`, "gu");
  const plain = new RegExp(`${BEFORE_PATH}${start}(?:\\\\ |[^\\s"'\`()\\[\\]{}<>])*`, "gu");
  return text
    .split(URL_PATTERN)
    .map((part, index) =>
      index % 2
        ? part
        : part
            .replace(quoted, (_match, quote: string, path: string) => `${quote}${lastName(path)}${quote}`)
            .replace(plain, (match) => {
              // The punctuation of the sentence stays.
              const path = match.replace(/[.,;:!?]+$/u, "");
              return `${lastName(path)}${match.slice(path.length)}`;
            }),
    )
    .join("");
}

/**
 * Keep a picked recipient on the wire. The enclosing parentheses stop older hosts from taking
 * the label as a plain mention. A tag still tells those hosts this was an addressed message.
 */
export function outgoingRoomRecipients(
  text: string,
  privateRoots: readonly string[],
  localRecipient?: (id: string) => string | undefined,
): string {
  let cursor = 0;
  let result = "";
  for (const tag of chatTagReferences(text)) {
    if (tag.kind !== "agent") continue;
    const target = readRoomRecipientAddress(tag.id) ? tag.id : localRecipient?.(tag.id);
    if (!target) continue;
    result += outgoingSharedText(text.slice(cursor, tag.start), privateRoots);
    result += serializeChatTagReference("agent", `(${outgoingSharedText(tag.name, privateRoots)})`, target);
    cursor = tag.end;
  }
  return result + outgoingSharedText(text.slice(cursor), privateRoots);
}

function incomingRoomRecipients(text: string): string {
  for (const tag of chatTagReferences(text).reverse()) {
    if (tag.kind === "agent" && readRoomRecipientAddress(tag.id) && tag.name.startsWith("(") && tag.name.endsWith(")"))
      text =
        text.slice(0, tag.start) +
        serializeChatTagReference("agent", tag.name.slice(1, -1), tag.id) +
        text.slice(tag.end);
  }
  return text;
}

export class SharedRoomsSync implements SharedRoomTransport {
  /** What runs after the channel of a shared room changes, such as the list of my agents. */
  onChanged: (channelId: string) => void = () => {};
  readonly #uploads = new Map<string, string>();

  constructor(readonly host: SharedRoomsHost) {}

  changed(channelId: string): void {
    this.onChanged(channelId);
  }

  #read(channelId: string): { channel: Channel; bridge: ChannelBridge; room: StoredSharedRoom } | null {
    if (!this.host.channels.store.exists(channelId)) return null;
    const channel = this.host.channels.store.get(channelId);
    const bridge = storedBridge(channel);
    const room = storedSharedRoom(channel);
    return bridge && room ? { channel, bridge, room } : null;
  }

  readonly patch = Effect.fn("SharedRoomsSync.patch")(function* (
    this: SharedRoomsSync,
    channelId: string,
    change: (bridge: ChannelBridge, room: StoredSharedRoom) => ChannelBridge,
  ) {
    yield* this.host.channels
      .setBridge(channelId, (bridge) => (bridge?.room ? change(bridge, bridge.room) : bridge))
      .pipe(Effect.mapError((failure) => new SharedRoomsError({ cause: failure.cause })));
  });

  state(channelId: string, connection: "ok" | "offline" | "signed-out" | "removed"): Effect.Effect<void> {
    return this.patch(channelId, (bridge, room) => ({ ...bridge, room: { ...room, connection } })).pipe(Effect.ignore);
  }

  /** Reads the people of the room again, and its name and pause. */
  readonly refreshPeople = Effect.fn("SharedRoomsSync.refreshPeople")(function* (
    this: SharedRoomsSync,
    channelId: string,
  ) {
    const found = this.#read(channelId);
    if (!found) return;
    const reply = yield* this.host.rooms
      .call({ path: `/rooms/${encodeURIComponent(found.bridge.roomId)}` })
      .pipe(Effect.mapError((cause) => new SharedRoomsError({ cause })));
    if (!reply) return;
    if (reply.status === 403 || reply.status === 404) return yield* this.state(channelId, "removed");
    if (reply.status >= 400) return;
    const detail = decodeRoomDetail(reply.json);
    yield* this.patch(channelId, (bridge, room) => {
      const people = this.people(detail, room);
      const me = people.find((person) => person.you);
      return {
        ...bridge,
        roomName: detail.room.name.slice(0, 100),
        paused: detail.room.paused === true,
        room: { ...room, people, role: me?.role ?? room.role },
      };
    });
  });

  people(detail: ReturnType<typeof decodeRoomDetail>, room: StoredSharedRoom): SharedRoomPerson[] {
    const bots = room.features.includes("bots");
    return detail.members.slice(0, SHARED_ROOM_PEOPLE_LIMIT).map((member) => {
      const you = member.id === room.me.id;
      return {
        ...sharedThumbnail(member.avatar),
        id: member.id.slice(0, 128),
        name: member.name.slice(0, 120),
        tag: (member.tag ?? labelTag(member.label)).slice(0, 16),
        role: member.role === "owner" ? "owner" : "member",
        you,
        online: member.online ?? null,
        // Without the list from the service, the agents seen writing stay.
        agents: bots
          ? (member.bots ?? []).slice(0, SHARED_ROOM_AGENT_LIMIT).map((bot) => ({
              ...sharedThumbnail(bot.avatarUrl),
              ...(bot.id && bot.id.length <= 128 ? { id: bot.id } : {}),
              name: bot.name.slice(0, 80),
              open: bot.open === true,
              // Untrusted and only for the picture: a long one is dropped, the reader checks the rest.
              ...(bot.look && bot.look.length <= SHARED_ROOM_LOOK_LIMIT ? { look: bot.look } : {}),
            }))
          : (room.people.find((person) => person.id === member.id)?.agents ?? []),
      };
    });
  }

  readonly receive = Effect.fn("SharedRoomsSync.receive")(function* (
    this: SharedRoomsSync,
    channelId: string,
    json: unknown,
    since: number,
  ) {
    const reply = decodeMessages(json);
    let found = this.#read(channelId);
    if (!found) return since;
    const paused = reply.room?.paused === true;
    const name = reply.room?.name.slice(0, 100) ?? found.bridge.roomName;
    const renamed = name !== found.bridge.roomName;
    const reconnected = found.room.connection !== "ok";
    if (reconnected || paused !== found.bridge.paused || renamed) {
      yield* this.patch(channelId, (bridge, room) => ({
        ...bridge,
        roomName: name,
        paused,
        room: { ...room, connection: "ok" },
      }));
    }
    const messages = reply.messages.filter((message) => message.id > since).sort((a, b) => a.id - b.id);
    if (reconnected || messages.some((message) => message.kind === "system")) yield* this.refreshPeople(channelId);
    let through = since;
    for (const message of messages) {
      found = this.#read(channelId);
      if (!found || found.channel.archived || found.room.connection === "removed") break;
      if (message.kind === "system") yield* this.#note(found, message);
      else yield* this.#show(found, message);
      through = message.id;
    }
    return through;
  });

  readonly #note = Effect.fn("SharedRoomsSync.note")(function* (
    this: SharedRoomsSync,
    { channel, bridge, room }: { channel: Channel; bridge: ChannelBridge; room: StoredSharedRoom },
    message: RoomMessage,
  ) {
    const event = message.event;
    const person = event?.user;
    // An event from before the join, such as an earlier removal, never changes my state.
    if (!event || message.id <= room.joinedThrough) return;
    if (event.type === "removed" && person?.id === room.me.id) return yield* this.state(channel.id, "removed");
    if (event.type === "renamed") {
      return yield* this.host.channels.sharedNote({
        channelId: channel.id,
        roomMessageId: message.id,
        text: sourceText("status.host.sharedRoomRenamed", { name: bridge.roomName }),
      });
    }
    const key = Object.entries(NOTES).find(([type]) => type === event.type)?.[1];
    if (!key || !person) return;
    yield* this.host.channels.sharedNote({
      channelId: channel.id,
      roomMessageId: message.id,
      text: sourceText(key, { person: person.name }),
    });
  });

  readonly #show = Effect.fn("SharedRoomsSync.show")(function* (
    this: SharedRoomsSync,
    { channel, bridge, room }: { channel: Channel; bridge: ChannelBridge; room: StoredSharedRoom },
    message: RoomMessage,
  ) {
    const operation = `channels:bridge-in:${channel.id}:${message.id}`;
    if (this.host.channels.store.database.commandResult(operation) !== undefined) return;
    const parsed = parseBridgedRoomMessage(message);
    const footer = parsed.key !== ROOMS_SERVER_KEY;
    const verified = roomAuthor(message);
    const you = message.author_id
      ? message.author_id === room.me.id
      : verified.tag === room.me.tag && verified.name === room.me.name;
    // My own post of this link. A footer alone does not make a message mine.
    if (you && parsed.key === bridge.key) return;
    const kind = verified.agent ? "agent" : "person";
    const base = bridgedChannelAuthor({
      ...parsed,
      kind: verified.agent ? "a" : "p",
      sender: `${verified.agent ?? ""}|${message.author_id ?? verified.tag}|${verified.name}`,
    });
    // Without system events from the service, a new person shows when they first write.
    const isWriter = (person: SharedRoomPerson) =>
      message.author_id
        ? person.id === message.author_id
        : person.tag === verified.tag && person.name === verified.name;
    if (!room.people.some(isWriter)) yield* this.refreshPeople(channel.id).pipe(Effect.ignore);
    const current = this.#read(channel.id)?.room ?? room;
    const writer = current.people.find(isWriter);
    const look =
      you || !verified.agent
        ? undefined
        : writer?.agents.find((agent) => (message.bot_id ? agent.id === message.bot_id : agent.name === verified.agent))
            ?.look;
    // A person can take the name of another one: then the chat shows the tag of their account too.
    const personName = (you ? verified.name : sharedPersonName(verified, current)).slice(0, 120);
    const author = {
      kind: base.kind,
      id: base.id,
      name: (verified.agent ? `${verified.agent} · ${personName}` : personName).slice(0, 120),
      shared: {
        name: (verified.agent ?? personName).slice(0, 120),
        ...(verified.agent ? { owner: personName } : {}),
        kind,
        ...(you ? { you: true } : {}),
        ...(look ? { look } : {}),
      },
    } as const;
    const text = incomingRoomRecipients(footer ? parsed.text : message.body.trim());
    if (verified.agent && !room.features.includes("bots")) yield* this.#seen(channel.id, verified);
    const messageId = randomUUID();
    const files = yield* this.#download(channel.id, messageId, bridge.roomId, message.files ?? []);
    const shown = [text, ...files.missing.map((name) => sourceText("status.host.sharedRoomFileUnavailable", { name }))]
      .filter(Boolean)
      .join("\n");
    if (!shown && !files.attachments.length) return;
    const at = message.at ? Date.parse(message.at) : Number.NaN;
    yield* this.host.channels.receiveShared({
      channelId: channel.id,
      roomMessageId: message.id,
      ...(message.thread === undefined ? {} : { thread: message.thread }),
      messageId,
      author,
      text: shown,
      createdAt: Number.isNaN(at) ? null : new Date(at).toISOString(),
      attachments: files.attachments,
      quiet: message.id <= room.joinedThrough || Date.now() - at > LATE_MS,
    });
  });

  /** Without the `bots` list, an agent that writes is one that its person brought. */
  #seen(channelId: string, author: { agent: string | null; name: string; tag: string }) {
    return this.patch(channelId, (bridge, room) => ({
      ...bridge,
      room: {
        ...room,
        people: room.people.map((person) =>
          !person.you &&
          author.agent &&
          person.tag === author.tag &&
          person.name === author.name &&
          !person.agents.some((bot) => bot.name === author.agent)
            ? {
                ...person,
                agents: [...person.agents, { name: author.agent.slice(0, 80), open: true }].slice(
                  -SHARED_ROOM_AGENT_LIMIT,
                ),
              }
            : person,
        ),
      },
    })).pipe(Effect.ignore);
  }

  /** The files of a room message as attachments of the channel. A file that fails is named instead. */
  readonly #download = Effect.fn("SharedRoomsSync.download")(function* (
    this: SharedRoomsSync,
    channelId: string,
    messageId: string,
    roomId: string,
    files: readonly { id: string; name: string; mime: string; size: number }[],
  ) {
    const missing: string[] = [];
    const drafts: string[] = [];
    for (const file of files.slice(0, 10)) {
      const name = basename(file.name.replaceAll("\\", "/")).slice(0, 200) || "file";
      const stored = yield* Effect.gen({ self: this }, function* () {
        if (file.size > SHARED_ROOM_FILE_BYTES) return null;
        const reply = yield* this.host.rooms.file({
          path: `/rooms/${encodeURIComponent(roomId)}/files/${encodeURIComponent(file.id)}`,
          maxBytes: SHARED_ROOM_FILE_BYTES,
        });
        if (!reply || reply.status >= 400) return null;
        const [draft] = yield* this.host.mailbox.prepareImportedAttachments(
          [],
          [{ name, mimeType: file.mime, bytes: reply.bytes }],
        );
        return draft?.id ?? null;
      }).pipe(Effect.catchCause(() => Effect.succeed(null)));
      if (stored) drafts.push(stored);
      else missing.push(name);
    }
    let attachments: AttachmentSummary[] = [];
    if (drafts.length) {
      attachments = yield* this.host.mailbox
        .commitChannelAttachments({ channelId, messageId, text: "", draftIds: drafts })
        .pipe(
          Effect.map((committed) => committed.attachments),
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              logger.warn("The files of a room message could not be kept.", { channelId, cause: String(cause) });
              missing.push(...files.map((file) => file.name));
              return [];
            }),
          ),
        );
    }
    return { attachments, missing };
  });

  readonly outbound = Effect.fn("SharedRoomsSync.outbound")(function* (
    this: SharedRoomsSync,
    channelId: string,
    entry: ChannelMessage,
    kind: "p" | "a",
    sender: string,
    text: string,
  ) {
    const found = this.#read(channelId);
    if (!found) return null;
    const { channel, bridge, room } = found;
    // A reply waits until the room has the message of its thread. In the main chat it would stand alone.
    const thread = entry.threadRootId
      ? roomMessageIdOf(this.host.channels.store, channelId, entry.threadRootId)
      : undefined;
    if (thread === null) return null;
    const root = `/rooms/${encodeURIComponent(bridge.roomId)}`;
    const files: string[] = [];
    const names: string[] = [];
    for (const attachment of room.features.includes("files") ? (entry.message.attachments ?? []) : []) {
      const cacheKey = `${bridge.key}:${attachment.id}`;
      let fileId = this.#uploads.get(cacheKey);
      if (!fileId) {
        // Only a file that the channel store holds for this message, never a path from its text.
        const local = yield* this.host.mailbox.resolveAttachment(attachment.id);
        if (!local || attachment.size > SHARED_ROOM_FILE_BYTES) continue;
        const bytes = yield* Effect.tryPromise({
          try: () => readFile(local.path),
          catch: (cause) => new SharedRoomsError({ cause }),
        });
        const reply = yield* this.host.rooms.file({
          path: `${root}/files?name=${encodeURIComponent(attachment.name)}&mime=${encodeURIComponent(local.mimeType)}`,
          bytes,
          maxBytes: 100_000,
        });
        // A file the service refuses is left out. A service that is down holds the message.
        if (reply && reply.status >= 400 && reply.status < 500 && reply.status !== 429) continue;
        if (!reply || reply.status >= 400)
          return yield* new SharedRoomsError({ cause: new Error(sourceText("error.team.roomsRequestFailed")) });
        fileId = decodeUploaded(JSON.parse(reply.bytes.toString("utf8"))).file.id;
        this.#uploads.set(cacheKey, fileId);
      }
      files.push(fileId);
      names.push(attachment.name);
    }
    const localAgents = channel.members.map((member) => member.agentId);
    const out =
      outgoingRoomRecipients(text, this.host.privateRoots(), (id) =>
        kind === "p" && localAgents.includes(id)
          ? roomRecipientAddress(room.me.id, { id, name: "", open: true })
          : undefined,
      ).trim() || names.join(", ");
    if (!out) return null;
    // Rooms accepts the ID only with its owner's current, exact bot name.
    const agent = kind === "a" ? roomsAgentName(sender) : undefined;
    const botId =
      agent && room.features.includes("bots") && localAgents.includes(entry.author.id)
        ? room.people
            .find((person) => person.id === room.me.id)
            ?.agents.find((bot) => bot.id === entry.author.id && bot.name === agent)?.id
        : undefined;
    return {
      path: `${root}/messages`,
      body: {
        body: bridgedBody(kind, bridge.key, sender, room.me.name, out),
        ...(botId ? { bot_id: botId } : {}),
        ...(files.length ? { files } : {}),
        ...(thread ? { thread } : {}),
      },
      ...(room.features.includes("once") ? { once: `${bridge.key}:${entry.id}`.slice(-80) } : {}),
      ...(agent ? { agent } : {}),
    } satisfies RoomsCallInput;
  });
}
