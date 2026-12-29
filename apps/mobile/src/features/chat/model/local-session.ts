/** The route id of a new session before this phone had a local id for it. Same value as `DRAFT_THREAD_ID`. */
const LEGACY_DRAFT_ID = "new";

/**
 * A new session's id on this phone, before the host has one. It is not a host task id: the outbox
 * keeps `taskId` null until the host answers, so a bundle from the store build still reads the queue.
 * The prefix keeps it off the host's own ids.
 */
const LOCAL_SESSION_ID = /^local-[A-Za-z0-9][A-Za-z0-9_-]{7,120}$/u;

export function isLocalSessionId(value: string | null | undefined): value is string {
  return typeof value === "string" && LOCAL_SESSION_ID.test(value);
}

/** A session the host has not created yet: the old `new` route, or a local id. */
export function isUnstartedSession(taskId: string | null | undefined): boolean {
  return taskId === LEGACY_DRAFT_ID || isLocalSessionId(taskId);
}

/** The caller supplies the device UUID generator. The host never receives this route id. */
export function createLocalSessionId(randomId: () => string): string {
  return `local-${randomId()}`;
}

/** A search result starts a separate visit on both the phone and the tablet detail pane. */
export function searchedChatRoute(
  agent: { id: string; serverId: string },
  tasks: boolean,
  messageId: string | undefined,
  randomId: () => string,
) {
  const params = { agentId: agent.id, serverId: agent.serverId };
  if (messageId || !tasks)
    return { pathname: "/chat/[agentId]" as const, params: { ...params, ...(messageId ? { messageId } : {}) } };
  return { pathname: "/task/[taskId]" as const, params: { ...params, taskId: createLocalSessionId(randomId) } };
}
