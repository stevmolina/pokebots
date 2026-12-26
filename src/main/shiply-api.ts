// The HTTP transport to Shiply. One fixed origin, no redirects, bounded answers. It never logs a
// request or an answer: a link answer holds tokens. The callers decide what each status means.

import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { decodeShiplyIncludedUsage } from "@pokebots/contracts/team-protocol/shiply-v1";
import { sourceText } from "@pokebots/i18n/source";
import { Effect, Schema } from "effect";
import { readLimitedBody } from "../backend/limited-body";

export const SHIPLY_ORIGIN = "https://devices.mcpbox.dev";
export const SHIPLY_MAX_JSON_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;

export class ShiplyFailed extends Schema.TaggedError<ShiplyFailed>()("ShiplyFailed", {
  message: Schema.String,
  /** The error code of Shiply, or `NETWORK`, or a code of this app. */
  code: Schema.String,
  /** The HTTP status of Shiply, 0 when there was no answer. */
  status: Schema.Number,
  usage: Schema.optionalKey(
    Schema.Struct({
      remainingCents: Schema.Number,
      remainingStarts: Schema.Number,
      resetAt: Schema.Number,
      dailyResetAt: Schema.Number,
      maxMinutes: Schema.Number,
    }),
  ),
}) {}

export function shiplyFailure(code: string, message: string, status = 0): ShiplyFailed {
  return new ShiplyFailed({ code, message, status });
}

/** The answer of Shiply did not come. The link stays; try again later. */
function offlineFailure(status = 0): ShiplyFailed {
  return shiplyFailure("NETWORK", sourceText("error.shiply.offline"), status);
}

/** True for a failure that says nothing about the link: no answer, or a fault of the server. */
export function isTransient(failure: ShiplyFailed): boolean {
  return failure.code === "NETWORK" || failure.status >= 500 || failure.status === 429;
}

/** `OPENBOT_SHIPLY_URL` is for development: https, or http on this computer only. */
function shiplyOrigin(override: string | undefined): string {
  if (!override) return SHIPLY_ORIGIN;
  const url = new URL(override);
  const loopback = url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (url.protocol !== "https:" && !loopback) throw new Error("The Shiply URL must use HTTPS.");
  return url.origin;
}

export type ShiplyFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface ShiplyRequestOptions {
  method: "GET" | "POST";
  path: string;
  token?: string;
  json?: unknown;
  body?: { type: string; bytes: Uint8Array<ArrayBuffer> };
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface ShiplyResponse {
  status: number;
  headers: Headers;
  bytes: Buffer;
}

export class ShiplyApi {
  readonly origin: string;
  readonly #fetch: ShiplyFetch;

  constructor(options: { origin?: string | undefined; fetch?: ShiplyFetch | undefined } = {}) {
    this.origin = shiplyOrigin(options.origin);
    this.#fetch = options.fetch ?? fetch;
  }

  /** The raw answer of any status. Fails only when there is no whole answer. */
  async send(options: ShiplyRequestOptions): Promise<ShiplyResponse> {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    try {
      const response = await this.#open(options, signal);
      const bytes = await Effect.runPromise(
        readLimitedBody(response, options.maxBytes ?? SHIPLY_MAX_JSON_BYTES, () => offlineFailure(response.status)),
      );
      return { status: response.status, headers: response.headers, bytes };
    } catch (error) {
      throw error instanceof ShiplyFailed ? error : offlineFailure();
    }
  }

  /** The open response, for an event stream. The caller cancels it. */
  async stream(options: ShiplyRequestOptions & { signal: AbortSignal }): Promise<Response> {
    try {
      return await this.#open(options, options.signal);
    } catch {
      throw offlineFailure();
    }
  }

  #open(options: ShiplyRequestOptions, signal: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = { ...options.headers };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    const body = options.body?.bytes ?? (options.json === undefined ? undefined : JSON.stringify(options.json));
    if (options.body) headers["content-type"] = options.body.type;
    else if (options.json !== undefined) headers["content-type"] = "application/json";
    return this.#fetch(`${this.origin}${options.path}`, {
      method: options.method,
      headers,
      redirect: "error",
      signal,
      ...(body === undefined ? {} : { body }),
    });
  }
}

export function parseJson(response: ShiplyResponse): DynamicRecord {
  try {
    const value = JSON.parse(response.bytes.toString("utf8"));
    if (isDynamicRecord(value)) return value;
  } catch {
    // Not JSON: the same as an answer that says nothing.
  }
  return {};
}

const includedMessages = {
  INCLUDED_ACCOUNT_AGE: "error.shiply.includedAccountAge",
  INCLUDED_BUSY: "error.shiply.includedBusy",
  INCLUDED_DISABLED: "error.shiply.includedDisabled",
  INCLUDED_DURATION: "error.shiply.includedDuration",
  INCLUDED_QUOTA: "error.shiply.includedQuota",
  INCLUDED_RATE: "error.shiply.includedRate",
  INCLUDED_UNAVAILABLE: "error.shiply.includedUnavailable",
  INCLUDED_UNSUPPORTED: "error.shiply.includedUnsupported",
} as const;

export function includedShiplyFailure(code: string, status = 0): ShiplyFailed | undefined {
  for (const [known, key] of Object.entries(includedMessages)) {
    if (known === code) return shiplyFailure(known, sourceText(key), status);
  }
  return undefined;
}

/** The failure that an answer with status 400 or more names. */
export function responseFailure(response: ShiplyResponse): ShiplyFailed {
  const body = parseJson(response);
  const error = body.error;
  const code =
    typeof error === "string"
      ? error
      : isDynamicRecord(error) && typeof error.code === "string"
        ? error.code
        : typeof body.code === "string"
          ? body.code
          : "HTTP_ERROR";
  const included = includedShiplyFailure(code, response.status);
  if (included) {
    if (body.usage !== undefined) {
      try {
        return new ShiplyFailed({
          message: included.message,
          code,
          status: response.status,
          usage: decodeShiplyIncludedUsage(body.usage),
        });
      } catch {
        // Preserve the original refusal even if an old server sent an invalid balance.
      }
    }
    return included;
  }
  if (response.status >= 500 || response.status === 429) return offlineFailure(response.status);
  const safe = /^[A-Za-z0-9_]{1,64}$/u.test(code) ? code : "HTTP_ERROR";
  return shiplyFailure(safe, sourceText("error.shiply.refused", { code: safe }), response.status);
}
