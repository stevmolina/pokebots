import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  GEMINI_LIVE_ASK_AGENT,
  GEMINI_LIVE_LIMIT_MS,
  GEMINI_LIVE_SETUP,
  GEMINI_LIVE_TASK_SETUP,
} from "@pokebots/contracts/team-protocol/gemini-live-v1";
import type { VoicePhase } from "@pokebots/ui/features/conversation/VoicePill";
import { currentText } from "@pokebots/ui/text";
import { createSignal, onCleanup } from "solid-js";
import { SPEECH_LEVEL_COUNT } from "../../speech/speech-playback";
import { voiceCaptureError } from "../voice-status";
import {
  addGeminiUsage,
  emptyHops,
  emptyUsage,
  type GeminiLiveHops,
  type GeminiLiveMetrics,
} from "./gemini-live-metrics";
import { callerLanguage, promisesLookup, similarRequests, turnCoversResult } from "./gemini-live-turns";
import type { VoiceTarget } from "./voice-session-store";

type AgentToolAnswer = { result: string; reply_language?: string } | { error: string } | { status: string };
type FunctionResponse = {
  id: string;
  name: string;
  response: AgentToolAnswer;
  scheduling: string;
  willContinue?: true;
};
type GeminiLiveMessage =
  | { setup: typeof GEMINI_LIVE_SETUP }
  | { realtimeInput: { audio: { data: string; mimeType: string } } | { audioStreamEnd: true } | { text: string } }
  | { toolResponse: { functionResponses: FunctionResponse[] } };

export interface GeminiLivePort {
  token(): Promise<{ token: string; taskSetup?: boolean }>;
  ask(target: VoiceTarget, text: string): Promise<string>;
  reply(id: string): Promise<string | null>;
  onReplyReady?(target: VoiceTarget, listener: () => void): () => void;
  /** Calls `listener` when the agent writes text or takes a step in the chat, for the time to its first output. */
  onAgentText?(target: VoiceTarget, listener: () => void): () => void;
  /** True while the user wants the timings and cost of the call under the voice pill. */
  showTimings?(): boolean;
}

const SOCKET_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
/** A microphone frame louder than this RMS is voice. Voice Lab uses the same level. */
const VOICE_RMS = 0.02;
/** The caller stopped speaking after this much quiet. */
const SPEECH_END_MS = 300;
/** A request asked again within this time gets the answer of the first one. */
const REUSE_MS = 120_000;
/** Each hop is also a performance mark with this prefix, so a test can read the hops of every turn. */
const HOP_MARK = "pokebots:gemini-live:";

/** One agent task of the call. */
interface Task {
  request: string;
  at: number;
  /** When the caller stopped speaking before the request: the hops of the task count from here. */
  anchor: number | null;
  result: string | null;
}

/** An agent result that Gemini has to speak. */
interface Delivery {
  id: string;
  text: string;
  anchor: number | null;
  sentAt: number | null;
  spoken: boolean;
  watching: boolean;
  waitFrom: number;
}

export function createGeminiLiveConversation(port: GeminiLivePort, target: VoiceTarget) {
  const [phase, setPhase] = createSignal<VoicePhase>("starting");
  const [muted, setMuted] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [levels, setLevels] = createSignal<number[]>(new Array(SPEECH_LEVEL_COUNT).fill(0));
  // The page reads the metrics through the signal. The call keeps its own copy, because a signal read in the same
  // message as its write returns the value before the write.
  let current: GeminiLiveMetrics = { hops: emptyHops(), usage: emptyUsage(), heard: "", said: "", language: null };
  const [metrics, setMetrics] = createSignal<GeminiLiveMetrics>(current);
  const sources = new Set<AudioBufferSourceNode>();
  const seen = new Set<string>();
  const staged = new Map<string, string>();
  const pending = new Map<string, { timer?: ReturnType<typeof setTimeout>; check?: () => void }>();
  const tasks: Task[] = [];
  const deliveries: Delivery[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const stopReplyEvents = port.onReplyReady?.(target, () => {
    for (const request of pending.values()) request.check?.();
  });
  let waitingForFirstText: { anchor: number | null } | null = null;
  const stopTextEvents = port.onAgentText?.(target, () => {
    if (!waitingForFirstText) return;
    hop("agentFirstToken", waitingForFirstText.anchor);
    waitingForFirstText = null;
  });
  let spokeThisTurn = false;
  let taskSetup = false;
  let socket: WebSocket | undefined;
  let microphone: MediaStream | undefined;
  let context: AudioContext | undefined;
  let worklet: AudioWorkletNode | undefined;
  let closed = false;
  let ready = false;
  let nextAudioAt = 0;
  let setupTimeout: ReturnType<typeof setTimeout> | undefined;
  const limit = setTimeout(() => fail(), GEMINI_LIVE_LIMIT_MS);

  // The caller, from the microphone levels of this page.
  let callerSpeaking = false;
  let lastVoiceAt = 0;
  let bargeInStartedAt: number | null = null;
  let speechEndAt: number | null = null;
  // The open model turn, from its first message to `turnComplete`.
  let turnOpen = false;
  let turnHeard = "";
  let turnSaid = "";
  let turnHadToolCall = false;
  let turnStartedAt: number | null = null;
  let lastAudioAt = 0;
  let promiseNudged = false;
  /** Gemini called the agent since the caller last stopped speaking. */
  let callSinceSpeech = false;
  let awaitingFinalAudio: number | null | undefined;
  let language: string | null = null;

  function later(run: () => void, ms: number): void {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!closed) run();
    }, ms);
    timers.add(timer);
  }

  function updateMetrics(change: Partial<GeminiLiveMetrics>): void {
    current = { ...current, ...change };
    setMetrics(current);
  }

  /** Records a hop of the latest turn, in ms after `anchor`, once. */
  function hop(key: keyof GeminiLiveHops, anchor: number | null, at = performance.now()): void {
    if (anchor === null) return;
    const value = Math.max(0, Math.round(at - anchor));
    const hops = current.hops;
    if (hops[key] !== null) return;
    updateMetrics({ hops: { ...hops, [key]: value } });
    performance.mark(`${HOP_MARK}${key}`, { detail: value });
  }

  function send(value: GeminiLiveMessage): void {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
  }

  function sendNote(text: string): void {
    send({ realtimeInput: { text: `(System note, not spoken by the user: ${text})` } });
  }

  function interrupt(): void {
    const playing = sources.size > 0;
    for (const source of sources) {
      source.stop();
      source.disconnect();
    }
    sources.clear();
    nextAudioAt = 0;
    setPhase("listening");
    if (playing && bargeInStartedAt !== null) {
      // The reply stopped this long after the caller started to speak over it.
      hop("bargeInStop", bargeInStartedAt);
      bargeInStartedAt = null;
    }
  }

  function close(): void {
    if (closed) return;
    closed = true;
    clearTimeout(limit);
    clearTimeout(setupTimeout);
    stopReplyEvents?.();
    stopTextEvents?.();
    for (const request of pending.values()) clearTimeout(request.timer);
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    pending.clear();
    staged.clear();
    interrupt();
    if (worklet) {
      worklet.port.onmessage = null;
      worklet.disconnect();
    }
    for (const track of microphone?.getTracks() ?? []) track.stop();
    if (context) void context.close().catch(() => {});
    socket?.close();
  }

  function fail(message = currentText().t("error.voice.live.disconnected")): void {
    if (closed) return;
    close();
    setError(message);
    setMuted(true);
  }

  function play(data: string): void {
    if (!context) return;
    const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    const samples = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const buffer = context.createBuffer(1, Math.floor(samples.byteLength / 2), 24_000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < channel.length; i++) channel[i] = samples.getInt16(i * 2, true) / 32768;
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    sources.add(node);
    node.onended = () => {
      node.disconnect();
      if (!sources.delete(node)) return;
      if (sources.size === 0) {
        setPhase("listening");
        flushDeliveries();
      }
    };
    nextAudioAt = Math.max(context.currentTime + 0.02, nextAudioAt);
    node.start(nextAudioAt);
    nextAudioAt += buffer.duration;
    setPhase("speaking");
  }

  /** Nobody speaks: the caller is quiet, no reply plays and no model turn is open. */
  function idle(): boolean {
    return !callerSpeaking && sources.size === 0 && !turnOpen;
  }

  /** Runs `run` once the call is idle, checking every 250 ms for up to 15 s. */
  function whenIdle(run: () => void, tries = 60): void {
    if (idle()) run();
    else if (tries > 0) later(() => whenIdle(run, tries - 1), 250);
  }

  function answer(id: string, response: AgentToolAnswer, scheduling = "WHEN_IDLE", willContinue = false): void {
    const functionResponse: FunctionResponse = { id, name: GEMINI_LIVE_ASK_AGENT, response, scheduling };
    if (willContinue) functionResponse.willContinue = true;
    send({ toolResponse: { functionResponses: [functionResponse] } });
  }

  function languageNote(): string {
    return language ? ` Speak ${language}, the language of the user.` : " Speak the language of the user.";
  }

  /**
   * Gives an agent result to Gemini once the caller is quiet. Voice Lab found that a result sent while the caller
   * talks is often never spoken, so the result waits, and a turn that does not speak it gets a note.
   */
  function deliver(id: string, text: string, anchor: number | null): void {
    deliveries.push({ id, text, anchor, sentAt: null, spoken: false, watching: false, waitFrom: 0 });
    flushDeliveries();
  }

  function flushDeliveries(): void {
    if (!idle()) return;
    for (const delivery of deliveries) {
      if (delivery.sentAt !== null) continue;
      delivery.sentAt = performance.now();
      delivery.waitFrom = delivery.sentAt;
      answer(delivery.id, language ? { result: delivery.text, reply_language: language } : { result: delivery.text });
      awaitingFinalAudio = delivery.anchor;
      watchDelivery(delivery);
    }
  }

  /** Tells Gemini to speak a result that it has not spoken while the call stayed quiet after `waitFrom`. */
  function watchDelivery(delivery: Delivery): void {
    if (delivery.watching) return;
    delivery.watching = true;
    const check = (tries: number) => {
      if (delivery.spoken) return;
      const quiet = idle() && performance.now() - lastAudioAt > 1500;
      if (quiet && lastAudioAt < delivery.waitFrom) {
        nudgeDelivery(delivery);
        return;
      }
      if (tries > 0) later(() => check(tries - 1), 2000);
      else delivery.watching = false;
    };
    later(() => check(5), 4000);
  }

  function nudgeDelivery(delivery: Delivery): void {
    if (delivery.spoken) return;
    delivery.spoken = true;
    sendNote(
      `the ask_agent result arrived and you have not told the user yet. Tell them now in one or two short sentences, without repeating what you already said.${languageNote()} Result: ${delivery.text}`,
    );
  }

  /** Checks the turn that just ended: did it speak the results, and did it keep a promise to look something up? */
  function afterTurn(interrupted: boolean): void {
    const said = turnSaid;
    const startedAt = turnStartedAt;
    const heard = turnHeard;
    const hadToolCall = turnHadToolCall;
    turnSaid = "";
    turnStartedAt = null;
    turnHadToolCall = false;
    turnOpen = false;
    if (interrupted) return;
    const turnEnd = performance.now();
    for (const delivery of deliveries) {
      if (delivery.spoken || delivery.sentAt === null) continue;
      const after = startedAt !== null && delivery.sentAt < startedAt;
      // Without a transcript there is nothing to compare, so a turn after the result counts as spoken.
      if (said ? turnCoversResult(said, delivery.text) : after) {
        delivery.spoken = true;
        continue;
      }
      // A turn that began with the result in hand had to speak it.
      if (after) whenIdle(() => nudgeDelivery(delivery));
      else {
        delivery.waitFrom = turnEnd;
        delivery.watching = false;
        watchDelivery(delivery);
      }
    }
    // "Let me check that." with no agent call: ask Gemini to make the call now. A "checking" line while a task of
    // this caller turn runs is the acknowledgment of that task, not a broken promise.
    if (
      !hadToolCall &&
      !callSinceSpeech &&
      pending.size === 0 &&
      !promiseNudged &&
      promisesLookup(said) &&
      heard.trim()
    ) {
      promiseNudged = true;
      const request = heard.trim();
      whenIdle(() =>
        sendNote(
          `you said you would check but did not call ask_agent. Call ask_agent now with this request, and do not acknowledge again: "${request}"`,
        ),
      );
    }
    flushDeliveries();
  }

  async function ask(id: string, text: string): Promise<void> {
    const anchor = speechEndAt;
    const request: { timer?: ReturnType<typeof setTimeout>; check?: () => void } = {};
    pending.set(id, request);
    const task: Task = { request: text, at: performance.now(), anchor, result: null };
    tasks.push(task);
    waitingForFirstText = { anchor };
    // A short "let me check" while the agent works, unless Gemini already said one in this turn. A task that starts
    // at the end of a silent tool turn asks for it at once; one that starts during a spoken turn waits for its end.
    if (!promisesLookup(turnSaid))
      answer(
        id,
        {
          status: `The agent is working on it. In under six words, tell the user you are checking.${languageNote()}`,
        },
        taskSetup ? "INTERRUPT" : "WHEN_IDLE",
        true,
      );
    const finish = (response: AgentToolAnswer) => {
      if (!pending.delete(id)) return;
      hop("agentDone", anchor);
      if ("result" in response) {
        task.result = response.result;
        deliver(id, response.result, anchor);
      } else {
        tasks.splice(tasks.indexOf(task), 1);
        answer(id, response);
      }
    };
    try {
      const delivery = await port.ask(target, text.slice(0, 2000));
      let reading = false;
      let changed = false;
      const check = async (): Promise<void> => {
        if (!pending.has(id)) return;
        if (reading) {
          changed = true;
          return;
        }
        clearTimeout(request.timer);
        reading = true;
        changed = false;
        try {
          const result = await port.reply(delivery);
          if (result !== null) finish({ result });
        } catch {
          finish({ error: "Could not read the agent's answer." });
        } finally {
          reading = false;
        }
        if (!pending.has(id)) return;
        // A completion can arrive while a read for the same delivery is in flight.
        if (changed) void check();
        else request.timer = setTimeout(() => void check(), stopReplyEvents ? 5000 : 1500);
      };
      request.check = () => void check();
      await check();
    } catch {
      finish({ error: "Could not send the request to the agent." });
    }
  }

  /** Starts a task, or answers at once when the same request runs or ran a moment ago. */
  function dispatch(id: string, request: string): void {
    const now = performance.now();
    // A second call for the same caller turn, or a reworded copy of a recent request, is the same task.
    const same = tasks.find(
      (task) =>
        (task.anchor !== null && task.anchor === speechEndAt) ||
        (now - task.at < REUSE_MS && similarRequests(task.request, request)),
    );
    if (!same) {
      void ask(id, request);
      return;
    }
    if (same.result !== null) deliver(id, same.result, speechEndAt);
    else
      answer(id, {
        result:
          "That same request is already running; its result will follow. Do not call ask_agent again. Answer any other question the user just asked now.",
      });
  }

  function finishTurn(): void {
    let dispatched = false;
    // Speech plus a call in one turn was a spoken answer, unless the speech only promised the lookup.
    const spokeAnswer = spokeThisTurn && !promisesLookup(turnSaid);
    for (const [id, request] of staged) {
      if (spokeAnswer || dispatched || !request) {
        answer(id, { error: "No agent task was started for this call." }, "SILENT");
      } else {
        dispatched = true;
        dispatch(id, request);
      }
    }
    staged.clear();
    spokeThisTurn = false;
  }

  /** The first message of a model turn after the caller spoke. */
  function openTurn(now: number): void {
    if (!turnOpen) {
      turnOpen = true;
      turnStartedAt = now;
    }
    hop("turnDetect", speechEndAt, now);
  }

  function onMessage(payload: string): void {
    const value = JSON.parse(payload);
    if (!isDynamicRecord(value)) return;
    const now = performance.now();
    if (value.setupComplete) {
      ready = true;
      clearTimeout(setupTimeout);
      setPhase("listening");
    }
    if (value.goAway) {
      fail();
      return;
    }
    if (value.usageMetadata) updateMetrics({ usage: addGeminiUsage(current.usage, value.usageMetadata) });
    const cancellation = value.toolCallCancellation;
    if (isDynamicRecord(cancellation) && Array.isArray(cancellation.ids)) {
      for (const id of cancellation.ids) {
        if (typeof id !== "string") continue;
        seen.add(id);
        staged.delete(id);
        clearTimeout(pending.get(id)?.timer);
        pending.delete(id);
      }
    }
    const tool = value.toolCall;
    if (isDynamicRecord(tool) && Array.isArray(tool.functionCalls)) {
      for (const call of tool.functionCalls) {
        if (
          isDynamicRecord(call) &&
          call.name === GEMINI_LIVE_ASK_AGENT &&
          typeof call.id === "string" &&
          isDynamicRecord(call.args) &&
          typeof call.args.request === "string"
        ) {
          if (seen.has(call.id)) continue;
          seen.add(call.id);
          openTurn(now);
          turnHadToolCall = true;
          callSinceSpeech = true;
          hop("toolFired", speechEndAt, now);
          const request = call.args.request.trim();
          if (taskSetup) staged.set(call.id, request);
          else if (request) dispatch(call.id, request);
        }
      }
    }
    const content = value.serverContent;
    if (!isDynamicRecord(content)) return;
    const input = content.inputTranscription;
    if (isDynamicRecord(input) && typeof input.text === "string" && input.text) {
      turnHeard += input.text;
      const heard = turnHeard.trim();
      language = callerLanguage(heard) ?? language;
      updateMetrics({ heard, language });
    }
    const output = content.outputTranscription;
    if (isDynamicRecord(output) && typeof output.text === "string" && output.text) {
      openTurn(now);
      // A new model turn starts a new sentence in the panel.
      const gap = !turnSaid && current.said && !/\s$/.test(current.said) ? " " : "";
      turnSaid += output.text;
      updateMetrics({ said: `${current.said}${gap}${output.text}` });
    }
    if (content.interrupted) {
      interrupt();
      staged.clear();
      spokeThisTurn = false;
      afterTurn(true);
      return;
    }
    const turn = content.modelTurn;
    if (isDynamicRecord(turn) && Array.isArray(turn.parts)) {
      for (const part of turn.parts) {
        if (!isDynamicRecord(part) || !isDynamicRecord(part.inlineData)) continue;
        const { mimeType, data } = part.inlineData;
        if (typeof mimeType !== "string" || !mimeType.startsWith("audio/pcm") || typeof data !== "string") continue;
        openTurn(now);
        spokeThisTurn = true;
        lastAudioAt = now;
        hop("firstAudio", speechEndAt, now);
        if (awaitingFinalAudio !== undefined) {
          hop("finalAudio", awaitingFinalAudio, now);
          awaitingFinalAudio = undefined;
        }
        play(data);
      }
    }
    if (content.turnComplete) {
      finishTurn();
      afterTurn(false);
    }
  }

  /** Follows the caller's voice in the microphone frames: when a turn starts, ends, or talks over a reply. */
  function hearFrame(data: Int16Array, peak: number): void {
    const now = performance.now();
    let sum = 0;
    for (const sample of data) sum += sample * sample;
    const rms = Math.sqrt(sum / Math.max(1, data.length)) / 32768;
    if (rms > VOICE_RMS || peak > VOICE_RMS * 4) {
      if (!callerSpeaking) {
        callerSpeaking = true;
        // The caller talks over a reply: the time to stop it counts from here.
        bargeInStartedAt = sources.size > 0 ? now : null;
        turnHeard = "";
        promiseNudged = false;
      }
      lastVoiceAt = now;
      return;
    }
    if (!callerSpeaking || now - lastVoiceAt < SPEECH_END_MS) return;
    callerSpeaking = false;
    speechEndAt = lastVoiceAt;
    callSinceSpeech = false;
    // A new turn: its hops start empty, except the barge-in that happened while the caller spoke.
    const bargeInStop = current.hops.bargeInStop;
    const startedOverReply = bargeInStop !== null && bargeInStartedAt === null;
    updateMetrics({
      hops: { ...emptyHops(), bargeInStop: startedOverReply ? bargeInStop : null },
      said: "",
    });
    performance.mark(`${HOP_MARK}speechEnd`, { detail: 0 });
    bargeInStartedAt = null;
    flushDeliveries();
  }

  async function start(): Promise<void> {
    try {
      context = new AudioContext({ sampleRate: 16_000 });
      await context.resume();
      if (closed) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } });
      if (closed) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      microphone = stream;
      await context.audioWorklet.addModule(new URL("./gemini-microphone.js", import.meta.url));
      if (closed) return;
      worklet = new AudioWorkletNode(context, "gemini-microphone", { numberOfOutputs: 0 });
      context.createMediaStreamSource(stream).connect(worklet);
      worklet.port.onmessage = ({ data }: MessageEvent<Int16Array>) => {
        if (!ready || muted() || closed) return;
        let peak = 0;
        for (const sample of data) peak = Math.max(peak, Math.abs(sample));
        setLevels((previous) => [...previous.slice(1), peak / 32768]);
        hearFrame(data, peak / 32768);
        const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        send({
          realtimeInput: { audio: { data: btoa(String.fromCharCode(...bytes)), mimeType: "audio/pcm;rate=16000" } },
        });
      };
      const auth = await port.token();
      taskSetup = auth.taskSetup === true;
      if (closed) return;
      socket = new WebSocket(`${SOCKET_URL}?access_token=${encodeURIComponent(auth.token)}`);
      socket.binaryType = "arraybuffer";
      setupTimeout = setTimeout(() => fail(), 10_000);
      socket.onopen = () => send({ setup: taskSetup ? GEMINI_LIVE_TASK_SETUP : GEMINI_LIVE_SETUP });
      socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
        if (closed) return;
        try {
          onMessage(typeof data === "string" ? data : new TextDecoder().decode(data));
        } catch {
          fail();
        }
      };
      socket.onerror = () => fail();
      socket.onclose = () => fail();
    } catch (cause) {
      fail(voiceCaptureError(cause));
    }
  }

  function toggleMute(): void {
    if (closed) return;
    const next = !muted();
    setMuted(next);
    for (const track of microphone?.getAudioTracks() ?? []) track.enabled = !next;
    if (next && ready) send({ realtimeInput: { audioStreamEnd: true } });
  }

  onCleanup(close);
  void start();
  return { phase, muted, error, levels, metrics, toggleMute, interrupt };
}
