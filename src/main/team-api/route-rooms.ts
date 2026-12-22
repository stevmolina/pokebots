import { ROOMS_CAPABILITY, ROOMS_ROUTE } from "@pokebots/contracts/team-protocol/rooms-v1";
import { sourceText } from "@pokebots/i18n/source";
import type { ChannelService } from "../../backend/channel-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import { decodeRoomsRequest } from "../rooms-inputs";
import type { RoomsService } from "../rooms-service";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

export async function routeRooms(
  context: TeamApiRequestContext,
  rooms: RoomsService | undefined,
  channels: Pick<ChannelService, "store"> | undefined,
): Promise<RouteOutcome> {
  if (
    context.method !== "POST" ||
    context.url.pathname !== ROOMS_ROUTE ||
    !rooms ||
    !context.capabilities.has(ROOMS_CAPABILITY)
  )
    return "unmatched";
  requireAdmin(context.member);
  const request = decodeRoomsRequest(await readJson(context.request));
  // A shared room is for the server owner only (`shared-rooms-v1`). This route uses the same Rooms
  // account, so an admin must not read or post there.
  const hidden = context.member.role === "owner" ? new Set<string>() : (channels?.store.sharedRoomIds() ?? new Set());
  if ("roomId" in request && hidden.has(request.roomId)) throw notFound();
  const result = await runCauseEffect(rooms.execute(request));
  if (result.room && hidden.has(result.room.id)) throw notFound();
  if (!result.rooms || hidden.size === 0) return context.json(200, result);
  return context.json(200, { ...result, rooms: result.rooms.filter((room) => !hidden.has(room.id)) });
}

const notFound = () => new HttpError(404, sourceText("error.backend.channelNotFound"));
