// Frozen optional host-update-progress-v1 wire contract.
//
// What it grants: each signed-in member can read the step that the host's update runs now, the percent
// of a download, and the seconds that the server is away in an install. It only reads: who can start
// an update stays as `host-update-v1` and `host-member-update-v1` say.
//
// It is beside the frozen `host-update-v1` snapshot, which it does not change. A client reads it only
// from a host that has the capability; another host shows its phase only. `step` is null while no
// step runs or the host cannot name it, `percent` is null when the host does not count the bytes, and
// `restartSeconds` is null until the host has seen enough installs to tell.
import { adminRoute, count, empty, fields, nullable, type OptionalRouteCodec, oneOf } from "./admin-wire";

export const HOST_UPDATE_PROGRESS_CAPABILITY = "host-update-progress-v1";

export const HOST_UPDATE_PROGRESS_ROUTES = { progress: "/v1/admin/host/update/progress" } as const;

export const HOST_UPDATE_PROGRESS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    HOST_UPDATE_PROGRESS_ROUTES.progress,
    adminRoute(
      empty,
      fields({
        step: nullable(oneOf("download", "prepare", "backup", "restart", "check")),
        percent: nullable(count),
        restartSeconds: nullable(count),
      }),
    ),
  ],
]);
