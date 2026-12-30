// Frozen optional shared-room-bot-permissions-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent:
//
// - On `POST /v1/shared-rooms` with `kind: "settings"`, `settings.botGuests` carries per-bot guest
//   permission overrides (`"off" | "answer" | "work" | null`, where `null` resets a bot to inherit
//   `settings.guests`).
// - On `POST /v1/shared-rooms` responses with `room`, and on each channel record of
//   `GET /v1/channels`, `POST /v1/channels/read`, `POST /v1/channels/commands` and channel picture
//   updates, `room.settings.botGuests` carries the stored per-bot overrides (`"off" | "answer" | "work"`).
//
// The host adds it only on a request that advertises the capability, and reads it only from such a
// request, so the wire of released `shared-rooms-v1` peers stays unchanged. A present malformed
// value fails closed. Widening any of it needs a second capability string.
import { isDynamicRecord } from "../runtime-values";
import { identifier, nullable, oneOf } from "./admin-wire";
import { CHANNEL_ROUTES } from "./channels-v1";
import { SHARED_ROOMS_ROUTE } from "./shared-rooms-v1";
import type { TeamProtocolV2Json } from "./webrtc-framing";

export const SHARED_ROOM_BOT_PERMISSIONS_CAPABILITY = "shared-room-bot-permissions-v1";

const BOT_LIMIT = 24;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const guest = oneOf("off", "answer", "work");
const guestPatch = nullable(guest);

const pathname = (path: string) => new URL(path, "http://openbot.invalid").pathname;

function decodeBotGuests(value: unknown): Record<string, TeamProtocolV2Json> {
  if (!isDynamicRecord(value)) throw new Error("Invalid shared room bot permissions.");
  const entries = Object.entries(value);
  if (entries.length > BOT_LIMIT) throw new Error("Too many shared room bot permissions.");
  const decoded: Record<string, TeamProtocolV2Json> = {};
  for (const [key, item] of entries) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error("Invalid shared room bot key.");
    decoded[String(identifier(key))] = guest(item);
  }
  return decoded;
}

function decodeBotGuestsPatch(value: unknown): Record<string, TeamProtocolV2Json> {
  if (!isDynamicRecord(value)) throw new Error("Invalid shared room bot permission patch.");
  const entries = Object.entries(value);
  if (entries.length > BOT_LIMIT) throw new Error("Too many shared room bot permissions.");
  const decoded: Record<string, TeamProtocolV2Json> = {};
  for (const [key, item] of entries) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error("Invalid shared room bot key.");
    decoded[String(identifier(key))] = guestPatch(item);
  }
  return decoded;
}

function withRoomBotGuests(projectedRoom: TeamProtocolV2Json, sourceRoom: unknown): TeamProtocolV2Json {
  if (
    !isDynamicRecord(projectedRoom) ||
    !isDynamicRecord(projectedRoom.settings) ||
    !isDynamicRecord(sourceRoom) ||
    !isDynamicRecord(sourceRoom.settings) ||
    sourceRoom.settings.botGuests === undefined
  )
    return projectedRoom;
  const botGuests = decodeBotGuests(sourceRoom.settings.botGuests);
  if (Object.keys(botGuests).length === 0) return projectedRoom;
  return {
    ...projectedRoom,
    settings: { ...projectedRoom.settings, botGuests },
  };
}

function withChannelBotGuests(projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  if (!isDynamicRecord(projected) || !isDynamicRecord(source) || projected.room === undefined) return projected;
  return { ...projected, room: withRoomBotGuests(projected.room, source.room) };
}

/** Keeps `settings.botGuests` on a `POST /v1/shared-rooms` settings request, which shared-rooms-v1 dropped. */
export function withSharedRoomBotPermissionsRequest(
  path: string,
  projected: TeamProtocolV2Json,
  source: unknown,
): TeamProtocolV2Json {
  if (
    pathname(path) !== SHARED_ROOMS_ROUTE ||
    !isDynamicRecord(projected) ||
    projected.kind !== "settings" ||
    !isDynamicRecord(projected.settings) ||
    !isDynamicRecord(source) ||
    !isDynamicRecord(source.settings) ||
    source.settings.botGuests === undefined
  )
    return projected;
  return {
    ...projected,
    settings: {
      ...projected.settings,
      botGuests: decodeBotGuestsPatch(source.settings.botGuests),
    },
  };
}

/** Keeps `room.settings.botGuests` on a `POST /v1/shared-rooms` response, which shared-rooms-v1 dropped. */
export function withSharedRoomBotPermissionsResponse(
  path: string,
  projected: TeamProtocolV2Json,
  source: unknown,
): TeamProtocolV2Json {
  if (
    pathname(path) !== SHARED_ROOMS_ROUTE ||
    !isDynamicRecord(projected) ||
    projected.room === undefined ||
    !isDynamicRecord(source)
  )
    return projected;
  return { ...projected, room: withRoomBotGuests(projected.room, source.room) };
}

/** Keeps `room.settings.botGuests` on channel responses (`list`, `read`, `command`), which shared-rooms-v1 dropped. */
export function withSharedRoomBotPermissionsChannel(
  path: string,
  projected: TeamProtocolV2Json,
  source: unknown,
): TeamProtocolV2Json {
  const route = pathname(path);
  if (route === CHANNEL_ROUTES.command) return withChannelBotGuests(projected, source);
  if (route === CHANNEL_ROUTES.read) {
    if (!isDynamicRecord(projected) || !isDynamicRecord(source)) return projected;
    return { ...projected, channel: withChannelBotGuests(projected.channel ?? null, source.channel) };
  }
  if (route !== CHANNEL_ROUTES.list || !Array.isArray(projected) || !Array.isArray(source)) return projected;
  return projected.map((summary, index) => withChannelBotGuests(summary, source[index]));
}
