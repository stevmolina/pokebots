/**
 * The bots that one person can put in a room, from all their machines.
 *
 * Each machine holds its own chat of the room, so a bot joins through the machine that owns it. Only
 * machines with `shared-room-machines-v1` keep the bots of the others in the room list, so a bot of a
 * second machine is offered only when both machines have it.
 */
import type { ServerConnectionState } from "@pokebots/contracts/ipc";
import { SHARED_ROOM_AGENT_LIMIT, type SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import type { RoomBot } from "./RoomBotPicker";

/** One of the person's machines that has shared rooms. */
export interface RoomMachine {
  id: string;
  name: string;
  state: ServerConnectionState;
  /** It has `shared-room-machines-v1`. */
  merges: boolean;
}

/** Why the bots of a machine cannot join now. */
export type MachineProblem = "connecting" | "offline" | "update" | "signedOut" | "otherAccount" | "failed";

/** What one machine other than the open one has for the room. */
export interface MachineBots {
  machine: RoomMachine;
  bots: RoomBot[];
  problem: MachineProblem | null;
  /** The machine that the reason names. For an update it can be the open one. */
  blocker: string;
}

export interface MachineReader {
  agentsOf: (serverId: string) => Promise<RoomBot[]>;
  /** The bots from the last time the machine answered. */
  savedAgentsOf: (serverId: string) => RoomBot[];
  state: (serverId: string) => Promise<SharedRoomsResult>;
}

export async function readMachineBots(
  reader: MachineReader,
  machine: RoomMachine,
  /** The open machine, and the person's Rooms account in this room. */
  open: { machine: RoomMachine | undefined; me: string | undefined },
): Promise<MachineBots> {
  const result = (bots: RoomBot[], problem: MachineProblem | null, blocker = machine.name): MachineBots => ({
    machine,
    bots,
    problem,
    blocker,
  });
  if (machine.state !== "online") {
    const problem =
      machine.state === "connecting" ? "connecting" : machine.state === "incompatible" ? "update" : "offline";
    return result(reader.savedAgentsOf(machine.id), problem);
  }
  let bots: RoomBot[];
  try {
    bots = await reader.agentsOf(machine.id);
  } catch {
    return result(reader.savedAgentsOf(machine.id), "failed");
  }
  if (!machine.merges) return result(bots, "update");
  if (open.machine && !open.machine.merges) return result(bots, "update", open.machine.name);
  try {
    const state = await reader.state(machine.id);
    if (!state.connected) return result(bots, "signedOut");
    if (open.me && state.me && state.me.id !== open.me) return result(bots, "otherAccount");
  } catch {
    return result(bots, "failed");
  }
  return result(bots, null);
}

export interface RoomBotRow extends RoomBot {
  /** Unique in the list: two machines can have bots with one id. */
  key: string;
  /** The machine that owns the bot. Empty for the open one. */
  serverId: string;
  /** Empty when the person has one machine: there is nothing to tell apart. */
  machine: string;
  joined: boolean;
  /** Why the bot cannot join now. Null when it can, or when it is in the room. */
  problem: MachineProblem | "full" | null;
  blocker: string;
}

export function roomBotRows(input: {
  openMachine: RoomMachine | undefined;
  localBots: readonly RoomBot[];
  /** The members of the open machine's chat. */
  members: readonly string[];
  /** The ids of my bots that the room lists, from all my machines. */
  listed: readonly string[];
  others: readonly MachineBots[];
}): RoomBotRow[] {
  const members = new Set(input.members);
  const listed = new Set(input.listed);
  const full = new Set([...listed, ...members]).size >= SHARED_ROOM_AGENT_LIMIT;
  const showMachine = input.others.length > 0;
  const rows: RoomBotRow[] = input.localBots.map((bot) => ({
    ...bot,
    key: `:${bot.id}`,
    serverId: "",
    machine: showMachine ? (input.openMachine?.name ?? "") : "",
    joined: members.has(bot.id),
    problem: full && !members.has(bot.id) ? "full" : null,
    blocker: "",
  }));
  const seen = new Set(input.localBots.map((bot) => bot.id));
  for (const other of input.others) {
    for (const bot of other.bots) {
      if (seen.has(bot.id)) continue;
      seen.add(bot.id);
      const joined = listed.has(bot.id);
      rows.push({
        ...bot,
        key: `${other.machine.id}:${bot.id}`,
        serverId: other.machine.id,
        machine: other.machine.name,
        joined,
        problem: joined ? null : (other.problem ?? (full ? "full" : null)),
        blocker: other.blocker,
      });
    }
  }
  return rows;
}
