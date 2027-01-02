import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";

/**
 * What the agents domain reaches in main: agent records, their models and read state, and the agent
 * event stream.
 */
export interface AgentsPort {
  agent: Pick<
    PokebotsDesktopApi["agent"],
    | "createAgent"
    | "deleteAgent"
    | "duplicateAgent"
    | "getAgentAdminSettings"
    | "getAgentHostSettings"
    | "updateAgentHostSettings"
    | "getAgentBackupModels"
    | "updateAgentBackupModels"
    | "getAgentNewChat"
    | "updateAgentNewChat"
    | "getAgentPlanCard"
    | "updateAgentPlanCard"
    | "getAgentFastMode"
    | "getStatus"
    | "updateAgentFastMode"
    | "listAgents"
    | "listConversationReads"
    | "listModels"
    | "onScopedEvent"
    | "getRuntimeSnapshot"
    | "setAgentHidden"
    | "setAgentNotificationLevel"
    | "setAvatar"
    | "updateAgent"
    | "updateAgentAdminSettings"
  >;
  /** How busy a computer is, to choose the one of a new agent. */
  storage: Pick<PokebotsDesktopApi["storage"], "getMachineMetrics">;
  /** The accounts of a joined server's providers, which its released agent routes do not carry. */
  providerAdmin: Pick<PokebotsDesktopApi["providerAdmin"], "accounts" | "accountUsage">;
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function agentsPort(): AgentsPort {
  return window.pokebots;
}
