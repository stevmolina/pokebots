/**
 * The optional part of the runner protocol for the proxy front: the runner listens on the loopback
 * port of an app proxy, checks the bearer and passes each request to the app over the socket, so the
 * port stays while the app restarts.
 *
 * The app opens a front with a `request` command for `RUNNER_FRONT_SESSION`. A runner without fronts
 * answers `unknown-session`, and the app then listens itself. The runner sends the messages below only
 * for a front that an app opened, and the app sends the `front/...` messages only to such a runner.
 */
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "./runtime-values";

export const RUNNER_FRONT_SESSION = "pokebots:front";

export const RUNNER_FRONTS = ["mcp-oauth", "github"] as const;
export type RunnerFrontName = (typeof RUNNER_FRONTS)[number];

/**
 * `front/open`: opens the front, or takes over the one that an earlier app left. `secret` is the
 * secret of the loopback bearers, never a token of a remote server. The result is `{ port }`: `port`
 * when it was free, and another one when it was not.
 */
export interface RunnerFrontOpen {
  front: RunnerFrontName;
  port: number | null;
  secret: string;
}

export type RunnerFrontHeaders = Record<string, string | string[]>;

export type RunnerFrontHostMessage =
  | { type: "front/head"; id: string; status: number; headers: RunnerFrontHeaders }
  /** `data` is base64. */
  | { type: "front/chunk"; id: string; data: string }
  | { type: "front/end"; id: string }
  /** The app could not finish the answer. */
  | { type: "front/fail"; id: string };

export type RunnerFrontBrokerMessage =
  /** `body` is base64. */
  | {
      type: "front/request";
      front: RunnerFrontName;
      id: string;
      method: string;
      path: string;
      headers: RunnerFrontHeaders;
      body: string;
    }
  /** The client closed its connection. */
  | { type: "front/abort"; id: string };

export function isRunnerFrontName(value: unknown): value is RunnerFrontName {
  return RUNNER_FRONTS.some((name) => name === value);
}

export function decodeRunnerFrontOpen(value: unknown): RunnerFrontOpen | null {
  if (!isDynamicRecord(value)) return null;
  const { front, port, secret } = value;
  if (!isRunnerFrontName(front) || !isString(secret) || secret === "") return null;
  if (port !== null && !(isNumber(port) && Number.isInteger(port) && port > 0 && port < 65_536)) return null;
  return { front, port, secret };
}

export function decodeRunnerFrontHeaders(value: unknown): RunnerFrontHeaders {
  const headers: RunnerFrontHeaders = {};
  for (const [name, entry] of Object.entries(isDynamicRecord(value) ? value : {})) {
    if (isString(entry)) headers[name] = entry;
    else if (Array.isArray(entry)) headers[name] = entry.filter(isString);
  }
  return headers;
}

export function isRunnerFrontHostType(type: unknown): type is RunnerFrontHostMessage["type"] {
  return type === "front/head" || type === "front/chunk" || type === "front/end" || type === "front/fail";
}

export function decodeRunnerFrontHostMessage(value: DynamicRecord): RunnerFrontHostMessage | null {
  const { type, id } = value;
  if (!isString(id)) return null;
  if (type === "front/end" || type === "front/fail") return { type, id };
  if (type === "front/chunk") return isString(value.data) ? { type, id, data: value.data } : null;
  if (type !== "front/head" || !isNumber(value.status)) return null;
  return { type, id, status: value.status, headers: decodeRunnerFrontHeaders(value.headers) };
}
