/** How many open side threads `list_agents` returns for one agent. */
export const LISTED_OPEN_THREADS = 20;

export interface ListedOpenThread {
  id: string;
  title: string;
  /** This call is already running in the thread. `send_message` refuses that thread. */
  current?: true;
}

interface ListableThread {
  id: string;
  title: string;
  threadId: string;
  updatedAt: string;
  closedAt: string | null;
  routineId?: string | null;
}

/**
 * The open side threads an agent can message, newest first. Routine threads and archived threads
 * are left out: `send_message` refuses both. `currentThreadIds` marks the thread this call runs in.
 */
export function listedOpenThreads(
  tasks: readonly ListableThread[],
  currentThreadIds?: ReadonlySet<string>,
): ListedOpenThread[] {
  const open = tasks.filter((task) => task.closedAt === null && !task.routineId);
  open.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id < b.id ? -1 : 1));
  return open.slice(0, LISTED_OPEN_THREADS).map((task) => ({
    id: task.id,
    title: task.title,
    ...(currentThreadIds?.has(task.threadId) ? { current: true as const } : {}),
  }));
}
