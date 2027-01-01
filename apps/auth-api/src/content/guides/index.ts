// Slug to guide body, on the same terms as the news bodies: eager, so the prose
// is in the server's HTML rather than arriving after hydration.

import type { ArticleBody } from "../body";
import { AgenticAIDefinition } from "./agentic-ai-definition";
import { AIAgentWorkflow } from "./ai-agent-workflow";
import { AIAgentsExamples } from "./ai-agents-examples";
import { AIAgentsVsAgenticAI } from "./ai-agents-vs-agentic-ai";
import { AITeammatesVsAIChatbots } from "./ai-teammates-vs-ai-chatbots";
import { AIWorkspaceVsChat } from "./ai-workspace-vs-chat";
import { ImportGrokBotAgents } from "./import-grok-bot-agents";
import { ImportHermesAgents } from "./import-hermes-agents";
import { InstallPokebotsVPS } from "./install-openbot-vps";
import { PokebotsHostedServers } from "./openbot-hosted-servers";
import { Pokebots101 } from "./pokebots-101";
import { PokebotsMarketplace } from "./pokebots-marketplace";
import { WhatAreAIAgents } from "./what-are-ai-agents";
import { WtfIsPokebots } from "./wtf-is-pokebots";

export const GUIDE_BODIES: Readonly<Record<string, ArticleBody>> = {
  "ai-agent-workflow": AIAgentWorkflow,
  "ai-teammates-vs-ai-chatbots": AITeammatesVsAIChatbots,
  "ai-workspace-vs-chat": AIWorkspaceVsChat,
  "install-openbot-vps": InstallPokebotsVPS,
  "import-hermes-agents": ImportHermesAgents,
  "import-grok-bot-agents": ImportGrokBotAgents,
  "ai-agents-examples": AIAgentsExamples,
  "ai-agents-vs-agentic-ai": AIAgentsVsAgenticAI,
  "agentic-ai-definition": AgenticAIDefinition,
  "what-are-ai-agents": WhatAreAIAgents,
  "pokebots-101": Pokebots101,
  "openbot-hosted-servers": PokebotsHostedServers,
  "pokebots-marketplace": PokebotsMarketplace,
  "wtf-is-pokebots": WtfIsPokebots,
};
