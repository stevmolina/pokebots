import {
  AGENT_TASK_LIMIT_DEFAULT,
  type HostAdminDesktopApi,
  type HostTurnLimits,
  type HostTurnLimitsInput,
  parseHostTurnLimitsInput,
} from "@pokebots/contracts/ipc";

/** Preview has one host, so every server shares these limits. Automatic has no fixed total. */
export function createMockHostTurnLimits(): Pick<HostAdminDesktopApi, "getTurnLimits" | "setTurnLimits"> {
  let limits: HostTurnLimitsInput = { turnLimit: null, agentTaskLimit: null };
  const snapshot = (): HostTurnLimits => ({
    ...limits,
    automaticTurnLimit: null,
    defaultAgentTaskLimit: AGENT_TASK_LIMIT_DEFAULT,
  });
  return {
    getTurnLimits: async () => snapshot(),
    setTurnLimits: async (input) => {
      limits = parseHostTurnLimitsInput(input);
      return snapshot();
    },
  };
}
