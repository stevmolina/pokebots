import { base64ToBytes } from "@pokebots/team-client/base64";
import {
  createGeminiLiveCall,
  type GeminiLiveCall,
  type GeminiLivePhase,
  type GeminiLivePort,
} from "@pokebots/team-client/gemini-live-call";
import type { GeminiLiveMetrics } from "@pokebots/team-client/gemini-live-metrics";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { BackHandler } from "react-native";
import { Easing, ReduceMotion, type SharedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { speechNative } from "@/features/voice/model/speech-native";
import { subscribeTeamEvents } from "@/features/workspace/model/live-voice-events";
import { haptics } from "@/shared/lib/haptics";
import { holdRestart } from "@/shared/lib/restart-hold";
import { speechRecognition } from "@/shared/lib/speech-recognition";
import { currentText } from "@/shared/lib/text";
import { gptLiveCaption } from "../model/gpt-live-conversation";
import type { LiveConversationPhase } from "../model/live-conversation";
import type { LiveConversation } from "./use-live-conversation";

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const OPEN_MS = 460;
const CLOSE_MS = 400;
const LEVEL_MS = 100;
/** Gemini speaks 24 kHz 16-bit mono PCM. */
const REPLY_SAMPLE_RATE = 24_000;

/**
 * The speech module can stream the microphone as PCM and play PCM: an app binary from before them, or Expo Go,
 * cannot hold a Gemini 4 Live call.
 */
export const geminiLiveAudioAvailable = (): boolean =>
  typeof speechNative?.startCapture === "function" &&
  typeof speechNative.playPcm === "function" &&
  speechRecognition !== null;

interface GeminiLiveConversationInput {
  /** The user chose Gemini 4 Live, and the server and the app binary can run it in this agent chat. */
  active: boolean;
  /** The chat is in front and the user can write here. */
  enabled: boolean;
  /** The agent's server is connected. */
  online: boolean;
  focused: boolean;
  foreground: boolean;
  agentId: string;
  resolveTask: () => Promise<string | null>;
  /** The server of the chat: its host mints the token and runs the agent tasks. */
  serverId: string;
  requests: () => Pick<GeminiLivePort, "token" | "ask" | "reply" | "vocabulary">;
  /** The call shows the time of each step and its cost. */
  showTimings: boolean;
}

interface GeminiLiveState {
  open: boolean;
  phase: LiveConversationPhase;
  muted: boolean;
  caption: string;
  error: string | null;
  exit: "cancel" | null;
  /** Gemini is ready, so the microphone is heard. */
  connected: boolean;
  metrics: GeminiLiveMetrics | null;
}

const CLOSED: GeminiLiveState = {
  open: false,
  phase: "starting",
  muted: false,
  caption: "",
  error: null,
  exit: null,
  connected: false,
  metrics: null,
};

export interface GeminiLiveConversation extends LiveConversation {
  /** The timings and cost of the call, while the user wants them. */
  metrics: GeminiLiveMetrics | null;
}

/**
 * A voice conversation with an agent through Gemini 4 Live, as on desktop and the web. The host of the chat
 * mints a one-use Google token, and the phone streams the microphone straight to Google over a WebSocket. Gemini
 * answers conversation itself and gives explicit agent work to the agent of the chat, through the host. The
 * shared call of `@pokebots/team-client` holds the Voice Lab fixes. The phone's microphone has no echo
 * cancellation for the reply, so the call does not listen while Gemini speaks; Interrupt stops a reply.
 */
export function useGeminiLiveConversation(input: GeminiLiveConversationInput): GeminiLiveConversation {
  const [state, setState] = useState(CLOSED);
  const inputRef = useRef(input);
  inputRef.current = input;
  const presence = useSharedValue(0);
  const level = useSharedValue(0);
  const [controller] = useState(() => createController({ input: () => inputRef.current, setState, presence, level }));

  useEffect(() => {
    controller.connection(input.online);
  }, [controller, input.online]);

  // As the other conversations: a screen above the chat, or the app in the background, ends it. While the call
  // starts, Android reports the app as in the background for the microphone permission dialog.
  const starting = state.phase === "starting";
  useEffect(() => {
    if (state.open && (!input.focused || (!input.foreground && !starting))) controller.end();
  }, [controller, state.open, input.focused, input.foreground, starting]);

  const keepAwakeTag = useId();
  useEffect(() => {
    if (!state.open) return;
    activateKeepAwakeAsync(keepAwakeTag).catch(() => {});
    const releaseRestart = holdRestart();
    return () => {
      releaseRestart();
      deactivateKeepAwake(keepAwakeTag).catch(() => {});
    };
  }, [state.open, keepAwakeTag]);

  useEffect(() => {
    if (!state.open || !input.focused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      controller.end();
      return true;
    });
    return () => subscription.remove();
  }, [controller, state.open, input.focused]);

  useLayoutEffect(() => {
    controller.mount();
    return () => controller.dispose();
  }, [controller]);
  const owner = useRef({ agentId: input.agentId, serverId: input.serverId });
  useLayoutEffect(() => {
    const previous = owner.current;
    owner.current = { agentId: input.agentId, serverId: input.serverId };
    if (!input.focused || !input.enabled || previous.agentId !== input.agentId || previous.serverId !== input.serverId)
      controller.end();
  }, [controller, input.focused, input.enabled, input.agentId, input.serverId]);

  return {
    open: state.open,
    phase: state.phase,
    muted: state.muted,
    caption: state.caption,
    error: state.error,
    exit: state.exit,
    speakerId: null,
    available: input.active && geminiLiveAudioAvailable(),
    micOpen: state.connected && state.phase === "listening",
    level,
    presence,
    start: controller.start,
    toggleMute: controller.toggleMute,
    interrupt: controller.interrupt,
    end: controller.end,
    metrics: input.showTimings ? state.metrics : null,
  };
}

function createController({
  input,
  setState,
  presence,
  level,
}: {
  input: () => GeminiLiveConversationInput;
  setState: (change: (current: GeminiLiveState) => GeminiLiveState) => void;
  presence: SharedValue<number>;
  level: SharedValue<number>;
}) {
  // The copies that the steps read: a state read shows a write only after the next render.
  let mounted = false;
  let open = false;
  let exiting = false;
  let phase: LiveConversationPhase = "starting";
  let muted = false;
  /** The call failed or ended; an unmute starts a new one. */
  let failed = false;
  /** Each call, and the end, make the work of the call before them stale. */
  let generation = 0;
  let call: GeminiLiveCall | null = null;
  let capturing = false;
  let subscriptions: { remove(): void }[] = [];
  /** Gemini is ready, so the microphone is heard. */
  let connected = false;
  /** The reply chunks that the native player has not finished. */
  const parts = new Set<string>();
  let nextPart = 0;
  let metrics: GeminiLiveMetrics | null = null;
  let startedAt = 0;
  let turns = 0;

  const update = (change: Partial<GeminiLiveState>) => setState((current) => ({ ...current, ...change }));
  const setPhase = (next: LiveConversationPhase) => {
    phase = next;
    update({ phase: next });
  };
  const showCaption = () => {
    const text = phase === "speaking" ? metrics?.said : metrics?.heard;
    update({ caption: gptLiveCaption(text ?? "") });
  };

  function play(base64: string): void {
    const native = speechNative;
    if (!native) return;
    const bytes = base64ToBytes(base64);
    const id = `gemini-live-${generation}-${nextPart++}`;
    parts.add(id);
    native.playPcm(id, bytes, REPLY_SAMPLE_RATE);
    // The bars follow the loudness of each chunk while Gemini speaks.
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    const loudness = Math.sqrt(sum / Math.max(1, samples.length)) / 32768;
    level.set(withTiming(Math.min(1, Math.sqrt(loudness) * 1.4), { duration: LEVEL_MS }));
  }

  function stopPlaying(): void {
    parts.clear();
    speechNative?.stop();
  }

  function partEnded(id: string): void {
    if (!parts.delete(id) || parts.size > 0) return;
    level.set(withTiming(0, { duration: LEVEL_MS }));
    call?.playbackEnded();
  }

  function onCallPhase(next: GeminiLivePhase): void {
    if (!open || exiting) return;
    if (next === "listening" && !connected) {
      connected = true;
      update({ connected: true });
      mobileAnalytics.track("voice_conversation_action", {
        action: "start",
        server_kind: "remote",
        transcription: "cloud",
        result: "succeeded",
      });
    }
    if (next === "speaking" && phase !== "speaking") turns += 1;
    if (next !== phase && next !== "starting") {
      setPhase(next);
      showCaption();
    }
  }

  /** Ends the call and frees the microphone. */
  function release(): void {
    generation += 1;
    const current = call;
    call = null;
    current?.close();
    for (const subscription of subscriptions) subscription.remove();
    subscriptions = [];
    if (capturing) speechNative?.cancelCapture?.();
    capturing = false;
    if (parts.size) stopPlaying();
    level.set(0);
    connected = false;
    update({ connected: false });
  }

  function fail(message: string): void {
    failed = true;
    release();
    setPhase("listening");
    muted = true;
    update({ muted: true, error: message, caption: "" });
  }

  function hostPort(source: GeminiLiveConversationInput): GeminiLivePort {
    const { serverId } = source;
    return {
      ...source.requests(),
      onReplyReady: ({ agentId, taskId }, listener) =>
        subscribeTeamEvents((from, event) => {
          if (from !== serverId) return;
          if (
            taskId
              ? event.type === "thread-turn-completed" && event.taskId === taskId && event.turn.agentId === agentId
              : event.type === "turn-completed" && event.agentId === agentId
          )
            listener();
        }),
      onAgentText: ({ agentId, taskId }, listener) =>
        subscribeTeamEvents((from, event) => {
          if (from !== serverId) return;
          // The first streamed text, or the first step of the turn when the provider does not stream text.
          if (
            taskId
              ? event.type === "agent-task-conversation-delta" && event.taskId === taskId && event.agentId === agentId
              : (event.type === "conversation-delta" || event.type === "turn-progress") && event.agentId === agentId
          )
            listener();
        }),
    };
  }

  async function connect(): Promise<void> {
    const native = speechNative;
    const recognizer = speechRecognition;
    if (!native?.startCapture || !recognizer) return;
    release();
    const own = generation;
    const source = input();
    failed = false;
    metrics = null;
    setPhase("starting");
    update({ error: null, caption: "", metrics: null });
    // A reply of the phone voice must not play over the call.
    native.stop();
    const text = currentText();
    try {
      const permission = await recognizer.requestMicrophonePermissionsAsync();
      if (own !== generation) return;
      if (!permission.granted) {
        trackFailure("permission_denied");
        fail(text.t("mobile.chat.liveVoice.gptMicrophoneOff"));
        return;
      }
      const taskId = await source.resolveTask();
      if (own !== generation) return;
      const created = createGeminiLiveCall({
        port: hostPort(source),
        target: { agentId: source.agentId, ...(taskId === null ? {} : { taskId }) },
        audio: { play, stop: stopPlaying },
        fullDuplex: false,
        disconnectedMessage: () => currentText().t("mobile.chat.liveVoice.geminiEnded"),
        onPhase: (next) => {
          if (call === created) onCallPhase(next);
        },
        onMetrics: (next) => {
          if (call !== created) return;
          metrics = next;
          if (input().showTimings) update({ metrics: next });
          if (open && !exiting) showCaption();
        },
        onFail: (message) => {
          if (call !== created || !open || exiting) return;
          fail(message);
        },
      });
      call = created;
      created.setMuted(muted);
      subscriptions = [
        native.addListener("onCaptureAudio", ({ pcm }) => {
          if (call !== created) return;
          const bytes = base64ToBytes(pcm);
          created.hear(new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2)), pcm);
        }),
        native.addListener("onCaptureLevel", ({ level: value }) => {
          if (call !== created || phase !== "listening") return;
          level.set(withTiming(muted ? 0 : Math.min(1, Math.max(0, value)), { duration: LEVEL_MS }));
        }),
        native.addListener("onCaptureEnd", ({ error }) => {
          if (call !== created) return;
          capturing = false;
          if (!open || exiting) return;
          fail(
            text.t(
              error === "permission" ? "mobile.chat.liveVoice.gptMicrophoneOff" : "mobile.chat.liveVoice.geminiEnded",
            ),
          );
        }),
        native.addListener("onSpeechDone", ({ id }) => partEnded(id)),
        native.addListener("onSpeechError", ({ id }) => partEnded(id)),
      ];
      capturing = true;
      await native.startCapture("stream");
      if (own !== generation) return;
      await created.connect();
    } catch (error) {
      if (own !== generation) return;
      trackFailure("connection_failed");
      fail(text.errorMessage(error, text.t("mobile.chat.liveVoice.geminiFailed")));
    }
  }

  function trackFailure(code: "permission_denied" | "connection_failed"): void {
    mobileAnalytics.track("voice_conversation_action", {
      action: "start",
      server_kind: "remote",
      transcription: "cloud",
      result: "failed",
      failure_code: code,
    });
  }

  function closed(): void {
    open = false;
    exiting = false;
    setState(() => CLOSED);
  }

  return {
    /** No request reaches the host while the server is away, so the call stops until it is back. */
    connection(online: boolean): void {
      if (!open || exiting) return;
      if (!online && phase !== "offline") {
        release();
        setPhase("offline");
        update({ caption: "", error: currentText().t("mobile.chat.liveVoice.offline") });
      } else if (online && phase === "offline") {
        update({ error: null });
        if (muted) {
          failed = true;
          setPhase("listening");
        } else void connect();
      }
    },
    mount(): void {
      mounted = true;
    },
    start(): void {
      if (!mounted) return;
      const { active, enabled, online } = input();
      if (open || !active || !enabled || !geminiLiveAudioAvailable()) return;
      open = true;
      exiting = false;
      muted = false;
      startedAt = performance.now();
      turns = 0;
      setState(() => ({ ...CLOSED, open: true }));
      void haptics.impact("light");
      presence.set(withTiming(1, { duration: OPEN_MS, easing: EASE_OUT, reduceMotion: ReduceMotion.System }));
      if (online) void connect();
      else {
        setPhase("offline");
        update({ error: currentText().t("mobile.chat.liveVoice.offline") });
      }
    },
    /** The microphone stays open while it is muted, so an unmute does not start a new call. */
    toggleMute(): void {
      if (!open || exiting || phase === "offline") return;
      muted = !muted;
      call?.setMuted(muted);
      update({ muted });
      void haptics.selection();
      // A call that failed starts again on unmute.
      if (!muted && failed) void connect();
    },
    /** Stops the reply that plays. The call and the agent's work go on. */
    interrupt(): void {
      if (!open || exiting || phase !== "speaking") return;
      void haptics.impact("light");
      call?.interrupt();
    },
    end(): void {
      if (!open || exiting) return;
      exiting = true;
      release();
      update({ exit: "cancel" });
      void haptics.selection();
      mobileAnalytics.track("voice_conversation_action", {
        action: "end",
        server_kind: "remote",
        transcription: "cloud",
        result: "succeeded",
        duration_ms: performance.now() - startedAt,
        turn_count: turns,
      });
      presence.set(
        withTiming(0, { duration: CLOSE_MS, easing: EASE_OUT, reduceMotion: ReduceMotion.System }, (finished) => {
          if (finished) scheduleOnRN(closed);
        }),
      );
    },
    dispose(): void {
      mounted = false;
      if (open && !exiting) release();
      open = false;
    },
  };
}
