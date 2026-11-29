import { decodeChannelBridgeRequest } from "@pokebots/contracts/channel-bridge";
import { CHANNEL_BRIDGE_CAPABILITY, CHANNEL_BRIDGE_ROUTE } from "@pokebots/contracts/team-protocol/channel-bridge-v1";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ChannelBridgeService } from "../channel-bridge-service";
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
  return context.json(200, await runCauseEffect(bridge.execute(request, actor)));
}
