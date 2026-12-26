import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import {
  AGENT_THREAD_AUTO_CAPABILITY,
  AGENT_THREAD_PLACEMENT_CAPABILITY,
} from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import { INDEPENDENT_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/independent-threads-v1";
import {
  SESSION_RUNNER_PAUSE_CAPABILITY,
  SESSION_RUNNER_PAUSE_ROUTES,
} from "@pokebots/contracts/team-protocol/session-runner-pause-v1";
import {
  SESSION_RUNNER_CAPABILITY,
  SESSION_RUNNER_ROUTES,
  type SessionRunnerOutKind,
  type SessionRunnerOutMessage,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import {
  isSessionRunnerV2State,
  SESSION_RUNNER_V2_CAPABILITY,
  SESSION_RUNNER_V2_ROUTES,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { sourceText } from "@pokebots/i18n/source";
import type { SessionRunnerHost } from "../session-runner-host";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson } from "./request-helpers";

/**
 * Whether the host serves `session-runner-v1`, `session-runner-v2`, `session-runner-pause-v1` or
 * `agent-thread-placement-v1`, or null for any other capability. Runners need the runner host. Choosing where a session runs
 * needs the runners and the tasks.
 */
export function sessionPlacementServed(
  capability: string,
  options: { readonly sessionRunners?: unknown; readonly agentTasks?: unknown },
): boolean | null {
  if (capability === SESSION_RUNNER_CAPABILITY) return options.sessionRunners !== undefined;
  if (capability === SESSION_RUNNER_V2_CAPABILITY) return options.sessionRunners !== undefined;
  if (capability === SESSION_RUNNER_PAUSE_CAPABILITY) return options.sessionRunners !== undefined;
  if (
    capability === AGENT_THREAD_AUTO_CAPABILITY ||
    capability === AGENT_THREAD_PLACEMENT_CAPABILITY ||
    capability === INDEPENDENT_THREADS_CAPABILITY
  )
    return options.sessionRunners !== undefined && options.agentTasks !== undefined;
  return null;
}

const KINDS: readonly string[] = ["reply", "notification", "request", "diagnostic", "exit"];

function isKind(value: unknown): value is SessionRunnerOutKind {
  return isString(value) && KINDS.includes(value);
}

/**
 * A member's desktop app says that it can run sessions of that member's agents, or sends what a session
 * on it answered and said, or that it restarts and comes back (`session-runner-pause-v1`). Frozen by
 * `session-runner-v1`; only a host with runners serves it. The routes act for the session of the request only, so one app cannot answer for another.
 */
export async function routeSessionRunner(
  context: TeamApiRequestContext,
  runners: Pick<SessionRunnerHost, "setState" | "receive" | "pause"> | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json, member, sessionId } = context;
  if (method !== "POST") return "unmatched";
  const isDesktopStateV2 = url.pathname === SESSION_RUNNER_V2_ROUTES.desktopState;
  const isPause = url.pathname === SESSION_RUNNER_PAUSE_ROUTES.pause;
  if (
    url.pathname !== SESSION_RUNNER_ROUTES.state &&
    url.pathname !== SESSION_RUNNER_ROUTES.out &&
    !isDesktopStateV2 &&
    !isPause
  )
    return "unmatched";
  if (!runners || !capabilities.has(SESSION_RUNNER_CAPABILITY)) return "unmatched";
  if (isPause) {
    if (!capabilities.has(SESSION_RUNNER_PAUSE_CAPABILITY)) return "unmatched";
    const { runnerId } = await readJson(request);
    if (!isString(runnerId)) return "unmatched";
    if (!runners.pause(member.id, sessionId, runnerId))
      throw new HttpError(404, sourceText("error.team.sessionRunnerCallNotFound"));
    return json(200, {});
  }
  if (isDesktopStateV2) {
    if (!capabilities.has(SESSION_RUNNER_V2_CAPABILITY)) return "unmatched";
    // `readJson` has already run the body through the session-runner wire codec.
    const v2Body = await readJson(request);
    if (!isSessionRunnerV2State(v2Body) || v2Body.kind !== "desktop") return "unmatched";
    if (!runners.setState(member.id, sessionId, v2Body))
      throw new HttpError(409, sourceText("error.agent.runnerNotAllowed"));
    return json(200, {});
  }
  // `readJson` has already run the body through the session-runner wire codec.
  const body = await readJson(request);
  if (url.pathname === SESSION_RUNNER_ROUTES.state) {
    const { runnerId, available, machineName, providers } = body;
    if (
      !isString(runnerId) ||
      typeof available !== "boolean" ||
      !isString(machineName) ||
      !Array.isArray(providers) ||
      !providers.every(isString)
    )
      return "unmatched";
    if (!runners.setState(member.id, sessionId, { runnerId, available, machineName, providers }))
      throw new HttpError(409, sourceText("error.agent.runnerNotAllowed"));
    return json(200, {});
  }
  if (!Array.isArray(body.messages)) return "unmatched";
  const messages: SessionRunnerOutMessage[] = body.messages.flatMap((entry) => {
    if (!isDynamicRecord(entry) || !isKind(entry.kind) || !isString(entry.payload)) return [];
    return [
      {
        kind: entry.kind,
        payload: entry.payload,
        ...(isString(entry.callId) ? { callId: entry.callId } : {}),
        ...(isString(entry.sessionKey) ? { sessionKey: entry.sessionKey } : {}),
        ...(typeof entry.ok === "boolean" ? { ok: entry.ok } : {}),
      },
    ];
  });
  if (!runners.receive(member.id, sessionId, messages))
    throw new HttpError(404, sourceText("error.team.sessionRunnerCallNotFound"));
  return json(200, {});
}
