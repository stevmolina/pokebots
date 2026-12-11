import type { ConversationSubagent, ConversationTurnTrace, QueueDelivery } from "@pokebots/contracts/ipc";
import {
  type SidebarThreadActivity,
  type SidebarThreadPreference,
  sidebarEventTime,
} from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import type {
  SidebarActiveThreads,
  SidebarAgentState,
  SidebarThreadPreferenceUpdate,
} from "@pokebots/ui/features/sidebar/sidebar-types";
import { createSignal, onCleanup } from "solid-js";
import { z } from "zod";

const STORAGE_KEY = "openbot:sidebar-thread-preferences:v1";
const timestamp = z.number().finite().nonnegative().optional();
const preferencesSchema = z.record(
  z.string(),
  z
    .object({
      pinned: z.boolean().optional(),
      settledAt: timestamp,
      reopenedAt: timestamp,
      snoozed: z.object({ at: z.number().finite(), until: z.number().finite() }).optional(),
    })
    .catch({}),
);

function readPreferences(): Record<string, SidebarThreadPreference> | undefined {
  try {
    return preferencesSchema.parse(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    return undefined;
  }
}

/** The same local scope as the sidebar fold state: a server on desktop, an account and host on web. */
export function createActiveThreadPreferences(scope: (serverId: string | undefined) => string) {
  const [preferences, setPreferences] = createSignal(readPreferences() ?? {});
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) setPreferences(readPreferences() ?? {});
  };
  window.addEventListener("storage", onStorage);
  onCleanup(() => window.removeEventListener("storage", onStorage));
  const key = (serverId: string | undefined, agentId: string, threadId: string) =>
    JSON.stringify([scope(serverId), agentId, threadId]);
  const applyPatches = (entries: readonly SidebarThreadPreferenceUpdate[]) => {
    if (entries.length === 0) return;
    setPreferences((held) => {
      const next = { ...(readPreferences() ?? held) };
      for (const entry of entries) {
        const id = key(entry.serverId, entry.agentId, entry.threadId);
        const updated = { ...next[id], ...entry.patch };
        if (Object.values(updated).some((value) => value !== undefined && value !== false)) next[id] = updated;
        else delete next[id];
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Local storage can be unavailable. The current window still keeps its preferences.
      }
      return next;
    });
  };
  return {
    preference: (serverId, agentId, threadId) => preferences()[key(serverId, agentId, threadId)] ?? {},
    update: (serverId, agentId, threadId, patch) => applyPatches([{ serverId, agentId, threadId, patch }]),
    updateMany: applyPatches,
  } satisfies Pick<SidebarActiveThreads, "preference" | "update" | "updateMany">;
}

interface ShelfMessage {
  author: string;
  body?: string | undefined;
  text?: string | undefined;
  trace?: ConversationTurnTrace | undefined;
  createdAt?: string | undefined;
  turnId?: string | undefined;
  status?: string | undefined;
  subagents?: readonly ConversationSubagent[] | undefined;
}

export function sidebarThreadMessageActivity(
  messages: readonly ShelfMessage[],
  userAuthor: "you" | "user",
  workId: string | undefined,
  queue: readonly QueueDelivery[],
) {
  const latestUser = messages.findLast((message) => message.author === userAuthor);
  const lastTrace = messages.findLast((message) => message.trace?.endedAt)?.trace;
  const userText = (latestUser?.body ?? latestUser?.text)?.trim().replace(/\s+/gu, " ").slice(0, 100);
  const userDelivery = queue.findLast((item) => item.sender.kind === "user");
  const activeSubagents = messages.findLast(
    (message) =>
      message.subagents && (message.turnId === workId || message.subagents.some((agent) => agent.status === "running")),
  )?.subagents;
  const latestReply = messages.findLast((message) => message.author === "assistant" || message.author === "agent");
  return {
    completed: latestReply?.status === "completed",
    failed:
      latestReply?.status === "failed" &&
      sidebarEventTime(latestReply.createdAt) >= sidebarEventTime(latestUser?.createdAt),
    userText,
    finishedAt: sidebarEventTime(lastTrace?.endedAt),
    userAt: Math.max(sidebarEventTime(latestUser?.createdAt), sidebarEventTime(userDelivery?.createdAt)),
    startedAt: workId
      ? sidebarEventTime(messages.find((message) => message.turnId === workId)?.createdAt) || undefined
      : undefined,
    subagents: activeSubagents?.length,
    background: activeSubagents?.some((agent) => agent.status === "running") ?? false,
  };
}

export function sidebarMainThreadActivity(input: {
  state: SidebarAgentState | undefined;
  updatedAt: string | null | undefined;
  failed?: boolean | undefined;
  limited?: boolean | undefined;
  workId?: string | undefined;
  lastMessageAt?: string | undefined;
  messages: readonly ShelfMessage[];
  userAuthor: "you" | "user";
  queue: readonly QueueDelivery[];
  unread: boolean;
}): SidebarThreadActivity {
  const { state, queue } = input;
  const delivery = queue.find(
    (item) => item.status === "running" || item.status === "starting" || item.status === "queued",
  );
  const workId = input.workId ?? delivery?.id;
  const messageActivity = sidebarThreadMessageActivity(input.messages, input.userAuthor, workId, queue);
  // The time of the chat itself: its messages and its own queue. The agent's `updatedAt`
  // also moves for its side threads and its settings, so it names the chat only when the
  // chat gives no time of its own.
  const threadAt = Math.max(
    messageActivity.finishedAt,
    messageActivity.userAt,
    sidebarEventTime(input.lastMessageAt),
    ...input.messages.map((message) => sidebarEventTime(message.createdAt)),
    ...queue.map((item) => sidebarEventTime(item.createdAt)),
  );
  // A chat that has a message time of its own has history. The preview text is not a signal: a new
  // chat shows "No messages yet", and a saved frame shows no preview at all for every chat.
  const hasHistory = threadAt > 0;
  const phase = (() => {
    if (state?.kind === "waiting") return "waiting";
    if (input.limited || state?.kind === "limited") return "limited";
    if (workId || messageActivity.background || (state?.kind === "routine" && state.phase !== "failed"))
      return "working";
    if (input.failed || messageActivity.failed || (state?.kind === "routine" && state.phase === "failed"))
      return "failed";
    if (messageActivity.completed || hasHistory || input.unread || state?.kind === "responded") return "done";
    return "idle";
  })();
  return {
    ...messageActivity,
    phase,
    title: messageActivity.userText,
    eventAt: threadAt || sidebarEventTime(input.updatedAt),
    eventAtIsFallback: threadAt === 0,
    workId,
    startedAt: messageActivity.startedAt ?? (sidebarEventTime(delivery?.createdAt) || undefined),
    unread: input.unread,
  };
}
