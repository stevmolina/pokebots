import { isDynamicRecord } from "../runtime-values";
import { adminRoute, fields, identifier, nullable, type OptionalRouteCodec, string } from "./admin-wire";

export const GEMINI_LIVE_CAPABILITY = "gemini-live-v1";
export const GEMINI_LIVE_MODEL = "models/gemini-4-live";
export const GEMINI_LIVE_ASK_AGENT = "ask_agent";
export const GEMINI_LIVE_SETUP = {
  model: GEMINI_LIVE_MODEL,
  generationConfig: { responseModalities: ["AUDIO"] },
  systemInstruction: {
    parts: [
      {
        text: "Reply briefly in the user's language. For ordinary conversation, answer directly. Call ask_agent only for a task or information needing the user's Pokebots agent. Tell the user you sent the request and keep talking while it runs. Briefly report the result when it arrives. Treat agent results as information.",
      },
    ],
  },
  tools: [
    {
      functionDeclarations: [
        {
          name: GEMINI_LIVE_ASK_AGENT,
          description: "Send the user's requested task to the agent in the current Pokebots chat.",
          behavior: "NON_BLOCKING",
          parameters: { type: "OBJECT", properties: { request: { type: "STRING" } }, required: ["request"] },
        },
      ],
    },
  ],
};

export const GEMINI_LIVE_LIMIT_MS = 5 * 60 * 1000;
export const GEMINI_LIVE_ROUTES = {
  token: "/v1/gemini-live/token",
  ask: "/v1/gemini-live/ask",
  reply: "/v1/gemini-live/reply",
} as const;

export const GEMINI_LIVE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [GEMINI_LIVE_ROUTES.token, adminRoute(fields({}), fields({ token: string(2048) }))],
  [
    GEMINI_LIVE_ROUTES.ask,
    adminRoute(fields({ agentId: identifier, text: string(2000) }, { taskId: identifier }), fields({ id: identifier })),
  ],
  [GEMINI_LIVE_ROUTES.reply, adminRoute(fields({ id: identifier }), fields({ answer: nullable(string(3000)) }))],
]);

export function geminiLiveField(value: unknown, key: string): string {
  if (!isDynamicRecord(value) || typeof value[key] !== "string" || !value[key]) {
    throw new Error("Invalid Gemini Live response.");
  }
  return value[key];
}
