import { SIDEBAR_UNASSIGNED_SECTION_ID, type SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import type { MobileTranslate } from "@pokebots/i18n/mobile";
import { mobileActivityItems, mobileSettledItems, SETTLED_OPEN } from "../../workspace/model/chat-sections";
import type { AgentChat } from "../../workspace/model/chats";
import {
  type MobileSidebarItem,
  mobileSidebarItemKey,
  mobileSidebarItems,
  snoozeKey,
} from "../../workspace/model/sidebar-layout";
import type { MobileAgent } from "../../workspace/model/workspace-types";

/** One server of All machines, with its shown agents and its own folders. */
export interface AllMachinesMachine {
  serverId: string;
  layout: SidebarLayoutSnapshot | null;
  agents: MobileAgent[];
}

type ChatItemKind = "activity" | "chat" | "settled" | "settledMore";

export type AllMachinesItem =
  /** The sections of chats, as on the home of one server. */
  | { kind: "chats"; key: string; item: Extract<MobileSidebarItem, { kind: ChatItemKind }> }
  /** The one thin line between the activity groups and the folders. */
  | { kind: "divider"; key: string }
  | {
      kind: "folder";
      key: string;
      /** The merged path, such as "Acme / Engineering": folders with the same path merge. */
      path: string;
      /** The path for accessibility, or the "Agents" title for the chats in no folder. */
      name: string;
      /** What the header shows: the full path, or the "Agents" title. */
      title: string;
      /** The chats right under the folder. */
      count: number;
      collapsed: boolean;
      /** The unread chats in a closed folder and in the folders in it; 0 for an open folder. */
      unread: number;
    }
  | { kind: "agent"; key: string; agent: MobileAgent };

export interface AllMachinesState {
  /** The chats of every server. */
  chats: readonly AgentChat[];
  settledPages: number;
  /** The sections and merged folders that the user closed, with `SETTLED_OPEN` and `SNOOZED_OPEN` while open. */
  collapsed: ReadonlySet<string>;
}

/** The collapse key of a merged folder in the shared collapsed set. */
export function allMachinesFolderKey(path: string): string {
  return `folder:${path}`;
}

const updatedAt = (agent: MobileAgent) => (agent.updatedAt ? Date.parse(agent.updatedAt) || 0 : 0);

interface MergedFolder {
  path: string;
  title: string;
  /** The merged paths of the folders above this one, from every machine. */
  ancestorPaths: string[];
  agents: MobileAgent[];
  /** First appearance across the machines, which sets the folder order. */
  order: number;
}

/**
 * The list of All machines: the sections of chats over all servers, one divider, then the folders with
 * every agent. Folders with the same path merge across machines, with no machine headers; a folder
 * with nothing in it stays hidden. A closed folder hides the folders in it too.
 */
export function allMachinesItems(
  machines: readonly AllMachinesMachine[],
  state: AllMachinesState,
  t: MobileTranslate,
): AllMachinesItem[] {
  const { chats, settledPages, collapsed } = state;
  const key = (agent: MobileAgent) => snoozeKey(agent.serverId, agent.id);
  const folders = new Map<string, MergedFolder>();
  const ensureFolder = (path: string, title: string): MergedFolder => {
    const folder = folders.get(path) ?? {
      path,
      title,
      ancestorPaths: [],
      agents: [],
      order: folders.size,
    };
    folders.set(path, folder);
    return folder;
  };
  for (const { layout, agents } of machines) {
    if (!layout) {
      const folder = ensureFolder(SIDEBAR_UNASSIGNED_SECTION_ID, t("mobile.workspace.section.agents"));
      folder.agents.push(...agents);
      continue;
    }
    const sections = mobileSidebarItems(layout, agents, [], new Set(), t);
    const paths = new Map(sections.flatMap((item) => (item.kind === "section" ? [[item.id, item.name] as const] : [])));
    let folder: MergedFolder | null = null;
    for (const item of sections) {
      if (item.kind === "section") {
        folder = ensureFolder(item.custom ? item.name : item.id, item.custom ? item.name : item.title);
        for (const ancestorId of item.ancestorIds) {
          const ancestor = paths.get(ancestorId);
          if (ancestor && !folder.ancestorPaths.includes(ancestor)) folder.ancestorPaths.push(ancestor);
        }
      } else if (item.kind === "agent" && folder) {
        folder.agents.push(item.agent);
      }
    }
  }
  const activity = chatItems([
    ...mobileActivityItems(chats, collapsed),
    ...mobileSettledItems(chats, !collapsed.has(SETTLED_OPEN), settledPages),
  ]);

  // A folder shows when it holds a chat, or a folder in it does.
  const held = new Set<string>();
  for (const folder of folders.values()) {
    if (folder.agents.length === 0) continue;
    held.add(folder.path);
    for (const ancestor of folder.ancestorPaths) held.add(ancestor);
  }
  // The bots with an unread chat that the user did not settle.
  const unread = new Set(
    chats.filter((chat) => chat.unread && chat.state !== "settled").map((chat) => key(chat.agent)),
  );
  const unreadHeld = new Map<string, number>();
  for (const folder of folders.values()) {
    for (const agent of folder.agents) {
      if (!unread.has(key(agent))) continue;
      for (const path of [folder.path, ...folder.ancestorPaths]) {
        unreadHeld.set(path, (unreadHeld.get(path) ?? 0) + 1);
      }
    }
  }
  const ordered = [...folders.values()].sort((a, b) => a.order - b.order);
  const below: AllMachinesItem[] = [];
  for (const folder of ordered) {
    if (!held.has(folder.path)) continue;
    if (folder.ancestorPaths.some((ancestor) => collapsed.has(allMachinesFolderKey(ancestor)))) continue;
    const isCollapsed = collapsed.has(allMachinesFolderKey(folder.path));
    below.push({
      kind: "folder",
      key: `folder:${folder.path}`,
      path: folder.path,
      name: folder.title,
      title: folder.title,
      count: folder.agents.length,
      collapsed: isCollapsed,
      unread: isCollapsed ? (unreadHeld.get(folder.path) ?? 0) : 0,
    });
    if (isCollapsed) continue;
    const rows = [...folder.agents].sort((a, b) => updatedAt(b) - updatedAt(a));
    for (const agent of rows) below.push({ kind: "agent", key: `agent:${key(agent)}`, agent });
  }

  const divider: AllMachinesItem[] =
    activity.length > 0 && below.length > 0 ? [{ kind: "divider", key: "divider:activity-folders" }] : [];
  return [...activity, ...divider, ...below];
}

function chatItems(items: readonly MobileSidebarItem[]): AllMachinesItem[] {
  return items.flatMap((item): AllMachinesItem[] =>
    item.kind === "activity" || item.kind === "chat" || item.kind === "settled" || item.kind === "settledMore"
      ? [{ kind: "chats", key: mobileSidebarItemKey(item), item }]
      : [],
  );
}
