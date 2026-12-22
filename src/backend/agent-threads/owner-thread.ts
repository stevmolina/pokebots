import { randomUUID } from "node:crypto";

/**
 * The start of the id of a side thread that only the owner of the server reads: an action that they
 * approved for a shared room, the tasks that it starts, and the branches of these. The id holds the
 * mark, so it needs no look-up and stays when the thread that it came from is deleted.
 */
export const OWNER_THREAD_PREFIX = "openbot-thread-owner-";

export function isOwnerThread(threadId: string): boolean {
  return threadId.startsWith(OWNER_THREAD_PREFIX);
}

export function newThreadId(ownerOnly: boolean): string {
  return `${ownerOnly ? OWNER_THREAD_PREFIX : "openbot-thread-"}${randomUUID()}`;
}
