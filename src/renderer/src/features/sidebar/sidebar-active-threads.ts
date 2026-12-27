import { expandAttachmentReferences } from "@pokebots/contracts/attachment-references";
import { expandChatTagReferences } from "@pokebots/contracts/chat-tag-references";
import {
  type AgentQueueWait,
  CODING_SENDER_ID,
  type ConversationSubagent,
  type ConversationTurnTrace,
  type QueueDelivery,
  type ThreadSettlementPatch,
  type ThreadSettlementSnapshot,
  type ThreadSettlementState,
  threadSettlementKey,
} from "@pokebots/contracts/ipc";
import { quotePreviewText } from "@pokebots/contracts/screen-context";
import { chatActivity, chatRun } from "@pokebots/team-client/chat-state";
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

/**
 * The host side of the preferences, on a host with `thread-settlement-v1`. The host keeps them for the
 * member, so every device shows the same shelves, and it settles and wakes chats itself.
 */
export interface ServerThreadSettlementSource {
  /** Whether the host of this server keeps the preferences. */
  supported: (serverId: string | undefined) => boolean;
  /** The states that the host gave last, or undefined before the first read. */
  snapshot: (serverId: string | undefined) => ThreadSettlementSnapshot | undefined;
  /** Shows the changes at once and sends them to the host, now or when it answers again. */
  update: (serverId: string | undefined, patches: ThreadSettlementPatch[]) => void;
  /** Keeps changes of this device for a host that did not say yet whether it keeps the preferences. */
  holdUnanswered: (serverId: string | undefined, patches: ThreadSettlementPatch[]) => void;
}

/** The wire change for a sidebar change: a field set to undefined is cleared on the host. */
function threadSettlementPatch(
  agentId: string,
  threadId: string,
  patch: SidebarThreadPreference,
): ThreadSettlementPatch {
  const wire: ThreadSettlementPatch = { agentId, threadId };
  if ("pinned" in patch) wire.pinned = patch.pinned ?? null;
  if ("settledAt" in patch) wire.settledAt = patch.settledAt ?? null;
  if ("reopenedAt" in patch) wire.reopenedAt = patch.reopenedAt ?? null;
  if ("snoozed" in patch) wire.snoozed = patch.snoozed ?? null;
  return wire;
}

function serverPreference(state: ThreadSettlementState | undefined): SidebarThreadPreference {
  return {
    pinned: state?.pinned,
    settledAt: state?.settledAt,
    settledBy: state?.settledBy,
    reopenedAt: state?.reopenedAt,
    snoozed: state?.snoozed,
    serverDecides: true,
  };
}

// A storage event reaches other windows only. Both lists in this window use this signal.
const [preferences, setPreferences] = createSignal(readPreferences() ?? {});

/**
 * The same local scope as the sidebar fold state: a server on desktop, an account and host on web. A
 * server whose host keeps the preferences (`server`) uses the host's states instead of this device's.
 */
export function createActiveThreadPreferences(
  scope: (serverId: string | undefined) => string,
  server?: ServerThreadSettlementSource,
) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) setPreferences(readPreferences() ?? {});
  };
  window.addEventListener("storage", onStorage);
  onCleanup(() => window.removeEventListener("storage", onStorage));
  const key = (serverId: string | undefined, agentId: string, threadId: string) =>
    JSON.stringify([scope(serverId), agentId, threadId]);
  // The states of one host snapshot by chat, built once for each snapshot that the host sends.
  const indexed = new WeakMap<ThreadSettlementSnapshot, Map<string, ThreadSettlementState>>();
  const serverState = (serverId: string | undefined, agentId: string, threadId: string) => {
    const snapshot = server?.snapshot(serverId);
    if (!snapshot) return undefined;
    let states = indexed.get(snapshot);
    if (!states) {
      states = new Map(snapshot.threads.map((state) => [threadSettlementKey(state.agentId, state.threadId), state]));
      indexed.set(snapshot, states);
    }
    return states.get(threadSettlementKey(agentId, threadId));
  };
  const applyLocal = (entries: readonly SidebarThreadPreferenceUpdate[]) => {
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
  const applyPatches = (entries: readonly SidebarThreadPreferenceUpdate[]) => {
    const local: SidebarThreadPreferenceUpdate[] = [];
    const remote = new Map<string | undefined, ThreadSettlementPatch[]>();
    for (const entry of entries) {
      if (server?.supported(entry.serverId)) {
        const patches = remote.get(entry.serverId) ?? [];
        patches.push(threadSettlementPatch(entry.agentId, entry.threadId, entry.patch));
        remote.set(entry.serverId, patches);
      } else {
        local.push(entry);
        // Only a settle or an unsettle of the member names the reopen. The clean-up of an old state on this
        // device does not, and it must not change what the host keeps.
        if ("reopenedAt" in entry.patch)
          server?.holdUnanswered(entry.serverId, [threadSettlementPatch(entry.agentId, entry.threadId, entry.patch)]);
      }
    }
    applyLocal(local);
    for (const [serverId, patches] of remote) server?.update(serverId, patches);
  };
  return {
    preference: (serverId, agentId, threadId) => {
      if (server?.supported(serverId)) return serverPreference(serverState(serverId, agentId, threadId));
      return preferences()[key(serverId, agentId, threadId)] ?? {};
    },
    update: (serverId, agentId, threadId, patch) => applyPatches([{ serverId, agentId, threadId, patch }]),
    updateMany: applyPatches,
  } satisfies Pick<SidebarActiveThreads, "preference" | "update" | "updateMany">;
}

/**
 * The preferences that this device kept for a server before its host kept them, as changes for the
 * host's seed route. The host saves them only when it has no states of the member yet.
 */
export function localThreadSettlementSeed(scopeKey: string): ThreadSettlementPatch[] {
  const stored = readPreferences() ?? {};
  return Object.entries(stored).flatMap(([id, preference]) => {
    try {
      const parsed = z.array(z.string()).safeParse(JSON.parse(id));
      if (!parsed.success || parsed.data[0] !== scopeKey) return [];
      const [, agentId, threadId] = parsed.data;
      if (!agentId || !threadId) return [];
      const patch = threadSettlementPatch(agentId, threadId, {
        pinned: preference.pinned,
        settledAt: preference.settledAt,
        reopenedAt: preference.reopenedAt,
        snoozed: preference.snoozed,
      });
      // A seed only adds: a field that this device does not hold stays absent.
      for (const field of ["pinned", "settledAt", "reopenedAt", "snoozed"] as const)
        if (patch[field] === null || patch[field] === false) delete patch[field];
      return Object.keys(patch).length > 2 ? [patch] : [];
    } catch {
      return [];
    }
  });
}

interface ShelfMessage {
  id?: string | undefined;
  itemType?: string | undefined;
  author: string;
  body?: string | undefined;
  text?: string | undefined;
  trace?: ConversationTurnTrace | undefined;
  createdAt?: string | undefined;
  turnId?: string | undefined;
  status?: string | undefined;
  subagents?: readonly ConversationSubagent[] | undefined;
  senderMember?: { id: string } | undefined;
}

/**
 * A message as a row title: each tag and file marker shows as its words, on one line. Other text stays
 * as written. The whole body is read before the cut, so the cut never leaves a part of a marker.
 */
function messageTitle(body: string): string {
  const tags = expandChatTagReferences(body, (tag) => (tag.kind === "quote" ? quotePreviewText(tag) : undefined));
  return expandAttachmentReferences(tags).trim().replace(/\s+/gu, " ").slice(0, 100);
}

export function sidebarThreadMessageActivity(
  messages: readonly ShelfMessage[],
  userAuthor: "you" | "user",
  workId: string | undefined,
  queue: readonly QueueDelivery[],
) {
  // The host wakes a chat with the author of a person. The row keeps the request of the person.
  const latestUser = messages.findLast(
    (message) => message.author === userAuthor && message.senderMember?.id !== CODING_SENDER_ID,
  );
  const lastTrace = messages.findLast((message) => message.trace?.endedAt)?.trace;
  const userBody = latestUser?.body ?? latestUser?.text;
  const userDelivery = queue.findLast((item) => item.sender.kind === "user");
  // History can contain a running marker from an older turn. Only live work identifies active helpers.
  const activeSubagents = workId
    ? messages.findLast((message) => message.turnId === workId && message.subagents)?.subagents
    : undefined;
  const latestReply = messages.findLast((message) => message.author === "assistant" || message.author === "agent");
  return {
    completed: latestReply?.status === "completed",
    failed:
      latestReply?.status === "failed" &&
      sidebarEventTime(latestReply.createdAt) >= sidebarEventTime(latestUser?.createdAt),
    userText: userBody === undefined ? undefined : messageTitle(userBody),
    finishedAt: sidebarEventTime(lastTrace?.endedAt),
    userAt: Math.max(sidebarEventTime(latestUser?.createdAt), sidebarEventTime(userDelivery?.createdAt)),
    startedAt: workId
      ? sidebarEventTime(messages.find((message) => message.turnId === workId)?.createdAt) || undefined
      : undefined,
    subagents: activeSubagents?.length,
  };
}

export function sidebarMainThreadActivity(input: {
  state: SidebarAgentState | undefined;
  updatedAt: string | null | undefined;
  failed?: boolean | undefined;
  limited?: boolean | undefined;
  progress?: { turnId: string; activity?: string | undefined; running?: boolean | undefined } | undefined;
  workId?: string | undefined;
  backgroundWorkSince?: number | undefined;
  lastMessageAt?: string | undefined;
  messages: readonly ShelfMessage[];
  userAuthor: "you" | "user";
  queue: readonly QueueDelivery[];
  /** The message of this chat that the host reports as waiting for its turn. */
  wait?: AgentQueueWait | undefined;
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
  // A send that the host did not answer yet is work, until the queue shows that it waits.
  const sending = input.workId === "sending" && !input.wait && !queue.some((item) => item.status === "queued");
  const run = chatRun({
    needsUser: state?.kind === "waiting",
    limited: input.limited || state?.kind === "limited",
    working:
      sending ||
      (input.workId !== undefined && input.workId !== "sending") ||
      input.backgroundWorkSince !== undefined ||
      (state?.kind === "routine" && state.phase === "running"),
    deliveries: queue,
    wait: input.wait,
    failed: (input.failed ?? messageActivity.failed) || (state?.kind === "routine" && state.phase === "failed"),
    done: messageActivity.completed || hasHistory || input.unread || state?.kind === "responded",
  });
  const { phase } = run;
  const progress = input.progress?.turnId === input.workId ? input.progress : undefined;
  const last = input.messages.at(-1);
  // Only provider reasoning items have these ids. Ordinary commentary can describe any step.
  const reasoning =
    input.workId &&
    last?.turnId === input.workId &&
    last.status === "streaming" &&
    last.itemType === "commentary" &&
    /:(?:reasoning|thought(?::\d+)?)$/u.test(last.id ?? "");
  return {
    ...messageActivity,
    phase,
    queue: run.queue,
    step:
      phase === "working" && !run.queue
        ? reasoning && !progress?.running
          ? "thinking"
          : chatActivity(progress?.activity)
        : undefined,
    waitReason: state?.kind === "waiting" ? state.reason : undefined,
    title: messageActivity.userText,
    eventAt: threadAt || sidebarEventTime(input.updatedAt),
    eventAtIsFallback: threadAt === 0,
    workId,
    startedAt: messageActivity.startedAt ?? (sidebarEventTime(delivery?.createdAt) || input.backgroundWorkSince),
    unread: input.unread,
  };
}
