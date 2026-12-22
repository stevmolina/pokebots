import { isBoundedString, isIdentifier } from "./ipc-bounded-values";
import { type DynamicRecord, isDynamicRecord, isString } from "./runtime-values";
import type { StoredSharedRoom } from "./shared-rooms-stored";

/**
 * A bridged channel: a channel linked to a room on Rooms (rooms.mcpbox.dev), so that people and agents
 * on other Pokebots servers talk in it. Each server keeps its own channel. A message written in the
 * channel goes to the room, and a room message from another server shows in the channel.
 *
 * A message that a server posts in the room ends with a footer that names its sender, its server and
 * the key of that server's link (`bridgeFooter`). Another server reads the footer to show the sender
 * and the server (`parseBridgedRoomMessage`), and a server skips the messages that carry its own key.
 */
export const CHANNEL_BRIDGE_SERVER_LIMIT = 16;
export const CHANNEL_BRIDGE_MEMBER_LIMIT = 24;
const NAME_LIMIT = 80;
const ROOM_ID_LIMIT = 128;
const ROOM_NAME_LIMIT = 100;
/** A link key, or `rooms` for the people and agents that write in Rooms itself. */
const KEY = /^(?:[0-9a-f]{12}|rooms)$/u;

/** Another server in the room, as the messages of the room show it. */
export interface ChannelBridgeServer {
  /** The key of that server's link. It also seeds the server's mark. */
  key: string;
  name: string;
  /** The people and agents that wrote from that server, newest last. */
  members: string[];
}

/** What a client reads of a link: the room, the other servers, and whether the room paused. */
export interface ChannelBridgeView {
  roomId: string;
  roomName: string;
  /** The other servers seen in the room, in the order they arrived. */
  servers: ChannelBridgeServer[];
  /** The room refused the agents' posts: its loop cap paused it. A person resumes it in Rooms. */
  paused: boolean;
}

/** The link of a channel to a room. The host keeps it in the channel record; a client reads the view. */
export interface ChannelBridge extends ChannelBridgeView {
  /** This server's key: each message it posts names it, so it never reads its own posts back. */
  key: string;
  /** Room messages up to this id came before the link. The channel does not show them. */
  startAfter: number;
  /** Channel messages up to this sequence came before the link. They are not posted. */
  sentAfter: number;
  /** A shared room keeps its own record here (`shared-rooms-stored.ts`). A client never reads it. */
  room?: StoredSharedRoom;
}

export function channelBridgeView(bridge: ChannelBridgeView): ChannelBridgeView {
  return { roomId: bridge.roomId, roomName: bridge.roomName, servers: bridge.servers, paused: bridge.paused };
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isChannelBridgeServer(value: unknown): value is ChannelBridgeServer {
  return (
    isDynamicRecord(value) &&
    isString(value.key) &&
    KEY.test(value.key) &&
    isBoundedString(value.name, NAME_LIMIT) &&
    Array.isArray(value.members) &&
    value.members.length <= CHANNEL_BRIDGE_MEMBER_LIMIT &&
    value.members.every((member) => isBoundedString(member, NAME_LIMIT))
  );
}

function isServers(value: unknown): value is ChannelBridgeServer[] {
  return Array.isArray(value) && value.length <= CHANNEL_BRIDGE_SERVER_LIMIT && value.every(isChannelBridgeServer);
}

export function isChannelBridgeView(value: unknown): value is ChannelBridgeView {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.roomId) &&
    value.roomId.length <= ROOM_ID_LIMIT &&
    isBoundedString(value.roomName, ROOM_NAME_LIMIT) &&
    typeof value.paused === "boolean" &&
    isServers(value.servers)
  );
}

export function isChannelBridge(value: unknown): value is ChannelBridge {
  return (
    isDynamicRecord(value) &&
    isString(value.key) &&
    KEY.test(value.key) &&
    isCount(value.startAfter) &&
    isCount(value.sentAfter) &&
    isChannelBridgeView(value)
  );
}

/** The host's record of a channel's link, or null when the channel has none or a client's view only. */
export function storedBridge(channel: { bridge?: ChannelBridgeView | undefined }): ChannelBridge | null {
  return isChannelBridge(channel.bridge) ? channel.bridge : null;
}

/** A link this version cannot read is left out: the channel stays readable, and unlinked. */
export function readableBridge(channel: DynamicRecord | undefined): DynamicRecord | undefined {
  if (!channel || channel.bridge === undefined || isChannelBridgeView(channel.bridge)) return channel;
  const { bridge: _unreadable, ...rest } = channel;
  return rest;
}

/** `p`: a person wrote it. `a`: an agent. `j`: a server added the channel. `l`: a server left. */
export type BridgedKind = "p" | "a" | "j" | "l";

const SEPARATOR = " · ";

/** One line, no footer marker, at most `NAME_LIMIT` characters. */
function footerName(value: string): string {
  return (
    value
      .replace(/[\r\n]+/gu, " ")
      .replace(/\[pb:/gu, "[pb ")
      .trim()
      .slice(0, NAME_LIMIT) || "?"
  );
}

/** The footer of a message that this server posts in the room. */
export function bridgeFooter(kind: BridgedKind, key: string, sender: string, server: string): string {
  return `\n\n[pb:${kind}:${key}] ${footerName(sender)}${SEPARATOR}${footerName(server)}`;
}

/** Rooms refuses a body over 8000 characters. The text is cut before the footer is added. */
export const BRIDGED_TEXT_LIMIT = 7000;

export function bridgedBody(kind: BridgedKind, key: string, sender: string, server: string, text: string): string {
  const trimmed = text.trim();
  const body = trimmed.length > BRIDGED_TEXT_LIMIT ? `${trimmed.slice(0, BRIDGED_TEXT_LIMIT - 1)}…` : trimmed;
  return `${body}${bridgeFooter(kind, key, sender, server)}`;
}

export interface BridgedRoomMessage {
  kind: BridgedKind;
  /** The key of the server that posted it. `rooms` for a message written in Rooms itself. */
  key: string;
  sender: string;
  server: string;
  text: string;
}

const BRIDGED_KINDS: readonly BridgedKind[] = ["p", "a", "j", "l"];
const FOOTER = /\n\n\[pb:([pajl]):([0-9a-f]{12})\] ([^\n]+)$/u;

/**
 * The sender, the server and the text of a room message. A message without a footer was written in
 * Rooms itself, by a person or an agent there: its server is "Rooms", and its sender the Rooms author.
 */
export function parseBridgedRoomMessage(message: { author: string; kind: string; body: string }): BridgedRoomMessage {
  const match = FOOTER.exec(message.body);
  const kind = BRIDGED_KINDS.find((candidate) => candidate === match?.[1]);
  if (kind && match?.[2] && match[3]) {
    const names = match[3];
    const at = names.lastIndexOf(SEPARATOR);
    const sender = at < 0 ? names : names.slice(0, at);
    const server = at < 0 ? "" : names.slice(at + SEPARATOR.length);
    return {
      kind,
      key: match[2],
      sender: sender.trim() || "?",
      server: server.trim() || "?",
      text: message.body.slice(0, match.index).trim(),
    };
  }
  return {
    kind: message.kind === "agent" ? "a" : "p",
    key: ROOMS_SERVER_KEY,
    sender: footerName(message.author),
    server: "Rooms",
    text: message.body.trim(),
  };
}

/** The server key of messages written in Rooms itself. */
export const ROOMS_SERVER_KEY = "rooms";

/** A random key for a new link. */
export function newBridgeKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const AUTHOR_PREFIX = "room:";

function nameHash(name: string): string {
  // FNV-1a: a short stable id for a sender name. Not a secret.
  let hash = 0x811c9dc5;
  for (const char of name) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * The author of a channel message that came through the room. The id starts with `room:`, so no
 * check reads it as a person of this server, and its name is `<sender> · <server>`. A client that
 * does not know bridged channels shows that name as it is.
 */
export function bridgedChannelAuthor(message: BridgedRoomMessage): {
  kind: "member" | "agent";
  id: string;
  name: string;
} {
  const kind = message.kind === "a" ? "agent" : "member";
  return {
    kind,
    id: `${AUTHOR_PREFIX}${message.key}:${message.kind === "a" ? "a" : "p"}:${nameHash(message.sender)}`,
    name: `${message.sender}${SEPARATOR}${message.server}`.slice(0, 120),
  };
}

export function isBridgedAuthorId(id: string): boolean {
  return id.startsWith(AUTHOR_PREFIX);
}

/** The sender and the server of a channel author that came through the room, or null for another author. */
export function bridgedAuthorOrigin(author: {
  id: string;
  name: string;
}): { sender: string; server: string; serverKey: string } | null {
  if (!isBridgedAuthorId(author.id)) return null;
  const serverKey = author.id.slice(AUTHOR_PREFIX.length).split(":")[0] ?? "";
  const at = author.name.lastIndexOf(SEPARATOR);
  if (at < 0) return { sender: author.name, server: "Rooms", serverKey };
  return { sender: author.name.slice(0, at), server: author.name.slice(at + SEPARATOR.length), serverKey };
}

/** A Rooms agent name: 1 to 40 letters, digits, spaces, `-`, `_` or `.`. */
export function roomsAgentName(name: string): string {
  const clean = name
    .replace(/[^\p{L}\p{N} ._-]+/gu, " ")
    .split(/\s+/u)
    .filter(Boolean)
    .join(" ")
    .slice(0, 40)
    .trim();
  return clean || "Agent";
}

/** What the channel settings ask the host to do with the link. */
export type ChannelBridgeRequest =
  | { kind: "rooms" }
  | { kind: "link"; channelId: string; roomId: string }
  | { kind: "create"; channelId: string; roomName: string }
  | { kind: "invite"; channelId: string }
  | { kind: "unlink"; channelId: string }
  | { kind: "join"; invite: string; agentIds: string[] };

export interface ChannelBridgeRoom {
  id: string;
  name: string;
}

export interface ChannelBridgeResult {
  /** False when the host has no Rooms sign-in. */
  connected: boolean;
  rooms?: ChannelBridgeRoom[];
  /** The link after `link`, `create`; null after `unlink`. */
  bridge?: ChannelBridgeView | null;
  /** The invite link after `invite`. */
  invite?: string;
  /** The new channel after `join`. */
  channelId?: string;
}

const INVITE_LIMIT = 2048;

export function decodeChannelBridgeRequest(value: unknown): ChannelBridgeRequest {
  if (!isDynamicRecord(value) || !isString(value.kind)) throw new Error("Invalid channel bridge request.");
  const channelId = () => {
    if (!isIdentifier(value.channelId)) throw new Error("Invalid channel bridge request.");
    return value.channelId;
  };
  switch (value.kind) {
    case "rooms":
      return { kind: "rooms" };
    case "link":
      if (!isIdentifier(value.roomId) || value.roomId.length > ROOM_ID_LIMIT)
        throw new Error("Invalid channel bridge request.");
      return { kind: "link", channelId: channelId(), roomId: value.roomId };
    case "create":
      if (!isBoundedString(value.roomName, ROOM_NAME_LIMIT) || !value.roomName.trim())
        throw new Error("Invalid channel bridge request.");
      return { kind: "create", channelId: channelId(), roomName: value.roomName.trim() };
    case "invite":
    case "unlink":
      return { kind: value.kind, channelId: channelId() };
    case "join":
      if (
        !isBoundedString(value.invite, INVITE_LIMIT) ||
        !value.invite.trim() ||
        !Array.isArray(value.agentIds) ||
        value.agentIds.length > 100 ||
        !value.agentIds.every(isIdentifier)
      )
        throw new Error("Invalid channel bridge request.");
      return { kind: "join", invite: value.invite.trim(), agentIds: [...new Set(value.agentIds)] };
  }
  throw new Error("Invalid channel bridge request.");
}

export function decodeChannelBridgeResult(value: unknown): ChannelBridgeResult {
  if (!isDynamicRecord(value) || typeof value.connected !== "boolean")
    throw new Error("Invalid channel bridge result.");
  const result: ChannelBridgeResult = { connected: value.connected };
  if (value.rooms !== undefined) {
    if (
      !Array.isArray(value.rooms) ||
      value.rooms.length > 500 ||
      !value.rooms.every(
        (room) =>
          isDynamicRecord(room) &&
          isIdentifier(room.id) &&
          room.id.length <= ROOM_ID_LIMIT &&
          isBoundedString(room.name, ROOM_NAME_LIMIT),
      )
    )
      throw new Error("Invalid channel bridge result.");
    result.rooms = value.rooms.map((room) => ({ id: String(room.id), name: String(room.name) }));
  }
  if (value.bridge !== undefined) {
    if (value.bridge !== null && !isChannelBridgeView(value.bridge)) throw new Error("Invalid channel bridge result.");
    result.bridge = value.bridge === null ? null : channelBridgeView(value.bridge);
  }
  if (value.invite !== undefined) {
    if (!isBoundedString(value.invite, INVITE_LIMIT)) throw new Error("Invalid channel bridge result.");
    result.invite = value.invite;
  }
  if (value.channelId !== undefined) {
    if (!isIdentifier(value.channelId)) throw new Error("Invalid channel bridge result.");
    result.channelId = value.channelId;
  }
  return result;
}

/**
 * The servers of a link with the sender of `message` in them: a new server at the end, a new name
 * last in its server. A server that left goes. The lists stay bounded: the oldest go first.
 */
export function withBridgedServer(
  servers: readonly ChannelBridgeServer[],
  message: BridgedRoomMessage,
): ChannelBridgeServer[] {
  if (message.kind === "l") return servers.filter((server) => server.key !== message.key);
  const names =
    message.kind === "j"
      ? message.sender
          .split(", ")
          .map((name) => name.trim())
          .filter(Boolean)
      : [message.sender];
  const found = servers.find((server) => server.key === message.key);
  const name = message.key === ROOMS_SERVER_KEY ? "Rooms" : message.server.slice(0, 80);
  const members = [...(found?.members ?? []).filter((member) => !names.includes(member)), ...names]
    .map((member) => member.slice(0, 80))
    .slice(-CHANNEL_BRIDGE_MEMBER_LIMIT);
  const updated = { key: message.key, name, members };
  const others = servers.filter((server) => server.key !== message.key);
  return found
    ? servers.map((server) => (server.key === message.key ? updated : server))
    : [...others, updated].slice(-CHANNEL_BRIDGE_SERVER_LIMIT);
}
