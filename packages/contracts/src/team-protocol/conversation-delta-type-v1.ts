// Optional event field. A `conversation-delta` for a client with this capability also has `itemType`,
// the type of the message that the text belongs to (`agentMessage`, `final_answer`, `commentary`), when
// the host knows it. The client can then show an answer at once and keep a note or thinking out of the
// chat, with no page read first. The host adds it after the frozen projection, and the client copies it
// from the wire value after it decodes. A missing field means that the type is not known yet.
import { isIdentifier } from "../ipc-bounded-values";
import { isDynamicRecord } from "../runtime-values";
import { decodeTeamProtocolV2Json } from "./webrtc-framing";

export const CONVERSATION_DELTA_TYPE_CAPABILITY = "conversation-delta-type-v1";

function deltaItemType(source: unknown): string | undefined {
  return isDynamicRecord(source) && source.type === "conversation-delta" && isIdentifier(source.itemType)
    ? source.itemType
    : undefined;
}

/** Sets the type of `source` on `target`, a decoded event that its caller owns. */
export function addDeltaItemType(target: unknown, source: unknown): void {
  const itemType = deltaItemType(source);
  if (itemType !== undefined && isDynamicRecord(target) && target.type === "conversation-delta")
    Object.assign(target, { itemType });
}

/** `encoded`, an event or its WebRTC frame as JSON text, with the type of `source`. */
export function withDeltaItemType(encoded: string, source: unknown): string {
  if (deltaItemType(source) === undefined) return encoded;
  const value = decodeTeamProtocolV2Json(JSON.parse(encoded));
  addDeltaItemType(isDynamicRecord(value) && "payload" in value ? value.payload : value, source);
  return JSON.stringify(value);
}
