/**
 * The threads of a shared room. A thread is flat: its messages carry the id of one root message in
 * `threadRootId`, and a message of the main chat carries none. What an agent does for a request stays
 * in the thread of the request: a row of a task gets the thread of the message that asked for it when
 * it is stored (`stampThreads`), so an answer, a result, a handoff and a later kind of result need no
 * code of their own.
 */
import type { ChannelMessage, ChannelTask } from "@pokebots/contracts/ipc";
import { isSharedSpeech } from "@pokebots/contracts/shared-rooms-stored";
import { sourceText } from "@pokebots/i18n/source";
import type { ChannelStore } from "./channel-store";

/** The receipt of a channel message that went to the room. Its result is the id there, or 0 when it was held. */
export const roomReceipt = (channelId: string, messageId: string) => `channel-bridge:${channelId}:${messageId}`;

/** `entry` in the thread of `threadRootId`, or in the main chat. */
export function inThread(entry: ChannelMessage, threadRootId: string | undefined): ChannelMessage {
  return threadRootId === undefined ? entry : { ...entry, threadRootId };
}

/** The thread of the message that a task answers, or undefined for the main chat. */
export function taskThread(
  task: ChannelTask,
  message: (id: string) => ChannelMessage | null | undefined,
): string | undefined {
  for (const id of new Set([task.requestMessageId, ...task.sourceMessageIds])) {
    const source = message(id);
    if (source) return source.threadRootId;
  }
  return undefined;
}

/** `messages` with the thread that each one belongs to. For the rows of a shared room only. */
export function stampThreads(
  store: ChannelStore,
  channelId: string,
  change: { messages: readonly ChannelMessage[]; tasks: readonly ChannelTask[] },
): ChannelMessage[] {
  return change.messages.map((entry) => {
    if (entry.threadRootId !== undefined) return entry;
    const stored = store.message(channelId, entry.id);
    // A row never changes its thread, so a later write of a streaming answer keeps it.
    if (stored) return inThread(entry, stored.threadRootId);
    if (!entry.taskId) return entry;
    const task = change.tasks.find((item) => item.id === entry.taskId) ?? store.task(channelId, entry.taskId);
    if (!task || task.requestMessageId === entry.id) return entry;
    const other = (id: string) =>
      change.messages.find((item) => item.id === id && item.id !== entry.id) ?? store.message(channelId, id);
    return inThread(entry, taskThread(task, other));
  });
}

/** The id that a message has in the room, or null when the room does not have it yet. */
export function roomMessageIdOf(store: ChannelStore, channelId: string, messageId: string): number | null {
  const received = store.message(channelId, messageId)?.roomMessageId;
  if (received !== undefined) return received;
  const sent = store.database.commandResult(roomReceipt(channelId, messageId));
  return typeof sent === "number" && sent > 0 ? sent : null;
}

/**
 * The thread that a new message of a person goes in: the one they opened, or the one of the message
 * they quote. The second is what an app without threads sends for an answer to a reply.
 */
export function sentThread(
  store: ChannelStore,
  channelId: string,
  command: { threadRootId?: string; replyToMessageId: string | null },
  sentAfter: number,
): string | undefined {
  if (command.threadRootId === undefined)
    return command.replyToMessageId ? store.message(channelId, command.replyToMessageId)?.threadRootId : undefined;
  const opened = store.message(channelId, command.threadRootId);
  const root = opened?.threadRootId ? store.message(channelId, opened.threadRootId) : opened;
  // A message that never reaches the room cannot hold a thread there, and the reply would reach nobody.
  const unsent =
    root !== null &&
    root.roomMessageId === undefined &&
    (root.sequence <= sentAfter || store.database.commandResult(roomReceipt(channelId, root.id)) === 0);
  if (!root || unsent || !isSharedSpeech(root)) throw new Error(sourceText("error.team.sharedRoomThreadUnavailable"));
  return root.id;
}

/** The local root of a thread of the room, or undefined when this chat does not have it. */
export function receivedThread(
  store: ChannelStore,
  channelId: string,
  thread: number | null | undefined,
): string | undefined {
  if (!thread) return undefined;
  const id = store.messageOfRoom(channelId, thread);
  const root = id ? store.message(channelId, id) : null;
  if (!root) return undefined;
  if (root.threadRootId) return root.threadRootId;
  return isSharedSpeech(root) ? root.id : undefined;
}

/** The messages of one conversation, by the thread they are in. The order of the messages stays. */
export function byThread(store: ChannelStore, channelId: string, messageIds: readonly string[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const id of messageIds) {
    const key = store.message(channelId, id)?.threadRootId ?? "";
    groups.set(key, [...(groups.get(key) ?? []), id]);
  }
  return [...groups.values()];
}

/** `speech` from `start`. The first message of a thread always stays: it is what the thread is about. */
export function recentSpeech(
  speech: readonly ChannelMessage[],
  threadRootId: string | undefined,
  start: number,
): ChannelMessage[] {
  const recent = speech.slice(Math.max(0, start));
  const root = threadRootId ? speech.find((entry) => entry.id === threadRootId) : undefined;
  return root && !recent.includes(root) ? [root, ...recent] : recent;
}
