import { SIDEBAR_UNASSIGNED_SECTION_ID, type SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import type { MobileTranslate } from "@pokebots/i18n/mobile";
import {
  type MobileLane,
  mobileLaneItems,
  mobileSidebarItems,
  mobileWaitingItems,
  snoozeKey,
} from "../../workspace/model/sidebar-layout";
import type { MobileAgent } from "../../workspace/model/workspace-types";

/** One server of All machines, with its shown agents and its own folders. */
export interface AllMachinesMachine {
  serverId: string;
  layout: SidebarLayoutSnapshot | null;
  agents: MobileAgent[];
}

export type AllMachinesItem =
  | { kind: "group"; key: string; group: MobileLane; count: number; agents: MobileAgent[] }
  /** The one thin line between the lanes and the folders. */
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
  | { kind: "agent"; key: string; agent: MobileAgent; lane?: MobileLane; folder?: string };

export interface AllMachinesState {
  /** `snoozeKey` of each agent that waits for the user. */
  waiting: ReadonlySet<string>;
  /** `snoozeKey` of each agent that runs a turn now. */
  working: ReadonlySet<string>;
  /** The ids of the agents with unread messages, in their chat or a side thread. */
  unread: ReadonlySet<string>;
  /** The end of each snooze, by `snoozeKey`. */
  snoozes: Readonly<Record<string, number>>;
  now: number;
  /** The lanes and merged folders that the user closed (`folder:<path>` for a folder). */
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
 * The list of All machines: "Needs you", "Working", "Snoozed" and "Done" over all servers, one
 * divider, then the folders with the chats that are in no lane. A settled bot is back in its
 * folder. Folders with the same path merge across machines, with no machine headers; a folder
 * with nothing in it stays hidden. A closed folder hides the folders in it too.
 */
export function allMachinesItems(
  machines: readonly AllMachinesMachine[],
  state: AllMachinesState,
  t: MobileTranslate,
): AllMachinesItem[] {
  const { waiting, working, unread, snoozes, now, collapsed } = state;
  const key = (agent: MobileAgent) => snoozeKey(agent.serverId, agent.id);
  const snoozeEnd = (agent: MobileAgent) => snoozes[key(agent)] ?? 0;
  const inLane = (agent: MobileAgent) =>
    waiting.has(key(agent)) || working.has(key(agent)) || snoozeEnd(agent) > now || unread.has(agent.id);
  const groups: Record<MobileLane, Extract<AllMachinesItem, { kind: "agent" }>[]> = {
    waiting: [],
    working: [],
    snoozed: [],
    done: [],
  };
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
    const rest = agents.filter((agent) => !waiting.has(key(agent)));
    const idle = rest.filter((agent) => !working.has(key(agent)));
    const awake = idle.filter((agent) => snoozeEnd(agent) <= now);
    const items = [
      ...mobileWaitingItems(
        layout,
        agents.filter((agent) => waiting.has(key(agent))),
      ),
      ...mobileLaneItems(
        "working",
        layout,
        rest.filter((agent) => working.has(key(agent))),
      ),
      ...mobileLaneItems(
        "snoozed",
        layout,
        idle.filter((agent) => snoozeEnd(agent) > now),
      ),
      ...mobileLaneItems(
        "done",
        layout,
        awake.filter((agent) => unread.has(agent.id)),
      ),
    ];
    for (const item of items) {
      if (item.kind !== "agent" || !item.lane) continue;
      groups[item.lane].push({
        kind: "agent",
        key: `lane:${key(item.agent)}`,
        agent: item.agent,
        lane: item.lane,
        ...(item.folder ? { folder: item.folder } : null),
      });
    }
    const settled = agents.filter((agent) => !inLane(agent));
    if (!layout) {
      const folder = ensureFolder(SIDEBAR_UNASSIGNED_SECTION_ID, t("mobile.workspace.section.agents"));
      folder.agents.push(...settled);
      continue;
    }
    const sections = mobileSidebarItems(layout, settled, [], new Set(), t);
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
  groups.snoozed.sort((a, b) => snoozeEnd(a.agent) - snoozeEnd(b.agent));
  groups.done.sort((a, b) => updatedAt(b.agent) - updatedAt(a.agent));

  const lanes: AllMachinesItem[] = (["waiting", "working", "snoozed", "done"] as const).flatMap(
    (group): AllMachinesItem[] => {
      const rows = groups[group];
      if (rows.length === 0) return [];
      const heading: AllMachinesItem = {
        kind: "group",
        key: `heading:${group}`,
        group,
        count: rows.length,
        agents: rows.map((row) => row.agent),
      };
      return collapsed.has(group) ? [heading] : [heading, ...rows];
    },
  );

  // A folder shows when it holds a chat, or a folder in it does.
  const held = new Set<string>();
  for (const folder of folders.values()) {
    if (folder.agents.length === 0) continue;
    held.add(folder.path);
    for (const ancestor of folder.ancestorPaths) held.add(ancestor);
  }
  const unreadHeld = new Map<string, number>();
  for (const folder of folders.values()) {
    for (const agent of folder.agents) {
      if (!unread.has(agent.id)) continue;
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

  if (lanes.length === 0 || below.length === 0) return [...lanes, ...below];
  return [...lanes, { kind: "divider", key: "divider:lanes-folders" }, ...below];
}
