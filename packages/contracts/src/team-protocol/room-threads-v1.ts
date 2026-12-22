// Frozen optional room-threads-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent:
//
// - Each message of a page of `POST /v1/channels/read` keeps `threadRootId`: the id of the message
//   whose thread it is in, in a shared room. A message of the main chat has none. A peer without the
//   capability gets the same messages with no field, so it shows the replies in the main chat.
// - The `send` command of `POST /v1/channels/commands` keeps `threadRootId`, which puts the message in
//   the thread of that message. A host without the capability never gets the field.
//
// It adds no route, and no message that a peer could not read before. A present malformed value fails
// closed. Widening any of it needs a second capability string.
import { isDynamicRecord } from "../runtime-values";
import { identifier } from "./admin-wire";
import { CHANNEL_ROUTES } from "./channels-v1";
import type { TeamProtocolV2Json } from "./webrtc-framing";

export const ROOM_THREADS_CAPABILITY = "room-threads-v1";

const pathname = (path: string) => new URL(path, "http://openbot.invalid").pathname;

function withThread(projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  if (!isDynamicRecord(projected) || !isDynamicRecord(source) || source.threadRootId === undefined) return projected;
  return { ...projected, threadRootId: identifier(source.threadRootId) };
}

/** `projected` with the thread of a `send` command, which channels-v1 dropped. */
export function withRoomThreadSend(path: string, projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  if (pathname(path) !== CHANNEL_ROUTES.command || !isDynamicRecord(projected) || projected.type !== "send")
    return projected;
  return withThread(projected, source);
}

/** `projected` with the thread of each message of a channel page, which channels-v1 dropped. */
export function withRoomThreads(path: string, projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  if (pathname(path) !== CHANNEL_ROUTES.read || !isDynamicRecord(projected) || !isDynamicRecord(source))
    return projected;
  const messages = projected.messages;
  const sources = source.messages;
  if (!Array.isArray(messages) || !Array.isArray(sources)) return projected;
  return { ...projected, messages: messages.map((message, index) => withThread(message, sources[index])) };
}
