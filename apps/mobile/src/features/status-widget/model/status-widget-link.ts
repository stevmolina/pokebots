// A relative path, so the widget script can load this module outside the app.
import { isAppLinkProtocol } from "@pokebots/contracts/link-schemes";
import { openEntityLinkTarget } from "../../links/model/entity-link-navigator";
import { liveActivityRoute } from "../../live-activity/model/live-activity-link";
import type { OutsideTarget } from "../../workspace/model/outside-target";

/** Opens the chat list. It names no agent, so a locked or signed-out phone learns nothing from it. */
export function statusWidgetListUrl(prefix: string): string {
  return `${prefix}?list=1`;
}

/** Opens one chat. `threadId` is a side thread or a channel thread, or null for the agent's own chat. */
export function statusWidgetChatUrl(
  prefix: string,
  serverId: string,
  agentId: string,
  threadId: string | null,
): string {
  const params = new URLSearchParams({ server: serverId, agent: agentId });
  if (threadId) params.set("thread", threadId);
  return `${prefix}?${params}`;
}

/** True for a widget link on either app scheme. A TestFlight build uses `pokebots`, the store build `openbot`. */
export function isStatusWidgetLink(path: string): boolean {
  try {
    const url = new URL(path);
    if (!isAppLinkProtocol(url.protocol)) return false;
    return url.host === "widget" || url.pathname === "/widget";
  } catch {
    return false;
  }
}

/** The chat a widget link names, or null for the chat list. A link that names no agent opens the list. */
export function readStatusWidgetLink(path: string): OutsideTarget | null {
  const url = new URL(path);
  const serverId = url.searchParams.get("server");
  const agentId = url.searchParams.get("agent");
  if (!serverId || !agentId) return null;
  return { agentId, serverId, threadId: url.searchParams.get("thread") };
}

/**
 * Opens the chat of a widget link through the Live Activity route, so a side thread and a joined
 * server open the same way as a Live Activity tap. While the app is open this returns null and the
 * running navigator moves. A cold start returns the chat route.
 */
export function statusWidgetRoute(path: string, initial = true): string | null {
  const params = new URL(path).searchParams;
  const serverId = params.get("server");
  const channelId = params.get("channel");
  if (serverId && channelId) {
    if (initial) return `/channel/${encodeURIComponent(channelId)}?serverId=${encodeURIComponent(serverId)}`;
    openEntityLinkTarget({ serverId, channelId, agentId: null, sessionId: null });
    return null;
  }
  const target = readStatusWidgetLink(path);
  if (!target?.serverId) return liveActivityRoute("pokebots://live-activity?list=1", initial);
  const open = statusWidgetChatUrl("pokebots://live-activity", target.serverId, target.agentId, target.threadId);
  return liveActivityRoute(open, initial);
}
