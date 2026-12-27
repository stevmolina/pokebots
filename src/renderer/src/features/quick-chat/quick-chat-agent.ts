/* The last used agent is a choice of this computer, like the dock seats, so it stays in this profile's storage. */
const AGENT_PREFIX = "pokebots:quick-chat-agent:";

export function readQuickChatAgent(serverId: string): string | null {
  try {
    return window.localStorage.getItem(`${AGENT_PREFIX}${serverId}`);
  } catch {
    return null;
  }
}

export function saveQuickChatAgent(serverId: string, agentId: string): void {
  try {
    window.localStorage.setItem(`${AGENT_PREFIX}${serverId}`, agentId);
  } catch {
    // Blocked or full storage keeps the choice until the app closes.
  }
}
