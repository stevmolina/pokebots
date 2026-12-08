import type { SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import type { MobileTranslate } from "@pokebots/i18n/mobile";
import {
  type MobileChatOrder,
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
  collapsedSectionIds: ReadonlySet<string>;
}

export type AllMachinesItem =
  | { kind: "lane"; key: string; lane: MobileLane; count: number }
  | { kind: "machine"; key: string; serverId: string }
  | {
      kind: "folder";
      key: string;
      serverId: string;
      id: string;
      title: string;
      /** The path of the folder, for accessibility. */
      name: string;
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
  order: MobileChatOrder;
}

const updatedAt = (agent: MobileAgent) => (agent.updatedAt ? Date.parse(agent.updatedAt) || 0 : 0);

/**
 * The list of All machines, in the shape of the list of one server: "Needs you", "Working",
 * "Snoozed" and "Done" over all servers, then each server with its folders. Folders belong to one
 * server, so they do not merge. A folder with no agent in it is left out.
 */
export function allMachinesItems(
  machines: readonly AllMachinesMachine[],
  state: AllMachinesState,
  t: MobileTranslate,
): AllMachinesItem[] {
  const { waiting, working, unread, snoozes, now, order } = state;
  const key = (agent: MobileAgent) => snoozeKey(agent.serverId, agent.id);
  const snoozeEnd = (agent: MobileAgent) => snoozes[key(agent)] ?? 0;
  const lanes: Record<MobileLane, Extract<AllMachinesItem, { kind: "agent" }>[]> = {
    waiting: [],
    working: [],
    snoozed: [],
    done: [],
  };
  for (const { layout, agents } of machines) {
    const rest = agents.filter((agent) => !waiting.has(key(agent)));
    const idle = rest.filter((agent) => !working.has(key(agent)));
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
        idle.filter((agent) => snoozeEnd(agent) <= now && unread.has(agent.id)),
      ),
    ];
    for (const item of items) {
      if (item.kind !== "agent" || !item.lane) continue;
      lanes[item.lane].push({
        kind: "agent",
        key: `lane:${key(item.agent)}`,
        agent: item.agent,
        lane: item.lane,
        ...(item.folder ? { folder: item.folder } : null),
      });
    }
  }
  lanes.snoozed.sort((a, b) => snoozeEnd(a.agent) - snoozeEnd(b.agent));
  lanes.done.sort((a, b) => updatedAt(b.agent) - updatedAt(a.agent));

  const result: AllMachinesItem[] = (["waiting", "working", "snoozed", "done"] as const).flatMap((lane) =>
    lanes[lane].length > 0
      ? [{ kind: "lane" as const, key: `heading:${lane}`, lane, count: lanes[lane].length }, ...lanes[lane]]
      : [],
  );

  for (const machine of machines) {
    const { serverId, layout, agents, collapsedSectionIds } = machine;
    if (agents.length === 0) continue;
    // The folders as if all were open, so a closed one still knows what it holds.
    const items = mobileSidebarItems(layout, agents, [], new Set(), t, {
      recent: order === "recent",
      unreadFirst: order === "recent" || order === "unread-first" ? unread : null,
    });
    const counts = new Map<string, number>();
    const held = new Set<string>();
    const unreadHeld = new Map<string, number>();
    let path: readonly string[] = [];
    for (const item of items) {
      if (item.kind === "section") path = [...item.ancestorIds, item.id];
      else if (item.kind === "agent") {
        const own = path.at(-1);
        if (own) counts.set(own, (counts.get(own) ?? 0) + 1);
        for (const id of path) {
          held.add(id);
          if (unread.has(item.id)) unreadHeld.set(id, (unreadHeld.get(id) ?? 0) + 1);
        }
      }
    }
    result.push({ kind: "machine", key: `machine:${serverId}`, serverId });
    let hidden = false;
    for (const item of items) {
      if (item.kind === "section") {
        const underClosed = item.ancestorIds.some((id) => collapsedSectionIds.has(id));
        const collapsed = collapsedSectionIds.has(item.id);
        hidden = underClosed || collapsed;
        if (underClosed || !held.has(item.id)) continue;
        result.push({
          kind: "folder",
          key: `folder:${serverId}:${item.id}`,
          serverId,
          id: item.id,
          title: item.parentName ? `${item.parentName} / ${item.title}` : item.title,
          name: item.name,
          count: counts.get(item.id) ?? 0,
          collapsed,
          unread: collapsed ? (unreadHeld.get(item.id) ?? 0) : 0,
        });
      } else if (item.kind === "agent" && !hidden) {
        result.push({ kind: "agent", key: `agent:${key(item.agent)}`, agent: item.agent });
      }
    }
  }
  return result;
}
