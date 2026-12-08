import { type RemoteControlAccess, remoteControlAllowsRole } from "@pokebots/contracts/ipc";
import { DEVICE_VIEW_CAPABILITY, DEVICE_VIEW_ROUTES } from "@pokebots/contracts/team-protocol/device-view-v1";
import { sourceText } from "@pokebots/i18n/source";
import { Effect, Result } from "effect";
import type { TeamApiDeviceView } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, stringField } from "./request-helpers";

/**
 * `device-view-v1`: the devices of this host and a session to watch one. Any member may list them; opening
 * a session drives the simulator, so it follows the owner's remote-control role policy, as the remote
 * screen does. The frames and the input go on the socket that `device-view-gateway.ts` serves. A host without devices
 * does not advertise the capability and answers 400.
 */
export async function routeDevices(
  context: TeamApiRequestContext,
  deviceView: TeamApiDeviceView | undefined,
  remoteControlAccess?: (() => RemoteControlAccess) | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json, sessionId } = context;
  if (method !== "POST") return "unmatched";
  if (
    url.pathname !== DEVICE_VIEW_ROUTES.list &&
    url.pathname !== DEVICE_VIEW_ROUTES.open &&
    url.pathname !== DEVICE_VIEW_ROUTES.close
  )
    return "unmatched";
  if (!deviceView || !capabilities.has(DEVICE_VIEW_CAPABILITY))
    throw new HttpError(400, sourceText("error.backend.deviceUnsupported"));
  // `readJson` has already run the body through the `device-view-v1` codec.
  const body = await readJson(request);
  if (url.pathname === DEVICE_VIEW_ROUTES.list) {
    const list = await Effect.runPromise(Effect.result(deviceView.list()));
    if (Result.isFailure(list)) throw new HttpError(400, list.failure.message);
    return json(200, list.success);
  }
  if (url.pathname === DEVICE_VIEW_ROUTES.open) {
    if (remoteControlAccess && !remoteControlAllowsRole(remoteControlAccess(), member.role))
      throw new HttpError(403, sourceText("error.remote.controlNotAllowed"));
    const deviceId = stringField(body, "deviceId", false, 128);
    try {
      return json(200, deviceView.createSession({ memberId: member.id, teamSessionId: sessionId, deviceId }));
    } catch (error) {
      throw new HttpError(429, error instanceof Error ? error.message : sourceText("error.backend.deviceViewLimit"));
    }
  }
  const viewSessionId = stringField(body, "sessionId", false, 128);
  if (!deviceView.closeMemberSession(viewSessionId, member.id))
    throw new HttpError(404, sourceText("error.backend.deviceViewNotFound"));
  return json(200, {});
}
