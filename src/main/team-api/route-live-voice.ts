import {
  AUTO_MACHINE_ID,
  HOME_MACHINE_ID,
  isCodexLiveVoice,
  type VoiceLiveEvent,
  type VoiceLiveSession,
} from "@pokebots/contracts/ipc";
import { AGENT_THREAD_ACCOUNT_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-account-v1";
import {
  AGENT_THREAD_AUTO_CAPABILITY,
  AGENT_THREAD_PLACEMENT_CAPABILITY,
} from "@pokebots/contracts/team-protocol/agent-thread-placement-v1";
import { AGENT_THREAD_RUNTIME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import {
  decodeVoiceDraftInput,
  LIVE_VOICE_DRAFT_CAPABILITY,
  LIVE_VOICE_DRAFT_ROUTE,
} from "@pokebots/contracts/team-protocol/live-voice-draft-v1";
import {
  decodeLiveVoiceThreadStartRequest,
  LIVE_VOICE_THREAD_CAPABILITY,
  LIVE_VOICE_THREAD_ROUTES,
} from "@pokebots/contracts/team-protocol/live-voice-thread-v1";
import {
  decodeLiveVoiceStartRequest,
  decodeLiveVoiceStopRequest,
  LIVE_VOICE_CAPABILITY,
  LIVE_VOICE_EVENT,
  LIVE_VOICE_REASON_LIMIT,
  LIVE_VOICE_ROUTES,
  LIVE_VOICE_TRANSCRIPT_LIMIT,
  type LiveVoiceEvent,
} from "@pokebots/contracts/team-protocol/live-voice-v1";
import { isFixedSourceText, sourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgents, TeamApiLiveVoice } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { memberSender, readJson, requireAdmin, requireAgentLevel } from "./request-helpers";

/** The member, the agent and the logical session that started each live voice session of a member. */
export class TeamLiveVoiceSessions {
  readonly #owners = new Map<
    string,
    { readonly memberId: string; readonly agentId: string; readonly teamSessionId: string }
  >();

  add(sessionId: string, memberId: string, agentId: string, teamSessionId: string): void {
    this.#owners.set(sessionId, { memberId, agentId, teamSessionId });
  }

  remove(sessionId: string): void {
    this.#owners.delete(sessionId);
  }

  /** The live voice sessions that one logical session started, with their member. */
  ofTeamSession(teamSessionId: string): { readonly sessionId: string; readonly memberId: string }[] {
    return [...this.#owners]
      .filter(([, owner]) => owner.teamSessionId === teamSessionId)
      .map(([sessionId, owner]) => ({ sessionId, memberId: owner.memberId }));
  }

  /** Each live voice session, with its member and agent. */
  all(): { readonly sessionId: string; readonly memberId: string; readonly agentId: string }[] {
    return [...this.#owners].map(([sessionId, owner]) => ({
      sessionId,
      memberId: owner.memberId,
      agentId: owner.agentId,
    }));
  }
}

/**
 * The wire form of a live voice event of the agent service. The text is cut to the limits of the
 * contract, as the client refuses a longer event and closes its event stream.
 */
export function liveVoiceWireEvent(event: VoiceLiveEvent): LiveVoiceEvent {
  return event.type === "transcript"
    ? {
        type: LIVE_VOICE_EVENT,
        kind: "transcript",
        sessionId: event.sessionId,
        role: event.role,
        text: event.text.slice(0, LIVE_VOICE_TRANSCRIPT_LIMIT),
        final: event.final,
      }
    : {
        type: LIVE_VOICE_EVENT,
        kind: "ended",
        sessionId: event.sessionId,
        error: event.error === null ? null : event.error.slice(0, LIVE_VOICE_REASON_LIMIT),
      };
}

/** The IPC form of a live voice event of a joined server. The reverse of `liveVoiceWireEvent`. */
export function voiceLiveEventFromWire(event: LiveVoiceEvent): VoiceLiveEvent {
  return event.kind === "transcript"
    ? { type: "transcript", sessionId: event.sessionId, role: event.role, text: event.text, final: event.final }
    : { type: "ended", sessionId: event.sessionId, error: event.error };
}

export interface LiveVoiceRouteOptions {
  liveVoice: TeamApiLiveVoice | undefined;
  agents: Pick<TeamApiAgents, "listAgents">;
  hiddenAgentIds: ReadonlySet<string>;
  sessions: TeamLiveVoiceSessions;
  /** True while the member has an open `live-voice-v1` event connection in the logical session, which carries the transcript. */
  canRunOn?: (memberId: string, agentId: string, machine: string) => boolean;
  hasEventConnection(teamSessionId: string, memberId: string): boolean;
}

/**
 * Codex live voice for a member, with the Codex sign-in of this host. The member must be able to chat
 * with the agent, as each spoken request goes to the agent as the member's message. The agent id is in
 * the body, so the router's check of the path does not see it, and this module refuses an agent hidden
 * from the caller. Frozen by `live-voice-v1`. The thread start of `live-voice-thread-v1` also names a
 * side thread of the agent, which takes the spoken requests; the stop and the events stay those of v1.
 */
export async function routeLiveVoice(
  context: TeamApiRequestContext,
  options: LiveVoiceRouteOptions,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json, member, sessionId } = context;
  if (method === "POST" && url.pathname === LIVE_VOICE_DRAFT_ROUTE) {
    if (!capabilities.has(LIVE_VOICE_DRAFT_CAPABILITY) || !options.liveVoice?.reserveVoiceThread) return "unmatched";
    const body = await readJson(request);
    let input: ReturnType<typeof decodeVoiceDraftInput>;
    try {
      // Older mobile clients sent the Home picker id. Omit placement, as for a typed start on Home.
      input = decodeVoiceDraftInput(body.runOn === HOME_MACHINE_ID ? { ...body, runOn: undefined } : body);
    } catch {
      throw new HttpError(400, sourceText("error.team.requestFailed"));
    }
    const { agentId, runtime, runOn } = input;
    if (options.hiddenAgentIds.has(agentId) || !options.agents.listAgents().some((agent) => agent.id === agentId))
      throw new HttpError(404, sourceText("error.team.agentNotFound"));
    requireAgentLevel(context, agentId, "chat");
    // Apply the same restrictions as a typed first message.
    if (runtime?.providerAccountId) requireAdmin(member);
    if (
      (runtime && !capabilities.has(AGENT_THREAD_RUNTIME_CAPABILITY)) ||
      (runtime?.providerAccountId && !capabilities.has(AGENT_THREAD_ACCOUNT_CAPABILITY)) ||
      (runOn && !capabilities.has(AGENT_THREAD_PLACEMENT_CAPABILITY)) ||
      (runOn === AUTO_MACHINE_ID && !capabilities.has(AGENT_THREAD_AUTO_CAPABILITY))
    )
      throw new HttpError(400, sourceText("error.backend.threadRemoteUnsupported"));
    if (runOn && runOn !== AUTO_MACHINE_ID && !options.canRunOn?.(member.id, agentId, runOn))
      throw new HttpError(409, sourceText("error.agent.runnerNotAllowed"));
    let taskId: string;
    try {
      taskId = options.liveVoice.reserveVoiceThread(input, member.id);
    } catch (error) {
      if (error instanceof Error && isFixedSourceText(error.message)) throw new HttpError(409, error.message);
      throw error;
    }
    return json(200, { taskId });
  }
  const threadStart = url.pathname === LIVE_VOICE_THREAD_ROUTES.start;
  if (
    method !== "POST" ||
    (url.pathname !== LIVE_VOICE_ROUTES.start && url.pathname !== LIVE_VOICE_ROUTES.stop && !threadStart)
  )
    return "unmatched";
  const liveVoice = options.liveVoice;
  if (
    !liveVoice ||
    !capabilities.has(LIVE_VOICE_CAPABILITY) ||
    (threadStart && !capabilities.has(LIVE_VOICE_THREAD_CAPABILITY))
  )
    throw new HttpError(400, sourceText("error.team.liveVoiceUnsupported"));
  // `readJson` has already run the body through the live voice wire codec.
  const body = await readJson(request);
  if (url.pathname === LIVE_VOICE_ROUTES.stop) {
    let voiceSessionId: string;
    try {
      voiceSessionId = decodeLiveVoiceStopRequest(body);
    } catch {
      throw new HttpError(400, sourceText("error.team.requestFailed"));
    }
    // A session of another member or of this computer stays.
    await runCauseEffect(liveVoice.stopLiveVoice(voiceSessionId, member.id));
    return json(200, {});
  }
  let input: ReturnType<typeof decodeLiveVoiceStartRequest> & { taskId?: string };
  try {
    input = threadStart ? decodeLiveVoiceThreadStartRequest(body) : decodeLiveVoiceStartRequest(body);
  } catch {
    throw new HttpError(400, sourceText("error.team.requestFailed"));
  }
  if (
    options.hiddenAgentIds.has(input.agentId) ||
    !options.agents.listAgents().some((agent) => agent.id === input.agentId)
  )
    throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireAgentLevel(context, input.agentId, "chat");
  // Without an event connection the member gets no transcript and no end, and nothing would stop the session.
  if (!options.hasEventConnection(sessionId, member.id))
    throw new HttpError(409, sourceText("error.voice.live.disconnected"));
  let session: VoiceLiveSession;
  try {
    session = await runCauseEffect(
      liveVoice.startLiveVoice(
        { agentId: input.agentId, sdp: input.sdp, ...(input.taskId === undefined ? {} : { taskId: input.taskId }) },
        isCodexLiveVoice(input.voice) ? input.voice : null,
        { memberId: member.id, sender: memberSender(member) },
      ),
    );
  } catch (error) {
    // A thread that is not a thread of the agent is missing, as a missing agent is.
    if (error instanceof Error && error.message === sourceText("error.backend.threadNotFound"))
      throw new HttpError(404, error.message);
    // A missing Codex sign-in, a timeout or a refused call is a sentence for the member, not a host fault.
    if (error instanceof Error && isFixedSourceText(error.message)) throw new HttpError(409, error.message);
    throw error;
  }
  // The connection can close while Codex waits for OpenAI. The close then found no session to stop.
  if (!options.hasEventConnection(sessionId, member.id)) {
    await runCauseEffect(liveVoice.stopLiveVoice(session.sessionId, member.id));
    throw new HttpError(409, sourceText("error.voice.live.disconnected"));
  }
  options.sessions.add(session.sessionId, member.id, input.agentId, sessionId);
  return json(200, { sessionId: session.sessionId, sdp: session.sdp });
}
