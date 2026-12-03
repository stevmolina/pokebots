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
import type { VoiceTarget } from "./voice-session-store";

type AgentToolAnswer = { result: string } | { error: string };
type GeminiLiveMessage =
  | { setup: typeof GEMINI_LIVE_SETUP }
  | { realtimeInput: { audio: { data: string; mimeType: string } } | { audioStreamEnd: true } }
  | {
      toolResponse: {
        functionResponses: { id: string; name: string; response: AgentToolAnswer; scheduling: string }[];
      };
    };

export interface GeminiLivePort {
  token(): Promise<{ token: string; taskSetup?: boolean }>;
  ask(target: VoiceTarget, text: string): Promise<string>;
  reply(id: string): Promise<string | null>;
  onReplyReady?(target: VoiceTarget, listener: () => void): () => void;
}

const SOCKET_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
export function createGeminiLiveConversation(port: GeminiLivePort, target: VoiceTarget) {
  const [phase, setPhase] = createSignal<VoicePhase>("starting");
  const [muted, setMuted] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [levels, setLevels] = createSignal<number[]>(new Array(SPEECH_LEVEL_COUNT).fill(0));
  const sources = new Set<AudioBufferSourceNode>();
  const seen = new Set<string>();
  const staged = new Map<string, string>();
  const pending = new Map<string, { timer?: ReturnType<typeof setTimeout>; check?: () => void }>();
  const stopReplyEvents = port.onReplyReady?.(target, () => {
    for (const request of pending.values()) request.check?.();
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

  function send(value: GeminiLiveMessage): void {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
  }

  function interrupt(): void {
    for (const source of sources) {
      source.stop();
      source.disconnect();
    }
    sources.clear();
    nextAudioAt = 0;
    setPhase("listening");
  }

  function close(): void {
    if (closed) return;
    closed = true;
    clearTimeout(limit);
    clearTimeout(setupTimeout);
    stopReplyEvents?.();
    for (const request of pending.values()) clearTimeout(request.timer);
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
      if (sources.size === 0) setPhase("listening");
    };
    nextAudioAt = Math.max(context.currentTime + 0.02, nextAudioAt);
    node.start(nextAudioAt);
    nextAudioAt += buffer.duration;
    setPhase("speaking");
  }

  function answer(id: string, response: AgentToolAnswer, scheduling = "WHEN_IDLE"): void {
    send({ toolResponse: { functionResponses: [{ id, name: GEMINI_LIVE_ASK_AGENT, response, scheduling }] } });
  }

  async function ask(id: string, text: string): Promise<void> {
    const request: { timer?: ReturnType<typeof setTimeout>; check?: () => void } = {};
    pending.set(id, request);
    const finish = (response: AgentToolAnswer) => {
      if (pending.delete(id)) answer(id, response);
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

  function finishTurn(): void {
    let dispatched = false;
    for (const [id, request] of staged) {
      if (spokeThisTurn || dispatched || !request) {
        answer(id, { error: "No agent task was started for this call." }, "SILENT");
      } else {
        dispatched = true;
        void ask(id, request);
      }
    }
    staged.clear();
    spokeThisTurn = false;
  }

  function onMessage(payload: string): void {
    const value = JSON.parse(payload);
    if (!isDynamicRecord(value)) return;
    if (value.setupComplete) {
      ready = true;
      clearTimeout(setupTimeout);
      setPhase("listening");
    }
    if (value.goAway) {
      fail();
      return;
    }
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
          const request = call.args.request.trim();
          if (taskSetup) staged.set(call.id, request);
          else if (request) void ask(call.id, request);
        }
      }
    }
    const content = value.serverContent;
    if (!isDynamicRecord(content)) return;
    if (content.interrupted) {
      interrupt();
      staged.clear();
      spokeThisTurn = false;
      return;
    }
    const turn = content.modelTurn;
    if (isDynamicRecord(turn) && Array.isArray(turn.parts)) {
      for (const part of turn.parts) {
        if (!isDynamicRecord(part) || !isDynamicRecord(part.inlineData)) continue;
        const { mimeType, data } = part.inlineData;
        if (typeof mimeType !== "string" || !mimeType.startsWith("audio/pcm") || typeof data !== "string") continue;
        spokeThisTurn = true;
        play(data);
      }
    }
    if (content.turnComplete) finishTurn();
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
  return { phase, muted, error, levels, toggleMute, interrupt };
}
