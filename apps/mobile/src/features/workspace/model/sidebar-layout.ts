import type { ChannelSummary, SidebarLayoutAction, SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import {
  SIDEBAR_UNASSIGNED_SECTION_ID,
  sidebarFolderAncestors,
  sidebarFolderParents,
  sidebarFolderPath,
} from "@pokebots/contracts/ipc";
import type { MobileTranslate } from "@pokebots/i18n/mobile";
import { currentText } from "@/shared/lib/text";
import type { MobileAgent } from "./workspace-types";

/** One agent of one server, for state that holds every server, such as the snoozes. */
export function snoozeKey(serverId: string, agentId: string): string {
  return `${serverId}:${agentId}`;
}

export type MobileLane = "waiting" | "working" | "snoozed" | "done";

export type MobileSidebarItem =
  | { kind: "waiting"; id: string; count: number }
  /** The heading of the "Working" lane: the agents that run a turn now, in their chat or a side thread. */
  | { kind: "working"; id: string; count: number }
  /** The heading of the "Done" lane: the agents that finished with a reply that the user did not read. */
  | { kind: "done"; id: string; count: number }
  /** The heading of the "Snoozed" lane: the agents that the user put away until a time. */
  | { kind: "snoozed"; id: string; count: number }
  /** The heading of the "Unread" group of the `unread-group` order. */
  | { kind: "unread"; id: string; count: number }
  /** The heading over the chats of a host with no layout, when a lane is above them. */
  | { kind: "chats"; id: string; count: number }
  /** The one thin line between the lanes and the folders. */
  | { kind: "divider"; id: string }
  | {
      kind: "section";
      id: string;
      /** The path, such as "Acme / Engineering", for menus and accessibility. */
      name: string;
      /** The own name of the folder, which the header shows after `parentName`. */
      title: string;
      /** The name of the folder that holds this one, or null at the top of the list. */
      parentName: string | null;
      /** The folders that hold this one, from the top folder down. */
      ancestorIds: readonly string[];
      /** A folder of the user, not the "Agents" group of the chats in no folder. */
      custom: boolean;
      empty: boolean;
    }
  | {
      kind: "agent";
      id: string;
      agent: MobileAgent;
      /**
       * Set on a row of a group above the folders. The same agent also has a row in its folder, which
       * has no lane. Only the folder row takes part in drag, collapse and folder counts.
       */
      lane?: MobileLane;
      /** The name of the agent's folder, for a lane row. */
      folder?: string;
    }
  | { kind: "channel"; id: string; channel: ChannelSummary };

type MobileChatItem = Extract<MobileSidebarItem, { kind: "agent" | "channel" }>;

/**
 * How the list orders the chats in the sections, as on the desktop. Pins and the lanes come first in
 * each order, and none of them changes the saved `agentOrder`. The phone keeps the choice; it is not
 * synced.
 * - `manual`: the saved order of the layout.
 * - `recent`: each section shows its unread chats first, then the others, both by last activity
 *   (most recent first). Chats do not move in the list by drag in this order, because the order is not manual.
 * - `unread-group`: unread channels leave their section for an "Unread" group under the lanes, and go
 *   back to their place when they are read. An unread agent is in a lane already and stays in its folder.
 * - `unread-first`: each section shows its unread chats first, then the others, both by last
 *   activity. Chats do not move in the list by drag in this order, because the order is not manual.
 */
export type MobileChatOrder = "manual" | "recent" | "unread-group" | "unread-first";

export const MOBILE_CHAT_ORDERS = [
  "manual",
  "recent",
  "unread-group",
  "unread-first",
] as const satisfies readonly MobileChatOrder[];

/** True when the order sorts the chats of each section itself, so a drag in the list cannot place a chat. */
export function mobileChatOrderSortsSections(order: MobileChatOrder): boolean {
  return order === "recent" || order === "unread-first";
}

/** When a chat last had activity, in epoch milliseconds: the agent's last update, or the channel's last message. */
function chatActivity(chat: MobileChatItem): number {
  const at = chat.kind === "agent" ? chat.agent.updatedAt : (chat.channel.lastMessage?.at ?? chat.channel.createdAt);
  const time = at ? Date.parse(at) : Number.NaN;
  return Number.isNaN(time) ? 0 : time;
}

/** The most recent chat first. The sort is stable, so chats with the same time keep their order. */
function byRecent<Item extends MobileChatItem>(chats: readonly Item[]): Item[] {
  return [...chats].sort((a, b) => chatActivity(b) - chatActivity(a));
}

/** The key of a list entry. An agent has two rows when it is in a lane: the lane row and the folder row. */
export function mobileSidebarItemKey(item: MobileSidebarItem): string {
  return item.kind === "agent" && item.lane ? `lane-agent:${item.id}` : `${item.kind}:${item.id}`;
}

/** The row of an agent in a lane, with the name of its folder when it is in one. */
function laneRow(layout: SidebarLayoutSnapshot | null, agent: MobileAgent, lane: MobileLane): MobileSidebarItem {
  const folder = layout?.sections.find((section) => section.id === layout.agentAssignments[agent.id])?.name;
  return { kind: "agent", id: agent.id, agent, lane, ...(folder ? { folder } : null) };
}

function chatItems(layout: SidebarLayoutSnapshot | null, agents: MobileAgent[], channels: ChannelSummary[]) {
  const chats: MobileChatItem[] = [
    ...channels.map((channel) => ({ kind: "channel" as const, id: channel.id, channel })),
    ...agents.map((agent) => ({ kind: "agent" as const, id: agent.id, agent })),
  ];
  if (!layout) return chats;
  const positions = new Map(layout.agentOrder.map((id, index) => [id, index]));
  return chats.sort((a, b) => (positions.get(a.id) ?? positions.size) - (positions.get(b.id) ?? positions.size));
}

/**
 * `order.recent`: each section shows its chats by last activity, for the `recent` order.
 * `order.unreadFirst`: the unread chats, for the `unread-first` order. Each section then shows them
 * first and then the other chats, both by last activity. Null keeps the saved order.
 * `order.aside`: the chats that show in another group, such as "Unread". A folder leaves them out,
 * but a folder that holds only such chats is not empty.
 */
export function mobileSidebarItems(
  layout: SidebarLayoutSnapshot | null,
  agents: MobileAgent[],
  channels: ChannelSummary[],
  collapsedSectionIds: ReadonlySet<string> = new Set(),
  t: MobileTranslate = currentText().t,
  order: { recent?: boolean; unreadFirst?: ReadonlySet<string> | null; aside?: ReadonlySet<string> | null } = {},
): MobileSidebarItem[] {
  const { recent, unreadFirst, aside } = order;
  const sorted = chatItems(layout, agents, channels);
  const chats = unreadFirst
    ? [
        ...byRecent(sorted.filter((chat) => unreadFirst.has(chat.id))),
        ...byRecent(sorted.filter((chat) => !unreadFirst.has(chat.id))),
      ]
    : recent
      ? byRecent(sorted)
      : sorted;
  if (!layout) return aside ? chats.filter((chat) => !aside.has(chat.id)) : chats;
  const names = new Map(layout.sections.map((section) => [section.id, section.name]));
  const groups = new Map<string, MobileSidebarItem[]>();
  for (const chat of chats) {
    const assigned = layout.agentAssignments[chat.id];
    const sectionId = assigned && names.has(assigned) ? assigned : SIDEBAR_UNASSIGNED_SECTION_ID;
    const group = groups.get(sectionId) ?? [];
    group.push(chat);
    groups.set(sectionId, group);
  }
  // As on the desktop, folders do not indent: a folder in a folder shows "Parent / Name", and a closed
  // folder hides the folders in it too.
  const parents = sidebarFolderParents(layout);
  return layout.order.flatMap((id) => {
    const ancestorIds = sidebarFolderAncestors(parents, id);
    if (ancestorIds.some((ancestorId) => collapsedSectionIds.has(ancestorId))) return [];
    const all = groups.get(id) ?? [];
    const group = aside ? all.filter((chat) => !aside.has(chat.id)) : all;
    const custom = names.has(id);
    const title = custom
      ? names.get(id)
      : id === SIDEBAR_UNASSIGNED_SECTION_ID
        ? t("mobile.workspace.section.agents")
        : undefined;
    if (title === undefined || (id === SIDEBAR_UNASSIGNED_SECTION_ID && group.length === 0)) return [];
    const parentId = parents.get(id);
    return [
      {
        kind: "section" as const,
        id,
        name: custom ? sidebarFolderPath(layout, parents, id).join(" / ") : title,
        title,
        parentName: (parentId && names.get(parentId)) ?? null,
        ancestorIds,
        custom,
        // An open folder with only folders in it is not empty.
        empty: all.length === 0 && ![...parents.values()].includes(id),
      },
      ...(collapsedSectionIds.has(id) ? [] : group),
    ];
  });
}

/**
 * "Needs you": the agents that wait for the user, above the sections, in layout order. As on the
 * desktop, the group is not a section of the layout, and each agent also stays in its section.
 */
export function mobileWaitingItems(layout: SidebarLayoutSnapshot | null, agents: MobileAgent[]): MobileSidebarItem[] {
  if (agents.length === 0) return [];
  const positions = new Map(layout?.agentOrder.map((id, index) => [id, index]));
  const sorted = [...agents].sort(
    (a, b) => (positions.get(a.id) ?? positions.size) - (positions.get(b.id) ?? positions.size),
  );
  return [
    { kind: "waiting", id: "needs-you", count: sorted.length },
    ...sorted.map((agent) => laneRow(layout, agent, "waiting")),
  ];
}

/**
 * The "Working", "Snoozed" and "Done" lanes, under "Needs you", as on the desktop. "Working" keeps
 * layout order, so rows do not jump while agents work. "Done" shows the most recently used agent
 * first. Each agent also stays in its folder.
 */
export function mobileLaneItems(
  lane: Exclude<MobileLane, "waiting">,
  layout: SidebarLayoutSnapshot | null,
  agents: MobileAgent[],
): MobileSidebarItem[] {
  if (agents.length === 0) return [];
  // "Snoozed" keeps the given order: the snooze that ends first is first.
  const items: MobileChatItem[] =
    lane === "snoozed"
      ? agents.map((agent) => ({ kind: "agent" as const, id: agent.id, agent }))
      : chatItems(layout, agents, []);
  const sorted = lane === "done" ? byRecent(items) : items;
  const rows = sorted.flatMap((item) => (item.kind === "agent" ? [laneRow(layout, item.agent, lane)] : []));
  return [{ kind: lane, id: `lane:${lane}`, count: rows.length }, ...rows];
}

/** True for the heading of a group above the folders, such as "Needs you" or "Working". */
export function isMobileGroupHeading(
  item: MobileSidebarItem,
): item is Extract<MobileSidebarItem, { kind: "waiting" | "unread" | "chats" | "working" | "done" | "snoozed" }> {
  return (
    item.kind === "chats" ||
    item.kind === "waiting" ||
    item.kind === "unread" ||
    item.kind === "working" ||
    item.kind === "done" ||
    item.kind === "snoozed"
  );
}

/** The "Unread" group of the `unread-group` order, above the sections, by last activity. */
export function mobileUnreadItems(
  layout: SidebarLayoutSnapshot | null,
  channels: ChannelSummary[],
): MobileSidebarItem[] {
  const chats = byRecent(chatItems(layout, [], channels));
  if (chats.length === 0) return [];
  return [{ kind: "unread", id: "unread", count: chats.length }, ...chats];
}

/**
 * The layout after a `move-agent` action, as the host applies it. The phone shows the move before the
 * host answers; the answer of the host then replaces this layout.
 */
export function moveSidebarChat(
  layout: SidebarLayoutSnapshot,
  action: Extract<SidebarLayoutAction, { type: "move-agent" }>,
): SidebarLayoutSnapshot {
  const agentOrder = layout.agentOrder.filter((id) => id !== action.agentId);
  const index = action.beforeAgentId === null ? -1 : agentOrder.indexOf(action.beforeAgentId);
  agentOrder.splice(index < 0 ? agentOrder.length : index, 0, action.agentId);
  const agentAssignments = { ...layout.agentAssignments };
  if (action.sectionId === null) delete agentAssignments[action.agentId];
  else agentAssignments[action.agentId] = action.sectionId;
  return { ...layout, agentAssignments, agentOrder };
}
