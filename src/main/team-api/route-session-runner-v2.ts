// The runner-only side of the Team API: pairing, heartbeat, outbox and long poll.
//
// These routes run before the member auth gate: a runner token is not a member token and never
// reaches a member route. The pair route is public; the rest need `Authorization: Bearer` with
// the token the pair route returned. Every authenticated call rechecks the revoke list and the
// single-owner rule after each await, before anything is delivered.
import type { IncomingMessage, ServerResponse } from "node:http";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import type {
  SessionRunnerCallEvent,
  SessionRunnerOutKind,
  SessionRunnerOutMessage,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import {
  isRunnerPairRequest,
  isSessionRunnerV2State,
  type RunnerMachineKind,
  type RunnerPairResponse,
  type RunnerPollResponse,
  runnerSessionId,
  SESSION_RUNNER_V2_CODECS,
  SESSION_RUNNER_V2_POLL_MS,
  SESSION_RUNNER_V2_ROUTES,
  type SessionRunnerAccounts,
  type SessionRunnerLoad,
  type SessionRunnerReadiness,
} from "@pokebots/contracts/team-protocol/session-runner-v2";
import { sourceText } from "@pokebots/i18n/source";
import type { RunnerPrograms } from "../runner-programs";
import { type RunnerDialOut, RunnerPairingError, type RunnerPairingStore } from "../session-runner-pairing";
import { HttpError } from "./http-error";
import type { RouteOutcome } from "./request-context";
import { bearerToken, firstHeaderValue, readJson } from "./request-helpers";

/** What the v2 routes borrow from the runner host. */
interface RunnerV2Host {
  setState(
    memberId: string,
    sessionId: string,
    state: {
      runnerId: string;
      available: boolean;
      machineName: string;
      providers: string[];
      kind?: RunnerMachineKind;
      load?: SessionRunnerLoad;
      readiness?: SessionRunnerReadiness;
      busy?: boolean;
      sharedWorkspaces?: boolean;
      accounts?: SessionRunnerAccounts;
    },
    opts?: { paired?: boolean },
  ): boolean;
  receive(memberId: string, sessionId: string, messages: readonly SessionRunnerOutMessage[]): boolean;
  touchRunner(runnerId: string): void;
  forgetRunner(runnerId: string): void;
  /** The runner restarts and comes back: its queued work waits for it. */
  pause(memberId: string, sessionId: string, runnerId: string): boolean;
}

export interface SessionRunnerV2Deps {
  pairing: RunnerPairingStore;
  dialOut: RunnerDialOut;
  host: RunnerV2Host;
  /** The program versions and update offers of the paired runners. */
  programs?: Pick<RunnerPrograms, "report" | "hasOffer" | "takeOffer" | "download"> | undefined;
  agentsOnlyFor(memberId: string): readonly string[];
  /** The only enabled member when it holds the owner role, or null. Pairing keeps the single-owner rule of v1. */
  singleOwner(): string | null;
}

export interface RunnerRouteRequest {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly method: string;
  readonly url: URL;
}

/** An ack with no payload: the state and outbox answers. */
interface RunnerAckBody {
  readonly ok?: never;
}

/** An error answer. */
interface RunnerErrorBody {
  readonly error: string;
}

type RunnerResponseBody = RunnerPairResponse | RunnerPollResponse | RunnerAckBody | RunnerErrorBody;

function send(response: ServerResponse, status: number, value: RunnerResponseBody): "handled" {
  const text = JSON.stringify(value);
  response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  response.end(text);
  return "handled";
}

const OUT_KINDS: readonly string[] = ["reply", "notification", "request", "diagnostic", "exit"];

function isOutKind(value: unknown): value is SessionRunnerOutKind {
  return isString(value) && OUT_KINDS.includes(value);
}

/** Runs the body through the explicit v2 codec for the route, so limits and shapes match the contract. */
function decodeV2Body(route: string, body: unknown, invalidMessage: string) {
  const codec = SESSION_RUNNER_V2_CODECS.get(route);
  if (!codec) throw new HttpError(400, invalidMessage);
  try {
    return codec.request(body);
  } catch {
    throw new HttpError(400, invalidMessage);
  }
}

export async function routeSessionRunnerV2(
  transport: RunnerRouteRequest,
  runners: SessionRunnerV2Deps | undefined,
): Promise<RouteOutcome> {
  const { request, response, method, url } = transport;
  const path = url.pathname;
  const isPair = method === "POST" && path === SESSION_RUNNER_V2_ROUTES.pair;
  const isState = method === "POST" && path === SESSION_RUNNER_V2_ROUTES.state;
  const isOut = method === "POST" && path === SESSION_RUNNER_V2_ROUTES.out;
  const isPoll = method === "POST" && path === SESSION_RUNNER_V2_ROUTES.poll;
  const isProgram = method === "POST" && path === SESSION_RUNNER_V2_ROUTES.program;
  if (!isPair && !isState && !isOut && !isPoll && !isProgram) return "unmatched";
  if (!runners) return "unmatched";
  try {
    if (isPair) return await pairRunner(request, response, runners);
    return await authedRunner(request, response, runners, path, isState, isOut);
  } catch (error) {
    if (error instanceof HttpError) return send(response, error.status, { error: error.message });
    throw error;
  }
}

async function pairRunner(
  request: IncomingMessage,
  response: ServerResponse,
  runners: SessionRunnerV2Deps,
): Promise<"handled"> {
  const raw = await readJson(request);
  const decoded = decodeV2Body(SESSION_RUNNER_V2_ROUTES.pair, raw, "The pairing request is invalid.");
  if (!isRunnerPairRequest(decoded)) throw new HttpError(400, "The pairing request is invalid.");
  // The single enabled member must hold the owner role. Pairing needs no agent yet: the runner
  // can wait until the owner creates one.
  const owner = runners.singleOwner();
  if (!owner) throw new HttpError(403, sourceText("error.agent.runnerNotAllowed"));
  try {
    const paired = await runners.pairing.consumePairingCode({
      code: decoded.code,
      runnerId: decoded.runnerId.trim(),
      name: decoded.name.trim().slice(0, 64) || decoded.runnerId.trim().slice(0, 64),
      kind: decoded.kind,
      memberId: owner,
    });
    const answer: RunnerPairResponse = { token: paired.token, runnerId: paired.runnerId };
    return send(response, 201, answer);
  } catch (error) {
    if (!(error instanceof RunnerPairingError)) throw error;
    // One answer for a bad, expired or used code, so codes cannot be probed apart.
    if (error.code === "invalid" || error.code === "expired" || error.code === "consumed")
      throw new HttpError(404, sourceText("error.team.sessionRunnerCallNotFound"));
    if (error.code === "duplicate") throw new HttpError(409, sourceText("error.agent.runnerNotAllowed"));
    if (error.code === "limited") throw new HttpError(429, error.message);
    throw new HttpError(400, "The pairing request is invalid.");
  }
}

/** The owner rule and the revoke list, rechecked after each await before anything is delivered. */
function recheckRunner(
  runners: SessionRunnerV2Deps,
  runnerId: string,
  memberId: string,
): { runnerId: string; memberId: string } {
  if (runners.pairing.isRevoked(runnerId)) {
    runners.host.forgetRunner(runnerId);
    throw new HttpError(401, sourceText("error.team.authenticationRequired"));
  }
  const owner = runners.singleOwner();
  if (!owner || owner !== memberId) throw new HttpError(403, sourceText("error.agent.runnerNotAllowed"));
  return { runnerId, memberId };
}

async function authedRunner(
  request: IncomingMessage,
  response: ServerResponse,
  runners: SessionRunnerV2Deps,
  path: string,
  isState: boolean,
  isOut: boolean,
): Promise<RouteOutcome> {
  const token = bearerToken(firstHeaderValue(request.headers.authorization));
  const record = token ? runners.pairing.authenticateRunnerToken(token) : null;
  if (!record || !token) throw new HttpError(401, sourceText("error.team.authenticationRequired"));
  const { runnerId, memberId } = recheckRunner(runners, record.runnerId, record.memberId);
  const sessionId = runnerSessionId(runnerId);
  if (path === SESSION_RUNNER_V2_ROUTES.poll) {
    const aborted = { current: false };
    const onClose = () => {
      aborted.current = true;
    };
    response.once("close", onClose);
    try {
      const holdMs = runners.programs?.hasOffer(runnerId) ? 0 : SESSION_RUNNER_V2_POLL_MS;
      const events = await runners.dialOut.take(runnerId, holdMs, aborted);
      const checked = recheckRunner(runners, runnerId, memberId);
      runners.host.touchRunner(checked.runnerId);
      if (response.destroyed || response.writableEnded) {
        runners.dialOut.requeue(runnerId, events);
        return "handled";
      }
      const update = runners.programs?.takeOffer(runnerId);
      const answer: RunnerPollResponse = {
        events: events.map((event: SessionRunnerCallEvent) => JSON.stringify(event)),
        ...(update ? { update } : {}),
      };
      return send(response, 200, answer);
    } finally {
      response.removeListener("close", onClose);
    }
  }
  const raw = await readJson(request);
  const checked = recheckRunner(runners, runnerId, memberId);
  if (path === SESSION_RUNNER_V2_ROUTES.program) {
    const bytes = (await runners.programs?.download(checked.runnerId)) ?? null;
    recheckRunner(runners, runnerId, memberId);
    if (!bytes) throw new HttpError(404, sourceText("error.team.sessionRunnerCallNotFound"));
    response.writeHead(200, { "content-type": "application/octet-stream", "content-length": bytes.length });
    response.end(bytes);
    return "handled";
  }
  if (isState) {
    const decoded = decodeV2Body(SESSION_RUNNER_V2_ROUTES.state, raw, "The runner state is invalid.");
    if (!isSessionRunnerV2State(decoded) || decoded.runnerId !== checked.runnerId)
      throw new HttpError(400, "The runner state is invalid.");
    // It restarts into an update. Its turns wait for it, as for a computer that restarts its app.
    if (!decoded.available && decoded.program?.step === "restarting") {
      runners.host.pause(checked.memberId, sessionId, checked.runnerId);
      runners.programs?.report(checked.runnerId, decoded.program, false);
      return send(response, 200, {});
    }
    const ok = runners.host.setState(
      checked.memberId,
      sessionId,
      {
        runnerId: checked.runnerId,
        available: decoded.available,
        machineName: decoded.machineName,
        providers: decoded.providers,
        kind: decoded.kind,
        ...(decoded.load === undefined ? {} : { load: decoded.load }),
        ...(decoded.readiness === undefined ? {} : { readiness: decoded.readiness }),
        ...(decoded.busy === undefined ? {} : { busy: decoded.busy }),
        ...(decoded.sharedWorkspaces === true ? { sharedWorkspaces: true } : {}),
        ...(decoded.accounts === undefined ? {} : { accounts: decoded.accounts }),
      },
      { paired: true },
    );
    if (!ok) throw new HttpError(409, sourceText("error.agent.runnerNotAllowed"));
    runners.programs?.report(checked.runnerId, decoded.program, decoded.available);
    if (decoded.available === false) runners.dialOut.drop(checked.runnerId);
    return send(response, 200, {});
  }
  if (isOut) {
    const decoded = decodeV2Body(SESSION_RUNNER_V2_ROUTES.out, raw, "The runner outbox is invalid.");
    if (!isDynamicRecord(decoded) || !Array.isArray(decoded.messages))
      throw new HttpError(400, "The runner outbox is invalid.");
    const messages: SessionRunnerOutMessage[] = decoded.messages.flatMap((entry) => {
      if (!isDynamicRecord(entry) || !isOutKind(entry.kind) || !isString(entry.payload)) return [];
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
    if (!runners.host.receive(checked.memberId, sessionId, messages))
      throw new HttpError(404, sourceText("error.team.sessionRunnerCallNotFound"));
    return send(response, 200, {});
  }
  return "unmatched";
}
