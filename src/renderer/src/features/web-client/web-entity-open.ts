import {
  ENTITY_LINK_PARAM_LIST,
  entityLinkFromWebAppSearch,
  type ParsedEntityLink,
} from "@pokebots/contracts/entity-links";
import { createEffect, createSignal } from "solid-js";

/**
 * Reads an incoming entity deep link (`/app?host=...&bot=...&session=...`) from the current window
 * URL and removes its query parameters with `history.replaceState` so reloading does not re-trigger
 * navigation.
 */
export function takeWebEntityOpenLink(win: Pick<Window, "location" | "history"> = window): ParsedEntityLink | null {
  const url = new URL(win.location.href);
  const target = entityLinkFromWebAppSearch(url.search);
  if (!ENTITY_LINK_PARAM_LIST.some((param) => url.searchParams.has(param))) return target;
  for (const param of ENTITY_LINK_PARAM_LIST) url.searchParams.delete(param);
  win.history.replaceState(win.history.state, "", url);
  return target;
}

export interface MobileWebBrowserEnv {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  matchMedia?: (query: string) => { matches: boolean };
}

/**
 * True when running inside a mobile browser (such as iOS Safari or Android Chrome) rather than an
 * installed standalone PWA or a desktop browser. Used to offer the one-tap `openbot://open?...`
 * handoff banner to the native app without requiring Universal Links.
 */
export function isMobileWebBrowser(env?: MobileWebBrowserEnv): boolean {
  const nav =
    env ??
    (typeof navigator !== "undefined"
      ? {
          userAgent: navigator.userAgent,
          platform: navigator.platform,
          maxTouchPoints: navigator.maxTouchPoints,
          standalone: "standalone" in navigator && navigator.standalone === true,
          matchMedia: typeof window !== "undefined" ? window.matchMedia?.bind(window) : undefined,
        }
      : undefined);
  if (!nav) return false;
  if (nav.standalone === true) return false;
  if (nav.matchMedia?.("(display-mode: standalone)").matches) return false;
  const ua = nav.userAgent ?? "";
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return true;
  // iPadOS Safari reports a Macintosh user agent with multi-touch support.
  if (nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1) return true;
  return false;
}

/**
 * Waits until the target server (or any active host when no server is specified) is available, then
 * navigates to the requested server, channel, or bot/session.
 */
export function watchWebEntityOpens(options: {
  startLink: () => ParsedEntityLink | null;
  onConsumed?: (() => void) | undefined;
  hostListed: (hostId: string) => boolean;
  hasActiveHost: () => boolean;
  openServer: (hostId: string) => void;
  openAgent: (hostId: string | null, agentId: string, sessionId: string | null) => void;
  openChannel: (hostId: string | null, channelId: string) => void;
}): void {
  const [handled, setHandled] = createSignal<ParsedEntityLink | null>(null);

  createEffect(
    () => {
      const target = options.startLink();
      if (!target || target === handled()) return null;
      const ready = target.serverId ? options.hostListed(target.serverId) : options.hasActiveHost();
      return ready ? target : null;
    },
    (target) => {
      if (!target) return;
      setHandled(target);
      options.onConsumed?.();
      if (target.channelId) {
        options.openChannel(target.serverId, target.channelId);
      } else if (target.agentId) {
        options.openAgent(target.serverId, target.agentId, target.sessionId);
      } else if (target.serverId) {
        options.openServer(target.serverId);
      }
    },
  );
}
