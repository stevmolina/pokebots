import type { AgentStatus, ServerSummary } from "@pokebots/contracts/ipc";
import {
  MACHINE_TOOL_IDS,
  type MachineProblem,
  type MachineSetup,
  type MachineToolId,
  type MachineToolState,
  type MachineTools,
  machineAiSetup,
} from "@pokebots/ui/features/settings/machine-setup";
import { createEffect, createStore, untrack } from "solid-js";

/** One tool that this client can read on a machine. */
export interface MachineToolRead {
  tool: MachineToolId;
  read: () => Promise<MachineToolState>;
}

/** The reads of one machine, by its server id. Each client reaches a joined server in its own way. */
export interface MachineSetupCalls {
  status: (server: ServerSummary) => Promise<Pick<AgentStatus, "providers">>;
  /** The provider of each bot of the machine. */
  usedProviders: (server: ServerSummary) => Promise<readonly string[]>;
  /** The tools that this account and this host version can read. Empty when they can read none. */
  tools: (server: ServerSummary) => readonly MachineToolRead[];
}

async function readTools(reads: readonly MachineToolRead[]): Promise<MachineTools> {
  const results = await Promise.allSettled(reads.map(async ({ tool, read }) => ({ tool, state: await read() })));
  const answered = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  return {
    connected: answered.filter((entry) => entry.state === "connected").map((entry) => entry.tool),
    reconnect: answered.filter((entry) => entry.state === "reconnect").map((entry) => entry.tool),
    // A tool with no read, such as for a member or an old host, is unknown too, and not "not connected".
    checked: answered.length === MACHINE_TOOL_IDS.length ? "all" : answered.length > 0 ? "some" : "none",
  };
}

async function readSetup(calls: MachineSetupCalls, server: ServerSummary): Promise<MachineSetup> {
  const [status, used, tools] = await Promise.all([
    calls.status(server).catch(() => undefined),
    calls.usedProviders(server).catch(() => []),
    readTools(calls.tools(server)),
  ]);
  const { ai, problems } = status ? machineAiSetup(status, new Set(used)) : { ai: null, problems: [] };
  const toolProblems: MachineProblem[] = tools.reconnect.map((tool) => ({ kind: "tool", tool }));
  return { status: "ready", ai, tools, problems: [...problems, ...toolProblems] };
}

/**
 * The accounts and tools of each online machine, for Settings > Machines. It reads them each time the
 * list shows, and again for a machine that connects. A machine that is not online keeps no reading, so
 * an old one never shows as current.
 */
export function createMachineSetupStore(
  calls: () => MachineSetupCalls | undefined,
  servers: () => readonly ServerSummary[],
  visible: () => boolean,
): (serverId: string) => MachineSetup | undefined {
  const [setups, setSetups] = createStore<Record<string, MachineSetup>>({});
  /** The connection that each reading belongs to. A later answer of an old connection is dropped. */
  const reading = new Map<string, symbol>();
  const connected = new Map<string, number | undefined>();

  createEffect(
    () =>
      visible()
        ? servers()
            .filter((server) => server.state === "online")
            .map((server) => `${server.id} ${server.connectionSequence ?? ""}`)
            .join("\n")
        : null,
    () => {
      const current = untrack(() => (visible() ? servers().filter((server) => server.state === "online") : []));
      const source = untrack(calls);
      for (const serverId of [...connected.keys()]) {
        const server = current.find((candidate) => candidate.id === serverId);
        if (server && server.connectionSequence === connected.get(serverId)) continue;
        connected.delete(serverId);
        reading.delete(serverId);
        setSetups((draft) => {
          delete draft[serverId];
        });
      }
      if (!source) return;
      for (const server of current) {
        if (connected.has(server.id)) continue;
        const token = Symbol();
        connected.set(server.id, server.connectionSequence);
        reading.set(server.id, token);
        setSetups((draft) => {
          draft[server.id] = { status: "loading" };
        });
        void readSetup(source, server).then((setup) => {
          if (reading.get(server.id) !== token) return;
          setSetups((draft) => {
            draft[server.id] = setup;
          });
        });
      }
    },
  );

  return (serverId) => setups[serverId];
}
