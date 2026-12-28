import { SETTLED_PAGE_SIZE } from "@pokebots/team-client/chat-state";
import { type AgentChat, newestChatFirst, workingChats } from "./chats";

/**
 * In the saved closed groups while the user has the Settled section of home open: the section is closed
 * until then.
 */
export const SETTLED_OPEN = "settled:open";

/** As `SETTLED_OPEN`, for the Snoozed section. */
const SNOOZED_OPEN = "snoozed:open";

export const MOBILE_ACTIVITY_LABELS = {
  needsYou: "common.chatActivity.needsYou",
  doneUnread: "common.chatActivity.done",
  working: "common.chatActivity.working",
  snoozed: "common.chatActivity.snoozed",
} as const;

type ActivityGroup = keyof typeof MOBILE_ACTIVITY_LABELS;

export type MobileChatSectionItem =
  /** The heading of the Needs you, Done, Working or Snoozed section. */
  | { kind: "activity"; id: ActivityGroup; count: number; collapsed: boolean }
  /** The heading of the Settled section, closed until the user opens it. */
  | { kind: "settled"; id: string; count: number; collapsed: boolean }
  /** Adds the next page of the Settled section. */
  | { kind: "settledMore"; id: string; count: number }
  /** A chat in a section: an agent's own chat, or a side thread. */
  | { kind: "chat"; id: string; chat: AgentChat };

/** What a tap on a section heading keeps in the closed groups. */
export function mobileActivityToggleKey(id: ActivityGroup): string {
  return id === "snoozed" ? SNOOZED_OPEN : id;
}

/**
 * Needs you, Done, Working and Snoozed, above the folders, as `groupSidebarChats` of the desktop. Only a
 * wait goes in Needs you; a chat whose work a usage limit holds is first in Working. A failed chat is in Done. The group comes from the
 * place of the chat, so a chat that the member read stays in Done.
 */
export function mobileActivityItems(
  chats: readonly AgentChat[],
  collapsedGroups: ReadonlySet<string>,
): MobileChatSectionItem[] {
  const active = workingChats(chats);
  const inPlace = (place: AgentChat["place"]) => active.filter((chat) => chat.place === place);
  const needs = inPlace("needsYou");
  const groups: [ActivityGroup, AgentChat[]][] = [
    ["needsYou", needs.filter((chat) => chat.phase === "waiting")],
    ["doneUnread", inPlace("doneUnread")],
    ["working", [...needs.filter((chat) => chat.phase !== "waiting"), ...inPlace("working")]],
    [
      "snoozed",
      chats
        .filter((chat) => chat.listed && chat.place !== "settled" && chat.snoozedUntil !== undefined)
        .sort(newestChatFirst),
    ],
  ];
  return groups.flatMap(([id, group]): MobileChatSectionItem[] => {
    if (group.length === 0) return [];
    const collapsed = id === "snoozed" ? !collapsedGroups.has(SNOOZED_OPEN) : collapsedGroups.has(id);
    return [{ kind: "activity", id, count: group.length, collapsed }, ...(collapsed ? [] : group.map(chatItem))];
  });
}

/** The Settled section, under the others: `pages` pages of chats, the newest change first. */
export function mobileSettledItems(
  chats: readonly AgentChat[],
  collapsed: boolean,
  pages: number,
): MobileChatSectionItem[] {
  const all = chats.filter((chat) => chat.listed && chat.place === "settled").sort(newestChatFirst);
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

function chatItem(chat: AgentChat): MobileChatSectionItem {
  return { kind: "chat", id: chat.key, chat };
}
