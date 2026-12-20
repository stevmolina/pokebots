/**
 * The filter of the chat list: by kind, by state and by folder. It is a view of the list only. It
 * does not change the layout, and the list keeps it for as long as the sidebar is open.
 */

type SidebarListShow = "all" | "agents" | "channels";

export interface SidebarListFilter {
  show: SidebarListShow;
  /** With `working`: a chat shows when it has either state. */
  unread: boolean;
  working: boolean;
  /** The folders to show, in sidebar order. None: every folder. */
  folders: readonly string[];
}

export const SIDEBAR_NO_LIST_FILTER: SidebarListFilter = { show: "all", unread: false, working: false, folders: [] };

/** What the filter knows of a chat. */
export interface SidebarChatFacts {
  id: string;
  kind: "agent" | "channel";
  /** The section that holds the chat. */
  folder: string;
  unread: boolean;
  working: boolean;
}

/** A folder and the folders in it. The unassigned section has no name. */
export interface SidebarFolderNode {
  id: string;
  name: string | null;
  children: readonly SidebarFolderNode[];
}

export function sidebarListFilterIsSet(filter: SidebarListFilter): boolean {
  return filter.show !== "all" || filter.unread || filter.working || filter.folders.length > 0;
}

export function sidebarChatMatchesFilter(chat: SidebarChatFacts, filter: SidebarListFilter): boolean {
  if (filter.show === "agents" && chat.kind !== "agent") return false;
  if (filter.show === "channels" && chat.kind !== "channel") return false;
  if ((filter.unread || filter.working) && !((filter.unread && chat.unread) || (filter.working && chat.working))) {
    return false;
  }
  return filter.folders.length === 0 || filter.folders.includes(chat.folder);
}
