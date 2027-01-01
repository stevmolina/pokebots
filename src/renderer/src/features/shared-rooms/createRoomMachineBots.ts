import type { AppTranslate } from "@pokebots/i18n";
import { createEffect, createMemo, createSignal, untrack } from "solid-js";
import { useChannels } from "../channels/channels-context";
import { type MachineBots, type MachineProblem, type RoomMachine, readMachineBots } from "./room-machine-bots";

const REASON_KEYS = {
  connecting: "sharedRooms.machine.connecting",
  offline: "sharedRooms.machine.offline",
  update: "sharedRooms.machine.update",
  signedOut: "sharedRooms.machine.signedOut",
  otherAccount: "sharedRooms.machine.otherAccount",
  failed: "sharedRooms.machine.failed",
} as const;

/** Why a bot cannot join, in words. `machine` is the one that the person has to act on. */
export function roomBotReason(t: AppTranslate, problem: MachineProblem | "full", machine: string): string {
  return problem === "full" ? t("sharedRooms.botLimit") : t(REASON_KEYS[problem], { machine });
}

/** The bots of the person's other machines, for the open room. `me` is their Rooms account in it. */
export function createRoomMachineBots(input: { active: () => boolean; me: () => string | undefined }) {
  const store = useChannels().sharedRooms;
  const [lists, setLists] = createSignal<MachineBots[]>([]);
  const [loading, setLoading] = createSignal(false);
  let latest = 0;
  const openMachine = (): RoomMachine | undefined =>
    store.machines().find((machine) => machine.id === store.activeServerId());
  const others = () => store.machines().filter((machine) => machine.id !== store.activeServerId());
  const reader = {
    agentsOf: store.agentsOf,
    savedAgentsOf: store.savedAgentsOf,
    state: (serverId: string) => store.execute({ kind: "state" }, serverId),
  };

  async function load(): Promise<void> {
    const read = ++latest;
    const open = { machine: openMachine(), me: input.me() };
    const machines = others();
    setLoading(machines.length > 0);
    const next = await Promise.all(machines.map((machine) => readMachineBots(reader, machine, open)));
    if (read !== latest) return;
    setLists(next);
    setLoading(false);
  }

  // A memo of one string, so that a new message or a poll that changes nothing does not read again.
  const wanted = createMemo(() =>
    input.active()
      ? JSON.stringify([input.me(), store.machines().map((each) => [each.id, each.state, each.merges])])
      : "",
  );
  createEffect(
    () => wanted(),
    (key) => {
      if (key) return void untrack(load);
      latest += 1;
      setLists([]);
      setLoading(false);
    },
  );

  return {
    lists,
    loading,
    load,
    openMachine,
    /** Connects the machines that are not connected. Their bots read again when they answer. */
    connect: () => {
      for (const machine of others())
        if (machine.state === "offline" || machine.state === "error") store.connect(machine.id);
    },
  };
}
