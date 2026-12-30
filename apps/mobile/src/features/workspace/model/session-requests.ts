import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { AgentTasksSnapshot, ConversationSnapshot } from "@pokebots/contracts/ipc";
import { errorReference } from "@pokebots/user-errors";
import type { QueryClient } from "@tanstack/react-query";
import { type QueryScope, queryKeys } from "./query-keys";
import { sessionMarks } from "./session-freshness";
/** 403 or 404 from the mobile transport. A network failure and a 401 are not access loss. */
export function isAccessLoss(error: unknown): boolean {
  const reference = errorReference(error);
  return reference?.startsWith("http/403") === true || reference?.startsWith("http/404") === true;
}

export const restoredLists = new WeakSet<AgentTasksSnapshot>();

/**
 * A confirmed host list dropped these tasks. Their pages are not shown or sealed again.
 * Called only from a host event or a host read, never from the saved copy.
 */
export function dropDepartedTaskPages(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  before: AgentTasksSnapshot | undefined,
  after: AgentTasksSnapshot,
): boolean {
  // A confirmed host list clears soft `gone` (and refused `gone` after reconnect) and acknowledges started tasks.
  if (!sessionMarks.isListGone(serverId, after.agentId)) {
    for (const task of after.tasks) sessionMarks.confirmTask(serverId, task.id);
  }
  if (!before) return false;
  const kept = new Set(after.tasks.map((task) => task.id));
  const missingStarted = before.tasks.some((task) => !kept.has(task.id) && sessionMarks.isStarted(serverId, task.id));
  // A full list hit the host cap (`INPUT_LIMITS.agentTasks`), so missing tasks may be outside the window.
  if (after.tasks.length >= INPUT_LIMITS.agentTasks) return missingStarted;
  const departed = before.tasks.filter((task) => !kept.has(task.id) && !sessionMarks.isStarted(serverId, task.id));
  if (!departed.length) return missingStarted;
  for (const task of departed) sessionMarks.mark(serverId, task.id, "gone");
  queueMicrotask(() => {
    for (const task of departed)
      queryClient.removeQueries({
        queryKey: queryKeys.agentTaskConversation(scope, serverId, task.id),
        exact: true,
      });
  });
  return missingStarted;
}

/** A list read. 403 and 404 drop that agent's saved tasks. Any other failure keeps them. */
export async function readTaskList(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  agentId: string,
  read: () => Promise<AgentTasksSnapshot>,
): Promise<AgentTasksSnapshot> {
  if (sessionMarks.isListGone(serverId, agentId)) throw new Error("The task list is no longer on the server.");
  const queryKey = queryKeys.agentTasks(scope, serverId, agentId);
  const valid = sessionMarks.guard(serverId);
  const before = queryClient.getQueryData<AgentTasksSnapshot>(queryKey);
  try {
    const snapshot = await read();
    if (!valid() || sessionMarks.isListGone(serverId, agentId)) throw new Error("Expired task list");
    const latest = queryClient.getQueryData<AgentTasksSnapshot>(queryKey);
    if (latest && latest !== before && !restoredLists.has(latest)) return latest;
    dropDepartedTaskPages(queryClient, scope, serverId, queryClient.getQueryData(queryKey), snapshot);
    return snapshot;
  } catch (error) {
    if (valid() && isAccessLoss(error)) {
      const tasks = queryClient.getQueryData<AgentTasksSnapshot>(queryKey)?.tasks.map((task) => task.id) ?? [];
      sessionMarks.loseList(serverId, agentId, tasks);
      queueMicrotask(() => {
        queryClient.removeQueries({ queryKey, exact: true });
        for (const taskId of tasks)
          queryClient.removeQueries({
            queryKey: queryKeys.agentTaskConversation(scope, serverId, taskId),
            exact: true,
          });
      });
    }
    throw error;
  }
}

/** A task page read. 403 and 404 drop that page. A network failure keeps the saved copy. */
export async function readTaskPage(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  agentId: string,
  taskId: string,
  read: () => Promise<ConversationSnapshot>,
): Promise<ConversationSnapshot> {
  const refused = () => sessionMarks.isListGone(serverId, agentId) || sessionMarks.page(serverId, taskId) === "gone";
  if (refused()) throw new Error("The chat is no longer on the server.");
  const valid = sessionMarks.guard(serverId);
  const key = queryKeys.agentTaskConversation(scope, serverId, taskId);
  const before = queryClient.getQueryData<ConversationSnapshot>(key);
  try {
    const page = await read();
    if (!valid() || refused()) throw new Error("Expired task page");
    const latest = queryClient.getQueryData<ConversationSnapshot>(key);
    if (
      latest &&
      latest !== before &&
      sessionMarks.page(serverId, taskId) === "current" &&
      latest.revision > page.revision
    )
      return latest;
    sessionMarks.mark(serverId, taskId, "current");
    return page;
  } catch (error) {
    if (valid() && !refused() && !isAccessLoss(error) && queryClient.getQueryData(key) === before && before)
      sessionMarks.mark(serverId, taskId, "saved");
    if (valid() && isAccessLoss(error)) {
      sessionMarks.refuseTask(serverId, taskId);
      queueMicrotask(() =>
        queryClient.removeQueries({
          queryKey: queryKeys.agentTaskConversation(scope, serverId, taskId),
          exact: true,
        }),
      );
    }
    throw error;
  }
}
