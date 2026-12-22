// Frozen optional workspace-bootstrap-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: a signed-in member can read
// the host's workspace bootstrap state in one POST: agent status, provider model sources, agent
// summaries, agent avatar colors, agent chat colors, member conversation reads, and sidebar layout
// with folders. Each field keeps the exact bounds, visibility rules, and wire projection of its
// separate route. Widening any of it needs a second capability string.
import {
  type AgentStatus,
  decodeProviderModelSources,
  isAgentStatus,
  type ProviderModelSourceEntry,
} from "../ipc-agent-status";
import { type ClientAgentSummary, isClientAgentSummary } from "../ipc-agents";
import { type ConversationReadState, isConversationReadState } from "../ipc-conversations";
import { isSidebarLayoutSnapshot, type SidebarLayoutSnapshot } from "../ipc-sidebar-layout";
import { isDynamicRecord } from "../runtime-values";
import { TEAM_API_ROUTES } from "../team-api-routes";
import { type AdminDecoder, adminRoute, empty, type OptionalRouteCodec } from "./admin-wire";
import { AGENT_COLORS_CODECS, AGENT_COLORS_ROUTES, type AgentColorsSnapshot } from "./agent-colors-v1";
import { CHAT_COLORS_CODECS, CHAT_COLORS_ROUTES } from "./chat-colors-v1";
import { WORKSPACE_BOOTSTRAP_CAPABILITY } from "./current";
import { PROVIDER_MODEL_SOURCE_CODECS, PROVIDER_MODEL_SOURCE_ROUTES } from "./provider-model-source-v1";
import { SIDEBAR_FOLDERS_CODECS, SIDEBAR_FOLDERS_ROUTES } from "./sidebar-folders-v1";
import { decodeTeamProtocolV8CurrentHttpResponse, encodeTeamProtocolV8CurrentHttpResponse } from "./v8-adapter";
import type { TeamProtocolV2Json } from "./webrtc-framing";

export { WORKSPACE_BOOTSTRAP_CAPABILITY };
export const WORKSPACE_BOOTSTRAP_ROUTES = {
  read: "/v1/workspace/bootstrap",
} as const;

function requireCodec(map: ReadonlyMap<string, OptionalRouteCodec>, path: string): OptionalRouteCodec {
  const codec = map.get(path);
  if (!codec) throw new Error(`Missing optional route codec for ${path}.`);
  return codec;
}

const modelSourcesCodec = requireCodec(PROVIDER_MODEL_SOURCE_CODECS, PROVIDER_MODEL_SOURCE_ROUTES.list);
const agentColorsCodec = requireCodec(AGENT_COLORS_CODECS, AGENT_COLORS_ROUTES.read);
const chatColorsCodec = requireCodec(CHAT_COLORS_CODECS, CHAT_COLORS_ROUTES.read);
const sidebarFoldersCodec = requireCodec(SIDEBAR_FOLDERS_CODECS, SIDEBAR_FOLDERS_ROUTES.read);

function projectV8Get(path: string, value: unknown): TeamProtocolV2Json {
  const encoded = encodeTeamProtocolV8CurrentHttpResponse("GET", path, 200, value, {
    preserveSemanticTags: true,
    agentPendingRuntime: true,
  });
  return JSON.parse(JSON.stringify(decodeTeamProtocolV8CurrentHttpResponse("GET", path, 200, JSON.parse(encoded))));
}

const bootstrapResponse: AdminDecoder = (input) => {
  if (!isDynamicRecord(input)) throw new Error("Invalid workspace bootstrap.");
  const status = projectV8Get(TEAM_API_ROUTES.agents.status, input.status);
  const sources = modelSourcesCodec.response(200, { sources: input.modelSources });
  const agents = projectV8Get(TEAM_API_ROUTES.agents.all, input.agents);
  const agentColors = agentColorsCodec.response(200, input.agentColors);
  const chatColors = chatColorsCodec.response(200, { agents: input.agentChatColors, members: [] });
  const conversationReads = projectV8Get(TEAM_API_ROUTES.agents.conversationReads, input.conversationReads);
  const sidebarLayout = sidebarFoldersCodec.response(200, input.sidebarLayout);
  if (
    !isDynamicRecord(sources) ||
    sources.sources === undefined ||
    !isDynamicRecord(chatColors) ||
    chatColors.agents === undefined
  )
    throw new Error("Invalid workspace bootstrap.");
  return {
    status,
    modelSources: sources.sources,
    agents,
    agentColors,
    agentChatColors: chatColors.agents,
    conversationReads,
    sidebarLayout,
  };
};

export const WORKSPACE_BOOTSTRAP_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [WORKSPACE_BOOTSTRAP_ROUTES.read, adminRoute(empty, bootstrapResponse)],
]);

export interface WorkspaceBootstrap {
  status: AgentStatus;
  modelSources: ProviderModelSourceEntry[];
  agents: ClientAgentSummary[];
  agentColors: AgentColorsSnapshot;
  agentChatColors: Array<{ agentId: string; color: `#${string}` }>;
  conversationReads: Record<string, ConversationReadState>;
  sidebarLayout: SidebarLayoutSnapshot;
}

const COLOR_PATTERN = /^#[0-9a-f]{6}$/;

function isAgentColorEntries(value: unknown): value is Array<{ agentId: string; color: `#${string}` }> {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        isDynamicRecord(entry) &&
        typeof entry.agentId === "string" &&
        typeof entry.color === "string" &&
        COLOR_PATTERN.test(entry.color),
    )
  );
}

export function isWorkspaceBootstrap(value: unknown): value is WorkspaceBootstrap {
  if (!isDynamicRecord(value)) return false;
  if (!isAgentStatus(value.status)) return false;
  try {
    decodeProviderModelSources({ sources: value.modelSources });
  } catch {
    return false;
  }
  if (!Array.isArray(value.agents) || !value.agents.every(isClientAgentSummary)) return false;
  if (!isDynamicRecord(value.agentColors) || !isAgentColorEntries(value.agentColors.agents)) return false;
  if (!isAgentColorEntries(value.agentChatColors)) return false;
  if (
    !isDynamicRecord(value.conversationReads) ||
    !Object.values(value.conversationReads).every(isConversationReadState)
  )
    return false;
  if (!isSidebarLayoutSnapshot(value.sidebarLayout)) return false;
  return true;
}
