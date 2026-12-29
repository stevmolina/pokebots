// Frozen optional agent-thread-account-v1 wire contract (Pokebots).
//
// What it grants, recorded here because freezing it makes it permanent: an owner or admin who can send a
// message to an agent chooses the provider account that one of its side threads runs on, apart from the
// account of the agent and of its other threads. An account belongs to the person who signed it in, as in
// `provider-accounts-v1`, so another member gets 403 on every route here and never gets an account id. A
// hidden agent is not found (404). A host that grants this also grants `agent-thread-runtime-v1` and
// `provider-accounts-v1`; the frozen routes of those keep their fields and do not name the account of a
// thread.
//
// `list` names the threads of the agents in `agentIds` that have an account of their own: `accountId` for
// the runtime of the thread, and `pendingAccountId` for the change that waits (`agent-thread-pending-runtime-v1`).
// `default` is the provider's own sign-in. A thread that it does not name has no account of its own. An
// agent that the peer cannot see is left out.
// `update` sets the runtime of one thread with its account: null removes the thread's own account. It names
// the provider and the model too, because an account belongs to a provider. While the thread works, the
// change waits for its next turn. The host refuses an account that it does not have (409), and an account
// for a thread that runs on another computer (409). It never uses another account in its place: a thread
// whose account was removed fails its turn until a person chooses again.
// `start` starts a side thread as `agent-thread-runtime-v1` does, on that account from its first turn.
// `agent-thread-runtime-v1` returns the thread to its agent (`inherit`), and with it to the agent's account.
// There, a change that keeps the provider also keeps the account of the thread, and a change of the
// provider removes it. Every route is a POST with its ids in the body. Widening any of it needs a second
// capability string.
import type { AgentTask, AgentTaskRuntime, AgentTasksSnapshot } from "../ipc-agent-tasks";
import { isDynamicRecord, isString } from "../runtime-values";
import {
  type AdminDecoder,
  adminRoute,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  string,
} from "./admin-wire";
import {
  AGENT_THREAD_RUNTIME_CODECS,
  AGENT_THREAD_RUNTIME_ROUTES,
  THREAD_RUNTIME_FIELDS,
} from "./agent-thread-runtime-v1";
import { PROVIDER_ACCOUNT_ID } from "./provider-accounts-v1";

export const AGENT_THREAD_ACCOUNT_CAPABILITY = "agent-thread-account-v1";
export const AGENT_THREAD_ACCOUNT_ROUTES = {
  list: "/v1/agent-thread-account/list",
  update: "/v1/agent-thread-account/update",
  start: "/v1/agent-thread-account/start",
} as const;

/** The most agents that one `list` names: the most of one `agent-tasks-summaries-v1` page. */
export const AGENT_THREAD_ACCOUNT_AGENTS = 1_000;
/** The most threads that one `list` answers. A page of thread lists carries fewer than this. */
export const AGENT_THREAD_ACCOUNT_LIMIT = 1_000;

const exact =
  (required: Record<string, AdminDecoder>, optional: Record<string, AdminDecoder> = {}): AdminDecoder =>
  (input) => {
    if (
      !isDynamicRecord(input) ||
      Object.keys(input).some((key) => !Object.hasOwn(required, key) && !Object.hasOwn(optional, key))
    )
      throw new Error("Invalid agent thread account request.");
    return fields(required, optional)(input);
  };

const startCodec = AGENT_THREAD_RUNTIME_CODECS.get(AGENT_THREAD_RUNTIME_ROUTES.start);
if (!startCodec) throw new Error("Missing thread runtime start codec.");

const entry = fields(
  { agentId: identifier, taskId: identifier },
  { accountId: PROVIDER_ACCOUNT_ID, pendingAccountId: PROVIDER_ACCOUNT_ID },
);

export const AGENT_THREAD_ACCOUNT_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_THREAD_ACCOUNT_ROUTES.list,
    adminRoute(
      exact({ agentIds: list(identifier, AGENT_THREAD_ACCOUNT_AGENTS) }),
      fields({ threads: list(entry, AGENT_THREAD_ACCOUNT_LIMIT) }),
    ),
  ],
  [
    AGENT_THREAD_ACCOUNT_ROUTES.update,
    adminRoute(
      exact(
        {
          agentId: identifier,
          taskId: identifier,
          provider: THREAD_RUNTIME_FIELDS.provider,
          model: THREAD_RUNTIME_FIELDS.model,
          providerAccountId: nullable(PROVIDER_ACCOUNT_ID),
        },
        { reasoningEffort: THREAD_RUNTIME_FIELDS.reasoningEffort },
      ),
      empty,
    ),
  ],
  [
    AGENT_THREAD_ACCOUNT_ROUTES.start,
    {
      request: exact(
        {
          agentId: identifier,
          text: string(100_000),
          attachmentDraftIds: list(identifier, 10),
          ...THREAD_RUNTIME_FIELDS,
          providerAccountId: PROVIDER_ACCOUNT_ID,
        },
        { clientMessageId: identifier },
      ),
      response: startCodec.response,
    },
  ],
]);

export interface AgentThreadAccountEntry {
  agentId: string;
  taskId: string;
  accountId?: string;
  pendingAccountId?: string;
}

const listAnswer = AGENT_THREAD_ACCOUNT_CODECS.get(AGENT_THREAD_ACCOUNT_ROUTES.list);

function isEntry(value: unknown): value is AgentThreadAccountEntry {
  return isDynamicRecord(value) && isString(value.agentId) && isString(value.taskId);
}

export function decodeAgentThreadAccounts(value: unknown): AgentThreadAccountEntry[] {
  const decoded = listAnswer?.response(200, value);
  const threads: readonly unknown[] =
    isDynamicRecord(decoded) && Array.isArray(decoded.threads) ? decoded.threads : [null];
  if (!threads.every(isEntry)) throw new Error("Invalid agent thread accounts.");
  return [...threads];
}

/** Whether a read of `list` can add something: only a thread with a runtime of its own has an account. */
export function hasOwnThreadRuntime({ tasks }: Pick<AgentTasksSnapshot, "tasks">): boolean {
  return tasks.some((task) => task.runtime || task.pendingRuntime);
}

/** `snapshot` with the account of each thread that has one of its own. */
export function withAgentThreadAccounts(
  snapshot: AgentTasksSnapshot,
  accounts: readonly AgentThreadAccountEntry[],
): AgentTasksSnapshot {
  const byTask = new Map(
    accounts.filter((one) => one.agentId === snapshot.agentId).map((one) => [one.taskId, one] as const),
  );
  if (byTask.size === 0) return snapshot;
  return {
    ...snapshot,
    tasks: snapshot.tasks.map((task): AgentTask => {
      const account = byTask.get(task.id);
      if (!account) return task;
      return {
        ...task,
        ...(task.runtime ? { runtime: withAccount(task.runtime, account.accountId) } : {}),
        ...(task.pendingRuntime ? { pendingRuntime: withAccount(task.pendingRuntime, account.pendingAccountId) } : {}),
      };
    }),
  };
}

function withAccount(runtime: AgentTaskRuntime, providerAccountId: string | undefined): AgentTaskRuntime {
  return providerAccountId === undefined ? runtime : { ...runtime, providerAccountId };
}
