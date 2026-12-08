import {
  type AgentApproval,
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutSnapshot,
  type SidebarSection,
} from "@pokebots/contracts/ipc";
import type { AvatarMood } from "@pokebots/ui/bloub-avatar";
import type { AgentProfile } from "@pokebots/ui/data";
import { computeAgentAvatarMoods } from "@pokebots/ui/features/agents/agent-avatar-mood";
import { MAIN_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import { sidebarAgentOrder } from "@pokebots/ui/features/sidebar/sidebar-agent-order";
import { computeSidebarAgentStates } from "@pokebots/ui/features/sidebar/sidebar-agent-states";
import type { SidebarThreadActivity } from "@pokebots/ui/features/sidebar/sidebar-thread-shelves";
import type {
  SidebarAgentState,
  SidebarAgentThreads,
  SidebarMachineAgentRef,
  SidebarMachineAttention,
} from "@pokebots/ui/features/sidebar/sidebar-types";
import type { AgentTaskLists } from "../agent-tasks/agent-tasks-state";
import { taskWaitsFor } from "../agent-threads/conversation-threads";
import { sidebarTaskActivity } from "../agent-threads/sidebar-agent-threads";
import { sidebarMainThreadActivity } from "../sidebar/sidebar-active-threads";
import type { MachineActivity } from "./machine-activity";

type SideThreads = ReturnType<NonNullable<SidebarAgentThreads["activity"]>>;

/** The chats and folders of one server, as the "All machines" view merges them. */
export interface AllMachinesSource {
  serverId: string;
  /** The agents of the server, without the hidden ones, with their own ids. */
  agents: readonly AgentProfile[];
  agentStates: Readonly<Record<string, SidebarAgentState>>;
  agentMoods: Readonly<Record<string, AvatarMood>>;
  layout: SidebarLayoutSnapshot | null;
  mainThreads?: ReadonlyMap<string, SidebarThreadActivity>;
  sideThreads?: ReadonlyMap<string, SideThreads>;
  /** A side thread of an agent waits for the user. The agent's own state does not show it. */
  threadWaits?: boolean | undefined;
  reconnecting?: boolean | undefined;
}

/** What the sidebar shows in the "All machines" view: the chats of the chosen machines as one list. */
export interface AllMachinesSidebar {
  agents: AgentProfile[];
  agentStates: Record<string, SidebarAgentState>;
  agentMoods: Record<string, AvatarMood>;
  layout: SidebarLayoutSnapshot;
  agentServers: Map<string, SidebarMachineAgentRef>;
  sectionServers: Map<string, string>;
  mainThreads: Map<string, SidebarThreadActivity>;
  sideThreads: Map<string, SideThreads>;
  /** What each machine holds for the user, also a machine that the filter hides. */
  attention: Record<string, SidebarMachineAttention>;
}

/**
 * The id of a row or a folder of another server in the merged list. Two servers can have an agent or
 * a folder with the same id, as a server copied from another does, so each id names its server.
 */
function scopedId(serverId: string, id: string): string {
  return `machine:${serverId}:${id}`;
}

/**
 * The states and the faces of the agents of a server that the window does not have open, from what
 * the server reported: its turns, queues, questions and approvals, and its unread counts.
 */
export function machineAgentActivity(input: {
  agents: readonly AgentProfile[];
  activity: MachineActivity | null;
  unreadReplies: Readonly<Record<string, number>>;
  lists: AgentTaskLists | undefined;
}) {
  const activity = input.activity;
  const activeTurns = { ...activity?.activeTurns };
  const unreadThreadReplies: Record<string, number> = {};
  const sideThreads = new Map<string, SideThreads>();
  const pending = Object.values(activity?.pendingPrompts ?? {});
  const waits = {
    prompts: pending.flatMap((event) => (event?.type === "prompt" ? [event] : [])),
    takeovers: pending.flatMap((event) => (event?.type === "browser-takeover-requested" ? [event.request] : [])),
    approvals: Object.values(activity?.pendingApprovals ?? {}).filter(
      (item): item is AgentApproval => item !== undefined,
    ),
  };
  for (const { id } of input.agents) {
    const threads = [];

    for (const task of input.lists?.snapshots[id]?.tasks ?? []) {
      if (task.state === "closed") continue;
      if (task.state === "running") activeTurns[id] ??= task.activeTurnId ?? task.id;
      const unread = input.lists?.unread[id]?.[task.id] ?? 0;
      unreadThreadReplies[id] = (unreadThreadReplies[id] ?? 0) + unread;
      threads.push(sidebarTaskActivity(task, { waiting: taskWaitsFor(task, waits), unread }));
    }
    sideThreads.set(id, threads);
  }
  const common = {
    agentIds: input.agents.map((agent) => agent.id),
    activeTurns,
    queues: activity?.queues ?? {},
    failedTurns: activity?.failedTurns ?? {},
    pendingPrompts: activity?.pendingPrompts ?? {},
    pendingApprovals: activity?.pendingApprovals ?? {},
    recentReplies: {},
  };
  // The queues of a runtime snapshot are agent-wide. The chat of an agent keeps only its
  // own work: a delivery of a side thread, named by the thread list of that agent, or a
  // running delivery of a turn that is not the chat's active turn, is not its work.
  const mainQueues = Object.fromEntries(
    input.agents.map((agent) => {
      const tasks = input.lists?.snapshots[agent.id]?.tasks ?? [];
      const sideTurnIds = new Set(tasks.flatMap((task) => (task.activeTurnId ? [task.activeTurnId] : [])));
      const sideDeliveryIds = new Set([
        ...tasks.flatMap((task) => task.queuedMessages.map((message) => message.deliveryId)),
        ...tasks.flatMap((task) => (task.queue ?? []).map((delivery) => delivery.id)),
      ]);
      const mainTurnId = activity?.activeTurns[agent.id];
      return [
        agent.id,
        {
          agentId: agent.id,
          deliveries: (activity?.queues[agent.id]?.deliveries ?? []).filter(
            (delivery) =>
              !sideDeliveryIds.has(delivery.id) &&
              !(delivery.turnId && sideTurnIds.has(delivery.turnId)) &&
              !(
                (delivery.status === "starting" || delivery.status === "running") &&
                mainTurnId &&
                delivery.turnId &&
                delivery.turnId !== mainTurnId
              ),
          ),
        },
      ] as const;
    }),
  );
  const mainStates = computeSidebarAgentStates({
    ...common,
    queues: mainQueues,
    activeTurns: activity?.activeTurns ?? {},
    pendingPrompts: Object.fromEntries(
      Object.entries(common.pendingPrompts).filter(([, event]) =>
        event?.type === "prompt"
          ? event.threadId === MAIN_THREAD_ID
          : event?.type === "browser-takeover-requested" && event.request.threadId === MAIN_THREAD_ID,
      ),
    ),
    pendingApprovals: Object.fromEntries(
      Object.entries(common.pendingApprovals).filter(([, approval]) => approval?.threadId === MAIN_THREAD_ID),
    ),
    unreadReplies: input.unreadReplies,
  });
  const mainThreads = new Map(
    input.agents.map((agent) => [
      agent.id,
      sidebarMainThreadActivity({
        state: mainStates[agent.id],
        updatedAt: agent.updatedAt,
        hasHistory: Boolean(agent.preview),
        workId: activity?.activeTurns[agent.id] ?? undefined,
        failed: Boolean(activity?.failedTurns[agent.id]),
        // The newest message of the chat itself, as the snapshot reported it. It gives
        // the chat its own time, which the agent's `updatedAt` does not.
        messages: (activity?.liveMessages?.[agent.id] ?? []).map((message) => ({
          author: message.author,
          createdAt: message.createdAt ?? message.time,
        })),
        userAuthor: "user",
        queue: mainQueues[agent.id]?.deliveries ?? [],
        unread: (input.unreadReplies[agent.id] ?? 0) > 0,
      }),
    ]),
  );
  return {
    agentStates: computeSidebarAgentStates({
      ...common,
      unreadReplies: { ...input.unreadReplies },
      unreadThreadReplies,
    }),
    agentMoods: computeAgentAvatarMoods(common),
    mainThreads,
    sideThreads,
    threadWaits: [...sideThreads.values()].some((threads) =>
      threads.some((thread) => thread.activity.phase === "waiting"),
    ),
  };
}

function machineAttention(source: AllMachinesSource): SidebarMachineAttention | undefined {
  const states = Object.values(source.agentStates);
  if (source.threadWaits || states.some((state) => state.kind === "waiting")) return "waiting";
  return states.some((state) => state.kind === "unread") ? "unread" : undefined;
}

/**
 * Merges the servers of the "All machines" view into the props of one sidebar. The agents of the open
 * server keep their own ids, so their rows keep their menus, their unread marks and their threads;
 * the agents of the other servers get an id that names their server. Each server keeps its own
 * folders, in the order of the server menu; the agents in no folder of any server are in "Settled".
 *
 * `filter` keeps one server, or every server when it is null. The attention of each machine counts
 * every server, so a chip shows its dot while the filter hides that machine.
 */
export function mergeAllMachinesSidebar(input: {
  sources: readonly AllMachinesSource[];
  activeServerId: string;
  filter: string | null;
}): AllMachinesSidebar {
  const result: AllMachinesSidebar = {
    agents: [],
    agentStates: {},
    agentMoods: {},
    layout: { revision: 0, sections: [], order: [], agentAssignments: {}, agentOrder: [] },
    agentServers: new Map(),
    sectionServers: new Map(),
    mainThreads: new Map(),
    sideThreads: new Map(),
    attention: {},
  };
  const folderOrder: string[] = [];
  for (const source of input.sources) {
    const attention = machineAttention(source);
    if (attention) result.attention[source.serverId] = attention;
    if (input.filter !== null && input.filter !== source.serverId) continue;
    const own = source.serverId === input.activeServerId;
    const rowId = (agentId: string) => (own ? agentId : scopedId(source.serverId, agentId));
    for (const agent of source.agents) {
      const id = rowId(agent.id);
      result.agents.push(own ? agent : { ...agent, id });
      result.agentServers.set(id, {
        serverId: source.serverId,
        agentId: agent.id,
        ...(source.reconnecting ? { reconnecting: true } : {}),
      });
      const main = source.mainThreads?.get(agent.id);
      if (main) result.mainThreads.set(id, main);
      const sides = source.sideThreads?.get(agent.id);
      if (sides) result.sideThreads.set(id, sides);
      const state = source.agentStates[agent.id];
      if (state) result.agentStates[id] = state;
      const mood = source.agentMoods[agent.id];
      if (mood) result.agentMoods[id] = mood;
    }
    const layout = source.layout;
    if (!layout) continue;
    // The folders of a server, by their ids in the merged list. The people and "Settled" are shared.
    const folders = new Map<string, string>(
      layout.sections.map((section) => [section.id, scopedId(source.serverId, section.id)]),
    );
    for (const section of layout.sections) {
      const id = folders.get(section.id) ?? section.id;
      const parentId = section.parentId === undefined ? undefined : folders.get(section.parentId);
      const merged: SidebarSection =
        parentId === undefined ? { id, name: section.name } : { id, name: section.name, parentId };
      result.layout.sections.push(merged);
      result.sectionServers.set(id, source.serverId);
    }
    for (const sectionId of layout.order) {
      const id = folders.get(sectionId);
      if (id) folderOrder.push(id);
    }
    for (const [agentId, sectionId] of Object.entries(layout.agentAssignments)) {
      const id = folders.get(sectionId);
      if (id) result.layout.agentAssignments[rowId(agentId)] = id;
    }
    result.layout.agentOrder.push(...layout.agentOrder.map(rowId));
  }
  result.layout.order = [SIDEBAR_PEOPLE_SECTION_ID, ...folderOrder, SIDEBAR_UNASSIGNED_SECTION_ID];
  return result;
}

const EMPTY_HIDDEN_AGENT_IDS: ReadonlySet<string> = new Set();

/**
 * Orders the merged "All machines" agents in the same top-to-bottom order as the sidebar so
 * Global Search (⌘K) and its ⌘1-9 shortcuts match what the user sees in the sidebar.
 */
export function allMachinesSearchAgents(merged: Pick<AllMachinesSidebar, "agents" | "layout">): AgentProfile[] {
  return sidebarAgentOrder(merged.agents, {
    layout: merged.layout,
    pinnedItems: [],
    hiddenAgentIds: EMPTY_HIDDEN_AGENT_IDS,
  });
}

/**
 * The agent and the server that a pick of a row of a list acts on. A row of a server that is not the
 * open one carries its server in its id, and `agentServers` names the agent on that server, so an
 * action that must run there gets both. Without a merged list the row is an agent of the open server.
 */
export function machineAgentTarget(input: {
  merged: Pick<AllMachinesSidebar, "agentServers"> | undefined;
  rowId: string;
  activeServerId: string;
}): SidebarMachineAgentRef {
  const ref = input.merged?.agentServers.get(input.rowId);
  return ref
    ? { serverId: ref.serverId, agentId: ref.agentId }
    : { serverId: input.activeServerId, agentId: input.rowId };
}
