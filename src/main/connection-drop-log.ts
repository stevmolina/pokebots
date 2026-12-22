import type { ConnectionLogRecordInput } from "@pokebots/contracts/ipc";
import { type ConnectionTrigger, hashServerId } from "@pokebots/team-client/connection-log";
import { referenceFrom } from "@pokebots/user-errors/reference";
import type { DevicePeerCloseReason } from "./device-peer-log";

export interface ConnectionDrop {
  reason: DevicePeerCloseReason;
  /** The host said that it restarts into an update. */
  hostRestarting: boolean;
  iceCandidate: string;
}

/** A path that ends this soon after a wake ended because the computer slept. */
const WAKE_WINDOW_MS = 60_000;

const TRIGGERS: Partial<Record<DevicePeerCloseReason, ConnectionTrigger>> = {
  "remote-close": "host_closed",
  "host-shutdown": "host_closed",
  "channel-error": "host_closed",
  "signal-replaced": "signal_closed",
  "signal-refused": "signal_closed",
  "ice-failed": "ice_failed",
  "ice-restart-limit": "ice_failed",
  "path-lost-grace": "ice_failed",
};

/**
 * Writes why each online server lost its connection, and gives the same cause to the load that follows.
 * The app window only sees that the server came back, so its records had no cause.
 */
export class ConnectionDropLog {
  readonly #append: (record: ConnectionLogRecordInput) => Promise<void>;
  readonly #now: () => number;
  /** The cause of the last drop of each server, until its workspace loads again. */
  readonly #drops = new Map<string, ConnectionTrigger>();
  /** The servers whose workspace loaded since the app started. */
  readonly #loaded = new Set<string>();
  #asleep = false;
  #wokeAt = Number.NEGATIVE_INFINITY;

  constructor(append: (record: ConnectionLogRecordInput) => Promise<void>, now: () => number = Date.now) {
    this.#append = append;
    this.#now = now;
  }

  readonly slept = (): void => {
    this.#asleep = true;
  };

  readonly woke = (): void => {
    this.#asleep = false;
    this.#wokeAt = this.#now();
  };

  dropped(serverId: string, drop: ConnectionDrop): Promise<void> {
    const serverHash = hashServerId(serverId);
    const trigger = this.#trigger(drop);
    this.#drops.set(serverHash, trigger);
    return this.#append({
      at: new Date(this.#now()).toISOString(),
      client: "desktop",
      serverHash,
      trigger,
      stagesMs: {},
      durationMs: 0,
      iceCandidate: drop.iceCandidate,
      result: "interrupted",
      attempt: 0,
      errorCode: referenceFrom("peer", drop.reason),
      blocked: false,
      cached: false,
    });
  }

  /** Adds the cause that main knows to a record of the app window, then writes it. */
  record(record: ConnectionLogRecordInput): Promise<void> {
    const drop = this.#drops.get(record.serverHash);
    let { trigger } = record;
    if (drop && (trigger === "unknown" || trigger === "cold_start")) trigger = drop;
    // The user opened a server that is connected already. Nothing started or dropped.
    else if (trigger === "cold_start" && this.#loaded.has(record.serverHash)) trigger = "workspace_open";
    if (record.result === "online") {
      this.#drops.delete(record.serverHash);
      this.#loaded.add(record.serverHash);
    }
    return this.#append({ ...record, trigger });
  }

  #trigger(drop: ConnectionDrop): ConnectionTrigger {
    if (drop.hostRestarting) return "host_restart";
    if (this.#asleep || this.#now() - this.#wokeAt < WAKE_WINDOW_MS) return "foreground_return";
    return TRIGGERS[drop.reason] ?? "unknown";
  }
}
