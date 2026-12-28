import type { TeamMemberSummary } from "@pokebots/contracts/ipc";
import { isBoolean, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { AGENT_IMPORT_ROUTES } from "@pokebots/contracts/team-protocol/agent-import-v1";
import { AGENT_INSTRUCTIONS_ROUTES } from "@pokebots/contracts/team-protocol/agent-instructions-v1";
import { ROUTINES_ONCE_ROUTES } from "@pokebots/contracts/team-protocol/routines-once-v1";
import { SKILLS_ADMIN_ROUTES } from "@pokebots/contracts/team-protocol/skills-admin-v1";
import { WORKSPACE_DIRECTORY_ROUTES } from "@pokebots/contracts/team-protocol/workspace-directory-v1";
import { PreferenceStore } from "./preference-file";

/**
 * Marks the compatibility answer of the local access listener. It is not in the Team API capability
 * registry: a registered name is one that every host offers and every client sends, and the protocol 9
 * list is full. No peer negotiates this name; it only tells a local program which listener answered.
 */
export const LOCAL_ACCESS_CAPABILITY = "local-access-v1";

/** The name of the caller in the places that show who did a change, such as an agent import. */
const LOCAL_ACCESS_NAME = "Bot OS (this computer)";

/**
 * The caller of a request that the local access listener authenticated. No sign-in gives it, and
 * `TeamStore` does not know it: a stored member would take a seat, show in the member lists, and be
 * disabled by the account sync. The routes get this object, never an ID to look up, so a stored member
 * who has the same ID keeps their own role. The ID can be in the records of what the caller did, such as
 * the events and receipts of an import. It is a label there and gives no access.
 */
export const LOCAL_ACCESS_PRINCIPAL: Readonly<TeamMemberSummary> = Object.freeze({
  id: "local-access",
  username: "local-access",
  email: null,
  name: LOCAL_ACCESS_NAME,
  role: "admin",
  createdAt: new Date(0).toISOString(),
  disabled: false,
});

interface LocalAccessPreference {
  enabled: boolean;
  /** Made when the switch goes on for the first time, then kept. It names this profile to a local program. */
  serverId: string | null;
}

export type LocalAccessPreferenceStore = PreferenceStore<LocalAccessPreference>;

const SERVER_ID = /^local-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

/** A damaged file reads as off. */
export function createLocalAccessPreferenceStore(path: string): LocalAccessPreferenceStore {
  return new PreferenceStore<LocalAccessPreference>({
    path,
    defaultValue: { enabled: false, serverId: null },
    decode: (parsed) => {
      if (!isDynamicRecord(parsed) || parsed.version !== 1 || !isBoolean(parsed.enabled)) return null;
      if (!isString(parsed.serverId) || !SERVER_ID.test(parsed.serverId)) return null;
      return { enabled: parsed.enabled, serverId: parsed.serverId };
    },
  });
}

/** What the listener checks in the body before the routes get it. */
export type LocalAccessBodyRule = "agent-profile" | "agent-owner" | "agents-only";

interface LocalAccessRoute {
  method: string;
  path: string | RegExp;
  body?: LocalAccessBodyRule;
}

// An ID with a character that a URL must escape is not one of ours. So an escaped slash or an escaped
// letter never passes, and there is one spelling for each allowed path.
const ID = "[A-Za-z0-9_][A-Za-z0-9_.~:-]*";
const agentPath = (suffix = "") => new RegExp(`^/v1/agents/${ID}${suffix}$`, "u");

/** Every request that a local program can make. A path that is not here does not reach the Team API routes. */
const LOCAL_ACCESS_ROUTES: readonly LocalAccessRoute[] = [
  { method: "GET", path: TEAM_API_ROUTES.compatibility },
  { method: "GET", path: TEAM_API_ROUTES.agents.all },
  { method: "PATCH", path: agentPath(), body: "agent-profile" },
  { method: "GET", path: agentPath("/memories") },
  { method: "POST", path: agentPath("/memories") },
  { method: "PATCH", path: agentPath(`/memories/${ID}`) },
  { method: "DELETE", path: agentPath(`/memories/${ID}`) },
  { method: "GET", path: agentPath("/routines") },
  { method: "POST", path: agentPath("/routines") },
  { method: "PATCH", path: agentPath(`/routines/${ID}`) },
  { method: "DELETE", path: agentPath(`/routines/${ID}`) },
  { method: "GET", path: agentPath("/conversation-page") },
  { method: "POST", path: ROUTINES_ONCE_ROUTES.list, body: "agent-owner" },
  { method: "POST", path: ROUTINES_ONCE_ROUTES.create, body: "agent-owner" },
  { method: "POST", path: ROUTINES_ONCE_ROUTES.update, body: "agent-owner" },
  { method: "POST", path: AGENT_IMPORT_ROUTES.stage },
  { method: "POST", path: AGENT_IMPORT_ROUTES.apply, body: "agents-only" },
  { method: "POST", path: AGENT_INSTRUCTIONS_ROUTES.read },
  { method: "POST", path: AGENT_INSTRUCTIONS_ROUTES.save },
  { method: "POST", path: SKILLS_ADMIN_ROUTES.list },
  { method: "POST", path: SKILLS_ADMIN_ROUTES.uninstall },
  { method: "POST", path: WORKSPACE_DIRECTORY_ROUTES.list },
  { method: "GET", path: TEAM_API_ROUTES.workspaceFiles },
];

/**
 * The allowed route of a request, or null. `target` is parsed as `TeamApiServer` parses it, so both
 * decide on the same path. Its path must already be in the form that the parser gives, so `/v1/x/../agents`,
 * `/\\host/v1/agents` and a target with a fragment are refused: no program needs them.
 */
export function localAccessRoute(
  method: string,
  target: string,
): { path: string; body: LocalAccessBodyRule | null } | null {
  if (target.includes("#")) return null;
  let path: string;
  try {
    path = new URL(target, "http://127.0.0.1").pathname;
  } catch {
    return null;
  }
  if (path !== target.split("?", 1)[0]) return null;
  if (method === "GET" && path === TEAM_API_ROUTES.identity) return { path, body: null };
  const route = LOCAL_ACCESS_ROUTES.find(
    (candidate) =>
      candidate.method === method &&
      (typeof candidate.path === "string" ? candidate.path === path : candidate.path.test(path)),
  );
  return route ? { path, body: route.body ?? null } : null;
}

const AGENT_PROFILE_FIELDS: ReadonlySet<string> = new Set(["name", "description"]);

/** What is wrong with a body under `rule`, or null. */
export function localAccessBodyIssue(rule: LocalAccessBodyRule, value: unknown): string | null {
  if (!isDynamicRecord(value) || Array.isArray(value)) return "A valid JSON object is required.";
  if (rule === "agent-profile")
    return Object.keys(value).every((key) => AGENT_PROFILE_FIELDS.has(key))
      ? null
      : "Only name and description can change here.";
  if (rule === "agents-only")
    return Array.isArray(value.channelKeys) && value.channelKeys.length === 0
      ? null
      : "An import cannot make channels here. Send an empty channelKeys list.";
  // The once routes also serve the routines of channels, which the switch does not give.
  return isDynamicRecord(value.owner) && value.owner.kind === "agent" ? null : "The owner must be an agent.";
}
