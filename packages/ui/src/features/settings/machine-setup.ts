/**
 * What Settings > Machines shows of one machine: its connected AI accounts and tools, and each problem
 * that the user can fix. Only what a read of the machine gave: a part that the app could not read is
 * not reported as connected.
 */

import { providerDisplayName } from "@pokebots/contracts/agent-providers";
import type { AgentStatus } from "@pokebots/contracts/ipc";

export const MACHINE_TOOL_IDS = ["github", "slack", "discord", "telegram", "whatsapp", "cloudComputers"] as const;
export type MachineToolId = (typeof MACHINE_TOOL_IDS)[number];

/** `reconnect`: the connection exists and does not work until the user connects it again. */
export type MachineToolState = "connected" | "reconnect" | "off";

export type MachineProblem =
  | { kind: "provider"; name: string; state: "signIn" | "notInstalled" | "outdated" | "unavailable" }
  | { kind: "no-provider" }
  | { kind: "tool"; tool: MachineToolId };

export interface MachineTools {
  connected: readonly MachineToolId[];
  reconnect: readonly MachineToolId[];
  /** `all`: each tool was read. `some`: at least one is unknown. `none`: all of them are unknown. */
  checked: "all" | "some" | "none";
}

export type MachineSetup =
  | { status: "loading" }
  | { status: "ready"; ai: readonly string[] | null; tools: MachineTools; problems: readonly MachineProblem[] };

/** A provider in one of these states cannot answer a bot. `checking` and `not-started` say nothing yet. */
const PROBLEM_STATES = {
  "sign-in-required": "signIn",
  "not-installed": "notInstalled",
  outdated: "outdated",
  error: "unavailable",
} as const;

/**
 * The AI accounts of a machine from its own status. A provider that is not connected is a problem only
 * when a bot of the machine uses it: each machine lists many providers that its user never set up.
 * `ai` is null when the status has no provider rows, or the machine still checks them.
 */
export function machineAiSetup(
  status: Pick<AgentStatus, "providers">,
  usedProviders: ReadonlySet<string>,
): { ai: string[] | null; problems: MachineProblem[] } {
  const rows = status.providers?.filter((row) => !row.off);
  if (!rows?.length) return { ai: null, problems: [] };
  const ai: string[] = [];
  const problems: MachineProblem[] = [];
  let checking = false;
  for (const row of rows) {
    const name = providerDisplayName(row.id, row.displayName);
    if (row.state === "available") {
      ai.push(name);
      continue;
    }
    if (row.state === "checking" || row.state === "not-started") {
      checking = true;
      continue;
    }
    if (!usedProviders.has(row.id)) continue;
    const state = Object.entries(PROBLEM_STATES).find(([key]) => key === row.state)?.[1];
    if (state) problems.push({ kind: "provider", name, state });
  }
  if (ai.length > 0) return { ai, problems };
  if (checking) return { ai: null, problems };
  return { ai, problems: problems.length > 0 ? problems : [{ kind: "no-provider" }] };
}
