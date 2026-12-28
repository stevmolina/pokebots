import { isIdentifier } from "../ipc-bounded-values";
import type { ConversationPreview } from "../ipc-conversations";
import { isDynamicRecord, isNumber } from "../runtime-values";
import type { TeamProtocolV2Json } from "./webrtc-framing";

/**
 * Optional conversation-preview-v1 contract: the newest messages of a chat in a reply of a bounded
 * size, so a chat can be read on a slow link before its full page arrives.
 *
 * `GET /v1/agents/:agentId/conversation-page?previewBytes=N` gives an ordinary latest page with a
 * `preview` object beside the frozen keys. N is the most bytes of the encoded RPC reply. A client
 * sends the parameter only to a host with the capability, and a host adds `preview` only to an answer
 * to that parameter.
 *
 * - `messages` holds the newest whole messages that fit. A preview can start inside a turn.
 *   `pageInfo.olderCursor` continues at the first of them through the ordinary `before` read.
 * - `partial` is set when the newest message alone does not fit. `messages` then holds only that
 *   message, with the END of its text: a chat opens at its bottom, so the end is what the reader sees,
 *   and it stays in its place when the start arrives above it. `textLength` is the length of the full
 *   text in UTF-16 code units.
 * - `trimmed` names each message or reference whose large side fields or quoted text the host left
 *   out. A message that replies to an id in `trimmed` has an original; it is not deleted.
 *
 * A preview is for display only. A client must not store it as a complete page, mark it as read, copy
 * a partial text as a complete answer, or use it as the baseline of conversation-page-reuse-v1.
 */
export const CONVERSATION_PREVIEW_CAPABILITY = "conversation-preview-v1";

export const CONVERSATION_PREVIEW_MIN_BYTES = 2 * 1024;
export const CONVERSATION_PREVIEW_MAX_BYTES = 8 * 1024;

const TRIMMED_LIMIT = 200;

export function conversationPreviewPath(agentId: string, bytes: number): string {
  return `/v1/agents/${encodeURIComponent(agentId)}/conversation-page?previewBytes=${bytes}`;
}

/** Whether a request asks for a preview and not for a full page. */
export function isConversationPreviewPath(path: string): boolean {
  return /^\/v1\/agents\/[^/?]+\/conversation-page\?(?:[^#]*&)?previewBytes=/u.test(path);
}

function conversationPreview(value: unknown): ConversationPreview {
  if (!isDynamicRecord(value) || !Array.isArray(value.trimmed) || value.trimmed.length > TRIMMED_LIMIT)
    throw new Error("Invalid conversation preview.");
  const trimmed: string[] = [];
  for (const id of value.trimmed) {
    if (!isIdentifier(id)) throw new Error("Invalid conversation preview.");
    trimmed.push(id);
  }
  if (value.partial === null) return { partial: null, trimmed };
  const partial = value.partial;
  if (
    !isDynamicRecord(partial) ||
    !isIdentifier(partial.messageId) ||
    !isNumber(partial.textLength) ||
    !Number.isSafeInteger(partial.textLength) ||
    partial.textLength < 0
  )
    throw new Error("Invalid conversation preview.");
  return { partial: { messageId: partial.messageId, textLength: partial.textLength }, trimmed };
}

/** `projected` with the `preview` of `source`. A present malformed value fails closed. */
export function withConversationPreview(projected: TeamProtocolV2Json, source: unknown): TeamProtocolV2Json {
  if (!isDynamicRecord(projected) || !isDynamicRecord(source) || source.preview === undefined) return projected;
  const { partial, trimmed } = conversationPreview(source.preview);
  return { ...projected, preview: { partial: partial && { ...partial }, trimmed } };
}

/** The `preview` of a decoded page, or undefined for a full page. */
export function conversationPreviewOf(value: unknown): ConversationPreview | undefined {
  return isDynamicRecord(value) && value.preview !== undefined ? conversationPreview(value.preview) : undefined;
}
