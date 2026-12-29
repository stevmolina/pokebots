import { bytesToBase64 } from "@pokebots/team-client/base64";
import { createGeminiLiveCall, type GeminiLivePort } from "@pokebots/team-client/gemini-live-call";
import { emptyHops, emptyUsage, type GeminiLiveMetrics } from "@pokebots/team-client/gemini-live-metrics";
import type { VoicePhase } from "@pokebots/ui/features/conversation/VoicePill";
import { currentText } from "@pokebots/ui/text";
import { createSignal, onCleanup } from "solid-js";
import { useReloadBlocker } from "../../../reload-safety";
import { SPEECH_LEVEL_COUNT } from "../../speech/speech-playback";
import { voiceCaptureError } from "../voice-status";
import type { VoiceTarget } from "./voice-session-store";

/** Each hop is also a performance mark with this prefix, so a test can read the hops of every turn. */
const HOP_MARK = "pokebots:gemini-live:";

/**
 * A Gemini 4 Live call in the browser and the desktop app: the shared call of `@pokebots/team-client` with the
 * microphone of an audio worklet and the speaker of Web Audio. The browser cancels the echo of the reply, so the
 * caller can talk over it.
 */
export function createGeminiLiveConversation(port: GeminiLivePort, target: VoiceTarget) {
  const [phase, setPhase] = createSignal<VoicePhase>("starting");
  const [muted, setMuted] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [levels, setLevels] = createSignal<number[]>(new Array(SPEECH_LEVEL_COUNT).fill(0));
  const [metrics, setMetrics] = createSignal<GeminiLiveMetrics>({
    hops: emptyHops(),
    usage: emptyUsage(),
    heard: "",
    said: "",
    language: null,
  });
  const sources = new Set<AudioBufferSourceNode>();
  let microphone: MediaStream | undefined;
  let context: AudioContext | undefined;
  let worklet: AudioWorkletNode | undefined;
  let nextAudioAt = 0;
  let released = false;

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
      if (sources.delete(node) && sources.size === 0) call.playbackEnded();
    };
    nextAudioAt = Math.max(context.currentTime + 0.02, nextAudioAt);
    node.start(nextAudioAt);
    nextAudioAt += buffer.duration;
  }

  function stop(): void {
    for (const source of sources) {
      source.stop();
      source.disconnect();
    }
    sources.clear();
    nextAudioAt = 0;
  }

  /** Frees the microphone and the audio context. */
  function release(): void {
    if (released) return;
    released = true;
    if (worklet) {
      worklet.port.onmessage = null;
      worklet.disconnect();
    }
    for (const track of microphone?.getTracks() ?? []) track.stop();
    if (context) void context.close().catch(() => {});
  }

  const call = createGeminiLiveCall({
    port,
    target,
    audio: { play, stop },
    fullDuplex: true,
    disconnectedMessage: () => currentText().t("error.voice.live.disconnected"),
    onPhase: setPhase,
    onMetrics: setMetrics,
    onFail: (message) => {
      release();
      setError(message);
      setMuted(true);
    },
    onMark: (name, value) => performance.mark(`${HOP_MARK}${name}`, { detail: value }),
  });

  async function start(): Promise<void> {
    try {
      context = new AudioContext({ sampleRate: 16_000 });
      await context.resume();
      if (released) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } });
      if (released) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      microphone = stream;
      await context.audioWorklet.addModule(new URL("./gemini-microphone.js", import.meta.url));
      if (released) return;
      worklet = new AudioWorkletNode(context, "gemini-microphone", { numberOfOutputs: 0 });
      context.createMediaStreamSource(stream).connect(worklet);
      worklet.port.onmessage = ({ data }: MessageEvent<Int16Array>) => {
        const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        if (!call.hear(data, bytesToBase64(bytes))) return;
        let peak = 0;
        for (const sample of data) peak = Math.max(peak, Math.abs(sample));
        setLevels((previous) => [...previous.slice(1), peak / 32768]);
      };
      await call.connect();
    } catch (cause) {
      call.fail(voiceCaptureError(cause));
    }
  }

  function toggleMute(): void {
    if (released) return;
    const next = !muted();
    setMuted(next);
    for (const track of microphone?.getAudioTracks() ?? []) track.enabled = !next;
    call.setMuted(next);
  }

  useReloadBlocker("call", () => true);
  onCleanup(() => {
    call.close();
    release();
  });
  void start();
  return { phase, muted, error, levels, metrics, toggleMute, interrupt: call.interrupt };
}
