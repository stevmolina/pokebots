// Optional host-runners-v1 wire contract.
//
// What it grants: an owner or admin of a server sees the headless runners that are paired with it, and
// can tell one to take the runner program of the server. The server compares the program of each runner
// with its own and decides alone if an update is possible: `canUpdate` is true only for a runner that is
// online, out of date and able to replace its own file.
//
// `step`, `failure` and `reason` travel as open text. A client shows a general text for a word it does
// not know, so a later host can add one.
import { isBoolean, isDynamicRecord, isOneOf, isString } from "../runtime-values";
import {
  adminRoute,
  boolean,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";

export const HOST_RUNNERS_CAPABILITY = "host-runners-v1";

export const HOST_RUNNERS_ROUTES = {
  list: "/v1/admin/host/runners",
  update: "/v1/admin/host/runners/update",
} as const;

export const HOST_RUNNER_VERSIONS = ["current", "outdated", "unknown"] as const;

export interface HostRunner {
  id: string;
  name: string;
  online: boolean;
  /** The program of the runner, compared with the one of this server. */
  version: (typeof HOST_RUNNER_VERSIONS)[number];
  /** True when `update` starts an update now. */
  canUpdate: boolean;
  /** `requested`, `downloading`, `waiting` (work runs there) or `restarting`, while an update runs. */
  step: string | null;
  /** Why the last update failed: `download`, `checksum`, `write`, `start` or `no-answer`. */
  failure: string | null;
  /** Why no update can start: `container`, `package`, `source`, `read-only`, `old-runner` or `no-program`. */
  reason: string | null;
}

export interface HostRunners {
  runners: HostRunner[];
}

const runners = fields({
  runners: list(
    fields({
      id: identifier,
      name: string(64),
      online: boolean,
      version: oneOf(...HOST_RUNNER_VERSIONS),
      canUpdate: boolean,
      step: nullable(string(32)),
      failure: nullable(string(32)),
      reason: nullable(string(32)),
    }),
    256,
  ),
});

export const HOST_RUNNERS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [HOST_RUNNERS_ROUTES.list, adminRoute(empty, runners)],
  [HOST_RUNNERS_ROUTES.update, adminRoute(fields({ runnerId: identifier }), runners)],
]);

const textOrNull = (value: unknown) => value === null || isString(value);

function isHostRunner(value: unknown): value is HostRunner {
  return (
    isDynamicRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isBoolean(value.online) &&
    isOneOf(HOST_RUNNER_VERSIONS, value.version) &&
    isBoolean(value.canUpdate) &&
    textOrNull(value.step) &&
    textOrNull(value.failure) &&
    textOrNull(value.reason)
  );
}

export function decodeHostRunners(value: unknown): HostRunners {
  if (!isDynamicRecord(value) || !Array.isArray(value.runners) || !value.runners.every(isHostRunner))
    throw new Error("Invalid host runners.");
  return { runners: value.runners };
}
