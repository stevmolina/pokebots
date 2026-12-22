import * as shiply from "@pokebots/contracts/team-protocol/shiply-v1";
import { SHIPLY_CAPABILITY, SHIPLY_CODECS, SHIPLY_ROUTES } from "@pokebots/contracts/team-protocol/shiply-v1";
import { sourceText } from "@pokebots/i18n/source";
import { Effect, Result } from "effect";
import type { AgentService } from "../../backend/agent-service";
import type { ShiplyFailed } from "../shiply-api";
import type { ShiplyService } from "../shiply-service";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAgentLevel } from "./request-helpers";

export type TeamApiShiply = Pick<
  ShiplyService,
  | "onChanged"
  | "status"
  | "linkStart"
  | "linkCancel"
  | "unlink"
  | "setHostOffer"
  | "devices"
  | "route"
  | "start"
  | "approve"
  | "request"
  | "sessions"
  | "session"
  | "frame"
  | "control"
  | "stopSession"
  | "replay"
>;

// A 401 or 403 of Shiply must not look like the end of the Team session to the client.
const PASSED_STATUSES = new Set([400, 404, 409, 413, 429]);

async function run<T>(effect: Effect.Effect<T, ShiplyFailed>, privateRead = false): Promise<T> {
  const result = await Effect.runPromise(Effect.result(effect));
  if (Result.isSuccess(result)) return result.success;
  const { code, status, message } = result.failure;
  if (privateRead && status === 401) throw new HttpError(404, sourceText("shiply.card.private"));
  const answer = code === "OWNER_ONLY" ? 403 : PASSED_STATUSES.has(status) ? status : 400;
  throw new HttpError(answer, message);
}

export type ShiplyConversations = Pick<
  AgentService,
  "deviceConversation" | "deviceSessionApproved" | "deviceSessionRequested"
>;

/**
 * `shiply-v1`: the Shiply devices of the member who asks. The member comes from the Team session and
 * never from the body, so no member reads or uses the link of another.
 */
export async function routeShiply(
  context: TeamApiRequestContext,
  service: TeamApiShiply | undefined,
  conversations: Partial<ShiplyConversations>,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !SHIPLY_CODECS.has(url.pathname)) return "unmatched";
  if (!service || !capabilities.has(SHIPLY_CAPABILITY))
    throw new HttpError(400, sourceText("error.shiply.unavailable"));
  // `readJson` has already run the body through the `shiply-v1` codec, so these decoders cannot fail.
  const body = await readJson(request);
  const id = member.id;
  const owner = { owner: member.role === "owner" };
  const answer = async (): Promise<object> => {
    switch (url.pathname) {
      case SHIPLY_ROUTES.status:
        return service.status(id, owner);
      case SHIPLY_ROUTES.linkStart:
        return run(service.linkStart(id, owner));
      case SHIPLY_ROUTES.linkCancel:
        return run(service.linkCancel(id, owner));
      case SHIPLY_ROUTES.unlink:
        return run(service.unlink(id, owner));
      case SHIPLY_ROUTES.setHostOffer:
        return run(service.setHostOffer(id, shiply.decodeShiplyHostOfferInput(body).enabled, owner));
      case SHIPLY_ROUTES.devices:
        return run(service.devices(id));
      case SHIPLY_ROUTES.route:
        return run(service.route(id, shiply.decodeShiplyRouteInput(body)));
      case SHIPLY_ROUTES.start: {
        const input = shiply.decodeShiplyStartInput(body);
        const origin = input.threadId ? conversations.deviceConversation?.(input.threadId) : null;
        if (input.threadId && (!origin || hiddenAgentIds.has(origin.agentId)))
          throw new HttpError(404, sourceText("error.backend.threadNotFound"));
        if (origin) requireAgentLevel(context, origin.agentId, "chat");
        const result = await run(service.start(id, input, origin));
        if (origin && result.state === "ready") conversations.deviceSessionApproved?.(id, origin, result.session);
        if (origin && result.state === "approval_required")
          conversations.deviceSessionRequested?.(origin, result.request.requestId);
        return result;
      }
      case SHIPLY_ROUTES.approve:
        return run(service.approve(id, shiply.decodeShiplyApproveInput(body)));
      case SHIPLY_ROUTES.request:
        return run(service.request(id, shiply.decodeShiplyRequestInput(body).requestId));
      case SHIPLY_ROUTES.sessions:
        return run(service.sessions(id, shiply.decodeShiplySessionsInput(body)));
      case SHIPLY_ROUTES.session:
        return run(service.session(id, shiply.decodeShiplySessionRef(body)), true);
      case SHIPLY_ROUTES.frame:
        return run(service.frame(id, shiply.decodeShiplyFrameInput(body)), true);
      case SHIPLY_ROUTES.control:
        return run(service.control(id, shiply.decodeShiplyControlInput(body)));
      case SHIPLY_ROUTES.stop:
        return run(service.stopSession(id, shiply.decodeShiplySessionRef(body)));
      case SHIPLY_ROUTES.replay:
        return run(service.replay(id, shiply.decodeShiplyReplayInput(body)), true);
      default:
        throw new HttpError(404, sourceText("error.shiply.unavailable"));
    }
  };
  return json(200, await answer());
}
