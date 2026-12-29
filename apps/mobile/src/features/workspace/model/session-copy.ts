import {
  type AgentTask,
  type AgentTasksSnapshot,
  type ConversationSnapshot,
  ROUTINE_QUIET_ANSWER_ITEM_TYPE,
} from "@pokebots/contracts/ipc";
import type { QueryClient } from "@tanstack/react-query";
import { type QueryScope, queryKeys } from "./query-keys";
import { sessionMarks } from "./session-freshness";
import { restoredLists } from "./session-requests";
import type { CachedSessions } from "./workspace-cache";

/** Recent main chats that are not on screen, read one at a time after the open chats. */
export const RECENT_CHAT_PREFETCH_LIMIT = 4;
/** Active task pages first, then the newest, so a cold open does not read every thread. */
export const SESSION_PREFETCH_LIMIT = 6;

function hasData(queryClient: QueryClient, queryKey: readonly unknown[]): boolean {
  const state = queryClient.getQueryState(queryKey);
  return state?.data !== undefined;
}

function withoutQuietAnswers(conversation: ConversationSnapshot): ConversationSnapshot {
  const messages = conversation.messages.filter((message) => message.itemType !== ROUTINE_QUIET_ANSWER_ITEM_TYPE);
  return messages.length === conversation.messages.length ? conversation : { ...conversation, messages };
}

/** Puts the phone's task copy into the query cache without painting over a newer host result. */
export function hydrateSessions(
  queryClient: QueryClient,
  scope: QueryScope,
  serverId: string,
  saved: CachedSessions,
): void {
  for (const list of saved.lists) {
    const queryKey = queryKeys.agentTasks(scope, serverId, list.agentId);
    if (sessionMarks.isListGone(serverId, list.agentId) || hasData(queryClient, queryKey)) continue;
    restoredLists.add(list);
    queryClient.setQueryData(queryKey, list, { updatedAt: saved.savedAt });
  }
  const known = new Set(
    sessionLists(queryClient, scope, serverId).flatMap((list) => list.tasks.map((task) => task.id)),
  );
  for (const page of saved.pages) {
    if (!known.has(page.taskId)) continue;
    if (sessionMarks.page(serverId, page.taskId) === "gone") continue;
    const queryKey = queryKeys.agentTaskConversation(scope, serverId, page.taskId);
    if (hasData(queryClient, queryKey)) {
      if (sessionMarks.page(serverId, page.taskId) === undefined) sessionMarks.mark(serverId, page.taskId, "current");
      continue;
    }
    queryClient.setQueryData(queryKey, withoutQuietAnswers(page.conversation), { updatedAt: saved.savedAt });
    sessionMarks.mark(serverId, page.taskId, "saved");
  }
}

function sessionLists(queryClient: QueryClient, scope: QueryScope, serverId: string): AgentTasksSnapshot[] {
  return queryClient
    .getQueriesData<AgentTasksSnapshot>({ queryKey: queryKeys.agentTaskLists(scope, serverId) })
    .flatMap(([, list]) => (list && !sessionMarks.isListGone(serverId, list.agentId) ? [list] : []));
}

/** The task lists and pages the phone may seal. Gone pages stay out, so a delete is not written back. */
export function collectSessions(queryClient: QueryClient, scope: QueryScope, serverId: string): CachedSessions {
  const lists = sessionLists(queryClient, scope, serverId);
  const pages = queryClient
    .getQueriesData<ConversationSnapshot>({ queryKey: [...queryKeys.serverTasks(scope, serverId), "task"] })
    .flatMap(([key, conversation]) => {
      const taskId = key.at(-1);
      if (typeof taskId !== "string" || !conversation || sessionMarks.page(serverId, taskId) === "gone") return [];
      return [{ taskId, conversation: withoutQuietAnswers(conversation) }];
    });
  return { savedAt: Date.now(), lists, pages };
}

/** Remove a confirmed deletion before the next read. A failed refresh must not restore it. */
export async function removeSessionMessage(
  client: QueryClient,
  scope: QueryScope,
  serverId: string,
  taskId: string,
  messageId: string,
) {
  const queryKey = queryKeys.agentTaskConversation(scope, serverId, taskId);
  const currentConnection = sessionMarks.guard(serverId);
  await client.cancelQueries({ queryKey, exact: true }, { revert: false });
  if (!currentConnection() || sessionMarks.page(serverId, taskId) === "gone") return;
  client.setQueryData<ConversationSnapshot>(
    queryKey,
    (current) =>
      current && {
        ...current,
        messages: current.messages.filter((message) => message.id !== messageId),
      },
  );
  sessionMarks.mark(serverId, taskId, "saved");
  await client.invalidateQueries({ queryKey, exact: true });
}

/** Same text when the sealed copy would not change. `savedAt` is not part of it. */
export function sessionSignature(copy: CachedSessions): string {
  const lists = copy.lists
    .map(
      (list) => `${list.agentId}:${list.tasks.map((task) => `${task.id}/${task.updatedAt}/${task.state}`).join(",")}`,
    )
    .join(";");
  const pages = copy.pages
    .map((page) => `${page.taskId}:${page.conversation.revision}:${page.conversation.messages.length}`)
    .join(",");
  return `${lists}|${pages}`;
}

function activeTask(task: AgentTask): boolean {
  return task.state === "running" || task.state === "queued" || task.activeTurnId !== null;
}

/** Active threads first, then the newest update. Internal threads stay out of the prefetch. */
export function tasksToPrefetch(lists: readonly AgentTasksSnapshot[], limit: number): AgentTask[] {
  return lists
    .flatMap((list) => list.tasks)
    .filter((task) => task.purpose !== "internal")
    .sort((a, b) => {
      const active = Number(activeTask(b)) - Number(activeTask(a));
      return active || b.updatedAt.localeCompare(a.updatedAt);
    })
    .slice(0, limit);
}
