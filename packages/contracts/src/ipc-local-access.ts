import { type DynamicRecord, isBoolean, isDynamicRecord, isOneOf } from "./runtime-values";

export const LOCAL_ACCESS_STATES = ["off", "starting", "on", "failed"] as const;

/**
 * The switch that lets a program on this computer, such as Bot OS, manage the agents of this app. It has
 * no token, address or port: the renderer needs none of them.
 */
export interface LocalAccessStatus {
  /** False on a server, which does not offer the switch. */
  available: boolean;
  /** The saved switch. */
  enabled: boolean;
  /** What the listener does now. `failed` means that the switch is on and nothing listens. */
  state: (typeof LOCAL_ACCESS_STATES)[number];
}

const KEYS: ReadonlySet<string> = new Set(["available", "enabled", "state"]);

/** Refuses an answer with another field, so that a token cannot reach the renderer by accident. */
export function isLocalAccessStatus(value: unknown): value is LocalAccessStatus {
  return (
    isDynamicRecord(value) &&
    hasOnlyStatusKeys(value) &&
    isBoolean(value.available) &&
    isBoolean(value.enabled) &&
    isOneOf(LOCAL_ACCESS_STATES, value.state)
  );
}

function hasOnlyStatusKeys(value: DynamicRecord): boolean {
  return Object.keys(value).every((key) => KEYS.has(key));
}
