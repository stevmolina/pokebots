/**
 * The time of the last message of each agent's own chat, by server. Every runtime snapshot of a host names it,
 * so a row has a time before the messages of its chat load. It lives above the server scope, in memory only.
 * A time never goes back.
 */

const times = new Map<string, Map<string, string>>();

function later(left: string | undefined, right: string | undefined): string | undefined {
  if (!left) return right;
  return right && Date.parse(right) > Date.parse(left) ? right : left;
}

export function rememberMainMessageTimes(
  serverId: string,
  messages: readonly { agentId: string; createdAt: string }[],
): void {
  const server = times.get(serverId) ?? new Map<string, string>();
  times.set(serverId, server);
  for (const { agentId, createdAt } of messages) {
    const next = later(server.get(agentId), createdAt);
    if (next) server.set(agentId, next);
  }
}

/** The later of the remembered time and `known`. */
export function mainMessageTime(serverId: string, agentId: string, known?: string | undefined): string | undefined {
  return later(times.get(serverId)?.get(agentId), known);
}
