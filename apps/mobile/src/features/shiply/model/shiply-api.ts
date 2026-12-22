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
  type ShiplyApproveInput,
  type ShiplyControlInput,
  type ShiplyControlResult,
  type ShiplyDeviceList,
  type ShiplyFrameInput,
  type ShiplyFrameResult,
  type ShiplyReplayChunk,
  type ShiplyReplayInput,
  type ShiplyRequest,
  type ShiplyRoute,
  type ShiplyRouteInput,
  type ShiplySession,
  type ShiplySessionList,
  type ShiplySessionRef,
  type ShiplyStartInput,
  type ShiplyStartResult,
  type ShiplyStatus,
  type ShiplyStopResult,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";

/** The `shiply-v1` routes of one server. The host takes the member from the session. */
export interface ShiplyPort {
  status(serverId: string): Promise<ShiplyStatus>;
  linkStart(serverId: string): Promise<ShiplyStatus>;
  linkCancel(serverId: string): Promise<ShiplyStatus>;
  unlink(serverId: string): Promise<ShiplyStatus>;
  devices(serverId: string): Promise<ShiplyDeviceList>;
  route(input: ShiplyRouteInput, serverId: string): Promise<ShiplyRoute>;
  start(input: ShiplyStartInput, serverId: string): Promise<ShiplyStartResult>;
  approve(input: ShiplyApproveInput, serverId: string): Promise<ShiplyStartResult>;
  request(requestId: string, serverId: string): Promise<ShiplyRequest>;
  sessions(serverId: string): Promise<ShiplySessionList>;
  session(ref: ShiplySessionRef, serverId: string): Promise<ShiplySession>;
  frame(input: ShiplyFrameInput, serverId: string): Promise<ShiplyFrameResult>;
  control(input: ShiplyControlInput, serverId: string): Promise<ShiplyControlResult>;
  stop(ref: ShiplySessionRef, serverId: string): Promise<ShiplyStopResult>;
  replay(input: ShiplyReplayInput, serverId: string): Promise<ShiplyReplayChunk>;
}

/** `request` supplies authentication and refuses a server without the capability. */
export function createShiplyPort(request: (serverId: string) => TeamApiRequest): ShiplyPort {
  const post = <T>(
    serverId: string,
    path: string,
    decode: (value: unknown) => T,
    body: Parameters<TeamApiRequest>[3] = {},
  ) => request(serverId)("POST", path, decode, body);
  return {
    status: async (id) => post(id, SHIPLY_ROUTES.status, decodeShiplyStatus),
    linkStart: async (id) => post(id, SHIPLY_ROUTES.linkStart, decodeShiplyStatus),
    linkCancel: async (id) => post(id, SHIPLY_ROUTES.linkCancel, decodeShiplyStatus),
    unlink: async (id) => post(id, SHIPLY_ROUTES.unlink, decodeShiplyStatus),
    devices: async (id) => post(id, SHIPLY_ROUTES.devices, decodeShiplyDeviceList),
    route: async (input, id) => post(id, SHIPLY_ROUTES.route, decodeShiplyRoute, { ...input }),
    start: async (input, id) => post(id, SHIPLY_ROUTES.start, decodeShiplyStartResult, { ...input }),
    approve: async (input, id) => post(id, SHIPLY_ROUTES.approve, decodeShiplyStartResult, { ...input }),
    request: async (requestId, id) => post(id, SHIPLY_ROUTES.request, decodeShiplyRequest, { requestId }),
    sessions: async (id) => post(id, SHIPLY_ROUTES.sessions, decodeShiplySessionList),
    session: async (ref, id) => post(id, SHIPLY_ROUTES.session, decodeShiplySession, { ...ref }),
    frame: async (input, id) => post(id, SHIPLY_ROUTES.frame, decodeShiplyFrameResult, { ...input }),
    control: async (input, id) => post(id, SHIPLY_ROUTES.control, decodeShiplyControlResult, { ...input }),
    stop: async (ref, id) => post(id, SHIPLY_ROUTES.stop, decodeShiplyStopResult, { ...ref }),
    replay: async (input, id) => post(id, SHIPLY_ROUTES.replay, decodeShiplyReplayChunk, { ...input }),
  };
}
