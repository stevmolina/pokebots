import type { ConnectionStage } from "@pokebots/team-client/connection-log";

/** Stage durations the page measures. The native side adds account and reads. */
export interface PeerAttemptTiming {
  stagesMs: Partial<Record<"signal" | "ice" | "auth", number>>;
  peer?: string;
}

interface AttemptSlot {
  stagesMs: Partial<Record<ConnectionStage, number>>;
  peer?: string;
  freshRetry: boolean;
  rescued: boolean;
}

export interface ConnectionAttemptFacts {
  stagesMs: Partial<Record<ConnectionStage, number>>;
  peer?: string;
  freshRetry: boolean;
  rescued: boolean;
}

const open = new Map<string, AttemptSlot>();
/** A hedge that finished before this attempt's connect began. The next begin takes it. */
const pendingFresh = new Map<string, { rescued: boolean }>();

function rounded(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.min(3_600_000, Math.round(value));
}

/** Start of one recovery attempt. Keeps a hedge that already finished. Clears the previous stages. */
export function beginConnectionAttempt(hostId: string): void {
  const pending = pendingFresh.get(hostId);
  pendingFresh.delete(hostId);
  open.set(hostId, {
    stagesMs: {},
    freshRetry: pending !== undefined,
    rescued: pending?.rescued === true,
  });
}

/** First hedge notice wins. `rescued` is true only when the fresh session is the one that connected. */
export function noteFreshRetry(hostId: string, rescued: boolean): void {
  const current = open.get(hostId);
  if (current) {
    if (current.freshRetry) return;
    current.freshRetry = true;
    current.rescued = rescued === true;
    return;
  }
  if (pendingFresh.has(hostId)) return;
  pendingFresh.set(hostId, { rescued: rescued === true });
}

export function noteAccount(hostId: string, value: number): void {
  noteStage(hostId, "account", value);
}

export function noteReads(hostId: string, value: number): void {
  noteStage(hostId, "reads", value);
}

function noteStage(hostId: string, stage: ConnectionStage, value: number): void {
  const current = open.get(hostId);
  if (!current || current.stagesMs[stage] !== undefined) return;
  const ms = rounded(value);
  if (ms === null) return;
  current.stagesMs[stage] = ms;
}

/** Signal, ICE and auth from the page, plus the same numbers under the older stage names. */
export function notePeerTiming(hostId: string, timing: PeerAttemptTiming): void {
  const signal = timing.stagesMs.signal;
  const ice = timing.stagesMs.ice;
  const auth = timing.stagesMs.auth;
  if (signal !== undefined) {
    noteStage(hostId, "signal", signal);
    noteStage(hostId, "signalOpen", signal);
  }
  if (ice !== undefined) {
    noteStage(hostId, "ice", ice);
    noteStage(hostId, "iceConnected", ice);
  }
  if (auth !== undefined) noteStage(hostId, "auth", auth);
  if (typeof timing.peer === "string" && /^[a-f0-9]{8}$/.test(timing.peer)) {
    const current = open.get(hostId);
    if (current && !current.peer) current.peer = timing.peer;
  }
}

/** A copy. Recording a drop does not wipe the attempt that is still running. */
export function peekConnectionAttempt(hostId: string): ConnectionAttemptFacts {
  const current = open.get(hostId);
  const pending = current?.freshRetry ? undefined : pendingFresh.get(hostId);
  const freshRetry = current?.freshRetry === true || pending !== undefined;
  const rescued = freshRetry && (current?.freshRetry ? current.rescued : pending?.rescued) === true;
  return {
    stagesMs: { ...(current?.stagesMs ?? {}) },
    ...(current?.peer ? { peer: current.peer } : {}),
    freshRetry,
    rescued,
  };
}
