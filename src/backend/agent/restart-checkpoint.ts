import type { AgentProvider, ProviderBackgroundWork } from "../agent-client";

/** A subagent or command that a restart into an update stopped. */
export interface StoppedWork extends ProviderBackgroundWork {
  /** The provider did not name it, so `taskId` is the tool call id and does not resume it. */
  unnamed?: true;
}

/** One subagent or command that ran when a restart into an update began. No prompt and no output. */
export interface CheckpointWork extends StoppedWork {
  turnId: string | null;
}

/** What one chat ran when a restart into an update began. */
export interface RestartThread {
  agentId: string;
  /** The public thread of the chat. */
  threadId: string;
  provider: AgentProvider;
  /** The provider session that ran the work. */
  sessionId: string | null;
  turnId: string | null;
  deliveryIds: string[];
  work: CheckpointWork[];
  /** Background work ran. It can have no `work`, when the provider names none. */
  background?: true;
  /** The turn was still open at the next start. */
  cut?: true;
  /** The user stopped it before the restart, so it does not continue. */
  stopped?: true;
}

export interface RestartEntry extends RestartThread {
  /** Stable over starts, so one entry queues one continuation. */
  id: string;
  at: string;
  /** How many starts read this entry. */
  attempts: number;
  /** The app crashed or was killed. Absent for a restart into an update. */
  crashed?: true;
}

/** The checkpoint as one start reads it. */
export interface AgentResume {
  checkpointId: string;
  at: string;
  attempts: number;
  /** No start recovered it yet, so each turn that is open now is one that the restart stopped. */
  fresh: boolean;
  /** Too many starts read it: nothing continues. */
  exhausted: boolean;
  /** The app crashed or was killed, so a turn that no entry names stopped with it too. */
  crashed?: true;
  entries: RestartEntry[];
  /** Stores the entries that still wait. */
  save(entries: readonly RestartEntry[]): void;
  /** Removes the entries whose continuation is stored in the database, or that do not continue. */
  settle(ids: readonly string[]): void;
}

/** A resume with no file: every open turn continues. */
export function openTurnsResume(): AgentResume {
  return {
    checkpointId: crypto.randomUUID(),
    at: new Date().toISOString(),
    attempts: 1,
    fresh: true,
    exhausted: false,
    entries: [],
    save: () => undefined,
    settle: () => undefined,
  };
}

export const AGENT_RESUME_MAX_ATTEMPTS = 3;

export const restartThreadKey = (thread: Pick<RestartThread, "agentId" | "threadId">) =>
  `${thread.agentId}\u0000${thread.threadId}`;
