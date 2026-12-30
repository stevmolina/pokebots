import { VOICE_AUDIO_LIMITS, VOICE_MODELS, VOICE_STREAM_LIMITS, type VoiceModelId } from "@pokebots/contracts/ipc";
import {
  inferManagedVoiceCorrection,
  MANAGED_VOICE_MAX_SECONDS,
  MANAGED_VOICE_MAX_WAV,
} from "@pokebots/contracts/managed-voice";
import { encodeVoiceServerWav } from "@pokebots/contracts/voice-server";
import { VOICE_LIMIT_WARNING_SECONDS } from "@pokebots/ui/features/conversation/VoiceRecordingMorph";
import { currentText } from "@pokebots/ui/text";
import { onCleanup, untrack } from "solid-js";
import { desktopAnalytics } from "../../../analytics";
import { unlockCompletionSound } from "../../../completion-sound";
import { useReloadBlocker } from "../../../reload-safety";
import { playVoiceLimitStop, playVoiceLimitWarning } from "../../../voice-limit-sound";
import { appendVoiceTranscript, encodePcm16, recordingToSamples, recordingToWav } from "../../../voice-recording";
import { forgetDictatedMessage, noteDictatedMessage, stopSpokenReply } from "../../speech/speech-replies";
import { EMPTY_DRAFT } from "../composer-draft";
import { composerDraftKey } from "../conversation-keys";
import { conversationRuntime } from "../conversation-runtime";
import type { ComposerDraft, ConversationProps, ConversationTarget, VoiceLiveTranscript } from "../conversation-types";
import { recordDesktopVoiceCorrection } from "../desktop-gemini-live";
import { type createManagedVoiceNotice, managedVoiceChoice } from "../managed-voice-notice";
import { voiceCaptureError, voiceTranscriptionError } from "../voice-status";

/**
 * How often the recording so far is transcribed again while you speak. Parakeet reads a minute of
 * audio in about a second, so the whole recording is sent each time rather than a sliding window,
 * and a pass that is still running makes the next tick wait instead of queueing behind it.
 */
const LIVE_TRANSCRIPT_INTERVAL_MS = 1_000;
/** How often a streamed dictation sends the new audio to ElevenLabs. */
const STREAM_INTERVAL_MS = 250;

/** The recording waveform: how many level samples it shows, and how often a new one arrives. */
export const VOICE_LEVEL_COUNT = 24;
const VOICE_LEVEL_INTERVAL_MS = 80;
/**
 * Waveform loudness, in dB: how fast the noise floor rises and the loudest sound fades per sample,
 * and the smallest speech scale above the floor.
 */
const VOICE_DIGITAL_SILENCE_DB = -90;
const VOICE_NOISE_RISE_DB = 0.1;
const VOICE_NOISE_MARGIN_DB = 6;
const VOICE_PEAK_FALL_DB = 0.05;
const VOICE_MIN_RANGE_DB = 12;

/** A dictation that streams to ElevenLabs through main. */
export interface VoiceCloudStream {
  streamId: string;
  /** How many 16 kHz samples main has received. */
  sentSamples: number;
  /** Stops the transcript events of this stream. */
  stopTranscript: () => void;
}

interface VoiceSubmitHooks {
  saveEdit: (
    draftOverride?: ComposerDraft,
    target?: ConversationTarget & { deliveryId: string; originalAttachmentIds: string[] },
    submittedSnapshot?: ComposerDraft,
  ) => Promise<boolean>;
  submit: (
    draftOverride?: ComposerDraft,
    targetOverride?: ConversationTarget,
    submittedSnapshot?: ComposerDraft,
  ) => Promise<boolean>;
  restoreTranscript: (target: ConversationTarget, transcript: string) => void;
}

export type VoiceRecordingTarget = Omit<VoiceLiveTranscript, "text">;

interface VoiceTranscription {
  text: string;
  managed?: boolean;
}

interface VoiceTranscriptionRequest {
  target: VoiceRecordingTarget;
  transcribe: () => Promise<VoiceTranscription>;
  audioDurationSeconds: number;
  atLimit: boolean;
  runtime: ReturnType<typeof conversationRuntime>;
  managed: { accountId: string; terms: string[] } | undefined;
}

export interface VoiceRecordingFailure extends VoiceTranscriptionRequest {
  message: string;
}

/** What the voice store reads from its view: the agent and server it dictates for, and the runtime. */
type VoiceStoreProps = Pick<ConversationProps, "runtime"> & {
  agent: (Pick<NonNullable<ConversationProps["agent"]>, "id"> & { name?: string }) | undefined;
  server: Pick<NonNullable<ConversationProps["server"]>, "id"> | undefined;
};

export interface VoiceStoreDeps {
  props: VoiceStoreProps;
  resources: {
    voiceSubmitRequest:
      | undefined
      | {
          agentId: string;
          serverId: string;
          draft: ComposerDraft;
          queuedEdit: { deliveryId: string; originalAttachmentIds: string[] } | undefined;
        };
    voiceDisposed: boolean;
    voiceRequestGeneration: number;
    voiceRecorder: Pick<MediaRecorder, "state" | "stop"> | undefined;
    voiceStream: { getTracks(): Array<Pick<MediaStreamTrack, "stop">> } | undefined;
    voiceRecordingTimer: ReturnType<typeof setTimeout> | undefined;
    voiceElapsedTimer: ReturnType<typeof setInterval> | undefined;
    voiceChunks: Blob[];
    voiceLiveRequest: Promise<void> | undefined;
    voiceCloudStream: VoiceCloudStream | undefined;
    voiceMeterStop: (() => void) | undefined;
    voiceAgentId: string | undefined;
    voiceServerId: string | undefined;
    voiceThreadSend: boolean;
  };
  managedVoiceNotice?: ReturnType<typeof createManagedVoiceNotice>;
  voicePhase: () => "idle" | "preparing" | "requesting" | "recording" | "transcribing";
  setVoicePhase: (phase: "idle" | "preparing" | "requesting" | "recording" | "transcribing") => void;
  setVoiceModelProgress: (progress: number | null) => void;
  voiceElapsedSeconds: () => number;
  setVoiceElapsedSeconds: (seconds: number) => void;
  setVoiceLiveTranscript: (transcript: VoiceLiveTranscript | null) => void;
  /** The side thread draft that the last recording was started for. It stays set after the recording. */
  voiceThreadKey: () => string | undefined;
  setVoiceThreadKey: (key: string | undefined) => void;
  setVoiceLevels: (levels: number[]) => void;
  /** The main chat and threads keep one failed recording in memory across navigation. */
  retryState?: {
    failure: () => VoiceRecordingFailure | undefined;
    setFailure: (failure: VoiceRecordingFailure | undefined) => void;
    setFinalTarget: (target: VoiceRecordingTarget | undefined) => void;
  };
  drafts: () => Record<string, ComposerDraft>;
  setDrafts: (update: (current: Record<string, ComposerDraft>) => Record<string, ComposerDraft>) => void;
  setConversationErrors: (update: (current: Record<string, string>) => Record<string, string>) => void;
  setComposerError: (error: string | null, targetOverride?: ConversationTarget) => void;
  setComposerFocusRequest: (update: (current: number) => number) => void;
  clearConversationError: (target: ConversationTarget) => void;
  setConversationError: (target: ConversationTarget, message: string) => void;
  viewIsMounted: () => boolean;
  /** Shows or ends the notice that the recording of this conversation stopped at the time limit. */
  setVoiceLimitReached?: (target: ConversationTarget, reached: boolean) => void;
  hooks: VoiceSubmitHooks;
  /** The open side thread. A recording for it puts its text in the thread's draft. */
  thread?: VoiceThreadHooks;
}

/** What a recording for a side thread needs. The agent's own chat is covered while a thread is open. */
interface VoiceThreadHooks {
  /** Whether the side thread with this draft key is open. Undefined asks for the agent's own chat. */
  isOpen: (key: string | undefined) => boolean;
  appendTranscript: (key: string, text: string) => void;
  /** Sends the thread's draft, when that thread is still open. The message box stays locked until it ends. */
  send: (key: string) => Promise<void>;
  reportError: (message: string) => void;
  /** The recording stopped at the time limit. */
  reportLimit: () => void;
}

export function createVoiceStore(deps: VoiceStoreDeps) {
  const { resources } = deps;
  /** The model that `prepareModel` downloads, so the progress of another model is not shown. */
  let preparingModelId: VoiceModelId | null = null;
  /** The recording that is being transcribed stopped at the time limit, not at the user's click. */
  let stoppedAtLimit = false;
  let localOnlyRecording = false;
  let managedRecording: { accountId: string; terms: string[] } | undefined;
  let recordingRuntime: ReturnType<typeof conversationRuntime> | undefined;
  let retrying = false;

  /** Starts a recording for the agent's own chat, or for the side thread whose draft is `threadKey`. */
  async function startVoiceRecording(threadKey?: string): Promise<void> {
    const agentId = deps.props.agent?.id;
    const agentName = deps.props.agent?.name;
    const serverId = deps.props.server?.id ?? "local";
    if (!agentId || deps.voicePhase() !== "idle") return;
    deps.setVoiceThreadKey(threadKey);
    // The user speaks again: the reply that is read aloud stops.
    stopSpokenReply();
    // The limit cues play up to two minutes after this click, and audio starts surely only from one.
    unlockCompletionSound();
    const target = { agentId, serverId };
    const destination = { ...target, threadKey };
    // The agent's own chat is covered by the thread, so a thread recording reports its errors there.
    const fail = (message: string) =>
      threadKey === undefined ? deps.setConversationError(target, message) : deps.thread?.reportError(message);
    // A recording also ends when its message box closes or is covered before the microphone opens.
    const stillOpen = () =>
      deps.viewIsMounted() && (deps.thread ? deps.thread.isOpen(threadKey) : threadKey === undefined);
    if (threadKey === undefined) {
      deps.setVoiceLimitReached?.(target, false);
      deps.clearConversationError(target);
      deps.setComposerError(null);
    }
    resources.voiceSubmitRequest = undefined;
    const generation = ++resources.voiceRequestGeneration;
    deps.setVoicePhase("preparing");
    deps.setVoiceModelProgress(0);
    let stream: MediaStream | undefined;
    let cloud: VoiceCloudStream | undefined;
    try {
      const voice = conversationRuntime(deps.props).voice;
      const [settings, server] = await Promise.all([voice.getSettings(), voice.getServer()]);
      const runtime = conversationRuntime(deps.props);
      const managedAccount = runtime.managedVoice?.dictation()
        ? runtime.managedVoice.accountId
        : settings.managedAccountId;
      const choice = managedAccount
        ? await deps.managedVoiceNotice?.ask(deps.props.runtime ? managedAccount : "desktop")
        : undefined;
      const managed =
        choice === "cloud" && managedAccount
          ? { accountId: managedAccount, terms: agentName ? [agentName] : [] }
          : undefined;
      const localOnly =
        choice === "local" || managedVoiceChoice(deps.props.runtime?.managedVoice?.accountId ?? "desktop") === "local";
      preparingModelId = settings.modelId;
      const model = VOICE_MODELS.find((candidate) => candidate.id === settings.modelId);
      const own = server?.routes.dictation === true;
      const livePreview = !localOnly && !managed && !deps.props.runtime && !own && (model?.livePreview ?? true);
      const streamed = !localOnly && !managed && !own && model?.kind === "cloud" && model.provider === "elevenlabs";
      if (resources.voiceDisposed || resources.voiceRequestGeneration !== generation) return;
      if (choice === null) {
        deps.setVoicePhase("idle");
        return;
      }
      const modelStatus = managed || localOnly ? null : await voice.prepareModel();
      if (resources.voiceDisposed || resources.voiceRequestGeneration !== generation) return;
      if (modelStatus && modelStatus.phase !== "ready") {
        deps.setVoicePhase("idle");
        deps.setVoiceModelProgress(null);
        fail(currentText().errorMessage(modelStatus.message, currentText().t("composer.voice.prepareFailed")));
        return;
      }
      if (!stillOpen()) {
        deps.setVoicePhase("idle");
        deps.setVoiceModelProgress(null);
        return;
      }
      deps.setVoicePhase("requesting");
      deps.setVoiceModelProgress(null);
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (resources.voiceDisposed || !stillOpen() || resources.voiceRequestGeneration !== generation) {
        for (const track of stream.getTracks()) track.stop();
        if (!resources.voiceDisposed && resources.voiceRequestGeneration === generation) deps.setVoicePhase("idle");
        return;
      }
      cloud = streamed ? await openCloudStream(destination, fail, stillOpen, generation) : undefined;
      if (streamed && !cloud) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      const recorder = new MediaRecorder(stream);
      resources.voiceStream = stream;
      resources.voiceRecorder = recorder;
      recordingRuntime = runtime;
      managedRecording = managed;
      localOnlyRecording = localOnly;
      resources.voiceAgentId = agentId;
      resources.voiceServerId = serverId;
      resources.voiceThreadSend = false;
      resources.voiceChunks = [];
      deps.setVoiceLiveTranscript(null);
      recorder.addEventListener("dataavailable", (event) => {
        // A cancelled recorder still delivers its last chunk; it belongs to nothing.
        if (event.data.size === 0 || resources.voiceRecorder !== recorder) return;
        resources.voiceChunks.push(event.data);
        // The last chunk arrives after Stop, and the final pass already covers it.
        if (livePreview && recorder.state === "recording" && !resources.voiceLiveRequest) {
          const request = cloud ? streamNewAudio(recorder, cloud) : refreshLiveTranscript(recorder, destination);
          resources.voiceLiveRequest = request.finally(() => {
            resources.voiceLiveRequest = undefined;
          });
        }
      });
      recorder.addEventListener("stop", () => {
        if (resources.voiceRecorder === recorder) void finishVoiceRecording(recorder.mimeType);
      });
      recorder.start(cloud ? STREAM_INTERVAL_MS : LIVE_TRANSCRIPT_INTERVAL_MS);
      startVoiceMeter(stream);
      startVoiceElapsedTimer();
      deps.retryState?.setFailure(undefined);
      deps.setVoicePhase("recording");
      resources.voiceRecordingTimer = setTimeout(
        stopVoiceRecordingAtLimit,
        (managed ? MANAGED_VOICE_MAX_SECONDS : VOICE_AUDIO_LIMITS.maximumSeconds) * 1_000,
      );
    } catch (error) {
      // The recorder failed after the microphone opened: release it, or the OS keeps it in use.
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
        if (resources.voiceStream === stream) {
          resources.voiceStream = undefined;
          resources.voiceRecorder = undefined;
        }
      }
      // A stream that no recording uses would take the next recording's audio.
      if (cloud && resources.voiceCloudStream === cloud) cancelCloudStream();
      if (resources.voiceRequestGeneration === generation) deps.setVoicePhase("idle");
      fail(voiceCaptureError(error));
    }
  }

  /**
   * Opens the ElevenLabs stream after the microphone. Answers nothing when the stream cannot open or
   * the request was replaced; the phase and the error are then already set.
   */
  async function openCloudStream(
    destination: Omit<VoiceLiveTranscript, "text">,
    fail: (message: string) => void,
    stillOpen: () => boolean,
    generation: number,
  ): Promise<VoiceCloudStream | undefined> {
    const voice = conversationRuntime(deps.props).voice;
    let streamId: string;
    try {
      ({ streamId } = await voice.startStream());
    } catch (error) {
      if (resources.voiceRequestGeneration === generation) deps.setVoicePhase("idle");
      fail(voiceTranscriptionError(error));
      return undefined;
    }
    if (resources.voiceDisposed || !stillOpen() || resources.voiceRequestGeneration !== generation) {
      void voice.cancelStream({ streamId }).catch(() => {});
      if (!resources.voiceDisposed && resources.voiceRequestGeneration === generation) deps.setVoicePhase("idle");
      return undefined;
    }
    const stopTranscript = voice.onStreamTranscript((event) => {
      if (event.streamId === streamId && !resources.voiceDisposed)
        deps.setVoiceLiveTranscript({ ...destination, text: event.text.trim() });
    });
    const cloud = { streamId, sentSamples: 0, stopTranscript };
    resources.voiceCloudStream = cloud;
    return cloud;
  }

  /** Sends the audio that main does not have yet. Each pass decodes the whole recording again. */
  async function sendCloudAudio(
    cloud: VoiceCloudStream,
    samples: Float32Array,
    voice = conversationRuntime(deps.props).voice,
  ): Promise<void> {
    const pcm = encodePcm16(samples.subarray(cloud.sentSamples));
    cloud.sentSamples = Math.max(cloud.sentSamples, samples.length);
    // A copy for each part, because IPC would copy the whole buffer of a view.
    for (let offset = 0; offset < pcm.byteLength; offset += VOICE_STREAM_LIMITS.maximumChunkBytes)
      await voice.appendStream({
        streamId: cloud.streamId,
        pcm: pcm.slice(offset, offset + VOICE_STREAM_LIMITS.maximumChunkBytes),
      });
  }

  /** A failed stream does not hear the rest: Stop now, and the final pass reports the failure. */
  async function streamNewAudio(recorder: MediaRecorder, cloud: VoiceCloudStream): Promise<void> {
    let samples: Float32Array;
    try {
      samples = await recordingToSamples(new Blob(resources.voiceChunks, { type: recorder.mimeType }));
    } catch {
      // The next pass, or the final one, decodes the recording again.
      return;
    }
    try {
      await sendCloudAudio(cloud, samples);
    } catch {
      if (resources.voiceRecorder === recorder) stopVoiceRecording();
    }
  }

  /** Ends the stream in main and drops its text. */
  function cancelCloudStream(): void {
    const cloud = resources.voiceCloudStream;
    if (!cloud) return;
    resources.voiceCloudStream = undefined;
    cloud.stopTranscript();
    void conversationRuntime(deps.props)
      .voice.cancelStream({ streamId: cloud.streamId })
      .catch(() => {});
  }

  const removeVoiceModelListener = conversationRuntime(deps.props).voice.onModelStatus((status) => {
    // Settings can download another model at the same time.
    if (deps.voicePhase() !== "preparing" || status.modelId !== preparingModelId) return;
    deps.setVoiceModelProgress(status.progress);
  });
  onCleanup(removeVoiceModelListener);
  useReloadBlocker("recording", () => untrack(deps.voicePhase) !== "idle");

  function stopVoiceRecording(): void {
    if (deps.voicePhase() !== "recording" || resources.voiceRecorder?.state !== "recording") return;
    if (resources.voiceAgentId && resources.voiceServerId) {
      deps.retryState?.setFinalTarget({
        agentId: resources.voiceAgentId,
        serverId: resources.voiceServerId,
        threadKey: deps.voiceThreadKey(),
      });
    }
    deps.setVoicePhase("transcribing");
    stopVoiceElapsedTimer();
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    resources.voiceRecordingTimer = undefined;
    resources.voiceRecorder.stop();
    stopVoiceStream();
  }

  /** Stops a side thread's recording, and the thread sends its draft when the text is in it. */
  function stopVoiceRecordingAndSend(): void {
    if (
      deps.voicePhase() !== "recording" ||
      resources.voiceRecorder?.state !== "recording" ||
      deps.voiceThreadKey() === undefined
    )
      return;
    resources.voiceThreadSend = true;
    stopVoiceRecording();
  }

  /** The recording reached the time limit: a chime says so, as the user may not look at the screen. */
  function stopVoiceRecordingAtLimit(): void {
    if (deps.voicePhase() !== "recording" || !resources.voiceRecorder) return;
    playVoiceLimitStop();
    stoppedAtLimit = true;
    stopVoiceRecording();
  }

  /** Discards the recording: nothing is transcribed and the draft stays as it was. */
  function cancelVoiceRecording(): void {
    const recorder = resources.voiceRecorder;
    if (deps.voicePhase() !== "recording" || recorder?.state !== "recording") return;
    stopVoiceElapsedTimer();
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    resources.voiceRecordingTimer = undefined;
    resources.voiceRecorder = undefined;
    resources.voiceAgentId = undefined;
    resources.voiceServerId = undefined;
    resources.voiceThreadSend = false;
    resources.voiceChunks = [];
    resources.voiceSubmitRequest = undefined;
    recordingRuntime = undefined;
    managedRecording = undefined;
    recorder.stop();
    stopVoiceStream();
    cancelCloudStream();
    deps.setVoiceLiveTranscript(null);
    deps.setVoicePhase("idle");
  }

  /**
   * Samples the microphone loudness for the waveform. The meter is decoration: where Web Audio
   * cannot read the stream, the waveform stays flat and the recording is not affected.
   */
  function startVoiceMeter(stream: MediaStream): void {
    resources.voiceMeterStop?.();
    let levels: number[] = new Array(VOICE_LEVEL_COUNT).fill(0);
    deps.setVoiceLevels(levels);
    let context: AudioContext | undefined;
    let analyser: AnalyserNode;
    try {
      context = new AudioContext();
      analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(stream).connect(analyser);
    } catch {
      void context?.close();
      return;
    }
    const samples = new Float32Array(analyser.fftSize);
    // Room noise differs between microphones, so loudness counts from a noise floor that follows
    // the quietest recent sound. It starts at the first sample, taken just after the click and before
    // the user speaks. It falls at once and rises slowly, so speech does not become the floor.
    let noiseDb = Number.POSITIVE_INFINITY;
    // Microphone gain differs too, so the scale reaches up to the loudest recent sound.
    let peakDb = Number.NEGATIVE_INFINITY;
    let shown = 0;
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const db = 20 * Math.log10(Math.max(Math.sqrt(sum / samples.length), 1e-5));
      // Digital silence comes before the stream flows and from a muted input; no real room is that quiet.
      if (db > VOICE_DIGITAL_SILENCE_DB) {
        noiseDb = db < noiseDb ? db : Math.min(db, noiseDb + VOICE_NOISE_RISE_DB);
        peakDb = Math.max(db, peakDb - VOICE_PEAK_FALL_DB);
      }
      const range = Math.max(VOICE_MIN_RANGE_DB, peakDb - noiseDb - VOICE_NOISE_MARGIN_DB);
      const loudness = Math.min(1, Math.max(0, (db - noiseDb - VOICE_NOISE_MARGIN_DB) / range));
      // Squared, so ordinary syllables differ in height and only the loudest fill the bar.
      const level = loudness * loudness;
      // Rise quickly with a word and fall back gently, so bars do not flicker between syllables.
      shown += (level - shown) * (level > shown ? 0.7 : 0.45);
      levels = [...levels.slice(1), shown];
      deps.setVoiceLevels(levels);
    }, VOICE_LEVEL_INTERVAL_MS);
    const meterContext = context;
    resources.voiceMeterStop = () => {
      clearInterval(timer);
      void meterContext.close();
      resources.voiceMeterStop = undefined;
    };
  }

  /**
   * Shows what was said so far. It is a preview: a failure here says nothing the final pass will
   * not say better, so it is dropped, and a result that arrives after the recorder stopped is
   * dropped too, because the final transcript is about to replace it.
   */
  async function refreshLiveTranscript(
    recorder: MediaRecorder,
    destination: Omit<VoiceLiveTranscript, "text">,
  ): Promise<void> {
    try {
      const audio = await recordingToWav(new Blob(resources.voiceChunks, { type: recorder.mimeType }));
      const result = await conversationRuntime(deps.props).voice.transcribe({ audio, preview: true });
      if (resources.voiceRecorder === recorder && !resources.voiceDisposed)
        deps.setVoiceLiveTranscript({ ...destination, text: result.text.trim() });
    } catch {
      // The final transcription reports its own error.
    }
  }

  async function finishVoiceRecording(mimeType: string): Promise<void> {
    const targetAgentId = resources.voiceAgentId;
    const targetServerId = resources.voiceServerId;
    const threadKey = deps.voiceThreadKey();
    const sendThread = resources.voiceThreadSend;
    const chunks = resources.voiceChunks;
    const submitRequest = resources.voiceSubmitRequest;
    const managed = managedRecording;
    const onDevice = localOnlyRecording;
    const runtime = recordingRuntime ?? conversationRuntime(deps.props);
    recordingRuntime = undefined;
    managedRecording = undefined;
    const atLimit = stoppedAtLimit;
    stoppedAtLimit = false;
    const cloud = resources.voiceCloudStream;
    resources.voiceCloudStream = undefined;
    resources.voiceRecorder = undefined;
    resources.voiceAgentId = undefined;
    resources.voiceServerId = undefined;
    resources.voiceThreadSend = false;
    resources.voiceChunks = [];
    resources.voiceSubmitRequest = undefined;
    // The recorder also stops by itself, for example when the microphone is disconnected. Then the
    // limit timer must not stop the next recording before its time.
    stopVoiceElapsedTimer();
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    resources.voiceRecordingTimer = undefined;
    stopVoiceStream();
    if (!targetAgentId || !targetServerId || resources.voiceDisposed) {
      if (cloud) {
        cloud.stopTranscript();
        void runtime.voice.cancelStream({ streamId: cloud.streamId }).catch(() => {});
      }
      return;
    }
    const target = { agentId: targetAgentId, serverId: targetServerId, threadKey };
    showFinalTranscription(target);
    const audio = new Blob(chunks, { type: mimeType });
    const request: VoiceTranscriptionRequest = {
      target,
      runtime,
      managed,
      atLimit,
      audioDurationSeconds: deps.voiceElapsedSeconds(),
      transcribe: async () => {
        if (audio.size === 0) throw new Error(currentText().t("composer.voice.noSpeechRecorded"));
        let wav = await recordingToWav(audio);
        if (managed && wav.length > MANAGED_VOICE_MAX_WAV)
          wav = encodeVoiceServerWav(wav.subarray(44, MANAGED_VOICE_MAX_WAV), 16_000);
        const client = runtime.managedVoice?.calls;
        return managed && client
          ? client.transcribe(wav, managed.terms).then(
              (transcript) => ({ ...transcript, managed: true }),
              () => runtime.voice.transcribe({ audio: wav }),
            )
          : runtime.voice.transcribe({
              audio: wav,
              ...(managed ? { managed } : {}),
              ...(onDevice ? { onDevice } : {}),
            });
      },
    };
    try {
      const result = await runVoiceTranscription(request, audio.size > 0, async () => {
        // The voice host takes one request at a time; let the preview finish first.
        await resources.voiceLiveRequest;
        if (!cloud) return request.transcribe();
        // Main ends the stream when it finishes, also when it fails. A retry uses the complete audio.
        try {
          if (audio.size > 0) await sendCloudAudio(cloud, await recordingToSamples(audio), runtime.voice);
        } catch (error) {
          void runtime.voice.cancelStream({ streamId: cloud.streamId }).catch(() => {});
          throw error;
        }
        return runtime.voice.finishStream({ streamId: cloud.streamId });
      });
      if (result && !resources.voiceDisposed) await applyVoiceTranscript(request, result, submitRequest, sendThread);
    } catch (error) {
      // The audio was already transcribed. Retrying it here could duplicate a delivered message.
      reportVoiceFailure(target, voiceTranscriptionError(error));
    } finally {
      cloud?.stopTranscript();
      clearFinalTranscription();
    }
  }

  function showFinalTranscription(target: VoiceRecordingTarget): void {
    deps.retryState?.setFinalTarget(target);
    deps.setVoicePhase("transcribing");
  }

  function clearFinalTranscription(): void {
    if (resources.voiceDisposed) return;
    deps.retryState?.setFinalTarget(undefined);
    deps.setVoiceLiveTranscript(null);
    deps.setVoicePhase("idle");
  }

  function recordingIsOpen(target: VoiceRecordingTarget): boolean {
    return (
      deps.viewIsMounted() &&
      deps.props.agent?.id === target.agentId &&
      (deps.props.server?.id ?? "local") === target.serverId &&
      (deps.thread?.isOpen(target.threadKey) ?? target.threadKey === undefined)
    );
  }

  function reportVoiceFailure(target: VoiceRecordingTarget, message: string): void {
    if (resources.voiceDisposed) return;
    if (target.threadKey !== undefined) deps.thread?.reportError(message);
    else deps.setConversationErrors((current) => ({ ...current, [composerDraftKey(target)]: message }));
  }

  async function runVoiceTranscription(
    request: VoiceTranscriptionRequest,
    canRetry: boolean,
    transcribe = request.transcribe,
  ): Promise<VoiceTranscription | undefined> {
    const analytics = desktopAnalytics.scope();
    const startedAt = performance.now();
    const telemetry = () => ({
      audio_duration_seconds: request.audioDurationSeconds,
      duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
    });
    try {
      const result = await transcribe();
      if (!result.text.trim()) throw new Error(currentText().t("composer.voice.noSpeechDetected"));
      analytics.track("voice_transcription", { result: "succeeded", ...telemetry() });
      return result;
    } catch (error) {
      analytics.track("voice_transcription", {
        result: "failed",
        failure_code: "transcription_failed",
        ...telemetry(),
      });
      if (resources.voiceDisposed) return;
      const message = voiceTranscriptionError(error);
      if (canRetry && deps.retryState) deps.retryState.setFailure({ ...request, message });
      else reportVoiceFailure(request.target, message);
    }
  }

  async function retryVoiceRecording(failure: VoiceRecordingFailure): Promise<void> {
    if (
      retrying ||
      resources.voiceDisposed ||
      deps.voicePhase() !== "idle" ||
      deps.retryState?.failure() !== failure ||
      !recordingIsOpen(failure.target)
    )
      return;
    retrying = true;
    deps.retryState.setFailure(undefined);
    deps.setVoiceThreadKey(failure.target.threadKey);
    showFinalTranscription(failure.target);
    try {
      const result = await runVoiceTranscription(failure, true);
      // A retry only restores the latest draft. The user can then check it and send it.
      if (result && !resources.voiceDisposed) await applyVoiceTranscript(failure, result);
    } catch (error) {
      reportVoiceFailure(failure.target, voiceTranscriptionError(error));
    } finally {
      retrying = false;
      clearFinalTranscription();
    }
  }

  function discardVoiceRecordingFailure(failure: VoiceRecordingFailure): void {
    if (deps.retryState?.failure() === failure && recordingIsOpen(failure.target)) {
      deps.retryState.setFailure(undefined);
      if (failure.target.threadKey === undefined) deps.setComposerFocusRequest((current) => current + 1);
    }
  }

  async function applyVoiceTranscript(
    request: VoiceTranscriptionRequest,
    result: VoiceTranscription,
    submitRequest?: VoiceStoreDeps["resources"]["voiceSubmitRequest"],
    sendThread = false,
  ): Promise<void> {
    const { target: recordingTarget, runtime, managed, atLimit } = request;
    const { threadKey } = recordingTarget;
    // A thread's text stays in its draft, and the agent's own chat does not read the reply aloud.
    if (threadKey !== undefined) {
      deps.thread?.appendTranscript(threadKey, result.text);
      if (atLimit) deps.thread?.reportLimit();
      // As in the agent's own chat, the phase stays "transcribing" until the send ends, so a second Send waits.
      if (sendThread) await deps.thread?.send(threadKey);
      return;
    }
    deps.clearConversationError(recordingTarget);
    const draft = submitRequest?.draft ?? deps.drafts()[composerDraftKey(recordingTarget)] ?? EMPTY_DRAFT;
    const transcribedDraft = { ...draft, text: appendVoiceTranscript(draft.text, result.text) };
    // Only the desktop app reads replies aloud; the web client has its own runtime.
    const spokenReply = !deps.props.runtime;
    if (submitRequest) {
      const target = { agentId: submitRequest.agentId, serverId: submitRequest.serverId };
      if (spokenReply) noteDictatedMessage(target, result.text);
      let delivered: boolean;
      if (submitRequest.queuedEdit) {
        delivered = await deps.hooks.saveEdit(
          transcribedDraft,
          {
            ...target,
            ...submitRequest.queuedEdit,
          },
          submitRequest.draft,
        );
      } else {
        delivered = await deps.hooks.submit(transcribedDraft, target, submitRequest.draft);
      }
      if (!delivered) {
        if (spokenReply) forgetDictatedMessage(target);
        deps.hooks.restoreTranscript(target, result.text);
      }
    } else {
      if (spokenReply || result.managed) {
        const client = runtime.managedVoice?.calls;
        const learnManaged =
          result.managed && managed
            ? (edited: string) => {
                const correction = inferManagedVoiceCorrection(transcribedDraft.text, edited);
                if (!correction) return;
                if (client) void client.learn(correction).catch(() => undefined);
                else void recordDesktopVoiceCorrection(recordingTarget.serverId, managed.accountId, correction);
              }
            : undefined;
        noteDictatedMessage(recordingTarget, result.text, { always: false, learnManaged, silent: !spokenReply });
      }
      const key = composerDraftKey(recordingTarget);
      deps.setDrafts((current) => ({ ...current, [key]: transcribedDraft }));
      if (atLimit) deps.setVoiceLimitReached?.(recordingTarget, true);
      if (recordingIsOpen(recordingTarget)) {
        deps.setComposerFocusRequest((current) => current + 1);
      }
    }
  }

  function stopVoiceStream(): void {
    for (const track of resources.voiceStream?.getTracks() ?? []) track.stop();
    resources.voiceStream = undefined;
    resources.voiceMeterStop?.();
  }

  function startVoiceElapsedTimer(): void {
    stopVoiceElapsedTimer();
    const startedAt = Date.now();
    let warned = false;
    const maximum = managedRecording ? MANAGED_VOICE_MAX_SECONDS : VOICE_AUDIO_LIMITS.maximumSeconds;
    deps.setVoiceElapsedSeconds(0);
    resources.voiceElapsedTimer = setInterval(() => {
      const elapsed = Math.min(maximum, Math.floor((Date.now() - startedAt) / 1_000));
      deps.setVoiceElapsedSeconds(elapsed);
      if (!warned && elapsed >= maximum - VOICE_LIMIT_WARNING_SECONDS) {
        warned = true;
        playVoiceLimitWarning();
      }
    }, 250);
  }

  function stopVoiceElapsedTimer(): void {
    if (resources.voiceElapsedTimer) clearInterval(resources.voiceElapsedTimer);
    resources.voiceElapsedTimer = undefined;
  }

  return {
    startVoiceRecording,
    stopVoiceRecording,
    stopVoiceRecordingAndSend,
    cancelVoiceRecording,
    retryVoiceRecording,
    discardVoiceRecordingFailure,
    finishVoiceRecording,
    stopVoiceStream,
    cancelCloudStream,
    startVoiceElapsedTimer,
    stopVoiceElapsedTimer,
  };
}
