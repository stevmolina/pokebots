// Frozen optional agent-thread-placement-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: a signed-in member can choose
// the machine that runs the agent process of one session of an agent: the agent's own chat (`taskId`
// null) or one side thread (a task of `agent-tasks-v1`). The agent stays on the host: its chats,
// memories, instructions, routines and history are stored only there. A machine is the host itself
// (`runOn` null) or a runner of `session-runner-v1`. Only the member who owns the runner can choose it,
// only for an agent that member manages, and only while that member is the only enabled member of the
// server. Any member who can send a message to the agent can return a session to the host. A host that
// grants this also grants `agent-tasks-v1` and `session-runner-v1`. A hidden agent, or an agent that the
// peer cannot see, is not found (404).
//
// `machines` lists the host and the runners that this member may choose for this agent, each with
// whether it is online now; it lists only the host for any other member. `list` names the sessions that
// run on a runner, so a session it does not name runs on the host. `update` moves one session: the host
// refuses a session that runs a turn or has a message that started (409), and a runner that is offline
// or that this member may not choose (409). A session that moves takes a history handoff, as a provider
// change does, and its work moves through git when its work folder is a git repository with a remote:
// the answer says how (`work`). `start` starts a side thread as `agent-tasks-v1` does, set to run on
// `runOn` from its first turn, with an optional runtime as `agent-thread-runtime-v1` takes; it answers
// the new task. Every route is a POST with its ids in the body. Widening any of it needs a second
// capability string.
import { isDynamicRecord, isString } from "../runtime-values";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  oneOf,
  string,
} from "./admin-wire";
import { AGENT_TASKS_CODECS, AGENT_TASKS_ROUTES } from "./agent-tasks-v1";
import { OPEN_PROVIDER_ID } from "./provider-aware-codec";

export const AGENT_THREAD_PLACEMENT_CAPABILITY = "agent-thread-placement-v1";
export const AGENT_THREAD_PLACEMENT_ROUTES = {
  machines: "/v1/agent-thread-placement/machines",
  list: "/v1/agent-thread-placement/list",
  update: "/v1/agent-thread-placement/update",
  start: "/v1/agent-thread-placement/start",
} as const;

/** The most machines and the most placed threads that one answer names. */
export const AGENT_THREAD_PLACEMENT_LIMIT = 200;

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/[\],=-]{0,159}$/u;
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

const exact =
  (names: string[], decode: AdminDecoder): AdminDecoder =>
  (input) => {
    if (!isDynamicRecord(input) || Object.keys(input).some((key) => !names.includes(key)))
      throw new Error("Invalid agent thread placement request.");
    return decode(input);
  };
const pattern =
  (expression: RegExp): AdminDecoder =>
  (value) => {
    if (!isString(value) || !expression.test(value)) throw new Error("Invalid agent thread placement.");
    return value;
  };
const effort: AdminDecoder = (value) => {
  if (!isString(value) || !EFFORTS.includes(value)) throw new Error("Invalid agent thread placement.");
  return value;
};

const machine = fields({
  id: identifier,
  name: string(64),
  kind: oneOf("home", "computer"),
  online: boolean,
});
const work = oneOf("moved", "not-git", "no-remote", "failed", "none");

function taskAnswer(path: string): OptionalRouteCodec["response"] {
  const codec = AGENT_TASKS_CODECS.get(path);
  if (!codec) throw new Error(`No agent-tasks-v1 codec for ${path}.`);
  return codec.response;
}

const text = string(100_000);
const runOn = nullable(identifier);

export const AGENT_THREAD_PLACEMENT_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_THREAD_PLACEMENT_ROUTES.machines,
    adminRoute(
      exact(["agentId"], fields({ agentId: identifier })),
      fields({ agentId: identifier, machines: list(machine, AGENT_THREAD_PLACEMENT_LIMIT) }),
    ),
  ],
  [
    AGENT_THREAD_PLACEMENT_ROUTES.list,
    adminRoute(
      exact(["agentId"], fields({ agentId: identifier })),
      fields({
        agentId: identifier,
        chat: runOn,
        threads: list(fields({ taskId: identifier, runOn: identifier }), AGENT_THREAD_PLACEMENT_LIMIT),
      }),
    ),
  ],
  [
    AGENT_THREAD_PLACEMENT_ROUTES.update,
    adminRoute(
      exact(["agentId", "taskId", "runOn"], fields({ agentId: identifier, taskId: nullable(identifier), runOn })),
      fields({ work, branch: nullable(string(256)) }),
    ),
  ],
  [
    AGENT_THREAD_PLACEMENT_ROUTES.start,
    {
      request: exact(
        ["agentId", "text", "attachmentDraftIds", "clientMessageId", "runOn", "provider", "model", "reasoningEffort"],
        fields(
          { agentId: identifier, text, attachmentDraftIds: list(identifier, 10), runOn },
          {
            clientMessageId: identifier,
            provider: pattern(OPEN_PROVIDER_ID),
            model: pattern(MODEL),
            reasoningEffort: effort,
          },
        ),
      ),
      response: taskAnswer(AGENT_TASKS_ROUTES.start),
    },
  ],
]);

// Additive routes. A client cannot request Auto on an older server. The first message
// has the same bounds as a placed start and must carry the draft marker, never a runner.
export const AGENT_THREAD_AUTO_CAPABILITY = "agent-thread-auto-v1";
export const AGENT_THREAD_AUTO_ROUTES = {
  start: "/v1/agent-thread-placement/auto-start",
  list: "/v1/agent-thread-placement/auto-list",
} as const;

const placedStart = AGENT_THREAD_PLACEMENT_CODECS.get(AGENT_THREAD_PLACEMENT_ROUTES.start);
if (!placedStart) throw new Error("Missing placement codec.");
const placedRequest = placedStart.request;
export const AGENT_THREAD_AUTO_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    AGENT_THREAD_AUTO_ROUTES.start,
    {
      request(input) {
        if (!isDynamicRecord(input) || input.runOn !== ":auto:") throw new Error("Invalid Auto placement.");
        return placedRequest(input);
      },
      response: placedStart.response,
    },
  ],
  [
    AGENT_THREAD_AUTO_ROUTES.list,
    adminRoute(
      exact(["agentId"], fields({ agentId: identifier })),
      fields({
        agentId: identifier,
        chat: runOn,
        threads: list(fields({ taskId: identifier, runOn: identifier }), AGENT_THREAD_PLACEMENT_LIMIT),
        autoTaskIds: list(identifier, AGENT_THREAD_PLACEMENT_LIMIT),
      }),
    ),
  ],
]);
