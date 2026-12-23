/**
 * The time of the last message of each agent's own chat, by server. Every runtime snapshot of a host names it,
 * so a row has a time before the messages of its chat load. It lives above the server scope, in memory only.
 * A time never goes back. It is a signal: the rows change when a snapshot brings a time, not at the next click.
 */

import { createSignal } from "solid-js";

type MessageTimes = ReadonlyMap<string, ReadonlyMap<string, string>>;

const [times, setTimes] = createSignal<MessageTimes>(new Map());

function later(left: string | undefined, right: string | undefined): string | undefined {
  if (!left) return right;
  return right && Date.parse(right) > Date.parse(left) ? right : left;
}

export function rememberMainMessageTimes(
  serverId: string,
  messages: readonly { agentId: string; createdAt: string }[],
): void {
  setTimes((held) => {
    const server = new Map(held.get(serverId));
    let changed = false;
    for (const { agentId, createdAt } of messages) {
      const next = later(server.get(agentId), createdAt);
      if (!next || next === server.get(agentId)) continue;
      server.set(agentId, next);
      changed = true;
    }
    // The same map: a snapshot with no newer message does not make the rows again.
    return changed ? new Map(held).set(serverId, server) : held;
  });
}

/** The later of the remembered time and `known`. */
export function mainMessageTime(serverId: string, agentId: string, known?: string | undefined): string | undefined {
  return later(times().get(serverId)?.get(agentId), known);
}
