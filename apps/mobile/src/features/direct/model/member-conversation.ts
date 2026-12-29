// The phone's member-to-member conversation, over the Team API the host already serves.
//
// The screen passes `fetchRaw` from the connected server. A check can pass the same shape against
// the chat store. This file does not import the host or React Native.

import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type {
  DirectConversationPage,
  DirectConversationPageAnchor,
  DirectConversationReadState,
  DirectMessage,
} from "@pokebots/contracts/ipc";
import {
  decodeRecord,
  nullableString,
  optionalHistoryExtent,
  requiredBoolean,
  requiredNumber,
  requiredString,
} from "@pokebots/contracts/ipc-decoding";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { sourceText } from "@pokebots/i18n/source";

/** The page size the desktop client asks for. The host accepts 1 to 100. */
const DIRECT_PAGE_LIMIT = 50;

/** One Team API call, as `fetchRaw` answers it: the status and the JSON body. A transport failure throws. */
export interface DirectHostRequest {
  fetch(
    method: "GET" | "POST",
    path: string,
    body?: { [key: string]: string | number },
  ): Promise<{
    status: number;
    body: unknown;
  }>;
}

export type DirectMemberStatus = "active" | "revoked";

/** Why a conversation or a reply stopped. `message` is the host's English, for `sourceText` on the screen. */
export type DirectFailure =
  | { kind: "self" | "unavailable" | "access" | "invalid"; message: string }
  | { kind: "unsupported" }
  | { kind: "failed" };

export class DirectRequestError extends Error {
  readonly failure: DirectFailure;

  constructor(failure: DirectFailure) {
    super(failure.kind);
    this.name = "DirectRequestError";
    this.failure = failure;
  }
}

export function isDirectRequestError(error: unknown): error is DirectRequestError {
  return error instanceof DirectRequestError;
}

/**
 * A block the phone can decide before it asks the host. A missing member still asks the host: the
 * directory can be behind the server. `members` null means the directory did not load.
 */
export function memberConversationBlock(input: {
  selfId: string;
  otherId: string;
  members: readonly { membershipId: string; status: DirectMemberStatus }[] | null;
}): DirectFailure | null {
  if (!input.otherId || input.selfId === input.otherId) {
    return { kind: "self", message: sourceText("error.team.directMessageSelf") };
  }
  const member = input.members?.find((candidate) => candidate.membershipId === input.otherId);
  if (member?.status === "revoked") {
    return { kind: "unavailable", message: sourceText("error.team.directRecipientUnavailable") };
  }
  return null;
}

/** The query the host's page route reads: `limit`, then `before` or `around`. */
function directPageQuery(anchor: DirectConversationPageAnchor, limit: number): string {
  const query = new URLSearchParams({ limit: String(limit) });
  if (anchor.type === "before") query.set("before", anchor.cursor);
  if (anchor.type === "around") query.set("around", anchor.messageId);
  return `?${query.toString()}`;
}

export function directConversationPagePath(
  memberId: string,
  anchor: DirectConversationPageAnchor = { type: "latest" },
): string {
  return `${TEAM_API_ROUTES.direct.conversationPage(memberId)}${directPageQuery(anchor, DIRECT_PAGE_LIMIT)}`;
}

function hostErrorMessage(body: unknown): string | null {
  return isDynamicRecord(body) && isString(body.error) ? body.error : null;
}

/**
 * Maps a host status to the screen. A 404 is "this member is gone" only when the body is that
 * sentence. Any other 404 means this server has no member conversation.
 */
export function directFailure(status: number, body: unknown): DirectFailure {
  if (status === 403) return { kind: "access", message: sourceText("error.host.teamAccessUnavailable") };
  const message = hostErrorMessage(body);
  if (
    message === sourceText("error.team.directMessageSelf") ||
    message === sourceText("error.backend.directMessageSelf")
  ) {
    return { kind: "self", message };
  }
  if (message === sourceText("error.team.directRecipientUnavailable")) return { kind: "unavailable", message };
  if (message === sourceText("error.host.teamAccessUnavailable")) return { kind: "access", message };
  if (message === sourceText("error.backend.directMessageRequired")) return { kind: "invalid", message };
  if (message === sourceText("error.backend.directMessageTooLong", { limit: INPUT_LIMITS.directMessageText })) {
    return { kind: "invalid", message };
  }
  if (status === 404) return { kind: "unsupported" };
  if (message) return { kind: "invalid", message };
  return { kind: "failed" };
}

function refused(status: number, body: unknown): DirectRequestError {
  return new DirectRequestError(directFailure(status, body));
}

function decodeDirectMessage(value: unknown): DirectMessage {
  const record = decodeRecord(value, "direct message");
  return {
    id: requiredString(record, "id"),
    threadId: requiredString(record, "threadId"),
    senderMemberId: requiredString(record, "senderMemberId"),
    recipientMemberId: requiredString(record, "recipientMemberId"),
    text: requiredString(record, "text"),
    createdAt: requiredString(record, "createdAt"),
    sequence: requiredNumber(record, "sequence"),
  };
}

function decodeMessages(value: unknown): DirectMessage[] {
  if (!Array.isArray(value)) throw new Error("Invalid direct-message list.");
  return value.map(decodeDirectMessage);
}

function decodeDirectReadState(value: unknown): DirectConversationReadState {
  const record = decodeRecord(value, "direct read state");
  const firstUnreadMessageId = record.firstUnreadMessageId;
  if (firstUnreadMessageId !== null && !isString(firstUnreadMessageId)) {
    throw new Error("Invalid first unread message.");
  }
  return {
    unreadCount: requiredNumber(record, "unreadCount"),
    firstUnreadMessageId,
    throughSequence: requiredNumber(record, "throughSequence"),
  };
}

function decodeDirectConversationPage(value: unknown): DirectConversationPage {
  const record = decodeRecord(value, "direct conversation page");
  const info = decodeRecord(record.pageInfo, "direct page info");
  const readState = record.readState;
  return {
    threadId: requiredString(record, "threadId"),
    otherMemberId: requiredString(record, "otherMemberId"),
    messages: decodeMessages(record.messages),
    revision: requiredNumber(record, "revision"),
    pageInfo: {
      hasOlder: requiredBoolean(info, "hasOlder"),
      olderCursor: nullableString(info, "olderCursor"),
      ...optionalHistoryExtent(info),
    },
    ...(readState === undefined ? {} : { readState: decodeDirectReadState(readState) }),
  };
}

async function readJson<T>(
  request: DirectHostRequest,
  method: "GET" | "POST",
  path: string,
  body: { [key: string]: string | number } | undefined,
  decode: (value: unknown) => T,
): Promise<T> {
  const result = await request.fetch(method, path, body);
  if (result.status >= 400) throw refused(result.status, result.body);
  try {
    return decode(result.body);
  } catch (error) {
    if (error instanceof DirectRequestError) throw error;
    throw new DirectRequestError({ kind: "failed" });
  }
}

/** The latest page, or the page before `anchor.cursor`. */
export function readMemberConversationPage(
  request: DirectHostRequest,
  memberId: string,
  anchor: DirectConversationPageAnchor = { type: "latest" },
): Promise<DirectConversationPage> {
  return readJson(
    request,
    "GET",
    directConversationPagePath(memberId, anchor),
    undefined,
    decodeDirectConversationPage,
  );
}

/** Sends one reply. The screen makes `clientMessageId` so a repeat does not invent a second id here. */
export function sendMemberReply(
  request: DirectHostRequest,
  input: { memberId: string; text: string; clientMessageId: string },
): Promise<DirectMessage> {
  return readJson(
    request,
    "POST",
    TEAM_API_ROUTES.direct.messages,
    { memberId: input.memberId, text: input.text, clientMessageId: input.clientMessageId },
    decodeDirectMessage,
  );
}

/** Marks the conversation read through `throughSequence`. A failure must not clear the transcript. */
export function markMemberRead(
  request: DirectHostRequest,
  input: { memberId: string; throughSequence: number },
): Promise<DirectConversationReadState> {
  return readJson(
    request,
    "POST",
    TEAM_API_ROUTES.direct.conversationRead(input.memberId),
    { throughSequence: input.throughSequence },
    decodeDirectReadState,
  );
}

function samePair(memberIds: readonly string[], selfId: string, otherId: string): boolean {
  return memberIds.length === 2 && memberIds.includes(selfId) && memberIds.includes(otherId);
}

/**
 * Adds one live message when it is between these two members. Returns null when the event is for
 * someone else, and the same page when the message is already there.
 */
export function withDirectMessage(
  page: DirectConversationPage,
  event: { type: string; message?: DirectMessage; memberIds?: readonly string[] },
  selfId: string,
  otherId: string,
): DirectConversationPage | null {
  if (event.type !== "team-direct-message" || !event.message || !event.memberIds) return null;
  if (!samePair(event.memberIds, selfId, otherId)) return null;
  const message = event.message;
  if (!samePair([message.senderMemberId, message.recipientMemberId], selfId, otherId)) return null;
  if (page.threadId !== message.threadId) return null;
  if (page.messages.some((item) => item.id === message.id)) return page;
  const messages = [...page.messages, message].sort((left, right) => left.sequence - right.sequence);
  return { ...page, messages, revision: Math.max(page.revision, message.sequence) };
}

export function matchesDirectPage(page: DirectConversationPage, selfId: string, otherId: string): boolean {
  return (
    page.otherMemberId === otherId &&
    page.messages.every(
      (item) =>
        item.threadId === page.threadId && samePair([item.senderMemberId, item.recipientMemberId], selfId, otherId),
    )
  );
}

/** The host marks every earlier message too. Never skip a missing page or an unseen incoming row. */
export function visibleDirectSequence(
  page: DirectConversationPage,
  selfId: string,
  visible: ReadonlySet<string>,
  marked: number,
): number {
  let through = Math.max(marked, page.readState?.throughSequence ?? 0);
  const first = page.readState?.firstUnreadMessageId;
  if (first && !page.messages.some((item) => item.id === first)) return through;
  for (const item of page.messages) {
    if (item.sequence <= through || item.recipientMemberId !== selfId) continue;
    if (!visible.has(item.id)) break;
    through = item.sequence;
  }
  return through;
}

/** Puts an older page in front of the current one and keeps the older page's cursor. */
export function withOlderPage(
  current: DirectConversationPage,
  older: DirectConversationPage,
  selfId: string,
): DirectConversationPage {
  if (older.threadId !== current.threadId || !matchesDirectPage(older, selfId, current.otherMemberId)) return current;
  const seen = new Set(current.messages.map((message) => message.id));
  const prefix = older.messages.filter((message) => !seen.has(message.id));
  return {
    ...current,
    messages: [...prefix, ...current.messages],
    revision: Math.max(current.revision, older.revision),
    pageInfo: older.pageInfo,
  };
}

/** True when the other member is typing to the reader. Null when the event is not for this pair. */
export function directTypingFor(
  event: { type: string; senderMemberId?: string; recipientMemberId?: string; typing?: boolean },
  selfId: string,
  otherId: string,
): boolean | null {
  if (event.type !== "team-direct-typing" || typeof event.typing !== "boolean") return null;
  if (event.senderMemberId !== otherId || event.recipientMemberId !== selfId) return null;
  return event.typing;
}
