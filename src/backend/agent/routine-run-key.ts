import { createHash } from "node:crypto";
import { RoutineInputError } from "@pokebots/team-client/routine-schedule";

/** The key already named another event: starting a run would hide one of the two events. */
export class RoutineRunKeyReused extends RoutineInputError {
  constructor() {
    super("This idempotencyKey already started a run with another payload or waitId. Use a new key for a new event.");
  }
}

function digest(parts: readonly (string | null)[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/**
 * The run ID of one script event. The same agent, routine and key always give the same ID, so the
 * primary key of the run table allows one run for each event. It has the UUID form of other run IDs.
 */
export function scriptRunId(agentId: string, routineId: string, idempotencyKey: string): string {
  const hash = digest([agentId, routineId, idempotencyKey]);
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `8${hash.slice(13, 16)}`,
    `8${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join("-");
}

/** Tells a repeat of one event from a second event that uses the same key. */
export function scriptEventDigest(payload: string, waitId: string | null): string {
  return digest([payload, waitId]);
}
