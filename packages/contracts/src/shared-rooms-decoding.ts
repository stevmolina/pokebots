/**
 * Strict decoders for the shared-room contract (`shared-rooms.ts`): every request and result, and the
 * room on a channel record. Each one checks types and length caps and drops the keys it does not know.
 */
import { isBoundedString, isIdentifier } from "./ipc-bounded-values";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "./runtime-values";
import {
  SHARED_ROOM_AGENT_LIMIT,
  SHARED_ROOM_LOOK_LIMIT,
  SHARED_ROOM_PEOPLE_LIMIT,
  SHARED_ROOM_TOGETHER_LIMITS,
  type SharedRoomAgent,
  type SharedRoomBotGuests,
  type SharedRoomBotGuestsPatch,
  type SharedRoomConnection,
  type SharedRoomContact,
  type SharedRoomFeature,
  type SharedRoomGuests,
  type SharedRoomInvitation,
  type SharedRoomInvitee,
  type SharedRoomInviteFailure,
  type SharedRoomMe,
  type SharedRoomPendingInvite,
  type SharedRoomPerson,
  type SharedRoomSettings,
  type SharedRoomSettingsPatch,
  type SharedRoomsRequest,
  type SharedRoomsResult,
  type SharedRoomTogetherLimit,
  type SharedRoomView,
  sharedThumbnail,
} from "./shared-rooms";

export const SHARED_ROOM_NAME_LIMIT = 100;
export const SHARED_ROOM_ADDRESS_LIMIT = 320;
export const SHARED_ROOM_LINK_LIMIT = 2048;
export const SHARED_ROOM_QUERY_LIMIT = 200;
export const SHARED_ROOM_ALIAS_LIMIT = 64;
export const SHARED_ROOM_PERSON_NAME_LIMIT = 120;
export const SHARED_ROOM_LIST_LIMIT = 200;

const FEATURES: readonly SharedRoomFeature[] = ["handles", "members", "bots", "files", "once"];
const GUESTS: readonly SharedRoomGuests[] = ["off", "answer", "work"];
const CONNECTIONS: readonly SharedRoomConnection[] = ["ok", "offline", "signed-out", "removed"];
const FAILURES: readonly SharedRoomInviteFailure[] = ["not-found", "already-member", "self", "limit", "failed"];

const invalid = () => new Error("Invalid shared room value.");

function fail(): never {
  throw invalid();
}

function record(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : fail();
}

function text(value: unknown, maximum: number): string {
  return isBoundedString(value, maximum) ? value : fail();
}

function named(value: unknown, maximum: number): string {
  const result = text(value, maximum).trim();
  return result ? result : fail();
}

function id(value: unknown): string {
  return isIdentifier(value) && value.length <= 128 ? value : fail();
}

function nullableText(value: unknown, maximum: number): string | null {
  return value === null ? null : text(value, maximum);
}

function flag(value: unknown): boolean {
  return typeof value === "boolean" ? value : fail();
}

function oneOf<T extends string>(value: unknown, choices: readonly T[]): T {
  return choices.find((choice) => choice === value) ?? fail();
}

function items<T>(value: unknown, maximum: number, decode: (item: unknown) => T): T[] {
  return Array.isArray(value) && value.length <= maximum ? value.map(decode) : fail();
}

function togetherLimit(value: unknown): SharedRoomTogetherLimit {
  return SHARED_ROOM_TOGETHER_LIMITS.find((limit) => limit === value) ?? fail();
}

function agentIds(value: unknown): string[] {
  return [...new Set(items(value, SHARED_ROOM_AGENT_LIMIT, id))];
}

function invitee(value: unknown): SharedRoomInvitee {
  const entry = record(value);
  if (entry.contactId !== undefined) return { contactId: id(entry.contactId) };
  return { address: named(entry.address, SHARED_ROOM_ADDRESS_LIMIT) };
}

function invitees(value: unknown): SharedRoomInvitee[] {
  return items(value, SHARED_ROOM_PEOPLE_LIMIT, invitee);
}

const FORBIDDEN_BOT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function botGuests(value: unknown): SharedRoomBotGuests {
  const entry = record(value);
  const pairs = Object.entries(entry);
  if (pairs.length > SHARED_ROOM_AGENT_LIMIT) fail();
  const result: SharedRoomBotGuests = {};
  for (const [key, item] of pairs) {
    if (FORBIDDEN_BOT_KEYS.has(key)) fail();
    result[id(key)] = oneOf(item, GUESTS);
  }
  return result;
}

function botGuestsPatch(value: unknown): SharedRoomBotGuestsPatch {
  const entry = record(value);
  const pairs = Object.entries(entry);
  if (pairs.length > SHARED_ROOM_AGENT_LIMIT) fail();
  const result: SharedRoomBotGuestsPatch = {};
  for (const [key, item] of pairs) {
    if (FORBIDDEN_BOT_KEYS.has(key)) fail();
    result[id(key)] = item === null ? null : oneOf(item, GUESTS);
  }
  return result;
}

function settingsPatch(value: unknown): SharedRoomSettingsPatch {
  const entry = record(value);
  return {
    ...(entry.guests === undefined ? {} : { guests: oneOf(entry.guests, GUESTS) }),
    ...(entry.botGuests === undefined ? {} : { botGuests: botGuestsPatch(entry.botGuests) }),
    ...(entry.together === undefined ? {} : { together: flag(entry.together) }),
    ...(entry.togetherLimit === undefined ? {} : { togetherLimit: togetherLimit(entry.togetherLimit) }),
    ...(entry.paused === undefined ? {} : { paused: flag(entry.paused) }),
  };
}

export function decodeSharedRoomsRequest(value: unknown): SharedRoomsRequest {
  const request = record(value);
  if (!isString(request.kind)) return fail();
  switch (request.kind) {
    case "state":
      return { kind: "state" };
    case "contacts":
      return { kind: "contacts", query: text(request.query, SHARED_ROOM_QUERY_LIMIT) };
    case "alias":
      return { kind: "alias", alias: named(request.alias, SHARED_ROOM_ALIAS_LIMIT) };
    case "create":
      return {
        kind: "create",
        name: named(request.name, SHARED_ROOM_NAME_LIMIT),
        people: invitees(request.people),
        agentIds: agentIds(request.agentIds),
        guests: oneOf(request.guests, GUESTS),
      };
    case "accept":
      return {
        kind: "accept",
        invitationId: id(request.invitationId),
        agentIds: agentIds(request.agentIds),
        guests: oneOf(request.guests, GUESTS),
      };
    case "decline":
      return { kind: "decline", invitationId: id(request.invitationId) };
    case "join":
      return {
        kind: "join",
        link: named(request.link, SHARED_ROOM_LINK_LIMIT),
        agentIds: agentIds(request.agentIds),
        guests: oneOf(request.guests, GUESTS),
      };
    case "open":
      return {
        kind: "open",
        roomId: id(request.roomId),
        agentIds: agentIds(request.agentIds),
        guests: oneOf(request.guests, GUESTS),
      };
    case "people":
    case "link":
    case "revoke-links":
    case "leave":
      return { kind: request.kind, channelId: id(request.channelId) };
    case "invite":
      return { kind: "invite", channelId: id(request.channelId), people: invitees(request.people) };
    case "revoke":
      return { kind: "revoke", channelId: id(request.channelId), inviteId: id(request.inviteId) };
    case "remove":
      return { kind: "remove", channelId: id(request.channelId), personId: id(request.personId) };
    case "settings":
      return { kind: "settings", channelId: id(request.channelId), settings: settingsPatch(request.settings) };
    case "rename":
      return {
        kind: "rename",
        channelId: id(request.channelId),
        name: named(request.name, SHARED_ROOM_NAME_LIMIT),
      };
    case "pause":
      return { kind: "pause", channelId: id(request.channelId), paused: flag(request.paused) };
  }
  return fail();
}

function agent(value: unknown): SharedRoomAgent {
  const entry = record(value);
  return {
    ...(entry.id === undefined ? {} : { id: id(entry.id) }),
    name: text(entry.name, SHARED_ROOM_PERSON_NAME_LIMIT),
    ...sharedThumbnail(entry.avatarUrl),
    open: flag(entry.open),
    ...(entry.look === undefined ? {} : { look: text(entry.look, SHARED_ROOM_LOOK_LIMIT) }),
  };
}

function person(value: unknown): SharedRoomPerson {
  const entry = record(value);
  return {
    id: id(entry.id),
    name: text(entry.name, SHARED_ROOM_PERSON_NAME_LIMIT),
    tag: text(entry.tag, 16),
    role: oneOf(entry.role, ["owner", "member"]),
    ...sharedThumbnail(entry.avatarUrl),
    you: flag(entry.you),
    online: entry.online === null ? null : flag(entry.online),
    agents: items(entry.agents, SHARED_ROOM_AGENT_LIMIT, agent),
  };
}

function settings(value: unknown): SharedRoomSettings {
  const entry = record(value);
  const overrides = entry.botGuests === undefined ? undefined : botGuests(entry.botGuests);
  return {
    guests: oneOf(entry.guests, GUESTS),
    ...(overrides && Object.keys(overrides).length > 0 ? { botGuests: overrides } : {}),
    together: flag(entry.together),
    togetherLimit: togetherLimit(entry.togetherLimit),
    paused: flag(entry.paused),
  };
}

export function decodeSharedRoomView(value: unknown): SharedRoomView {
  const entry = record(value);
  return {
    roomId: id(entry.roomId),
    name: text(entry.name, SHARED_ROOM_NAME_LIMIT),
    role: oneOf(entry.role, ["owner", "member"]),
    people: items(entry.people, SHARED_ROOM_PEOPLE_LIMIT, person),
    settings: settings(entry.settings),
    paused: flag(entry.paused),
    connection: oneOf(entry.connection, CONNECTIONS),
    stopped: flag(entry.stopped),
    features: items(entry.features, FEATURES.length, (feature) => oneOf(feature, FEATURES)),
  };
}

export function isSharedRoomView(value: unknown): value is SharedRoomView {
  try {
    decodeSharedRoomView(value);
    return true;
  } catch {
    return false;
  }
}

function contact(value: unknown): SharedRoomContact {
  const entry = record(value);
  return {
    id: id(entry.id),
    name: text(entry.name, SHARED_ROOM_PERSON_NAME_LIMIT),
    tag: text(entry.tag, 16),
    handle: nullableText(entry.handle, SHARED_ROOM_ALIAS_LIMIT),
  };
}

function invitation(value: unknown): SharedRoomInvitation {
  const entry = record(value);
  return {
    id: id(entry.id),
    roomName: text(entry.roomName, SHARED_ROOM_NAME_LIMIT),
    from: contact(entry.from),
    createdAt: nullableText(entry.createdAt, 80),
    expiresAt: nullableText(entry.expiresAt, 80),
  };
}

function pendingInvite(value: unknown): SharedRoomPendingInvite {
  const entry = record(value);
  return { id: id(entry.id), person: contact(entry.person), expiresAt: nullableText(entry.expiresAt, 80) };
}

function me(value: unknown): SharedRoomMe {
  const entry = record(value);
  return {
    id: id(entry.id),
    name: text(entry.name, SHARED_ROOM_PERSON_NAME_LIMIT),
    tag: text(entry.tag, 16),
    code: nullableText(entry.code, 32),
    handle: nullableText(entry.handle, SHARED_ROOM_ALIAS_LIMIT),
  };
}

export function decodeSharedRoomsResult(value: unknown): SharedRoomsResult {
  const entry = record(value);
  const count = entry.links;
  if (count !== undefined && !(isNumber(count) && Number.isSafeInteger(count) && count >= 0)) fail();
  return {
    connected: flag(entry.connected),
    ...(entry.me === undefined ? {} : { me: me(entry.me) }),
    ...(entry.features === undefined
      ? {}
      : { features: items(entry.features, FEATURES.length, (feature) => oneOf(feature, FEATURES)) }),
    ...(entry.invitations === undefined
      ? {}
      : { invitations: items(entry.invitations, SHARED_ROOM_LIST_LIMIT, invitation) }),
    ...(entry.open === undefined
      ? {}
      : {
          open: items(entry.open, SHARED_ROOM_LIST_LIMIT, (item) => {
            const open = record(item);
            return { roomId: id(open.roomId), channelId: id(open.channelId) };
          }),
        }),
    ...(entry.contacts === undefined ? {} : { contacts: items(entry.contacts, SHARED_ROOM_LIST_LIMIT, contact) }),
    ...(entry.channelId === undefined ? {} : { channelId: id(entry.channelId) }),
    ...(entry.room === undefined ? {} : { room: decodeSharedRoomView(entry.room) }),
    ...(entry.pending === undefined ? {} : { pending: items(entry.pending, SHARED_ROOM_LIST_LIMIT, pendingInvite) }),
    ...(isNumber(count) ? { links: count } : {}),
    ...(entry.link === undefined ? {} : { link: text(entry.link, SHARED_ROOM_LINK_LIMIT) }),
    ...(entry.failed === undefined
      ? {}
      : {
          failed: items(entry.failed, SHARED_ROOM_PEOPLE_LIMIT, (item) => {
            const failure = record(item);
            return {
              value: text(failure.value, SHARED_ROOM_ADDRESS_LIMIT),
              reason: oneOf(failure.reason, FAILURES),
            };
          }),
        }),
  };
}
