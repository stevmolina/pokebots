import { randomUUID } from "node:crypto";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  GEMINI_LIVE_CAPABILITY,
  GEMINI_LIVE_LIMIT_MS,
  GEMINI_LIVE_ROUTES,
  GEMINI_LIVE_SETUP,
  GEMINI_LIVE_TASK_SETUP,
  geminiLiveField,
  MANAGED_LIVE_TASK_CAPABILITY,
} from "@pokebots/contracts/team-protocol/gemini-live-v1";
import { sourceText } from "@pokebots/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiAgents, TeamApiLiveVoice } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { memberSender, readJson, requireAgentLevel } from "./request-helpers";

export function geminiLiveEnabled(): boolean {
  return process.env.POKEBOTS_GEMINI_LIVE === "1" && Boolean(process.env.GEMINI_API_KEY?.trim());
}

/** A one-use token of Google for one Gemini 4 Live call. The key stays in this process. */
export async function mintGeminiLiveToken(key: string, taskSetup: boolean): Promise<string> {
  const now = Date.now();
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + GEMINI_LIVE_LIMIT_MS).toISOString(),
      newSessionExpireTime: new Date(now + 60_000).toISOString(),
      bidiGenerateContentSetup: taskSetup ? GEMINI_LIVE_TASK_SETUP : GEMINI_LIVE_SETUP,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Gemini Live token request failed.");
  const token = geminiLiveField(await response.json(), "name");
  if (!token.startsWith("auth_tokens/")) throw new Error("Invalid Gemini Live token.");
  return token;
}

export class GeminiLiveRoute {
  readonly #pending = new Map<string, { sessionId: string; agentId: string; deliveryId: string }>();
  #nextTokenAt = 0;

  async handle(
    context: TeamApiRequestContext,
    liveVoice: TeamApiLiveVoice | undefined,
    agents: Pick<TeamApiAgents, "listAgents">,
    hidden: ReadonlySet<string>,
  ): Promise<RouteOutcome> {
    const { method, url, member, sessionId, capabilities, request, json } = context;
    const path = url.pathname;
    if (method !== "POST" || !Object.values(GEMINI_LIVE_ROUTES).some((route) => route === path)) return "unmatched";
    const key = process.env.GEMINI_API_KEY?.trim();
    const legacy = member.role === "owner" && !!key && geminiLiveEnabled() && capabilities.has(GEMINI_LIVE_CAPABILITY);
    if (!liveVoice?.gemini || (!legacy && !capabilities.has(MANAGED_LIVE_TASK_CAPABILITY))) {
      throw new HttpError(403, sourceText("error.team.liveVoiceUnsupported"));
    }

    if (path === GEMINI_LIVE_ROUTES.token) {
      if (!legacy || !key) throw new HttpError(403, sourceText("error.team.liveVoiceUnsupported"));
      const body = await readJson(request);
      const taskSetup = isDynamicRecord(body) && body.taskSetup === true;
      if (Date.now() < this.#nextTokenAt) throw new HttpError(429, sourceText("error.voice.live.disconnected"));
      this.#nextTokenAt = Date.now() + 5000;
      try {
        const token = await mintGeminiLiveToken(key, taskSetup);
        context.response.setHeader("Cache-Control", "no-store");
        return json(200, { token, ...(taskSetup ? { taskSetup } : {}) });
      } catch {
        throw new HttpError(409, sourceText("error.voice.live.disconnected"));
      }
    }

    const body = await readJson(request);
    if (path === GEMINI_LIVE_ROUTES.reply) {
      const id = geminiLiveField(body, "id");
      const pending = this.#pending.get(id);
      if (!pending || pending.sessionId !== sessionId || hidden.has(pending.agentId))
        throw new HttpError(404, sourceText("error.team.requestFailed"));
      requireAgentLevel(context, pending.agentId, "chat");
      return json(200, { answer: liveVoice.gemini.reply(pending.agentId, pending.deliveryId) });
    }

    const agentId = geminiLiveField(body, "agentId");
    const text = geminiLiveField(body, "text").trim();
    const taskId = isDynamicRecord(body) && typeof body.taskId === "string" ? body.taskId : null;
    if (!text) throw new HttpError(400, sourceText("error.team.requestFailed"));
    if (hidden.has(agentId) || !agents.listAgents().some((agent) => agent.id === agentId)) {
      throw new HttpError(404, sourceText("error.team.agentNotFound"));
    }
    requireAgentLevel(context, agentId, "chat");
    if (this.#pending.size >= 24) throw new HttpError(429, sourceText("error.team.requestFailed"));
    const id = randomUUID();
    const pending = { sessionId, agentId, deliveryId: "" };
    this.#pending.set(id, pending);
    try {
      pending.deliveryId = await runCauseEffect(
        liveVoice.gemini.send(agentId, taskId, text, memberSender(member), member.id),
      );
    } catch {
      this.#pending.delete(id);
      throw new HttpError(409, sourceText("error.team.requestFailed"));
    }
    setTimeout(() => this.#pending.delete(id), GEMINI_LIVE_LIMIT_MS).unref();
    return json(200, { id });
  }
}
