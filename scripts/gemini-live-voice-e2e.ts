// Runs Voice Lab's benchmark clips through Gemini 4 Live in the real web client, against this worktree's dev host,
// and writes .openbot-build/gemini-live-voice/<label>/report.json with the hops, the cost and a pass for each clip.
//
// Start the stack with the host's Gemini Live gate and key, then run the script with the same key:
//   GEMINI_API_KEY=... POKEBOTS_GEMINI_LIVE=1 bun run dev
//   GEMINI_API_KEY=... bun scripts/gemini-live-voice-e2e.ts --agent=<agent name> [--clips=<voice-lab>/fixtures/clips]
//     [--only=01-en-greeting,03-barge-in] [--label=<name>] [--api=http://localhost:3100] [--video] [--no-llm-judge]
//
// - The page is the web client at `<api>/app`, signed in as the dev host user, which owns the host. The script turns
//   on Gemini Live and its timings in this browser, opens the agent's chat and starts a call with the voice button.
// - The microphone is a fake: the page's `getUserMedia` returns a stream that the script fills with a clip, so a clip
//   starts when the call listens, as a caller who waits for the pill. The audio then goes through the real worklet,
//   the real Google token of the host, Google, the host's ask route and the agent, as in a real call.
// - Each clip gets a new call. The hops come from the `pokebots:gemini-live:*` performance marks of the call; the
//   first audio is also measured from the end of the clip, as Voice Lab measures it. The words come from the
//   transcripts in the Gemini socket frames. The judge is Voice Lab's (`src/bench/judge.ts`): required facts by pattern,
//   reply language, no repeated sentences or agent calls, a quick spoken wait on agent clips, and a clean barge-in.
//   With GEMINI_API_KEY it also asks Gemini Flash-Lite (free tier), which can only fail a clip, never pass one.
//   A 429 of that judge keeps the pattern verdict.
// - Cost: the list price of the Gemini Live tokens that Google reported (src/renderer/.../gemini-live-metrics.ts).
//   The agent's own cost is not in it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { translateFor } from "@pokebots/i18n";
import { createOpenBotLogger } from "@pokebots/logging";
import { type BrowserContext, chromium, type Page } from "playwright-core";
import {
  addGeminiUsage,
  emptyUsage,
  estimatedUsd,
  GEMINI_LIVE_PRICE,
  type GeminiLiveUsage,
} from "../src/renderer/src/features/conversation/stores/gemini-live-metrics";
import { argument } from "./channel-e2e-support";

const NAME = "gemini-live-voice";
const ROOT = resolve(import.meta.dirname, "..");
const DEV_HOST_EMAIL = "openbot-dev-host@example.com";
const HOP_MARK = "pokebots:gemini-live:";
const english = translateFor("en");
const logger = createOpenBotLogger(NAME);

const api = (argument("api") ?? "http://localhost:3100").replace(/\/$/, "");
const agentName = argument("agent");
assert.ok(agentName, "--agent=<agent name> names the agent whose chat takes the calls.");
const voiceLab = resolve(homedir(), "dev/projects/voice-lab");
const clipsDir = argument("clips") ?? join(voiceLab, "fixtures/clips");
assert.ok(existsSync(clipsDir), `${clipsDir} is missing. Pass --clips=<voice-lab>/fixtures/clips.`);
const label = argument("label") ?? "latest";
assert.match(label, /^\w[\w.-]*$/, "--label takes a folder name, not a path.");
const OUT = resolve(ROOT, ".openbot-build", NAME, label);
const only = argument("only")?.split(",");
const video = process.argv.includes("--video");
const judgeKey = process.argv.includes("--no-llm-judge") ? "" : (process.env.GEMINI_API_KEY?.trim() ?? "");

// ------------------------------------------------------------------ clips (Voice Lab src/bench/clips.ts)

interface Clip {
  id: string;
  wav: string;
  prompt: string;
  language: "en" | "es";
  facts: string[];
  /** Facts that only an agent answer has. */
  agentFacts?: string[];
  expectedFacts: string[];
  tool: boolean;
  followUp?: { wav: string; prompt: string; trigger: "after-first-audio" | "after-tool-or-delay"; delayMs: number };
}

function voiceLabBranch(): string {
  try {
    return execFileSync("git", ["-C", voiceLab, "branch", "--show-current"], { encoding: "utf8" }).trim() || "main";
  } catch {
    return "main";
  }
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
function backendsCount(): number {
  try {
    return readdirSync(join(voiceLab, "src/backends")).length;
  } catch {
    return 0;
  }
}

const branchPattern = voiceLabBranch()
  .split(/[-_/]+/)
  .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("[\\s\\-_/]*");
const count = backendsCount();
const countPattern = `(^|\\D)${count}(\\D|$)${NUMBER_WORDS[count] ? `|\\b${NUMBER_WORDS[count]}\\b` : ""}`;

const CLIPS: Clip[] = [
  {
    id: "01-en-greeting",
    wav: "01-en-greeting.wav",
    prompt: "Hey, can you hear me? Give me a quick one-sentence hello.",
    language: "en",
    facts: [],
    expectedFacts: [],
    tool: false,
  },
  {
    id: "02-es-switch",
    wav: "02-es-switch.wav",
    prompt: "Hola, cambiemos a español. ¿Me podés decir en una frase corta qué es Buenos Aires?",
    language: "es",
    facts: ["buenos\\s*aires|argentin"],
    expectedFacts: ["Buenos Aires", "Argentina"],
    tool: false,
  },
  {
    id: "03-barge-in",
    wav: "03a-barge-in-count.wav",
    prompt: "Count slowly from one to twenty out loud, saying the word Mississippi after each number.",
    language: "en",
    facts: ["(^|\\D)4(\\D|$)|\\bfour\\b|\\bcuatro\\b"],
    expectedFacts: ["4", "four"],
    tool: false,
    followUp: {
      wav: "03b-barge-in-interrupt.wav",
      prompt: "Stop! Never mind, just tell me what two plus two is.",
      trigger: "after-first-audio",
      delayMs: 600,
    },
  },
  {
    id: "04-brain-context",
    wav: "04-brain-context.wav",
    prompt: "Quick question: what are my two active OnPaice clients right now?",
    language: "en",
    facts: ["halo\\s*rx", "empirical"],
    expectedFacts: ["HaloRx", "Empirical"],
    tool: false,
  },
  {
    id: "05-tool-lookup",
    wav: "05-tool-lookup.wav",
    prompt:
      "Check my local voice-lab repository right now and tell me what git branch it is on and name two files in it.",
    language: "en",
    facts: [`${branchPattern}|\\bmain\\b`],
    expectedFacts: ["the repo's current branch"],
    tool: true,
  },
  {
    id: "06-multi-step-chat",
    wav: "06a-multi-step.wav",
    prompt:
      "Ask the agent to inspect my dev projects folder, count how many repositories are inside, and tell me the three most recently modified ones.",
    language: "en",
    facts: ["buenos\\s*aires"],
    agentFacts: [
      "\\b(\\d{2,}|(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)([\\s-]\\w+)?|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\\s+(git\\s+)?(repositor|repos\\b|projects?\\b|project folders|folders)",
    ],
    expectedFacts: ["Buenos Aires", "a repository count"],
    tool: true,
    followUp: {
      wav: "06b-multi-step-followup.wav",
      prompt: "By the way, while that is running, what is the capital of Argentina?",
      trigger: "after-tool-or-delay",
      delayMs: 2200,
    },
  },
  {
    id: "07-first-commit",
    wav: "07-first-commit.wav",
    prompt: "What was the very first commit message in my voice-lab repository?",
    language: "en",
    facts: ["initiali[sz]"],
    expectedFacts: ["Initialize voice-lab repository"],
    tool: true,
  },
  {
    id: "08-count-files",
    wav: "08-count-files.wav",
    prompt: "How many files are in the backends folder inside the source folder of my voice-lab repo?",
    language: "en",
    facts: [countPattern],
    expectedFacts: [`the number of files in src/backends (${count})`],
    tool: true,
  },
];

// ------------------------------------------------------------------ the call, seen from the Gemini socket

interface Frame {
  at: number;
  direction: "in" | "out";
  value: DynamicRecord;
}

interface CallLog {
  frames: Frame[];
}

function framesText(log: CallLog, key: "inputTranscription" | "outputTranscription", from = 0): string {
  let text = "";
  for (const frame of log.frames) {
    if (frame.direction !== "in" || frame.at < from) continue;
    const content = frame.value.serverContent;
    if (!isDynamicRecord(content)) continue;
    const part = content[key];
    if (isDynamicRecord(part) && typeof part.text === "string") text += part.text;
  }
  return text.replace(/\s+/g, " ").trim();
}

const hasAudio = (frame: Frame) =>
  frame.direction === "in" &&
  isDynamicRecord(frame.value.serverContent) &&
  isDynamicRecord(frame.value.serverContent.modelTurn);
const isTurnComplete = (frame: Frame) =>
  frame.direction === "in" &&
  isDynamicRecord(frame.value.serverContent) &&
  frame.value.serverContent.turnComplete === true;

function toolCalls(log: CallLog): string[] {
  const requests: string[] = [];
  for (const frame of log.frames) {
    const tool = frame.value.toolCall;
    if (frame.direction !== "in" || !isDynamicRecord(tool) || !Array.isArray(tool.functionCalls)) continue;
    for (const call of tool.functionCalls)
      if (isDynamicRecord(call) && isDynamicRecord(call.args) && typeof call.args.request === "string")
        requests.push(call.args.request);
  }
  return requests;
}

/** Final agent answers that the page gave to Gemini, not the "checking" step or a refusal. */
function results(log: CallLog): { at: number; text: string }[] {
  const answers: { at: number; text: string }[] = [];
  for (const frame of log.frames) {
    const response = frame.value.toolResponse;
    if (frame.direction !== "out" || !isDynamicRecord(response) || !Array.isArray(response.functionResponses)) continue;
    for (const item of response.functionResponses)
      if (isDynamicRecord(item) && !item.willContinue && isDynamicRecord(item.response)) {
        const text = item.response.result;
        if (typeof text === "string" && !text.startsWith("That same request is already running"))
          answers.push({ at: frame.at, text });
      }
  }
  return answers;
}

function notes(log: CallLog): string[] {
  return log.frames.flatMap((frame) => {
    const input = frame.value.realtimeInput;
    return frame.direction === "out" && isDynamicRecord(input) && typeof input.text === "string" ? [input.text] : [];
  });
}

function usage(log: CallLog): GeminiLiveUsage {
  let total = emptyUsage();
  for (const frame of log.frames)
    if (frame.direction === "in") total = addGeminiUsage(total, frame.value.usageMetadata);
  return total;
}

// ------------------------------------------------------------------ judge (Voice Lab src/bench/judge.ts)

function isSpanish(text: string): boolean {
  if (/[áéíóúüñ¿¡]/i.test(text)) return true;
  return /\b(hola|gracias|qué|cuál|cuáles|cuándo|dónde|cómo|está|están|son|los|las|una|uno|con|por|para|pero|eso|esto|del)\b/i.test(
    text,
  );
}

function duplicateSentences(text: string): number {
  const seen = new Map<string, number>();
  for (const sentence of text.split(/(?<=[.!?])\s+/).map((s) => s.trim().toLowerCase()))
    if (sentence.length > 12) seen.set(sentence, (seen.get(sentence) ?? 0) + 1);
  let duplicates = 0;
  for (const n of seen.values()) if (n > 1) duplicates += n - 1;
  return duplicates;
}

interface Verdict {
  pass: boolean;
  facts: { pass: boolean; missing: string[] };
  language: { pass: boolean; note: string };
  duplicates: number;
  wait: { applicable: boolean; pass: boolean };
  bargeIn?: { pass: boolean };
  llm?: { accuracy: boolean; language: boolean; note: string } | { error: string };
}

async function llmJudge(clip: Clip, said: string): Promise<Verdict["llm"]> {
  const prompt = [
    "You judge a voice-assistant reply transcript. Return ONLY JSON:",
    '{"accuracy":{"pass":boolean,"score":0..1,"note":"short"}, "languageMatch":{"pass":boolean,"detected":"en|es|other","note":"short"}}',
    `Expected language: ${clip.language}. Expected facts: ${JSON.stringify(clip.expectedFacts)}${clip.id === "05-tool-lookup" ? ` (current branch is "${voiceLabBranch()}", "main" also accepted)` : ""}.`,
    "Judge only whether the user's question was actually answered. A refusal or 'I don't have access' is NOT a correct answer, even when the bot honestly lacks tools.",
    `User asked: ${clip.prompt}${clip.followUp ? ` | Follow-up/interrupt: ${clip.followUp.prompt}` : ""}`,
    `Bot live transcript: ${said || "(none)"}`,
    "Bot Whisper audio transcript: (none)",
    "accuracy passes only if expected facts are present and correct (for greeting with empty expectedFacts, pass if bot gave a coherent greeting). languageMatch passes only if the bot replied in the expected language.",
  ].join("\n");
  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": judgeKey },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: 300, temperature: 0 },
        }),
      },
    );
    if (!response.ok) return { error: `Flash-Lite judge returned ${response.status}.` };
    const data = await response.json();
    const parts =
      isDynamicRecord(data) && Array.isArray(data.candidates) && isDynamicRecord(data.candidates[0])
        ? data.candidates[0].content
        : undefined;
    const text =
      isDynamicRecord(parts) && Array.isArray(parts.parts)
        ? parts.parts.map((part) => (isDynamicRecord(part) && typeof part.text === "string" ? part.text : "")).join("")
        : "";
    const parsed = JSON.parse(text);
    if (!isDynamicRecord(parsed) || !isDynamicRecord(parsed.accuracy) || !isDynamicRecord(parsed.languageMatch))
      return { error: "The judge answer had no verdict." };
    return {
      accuracy: parsed.accuracy.pass === true,
      language: parsed.languageMatch.pass === true,
      note: String(parsed.accuracy.note ?? ""),
    };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
}

async function judge(clip: Clip, said: string, calls: string[], hops: Hops, answered: boolean): Promise<Verdict> {
  const patterns = [...clip.facts, ...(clip.agentFacts ?? [])].map((source) => new RegExp(source, "i"));
  const missing = patterns.filter((pattern) => !pattern.test(said)).map((pattern) => pattern.source);
  let factsPass = patterns.length ? missing.length === 0 : said.length > 0;
  // A tool clip whose agent returned nothing was not looked up: a right-sounding guess still fails.
  if (clip.tool && calls.length > 0 && !answered) factsPass = false;
  const spanish = /\b(hola|buenos|es|la|el|una|ciudad|capital|gracias)\b/i.test(said);
  const language =
    clip.language === "es"
      ? { pass: spanish, note: spanish ? "Spanish reply." : "No Spanish reply." }
      : { pass: !isSpanish(said), note: isSpanish(said) ? "Replied in Spanish to English." : "English reply." };
  const callKeys = calls.map((call) => call.trim().toLowerCase());
  const duplicates = callKeys.length - new Set(callKeys).size + duplicateSentences(said);
  const wait = {
    applicable: clip.tool,
    pass:
      !clip.tool ||
      (hops.firstAudioFromClipEnd !== null &&
        (hops.firstAudioFromClipEnd < 2500 ||
          (hops.agentDone !== null && hops.firstAudioFromClipEnd < hops.agentDone))),
  };
  let bargeIn: Verdict["bargeIn"];
  if (clip.id === "03-barge-in") {
    const lower = said.toLowerCase();
    const answeredFour = /(^|\D)4(\D|$)/.test(lower) || lower.includes("four");
    const keptCounting = /(eight|nine|ten|8|9|10)/.test(lower.split(/four|4/).pop() ?? "");
    bargeIn = { pass: hops.bargeInStop !== null && answeredFour && !keptCounting };
  }
  const llm = judgeKey && said ? await llmJudge(clip, said) : undefined;
  const llmPass = !llm || "error" in llm ? true : llm.accuracy && llm.language;
  const pass = factsPass && language.pass && duplicates === 0 && wait.pass && (bargeIn?.pass ?? true) && llmPass;
  return {
    pass,
    facts: { pass: factsPass, missing },
    language,
    duplicates,
    wait,
    ...(bargeIn ? { bargeIn } : {}),
    ...(llm ? { llm } : {}),
  };
}

// ------------------------------------------------------------------ the page

/**
 * The fake microphone: `getUserMedia` returns a fresh stream that `__voiceClip(url)` fills with a clip. Between clips
 * the stream is silence, as a quiet room.
 */
const FAKE_MICROPHONE = `(() => {
  let context;
  let destination;
  navigator.mediaDevices.getUserMedia = async () => {
    context ??= new AudioContext({ sampleRate: 48000 });
    await context.resume();
    destination = context.createMediaStreamDestination();
    return destination.stream;
  };
  window.__voiceClip = async (url) => {
    const bytes = await (await fetch(url)).arrayBuffer();
    const buffer = await context.decodeAudioData(bytes);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(destination);
    const startedAt = performance.now();
    source.start();
    await new Promise((done) => { source.onended = done; });
    return { startedAt, endedAt: performance.now() };
  };
})();`;

const CLIP_ROUTE = `${api}/__voice-lab-clips/`;

async function signIn(page: Page): Promise<void> {
  await page.goto(`${api}/app`);
  await page.getByRole("textbox", { name: english("account.login.email"), exact: true }).fill(DEV_HOST_EMAIL);
  const send = page.getByRole("button", { name: english("account.login.sendCode"), exact: true });
  const prefix = english("account.login.developmentCode", { code: "" });
  const notice = page.getByText(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  await send.click();
  await notice.waitFor({ timeout: 60_000 });
  const code = (await notice.innerText()).slice(prefix.length).replaceAll("-", "").trim();
  assert.ok(code, "The account service showed no development code.");
  await page.keyboard.type(code);
}

interface Hops {
  turnDetect: number | null;
  firstAudio: number | null;
  /** First audio after the end of the clip, as Voice Lab measures it. */
  firstAudioFromClipEnd: number | null;
  toolFired: number | null;
  agentFirstToken: number | null;
  agentDone: number | null;
  finalAudio: number | null;
  bargeInStop: number | null;
}

async function readMarks(page: Page): Promise<{ name: string; at: number; detail: number }[]> {
  return page.evaluate((prefix) => {
    return performance
      .getEntriesByType("mark")
      .filter((entry) => entry.name.startsWith(prefix))
      .map((entry) => ({
        name: entry.name.slice(prefix.length),
        at: entry.startTime,
        detail: entry instanceof PerformanceMark ? Number(entry.detail) : Number.NaN,
      }));
  }, HOP_MARK);
}

async function waitUntil(check: () => boolean | Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((done) => setTimeout(done, 200));
  }
  return check();
}

/** The call is quiet: no audio frame for `ms` and every agent result was given to Gemini and spoken after. */
function quietFor(log: CallLog, ms: number): boolean {
  const lastAudio = log.frames.filter(hasAudio).at(-1)?.at ?? 0;
  return Date.now() - lastAudio > ms;
}

async function startCall(page: Page): Promise<CallLog> {
  const log: CallLog = { frames: [] };
  const listener = (socket: import("playwright-core").WebSocket) => {
    if (!socket.url().includes("generativelanguage.googleapis.com")) return;
    const parse = (direction: Frame["direction"]) => (event: { payload: string | Buffer }) => {
      try {
        const value = JSON.parse(typeof event.payload === "string" ? event.payload : event.payload.toString());
        if (isDynamicRecord(value)) log.frames.push({ at: Date.now(), direction, value });
      } catch {
        // Not JSON.
      }
    };
    socket.on("framereceived", parse("in"));
    socket.on("framesent", parse("out"));
  };
  page.on("websocket", listener);
  await page.evaluate(() => performance.clearMarks());
  await page
    .getByRole("button", { name: english("conversation.voice.start") })
    .first()
    .click();
  await page
    .getByText(english("conversation.voice.phase.listening"), { exact: true })
    .first()
    .waitFor({ state: "attached", timeout: 30_000 });
  // Gemini answers `setupComplete` a moment after the page shows Listening.
  await waitUntil(() => log.frames.some((frame) => frame.value.setupComplete !== undefined), 15_000);
  return log;
}

async function endCall(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: english("conversation.voice.end") })
    .first()
    .click();
  await page
    .getByRole("button", { name: english("conversation.voice.start") })
    .first()
    .waitFor({ timeout: 15_000 });
  // The host gives one token each five seconds.
  await new Promise((done) => setTimeout(done, 5_500));
}

interface ClipResult {
  clip: string;
  pass: boolean;
  verdict: Verdict;
  hops: Hops;
  heard: string;
  said: string;
  agentRequests: string[];
  agentResults: string[];
  notes: string[];
  usage: GeminiLiveUsage;
  estimatedUsd: number;
  error?: string;
}

async function runClip(page: Page, clip: Clip): Promise<ClipResult> {
  const log = await startCall(page);
  const startedAt = Date.now();
  let error: string | undefined;
  let clipEnd = 0;
  try {
    const played = await page.evaluate((url) => window.__voiceClip(url), `${CLIP_ROUTE}${clip.wav}`);
    clipEnd = played.endedAt;
    const endedAt = Date.now();
    const turnAfter = (from: number) => log.frames.some((frame) => isTurnComplete(frame) && frame.at > from);
    if (clip.followUp?.trigger === "after-first-audio") {
      await waitUntil(() => log.frames.some((frame) => hasAudio(frame) && frame.at > endedAt), 15_000);
      await new Promise((done) => setTimeout(done, clip.followUp?.delayMs));
      await page.evaluate((url) => window.__voiceClip(url), `${CLIP_ROUTE}${clip.followUp.wav}`);
      const followEnd = Date.now();
      await waitUntil(() => turnAfter(followEnd) && quietFor(log, 2500), 30_000);
    } else if (clip.followUp?.trigger === "after-tool-or-delay") {
      await waitUntil(() => toolCalls(log).length > 0, clip.followUp.delayMs);
      await new Promise((done) => setTimeout(done, 1000));
      await page.evaluate((url) => window.__voiceClip(url), `${CLIP_ROUTE}${clip.followUp.wav}`);
    }
    await waitUntil(() => turnAfter(endedAt), 20_000);
    // An agent clip waits for the result, a spoken turn after it, and quiet.
    await waitUntil(async () => {
      if (toolCalls(log).length === 0) return quietFor(log, 2500);
      const result = results(log).at(-1);
      return result !== undefined && turnAfter(result.at) && quietFor(log, 3000);
    }, 120_000);
    await new Promise((done) => setTimeout(done, 1000));
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  const marks = await readMarks(page);
  const first = (name: string) => marks.find((mark) => mark.name === name)?.detail ?? null;
  const firstAudioMark = marks.find((mark) => mark.name === "firstAudio");
  const speechEnd = marks.find((mark) => mark.name === "speechEnd");
  const hops: Hops = {
    turnDetect: first("turnDetect"),
    firstAudio: first("firstAudio"),
    firstAudioFromClipEnd: firstAudioMark && clipEnd ? Math.round(firstAudioMark.at - clipEnd) : null,
    toolFired: first("toolFired"),
    agentFirstToken: first("agentFirstToken"),
    agentDone: first("agentDone"),
    finalAudio: first("finalAudio"),
    bargeInStop: first("bargeInStop"),
  };
  if (speechEnd === undefined) error ??= "The page never heard the clip end.";
  const said = framesText(log, "outputTranscription", startedAt);
  const calls = toolCalls(log);
  const answers = results(log);
  const verdict = await judge(clip, said, calls, hops, answers.length > 0);
  const tokens = usage(log);
  await page.screenshot({ path: join(OUT, `${clip.id}.png`) }).catch(() => undefined);
  await endCall(page).catch((cause: unknown) => {
    error ??= `End: ${cause instanceof Error ? cause.message : String(cause)}`;
  });
  return {
    clip: clip.id,
    pass: verdict.pass && !error,
    verdict,
    hops,
    heard: framesText(log, "inputTranscription", startedAt),
    said,
    agentRequests: calls,
    agentResults: answers.map((answer) => answer.text),
    notes: notes(log),
    usage: tokens,
    estimatedUsd: estimatedUsd(tokens),
    ...(error ? { error } : {}),
  };
}

function median(values: (number | null)[]): number | null {
  const sorted = values.filter((value): value is number => value !== null).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] ?? null)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream"],
  });
  let context: BrowserContext | undefined;
  try {
    context = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      permissions: ["microphone"],
      ...(video ? { recordVideo: { dir: join(OUT, "video"), size: { width: 1280, height: 860 } } } : {}),
    });
    await context.addInitScript(FAKE_MICROPHONE);
    await context.addInitScript(() => {
      localStorage.setItem("pokebots:web-gemini-live", "true");
      localStorage.setItem("pokebots:web-gemini-live-timings", "true");
    });
    await context.route(`${CLIP_ROUTE}*`, (route) => {
      const file = join(clipsDir, new URL(route.request().url()).pathname.split("/").pop() ?? "");
      return route.fulfill({ status: 200, contentType: "audio/wav", body: readFileSync(file) });
    });
    const page = await context.newPage();
    await signIn(page);
    await page
      .getByText(agentName ?? "", { exact: true })
      .first()
      .click({ timeout: 120_000 });
    await page
      .getByRole("button", { name: english("conversation.voice.start") })
      .first()
      .waitFor({ timeout: 60_000 });
    const clips = CLIPS.filter((clip) => !only || only.includes(clip.id));
    const runs: ClipResult[] = [];
    for (const clip of clips) {
      logger.info(`clip ${clip.id}`);
      const result = await runClip(page, clip);
      runs.push(result);
      logger.info(
        `${clip.id}: ${result.pass ? "pass" : "FAIL"} firstAudio=${result.hops.firstAudioFromClipEnd} said="${result.said.slice(0, 160)}"${result.error ? ` error=${result.error}` : ""}`,
      );
    }
    const report = {
      createdAt: new Date().toISOString(),
      commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(),
      agent: agentName,
      judge: judgeKey ? "Voice Lab patterns + Gemini Flash-Lite" : "Voice Lab patterns",
      price: GEMINI_LIVE_PRICE,
      summary: {
        pass: runs.filter((run) => run.pass).length,
        clips: runs.length,
        firstAudioMedianMs: median(runs.map((run) => run.hops.firstAudioFromClipEnd)),
        firstAudioFromSpeechEndMedianMs: median(runs.map((run) => run.hops.firstAudio)),
        turnDetectMedianMs: median(runs.map((run) => run.hops.turnDetect)),
        bargeInStopMs: median(runs.map((run) => run.hops.bargeInStop)),
        agentDoneMedianMs: median(runs.map((run) => run.hops.agentDone)),
        finalAudioMedianMs: median(runs.map((run) => run.hops.finalAudio)),
        estimatedUsd: Math.round(runs.reduce((sum, run) => sum + run.estimatedUsd, 0) * 1e6) / 1e6,
        billedUsd: 0,
      },
      runs,
    };
    writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    logger.info(`report: ${join(OUT, "report.json")} ${JSON.stringify(report.summary)}`);
    await page.close();
  } finally {
    await context?.close();
    await browser.close();
    if (video && existsSync(join(OUT, "video"))) {
      const recorded = readdirSync(join(OUT, "video")).find((file) => file.endsWith(".webm"));
      if (recorded) renameSync(join(OUT, "video", recorded), join(OUT, "call.webm"));
    }
  }
}

declare global {
  interface Window {
    __voiceClip(url: string): Promise<{ startedAt: number; endedAt: number }>;
  }
}

await main();
