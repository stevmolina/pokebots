import type { ChannelSummary, SidebarLayoutAction, SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import {
  SIDEBAR_UNASSIGNED_SECTION_ID,
  sidebarFolderAncestors,
  sidebarFolderParents,
  sidebarFolderPath,
} from "@pokebots/contracts/ipc";
import type { MobileTranslate } from "@pokebots/i18n/mobile";
import { SETTLED_PAGE_SIZE } from "@pokebots/team-client/chat-state";
import { currentText } from "@/shared/lib/text";
import { type AgentChat, newestChatFirst, workingChats } from "./chats";
import type { MobileAgent } from "./workspace-types";

/** One agent of one server, for state that holds every server, such as the snoozes. */
export function snoozeKey(serverId: string, agentId: string): string {
  return `${serverId}:${agentId}`;
}

/**
 * In the saved closed groups while the user has the Settled section of home open: the section is closed
 * until then.
 */
export const SETTLED_OPEN = "settled:open";

export const MOBILE_ACTIVITY_LABELS = {
  working: "common.chatActivity.working",
  doneUnread: "common.chatActivity.done",
} as const;

type ActivityGroup = keyof typeof MOBILE_ACTIVITY_LABELS;

export type MobileSidebarItem =
  /** The heading of the Working or Done section. The user cannot close Working. */
  | { kind: "activity"; id: ActivityGroup; count: number; collapsed: boolean }
  /** The heading of the Settled section, closed until the user opens it. */
  | { kind: "settled"; id: string; count: number; collapsed: boolean }
  /** Adds the next page of the Settled section. */
  | { kind: "settledMore"; id: string; count: number }
  /** A chat in an activity group or the Settled section: an agent's own chat, or a side thread. */
  | { kind: "chat"; id: string; chat: AgentChat }
  /** The heading of the "Unread" group of the `unread-group` order. */
  | { kind: "unread"; id: string; count: number }
  /** The heading over the chats of a host with no layout, when the activity groups are above them. */
  | { kind: "chats"; id: string; count: number }
  /** The thin line between the sections of chats and the folders. */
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
  | { kind: "agent"; id: string; agent: MobileAgent }
  | { kind: "channel"; id: string; channel: ChannelSummary };

type MobileChatItem = Extract<MobileSidebarItem, { kind: "agent" | "channel" }>;

/**
 * How the list orders the chats in the sections, as on the desktop. Pins and the activity groups come first in
 * each order, and none of them changes the saved `agentOrder`. The phone keeps the choice; it is not
 * synced.
 * - `manual`: the saved order of the layout.
 * - `recent`: each section shows its chats by last activity (most recent first), so a read does not move a
 *   chat. Chats do not move in the list by drag in this order, because the order is not manual.
 * - `unread-group`: unread channels leave their section for an "Unread" group under the activity groups,
 *   and go back to their place when they are read. An unread agent keeps its row in its folder too.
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

/** The key of a list entry. An agent keeps one row in its folder; its chats have rows of their own. */
export function mobileSidebarItemKey(item: MobileSidebarItem): string {
  return `${item.kind}:${item.id}`;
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
 * Working and Done, above the folders. The chats that wait for the member come first in Working. The group
 * comes from the place of the chat, so a chat that the member read stays in Done.
 */
export function mobileActivityItems(
  chats: readonly AgentChat[],
  collapsedGroups: ReadonlySet<string>,
): MobileSidebarItem[] {
  const active = workingChats(chats);
  const inPlace = (place: AgentChat["place"]) => active.filter((chat) => chat.place === place);
  const groups: [ActivityGroup, AgentChat[]][] = [
    ["working", [...inPlace("needsYou"), ...inPlace("working")]],
    ["doneUnread", inPlace("doneUnread")],
  ];
  return groups.flatMap(([id, group]): MobileSidebarItem[] => {
    if (group.length === 0) return [];
    const collapsed = id !== "working" && collapsedGroups.has(id);
    return [{ kind: "activity", id, count: group.length, collapsed }, ...(collapsed ? [] : group.map(chatItem))];
  });
}

/**
 * The Settled section, under Done: `pages` pages of side chats, the newest change first. The own
 * chat of an agent is the row of the agent, so it is not here again.
 */
export function mobileSettledItems(
  chats: readonly AgentChat[],
  collapsed: boolean,
  pages: number,
): MobileSidebarItem[] {
  const all = chats.filter((chat) => chat.task !== null && chat.place === "settled").sort(newestChatFirst);
  if (all.length === 0) return [];
  const shown = collapsed ? [] : all.slice(0, pages * SETTLED_PAGE_SIZE);
  const rest = all.length - shown.length;
  return [
    { kind: "settled", id: "section", count: all.length, collapsed },
    ...shown.map(chatItem),
    ...(!collapsed && rest > 0
      ? [{ kind: "settledMore" as const, id: "section", count: Math.min(rest, SETTLED_PAGE_SIZE) }]
      : []),
  ];
}

function chatItem(chat: AgentChat): MobileSidebarItem {
  return { kind: "chat", id: chat.key, chat };
}

/** True for the heading of a group outside the folders, such as Working or Settled. */
export function isMobileGroupHeading(
  item: MobileSidebarItem,
): item is Extract<MobileSidebarItem, { kind: "unread" | "chats" | "activity" | "settled" }> {
  return item.kind === "chats" || item.kind === "unread" || item.kind === "activity" || item.kind === "settled";
}

/** The chats of a folder: the rows that the user drags, and that a folder counts and hides. */
export function isMobileChatRow(item: MobileSidebarItem): item is MobileChatItem {
  return item.kind === "agent" || item.kind === "channel";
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
