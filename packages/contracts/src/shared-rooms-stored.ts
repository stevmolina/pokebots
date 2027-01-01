/**
 * The stored form of a shared room, and what a client reads of it. The host keeps the record in the
 * channel as `bridge.room`, so an older build still reads the channel as a bridged channel. A client
 * gets the `room` view and the `author.shared` data instead, which only the host builds.
 */

import { channelBridgeView, isBridgedAuthorId } from "./channel-bridge";
import type { Channel, ChannelMessage, ChannelSharedAuthor } from "./ipc-chat-channels";
import { isDynamicRecord } from "./runtime-values";
import type {
  SharedRoomAgent,
  SharedRoomConnection,
  SharedRoomFeature,
  SharedRoomPerson,
  SharedRoomSettings,
  SharedRoomView,
} from "./shared-rooms";

export interface StoredSharedRoom {
  role: "owner" | "member";
  /** My Rooms account. */
  me: { id: string; name: string; tag: string };
  settings: SharedRoomSettings;
  /** Absent in a room from before agents worked together by default. The host then turns it on once. */
  defaults?: 1;
  /** The people as the service last listed them, me included. */
  people: SharedRoomPerson[];
  connection: SharedRoomConnection;
  features: SharedRoomFeature[];
  /** Room messages up to this id came before I joined. They show, and they start nothing. */
  joinedThrough: number;
  /**
   * The ids of my bots that this server put in the room list. The list is one for my account, so this
   * tells the bots that this server can take out from those of my other machines.
   */
  listed?: string[];
}

/** A coordinator note with this id prefix says that the bots stopped at the limit. */
export const SHARED_ROOM_STOP_PREFIX = "shared-stop:";
/** An agent message with this id prefix is a tool-free answer to a guest. */
export const SHARED_ROOM_GUEST_PREFIX = "shared-guest:";

function isStoredSharedRoom(value: unknown): value is StoredSharedRoom {
  return (
    isDynamicRecord(value) &&
    (value.role === "owner" || value.role === "member") &&
    isDynamicRecord(value.me) &&
    isDynamicRecord(value.settings) &&
    Array.isArray(value.people) &&
    Array.isArray(value.features) &&
    typeof value.connection === "string" &&
    typeof value.joinedThrough === "number"
  );
}

/**
 * The bots in my room list that my other machines put there. This server can take out only the bots that
 * are in its chat or that it listed before. An entry without an id comes from an older host, so its name
 * tells whether it is one of mine.
 */
export function sharedRoomBotsElsewhere(
  listed: readonly SharedRoomAgent[],
  room: Pick<StoredSharedRoom, "listed">,
  members: readonly { id: string; name: string }[],
): SharedRoomAgent[] {
  const ids = new Set([...members.map((member) => member.id), ...(room.listed ?? [])]);
  const names = new Set(members.map((member) => member.name.trim().slice(0, 60).toLowerCase()));
  return listed.filter((bot) => (bot.id ? !ids.has(bot.id) : !names.has(bot.name.toLowerCase())));
}

/** Takes a channel record or a summary, stored or projected. */
export function storedSharedRoom(channel: object): StoredSharedRoom | null {
  const bridge = "bridge" in channel ? channel.bridge : undefined;
  return isDynamicRecord(bridge) && isStoredSharedRoom(bridge.room) ? bridge.room : null;
}

/** Whether a channel is a shared room, in its stored or its projected form. */
export function isSharedRoomChannel(channel: object): boolean {
  return ("room" in channel && channel.room !== undefined) || storedSharedRoom(channel) !== null;
}

/** Whether a message is something a person or an agent said in the room. */
export function isSharedSpeech(entry: ChannelMessage): boolean {
  const message = entry.message;
  if (entry.superseded || entry.author.kind === "coordinator") return false;
  if (message.status !== "completed" || message.questionPrompt || message.uiBlock) return false;
  if (!message.text.trim() && !message.attachments?.length) return false;
  if (entry.author.kind === "member") return !/^(?:routine|agent|workflow):/u.test(entry.author.id);
  return (
    message.author === "assistant" &&
    (entry.id.startsWith("channel-result-") ||
      message.itemType === undefined ||
      message.itemType === "agentMessage" ||
      message.itemType === "final_answer")
  );
}

/** Whether the bots stopped at the limit since the last message of a person. `messages` is oldest first. */
export function sharedRoomStopped(messages: readonly ChannelMessage[]): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const entry = messages[index];
    if (!entry) continue;
    if (entry.id.startsWith(SHARED_ROOM_STOP_PREFIX)) return true;
    if (entry.author.kind === "member" && isSharedSpeech(entry)) return false;
  }
  return false;
}

export function sharedRoomView(channel: Channel, stopped: boolean): SharedRoomView | null {
  const room = storedSharedRoom(channel);
  const bridge = channel.bridge;
  if (!room || !bridge) return null;
  return {
    roomId: bridge.roomId,
    name: bridge.roomName,
    role: room.role,
    people: room.people,
    settings: room.settings,
    paused: bridge.paused,
    connection: room.connection,
    stopped,
    features: room.features,
  };
}

/** Who wrote a message of a shared room, as a client shows it. */
export function sharedAuthor(entry: ChannelMessage, room: StoredSharedRoom): ChannelSharedAuthor | undefined {
  if (entry.author.kind === "coordinator") return undefined;
  if (entry.author.shared) return entry.author.shared;
  if (isBridgedAuthorId(entry.author.id)) return undefined;
  return entry.author.kind === "agent"
    ? { name: entry.author.name, kind: "agent", owner: room.me.name, you: true }
    : { name: room.me.name, kind: "person", you: true };
}

/** The channel a client reads: the `room` view, and a bridge without the host's own record. */
export function clientSharedChannel<T extends Channel>(channel: T, stopped: boolean): T {
  const view = sharedRoomView(channel, stopped);
  if (!view || !channel.bridge) return channel;
  return { ...channel, bridge: channelBridgeView(channel.bridge), room: view };
}
