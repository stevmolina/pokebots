// Frozen optional channel-bridge-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent:
//
// - Every member reads, on each channel record of `GET /v1/channels`, `POST /v1/channels/read` and
//   `POST /v1/channels/commands`, the `bridge` of a channel that is linked to a room on Rooms: the
//   room id and name, whether the room paused, and the other servers in the room with the names of
//   the people and agents that wrote from them. It holds no Rooms credential, no link key and no room
//   message. A channel without a link has no `bridge`. A save never changes it.
// - An owner or admin, through `POST /v1/admin/channel-bridge`, lists the rooms of the host's Rooms
//   sign-in, links a channel to one of them or to a new room, makes an invite link for the room,
//   unlinks the channel, and joins a room from an invite link into a new channel with the agents that
//   they name. The host then copies the channel's messages to the room and the room's messages to
//   the channel, with the host's Rooms sign-in. A member gets 403.
//
// Messages that came through the room are ordinary channel messages: their author id starts with
// `room:` and their author name is `<sender> · <server>`, so a client without this capability shows
// them as they are. The host adds `bridge` only on a request that advertises the capability, and
// reads the admin route only from such a request. A present malformed value fails closed. Widening
// any of it needs a second capability string.
import { isChannelBridgeView } from "../channel-bridge";
import { isDynamicRecord } from "../runtime-values";
import {
  adminRoute,
  boolean,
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

export const CHANNEL_BRIDGE_CAPABILITY = "channel-bridge-v1";
export const CHANNEL_BRIDGE_ROUTE = "/v1/admin/channel-bridge";

const SERVER_LIMIT = 16;
const MEMBER_LIMIT = 24;

const server = fields({ key: string(12), name: string(80), members: list(string(80), MEMBER_LIMIT) });
const bridgeView = fields({
  roomId: identifier,
  roomName: string(100),
  paused: boolean,
  servers: list(server, SERVER_LIMIT),
});

const request = variant({
  rooms: fields({ kind: oneOf("rooms") }),
  link: fields({ kind: oneOf("link"), channelId: identifier, roomId: identifier }),
  create: fields({ kind: oneOf("create"), channelId: identifier, roomName: string(100) }),
  invite: fields({ kind: oneOf("invite"), channelId: identifier }),
  unlink: fields({ kind: oneOf("unlink"), channelId: identifier }),
  join: fields({ kind: oneOf("join"), invite: string(2048), agentIds: list(identifier, 100) }),
});
const response = fields(
  { connected: boolean },
  {
    rooms: list(fields({ id: identifier, name: string(100) }), 500),
    bridge: nullable(bridgeView),
    invite: string(2048),
    channelId: identifier,
  },
);

export const CHANNEL_BRIDGE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [CHANNEL_BRIDGE_ROUTE, adminRoute(request, response)],
]);

function bridgeOf(value: unknown): { [key: string]: TeamProtocolV2Json } {
  if (!isDynamicRecord(value) || value.bridge === undefined) return {};
  const decoded = bridgeView(value.bridge);
  if (!isChannelBridgeView(decoded)) throw new Error("Invalid channel bridge.");
  return { bridge: decoded };
}

function withBridge(projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  if (!isDynamicRecord(projected)) return projected;
  return { ...projected, ...bridgeOf(source) };
}

/** `projected` with the `bridge` of each channel in `source`, which channels-v1 dropped. */
export function withChannelBridge(path: string, projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  const route = new URL(path, "http://openbot.invalid").pathname;
  if (route === CHANNEL_ROUTES.command) return withBridge(projected, source);
  if (route === CHANNEL_ROUTES.read) {
    if (!isDynamicRecord(projected) || !isDynamicRecord(source)) return projected;
    return { ...projected, channel: withBridge(projected.channel ?? null, source.channel) };
  }
  if (route !== CHANNEL_ROUTES.list || !Array.isArray(projected) || !Array.isArray(source)) return projected;
  return projected.map((summary, index) => withBridge(summary, source[index]));
}
