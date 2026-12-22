/**
 * The threads of a shared room, as each client shows them. A thread is flat: a reply carries the id of
 * its first message in `threadRootId`. The main chat leaves the replies out and shows one line under
 * the first message instead. A host without threads sends no `threadRootId`, so nothing changes there.
 */
import type { ChannelMessage, ChannelPage } from "./ipc-chat-channels";
import { isSharedSpeech } from "./shared-rooms-stored";

/** How many faces the line under a message shows. */
const THREAD_FACES = 3;

/** The line of a thread in the main chat. */
export interface RoomThreadLine {
  rootId: string;
  count: number;
  /** The last people and bots that replied, newest first, each one time. */
  authors: ChannelMessage["author"][];
  /** The time of the last reply. */
  lastAt: string;
  /** The first message is not loaded, so the line stands under the message before the last reply. */
  earlier: boolean;
}

/** The part of a page that is in the thread of `rootId`, or in the main chat with null. */
export function roomConversation(page: ChannelPage, rootId: string | null): ChannelPage {
  if (rootId === null && !page.messages.some((entry) => entry.threadRootId !== undefined)) return page;
  const threads = new Map(page.messages.map((entry) => [entry.id, entry.threadRootId ?? null]));
  const shown = (messageId: string) => (threads.get(messageId) ?? null) === rootId;
  return {
    ...page,
    messages: page.messages.filter((entry) => entry.id === rootId || shown(entry.id)),
    tasks: page.tasks.filter((task) => shown(task.requestMessageId)),
  };
}

/** The lines of the threads, by the message of the main chat that each one stands under. */
export function roomThreadLines(messages: readonly ChannelMessage[]): Map<string, RoomThreadLine[]> {
  const main = messages.filter((entry) => entry.threadRootId === undefined && isSharedSpeech(entry));
  const mainIds = new Set(main.map((entry) => entry.id));
  const replies = new Map<string, ChannelMessage[]>();
  for (const entry of messages)
    if (entry.threadRootId !== undefined && isSharedSpeech(entry))
      replies.set(entry.threadRootId, [...(replies.get(entry.threadRootId) ?? []), entry]);
  const lines = new Map<string, RoomThreadLine[]>();
  for (const [rootId, entries] of replies) {
    const last = entries.at(-1);
    if (!last) continue;
    const authors = new Map<string, ChannelMessage["author"]>();
    for (const entry of entries.toReversed())
      if (!authors.has(entry.author.id)) authors.set(entry.author.id, entry.author);
    const under = mainIds.has(rootId)
      ? rootId
      : (main.findLast((entry) => entry.sequence < last.sequence) ?? main[0])?.id;
    if (!under) continue;
    const line: RoomThreadLine = {
      rootId,
      count: entries.length,
      authors: [...authors.values()].slice(0, THREAD_FACES),
      lastAt: last.message.createdAt,
      earlier: under !== rootId,
    };
    lines.set(under, [...(lines.get(under) ?? []), line]);
  }
  return lines;
}
