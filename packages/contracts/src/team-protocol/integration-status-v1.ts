// Frozen optional integration-status-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: any member of a server can
// read whether the host's Pokebots account integrations (Second Brain, Rooms, Agent Computer) work
// now, as a state, a short reason code and the time of the last failure. The route carries no token,
// no account name and no content of the integrations. Widening any of it needs a second capability
// string.
import { decodeIntegrationStatus, type IntegrationStatus } from "../ipc-integration-status";
import { adminRoute, count, empty, fields, list, type OptionalRouteCodec, oneOf, string } from "./admin-wire";

export const INTEGRATION_STATUS_CAPABILITY = "integration-status-v1";

export const INTEGRATION_STATUS_ROUTES = {
  status: "/v1/integrations/status",
} as const;

const snapshot = fields({
  integrations: list(
    fields(
      { integration: string(32), state: oneOf("connected", "signedOut", "error", "unavailable") },
      { reason: string(32), failedAt: count },
    ),
    16,
  ),
});

export const INTEGRATION_STATUS_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [INTEGRATION_STATUS_ROUTES.status, adminRoute(empty, snapshot)],
]);

/** The status that a host answers, as the client type. */
export function decodeIntegrationStatusResponse(value: unknown): IntegrationStatus {
  return decodeIntegrationStatus(value);
}
