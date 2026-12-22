import type {
  AgentStatus,
  ClientAgentModelOption,
  ClientAgentSummary,
  ConversationReadState,
} from "@pokebots/contracts/ipc";

/** How long a loaded agent list waits for a late status before the workspace opens without it. */
const STATUS_GRACE_MS = 1000;
/** The wait before a failed status read repeats: 1, 2, 4 and 8 seconds, then 15 seconds each time. */
const STATUS_RETRY_MS = 1000;
const STATUS_RETRY_LIMIT_MS = 15_000;
/** Up to this fraction of a wait is added at random, so the clients of one host do not read together. */
const STATUS_RETRY_JITTER = 0.2;

export interface ServerWorkspaceReadsInput {
  isCurrent: () => boolean;
  /**
   * Set for a joined server: a late or failed status does not hold or fail the workspace. The read
   * repeats, and this gets the answer after `onWorkspaceReady` gave no status.
   */
  onLateStatus?: (status: AgentStatus) => void;
  /** False once a status event of the host gave the status. An event is newer than a late read, so the read stops. */
  statusMissing?: () => boolean;
  getStatus: () => Promise<AgentStatus>;
  listModels: () => Promise<ClientAgentModelOption[]>;
  listAgents: () => Promise<ClientAgentSummary[]>;
  listConversationReads: () => Promise<Record<string, ConversationReadState> | null>;
  onWorkspaceReady: (result: {
    /** Null when the host did not answer in time. The last known status stays. */
    status: AgentStatus | null;
    agents: ClientAgentSummary[];
    reads: Record<string, ConversationReadState> | null;
    models: ClientAgentModelOption[] | null;
    readsDurationMs: number;
  }) => void;
  onModelsReady: (models: ClientAgentModelOption[], latestAgents: ClientAgentSummary[] | null) => void;
  onModelsError?: (error: unknown) => void;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Reads the status until the host gives it. Null when `wanted` ends first. */
async function readStatusUntilAnswered(
  getStatus: () => Promise<AgentStatus>,
  wanted: () => boolean,
): Promise<AgentStatus | null> {
  for (let attempt = 0; wanted(); attempt += 1) {
    try {
      return await getStatus();
    } catch {
      // The agents came, so the link works. Only this answer is missing.
      const delay = Math.min(STATUS_RETRY_MS * 2 ** attempt, STATUS_RETRY_LIMIT_MS);
      await wait(delay + delay * STATUS_RETRY_JITTER * Math.random());
    }
  }
  return null;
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

  const onLateStatus = input.onLateStatus;
  let failed = false;
  const statusWanted = () => !failed && input.isCurrent() && (input.statusMissing?.() ?? true);
  const statusRead = onLateStatus ? readStatusUntilAnswered(input.getStatus, statusWanted) : input.getStatus();
  const roster = Promise.all([
    input.listAgents().catch((error: unknown) => {
      // The next load reads the status again.
      failed = true;
      throw error;
    }),
    input.listConversationReads().catch(() => null),
  ]);
  const [status, [agents, reads]] = await Promise.all([
    onLateStatus ? Promise.race([statusRead, roster.then(() => wait(STATUS_GRACE_MS)).then(() => null)]) : statusRead,
    roster,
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
  if (onLateStatus && status === null)
    void statusRead.then((late) => {
      if (late && statusWanted()) onLateStatus(late);
    });
  void modelsPromise;
}
