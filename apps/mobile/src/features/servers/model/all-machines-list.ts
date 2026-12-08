import type { SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import { type MobileLane, mobileLaneItems, mobileWaitingItems, snoozeKey } from "../../workspace/model/sidebar-layout";
import type { MobileAgent } from "../../workspace/model/workspace-types";

/** One server of All machines, with its shown agents and its own folders. */
export interface AllMachinesMachine {
  serverId: string;
  layout: SidebarLayoutSnapshot | null;
  agents: MobileAgent[];
}

/** A group of All machines: a lane, or the agents with nothing to do. */
export type AllMachinesGroup = MobileLane | "settled";

export type AllMachinesItem =
  | { kind: "group"; key: string; group: AllMachinesGroup; count: number; agents: MobileAgent[] }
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
  /** The groups that the user closed. */
  collapsed: ReadonlySet<string>;
}

const updatedAt = (agent: MobileAgent) => (agent.updatedAt ? Date.parse(agent.updatedAt) || 0 : 0);

/**
 * The list of All machines: "Needs you", "Working", "Snoozed", "Done" and "Settled" over all
 * servers. Each agent is in one group. A closed group keeps its heading and its count.
 */
export function allMachinesItems(machines: readonly AllMachinesMachine[], state: AllMachinesState): AllMachinesItem[] {
  const { waiting, working, unread, snoozes, now, collapsed } = state;
  const key = (agent: MobileAgent) => snoozeKey(agent.serverId, agent.id);
  const snoozeEnd = (agent: MobileAgent) => snoozes[key(agent)] ?? 0;
  const groups: Record<AllMachinesGroup, Extract<AllMachinesItem, { kind: "agent" }>[]> = {
    waiting: [],
    working: [],
    snoozed: [],
    done: [],
    settled: [],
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
    for (const agent of awake) {
      if (!unread.has(agent.id)) groups.settled.push({ kind: "agent", key: `agent:${key(agent)}`, agent });
    }
  }
  groups.snoozed.sort((a, b) => snoozeEnd(a.agent) - snoozeEnd(b.agent));
  groups.done.sort((a, b) => updatedAt(b.agent) - updatedAt(a.agent));
  groups.settled.sort((a, b) => updatedAt(b.agent) - updatedAt(a.agent));

  return (["waiting", "working", "snoozed", "done", "settled"] as const).flatMap((group): AllMachinesItem[] => {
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
  });
}
