/**
 * The names of Pokebots' own tool servers, tools and managed skills, as agents see them. Each one had
 * an OpenBot name before. Agents are told only the new names. The old names still work where a name is
 * read, because saved chats, routines, skills and custom instructions, provider sessions from before
 * the update, and hosts, runners and computers of an earlier release use them. Do not remove an old
 * name while a release in the support window writes it.
 */
export const TOOL_NAMESPACE = "pokebots";
export const BROWSER_TOOL_NAMESPACE = "pokebots_browser";
export const LEGACY_TOOL_NAMESPACE = "openbot";
export const LEGACY_BROWSER_TOOL_NAMESPACE = "openbot_browser";

/** What `pokebots_<name>` was: the start of a user's MCP server name as some providers get it. */
export const MCP_SERVER_PREFIX = "pokebots_";
export const LEGACY_MCP_SERVER_PREFIX = "openbot_";

const CURRENT_NAMESPACE: ReadonlyMap<string, string> = new Map([
  [LEGACY_TOOL_NAMESPACE, TOOL_NAMESPACE],
  [LEGACY_BROWSER_TOOL_NAMESPACE, BROWSER_TOOL_NAMESPACE],
]);
const LEGACY_NAMESPACE: ReadonlyMap<string, string> = new Map([
  [TOOL_NAMESPACE, LEGACY_TOOL_NAMESPACE],
  [BROWSER_TOOL_NAMESPACE, LEGACY_BROWSER_TOOL_NAMESPACE],
]);

/** The current name of a namespace: `openbot` is `pokebots`. Any other name stays. */
export function canonicalToolNamespace(namespace: string): string {
  return CURRENT_NAMESPACE.get(namespace) ?? namespace;
}

/** The name that an earlier release knows a namespace by: `pokebots` is `openbot`. */
export function legacyToolNamespace(namespace: string): string {
  return LEGACY_NAMESPACE.get(namespace) ?? namespace;
}

/** A qualified name, such as `openbot.send_message`, with its current namespace. */
export function canonicalToolName(name: string): string {
  const dot = name.indexOf(".");
  if (dot < 0) return name;
  return `${canonicalToolNamespace(name.slice(0, dot))}${name.slice(dot)}`;
}

/** An MCP name, such as `mcp__openbot__send_message`, with its current server name. */
export function canonicalMcpToolName(name: string): string {
  return name.replace(/^mcp__(openbot|openbot_browser)__/u, (_match, namespace: string) => {
    return `mcp__${canonicalToolNamespace(namespace)}__`;
  });
}

/** The user's server name inside `pokebots_<name>` or `openbot_<name>`, or null without a prefix. */
export function withoutMcpServerPrefix(name: string): string | null {
  for (const prefix of [MCP_SERVER_PREFIX, LEGACY_MCP_SERVER_PREFIX])
    if (name.startsWith(prefix)) return name.slice(prefix.length);
  return null;
}

/** The managed skills that had an OpenBot name, by that name. */
const RENAMED_SKILLS: ReadonlyMap<string, string> = new Map([
  ["openbot-data", "pokebots-data"],
  ["openbot-site-hosting", "pokebots-site-hosting"],
  ["openbot-skill-creator", "pokebots-skill-creator"],
]);

export function canonicalSkillSlug(slug: string): string {
  return RENAMED_SKILLS.get(slug) ?? slug;
}

/** The old slug of each renamed managed skill. */
export const LEGACY_SKILL_SLUGS: ReadonlyMap<string, string> = new Map(
  [...RENAMED_SKILLS].map(([legacy, current]) => [current, legacy]),
);
