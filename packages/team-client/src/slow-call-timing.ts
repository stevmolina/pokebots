import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";

/** Default threshold (ms) at which an RPC call is logged as slow. */
export const DEFAULT_SLOW_RPC_MS = 500;
/** Default threshold (ms) at which a UI interaction is logged as slow. */
export const DEFAULT_SLOW_UI_MS = 400;
/** Default request or response payload size (bytes) that triggers a large-payload warning (256 KiB). */
export const DEFAULT_LARGE_PAYLOAD_BYTES = 262_144;

/** Standard HTTP Server-Timing response header carrying host handler duration. */
export const SERVER_TIMING_HEADER = "server-timing";
/** Backwards-compatible numeric response header carrying host handler duration in milliseconds. */
export const HANDLER_MS_HEADER = "x-pokebots-handler-ms";

export type SlowRpcTransport = "webrtc" | "http" | "local";
export type SlowRpcReason = "failed" | "slow" | "large-payload" | "slow-and-large";

export interface SlowRpcTimingInput {
  method: string;
  path: string;
  transport: SlowRpcTransport;
  totalMs: number;
  serverMs: number | null;
  reqBytes: number;
  resBytes: number;
  status: number | null;
  ok: boolean;
  bufferedBytes?: number | null | undefined;
  compressedBytes?: number | null | undefined;
  stages?: RpcStages;
  thresholdMs?: number | undefined;
  largePayloadBytes?: number | undefined;
}

export interface SlowRpcReport {
  kind: "slow-rpc";
  reason: SlowRpcReason;
  method: string;
  route: string;
  transport: SlowRpcTransport;
  status: number | null;
  ok: boolean;
  totalMs: number;
  serverMs: number | null;
  wireMs: number | null;
  reqBytes: number;
  resBytes: number;
  bufferedBytes: number | null;
  compressedBytes: number | null;
  stages?: RpcStages;
}

export interface ServerSlowRpcInput {
  method: string;
  path: string;
  transport: SlowRpcTransport;
  handlerMs: number;
  reqBytes: number;
  resBytes: number;
  status: number | null;
  ok: boolean;
  wireBytes?: number | null | undefined;
  thresholdMs?: number | undefined;
  largePayloadBytes?: number | undefined;
}

export interface ServerSlowRpcReport {
  kind: "slow-rpc";
  reason: SlowRpcReason;
  method: string;
  route: string;
  transport: SlowRpcTransport;
  status: number | null;
  ok: boolean;
  handlerMs: number;
  reqBytes: number;
  resBytes: number;
  wireBytes: number | null;
}

export interface SlowUiActionInput {
  action: string;
  totalMs: number;
  dataMs?: number | null | undefined;
  paintMs?: number | null | undefined;
  stagesMs?: Record<string, number> | undefined;
  thresholdMs?: number | undefined;
  alwaysEmit?: boolean | undefined;
}

export interface SlowUiActionReport {
  kind: "slow-ui";
  action: string;
  totalMs: number;
  dataMs: number | null;
  paintMs: number | null;
  stagesMs: Record<string, number>;
}

export type TimingLogRecord = { [key: string]: string | number | boolean | null | { [key: string]: number } };

export interface TimingHeaderGetter {
  get(name: string): string | null;
}

export type TimingHeaderMap = { [key: string]: string | number | boolean | null | undefined };
export type TimingHeaderSource = TimingHeaderGetter | DynamicRecord | TimingHeaderMap;

export interface NextPaintOptions {
  hidden?: boolean | undefined;
  schedule?: ((callback: () => void) => void) | undefined;
}

// Log only known API vocabulary. Short lowercase names can also be private identifiers.
const ROUTE_WORDS = new Set([
  "v1",
  "v2",
  "agents",
  "agent",
  "messages",
  "conversation",
  "conversation-page",
  "compatibility",
  "agent-tasks",
  "summary",
  "list",
  "agent-thread-requests",
  "agent-thread-runtime",
  "agent-thread-account",
  "agent-thread-reads",
  "agent-threads",
  "agent-workers",
  "conversation-reads",
  "channels",
  "invites",
  "accept",
  "files",
  "threads",
  "tasks",
  "unread",
  "models",
  "members",
  "status",
  "workspace",
  "layout",
  "sections",
  "server",
  "team",
  "history",
  "avatar",
  "pictures",
  "routines",
  "approvals",
  "settings",
  "prompt-cache-ttl",
  "search",
  "events",
  "session-runner",
  "runner",
  "state",
  "poll",
  "outbox",
]);
const SAFE_STAGE_KEY = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
const SCHEME_PREFIX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const SERVER_TIMING_APP_DUR = /\bapp\s*;\s*dur\s*=\s*([0-9]+(?:\.[0-9]+)?)/i;
const SERVER_TIMING_ANY_DUR = /\bdur\s*=\s*([0-9]+(?:\.[0-9]+)?)/i;
const TEXT_ENCODER = new TextEncoder();

function readEnvValue(name: string, envOverride?: Record<string, string | undefined> | null): string | undefined {
  if (envOverride) {
    const direct = envOverride[name];
    return typeof direct === "string" ? direct : undefined;
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "process");
  const proc = descriptor && isDynamicRecord(descriptor.value) ? descriptor.value : null;
  const env = proc && isDynamicRecord(proc.env) ? proc.env : null;
  const value = env?.[name];
  return typeof value === "string" ? value : undefined;
}

function resolveThresholdMs(
  envName: string,
  fallback: number,
  envOverride?: Record<string, string | undefined> | null,
): number {
  const raw = readEnvValue(envName, envOverride)?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.round(parsed) : fallback;
}

/** Resolves the slow-RPC threshold (ms), honoring `POKEBOTS_SLOW_RPC_MS` when set on Node/server. */
export function resolveSlowRpcThresholdMs(env?: Record<string, string | undefined> | null): number {
  return resolveThresholdMs("POKEBOTS_SLOW_RPC_MS", DEFAULT_SLOW_RPC_MS, env);
}

/** Resolves the slow-UI click-to-paint threshold (ms), honoring `POKEBOTS_SLOW_UI_MS` when set. */
export function resolveSlowUiThresholdMs(env?: Record<string, string | undefined> | null): number {
  return resolveThresholdMs("POKEBOTS_SLOW_UI_MS", DEFAULT_SLOW_UI_MS, env);
}

/** Resolves the large-payload warning threshold (bytes), honoring `POKEBOTS_LARGE_PAYLOAD_BYTES` when set. */
export function resolveLargePayloadBytes(env?: Record<string, string | undefined> | null): number {
  return resolveThresholdMs("POKEBOTS_LARGE_PAYLOAD_BYTES", DEFAULT_LARGE_PAYLOAD_BYTES, env);
}

/** Rounds a duration in milliseconds to 1 decimal place and clamps negative clock skew to 0. */
export function roundTimingMs(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.round(ms * 10) / 10;
}

/** Measures UTF-8 byte length using standard Web APIs so it works in Node, browsers, and mobile. */
export function utf8ByteLength(text: string): number {
  return text.length === 0 ? 0 : TEXT_ENCODER.encode(text).byteLength;
}

/**
 * Strips origins, credentials, fragments, query strings, and dynamic/token path segments so logs
 * record only stable route patterns such as `/v1/agents/:id/conversation`.
 */
export function sanitizeTimingRoute(pathOrUrl: string): string {
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return "/";
  let pathOnly = trimmed;
  if (SCHEME_PREFIX.test(trimmed)) {
    try {
      pathOnly = new URL(trimmed).pathname;
    } catch {
      const schemeEnd = trimmed.indexOf("://");
      const slashAfterHost = trimmed.indexOf("/", schemeEnd + 3);
      pathOnly = slashAfterHost === -1 ? "/" : trimmed.slice(slashAfterHost);
    }
  }
  const hashAt = pathOnly.indexOf("#");
  if (hashAt !== -1) pathOnly = pathOnly.slice(0, hashAt);
  const queryAt = pathOnly.indexOf("?");
  if (queryAt !== -1) pathOnly = pathOnly.slice(0, queryAt);
  const normalized = pathOnly.startsWith("/") ? pathOnly : `/${pathOnly}`;
  return normalized
    .split("/")
    .map((segment) => {
      if (segment === "") return "";
      return ROUTE_WORDS.has(segment) ? segment : ":id";
    })
    .join("/");
}

/** Formats a `Server-Timing` header value for host RPC response headers. */
export function formatServerTimingHeader(handlerMs: number): string {
  return `app;dur=${roundTimingMs(handlerMs)}`;
}

/** Formats the numeric `x-pokebots-handler-ms` header value. */
export function formatHandlerMsHeader(handlerMs: number): string {
  return String(roundTimingMs(handlerMs));
}

/** Builds a backwards-compatible response header map containing host handler timing. */
export function buildTimingResponseHeaders(handlerMs: number): {
  "server-timing": string;
  "x-pokebots-handler-ms": string;
} {
  return {
    "server-timing": formatServerTimingHeader(handlerMs),
    "x-pokebots-handler-ms": formatHandlerMsHeader(handlerMs),
  };
}

function readHeaderValue(
  source: TimingHeaderGetter | Record<string, string | number | boolean | null>,
  name: string,
): string | null {
  if ("get" in source && typeof source.get === "function") {
    const value = source.get(name);
    return typeof value === "string" ? value : null;
  }
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(source)) {
    if (key.toLowerCase() !== lower) continue;
    if (isString(value)) return value;
    if (isNumber(value)) return String(value);
  }
  return null;
}

/**
 * Extracts host handler duration (ms) from `x-pokebots-handler-ms` or `server-timing` headers.
 * Returns `null` when absent or invalid so older servers stay 100% compatible.
 */
export function parseServerTimingMs(headers: TimingHeaderSource | null | undefined): number | null {
  if (!headers) return null;
  let rawHandler: string | null = null;
  let rawServerTiming: string | null = null;
  if ("get" in headers && typeof headers.get === "function") {
    const getHeader = headers.get;
    const handlerValue = getHeader.call(headers, HANDLER_MS_HEADER);
    const serverTimingValue = getHeader.call(headers, SERVER_TIMING_HEADER);
    rawHandler = typeof handlerValue === "string" ? handlerValue : null;
    rawServerTiming = typeof serverTimingValue === "string" ? serverTimingValue : null;
  } else {
    const normalized: Record<string, string | number | boolean | null> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (isString(value) || isNumber(value) || typeof value === "boolean" || value === null) {
        normalized[key] = value;
      }
    }
    rawHandler = readHeaderValue(normalized, HANDLER_MS_HEADER);
    rawServerTiming = readHeaderValue(normalized, SERVER_TIMING_HEADER);
  }
  if (rawHandler !== null) {
    const numeric = Number(rawHandler.trim());
    if (Number.isFinite(numeric) && numeric >= 0) return roundTimingMs(numeric);
  }
  if (rawServerTiming !== null) {
    const match = SERVER_TIMING_APP_DUR.exec(rawServerTiming) ?? SERVER_TIMING_ANY_DUR.exec(rawServerTiming);
    if (match?.[1]) {
      const numeric = Number(match[1]);
      if (Number.isFinite(numeric) && numeric >= 0) return roundTimingMs(numeric);
    }
  }
  return null;
}

function classifyReason(
  durationMs: number,
  reqBytes: number,
  resBytes: number,
  thresholdMs: number,
  largePayloadBytes: number,
): SlowRpcReason | null {
  const isSlow = durationMs >= thresholdMs;
  const isLarge = reqBytes >= largePayloadBytes || resBytes >= largePayloadBytes;
  if (!isSlow && !isLarge) return null;
  return isSlow && isLarge ? "slow-and-large" : isSlow ? "slow" : "large-payload";
}

function clampBytes(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.round(value);
}

/**
 * Evaluates a completed client RPC call against duration and payload thresholds.
 * Returns `null` when both duration and payload sizes are within normal bounds.
 */
export function evaluateSlowRpc(input: SlowRpcTimingInput): SlowRpcReport | null {
  const thresholdMs = input.thresholdMs ?? resolveSlowRpcThresholdMs();
  const largePayloadBytes = input.largePayloadBytes ?? resolveLargePayloadBytes();
  const totalMs = roundTimingMs(input.totalMs);
  const reqBytes = clampBytes(input.reqBytes);
  const resBytes = clampBytes(input.resBytes);
  const reason =
    classifyReason(totalMs, reqBytes, resBytes, thresholdMs, largePayloadBytes) ??
    (input.stages && !input.ok ? "failed" : null);
  if (!reason) return null;
  const serverMs =
    typeof input.serverMs === "number" && Number.isFinite(input.serverMs) && input.serverMs >= 0
      ? roundTimingMs(input.serverMs)
      : null;
  const exchangeMs = input.stages?.exchangeMs ?? totalMs;
  const wireMs = serverMs !== null ? roundTimingMs(exchangeMs - serverMs) : null;
  return {
    kind: "slow-rpc",
    ...(input.stages ? { stages: input.stages } : {}),
    reason,
    method: input.method.trim().toUpperCase() || "GET",
    route: sanitizeTimingRoute(input.path),
    transport: input.transport,
    status: input.status,
    ok: input.ok,
    totalMs,
    serverMs,
    wireMs,
    reqBytes,
    resBytes,
    bufferedBytes:
      typeof input.bufferedBytes === "number" && Number.isFinite(input.bufferedBytes) && input.bufferedBytes >= 0
        ? Math.round(input.bufferedBytes)
        : null,
    compressedBytes:
      typeof input.compressedBytes === "number" && Number.isFinite(input.compressedBytes) && input.compressedBytes >= 0
        ? Math.round(input.compressedBytes)
        : null,
  };
}

interface RpcStages {
  lane: "rpc" | "rpc-bulk" | "none";
  prepareMs: number;
  exchangeMs: number;
  finishMs: number;
  inFlight: number;
  attempts: number;
  reusedPage: boolean;
}

/** One operation, including connection and protocol waits, retries, and decoding after arrival. */
export class WebRtcCallTiming {
  readonly #start: number;
  #sent: number | null = null;
  #arrived: number | null = null;
  #lane: RpcStages["lane"] = "none";
  #attempts = 0;
  #inFlight = 0;
  #reqBytes = 0;
  #resBytes = 0;
  #serverMs: number | null = null;
  #status: number | null = null;
  #reusedPage = false;

  constructor(start = performance.now()) {
    this.#start = start;
  }

  send(lane: "rpc" | "rpc-bulk", bytes: number, inFlight: number): void {
    this.#sent ??= performance.now();
    this.#arrived = null;
    this.#status = null;
    this.#serverMs = null;
    this.#reusedPage = false;
    this.#lane = lane;
    this.#attempts++;
    this.#reqBytes += bytes;
    this.#inFlight = Math.max(this.#inFlight, inFlight);
  }

  arrived(at: number, bytes: number, serverMs: number | null, status: number | null, reusedPage: boolean): void {
    this.#arrived = at;
    this.#resBytes += bytes;
    this.#serverMs = serverMs;
    this.#status = status;
    this.#reusedPage = reusedPage;
  }

  finish(method: string, path: string, success: boolean, bufferedBytes?: number): SlowRpcTimingInput {
    const now = performance.now();
    const sent = this.#sent ?? now;
    const arrived = this.#arrived ?? now;
    return {
      method,
      path,
      transport: "webrtc",
      totalMs: now - this.#start,
      reqBytes: this.#reqBytes,
      resBytes: this.#resBytes,
      status: this.#status,
      ok: success && this.#status !== null && this.#status < 400,
      serverMs: this.#serverMs,
      bufferedBytes,
      stages: {
        lane: this.#lane,
        prepareMs: roundTimingMs(sent - this.#start),
        exchangeMs: roundTimingMs(arrived - sent),
        finishMs: roundTimingMs(now - arrived),
        inFlight: this.#inFlight,
        attempts: this.#attempts,
        reusedPage: this.#reusedPage,
      },
    };
  }
}

// Groups fast calls too. One fixed-size sample per connection, with no routes, addresses or identifiers.
export class RpcSample {
  readonly #times: number[] = [];
  #startedAt = 0;
  #requestBytes = 0;
  #responseBytes = 0;
  #failed = 0;
  #peak = 0;
  #reused = 0;

  record(call: SlowRpcTimingInput) {
    const now = performance.now();
    if (!this.#times.length) this.#startedAt = now - call.totalMs;
    this.#startedAt = Math.min(this.#startedAt, now - call.totalMs);
    this.#times.push(call.totalMs);
    this.#requestBytes += call.reqBytes;
    this.#responseBytes += call.resBytes;
    if (!call.ok) this.#failed++;
    this.#peak = Math.max(this.#peak, call.stages?.inFlight ?? 0);
    if (call.stages?.reusedPage) this.#reused++;
    if (this.#times.length < 20) return null;
    this.#times.sort((a, b) => a - b);
    const result = {
      calls: this.#times.length,
      spanMs: roundTimingMs(now - this.#startedAt),
      p50Ms: roundTimingMs(this.#times[9] ?? 0),
      p95Ms: roundTimingMs(this.#times[18] ?? 0),
      reqBytes: this.#requestBytes,
      resBytes: this.#responseBytes,
      failed: this.#failed,
      peakInFlight: this.#peak,
      reusedPages: this.#reused,
    };
    this.#times.length = 0;
    this.#requestBytes = this.#responseBytes = this.#failed = this.#peak = this.#reused = 0;
    return result;
  }
}

/**
 * Evaluates a completed server-side RPC handler against duration and payload thresholds.
 * Returns `null` when both duration and payload sizes are within normal bounds.
 */
export function evaluateServerSlowRpc(input: ServerSlowRpcInput): ServerSlowRpcReport | null {
  const thresholdMs = input.thresholdMs ?? resolveSlowRpcThresholdMs();
  const largePayloadBytes = input.largePayloadBytes ?? resolveLargePayloadBytes();
  const handlerMs = roundTimingMs(input.handlerMs);
  const reqBytes = clampBytes(input.reqBytes);
  const resBytes = clampBytes(input.resBytes);
  const reason = classifyReason(handlerMs, reqBytes, resBytes, thresholdMs, largePayloadBytes);
  if (!reason) return null;
  return {
    kind: "slow-rpc",
    reason,
    method: input.method.trim().toUpperCase() || "GET",
    route: sanitizeTimingRoute(input.path),
    transport: input.transport,
    status: input.status,
    ok: input.ok,
    handlerMs,
    reqBytes,
    resBytes,
    wireBytes:
      typeof input.wireBytes === "number" && Number.isFinite(input.wireBytes) && input.wireBytes >= 0
        ? Math.round(input.wireBytes)
        : null,
  };
}

/**
 * Evaluates a renderer UI action (workspace load, agent open, thread switch) against the UI
 * click-to-paint threshold. Returns `null` for fast actions unless `alwaysEmit` is set.
 */
export function evaluateSlowUiAction(input: SlowUiActionInput): SlowUiActionReport | null {
  const thresholdMs = input.thresholdMs ?? resolveSlowUiThresholdMs();
  const totalMs = roundTimingMs(input.totalMs);
  if (!input.alwaysEmit && totalMs < thresholdMs) return null;
  const stagesMs: Record<string, number> = {};
  if (input.stagesMs) {
    for (const [key, value] of Object.entries(input.stagesMs)) {
      if (SAFE_STAGE_KEY.test(key) && Number.isFinite(value) && value >= 0) {
        stagesMs[key] = roundTimingMs(value);
      }
    }
  }
  return {
    kind: "slow-ui",
    action: SAFE_STAGE_KEY.test(input.action) ? input.action : "ui-action",
    totalMs,
    dataMs:
      typeof input.dataMs === "number" && Number.isFinite(input.dataMs) && input.dataMs >= 0
        ? roundTimingMs(input.dataMs)
        : null,
    paintMs:
      typeof input.paintMs === "number" && Number.isFinite(input.paintMs) && input.paintMs >= 0
        ? roundTimingMs(input.paintMs)
        : null,
    stagesMs,
  };
}

/** Formats a client slow-RPC report into a single secret-safe diagnostic line. */
export function formatSlowRpcSummary(report: SlowRpcReport): string {
  const parts = [
    `${report.method} ${report.route}`,
    `transport=${report.transport}`,
    `reason=${report.reason}`,
    `status=${report.status ?? "none"}`,
    `ok=${String(report.ok)}`,
    `totalMs=${report.totalMs}`,
    ...(report.serverMs !== null ? [`serverMs=${report.serverMs}`] : []),
    ...(report.wireMs !== null ? [`wireMs=${report.wireMs}`] : []),
    `reqBytes=${report.reqBytes}`,
    `resBytes=${report.resBytes}`,
    ...(report.bufferedBytes !== null ? [`bufferedBytes=${report.bufferedBytes}`] : []),
    ...Object.entries(report.stages ?? {}).map(([key, value]) => `${key}=${value}`),
    ...(report.compressedBytes !== null ? [`compressedBytes=${report.compressedBytes}`] : []),
  ];
  return parts.join(" ");
}

/** Formats a server slow-RPC report into a single secret-safe diagnostic line. */
export function formatServerSlowRpcSummary(report: ServerSlowRpcReport): string {
  const parts = [
    `${report.method} ${report.route}`,
    `transport=${report.transport}`,
    `reason=${report.reason}`,
    `status=${report.status ?? "none"}`,
    `ok=${String(report.ok)}`,
    `handlerMs=${report.handlerMs}`,
    `reqBytes=${report.reqBytes}`,
    `resBytes=${report.resBytes}`,
    ...(report.wireBytes !== null ? [`wireBytes=${report.wireBytes}`] : []),
  ];
  return parts.join(" ");
}

/** Formats a UI action timing report into a single secret-safe diagnostic line. */
export function formatSlowUiSummary(report: SlowUiActionReport): string {
  const parts = [
    `action=${report.action}`,
    `totalMs=${report.totalMs}`,
    ...(report.dataMs !== null ? [`dataMs=${report.dataMs}`] : []),
    ...(report.paintMs !== null ? [`paintMs=${report.paintMs}`] : []),
    ...Object.entries(report.stagesMs).map(([key, value]) => `${key}=${value}`),
  ];
  return parts.join(" ");
}

/** Converts a client slow-RPC report into a flat JSON-safe structured log object. */
export function toSlowRpcLogData(report: SlowRpcReport): TimingLogRecord {
  return {
    kind: report.kind,
    reason: report.reason,
    method: report.method,
    route: report.route,
    transport: report.transport,
    status: report.status,
    ok: report.ok,
    totalMs: report.totalMs,
    serverMs: report.serverMs,
    wireMs: report.wireMs,
    reqBytes: report.reqBytes,
    resBytes: report.resBytes,
    ...(report.bufferedBytes !== null ? { bufferedBytes: report.bufferedBytes } : {}),
    ...report.stages,
    ...(report.compressedBytes !== null ? { compressedBytes: report.compressedBytes } : {}),
  };
}

/** Converts a server slow-RPC report into a flat JSON-safe structured log object. */
export function toServerSlowRpcLogData(report: ServerSlowRpcReport): TimingLogRecord {
  return {
    kind: report.kind,
    reason: report.reason,
    method: report.method,
    route: report.route,
    transport: report.transport,
    status: report.status,
    ok: report.ok,
    handlerMs: report.handlerMs,
    reqBytes: report.reqBytes,
    resBytes: report.resBytes,
    ...(report.wireBytes !== null ? { wireBytes: report.wireBytes } : {}),
  };
}

/** Converts a slow UI report into a flat JSON-safe structured log object. */
export function toSlowUiLogData(report: SlowUiActionReport): TimingLogRecord {
  return {
    kind: report.kind,
    action: report.action,
    totalMs: report.totalMs,
    dataMs: report.dataMs,
    paintMs: report.paintMs,
    ...(Object.keys(report.stagesMs).length > 0 ? { stagesMs: report.stagesMs } : {}),
  };
}

function isVisibilityHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function defaultScheduleFrame(callback: () => void): void {
  if (typeof globalThis.requestAnimationFrame === "function") {
    globalThis.requestAnimationFrame(() => callback());
    return;
  }
  setTimeout(callback, 0);
}

/**
 * Waits until the next animation frame (or resolves immediately when the page is hidden) and returns
 * the elapsed milliseconds between the frame request and paint callback.
 */
export function waitForNextPaint(options?: NextPaintOptions): Promise<number> {
  const hidden = options?.hidden ?? isVisibilityHidden();
  if (hidden) return Promise.resolve(0);
  if (!options?.schedule && typeof globalThis.requestAnimationFrame !== "function") return Promise.resolve(0);
  const paintStart = performance.now();
  const schedule = options?.schedule ?? defaultScheduleFrame;
  return new Promise<number>((resolve) => {
    schedule(() => {
      resolve(roundTimingMs(performance.now() - paintStart));
    });
  });
}
