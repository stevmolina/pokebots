import type { IntegrationStatus } from "@pokebots/contracts/ipc";
import {
  INTEGRATION_STATUS_CAPABILITY,
  INTEGRATION_STATUS_ROUTES,
} from "@pokebots/contracts/team-protocol/integration-status-v1";
import { sourceText } from "@pokebots/i18n/source";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson } from "./request-helpers";

/**
 * Whether the host's Pokebots account integrations work now, for any member. Only states, reason
 * codes and times leave the host, never a token or an account. Frozen by `integration-status-v1`.
 */
export async function routeIntegrationStatus(
  context: TeamApiRequestContext,
  status: (() => IntegrationStatus) | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  if (method !== "POST" || url.pathname !== INTEGRATION_STATUS_ROUTES.status) return "unmatched";
  if (!status || !capabilities.has(INTEGRATION_STATUS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.integrationStatusUnsupported"));
  await readJson(request);
  return json(200, status());
}
