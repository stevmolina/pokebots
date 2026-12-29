import type { AgentTask } from "@pokebots/contracts/ipc";
import { agentsWaitingForTurn, chatQueueWait } from "@pokebots/contracts/ipc";
import { isInternalTask, shownChatKey } from "@pokebots/team-client/chat-lineage";
import { MAIN_THREAD_ID, type ThreadStatus } from "@pokebots/ui/features/conversation/threads/thread-types";
import {
  computeSidebarAgentStates,
  isAgentWorking,
  sidebarThreadWait,
} from "@pokebots/ui/features/sidebar/sidebar-agent-states";
import type { SidebarThreadEntry } from "@pokebots/ui/features/sidebar/sidebar-types";
import { createMemo } from "solid-js";
import { useTurns } from "../../turns";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { attentionKey } from "../agents/agent-runtime-snapshot";
import { agentThreadAttention } from "../agents/agent-thread-attention";
import { useAgents } from "../agents/agents-context";
import { backgroundWorkKey } from "../conversation/background-work-key";
import { useConversation } from "../conversation/conversation-context";
import { useServers } from "../servers/servers-context";
import { mainMessageTime } from "../sidebar/main-message-times";
import { sidebarMainThreadActivity } from "../sidebar/sidebar-active-threads";
import { useAgentThreads } from "./agent-threads-context";
import { type MainChatActivity, raisedTaskWaits, type ThreadWaits, withRaisedWait } from "./conversation-threads";

/** What a thread needs now: the user, or nothing while it works. Null for a thread at rest. */
export type ThreadActivityState = SidebarThreadEntry["state"];

/**
 * What each thread of each agent does now: the agent's own chat and each open side thread. The
 * sidebar lanes and the tabs of all agents read it. A side thread shows only when its agent's
 * thread list loaded; `agent-tasks-changed` events keep each loaded list current.
 */
export function createThreadActivity() {
  const { activeServerId } = useServers();
  const { agentList } = useAgents();
  const turns = useTurns();
  const { conversations, unreadReplies, agentUnreadReplies, recentReplies } = useConversation();
  const tasks = useAgentTasks();
  const tabs = useAgentThreads();

  /** The badge of each agent's own chat. A turn of a side thread is not in it. */
  const mainStates = createMemo(() =>
    computeSidebarAgentStates({
      agentIds: agentList().map((agent) => agent.id),
      activeTurns: turns.activeTurns(),
      queues: turns.queues(),
      unreadReplies: unreadReplies(),
      recentReplies: recentReplies(),
      ...agentThreadAttention({
        agents: agentList(),
        pendingPrompts: turns.pendingPrompts(),
        approvals: turns.approvals(),
      }),
      failedTurns: turns.failedTurns(),
      usageLimits: turns.usageLimits(),
      waitingForTurn: agentsWaitingForTurn(turns.queueWaits()),
    }),
  );

  /** What the internal work of each chat waits for, so the chat that asked for it needs the person. */
  const raised = createMemo(() => {
    const prompts = Object.values(turns.pendingPrompts());
    const waits: ThreadWaits = {
      prompts: prompts.flatMap((event) => (event?.type === "prompt" ? [event] : [])),
      takeovers: prompts.flatMap((event) => (event?.type === "browser-takeover-requested" ? [event.request] : [])),
      approvals: turns.approvals(),
    };
    return raisedTaskWaits(
      agentList().map((agent) => tasks.snapshot(agent.id)),
      waits,
    );
  });

  /** The badge of the agent's own chat, with what its internal work waits for. */
  const mainBadge = (agentId: string) =>
    withRaisedWait(mainStates()[agentId], raised().get(shownChatKey({ agentId, taskId: null })));

  /** The agent's own chat: a wait for the user first, then a running turn. */
  const mainBackgroundWork = (agentId: string) => turns.backgroundWork()[backgroundWorkKey(agentId, null)];

  function mainState(agentId: string): ThreadActivityState | null {
    const state = mainBadge(agentId);
    if (state?.kind === "waiting") return state;
    // Work that runs on after its turn, such as a background subagent, keeps the agent's own chat at work.
    if (turns.sendingTurns()[agentId] !== undefined || mainBackgroundWork(agentId) !== undefined)
      return { kind: "working" };
    // A message that waits for its turn is work to do, so the chat is not at rest.
    if (chatQueueWait(turns.queueWaits(), agentId)) return { kind: "working" };
    return isAgentWorking(agentId, turns.activeTurns(), turns.queues()) ? { kind: "working" } : null;
  }

  /** A side thread: a running turn that waits for the user, or works. */
  function sideState(task: AgentTask): ThreadActivityState | null {
    const reason = raised().get(shownChatKey({ agentId: task.agentId, taskId: task.id }));
    if (reason) return { kind: "waiting", reason, detail: null };
    if (task.state !== "running" && !tasks.sendingToTask(task.id)) return null;
    const prompt = turns.pendingPrompts()[attentionKey(task.agentId, task.threadId)];
    const approval = turns
      .approvals()
      .find((entry) => entry.agentId === task.agentId && entry.threadId === task.threadId);
    return sidebarThreadWait(prompt, approval) ?? { kind: "working" };
  }

  /** The state of a thread as a tab shows it. A thread at rest has no badge. */
  function threadStatus(agentId: string, threadId: string): ThreadStatus {
    const task =
      threadId === MAIN_THREAD_ID ? undefined : tasks.snapshot(agentId)?.tasks.find((entry) => entry.id === threadId);
    const state = threadId === MAIN_THREAD_ID ? mainState(agentId) : task ? sideState(task) : null;
    if (state?.kind === "waiting") return { kind: "waiting", reason: state.reason };
    if (threadId === MAIN_THREAD_ID && chatQueueWait(turns.queueWaits(), agentId)?.state === "queued")
      return { kind: "queued" };
    if (state?.kind === "working") return { kind: "working" };
    if (task?.state === "queued") return { kind: "queued" };
    if (task?.outcome === "failed") return { kind: "failed" };
    return { kind: "idle" };
  }

  /** The agent's own chat for its Chats tab and header switcher, with the same phase as its sidebar row. */
  function mainChat(agentId: string): MainChatActivity {
    const unread = unreadReplies()[agentId] ?? 0;
    const { phase, step, eventAt } = sidebarMainThreadActivity({
      progress: turns.turnProgress()[agentId],
      state: mainBadge(agentId),
      updatedAt: undefined,
      lastMessageAt: mainMessageTime(activeServerId(), agentId),
      workId: turns.activeTurns()[agentId] ?? (turns.sendingTurns()[agentId] !== undefined ? "sending" : undefined),
      backgroundWorkSince: mainBackgroundWork(agentId),
      failed: Boolean(turns.failedTurns()[agentId]),
      limited: turns.usageLimits()[agentId] !== undefined,
      messages: conversations[agentId]?.messages ?? [],
      queue: turns.queues()[agentId]?.deliveries ?? [],
      wait: chatQueueWait(turns.queueWaits(), agentId),
      userAuthor: "you",
      unread: unread > 0,
    });
    return {
      updatedAt: eventAt ? new Date(eventAt).toISOString() : "",
      status: threadStatus(agentId, MAIN_THREAD_ID),
      activity: step,
      phase,
      unread,
    };
  }

  /** Each thread that needs the user or works, of every agent. */
  const entries = createMemo((): SidebarThreadEntry[] => {
    const hidden = tabs.hidden();
    const result: SidebarThreadEntry[] = [];
    for (const agent of agentList()) {
      const main = mainState(agent.id);
      if (main)
        result.push({
          agentId: agent.id,
          threadId: MAIN_THREAD_ID,
          title: null,
          state: main,
          updatedAt: mainMessageTime(activeServerId(), agent.id) ?? null,
        });
      for (const task of tasks.snapshot(agent.id)?.tasks ?? []) {
        if (task.state === "closed" || hidden.has(task.id) || isInternalTask(task)) continue;
        const state = sideState(task);
        if (state)
          result.push({ agentId: agent.id, threadId: task.id, title: task.title, state, updatedAt: task.updatedAt });
      }
    }
    // The thread that changed last comes first.
    return result.sort(
      (left, right) =>
        (Date.parse(right.updatedAt ?? "") || 0) - (Date.parse(left.updatedAt ?? "") || 0) ||
        left.agentId.localeCompare(right.agentId) ||
        left.threadId.localeCompare(right.threadId),
    );
  });

  /** The agents with a reply that the user did not read, in their own chat or a side thread. */
  const unreadAgentIds = createMemo(() => {
    const unread = agentUnreadReplies();
    return new Set(Object.keys(unread).filter((agentId) => (unread[agentId] ?? 0) > 0));
  });

  return { entries, mainChat, raised, threadStatus, unreadAgentIds };
}
