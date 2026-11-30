/** Route names in `app/(app)` that represent a full-screen conversation. */
const CHAT_ROUTE_NAMES = new Set(["chat/[agentId]", "task/[taskId]", "channel/[channelId]"]);

export interface StackRouteEntry {
  readonly key: string;
  readonly name: string;
}

export type ChatExitAction =
  | { readonly kind: "noop" }
  | { readonly kind: "first" }
  | { readonly kind: "pop"; readonly count: number; readonly sourceKey: string };

/**
 * Decides how Back leaves a conversation route in a stack.
 *
 * When `skipStackedChats` is true (the default for bot chats, sessions and channels), Back pops
 * this route, any sheet above it, and any other conversation routes stacked directly underneath it
 * so the user returns to the bots home view (or the non-chat screen that opened the chat) instead
 * of landing in another chat.
 */
export function chatExitAction(
  routes: readonly StackRouteEntry[],
  activeIndex: number,
  routeKey: string,
  options?: { readonly skipStackedChats?: boolean },
): ChatExitAction {
  const skipStackedChats = options?.skipStackedChats ?? true;
  // Preloaded routes come after `activeIndex`. The pop sees only the routes up to `activeIndex`.
  const active = routes.slice(0, activeIndex + 1);
  const index = active.findIndex((candidate) => candidate.key === routeKey);
  if (index < 0) return { kind: "noop" };

  let firstToPop = index;
  if (skipStackedChats) {
    while (firstToPop > 0) {
      const below = active[firstToPop - 1];
      if (!below || !CHAT_ROUTE_NAMES.has(below.name)) break;
      firstToPop -= 1;
    }
  }

  if (firstToPop === 0) return { kind: "first" };
  const top = active[active.length - 1];
  if (!top) return { kind: "noop" };
  return { kind: "pop", count: active.length - firstToPop, sourceKey: top.key };
}
