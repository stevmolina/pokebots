import { rankAgentMentions } from "@pokebots/contracts/agent-mention-rank";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";

/**
 * The agents that answer the search of the New thread sheet, best first. The same matcher as the
 * home search, so a word in the middle of a name, a missing `&` or an accent still finds the agent.
 * No search lists them all.
 */
export function matchNewThreadAgents(agents: readonly MobileAgent[], query: string): MobileAgent[] {
  const needle = query.trim();
  return needle ? rankAgentMentions(agents, needle) : [...agents];
}
