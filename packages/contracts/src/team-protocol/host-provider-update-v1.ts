// Optional host-provider-update-v1 contract. An owner or admin of a server can read and set the host's
// "Update providers automatically" switch, which `host-update-v1` does not carry. When it is on, the host
// updates each provider CLI that it downloaded itself (Codex, Claude, Cursor, and the others) when a check
// finds a newer version, and starts at once on the update that the last check found. A CLI that the host
// user installed and a provider that is off stay as they are. The route reads the value when the body is
// empty and sets it when the body has `autoUpdateProviders`. A member cannot use it; `requireAdmin` on the
// host is the only role gate. The host user can turn remote update control off: the host then answers 403 to
// a change and still reports the value. host-update-v1 is unchanged.
import { adminRoute, boolean, fields, type OptionalRouteCodec } from "./admin-wire";

export const HOST_PROVIDER_UPDATE_CAPABILITY = "host-provider-update-v1";

export const HOST_PROVIDER_UPDATE_ROUTES = {
  settings: "/v1/admin/host/update/providers",
} as const;

const snapshot = fields({ autoUpdateProviders: boolean });

export const HOST_PROVIDER_UPDATE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [HOST_PROVIDER_UPDATE_ROUTES.settings, adminRoute(fields({}, { autoUpdateProviders: boolean }), snapshot)],
]);
