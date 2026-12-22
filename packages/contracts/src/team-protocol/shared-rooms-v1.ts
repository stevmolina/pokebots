// Frozen optional shared-rooms-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent:
//
// - The owner of a server, and nobody else, through `POST /v1/shared-rooms`: reads the server's Rooms
//   account (name, tag, stable ID, alias), its contacts, its invitations and its rooms; chooses an
//   alias; creates, accepts, declines, joins and opens rooms with the agents that they name; invites,
//   revokes and removes people; makes and revokes invite links; changes the settings of their agents
//   in a room; renames and pauses a room; and leaves it. An admin or a member gets 403. The answers
//   hold no Rooms credential and no message.
// - The owner reads, on each channel record of `GET /v1/channels`, `POST /v1/channels/read` and
//   `POST /v1/channels/commands` of a shared room, the `room`: the room id and name, the people in it
//   with their agents, the owner's settings, whether the room is paused or stopped, the connection and
//   what the service can do. Each message of such a page keeps `author.shared`: the sender's name,
//   the owning person of an agent, whether it is a person or an agent, and whether it is the reader.
// - The event `shared-rooms-changed`, with no other field: the invitations or a room changed.
//
// The host sends these only on a request that advertises the capability. A present malformed value
// fails closed. Widening any of it needs a second capability string.
import { isDynamicRecord } from "../runtime-values";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  count,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
  variant,
} from "./admin-wire";
import { CHANNEL_ROUTES } from "./channels-v1";
import type { TeamProtocolV2Json } from "./webrtc-framing";

export const SHARED_ROOMS_CAPABILITY = "shared-rooms-v1";
export const SHARED_ROOMS_ROUTE = "/v1/shared-rooms";

const agentIds = list(identifier, 24);
const guests = oneOf("off", "answer", "work");
const invitee: AdminDecoder = (value) =>
  isDynamicRecord(value) && value.contactId !== undefined
    ? fields({ contactId: identifier })(value)
    : fields({ address: string(320) })(value);
const invitees = list(invitee, 50);
const togetherLimit: AdminDecoder = (value) => {
  if (value !== 5 && value !== 10 && value !== 20) throw new Error("Invalid together limit.");
  return value;
};
const settingsPatch = fields({}, { guests, together: boolean, togetherLimit, paused: boolean });
const settings = fields({ guests, together: boolean, togetherLimit, paused: boolean });
const feature = oneOf("handles", "members", "bots", "files", "once");
const features = list(feature, 5);
const person = fields({
  id: identifier,
  name: string(120),
  tag: string(16),
  role: oneOf("owner", "member"),
  you: boolean,
  online: nullable(boolean),
  agents: list(fields({ name: string(120), open: boolean }, { look: string(120) }), 24),
});
const view = fields({
  roomId: identifier,
  name: string(100),
  role: oneOf("owner", "member"),
  people: list(person, 50),
  settings,
  paused: boolean,
  connection: oneOf("ok", "offline", "signed-out", "removed"),
  stopped: boolean,
  features,
});
const contact = fields({ id: identifier, name: string(120), tag: string(16), handle: nullable(string(64)) });
const channelRequest = fields({ kind: oneOf("people", "link", "revoke-links", "leave"), channelId: identifier });

const request = variant({
  state: fields({ kind: oneOf("state") }),
  contacts: fields({ kind: oneOf("contacts"), query: string(200) }),
  alias: fields({ kind: oneOf("alias"), alias: string(64) }),
  create: fields({ kind: oneOf("create"), name: string(100), people: invitees, agentIds, guests }),
  accept: fields({ kind: oneOf("accept"), invitationId: identifier, agentIds, guests }),
  decline: fields({ kind: oneOf("decline"), invitationId: identifier }),
  join: fields({ kind: oneOf("join"), link: string(2048), agentIds, guests }),
  open: fields({ kind: oneOf("open"), roomId: identifier, agentIds, guests }),
  people: channelRequest,
  link: channelRequest,
  "revoke-links": channelRequest,
  leave: channelRequest,
  invite: fields({ kind: oneOf("invite"), channelId: identifier, people: invitees }),
  revoke: fields({ kind: oneOf("revoke"), channelId: identifier, inviteId: identifier }),
  remove: fields({ kind: oneOf("remove"), channelId: identifier, personId: identifier }),
  settings: fields({ kind: oneOf("settings"), channelId: identifier, settings: settingsPatch }),
  rename: fields({ kind: oneOf("rename"), channelId: identifier, name: string(100) }),
  pause: fields({ kind: oneOf("pause"), channelId: identifier, paused: boolean }),
});

const response = fields(
  { connected: boolean },
  {
    me: fields({
      id: identifier,
      name: string(120),
      tag: string(16),
      code: nullable(string(32)),
      handle: nullable(string(64)),
    }),
    features,
    invitations: list(
      fields({
        id: identifier,
        roomName: string(100),
        from: contact,
        createdAt: nullable(string(80)),
        expiresAt: nullable(string(80)),
      }),
      200,
    ),
    open: list(fields({ roomId: identifier, channelId: identifier }), 200),
    contacts: list(contact, 200),
    channelId: identifier,
    room: view,
    pending: list(fields({ id: identifier, person: contact, expiresAt: nullable(string(80)) }), 200),
    links: count,
    link: string(2048),
    failed: list(
      fields({ value: string(320), reason: oneOf("not-found", "already-member", "self", "limit", "failed") }),
      50,
    ),
  },
);

export const SHARED_ROOMS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [SHARED_ROOMS_ROUTE, adminRoute(request, response)],
]);

export type SharedRoomsEvent = { type: "shared-rooms-changed" };

/** The shared-rooms event in `value`, or null for any other event. */
export function sharedRoomsEvent(value: unknown): SharedRoomsEvent | null {
  if (!isDynamicRecord(value) || value.type !== "shared-rooms-changed") return null;
  return { type: "shared-rooms-changed" };
}

const author = fields(
  { name: string(120), kind: oneOf("person", "agent") },
  { owner: string(120), you: boolean, look: string(120) },
);

function withRoom(projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  if (!isDynamicRecord(projected) || !isDynamicRecord(source) || source.room === undefined) return projected;
  return { ...projected, room: view(source.room) };
}

function withAuthor(projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  if (!isDynamicRecord(projected) || !isDynamicRecord(projected.author)) return projected;
  if (!isDynamicRecord(source) || !isDynamicRecord(source.author) || source.author.shared === undefined)
    return projected;
  return { ...projected, author: { ...projected.author, shared: author(source.author.shared) } };
}

/**
 * `projected` with the `room` of each channel in `source` and the `author.shared` of each message of a
 * page, which channels-v1 dropped.
 */
export function withSharedRoom(path: string, projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  const route = new URL(path, "http://openbot.invalid").pathname;
  if (route === CHANNEL_ROUTES.command) return withRoom(projected, source);
  if (route === CHANNEL_ROUTES.read) {
    if (!isDynamicRecord(projected) || !isDynamicRecord(source)) return projected;
    const messages = projected.messages;
    const sources = source.messages;
    return {
      ...projected,
      channel: withRoom(projected.channel ?? null, source.channel),
      ...(Array.isArray(messages) && Array.isArray(sources)
        ? { messages: messages.map((message, index) => withAuthor(message, sources[index])) }
        : {}),
    };
  }
  if (route !== CHANNEL_ROUTES.list || !Array.isArray(projected) || !Array.isArray(source)) return projected;
  return projected.map((summary, index) => withRoom(summary, source[index]));
}
