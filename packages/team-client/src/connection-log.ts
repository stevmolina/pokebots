import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { safeReference } from "@pokebots/user-errors/reference";

/**
 * One connection attempt or drop, safe to store and share. It holds no server
 * id in plain text, no ticket, no address and no free error text: `errorCode`
 * is a fixed reference such as `signal/host_busy` or null.
 */
export type ConnectionClientKind = "desktop" | "web" | "mobile";
export type ConnectionTrigger =
  | "cold_start"
  | "foreground_return"
  | "network_change"
  | "host_restart"
  | "host_closed"
  | "signal_closed"
  | "ice_failed"
  | "read_timeout"
  | "app_update"
  | "manual_refresh"
  | "workspace_open"
  | "unknown";
export type ConnectionStage =
  | "ticket"
  | "signalOpen"
  | "iceConnected"
  | "compatibility"
  | "agents"
  | "reads"
  | "account"
  | "signal"
  | "ice"
  | "auth";
export type ConnectionIceCandidate = "host" | "srflx" | "relay" | "unknown";
export type ConnectionResult = "online" | "failed" | "interrupted";

export interface ConnectionLogRecord {
  at: string;
  client: ConnectionClientKind;
  serverHash: string;
  trigger: ConnectionTrigger;
  stagesMs: Partial<Record<ConnectionStage, number>>;
  durationMs: number;
  iceCandidate: ConnectionIceCandidate;
  result: ConnectionResult;
  attempt: number;
  errorCode: string | null;
  blocked: boolean;
  cached: boolean;
  /**
   * Eight hex characters from SHA-256 of the Signal connection id, the same function as the host
   * device-peer log. Absent when this attempt has no connection id: match the records on `at`.
   */
  peer?: string;
  /** The account service started a second session because the first was slow. */
  freshRetry?: boolean;
  /** That second session is the one this attempt used. */
  rescued?: boolean;
}

export const CONNECTION_TRIGGERS: readonly ConnectionTrigger[] = [
  "cold_start",
  "foreground_return",
  "network_change",
  "host_restart",
  "host_closed",
  "signal_closed",
  "ice_failed",
  "read_timeout",
  "app_update",
  "manual_refresh",
  "workspace_open",
  "unknown",
];
export const CONNECTION_STAGES: readonly ConnectionStage[] = [
  "ticket",
  "signalOpen",
  "iceConnected",
  "compatibility",
  "agents",
  "reads",
  "account",
  "signal",
  "ice",
  "auth",
];
export const CONNECTION_LOG_LIMIT = 200;

/** A short stable hash of a server id. It groups records of one server and never shows the id. */
export function hashServerId(serverId: string): string {
  let first = 0x811c9dc5;
  let second = 0x01000193;
  for (let index = 0; index < serverId.length; index += 1) {
    const code = serverId.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ (code + index), 0x85ebca6b) >>> 0;
  }
  return `${first.toString(16).padStart(8, "0")}${second.toString(16).padStart(8, "0")}`;
}

/**
 * Eight hex characters from SHA-256 of a connection id. The host device-peer log uses the same
 * slice of SHA-256, so both sides match when they hash the same id. The raw id never leaves here.
 */
export function shortConnectionId(connectionId: string): string {
  const digest = sha256(utf8ToBytes(connectionId));
  return Array.from(digest.subarray(0, 4), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isMs(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 3_600_000;
}

function clientKind(value: unknown): ConnectionClientKind | null {
  return value === "desktop" || value === "web" || value === "mobile" ? value : null;
}
function triggerKind(value: unknown): ConnectionTrigger {
  if (typeof value !== "string") return "unknown";
  return CONNECTION_TRIGGERS.find((trigger) => trigger === value) ?? "unknown";
}
function resultKind(value: unknown): ConnectionResult | null {
  return value === "online" || value === "failed" || value === "interrupted" ? value : null;
}
function iceKind(value: unknown): ConnectionIceCandidate {
  return value === "host" || value === "srflx" || value === "relay" ? value : "unknown";
}
function peerHash(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-f0-9]{8}$/.test(value) ? value : undefined;
}

/** Drop every field that is not in the record contract. Returns null when the core fields are wrong. */
export function sanitizeConnectionRecord(value: unknown): ConnectionLogRecord | null {
  if (!isDynamicRecord(value)) return null;
  const input = value;
  if (typeof input.at !== "string" || Number.isNaN(Date.parse(input.at))) return null;
  const client = clientKind(input.client);
  if (client === null) return null;
  if (typeof input.serverHash !== "string" || !/^[a-f0-9]{8,64}$/.test(input.serverHash)) return null;
  const trigger = triggerKind(input.trigger);
  const result = resultKind(input.result);
  if (result === null || !isMs(input.durationMs)) return null;
  const stagesMs: Partial<Record<ConnectionStage, number>> = {};
  if (isDynamicRecord(input.stagesMs)) {
    for (const stage of CONNECTION_STAGES) {
      const ms = input.stagesMs[stage];
      if (isMs(ms)) stagesMs[stage] = Math.round(ms);
    }
  }
  const peer = peerHash(input.peer);
  const freshRetry = input.freshRetry === true;
  return {
    at: input.at,
    client,
    serverHash: input.serverHash,
    trigger,
    stagesMs,
    durationMs: Math.round(input.durationMs),
    iceCandidate: iceKind(input.iceCandidate),
    result,
    attempt:
      typeof input.attempt === "number" && Number.isSafeInteger(input.attempt) && input.attempt >= 0
        ? Math.min(input.attempt, 999)
        : 0,
    errorCode: safeReference(input.errorCode),
    blocked: input.blocked === true,
    cached: input.cached === true,
    ...(peer ? { peer } : {}),
    ...(freshRetry ? { freshRetry: true, rescued: input.rescued === true } : {}),
  };
}

/** Map a safe error reference to a trigger. Unknown stays unknown. */
export function triggerFromErrorCode(
  errorCode: string | null,
): "signal_closed" | "ice_failed" | "read_timeout" | "unknown" {
  if (!errorCode) return "unknown";
  if (errorCode.includes("ice")) return "ice_failed";
  if (errorCode.includes("signal")) return "signal_closed";
  if (errorCode.includes("timeout")) return "read_timeout";
  return "unknown";
}

/** A bounded ring buffer. The newest records stay; old ones fall off. */
export function createConnectionLogBuffer(limit = CONNECTION_LOG_LIMIT) {
  const records: ConnectionLogRecord[] = [];
  return {
    push(record: ConnectionLogRecord): void {
      const clean = sanitizeConnectionRecord(record);
      if (!clean) return;
      records.push(clean);
      if (records.length > limit) records.splice(0, records.length - limit);
    },
    list(): ConnectionLogRecord[] {
      return [...records];
    },
    restore(values: readonly unknown[]): void {
      records.length = 0;
      for (const value of values) {
        const clean = sanitizeConnectionRecord(value);
        if (clean) records.push(clean);
      }
      if (records.length > limit) records.splice(0, records.length - limit);
    },
    clear(): void {
      records.length = 0;
    },
  };
}

export type ConnectionLogBuffer = ReturnType<typeof createConnectionLogBuffer>;

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
}

export interface ConnectionLogSummary {
  total: number;
  byTrigger: Record<string, number>;
  byResult: Record<string, number>;
  /** The fraction of known paths that use a relay. Null if no path was measured. */
  relayShare: number | null;
  blockedCount: number;
  cachedCount: number;
  freshRetryCount: number;
  rescuedCount: number;
  timeToUsableMs: { count: number; p50: number; p90: number };
  stages: Record<ConnectionStage, { count: number; p50: number; p90: number }>;
}

/** Pure summary: counts by trigger and result, p50/p90 per stage and time to usable, relay share. */
export function summarizeConnectionRecords(records: readonly ConnectionLogRecord[]): ConnectionLogSummary {
  const byTrigger: Record<string, number> = {};
  const byResult: Record<string, number> = {};
  for (const record of records) {
    byTrigger[record.trigger] = (byTrigger[record.trigger] ?? 0) + 1;
    byResult[record.result] = (byResult[record.result] ?? 0) + 1;
  }
  const usable = records.filter((r) => r.result === "online").map((r) => r.durationMs);
  const iceKnown = records.filter((r) => r.iceCandidate !== "unknown");
  const stageStats = (stage: ConnectionStage) => {
    const values = records.flatMap((r) => {
      const ms = r.stagesMs[stage];
      return ms === undefined ? [] : [ms];
    });
    return { count: values.length, p50: percentile(values, 0.5), p90: percentile(values, 0.9) };
  };
  const stages: ConnectionLogSummary["stages"] = {
    ticket: stageStats("ticket"),
    signalOpen: stageStats("signalOpen"),
    iceConnected: stageStats("iceConnected"),
    compatibility: stageStats("compatibility"),
    agents: stageStats("agents"),
    reads: stageStats("reads"),
    account: stageStats("account"),
    signal: stageStats("signal"),
    ice: stageStats("ice"),
    auth: stageStats("auth"),
  };
  return {
    total: records.length,
    byTrigger,
    byResult,
    relayShare: iceKnown.length ? iceKnown.filter((r) => r.iceCandidate === "relay").length / iceKnown.length : null,
    blockedCount: records.filter((r) => r.blocked).length,
    cachedCount: records.filter((r) => r.cached).length,
    freshRetryCount: records.filter((r) => r.freshRetry).length,
    rescuedCount: records.filter((r) => r.rescued).length,
    timeToUsableMs: { count: usable.length, p50: percentile(usable, 0.5), p90: percentile(usable, 0.9) },
    stages,
  };
}
