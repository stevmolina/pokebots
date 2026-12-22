// Frozen optional agent-thread-runtime-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: a signed-in member who can send
// a message to an agent can choose the provider, model and reasoning effort of one of its side threads,
// so that thread runs on them while the agent's own chat and its other threads keep the agent's runtime.
// A side thread is a task of `agent-tasks-v1`, named by its task id. A host that grants this also grants
// `agent-tasks-v1`. The host does not ask for a role, as for `agent-tasks-v1`. A hidden agent, or an
// agent that the peer cannot see, is not found (404). The agent keeps its identity, workspace and
// memories whatever a thread picks.
//
// `update` sets, edits or clears the choice of one thread: `provider` with `model` sets another provider
// (a provider change names the model too); `model` or `reasoningEffort` alone edits the thread's choice,
// or copies the agent's runtime into the thread first when it has none; `inherit` true returns the
// thread to its agent and excludes the other fields. A model that the provider does not serve, or a
// provider that is off, is refused. The host refuses a thread that runs a turn or has a message that
// started (409): the change waits for the thread, not for the agent's other work. The answer is empty.
// `start` starts a side thread as `agent-tasks-v1` does, with the thread's runtime set before its first
// turn; it answers the new task, as `agent-tasks-v1` does. `list` names the threads that have a choice
// of their own, so a thread it does not name follows its agent. `agent-tasks-changed` carries no runtime:
// a client reads `list` again with the task list. Every route is a POST with its ids in the body. A
// provider that the client does not know is left out of its list. Widening any of it needs a second
// capability string.
import { type AgentTaskRuntime, type AgentTasksSnapshot, isAgentTaskRuntime } from "../ipc-agent-tasks";
import { isDynamicRecord, isString } from "../runtime-values";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  empty,
  fields,
  identifier,
  list,
  type OptionalRouteCodec,
  string,
} from "./admin-wire";
import { AGENT_TASKS_CODECS, AGENT_TASKS_ROUTES } from "./agent-tasks-v1";
import { OPEN_PROVIDER_ID } from "./provider-aware-codec";

export const AGENT_THREAD_RUNTIME_CAPABILITY = "agent-thread-runtime-v1";
export const AGENT_THREAD_RUNTIME_ROUTES = {
  list: "/v1/agent-thread-runtime/list",
  update: "/v1/agent-thread-runtime/update",
  start: "/v1/agent-thread-runtime/start",
} as const;

/** The most threads that one `list` answer names. */
export const AGENT_THREAD_RUNTIME_LIMIT = 200;

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/[\],=-]{0,159}$/u;
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

const exact =
  (names: string[], decode: AdminDecoder): AdminDecoder =>
  (input) => {
    if (!isDynamicRecord(input) || Object.keys(input).some((key) => !names.includes(key)))
      throw new Error("Invalid agent thread runtime request.");
    return decode(input);
  };
const pattern =
  (expression: RegExp): AdminDecoder =>
  (value) => {
    if (!isString(value) || !expression.test(value)) throw new Error("Invalid agent thread runtime.");
    return value;
  };
const effort: AdminDecoder = (value) => {
  if (!isString(value) || !EFFORTS.includes(value)) throw new Error("Invalid agent thread runtime.");
  return value;
};
const provider = pattern(OPEN_PROVIDER_ID);
const model = pattern(MODEL);

const NAMES = ["agentId", "taskId", "provider", "model", "reasoningEffort", "inherit"];
/** `inherit` excludes the other choices. A provider change names its model. */
const update: AdminDecoder = (input) => {
  const value = exact(
    NAMES,
    fields({ agentId: identifier, taskId: identifier }, { provider, model, reasoningEffort: effort, inherit: boolean }),
  )(input);
  if (!isDynamicRecord(value)) throw new Error("Invalid agent thread runtime request.");
  const choices = ["provider", "model", "reasoningEffort"].filter((key) => value[key] !== undefined);
  if (
    value.inherit === true
      ? choices.length > 0
      : choices.length === 0 || (value.provider !== undefined && value.model === undefined)
  )
    throw new Error("Invalid agent thread runtime request.");
  return value;
};

const text = string(100_000);
const start = exact(
  ["agentId", "text", "attachmentDraftIds", "clientMessageId", "provider", "model", "reasoningEffort"],
  fields(
    { agentId: identifier, text, attachmentDraftIds: list(identifier, 10), provider, model, reasoningEffort: effort },
    { clientMessageId: identifier },
  ),
);

/** The frozen `agent-tasks-v1` answer of a route. */
function taskAnswer(path: string): OptionalRouteCodec["response"] {
  const codec = AGENT_TASKS_CODECS.get(path);
  if (!codec) throw new Error(`No agent-tasks-v1 codec for ${path}.`);
  return codec.response;
}

export const THREAD_RUNTIME_FIELDS = { provider, model, reasoningEffort: effort } as const;
const thread = fields({ taskId: identifier, ...THREAD_RUNTIME_FIELDS });

export const AGENT_THREAD_RUNTIME_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_THREAD_RUNTIME_ROUTES.list,
    adminRoute(
      exact(["agentId"], fields({ agentId: identifier })),
      fields({ agentId: identifier, threads: list(thread, AGENT_THREAD_RUNTIME_LIMIT) }),
    ),
  ],
  [AGENT_THREAD_RUNTIME_ROUTES.update, adminRoute(update, empty)],
  [AGENT_THREAD_RUNTIME_ROUTES.start, { request: start, response: taskAnswer(AGENT_TASKS_ROUTES.start) }],
]);

/** The choice of each thread that has one, as `list` answers it. */
export interface AgentThreadRuntimes {
  agentId: string;
  threads: Array<{ taskId: string } & AgentTaskRuntime>;
}

/** A client keeps the threads whose runtime it can show: a provider it does not know is left out. */
export function isAgentThreadRuntimes(value: unknown): value is AgentThreadRuntimes {
  return (
    isDynamicRecord(value) &&
    typeof value.agentId === "string" &&
    Array.isArray(value.threads) &&
    value.threads.every((entry) => isDynamicRecord(entry) && typeof entry.taskId === "string")
  );
}

/** `snapshot` with the runtime of each thread that `runtimes` names. A thread it does not name follows its agent. */
export function withAgentThreadRuntimes(
  snapshot: AgentTasksSnapshot,
  runtimes: AgentThreadRuntimes,
): AgentTasksSnapshot {
  const byTask = new Map(
    runtimes.threads
      .filter(isAgentTaskRuntimeEntry)
      .map((entry) => [
        entry.taskId,
        { provider: entry.provider, model: entry.model, reasoningEffort: entry.reasoningEffort },
      ]),
  );
  return { ...snapshot, tasks: snapshot.tasks.map((task) => ({ ...task, runtime: byTask.get(task.id) ?? null })) };
}

function isAgentTaskRuntimeEntry(entry: unknown): entry is { taskId: string } & AgentTaskRuntime {
  return isDynamicRecord(entry) && isString(entry.taskId) && isAgentTaskRuntime(entry);
}
