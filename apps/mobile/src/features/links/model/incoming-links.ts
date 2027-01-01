import {
  createAgentTemplateShareUrl,
  POKEBOTS_AGENT_TEMPLATE_PATH_PREFIX,
  parseAgentTemplateUrl,
} from "@pokebots/contracts/agent-template-links";
import {
  createPokebotsEntityUrl,
  ENTITY_LINK_WEB_PATH,
  hasEntityLinkParams,
  type ParsedEntityLink,
  parseEntityLinkUrl,
} from "@pokebots/contracts/entity-links";
import { parseInviteUrl, selfHostedApiOrigin } from "@pokebots/contracts/invite-links";
import { isAppLinkProtocol } from "@pokebots/contracts/link-schemes";
import { parseMobileConnectUrl } from "@pokebots/contracts/mobile-connect";
import { createPluginShareUrl, parsePluginUrl } from "@pokebots/contracts/plugin-links";

export type IncomingLink =
  | { kind: "invite"; url: string }
  | { kind: "pairing"; url: string }
  | { kind: "plugin"; url: string }
  | { kind: "template"; url: string; templateId: string }
  | { kind: "entity"; url: string; target: ParsedEntityLink }
  | { kind: "invalid" };

function parseIncomingLink(value: string): IncomingLink {
  // The other link kinds have separate parsers and cannot weaken invitation validation.
  if (isInviteLink(value)) return { kind: "invite", url: value };
  try {
    const templateId = parseAgentTemplateUrl(value);
    return { kind: "template", url: createAgentTemplateShareUrl(templateId), templateId };
  } catch {
    // Not an agent link.
  }
  try {
    const url = new URL(value);
    const pairing = parseMobileConnectUrl(value);
    if (pairing && url.username === "" && url.password === "" && url.port === "") {
      return { kind: "pairing", url: value };
    }
    return { kind: "plugin", url: createPluginShareUrl(parsePluginUrl(value)) };
  } catch {
    // Not a pairing or plugin link.
  }
  try {
    const target = parseEntityLinkUrl(value);
    return { kind: "entity", url: createPokebotsEntityUrl(target), target };
  } catch {
    return { kind: "invalid" };
  }
}

/**
 * The session is not loaded when the system opens a link, so `openbot://join` and `pokebots://join`
 * links for self-hosted account services count as invitations here. The add-server screen checks them
 * with the service of the session, and refuses a link for another service.
 */
function isInviteLink(value: string): boolean {
  try {
    parseInviteUrl(value);
    return true;
  } catch {
    // Not an invitation for our service.
  }
  try {
    const url = new URL(value);
    if (!isAppLinkProtocol(url.protocol)) return false;
    parseInviteUrl(value, { selfHostedApiOrigin: selfHostedApiOrigin(url.searchParams.get("api") ?? undefined) });
    return true;
  } catch {
    return false;
  }
}

// Bearer tokens never enter navigation params, persisted state, or analytics.
// The bounded memory store also keeps an invitation through the QR sign-in flow.
const requests = new Map<string, IncomingLink>();
let sequence = 0;
export function rememberIncomingLink(link: IncomingLink): string {
  if (link.kind !== "invalid") {
    for (const [id, pending] of requests) {
      if (pending.kind === link.kind && pending.url === link.url) return id;
    }
  }
  const id = String(++sequence);
  requests.set(id, link);
  if (requests.size > 8) {
    const oldest = requests.keys().next().value;
    if (oldest) requests.delete(oldest);
  }
  return id;
}

export function readIncomingLink(id: string | undefined): IncomingLink {
  return (id && requests.get(id)) || { kind: "invalid" };
}

export function forgetIncomingLink(id: string | undefined): void {
  if (id) requests.delete(id);
}

/** The newest invitation, agent, or entity link, which the screen opens again after sign-in. */
export function pendingSignInLinkId(): string | undefined {
  return [...requests]
    .reverse()
    .find(([, link]) => link.kind === "invite" || link.kind === "template" || link.kind === "entity")?.[0];
}

/**
 * A bare `openbot://` or `pokebots://` only brings the app forward. Expo Router passes that raw URL
 * to `redirectSystemPath` on a cold start and again when the system resumes the app. With the
 * TestFlight scheme `pokebots`, `Linking.createURL("/")` is `pokebots:///`. In a running app, the
 * route `/` resets the navigation and mounts the server connections again, so the running app stays
 * where it is.
 */
const BARE_APP_LAUNCH_URLS = new Set([
  "openbot:",
  "openbot://",
  "openbot:///",
  "pokebots:",
  "pokebots://",
  "pokebots:///",
]);

export function redirectIncomingLink(path: string, initial: boolean): string | null {
  if (BARE_APP_LAUNCH_URLS.has(path)) return initial ? "/" : null;
  // Expo Go and ordinary internal routes retain Expo Router's normal behavior.
  if (/^exps?:\/\//u.test(path)) return path;
  if (path.startsWith("/") && !path.startsWith("//")) {
    const url = new URL(path, "https://openbot.run");
    const isEntityAppPath = url.pathname === ENTITY_LINK_WEB_PATH && hasEntityLinkParams(url.search);
    if (
      url.pathname !== "/join" &&
      !url.pathname.startsWith("/plugins/") &&
      !url.pathname.startsWith(POKEBOTS_AGENT_TEMPLATE_PATH_PREFIX) &&
      !isEntityAppPath
    )
      return path;
    path = url.toString();
  }
  return `/incoming-link?request=${rememberIncomingLink(parseIncomingLink(path))}`;
}
