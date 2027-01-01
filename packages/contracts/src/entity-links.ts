/**
 * Shareable deep links to a Pokebots server (host), bot (agent), session (side thread), or channel.
 *
 * ```
 * https://app.pokebots.xyz/app?host=<serverId>
 * https://app.pokebots.xyz/app?host=<serverId>&bot=<agentId>
 * https://app.pokebots.xyz/app?host=<serverId>&bot=<agentId>&session=<sessionId>
 * https://app.pokebots.xyz/app?host=<serverId>&channel=<channelId>
 * openbot://open?host=<serverId>&bot=<agentId>&session=<sessionId>
 * ```
 *
 * Web links point to `/app` with query parameters because `/app` is the single web client route
 * served by `app.pokebots.xyz` and `openbot.run`, so direct navigation never 404s. The query names
 * (`host`, `bot`, `session`, `channel`) are distinct from `/app` invite (`api`, `server`,
 * `fingerprint`, `invite`), agent template (`agent`), plugin (`plugin`), marketplace
 * (`marketplaceAgent`, `marketplaceSkill`), and Web Push (`pushServer`, `pushAgent`, `pushChannel`)
 * parameters so none of those flows are shadowed.
 *
 * The `openbot://open?...` form opens the desktop app directly and enables a one-tap "Open in App"
 * handoff from iOS Safari to the native iOS app without requiring a paid Apple Developer account or
 * Universal Links entitlements.
 */

import { isAppLinkProtocol, WEB_BUTTON_LINK_SCHEME } from "./link-schemes";

export const POKEBOTS_WEB_APP_ORIGIN = "https://app.pokebots.xyz";
export const OPENBOT_WEB_APP_ORIGIN = "https://openbot.run";
export const ENTITY_LINK_WEB_PATH = "/app";
export const ENTITY_LINK_SCHEME_HOST = "open";

export const ENTITY_LINK_PARAMS = {
  server: "host",
  agent: "bot",
  session: "session",
  channel: "channel",
} as const;

export const ENTITY_LINK_PARAM_LIST: readonly string[] = Object.values(ENTITY_LINK_PARAMS);

/** Alternate query names accepted on app-scheme `open?...` links for ergonomics. */
const CUSTOM_SCHEME_PARAM_ALIASES = {
  server: ["host", "server"],
  agent: ["bot", "agent"],
  session: ["session", "thread", "task"],
  channel: ["channel"],
} as const;

const ALLOWED_WEB_ORIGINS: ReadonlySet<string> = new Set([POKEBOTS_WEB_APP_ORIGIN, OPENBOT_WEB_APP_ORIGIN]);

/**
 * Entity identifiers (host ids, agent ids, task/thread ids, channel ids): letters, digits, dots,
 * underscores, and hyphens, up to 128 characters. No slashes, spaces, or path traversal segments.
 */
const ENTITY_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/u;

export interface EntityLinkTarget {
  serverId?: string | null | undefined;
  agentId?: string | null | undefined;
  sessionId?: string | null | undefined;
  channelId?: string | null | undefined;
}

export interface ParsedEntityLink {
  serverId: string | null;
  agentId: string | null;
  sessionId: string | null;
  channelId: string | null;
}

export interface EntityLinkOptions {
  /** Additional HTTPS or loopback web origins accepted alongside `app.pokebots.xyz` and `openbot.run`. */
  allowedOrigins?: readonly string[] | undefined;
  /** Allow `http://localhost:<port>` and `http://127.0.0.1:<port>` origins during local development. */
  allowLocalDevelopmentOrigin?: boolean | undefined;
}

export function isEntityLinkId(value: string): boolean {
  return value !== "." && value !== ".." && ENTITY_ID_PATTERN.test(value);
}

export function isEntityLinkShareOrigin(origin: string, options: EntityLinkOptions = {}): boolean {
  if (ALLOWED_WEB_ORIGINS.has(origin)) return true;
  if (options.allowedOrigins?.includes(origin)) return true;
  try {
    const url = new URL(origin);
    if (url.origin !== origin) return false;
    if (
      options.allowLocalDevelopmentOrigin === true &&
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Validates and normalizes an entity link target. Throws if empty or structurally invalid. */
export function normalizeEntityLinkTarget(target: EntityLinkTarget): ParsedEntityLink {
  const serverId = cleanOptionalId(target.serverId);
  const agentId = cleanOptionalId(target.agentId);
  const sessionId = cleanOptionalId(target.sessionId);
  const channelId = cleanOptionalId(target.channelId);

  if (!serverId && !agentId && !channelId) {
    throw new Error("The Pokebots link is invalid.");
  }
  if (sessionId && !agentId) {
    throw new Error("The Pokebots link is invalid.");
  }
  if (agentId && channelId) {
    throw new Error("The Pokebots link is invalid.");
  }

  return { serverId, agentId, sessionId, channelId };
}

/** The `/app?...` path for a web client entity link, on the current origin. */
export function createWebAppEntityPath(target: EntityLinkTarget): string {
  const normalized = normalizeEntityLinkTarget(target);
  const query = new URLSearchParams();
  writeEntityParams(query, normalized);
  return `${ENTITY_LINK_WEB_PATH}?${query.toString()}`;
}

/** The shareable HTTPS link for a server, bot, session, or channel. */
export function createEntityShareUrl(
  target: EntityLinkTarget,
  origin: string = POKEBOTS_WEB_APP_ORIGIN,
  options: EntityLinkOptions = {},
): string {
  if (!isEntityLinkShareOrigin(origin, options)) {
    throw new Error("The Pokebots link origin is invalid.");
  }
  return `${origin}${createWebAppEntityPath(target)}`;
}

/** The custom-scheme link (`openbot://open?...`) for desktop and iOS/Android native app handoff. */
export function createPokebotsEntityUrl(target: EntityLinkTarget): string {
  const normalized = normalizeEntityLinkTarget(target);
  const url = new URL(`${WEB_BUTTON_LINK_SCHEME}://${ENTITY_LINK_SCHEME_HOST}`);
  writeEntityParams(url.searchParams, normalized);
  return url.toString();
}

/** Whether a `/app` query string contains any entity link parameter. */
export function hasEntityLinkParams(search: string): boolean {
  const params = new URLSearchParams(search);
  return ENTITY_LINK_PARAM_LIST.some((param) => params.has(param));
}

/**
 * Reads an entity link from a `/app` query string, ignoring unrelated query parameters.
 * Returns `null` when no entity parameters are present or when they are invalid.
 */
export function entityLinkFromWebAppSearch(search: string): ParsedEntityLink | null {
  const params = new URLSearchParams(search);
  if (!ENTITY_LINK_PARAM_LIST.some((param) => params.has(param))) return null;
  const serverId = readSingleParam(params, [ENTITY_LINK_PARAMS.server]);
  const agentId = readSingleParam(params, [ENTITY_LINK_PARAMS.agent]);
  const sessionId = readSingleParam(params, [ENTITY_LINK_PARAMS.session]);
  const channelId = readSingleParam(params, [ENTITY_LINK_PARAMS.channel]);
  if (serverId === INVALID || agentId === INVALID || sessionId === INVALID || channelId === INVALID) {
    return null;
  }
  try {
    return normalizeEntityLinkTarget({ serverId, agentId, sessionId, channelId });
  } catch {
    return null;
  }
}

/**
 * Parses an entity deep link in either web (`https://app.pokebots.xyz/app?...`,
 * `https://openbot.run/app?...`) or custom-scheme (`openbot://open?...`, `pokebots://open?...`)
 * form. Throws on any unrecognized or invalid URL.
 */
export function parseEntityLinkUrl(value: string, options: EntityLinkOptions = {}): ParsedEntityLink {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The Pokebots link is invalid.");
  }

  const isCustomScheme =
    isAppLinkProtocol(url.protocol) &&
    url.hostname === ENTITY_LINK_SCHEME_HOST &&
    (url.pathname === "" || url.pathname === "/");
  const isWebLink =
    (url.protocol === "https:" || (options.allowLocalDevelopmentOrigin === true && url.protocol === "http:")) &&
    isEntityLinkShareOrigin(url.origin, options) &&
    url.pathname === ENTITY_LINK_WEB_PATH;

  if (
    (!isCustomScheme && !isWebLink) ||
    url.username !== "" ||
    url.password !== "" ||
    (!options.allowLocalDevelopmentOrigin && url.port !== "") ||
    url.hash !== ""
  ) {
    throw new Error("The Pokebots link is invalid.");
  }

  const allowedKeys = new Set<string>(
    isCustomScheme ? Object.values(CUSTOM_SCHEME_PARAM_ALIASES).flat() : ENTITY_LINK_PARAM_LIST,
  );
  for (const key of url.searchParams.keys()) {
    if (!allowedKeys.has(key)) {
      throw new Error("The Pokebots link is invalid.");
    }
  }

  const serverId = readSingleParam(
    url.searchParams,
    isCustomScheme ? CUSTOM_SCHEME_PARAM_ALIASES.server : [ENTITY_LINK_PARAMS.server],
  );
  const agentId = readSingleParam(
    url.searchParams,
    isCustomScheme ? CUSTOM_SCHEME_PARAM_ALIASES.agent : [ENTITY_LINK_PARAMS.agent],
  );
  const sessionId = readSingleParam(
    url.searchParams,
    isCustomScheme ? CUSTOM_SCHEME_PARAM_ALIASES.session : [ENTITY_LINK_PARAMS.session],
  );
  const channelId = readSingleParam(
    url.searchParams,
    isCustomScheme ? CUSTOM_SCHEME_PARAM_ALIASES.channel : [ENTITY_LINK_PARAMS.channel],
  );

  if (serverId === INVALID || agentId === INVALID || sessionId === INVALID || channelId === INVALID) {
    throw new Error("The Pokebots link is invalid.");
  }

  return normalizeEntityLinkTarget({ serverId, agentId, sessionId, channelId });
}

export function isEntityLinkUrl(value: string, options: EntityLinkOptions = {}): boolean {
  try {
    parseEntityLinkUrl(value, options);
    return true;
  } catch {
    return false;
  }
}

const INVALID = Symbol("invalid");

function readSingleParam(params: URLSearchParams, names: readonly string[]): string | null | typeof INVALID {
  let found: string | null = null;
  for (const name of names) {
    const values = params.getAll(name);
    if (values.length > 1) return INVALID;
    if (values.length === 1) {
      if (found !== null) return INVALID;
      const value = values[0] ?? "";
      if (!isEntityLinkId(value)) return INVALID;
      found = value;
    }
  }
  return found;
}

function cleanOptionalId(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isEntityLinkId(value)) {
    throw new Error("The Pokebots link is invalid.");
  }
  return value;
}

function writeEntityParams(params: URLSearchParams, target: ParsedEntityLink): void {
  if (target.serverId) params.set(ENTITY_LINK_PARAMS.server, target.serverId);
  if (target.channelId) params.set(ENTITY_LINK_PARAMS.channel, target.channelId);
  else if (target.agentId) {
    params.set(ENTITY_LINK_PARAMS.agent, target.agentId);
    if (target.sessionId) params.set(ENTITY_LINK_PARAMS.session, target.sessionId);
  }
}
