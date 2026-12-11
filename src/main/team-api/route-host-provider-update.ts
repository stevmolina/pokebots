import {
  HOST_PROVIDER_UPDATE_CAPABILITY,
  HOST_PROVIDER_UPDATE_ROUTES,
} from "@pokebots/contracts/team-protocol/host-provider-update-v1";
import { sourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import { RequestedUpdateRefusal } from "../requested-update";
import type { TeamApiAdmin } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

/**
 * Whether this computer updates the provider CLIs that it downloaded itself, read and set from a joined
 * server. An empty body reads the value. Frozen by `host-provider-update-v1`.
 */
export async function routeHostProviderUpdate(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || url.pathname !== HOST_PROVIDER_UPDATE_ROUTES.settings) return "unmatched";
  const update = admin?.providerUpdate;
  if (!update || !capabilities.has(HOST_PROVIDER_UPDATE_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.hostUpdateUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  if (typeof body.autoUpdateProviders !== "boolean") return json(200, update.providerUpdates());
  try {
    return json(200, await runCauseEffect(update.changeProviderUpdates(body.autoUpdateProviders)));
  } catch (error) {
    if (error instanceof RequestedUpdateRefusal)
      throw new HttpError(error.reason === "disabled" ? 403 : 409, error.message);
    throw error;
  }
}
