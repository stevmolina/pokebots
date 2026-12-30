import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { type AgentTaskRuntime, HOME_MACHINE_ID, isAgentTaskRuntime } from "@pokebots/contracts/ipc";
import { isBoolean, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import type { BusySendAction } from "@/features/workspace/model/workspace-types";
import type { ChatMessage } from "./chat-messages";
import type { ImageDimensions } from "./image-dimensions";
import { isLocalSessionId, isUnstartedSession } from "./local-session";

/**
 * Where an outbox message goes. A channel message keeps the member it names at its start, as the
 * person saw the channel when they wrote it.
 */
export type OutboxTarget =
  | { kind: "agent"; serverId: string; agentId: string }
  | {
      kind: "task";
      serverId: string;
      agentId: string;
      taskId: string | null;
      /**
       * This phone's id for a session the host has not created. It stays until the host's id arrives.
       * Older saves omit it, and an older bundle ignores it: the queue version stays 1.
       */
      localId?: string;
      runtime?: AgentTaskRuntime;
      /** The draft machine choice at send time. Older queued starts use the home. */
      runOn?: string;
      reopen: boolean;
      expectedTurnId: string | null;
    }
  | {
      kind: "channel";
      serverId: string;
      channelId: string;
      recipientAgentId: string | null;
      /** The first message of the room thread that the message goes to. Absent for the main chat. */
      threadRootId?: string;
    };

/**
 * `waiting` has not reached the host: the server is offline, or an earlier message of the chat
 * goes first. `sent` has a host receipt and stays until the chat draws the host's own row.
 */
type OutboxState = "waiting" | "sending" | "failed" | "sent";

/** A file of an outbox message. Its bytes are in a file of this phone, named `fileName`. */
export interface OutboxFile {
  /** Starts with `mobile-draft-attachment-`, so a preview reads the local file and never the host. */
  id: string;
  name: string;
  mimeType: string;
  size: number;
  fileName: string;
  dimensions?: ImageDimensions;
}

export interface OutboxMessage {
  createArtifact?: boolean;
  /**
   * Sent with a long press on Send while the agent worked: `queue` waits for the turn to end, `steer`
   * goes into the running turn. Absent, the agent's busy-message mode decides. An older bundle drops it.
   */
  busy?: BusySendAction;
  /** The `clientMessageId` of an agent message, and the `operationId` of a channel message. */
  clientMessageId: string;
  target: OutboxTarget;
  text: string;
  replyToMessageId: string | null;
  files: OutboxFile[];
  createdAt: string;
  /** When the first request that can store the message started. Null: the host never received it. */
  firstAttemptAt: string | null;
  /** Whether the host answers a repeat of that request with its first receipt and stores nothing. */
  repeatSafe: boolean;
  state: OutboxState;
  /** The host's id for a sent agent message. */
  messageId: string | null;
  /** Why the last attempt failed, in the reader's language. */
  error: string | null;
  /** The person stopped its upload. The chat puts it back in the composer. */
  returned: boolean;
  /** The person chose Edit and did not send the change. It waits for Retry, Edit or Cancel. */
  stopped: boolean;
}

/**
 * How long Retry of an agent message stays safe. The host answers a repeated `clientMessageId` for
 * a day after it stored the message; half of that leaves room for a clock that differs from the
 * host's. A channel keeps the receipt of an operation with the channel history.
 */
const OUTBOX_RETRY_WINDOW_MS = 12 * 60 * 60 * 1000;

/** The prefix of a pending row's id. The host never stored this id, so the row has no actions. */
const OUTBOX_ROW_PREFIX = "outbox:";

export function outboxRowId(message: Pick<OutboxMessage, "clientMessageId">): string {
  return `${OUTBOX_ROW_PREFIX}${message.clientMessageId}`;
}

/** The row a message draws in its chat until the host's own row replaces it. */
export function outboxChatMessage(
  message: OutboxMessage,
  previewUri: (file: OutboxFile) => string | null,
): Extract<ChatMessage, { kind: "message" }> {
  return {
    id: outboxRowId(message),
    kind: "message",
    author: "user",
    body: message.text,
    streaming: false,
    replyToMessageId: message.replyToMessageId,
    attachments: message.files.map((file) => {
      const image = file.mimeType.startsWith("image/");
      return {
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        size: file.size,
        kind: image ? "image" : "file",
        previewKind: "none",
        previewUrl: image ? previewUri(file) : null,
      };
    }),
  };
}

/** One chat's key. The order of messages with the same key is their send order. */
export function outboxChatKey(target: { kind: "agent" | "channel"; serverId: string; id: string }): string {
  return `${target.kind}:${target.serverId}:${target.id}`;
}

/** The id of a channel's chat on this phone. Each thread of a shared room has a draft and an outbox of its own. */
export function channelChatId(channelId: string, threadRootId: string | undefined): string {
  return threadRootId === undefined ? channelId : `${channelId}#${threadRootId}`;
}

export function outboxTargetKey(target: OutboxTarget): string {
  if (target.kind === "task") {
    // The host id wins. Each unstarted session uses its own local id, so one failed start does not
    // hold the next. A save from before local ids has neither, and those messages still share a queue.
    const session = target.taskId ?? target.localId ?? null;
    return JSON.stringify(["task", target.serverId, target.agentId, session]);
  }
  return outboxChatKey({
    kind: target.kind,
    serverId: target.serverId,
    id: target.kind === "agent" ? target.agentId : channelChatId(target.channelId, target.threadRootId),
  });
}

/** Whether an outbox message belongs to this side-thread screen, including the draft that started it. */
export function isTaskOutboxMessage(
  message: Pick<OutboxMessage, "target" | "state" | "messageId">,
  target: Extract<OutboxTarget, { kind: "task" }>,
): boolean {
  if (message.target.kind !== "task") return false;
  if (message.target.serverId !== target.serverId || message.target.agentId !== target.agentId) return false;
  if (outboxTargetKey(message.target) === outboxTargetKey(target)) return true;
  return (
    target.taskId !== null &&
    message.target.taskId === null &&
    message.state === "sent" &&
    message.messageId === target.taskId
  );
}

/**
 * The host row id for a sent side-thread outbox message. Existing-thread receipts carry the delivery
 * id directly; a draft start receipt carries only the new task id, so it matches the first user row
 * not already claimed by another pending message.
 */
export function taskOutboxHostId(
  message: Pick<OutboxMessage, "target" | "state" | "messageId">,
  taskId: string | null,
  hostUserMessageIds: readonly string[],
  claimedHostIds: ReadonlySet<string>,
): string | null {
  if (message.target.kind !== "task" || message.messageId === null) return null;
  if (message.target.taskId !== null) return message.messageId;
  if (taskId === null || message.state !== "sent" || message.messageId !== taskId) return null;
  return hostUserMessageIds.find((id) => !claimedHostIds.has(id)) ?? null;
}

/**
 * Whether a sent side-thread outbox message is already represented in `task.queuedMessages`.
 * Keeps the row hidden from the optimistic list while queued without settling it before its host
 * conversation row renders (preserving attachments and avoiding gaps on older hosts).
 */
export function isTaskOutboxQueued(
  message: Pick<OutboxMessage, "target" | "state" | "messageId">,
  taskId: string | null,
  queuedIds: readonly string[],
  claimedHostIds: ReadonlySet<string>,
): boolean {
  if (message.target.kind !== "task" || message.messageId === null || queuedIds.length === 0) return false;
  if (message.target.taskId !== null) return queuedIds.includes(message.messageId);
  if (taskId === null || message.state !== "sent" || message.messageId !== taskId) return false;
  return queuedIds.some((id) => !claimedHostIds.has(id));
}

/** The saved choice for a new thread that still waits for a successful send. */
export function queuedTaskRunOn(
  messages: readonly OutboxMessage[],
  serverId: string,
  agentId: string,
  /** When set, only that unstarted session. Omitted, the first queued start of the agent, as before. */
  localId?: string,
): string | undefined {
  for (const { target, state } of messages) {
    if (
      state !== "sent" &&
      target.kind === "task" &&
      target.taskId === null &&
      target.serverId === serverId &&
      target.agentId === agentId &&
      (localId === undefined || target.localId === localId)
    )
      return target.runOn ?? HOME_MACHINE_ID;
  }
  return undefined;
}

/** One unstarted session the person can open again: a queued send, or text still in the composer. */
export interface PendingLocalSession {
  id: string;
  title: string;
}

export function pendingLocalSessions(
  messages: readonly OutboxMessage[],
  drafts: readonly { taskId: string; text: string }[],
  serverId: string,
  agentId: string,
): PendingLocalSession[] {
  const titles = new Map<string, string>();
  for (const { target, state, text, files } of messages) {
    if (state === "sent" || target.kind !== "task" || target.taskId !== null || !target.localId) continue;
    if (target.serverId !== serverId || target.agentId !== agentId || titles.has(target.localId)) continue;
    const title = text.trim() || files[0]?.name;
    if (title) titles.set(target.localId, title);
  }
  for (const draft of drafts) {
    if (!isUnstartedSession(draft.taskId) || titles.has(draft.taskId)) continue;
    const title = draft.text.trim();
    if (title) titles.set(draft.taskId, title);
  }
  return [...titles].map(([id, title]) => ({ id, title }));
}

/** Whether a send of this message cannot store it twice. */
export function outboxRetrySafe(message: OutboxMessage, now: number): boolean {
  if (message.firstAttemptAt === null) return true;
  if (!message.repeatSafe) return false;
  return message.target.kind === "channel" || now - Date.parse(message.firstAttemptAt) < OUTBOX_RETRY_WINDOW_MS;
}

/** The file this phone keeps. A message that the host may have stored is gone from it on load. */
export interface PersistedOutbox {
  version: 1;
  messages: OutboxMessage[];
}

/** The messages of a saved outbox that this phone can read, and whether it dropped any. */
export interface DecodedOutbox {
  messages: OutboxMessage[];
  dropped: boolean;
}

export function decodePersistedOutbox(value: unknown): DecodedOutbox {
  if (!isDynamicRecord(value) || value.version !== 1 || !Array.isArray(value.messages))
    return { messages: [], dropped: true };
  const messages = value.messages.flatMap((item) => {
    const message = decodeOutboxMessage(item);
    return message ? [message] : [];
  });
  return { messages, dropped: messages.length !== value.messages.length };
}

function isOutboxState(value: unknown): value is OutboxState {
  return value === "waiting" || value === "sending" || value === "failed" || value === "sent";
}

function isNullableString(value: unknown): value is string | null {
  return value === null || isString(value);
}

function isTimestamp(value: unknown): value is string {
  return isString(value) && Number.isFinite(Date.parse(value));
}

function decodeTarget(value: unknown): OutboxTarget | null {
  if (!isDynamicRecord(value) || !isString(value.serverId) || !value.serverId) return null;
  if (value.kind === "agent" && isString(value.agentId) && value.agentId)
    return { kind: "agent", serverId: value.serverId, agentId: value.agentId };
  if (
    value.kind === "task" &&
    isString(value.agentId) &&
    value.agentId &&
    isNullableString(value.taskId) &&
    isBoolean(value.reopen) &&
    isNullableString(value.expectedTurnId)
  ) {
    const localId =
      value.taskId === null && isString(value.localId) && isLocalSessionId(value.localId) ? value.localId : undefined;
    return {
      kind: "task",
      serverId: value.serverId,
      agentId: value.agentId,
      taskId: value.taskId,
      // A bad local id is ignored. The message stays, in the older shared queue, instead of being dropped.
      ...(localId ? { localId } : {}),
      ...(localId && isAgentTaskRuntime(value.runtime) ? { runtime: value.runtime } : {}),
      ...(value.taskId === null && isString(value.runOn) && value.runOn ? { runOn: value.runOn } : {}),
      reopen: value.reopen,
      expectedTurnId: value.expectedTurnId,
    };
  }
  if (
    value.kind === "channel" &&
    isString(value.channelId) &&
    value.channelId &&
    isNullableString(value.recipientAgentId) &&
    (value.threadRootId === undefined || (isString(value.threadRootId) && value.threadRootId))
  )
    return {
      kind: "channel",
      serverId: value.serverId,
      channelId: value.channelId,
      recipientAgentId: value.recipientAgentId,
      ...(value.threadRootId === undefined ? {} : { threadRootId: value.threadRootId }),
    };
  return null;
}

function decodeDimensions(value: unknown): ImageDimensions | undefined | null {
  if (value === undefined) return undefined;
  if (
    !isDynamicRecord(value) ||
    typeof value.width !== "number" ||
    typeof value.height !== "number" ||
    !(value.width > 0) ||
    !(value.height > 0)
  )
    return null;
  return { width: value.width, height: value.height };
}

function decodeFile(value: unknown): OutboxFile | null {
  if (
    !isDynamicRecord(value) ||
    !isString(value.id) ||
    !value.id.startsWith("mobile-draft-attachment-") ||
    !isString(value.name) ||
    !isString(value.mimeType) ||
    typeof value.size !== "number" ||
    !Number.isFinite(value.size) ||
    value.size < 0 ||
    !isString(value.fileName) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/u.test(value.fileName) ||
    value.fileName.includes("..")
  )
    return null;
  const dimensions = decodeDimensions(value.dimensions);
  if (dimensions === null) return null;
  return {
    id: value.id,
    name: value.name,
    mimeType: value.mimeType,
    size: value.size,
    fileName: value.fileName,
    ...(dimensions ? { dimensions } : {}),
  };
}

function decodeOutboxMessage(value: unknown): OutboxMessage | null {
  if (
    !isDynamicRecord(value) ||
    !isString(value.clientMessageId) ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(value.clientMessageId) ||
    (value.createArtifact !== undefined && !isBoolean(value.createArtifact)) ||
    !(value.busy === undefined || value.busy === "queue" || value.busy === "steer") ||
    !isString(value.text) ||
    !isNullableString(value.replyToMessageId) ||
    !Array.isArray(value.files) ||
    value.files.length > INPUT_LIMITS.attachments ||
    !isTimestamp(value.createdAt) ||
    !(value.firstAttemptAt === null || isTimestamp(value.firstAttemptAt)) ||
    !isBoolean(value.repeatSafe) ||
    !isOutboxState(value.state) ||
    !isNullableString(value.messageId) ||
    !isNullableString(value.error) ||
    !isBoolean(value.returned) ||
    // Outboxes saved before Edit kept the message have no `stopped`.
    !(value.stopped === undefined || isBoolean(value.stopped))
  )
    return null;
  const target = decodeTarget(value.target);
  const files = value.files.map(decodeFile);
  if (!target || files.some((file) => file === null)) return null;
  return {
    clientMessageId: value.clientMessageId,
    target,
    ...(value.createArtifact ? { createArtifact: true } : {}),
    ...(value.busy === "queue" || value.busy === "steer" ? { busy: value.busy } : {}),
    text: value.text,
    replyToMessageId: value.replyToMessageId,
    files: files.filter((file) => file !== null),
    createdAt: value.createdAt,
    firstAttemptAt: value.firstAttemptAt,
    repeatSafe: value.repeatSafe,
    state: value.state,
    messageId: value.messageId,
    error: value.error,
    returned: value.returned,
    stopped: value.stopped === true,
  };
}
