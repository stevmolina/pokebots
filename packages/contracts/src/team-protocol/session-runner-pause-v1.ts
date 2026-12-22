// Frozen optional session-runner-pause-v1 wire contract.
//
// What it grants: a member's desktop app that runs sessions (`session-runner-v1`) tells the host that it
// restarts into an update and comes back. The body names the runner, and it must be the runner of the
// session that sends it. The host takes the runner as offline at once and fails its waiting calls, as
// for `available: false`. In place of ending the turns that ran there, it keeps them for about three
// minutes and continues each one time when the runner sends `state` again, with a note to check what is
// already done. When the runner does not come back in time, each turn ends with the error of an offline
// runner. The app stops its provider processes and sends no `exit` for them. A host without this
// capability gets the `exit` messages of `session-runner-v1`, and its turns end.
import { adminRoute, empty, fields, identifier, type OptionalRouteCodec } from "./admin-wire";

export const SESSION_RUNNER_PAUSE_CAPABILITY = "session-runner-pause-v1";

export const SESSION_RUNNER_PAUSE_ROUTES = {
  pause: "/v1/client/session-runner/pause",
} as const;

export const SESSION_RUNNER_PAUSE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [SESSION_RUNNER_PAUSE_ROUTES.pause, adminRoute(fields({ runnerId: identifier }), empty)],
]);
