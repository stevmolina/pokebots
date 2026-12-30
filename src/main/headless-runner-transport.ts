// The wire half of the headless server runner: HTTPS to the home's
// session-runner-v2 routes, plus one poll that carries the home's calls.
// The call and out payload schema is the frozen v1 codec.
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { teamCapabilityHeaders } from "@pokebots/contracts/team-protocol/current";
import {
  type SessionRunnerCallEvent,
  sessionRunnerCallEvent,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import {
  isRunnerMachineKind,
  RUNNER_TOKEN_PREFIX,
  type RunnerMachineKind,
  type RunnerPairRequest,
  SESSION_RUNNER_V2_CAPABILITY,
  SESSION_RUNNER_V2_ROUTES,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { TEAM_APP_VERSION_HEADER, TEAM_PROTOCOL_VERSION_HEADER } from "@pokebots/contracts/team-protocol/v1";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { redactText } from "@pokebots/logging";
import { Effect } from "effect";
import { RemoteWorkflowError } from "./remote-service-effects";

const RUNNER_V2_CAPABILITY = SESSION_RUNNER_V2_CAPABILITY;
export const RUNNER_V2_ROUTES = SESSION_RUNNER_V2_ROUTES;

export type { RunnerPairRequest };
export { isRunnerMachineKind, RUNNER_TOKEN_PREFIX, type RunnerMachineKind };

export interface RunnerPairAnswer {
  token: string;
  runnerId: string;
}

/** The home refused, or answered what the runner cannot read. Never holds the token or the code. */
export class RunnerHomeError extends Error {
  readonly status: number | null;
  constructor(status: number | null, message: string) {
    super(message);
    this.status = status;
  }
}

/** True for the hosts that may stay on plain HTTP: this computer only, for development. */
export function isLoopbackHostname(hostname: string): boolean {
  const bracketed = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  const name = bracketed.toLowerCase().replace(/\.+$/, "");
  if (name === "localhost" || name === "::1") return true;
  const parts = name.split(".");
  return parts.length === 4 && parts[0] === "127" && parts.every((part) => /^\d{1,3}$/.test(part));
}

/**
 * Checks the home URL before any secret goes to it: HTTPS, except plain
 * HTTP to a loopback host for development. Never a redirect target, and
 * never a URL with a userinfo secret. Answers the normalized base.
 */
export function resolveHomeUrl(raw: string): string {
  const text = raw.trim();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("Give the home URL as an absolute http(s) URL.");
  }
  if (url.username || url.password) throw new Error("Put no credentials in the home URL.");
  if (url.protocol === "https:") return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  if (url.protocol === "http:" && isLoopbackHostname(url.hostname))
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  throw new Error("The home URL must be https, except http to this computer for development.");
}

function runnerHeaders(token: string | null, appVersion: string | null): Headers {
  const headers = new Headers();
  if (token !== null) headers.set("authorization", `Bearer ${token}`);
  headers.set("content-type", "application/json");
  headers.set(TEAM_PROTOCOL_VERSION_HEADER, String(TEAM_PROTOCOL_V10));
  for (const [key, value] of Object.entries(teamCapabilityHeaders(TEAM_PROTOCOL_V10, [RUNNER_V2_CAPABILITY])))
    headers.set(key, value);
  if (appVersion !== null) headers.set(TEAM_APP_VERSION_HEADER, appVersion);
  return headers;
}

/** The reason the home gave, redacted, or the status when it gave none. Never the token or the code. */
export function runnerFailureText(status: number, bodyText: string): string {
  let reason = `HTTP ${status}`;
  try {
    const body = bodyText ? JSON.parse(bodyText) : null;
    if (isDynamicRecord(body) && isString(body.error) && body.error.length > 0) reason = body.error;
  } catch {
    // The body is not JSON: the status stays the reason.
  }
  return redactText(reason).slice(0, 500);
}

export interface RunnerRequestOptions {
  timeoutMs?: number;
  appVersion?: string | null;
  signal?: AbortSignal | undefined;
}

async function readRunnerResponse(response: Response, path: string): Promise<DynamicRecord> {
  const text = response.ok ? await response.text() : await response.text().catch(() => "");
  if (response.ok) {
    if (!text) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new RunnerHomeError(response.status, `The home answered ${path} with text that is not JSON.`);
    }
    if (!isDynamicRecord(parsed))
      throw new RunnerHomeError(response.status, `The home answered ${path} with text that is not JSON.`);
    return parsed;
  }
  if (response.status === 401) throw new RunnerHomeError(401, "The home rejected the runner token.");
  if (response.status === 404)
    throw new RunnerHomeError(404, `The home does not serve ${path}: update the home first.`);
  throw new RunnerHomeError(response.status, `The home refused ${path}: ${runnerFailureText(response.status, text)}`);
}

/**
 * One JSON request to the home. Redirects are forbidden: a redirect would
 * carry the runner token to another origin. Throws `RunnerHomeError`.
 */
export async function postRunnerJson(
  homeUrl: string,
  token: string | null,
  path: string,
  body: DynamicRecord,
  options: RunnerRequestOptions = {},
): Promise<DynamicRecord> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(`${homeUrl}${path}`, {
        method: "POST",
        headers: runnerHeaders(token, options.appVersion ?? null),
        body: JSON.stringify(body),
        redirect: "error",
        signal: options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
      });
    } catch (error) {
      if (error instanceof RunnerHomeError) throw error;
      throw new Error(`The home does not answer at ${homeUrl}${path}.`);
    }
    return await readRunnerResponse(response, path);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Exchanges a one-time pairing code for the runner token. The code goes in
 * the body only, never in the URL, the output or an error. Throws
 * `RunnerHomeError`.
 */
export async function pairRunner(
  homeUrl: string,
  input: RunnerPairRequest,
  options: RunnerRequestOptions = {},
): Promise<RunnerPairAnswer> {
  let answer: DynamicRecord;
  try {
    answer = await postRunnerJson(
      homeUrl,
      // The pairing route is public: no token yet.
      null,
      RUNNER_V2_ROUTES.pair,
      { code: input.code, runnerId: input.runnerId, name: input.name, kind: input.kind },
      options,
    );
  } catch (error) {
    // The home answers 404 for a bad, expired or used code, the same as for an unknown path.
    if (error instanceof RunnerHomeError && error.status === 404)
      throw new RunnerHomeError(404, "The pairing code is invalid, expired or used.");
    throw error;
  }
  if (
    !isDynamicRecord(answer) ||
    !isString(answer.token) ||
    !answer.token.startsWith(RUNNER_TOKEN_PREFIX) ||
    !isString(answer.runnerId) ||
    answer.runnerId !== input.runnerId
  )
    throw new RunnerHomeError(200, "The home answered the pairing with an invalid token.");
  return { token: answer.token, runnerId: answer.runnerId };
}

export interface RunnerPollOptions extends RunnerRequestOptions {
  /** How long the home may hold the poll. Defaults to 40 s past its 25 s hold. */
  timeoutMs?: number;
}

/**
 * Holds one long poll for the home's calls. Answers the event strings of
 * the poll body; each one parses with `sessionRunnerCallEvent`. `update` is
 * the offer of a newer runner program, not checked yet. Throws `RunnerHomeError`.
 */
export async function pollRunnerOnce(
  homeUrl: string,
  token: string,
  options: RunnerPollOptions = {},
): Promise<{ events: string[]; update: unknown }> {
  const timeoutMs = options.timeoutMs ?? 40_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    try {
      response = await fetch(`${homeUrl}${RUNNER_V2_ROUTES.poll}`, {
        method: "POST",
        headers: runnerHeaders(token, options.appVersion ?? null),
        body: "{}",
        redirect: "error",
        signal: options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
      });
    } catch (error) {
      if (error instanceof RunnerHomeError) throw error;
      throw new Error(`The home does not answer at ${homeUrl}${RUNNER_V2_ROUTES.poll}.`);
    }
    const body = await readRunnerResponse(response, RUNNER_V2_ROUTES.poll);
    const events = body.events;
    if (!Array.isArray(events) || !events.every(isString))
      throw new RunnerHomeError(response.status, "The home answered the poll with invalid events.");
    return { events: events.filter(isString), update: body.update };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The runner program that the last poll offered. `bytes` is the size in that offer: a longer answer is
 * refused before it fills the memory. Throws `RunnerHomeError`.
 */
export async function downloadRunnerProgram(
  homeUrl: string,
  token: string,
  bytes: number,
  options: RunnerRequestOptions = {},
): Promise<Buffer> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 5 * 60_000);
  const response = await fetch(`${homeUrl}${RUNNER_V2_ROUTES.program}`, {
    method: "POST",
    headers: runnerHeaders(token, options.appVersion ?? null),
    body: "{}",
    redirect: "error",
    signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
  });
  if (!response.ok || !response.body)
    throw new RunnerHomeError(response.status, `The home gave no runner program: HTTP ${response.status}.`);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > bytes) throw new RunnerHomeError(response.status, "The runner program is larger than its offer.");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** Parses one polled event string, or null for one that is not a runner call. Throws when malformed. */
export function parseRunnerCall(raw: string): SessionRunnerCallEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new RunnerHomeError(200, "The home polled an event that is not JSON.");
  }
  return sessionRunnerCallEvent(value);
}

/** Runs a runner POST as the `send` of `SessionRunnerClient`. */
export function runnerSendEffect(
  homeUrl: string,
  token: string,
  path: string,
  body: DynamicRecord,
  options: RunnerRequestOptions = {},
): Effect.Effect<DynamicRecord, RemoteWorkflowError> {
  return Effect.tryPromise({
    try: (signal) =>
      postRunnerJson(homeUrl, token, path, body, {
        ...options,
        signal: options.signal ? AbortSignal.any([signal, options.signal]) : signal,
      }),
    catch: (cause) => new RemoteWorkflowError({ cause }),
  });
}
