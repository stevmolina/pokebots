import {
  type AgentComputerMachine,
  type AgentComputerStatus,
  DISCONNECTED_AGENT_COMPUTER,
  type PokebotsDesktopApi,
} from "@pokebots/contracts/ipc";

/** The Agent Computer account of each server. Any key connects; the list has one running and one paused computer. */
export function createMockAgentComputer(): PokebotsDesktopApi["agentComputer"] {
  const statuses = new Map<string, AgentComputerStatus>();
  const status = (serverId: string) => statuses.get(serverId) ?? DISCONNECTED_AGENT_COMPUTER;
  const machines = (): AgentComputerMachine[] => [
    {
      id: "sbx_preview_work",
      context: "work",
      status: "running",
      deadlineAt: new Date(Date.now() + 40 * 60_000).toISOString(),
      liveViewUrl: "https://computer.mcpbox.dev/live/preview",
      updatedAt: new Date().toISOString(),
    },
    {
      id: "sbx_preview_video",
      context: "video",
      status: "paused",
      deadlineAt: null,
      liveViewUrl: "https://computer.mcpbox.dev/live/preview-video",
      updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    },
  ];
  const registry = machines();
  return {
    allowance: async () => null,
    manage: async (input) => {
      if (input.operation === "start") {
        const machine = registry.find((row) => row.context === input.target);
        if (machine) machine.status = "running";
        else
          registry.push({
            id: `preview-${input.target}`,
            context: input.target,
            status: "running",
            deadlineAt: null,
            liveViewUrl: null,
            updatedAt: null,
          });
      } else if (input.operation === "stop") {
        const machine = registry.find((row) => row.id === input.target);
        if (machine) machine.status = "paused";
      } else if (input.operation === "destroy") {
        const index = registry.findIndex((row) => row.id === input.target);
        if (index >= 0) registry.splice(index, 1);
      }
      const screenshot =
        input.operation === "screenshot"
          ? "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1280' height='800' fill='%23334'%3E%3Crect width='1280' height='800'/%3E%3Ctext x='640' y='400' text-anchor='middle' fill='%23889' font-size='32' font-family='sans-serif'%3ECloud computer desktop%3C/text%3E%3C/svg%3E"
          : null;
      return { screenshot, sizes: registry.map((row) => ({ id: row.id, size: "standard" })) };
    },
    status: async (serverId) => status(serverId),
    connect: async (apiKey, serverId) => {
      const next = { connected: true, keyHint: apiKey.slice(0, 12), error: null };
      statuses.set(serverId, next);
      return next;
    },
    test: async (serverId) => status(serverId),
    disconnect: async (serverId) => {
      statuses.delete(serverId);
      return DISCONNECTED_AGENT_COMPUTER;
    },
    machines: async (serverId) => ({ machines: status(serverId).connected ? registry.map((row) => ({ ...row })) : [] }),
    // As the host: the preview person may open each machine of the list, as if their own account started it.
    liveView: async (machineId) => registry.find((row) => row.id === machineId)?.liveViewUrl ?? null,
  };
}
