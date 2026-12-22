// The Shiply devices of the person who asks. Each endpoint goes to this computer's service or to a
// joined server's `shiply-v1` routes. A joined server takes the member from the Team session, and
// this computer from its signed-in person, so no payload names a member.

import type { TeamCurrentCapability } from "@pokebots/contracts/team-protocol/current";
import * as shiply from "@pokebots/contracts/team-protocol/shiply-v1";
import { SHIPLY_CAPABILITY, SHIPLY_ROUTES } from "@pokebots/contracts/team-protocol/shiply-v1";
import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ResponseDecoder } from "../remote-host-decoding";
import type { RemoteRequestInit } from "../remote-server-client";
import type { RemoteWorkflowError } from "../remote-service-effects";
import type { ShiplyFailed } from "../shiply-api";
import type { ShiplyService } from "../shiply-service";
import type { ShiplyConversations } from "../team-api/route-shiply";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

export interface ShiplyIpcDependencies {
  shiply: ShiplyService;
  conversations: ShiplyConversations;
  /** The member key of the person at this computer. */
  member: () => string;
  remoteServers: {
    supportsCapability(serverId: string, capability: TeamCurrentCapability): boolean;
    request<T>(
      serverId: string,
      path: string,
      decoder: ResponseDecoder<T>,
      init?: RemoteRequestInit,
    ): Effect.Effect<T, RemoteWorkflowError>;
  };
}

/** The person at this computer is the owner of its offer. */
const OWNER = { owner: true };

export function shiplyIpcHandlers({
  shiply: service,
  conversations,
  member,
  remoteServers,
}: ShiplyIpcDependencies): Pick<IpcGroupHandlers, "shiply"> {
  function post<T>(serverId: string, path: string, decoder: ResponseDecoder<T>, body: RemoteRequestInit["body"] = {}) {
    if (!remoteServers.supportsCapability(serverId, SHIPLY_CAPABILITY))
      throw new Error(sourceText("error.shiply.unavailable"));
    return runCauseEffect(remoteServers.request(serverId, path, decoder, { method: "POST", body }));
  }

  function run<T>(effect: Effect.Effect<T, ShiplyFailed>): Promise<T> {
    return runCauseEffect(effect.pipe(Effect.mapError((failure) => ({ cause: new Error(failure.message) }))));
  }

  return {
    shiply: {
      status: scopedQueryHandler({
        local: () => service.status(member(), OWNER),
        remote: (serverId) => post(serverId, SHIPLY_ROUTES.status, shiply.decodeShiplyStatus),
      }),
      linkStart: scopedQueryHandler({
        local: () => run(service.linkStart(member(), OWNER)),
        remote: (serverId) => post(serverId, SHIPLY_ROUTES.linkStart, shiply.decodeShiplyStatus),
      }),
      linkCancel: scopedQueryHandler({
        local: () => run(service.linkCancel(member(), OWNER)),
        remote: (serverId) => post(serverId, SHIPLY_ROUTES.linkCancel, shiply.decodeShiplyStatus),
      }),
      unlink: scopedQueryHandler({
        local: () => run(service.unlink(member(), OWNER)),
        remote: (serverId) => post(serverId, SHIPLY_ROUTES.unlink, shiply.decodeShiplyStatus),
      }),
      setHostOffer: scopedHandler(shiply.decodeShiplyHostOfferInput, {
        local: (input) => run(service.setHostOffer(member(), input.enabled, OWNER)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.setHostOffer, shiply.decodeShiplyStatus, input),
      }),
      devices: scopedQueryHandler({
        local: () => run(service.devices(member())),
        remote: (serverId) => post(serverId, SHIPLY_ROUTES.devices, shiply.decodeShiplyDeviceList),
      }),
      route: scopedHandler(shiply.decodeShiplyRouteInput, {
        local: (input) => run(service.route(member(), input)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.route, shiply.decodeShiplyRoute, input),
      }),
      start: scopedHandler(shiply.decodeShiplyStartInput, {
        local: async (input) => {
          const person = member();
          const origin = input.threadId ? conversations.deviceConversation(input.threadId) : null;
          if (input.threadId && !origin) throw new Error(sourceText("error.backend.threadNotFound"));
          const result = await run(service.start(person, input, origin));
          if (origin && result.state === "ready") conversations.deviceSessionApproved(person, origin, result.session);
          if (origin && result.state === "approval_required")
            conversations.deviceSessionRequested(origin, result.request.requestId);
          return result;
        },
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.start, shiply.decodeShiplyStartResult, input),
      }),
      approve: scopedHandler(shiply.decodeShiplyApproveInput, {
        local: (input) => run(service.approve(member(), input)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.approve, shiply.decodeShiplyStartResult, input),
      }),
      request: scopedHandler(shiply.decodeShiplyRequestInput, {
        local: (input) => run(service.request(member(), input.requestId)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.request, shiply.decodeShiplyRequest, input),
      }),
      sessions: scopedHandler(shiply.decodeShiplySessionsInput, {
        local: (input) => run(service.sessions(member(), input)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.sessions, shiply.decodeShiplySessionList, input),
      }),
      session: scopedHandler(shiply.decodeShiplySessionRef, {
        local: (input) => run(service.session(member(), input)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.session, shiply.decodeShiplySession, input),
      }),
      frame: scopedHandler(shiply.decodeShiplyFrameInput, {
        local: (input) => run(service.frame(member(), input)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.frame, shiply.decodeShiplyFrameResult, input),
      }),
      control: scopedHandler(shiply.decodeShiplyControlInput, {
        local: (input) => run(service.control(member(), input)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.control, shiply.decodeShiplyControlResult, input),
      }),
      stop: scopedHandler(shiply.decodeShiplySessionRef, {
        local: (input) => run(service.stopSession(member(), input)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.stop, shiply.decodeShiplyStopResult, input),
      }),
      replay: scopedHandler(shiply.decodeShiplyReplayInput, {
        local: (input) => run(service.replay(member(), input)),
        remote: (input, serverId) => post(serverId, SHIPLY_ROUTES.replay, shiply.decodeShiplyReplayChunk, input),
      }),
    },
  };
}
