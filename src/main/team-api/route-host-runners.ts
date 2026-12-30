import { HOST_RUNNERS_CAPABILITY, HOST_RUNNERS_ROUTES } from "@pokebots/contracts/team-protocol/host-runners-v1";
import { sourceText } from "@pokebots/i18n/source";
import type { TeamApiAdmin } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

/** The headless runners that are paired with this host, and their program updates (`host-runners-v1`). */
export async function routeHostRunners(
  { method, url, capabilities, member, request, json }: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
): Promise<RouteOutcome> {
  const isList = url.pathname === HOST_RUNNERS_ROUTES.list;
  if (method !== "POST" || (!isList && url.pathname !== HOST_RUNNERS_ROUTES.update)) return "unmatched";
  if (!admin?.runners || !capabilities.has(HOST_RUNNERS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.hostUpdateUnsupported"));
  requireAdmin(member);
  if (isList) return json(200, await admin.runners.list());
  const { runnerId } = await readJson(request);
  if (typeof runnerId !== "string") throw new HttpError(400, "A valid JSON object is required.");
  return json(200, await admin.runners.update(runnerId));
}
