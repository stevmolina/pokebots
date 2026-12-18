import type {
  AgentStatus,
  ClientAgentModelOption,
  ClientAgentSummary,
  ConversationReadState,
} from "@pokebots/contracts/ipc";

export interface ServerWorkspaceReadsInput {
  isCurrent: () => boolean;
  getStatus: () => Promise<AgentStatus>;
  listModels: () => Promise<ClientAgentModelOption[]>;
  listAgents: () => Promise<ClientAgentSummary[]>;
  listConversationReads: () => Promise<Record<string, ConversationReadState> | null>;
  onWorkspaceReady: (result: {
    status: AgentStatus;
    agents: ClientAgentSummary[];
    reads: Record<string, ConversationReadState> | null;
    models: ClientAgentModelOption[] | null;
    readsDurationMs: number;
  }) => void;
  onModelsReady: (models: ClientAgentModelOption[], latestAgents: ClientAgentSummary[] | null) => void;
  onModelsError?: (error: unknown) => void;
}

/**
 * Loads the critical workspace reads (`getStatus`, `listAgents`, `listConversationReads`) without
 * waiting on `listModels`, which runs in parallel and applies its result in the background.
 */
export async function loadServerWorkspaceReads(input: ServerWorkspaceReadsInput): Promise<void> {
  const readsStartedAt = Date.now();
  let latestAgents: ClientAgentSummary[] | null = null;
  let resolvedModels: ClientAgentModelOption[] | null = null;

  const modelsPromise = input.listModels().then(
    (models) => {
      if (!input.isCurrent()) return;
      resolvedModels = models;
      input.onModelsReady(models, latestAgents);
    },
    (error) => {
      input.onModelsError?.(error);
    },
  );

  const [status, agents, reads] = await Promise.all([
    input.getStatus(),
    input.listAgents(),
    input.listConversationReads().catch(() => null),
  ]);
  const readsDurationMs = Date.now() - readsStartedAt;
  if (!input.isCurrent()) return;

  latestAgents = agents;
  input.onWorkspaceReady({
    status,
    agents,
    reads,
    models: resolvedModels,
    readsDurationMs,
  });
  void modelsPromise;
}
