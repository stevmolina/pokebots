// Frozen optional host-update-timed-v1 wire contract.
//
// What it grants: an owner or admin asks the host to update as `host-update-v1` does, with a restart
// that does not wait for running agents with no end. The host makes its backup copy while the agents
// work, then restarts at once. A released host can give the work a short time first. It still waits for a file
// transfer, an update step in progress and its own start. The turns that the restart stops continue by
// themselves after it, with a note to check what they finished.
//
// The answer is the `host-update-v1` snapshot. Its `restart.mode` is `when-idle`, because the frozen
// list has no other value for a restart that waits. The status, cancel and settings routes stay those
// of `host-update-v1`. A host without this capability gets a `when-idle` start.
import type { UpdateRestartMode, UpdateRestartRequest } from "../ipc";
import { empty, type OptionalRouteCodec } from "./admin-wire";
import { HOST_UPDATE_CODECS, HOST_UPDATE_ROUTES } from "./host-update-v1";

export const HOST_UPDATE_TIMED_CAPABILITY = "host-update-timed-v1";

export const HOST_UPDATE_TIMED_ROUTES = {
  start: "/v1/admin/host/update/start-timed",
} as const;

export const HOST_UPDATE_TIMED_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map(
  [...HOST_UPDATE_CODECS].flatMap(([path, codec]) =>
    path === HOST_UPDATE_ROUTES.start
      ? [[HOST_UPDATE_TIMED_ROUTES.start, { request: empty, response: codec.response }] as const]
      : [],
  ),
);

/**
 * The route and the body of a start. A host without the capability cannot give the agents a limited
 * time, so its restart waits until they are idle.
 */
export function startUpdateRequest(
  restart: UpdateRestartRequest,
  timed: boolean,
): { route: string; body: Record<string, never> | { restart: UpdateRestartMode } } {
  if (restart !== "timed") return { route: HOST_UPDATE_ROUTES.start, body: { restart } };
  return timed
    ? { route: HOST_UPDATE_TIMED_ROUTES.start, body: {} }
    : { route: HOST_UPDATE_ROUTES.start, body: { restart: "when-idle" } };
}
