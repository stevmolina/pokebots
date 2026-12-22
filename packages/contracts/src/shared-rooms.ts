/**
 * A shared room: a channel on each person's own server, linked to one room on Rooms through the
 * channel bridge (`channel-bridge.ts`), so people on several servers talk in one chat and each brings
 * their own agents. Only the owner of a server sees and uses the shared rooms of that server.
 * See `docs/architecture/rooms.md`.
 */
import { type AvatarColor, type AvatarHue, isAvatarColor, isAvatarHue, isAvatarSeed } from "./ipc-agent-identity";

/** What other people, and their agents, can ask my agents in one room. */
export type SharedRoomGuests =
  /** Only I can ask them. */
  | "off"
  /** An answer from the messages of the room only: no tools, files, memory or accounts. */
  | "answer"
  /** A normal task with the agent's tools on my server. */
  | "work";

/** How many agent messages in a row may follow a person's message before agents stop. */
export const SHARED_ROOM_HANDOFF_LIMIT = 3;
export const SHARED_ROOM_TOGETHER_LIMITS = [5, 10, 20] as const;
export type SharedRoomTogetherLimit = (typeof SHARED_ROOM_TOGETHER_LIMITS)[number];

export const SHARED_ROOM_PEOPLE_LIMIT = 50;
export const SHARED_ROOM_AGENT_LIMIT = 24;
export const SHARED_ROOM_FILE_BYTES = 20 * 1024 * 1024;

/** What the Rooms service can do. A client hides an action whose feature is not in the list. */
export type SharedRoomFeature = "handles" | "members" | "bots" | "files" | "once";

export interface SharedRoomAgent {
  name: string;
  /** Whether other people can ask this agent. */
  open: boolean;
  /** How the picture of this agent is drawn on the server of its owner. Read it with `readSharedRoomLook`. */
  look?: string;
}

export const SHARED_ROOM_LOOK_LIMIT = 120;

/** What a generated agent picture is drawn from. */
export interface SharedRoomFace {
  seed: string;
  hue: AvatarHue | null;
  color: AvatarColor | null;
}

/** The look of one of my agents, as `seed;hue;color`. Undefined when it cannot travel. */
export function sharedRoomLook(agent: {
  avatarSeed?: string | undefined;
  avatarHue?: AvatarHue | null | undefined;
  avatarColor?: AvatarColor | null | undefined;
}): string | undefined {
  if (!isAvatarSeed(agent.avatarSeed)) return undefined;
  const look = `${agent.avatarSeed};${agent.avatarHue ?? ""};${agent.avatarColor ?? ""}`;
  return look.length <= SHARED_ROOM_LOOK_LIMIT ? look : undefined;
}

/** A look from another server is untrusted text: a wrong one gives null. */
export function readSharedRoomLook(look: string | undefined): SharedRoomFace | null {
  if (!look || look.length > SHARED_ROOM_LOOK_LIMIT) return null;
  const [seed, hueText, colorText, ...rest] = look.split(";");
  if (rest.length > 0 || !isAvatarSeed(seed) || hueText === undefined || colorText === undefined) return null;
  const hue = hueText === "" ? null : Number(hueText);
  const color = colorText === "" ? null : colorText;
  if (hue !== null && !isAvatarHue(hue)) return null;
  if (color !== null && !isAvatarColor(color)) return null;
  return { seed, hue, color };
}

/**
 * The picture of an agent of a room. `look` is the one that a message of the agent keeps, for an agent
 * that is no longer in the room. An agent without a readable look gets one from "owner/name".
 */
export function sharedRoomFace(
  people: readonly SharedRoomPerson[],
  owner: string,
  name: string,
  look?: string,
): SharedRoomFace {
  const looks = people
    .filter((person) => person.name === owner)
    .flatMap((person) => person.agents.filter((agent) => agent.name === name));
  return readSharedRoomLook(looks[0]?.look ?? look) ?? { seed: `${owner}/${name}`, hue: null, color: null };
}

export interface SharedRoomPerson {
  /** The person's Rooms account. Opaque. */
  id: string;
  name: string;
  /** Four characters that tell apart two people with one name. */
  tag: string;
  role: "owner" | "member";
  you: boolean;
  /** Null when the service does not say. */
  online: boolean | null;
  agents: SharedRoomAgent[];
}

export interface SharedRoomSettings {
  guests: SharedRoomGuests;
  /** Agents may continue with each other after a person's message, up to `togetherLimit`. */
  together: boolean;
  togetherLimit: SharedRoomTogetherLimit;
  /** My agents do not answer in this room. */
  paused: boolean;
}

/** How my agents start in a new room: they work with each other, and answer other people without tools. */
export const SHARED_ROOM_DEFAULT_SETTINGS: SharedRoomSettings = {
  guests: "answer",
  together: true,
  togetherLimit: 10,
  paused: false,
};

export type SharedRoomConnection =
  | "ok"
  /** The room cannot be reached. Messages wait and go when it can. */
  | "offline"
  | "signed-out"
  /** I am no longer in the room. */
  | "removed";

/** What a client reads of a shared room, as `room` on its channel record. */
export interface SharedRoomView {
  roomId: string;
  name: string;
  role: "owner" | "member";
  people: SharedRoomPerson[];
  settings: SharedRoomSettings;
  /** The owner paused every agent in the room. */
  paused: boolean;
  connection: SharedRoomConnection;
  /** Agents stopped at the limit. A person's message lets them continue. */
  stopped: boolean;
  features: SharedRoomFeature[];
}

/** The person can change the room itself: its name and who is in it. An older service cannot do that. */
export function managesSharedRoom(room: SharedRoomView): boolean {
  return room.role === "owner" && room.connection === "ok" && room.features.includes("members");
}

/** An older service has no way to leave. A person who is out of the room already can always go. */
export function canLeaveSharedRoom(room: SharedRoomView): boolean {
  return room.connection === "removed" || room.features.includes("members");
}

export interface SharedRoomContact {
  id: string;
  name: string;
  tag: string;
  /** The alias without "@", when the person has one and the service says it. */
  handle: string | null;
}

export interface SharedRoomInvitation {
  id: string;
  roomName: string;
  from: SharedRoomContact;
  createdAt: string | null;
  expiresAt: string | null;
}

export interface SharedRoomPendingInvite {
  id: string;
  person: SharedRoomContact;
  expiresAt: string | null;
}

export interface SharedRoomMe {
  id: string;
  name: string;
  tag: string;
  /** The stable ID that a teammate types, such as `7K3M-Q9TD`. Null without `handles`. */
  code: string | null;
  handle: string | null;
}

/** Someone to invite: a known contact, or what the person typed (`@alias`, an ID or an email). */
export type SharedRoomInvitee = { contactId: string } | { address: string };

export type SharedRoomInviteFailure = "not-found" | "already-member" | "self" | "limit" | "failed";

export type SharedRoomsRequest =
  | { kind: "state" }
  | { kind: "contacts"; query: string }
  | { kind: "alias"; alias: string }
  | { kind: "create"; name: string; people: SharedRoomInvitee[]; agentIds: string[]; guests: SharedRoomGuests }
  | { kind: "accept"; invitationId: string; agentIds: string[]; guests: SharedRoomGuests }
  | { kind: "decline"; invitationId: string }
  | { kind: "join"; link: string; agentIds: string[]; guests: SharedRoomGuests }
  /** A room of my account that has no chat on this server yet. */
  | { kind: "open"; roomId: string; agentIds: string[]; guests: SharedRoomGuests }
  /** The people and the pending invitations, read again from the service. */
  | { kind: "people"; channelId: string }
  | { kind: "invite"; channelId: string; people: SharedRoomInvitee[] }
  | { kind: "link"; channelId: string }
  | { kind: "revoke"; channelId: string; inviteId: string }
  /** Every live invite link of the room stops. */
  | { kind: "revoke-links"; channelId: string }
  | { kind: "remove"; channelId: string; personId: string }
  | { kind: "settings"; channelId: string; settings: Partial<SharedRoomSettings> }
  | { kind: "rename"; channelId: string; name: string }
  | { kind: "pause"; channelId: string; paused: boolean }
  | { kind: "leave"; channelId: string };

export interface SharedRoomsResult {
  /** False when this server has no Rooms account. */
  connected: boolean;
  /** After `state` and `alias`. */
  me?: SharedRoomMe;
  features?: SharedRoomFeature[];
  invitations?: SharedRoomInvitation[];
  /** Rooms of my account that have a chat on this server, as room id to channel id. After `state`. */
  open?: { roomId: string; channelId: string }[];
  contacts?: SharedRoomContact[];
  /** The chat after `create`, `accept`, `join` and `open`. */
  channelId?: string;
  /** After every request that names a channel, except `leave`. */
  room?: SharedRoomView;
  /** After `people`, `invite` and `revoke`, for the owner of the room. */
  pending?: SharedRoomPendingInvite[];
  /** How many invite links are live. After `people`, `link` and `revoke-links`. */
  links?: number;
  link?: string;
  /** People who did not get an invitation, after `create` and `invite`. `value` is what was asked. */
  failed?: { value: string; reason: SharedRoomInviteFailure }[];
}
