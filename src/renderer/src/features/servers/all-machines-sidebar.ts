import {
  type AgentApproval,
  type AgentRuntimeSnapshot,
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutAction,
  type SidebarLayoutSnapshot,
  type SidebarSection,
  sidebarFolderParents,
  sidebarFolderTreeOrder,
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
import { backgroundWorkKey } from "../conversation/background-work-key";
import { sidebarMainThreadActivity } from "../sidebar/sidebar-active-threads";
import { orderAllMachinesFolders, savedAllMachinesFolders } from "./all-machines-section-order";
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

/** Where a folder of the "All machines" view lives: its server, and the folder's own id there. */
interface SidebarMachineSectionRef {
  serverId: string;
  sectionId: string;
}

/** What the sidebar shows in the "All machines" view: the chats of the chosen machines as one list. */
export interface AllMachinesSidebar {
  agents: AgentProfile[];
  agentStates: Record<string, SidebarAgentState>;
  agentMoods: Record<string, AvatarMood>;
  layout: SidebarLayoutSnapshot;
  agentServers: Map<string, SidebarMachineAgentRef>;
  sectionServers: Map<string, string>;
  sectionRefs: Map<string, SidebarMachineSectionRef>;
  rawLayouts: Map<string, SidebarLayoutSnapshot>;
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
  backgroundWork?: AgentRuntimeSnapshot["backgroundWork"];
  lists: AgentTaskLists | undefined;
}) {
  const activity = input.activity;
  const backgroundWork = new Map(
    (input.backgroundWork ?? activity?.backgroundWork ?? []).map(({ agentId, taskId, since }) => [
      backgroundWorkKey(agentId, taskId),
      since,
    ]),
  );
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
      threads.push(
        sidebarTaskActivity(task, {
          waiting: taskWaitsFor(task, waits),
          backgroundWorkSince: backgroundWork.get(backgroundWorkKey(id, task.id)),
          unread,
        }),
      );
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
  const mainQueues = activity?.mainQueues ?? {};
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
        workId: activity?.activeTurns[agent.id] ?? undefined,
        backgroundWorkSince: backgroundWork.get(backgroundWorkKey(agent.id, null)),
        failed: Boolean(activity?.failedTurns[agent.id]),
        lastMessageAt: activity?.lastMainMessageAt[agent.id],
        messages: [],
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
 * folders. They show in the order of the server menu until the user moves one: `sectionOrder` then mixes
 * the top folders of all servers. The agents in no folder of any server are in "Settled".
 *
 * `filter` keeps one server, or every server when it is null. The attention of each machine counts
 * every server, so a chip shows its dot while the filter hides that machine.
 */
export function mergeAllMachinesSidebar(input: {
  sources: readonly AllMachinesSource[];
  activeServerId: string;
  filter: string | null;
  /** The saved order of the top folders (`all-machines-section-order.ts`). */
  sectionOrder?: readonly string[];
}): AllMachinesSidebar {
  const result: AllMachinesSidebar = {
    agents: [],
    agentStates: {},
    agentMoods: {},
    layout: { revision: 0, sections: [], order: [], agentAssignments: {}, agentOrder: [] },
    agentServers: new Map(),
    sectionServers: new Map(),
    sectionRefs: new Map(),
    rawLayouts: new Map(),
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
    result.rawLayouts.set(source.serverId, layout);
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
      result.sectionRefs.set(id, { serverId: source.serverId, sectionId: section.id });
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
  const parents = sidebarFolderParents({ sections: result.layout.sections, order: folderOrder });
  const topFolders = orderAllMachinesFolders(
    input.sectionOrder ?? [],
    folderOrder.filter((id) => !parents.has(id)),
    (id) => result.sectionServers.get(id),
  );
  result.layout.order = [
    SIDEBAR_PEOPLE_SECTION_ID,
    ...sidebarFolderTreeOrder([...topFolders, ...folderOrder.filter((id) => parents.has(id))], parents),
    SIDEBAR_UNASSIGNED_SECTION_ID,
  ];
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

type AllMachinesEditTarget = Pick<AllMachinesSidebar, "agentServers" | "layout" | "sectionRefs" | "rawLayouts">;

interface AllMachinesEditContext {
  /** The saved order of the top folders. */
  sectionOrder: readonly string[];
  /** Whether a server takes "nest" (`sidebar-folders-v1`). */
  foldersSupported: (serverId: string) => boolean;
}

/** One edit of the view: what its server must do, if anything, and the new order to save on this device. */
interface AllMachinesLayoutEdit {
  serverId: string;
  action: SidebarLayoutAction | null;
  sectionOrder?: string[];
}

/**
 * Unwraps a sidebar layout edit from the merged "All machines" ids back into the target server id
 * and that server's own raw agent and section ids. Only the place of a top folder can cross servers.
 * Returns null if another action crosses servers or names an unknown item.
 */
export function resolveAllMachinesLayoutAction(
  merged: AllMachinesEditTarget,
  action: SidebarLayoutAction,
  context: AllMachinesEditContext,
): AllMachinesLayoutEdit | null {
  switch (action.type) {
    case "create": {
      const parent = action.parentId ? merged.sectionRefs.get(action.parentId) : undefined;
      const agent = action.agentId ? merged.agentServers.get(action.agentId) : undefined;
      if (action.parentId && !parent) return null;
      if (action.agentId && !agent) return null;
      if (parent && agent && parent.serverId !== agent.serverId) return null;
      const serverId = parent?.serverId ?? agent?.serverId;
      if (!serverId) return null;
      return {
        serverId,
        action: {
          type: "create",
          name: action.name,
          ...(parent ? { parentId: parent.sectionId } : {}),
          ...(agent ? { agentId: agent.agentId } : {}),
        },
      };
    }
    case "rename": {
      const section = merged.sectionRefs.get(action.sectionId);
      if (!section) return null;
      return {
        serverId: section.serverId,
        action: { type: "rename", sectionId: section.sectionId, name: action.name },
      };
    }
    case "delete": {
      const section = merged.sectionRefs.get(action.sectionId);
      if (!section) return null;
      return {
        serverId: section.serverId,
        action: { type: "delete", sectionId: section.sectionId },
      };
    }
    case "assign": {
      const agent = merged.agentServers.get(action.agentId);
      if (!agent) return null;
      if (action.sectionId === null) {
        return { serverId: agent.serverId, action: { type: "assign", agentId: agent.agentId, sectionId: null } };
      }
      const section = merged.sectionRefs.get(action.sectionId);
      if (!section || section.serverId !== agent.serverId) return null;
      return {
        serverId: agent.serverId,
        action: { type: "assign", agentId: agent.agentId, sectionId: section.sectionId },
      };
    }
    case "move-agent": {
      const agent = merged.agentServers.get(action.agentId);
      if (!agent) return null;
      let rawSectionId: string | null = null;
      if (action.sectionId !== null) {
        const section = merged.sectionRefs.get(action.sectionId);
        if (!section || section.serverId !== agent.serverId) return null;
        rawSectionId = section.sectionId;
      }
      let rawBeforeAgentId: string | null = null;
      if (action.beforeAgentId !== null) {
        const before = merged.agentServers.get(action.beforeAgentId);
        if (!before || before.serverId !== agent.serverId) return null;
        rawBeforeAgentId = before.agentId;
      }
      return {
        serverId: agent.serverId,
        action: {
          type: "move-agent",
          agentId: agent.agentId,
          sectionId: rawSectionId,
          beforeAgentId: rawBeforeAgentId,
        },
      };
    }
    case "nest": {
      const section = merged.sectionRefs.get(action.sectionId);
      if (!section) return null;
      if (action.parentId === null) return placeTopFolder(merged, section, action, context);
      const parent = merged.sectionRefs.get(action.parentId);
      if (!parent || parent.serverId !== section.serverId) return null;
      let rawBeforeId: string | null = null;
      if (action.beforeSectionId !== null) {
        const before = merged.sectionRefs.get(action.beforeSectionId);
        if (!before || before.serverId !== section.serverId) return null;
        rawBeforeId = before.sectionId;
      }
      return {
        serverId: section.serverId,
        action: {
          type: "nest",
          sectionId: section.sectionId,
          parentId: parent.sectionId,
          beforeSectionId: rawBeforeId,
        },
      };
    }
    // The view moves its folders with "nest" only: a step of the merged list is not a step on a server.
    case "move":
      return null;
  }
}

/**
 * Puts a folder at the top of the view, before a folder of any server. This device keeps the place, and
 * the server of the folder gets an edit only when the order of its own folders changes.
 */
function placeTopFolder(
  merged: AllMachinesEditTarget,
  section: SidebarMachineSectionRef,
  action: Extract<SidebarLayoutAction, { type: "nest" }>,
  context: AllMachinesEditContext,
): AllMachinesLayoutEdit | null {
  const layout = merged.rawLayouts.get(section.serverId);
  if (!layout) return null;
  const parents = sidebarFolderParents(merged.layout);
  const shown = merged.layout.order.filter((id) => merged.sectionRefs.has(id) && !parents.has(id));
  const next = shown.filter((id) => id !== action.sectionId);
  const index = action.beforeSectionId === null ? next.length : next.indexOf(action.beforeSectionId);
  if (index < 0) return null;
  next.splice(index, 0, action.sectionId);
  const sectionOrder = savedAllMachinesFolders(context.sectionOrder, next, (id) =>
    [...merged.rawLayouts.keys()].some((serverId) => id.startsWith(scopedId(serverId, ""))),
  );
  const onServer = (id: string) => merged.sectionRefs.get(id)?.serverId === section.serverId;
  const before = next.slice(index + 1).find(onServer);
  const previous = shown.filter(onServer);
  if (next.filter(onServer).every((id, position) => id === previous[position])) {
    return { serverId: section.serverId, action: null, sectionOrder };
  }
  const beforeId = before === undefined ? null : (merged.sectionRefs.get(before)?.sectionId ?? null);
  if (context.foldersSupported(section.serverId)) {
    return {
      serverId: section.serverId,
      action: { type: "nest", sectionId: section.sectionId, parentId: null, beforeSectionId: beforeId },
      sectionOrder,
    };
  }
  // A server with flat folders only knows a number of steps in its own order.
  const rest = layout.order.filter((id) => id !== section.sectionId);
  const folderIds = new Set(layout.sections.map((item) => item.id));
  const target = beforeId === null ? rest.findLastIndex((id) => folderIds.has(id)) + 1 : rest.indexOf(beforeId);
  const steps = target - layout.order.indexOf(section.sectionId);
  return {
    serverId: section.serverId,
    action: {
      type: "move",
      sectionId: section.sectionId,
      direction: steps < 0 ? "up" : "down",
      steps: Math.abs(steps),
    },
    sectionOrder,
  };
}
