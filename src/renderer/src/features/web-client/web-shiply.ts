import {
  decodeShiplyControlResult,
  decodeShiplyDeviceList,
  decodeShiplyFrameResult,
  decodeShiplyReplayChunk,
  decodeShiplyRequest,
  decodeShiplyRoute,
  decodeShiplySession,
  decodeShiplySessionList,
  decodeShiplyStartResult,
  decodeShiplyStatus,
  decodeShiplyStopResult,
  SHIPLY_ROUTES,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import type { ShiplyCalls } from "../shiply/shiply-port";
import type { WebWorkspace } from "./web-client-context";

/** The Shiply devices of this member on the connected host (`shiply-v1`). */
export function webShiplyCalls(request: () => TeamApiRequest, onHostEvent: WebWorkspace["onHostEvent"]): ShiplyCalls {
  const post = <T>(path: string, decode: (value: unknown) => T, body: Parameters<TeamApiRequest>[3] = {}) =>
    request()("POST", path, decode, body);
  return {
    status: () => post(SHIPLY_ROUTES.status, decodeShiplyStatus),
    linkStart: () => post(SHIPLY_ROUTES.linkStart, decodeShiplyStatus),
    linkCancel: () => post(SHIPLY_ROUTES.linkCancel, decodeShiplyStatus),
    unlink: () => post(SHIPLY_ROUTES.unlink, decodeShiplyStatus),
    setHostOffer: (enabled) => post(SHIPLY_ROUTES.setHostOffer, decodeShiplyStatus, { enabled }),
    devices: () => post(SHIPLY_ROUTES.devices, decodeShiplyDeviceList),
    route: (input) => post(SHIPLY_ROUTES.route, decodeShiplyRoute, { ...input }),
    start: (input) => post(SHIPLY_ROUTES.start, decodeShiplyStartResult, { ...input }),
    approve: (requestId, maxCents) => post(SHIPLY_ROUTES.approve, decodeShiplyStartResult, { requestId, maxCents }),
    request: (requestId) => post(SHIPLY_ROUTES.request, decodeShiplyRequest, { requestId }),
    sessions: (limit) => post(SHIPLY_ROUTES.sessions, decodeShiplySessionList, limit === undefined ? {} : { limit }),
    session: (ref) => post(SHIPLY_ROUTES.session, decodeShiplySession, { ...ref }),
    frame: (input) => post(SHIPLY_ROUTES.frame, decodeShiplyFrameResult, { ...input }),
    control: (input) => post(SHIPLY_ROUTES.control, decodeShiplyControlResult, { ...input }),
    stop: (ref) => post(SHIPLY_ROUTES.stop, decodeShiplyStopResult, { ...ref }),
    replay: (input) => post(SHIPLY_ROUTES.replay, decodeShiplyReplayChunk, { ...input }),
    onChanged: (listener) =>
      onHostEvent((event) => {
        if (event.type === "shiply-changed") listener();
      }),
  };
}
