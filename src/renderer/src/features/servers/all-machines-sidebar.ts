import {
  type AgentApproval,
  type AgentQueueWait,
  type AgentRuntimeSnapshot,
  agentsWaitingForTurn,
  chatQueueWait,
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutAction,
  type SidebarLayoutSnapshot,
  sidebarFolderParents,
  sidebarFolderTreeOrder,
} from "@pokebots/contracts/ipc";
import { isInternalTask, shownChatKey } from "@pokebots/team-client/chat-lineage";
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
import { raisedTaskWaits, taskWaitsFor, withRaisedWait } from "../agent-threads/conversation-threads";
import { sidebarTaskActivity } from "../agent-threads/sidebar-agent-threads";
import { backgroundWorkKey } from "../conversation/background-work-key";
import { mainMessageTime } from "../sidebar/main-message-times";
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
  /** The machine is offline. Its agents stay in the list, with no state: what the app knows is old. */
  offline?: boolean | undefined;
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
  /** The servers that have each folder. */
  sectionServers: Map<string, string[]>;
  /** The folder on each of those servers. */
  sectionRefs: Map<string, SidebarMachineSectionRef[]>;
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
export function scopedId(serverId: string, id: string): string {
  return `machine:${serverId}:${id}`;
}

/** Folders of different servers with the same key show as one. */
function folderKey(parentId: string | undefined, name: string): string {
  return JSON.stringify([parentId ?? null, name.trim().toLowerCase()]);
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
  /** The messages of this server that wait for their turn. */
  queueWaits?: readonly AgentQueueWait[] | undefined;
  /** The server, so that the message times that the window remembers count too. */
  serverId?: string | undefined;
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
  const raised = raisedTaskWaits(Object.values(input.lists?.snapshots ?? {}), waits);
  for (const { id } of input.agents) {
    const threads = [];

    for (const task of input.lists?.snapshots[id]?.tasks ?? []) {
      if (task.state === "closed") continue;
      if (isInternalTask(task)) continue;
      if (task.state === "running") activeTurns[id] ??= task.activeTurnId ?? task.id;
      const unread = input.lists?.unread[id]?.[task.id] ?? 0;
      unreadThreadReplies[id] = (unreadThreadReplies[id] ?? 0) + unread;
      threads.push(
        sidebarTaskActivity(task, {
          waiting: taskWaitsFor(task, waits) ?? raised.get(shownChatKey({ agentId: id, taskId: task.id })),
          wait: chatQueueWait(input.queueWaits, id, task.id),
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
    waitingForTurn: agentsWaitingForTurn(input.queueWaits),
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
        state: withRaisedWait(mainStates[agent.id], raised.get(shownChatKey({ agentId: agent.id, taskId: null }))),
        updatedAt: agent.updatedAt,
        workId: activity?.activeTurns[agent.id] ?? undefined,
        backgroundWorkSince: backgroundWork.get(backgroundWorkKey(agent.id, null)),
        failed: Boolean(activity?.failedTurns[agent.id]),
        lastMessageAt: input.serverId
          ? mainMessageTime(input.serverId, agent.id, activity?.lastMainMessageAt[agent.id])
          : activity?.lastMainMessageAt[agent.id],
        messages: [],
        userAuthor: "user",
        queue: mainQueues[agent.id]?.deliveries ?? [],
        wait: chatQueueWait(input.queueWaits, agent.id),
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
 * folders, and folders with the same name in the same place show as one. They show in the order of the
 * server menu until the user moves one: `sectionOrder` then mixes the top folders of all servers. The
 * agents in no folder of any server are in "Settled".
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
  /** The merged folder of each place and name. */
  const byName = new Map<string, string>();
  for (const source of input.sources) {
    const attention = source.offline ? undefined : machineAttention(source);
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
        ...(source.reconnecting || source.offline ? { reconnecting: true } : {}),
        ...(source.offline ? { offline: true } : {}),
      });
      const main = source.mainThreads?.get(agent.id);
      if (main) result.mainThreads.set(id, main);
      const sides = source.sideThreads?.get(agent.id);
      if (sides) result.sideThreads.set(id, sides);
      const state = source.offline ? undefined : source.agentStates[agent.id];
      if (state) result.agentStates[id] = state;
      const mood = source.offline ? undefined : source.agentMoods[agent.id];
      if (mood) result.agentMoods[id] = mood;
    }
    const layout = source.layout;
    if (!layout) continue;
    result.rawLayouts.set(source.serverId, layout);
    // The folders of a server, by their ids in the merged list. The people and "Settled" are shared.
    const folders = new Map<string, string>();
    const names = new Map(layout.sections.map((section) => [section.id, section.name]));
    const parents = sidebarFolderParents(layout);
    // A parent comes before the folders in it, so its merged id is known when they need it.
    for (const rawId of sidebarFolderTreeOrder(layout.order, parents)) {
      const name = names.get(rawId);
      if (name === undefined) continue;
      const parentId = folders.get(parents.get(rawId) ?? "");
      const key = folderKey(parentId, name);
      const shared = byName.get(key);
      const ref = { serverId: source.serverId, sectionId: rawId };
      // Two folders of one server stay two folders, also with the same name.
      if (shared !== undefined && !result.sectionServers.get(shared)?.includes(source.serverId)) {
        folders.set(rawId, shared);
        result.sectionRefs.get(shared)?.push(ref);
        result.sectionServers.get(shared)?.push(source.serverId);
        continue;
      }
      const id = scopedId(source.serverId, rawId);
      folders.set(rawId, id);
      if (shared === undefined) byName.set(key, id);
      result.sectionRefs.set(id, [ref]);
      result.sectionServers.set(id, [source.serverId]);
      result.layout.sections.push(parentId === undefined ? { id, name } : { id, name, parentId });
      folderOrder.push(id);
    }
    for (const [agentId, sectionId] of Object.entries(layout.agentAssignments)) {
      const id = folders.get(sectionId);
      if (id) result.layout.agentAssignments[rowId(agentId)] = id;
    }
    result.layout.agentOrder.push(...layout.agentOrder.map(rowId));
  }
  // A saved place can name a folder by the id of any server that has it.
  const mergedIds = new Map(
    [...result.sectionRefs].flatMap(([id, refs]) =>
      refs.map((ref) => [scopedId(ref.serverId, ref.sectionId), id] as const),
    ),
  );
  const parents = sidebarFolderParents({ sections: result.layout.sections, order: folderOrder });
  const topFolders = orderAllMachinesFolders(
    (input.sectionOrder ?? []).map((id) => mergedIds.get(id) ?? id),
    folderOrder.filter((id) => !parents.has(id)),
    // A folder of more than one server keeps its saved place: no server alone decides it.
    (id) => {
      const servers = result.sectionServers.get(id) ?? [];
      return servers.length === 1 ? servers[0] : `shared:${id}`;
    },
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
  /** Whether a server takes layout edits now. A folder of several servers changes on those that do. */
  mutable: (serverId: string) => boolean;
  /** Whether a server takes "nest" (`sidebar-folders-v1`). */
  foldersSupported: (serverId: string) => boolean;
}

/** An edit in the ids of the server that it goes to. */
interface ServerLayoutEdit {
  serverId: string;
  action: SidebarLayoutAction;
}

/** One edit of the view: what each server must do, and the new order to save on this device. */
interface AllMachinesLayoutEdit {
  edits: ServerLayoutEdit[];
  sectionOrder?: string[];
}

/**
 * Unwraps a sidebar layout edit from the merged "All machines" ids back into the servers that must
 * change and their own raw agent and section ids. A folder that several servers have changes on each of
 * them. A chat stays on its server: when that server does not have the folder, it gets a new one with the
 * same name. Returns null if the edit is not possible or names an unknown item.
 */
export function resolveAllMachinesLayoutAction(
  merged: AllMachinesEditTarget,
  action: SidebarLayoutAction,
  context: AllMachinesEditContext,
): AllMachinesLayoutEdit | null {
  const refsOf = (sectionId: string) =>
    (merged.sectionRefs.get(sectionId) ?? []).filter((ref) => context.mutable(ref.serverId));
  const refOn = (sectionId: string, serverId: string) =>
    merged.sectionRefs.get(sectionId)?.find((ref) => ref.serverId === serverId)?.sectionId;
  switch (action.type) {
    case "create": {
      const agent = action.agentId ? merged.agentServers.get(action.agentId) : undefined;
      if (action.agentId && !agent) return null;
      const parent = action.parentId
        ? refsOf(action.parentId).find((ref) => !agent || ref.serverId === agent.serverId)
        : undefined;
      if (action.parentId && !parent) return null;
      const serverId = parent?.serverId ?? agent?.serverId;
      if (!serverId) return null;
      return {
        edits: [
          {
            serverId,
            action: {
              type: "create",
              name: action.name,
              ...(parent ? { parentId: parent.sectionId } : {}),
              ...(agent ? { agentId: agent.agentId } : {}),
            },
          },
        ],
      };
    }
    case "rename":
    case "delete": {
      const edits = refsOf(action.sectionId).map(({ serverId, sectionId }) => ({
        serverId,
        action: { ...action, sectionId },
      }));
      return edits.length > 0 ? { edits } : null;
    }
    case "assign":
    case "move-agent": {
      const agent = merged.agentServers.get(action.agentId);
      if (!agent) return null;
      const { serverId, agentId } = agent;
      const sectionId = action.sectionId === null ? null : refOn(action.sectionId, serverId);
      if (sectionId === undefined) {
        const folder = merged.layout.sections.find((section) => section.id === action.sectionId);
        // The folder that holds a nested folder can be missing too, so only a top folder is copied.
        if (!folder || folder.parentId !== undefined) return null;
        return {
          edits: [{ serverId, action: { type: "create", name: folder.name, agentId } }],
          // The folder is now on one more server, so it needs a saved place to stay where it is.
          sectionOrder: savedTopFolders(merged, shownTopFolders(merged), context),
        };
      }
      if (action.type === "assign") return { edits: [{ serverId, action: { type: "assign", agentId, sectionId } }] };
      const before = action.beforeAgentId === null ? undefined : merged.agentServers.get(action.beforeAgentId);
      const beforeAgentId = before?.serverId === serverId ? before.agentId : null;
      return { edits: [{ serverId, action: { type: "move-agent", agentId, sectionId, beforeAgentId } }] };
    }
    case "nest": {
      const refs = refsOf(action.sectionId);
      if (refs.length === 0) return null;
      if (action.parentId === null) return placeTopFolder(merged, refs, action, context);
      const edits: ServerLayoutEdit[] = [];
      for (const { serverId, sectionId } of refs) {
        const parentId = refOn(action.parentId, serverId);
        if (parentId === undefined) return null;
        const beforeSectionId =
          action.beforeSectionId === null ? null : (refOn(action.beforeSectionId, serverId) ?? null);
        edits.push({ serverId, action: { type: "nest", sectionId, parentId, beforeSectionId } });
      }
      return { edits };
    }
    // The view moves its folders with "nest" only: a step of the merged list is not a step on a server.
    case "move":
      return null;
  }
}

/** The top folders of the view, in view order. */
function shownTopFolders(merged: AllMachinesEditTarget): string[] {
  const parents = sidebarFolderParents(merged.layout);
  return merged.layout.order.filter((id) => merged.sectionRefs.has(id) && !parents.has(id));
}

/** The order to save so that the view shows `next`. */
function savedTopFolders(
  merged: AllMachinesEditTarget,
  next: readonly string[],
  context: AllMachinesEditContext,
): string[] {
  return savedAllMachinesFolders(context.sectionOrder, next, (id) =>
    [...merged.rawLayouts.keys()].some((serverId) => id.startsWith(scopedId(serverId, ""))),
  ).flatMap((id) => {
    // Every server of a folder keeps the place, so it stays while the first of them is offline.
    const servers = merged.sectionRefs.get(id);
    return servers ? servers.map((ref) => scopedId(ref.serverId, ref.sectionId)) : [id];
  });
}

/**
 * Puts a folder at the top of the view, before a folder of any server. This device keeps the place, and
 * a server of the folder gets an edit only when the order of its own folders changes.
 */
function placeTopFolder(
  merged: AllMachinesEditTarget,
  refs: readonly SidebarMachineSectionRef[],
  action: Extract<SidebarLayoutAction, { type: "nest" }>,
  context: AllMachinesEditContext,
): AllMachinesLayoutEdit | null {
  const shown = shownTopFolders(merged);
  const next = shown.filter((id) => id !== action.sectionId);
  const index = action.beforeSectionId === null ? next.length : next.indexOf(action.beforeSectionId);
  if (index < 0) return null;
  next.splice(index, 0, action.sectionId);
  const sectionOrder = savedTopFolders(merged, next, context);
  const edits = refs.flatMap((ref) => topFolderEdit(merged, ref, next, index, context.foldersSupported(ref.serverId)));
  return { edits, sectionOrder };
}

/** The edit that gives a server the new place of one of its folders, or nothing when its order stays. */
function topFolderEdit(
  merged: AllMachinesEditTarget,
  { serverId, sectionId }: SidebarMachineSectionRef,
  next: readonly string[],
  index: number,
  foldersSupported: boolean,
): ServerLayoutEdit[] {
  const layout = merged.rawLayouts.get(serverId);
  if (!layout) return [];
  const parents = sidebarFolderParents(layout);
  const folderIds = new Set(layout.sections.map((section) => section.id));
  const current = layout.order.filter((id) => folderIds.has(id) && !parents.has(id));
  const rest = current.filter((id) => id !== sectionId);
  const onServer = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const refs = merged.sectionRefs.get(id) ?? [];
      const ref = refs.find((item) => item.serverId === serverId);
      return ref ? [{ rank: rest.indexOf(ref.sectionId), own: refs.length === 1 }] : [];
    });
  // The view shows the folders that only this server has in the order of the server, so the new place must
  // be between the two of them that it is between in the view. A folder of several servers can have another
  // order here than in the view, so it only gives the place inside those limits.
  const floor = onServer(next.slice(0, index)).findLast((item) => item.own)?.rank ?? -1;
  const after = onServer(next.slice(index + 1));
  const limit = after.find((item) => item.own)?.rank ?? rest.length;
  const target = after.find((item) => item.rank > floor && item.rank <= limit)?.rank ?? limit;
  if (!parents.has(sectionId) && current.indexOf(sectionId) === target) return [];
  const beforeId = rest[target] ?? null;
  if (foldersSupported) {
    return [{ serverId, action: { type: "nest", sectionId, parentId: null, beforeSectionId: beforeId } }];
  }
  // A server with flat folders only knows a number of steps in its own order.
  const raw = layout.order.filter((id) => id !== sectionId);
  const place = beforeId === null ? raw.findLastIndex((id) => folderIds.has(id)) + 1 : raw.indexOf(beforeId);
  const steps = place - layout.order.indexOf(sectionId);
  return [
    {
      serverId,
      action: { type: "move", sectionId, direction: steps < 0 ? "up" : "down", steps: Math.abs(steps) },
    },
  ];
}
