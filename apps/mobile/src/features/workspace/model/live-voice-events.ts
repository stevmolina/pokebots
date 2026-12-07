import type { LiveVoiceEvent } from "@pokebots/contracts/team-protocol/live-voice-v1";
import type { RemoteTeamEvent } from "@pokebots/team-client/remote-peer";

type LiveVoiceListener = (serverId: string, event: LiveVoiceEvent) => void;

const listeners = new Set<LiveVoiceListener>();

/**
 * The GPT live voice events of the hosts. A host sends them only to the member who started the
 * session, so the conversation that started it is the only reader. Nothing keeps them.
 */
export function publishLiveVoiceEvent(serverId: string, event: LiveVoiceEvent): void {
  for (const listener of listeners) listener(serverId, event);
}

/** Calls `listener` with each live voice event until the returned function runs. */
export function subscribeLiveVoiceEvents(listener: LiveVoiceListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

type TeamEventListener = (serverId: string, event: RemoteTeamEvent) => void;

const teamListeners = new Set<TeamEventListener>();

/** The other events of the hosts, for a Gemini 4 Live call that waits for the agent's answer. Nothing keeps them. */
export function publishTeamEvent(serverId: string, event: RemoteTeamEvent): void {
  for (const listener of teamListeners) listener(serverId, event);
}

/** Calls `listener` with each host event until the returned function runs. */
export function subscribeTeamEvents(listener: TeamEventListener): () => void {
  teamListeners.add(listener);
  return () => {
    teamListeners.delete(listener);
  };
}
