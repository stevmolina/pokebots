import { decodeChannelBridgeRequest } from "@pokebots/contracts/channel-bridge";
import { CHANNEL_BRIDGE_CAPABILITY, CHANNEL_BRIDGE_ROUTE } from "@pokebots/contracts/team-protocol/channel-bridge-v1";
import { isFixedSourceText } from "@pokebots/i18n/source";
import type { ChannelService } from "../../backend/channel-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ChannelBridgeService } from "../channel-bridge-service";
import { HttpError } from "./http-error";
import { requireVisibleChannel } from "./route-channels";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

/**
 * `channel-bridge-v1`: an owner or admin links a channel to a room on Rooms, unlinks it, makes an
 * invite link, or joins a room into a new channel. Every request uses the host's Rooms sign-in, so a
 * member cannot use it.
 */
export async function routeChannelBridge(
  context: TeamApiRequestContext,
  bridge: ChannelBridgeService | undefined,
  channels: Pick<ChannelService, "store"> | undefined,
): Promise<RouteOutcome> {
  if (
    context.method !== "POST" ||
    context.url.pathname !== CHANNEL_BRIDGE_ROUTE ||
    !bridge ||
    !context.capabilities.has(CHANNEL_BRIDGE_CAPABILITY)
  )
    return "unmatched";
  requireAdmin(context.member);
  const request = decodeChannelBridgeRequest(await readJson(context.request));
  const actor = { id: context.member.id, name: context.member.name ?? "Team member" };
  // A shared room is the server owner's only: for another person it is a channel that does not exist.
  const visible = (channelId: string | undefined) => {
    if (channelId !== undefined && channels) requireVisibleChannel(channels, channelId, new Set(), context.member.role);
  };
  if ("channelId" in request) visible(request.channelId);
  try {
    const result = await runCauseEffect(bridge.execute(request, actor));
    visible(result.channelId);
    return context.json(200, result);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // A refusal of the bridge, such as "This channel is not linked to a room.", is the caller's to
    // read. Anything else stays an unexpected error for the dispatcher.
    if (error instanceof Error && isFixedSourceText(error.message)) throw new HttpError(400, error.message);
    throw error;
  }
}
