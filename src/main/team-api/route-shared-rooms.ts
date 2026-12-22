import { decodeSharedRoomsRequest } from "@pokebots/contracts/shared-rooms-decoding";
import { SHARED_ROOMS_CAPABILITY, SHARED_ROOMS_ROUTE } from "@pokebots/contracts/team-protocol/shared-rooms-v1";
import { isFixedSourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiSharedRooms } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireOwner } from "./request-helpers";

/**
 * `shared-rooms-v1`: the server's owner creates, joins and runs shared rooms. Every request uses the
 * server's Rooms account, which is the owner's identity in a room, so no admin or member can use it.
 */
export async function routeSharedRooms(
  context: TeamApiRequestContext,
  rooms: TeamApiSharedRooms | undefined,
): Promise<RouteOutcome> {
  if (
    context.method !== "POST" ||
    context.url.pathname !== SHARED_ROOMS_ROUTE ||
    !rooms ||
    !context.capabilities.has(SHARED_ROOMS_CAPABILITY)
  )
    return "unmatched";
  requireOwner(context.member);
  const request = decodeSharedRoomsRequest(await readJson(context.request));
  const actor = { id: context.member.id, name: context.member.name ?? "Team member" };
  try {
    return context.json(200, await runCauseEffect(rooms.execute(request, actor)));
  } catch (error) {
    // A refusal, such as "Sign in to Rooms first.", is the owner's to read.
    if (error instanceof Error && isFixedSourceText(error.message)) throw new HttpError(400, error.message);
    throw error;
  }
}
