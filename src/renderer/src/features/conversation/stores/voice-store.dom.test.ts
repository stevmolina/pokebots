import { createRoot } from "solid-js";
import { expect, it, vi } from "vitest";
import { createMockPokebots } from "../../../preview/mock-pokebots";
import { EMPTY_DRAFT } from "../composer-draft";
import { composerDraftKey } from "../conversation-keys";
import type { ComposerDraft } from "../conversation-types";
import { createVoiceStore, type VoiceRecordingFailure, type VoiceStoreDeps } from "./voice-store";

vi.mock("../../../voice-recording", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../voice-recording")>()),
  recordingToWav: vi.fn(async () => new Uint8Array([1, 2, 3])),
}));

function harness() {
  const target = { agentId: "agent-a", serverId: "server" };
  const other = { agentId: "agent-b", serverId: "server" };
  let agentId = target.agentId;
  const key = composerDraftKey(target);
  const otherKey = composerDraftKey(other);
  let drafts = {
    [key]: { ...EMPTY_DRAFT, text: "original draft" },
    [otherKey]: { ...EMPTY_DRAFT, text: "other draft" },
  };
  const initialDraft = drafts[key];
  if (!initialDraft) throw new Error("Missing test draft.");
  let phase: ReturnType<VoiceStoreDeps["voicePhase"]> = "recording";
  let failure: VoiceRecordingFailure | undefined;
  const initial = Promise.withResolvers<{ text: string }>();
  const retry = Promise.withResolvers<{ text: string }>();
  const runtime = createMockPokebots().api;
  const transcribe = vi
    .fn<typeof runtime.voice.transcribe>()
    .mockReturnValueOnce(initial.promise)
    .mockReturnValueOnce(retry.promise);
  const submit = vi.fn(async () => true);
  const resources: VoiceStoreDeps["resources"] = {
    voiceSubmitRequest: { ...target, draft: initialDraft, queuedEdit: undefined },
    voiceDisposed: false,
    voiceRequestGeneration: 0,
    voiceRecorder: undefined,
    voiceStream: undefined,
    voiceRecordingTimer: undefined,
    voiceElapsedTimer: undefined,
    voiceChunks: [new Blob(["recorded audio"])],
    voiceLiveRequest: undefined,
    voiceCloudStream: undefined,
    voiceMeterStop: undefined,
    voiceAgentId: target.agentId,
    voiceServerId: target.serverId,
    voiceThreadSend: false,
  };
  const { store, dispose } = createRoot((dispose) => ({
    dispose,
    store: createVoiceStore({
      props: {
        get agent() {
          return { id: agentId };
        },
        server: { id: target.serverId },
        runtime: { ...runtime, voice: { ...runtime.voice, transcribe } },
      },
      resources,
      voicePhase: () => phase,
      setVoicePhase: (next) => {
        phase = next;
      },
      setVoiceModelProgress: vi.fn(),
      voiceElapsedSeconds: () => 1,
      setVoiceElapsedSeconds: vi.fn(),
      setVoiceLiveTranscript: vi.fn(),
      voiceThreadKey: () => undefined,
      setVoiceThreadKey: vi.fn(),
      setVoiceLevels: vi.fn(),
      retryState: {
        failure: () => failure,
        setFailure: (value) => {
          failure = value;
        },
        setFinalTarget: vi.fn(),
      },
      drafts: () => drafts,
      setDrafts: (update) => {
        drafts = update(drafts);
      },
      setConversationErrors: vi.fn(),
      setComposerError: vi.fn(),
      setComposerFocusRequest: vi.fn(),
      clearConversationError: vi.fn(),
      setConversationError: vi.fn(),
      viewIsMounted: () => true,
      hooks: { saveEdit: vi.fn(), submit, restoreTranscript: vi.fn() },
    }),
  }));
  return {
    store,
    dispose,
    phase: () => phase,
    failure: () => failure,
    initial,
    retry,
    transcribe,
    submit,
    target,
    other,
    draft: (target: typeof other) => drafts[composerDraftKey(target)]?.text,
    setAgent: (next: string) => {
      agentId = next;
    },
    editDraft: (next: ComposerDraft) => {
      drafts = { ...drafts, [key]: next };
    },
  };
}

it("retries the same audio once and restores the edited draft without sending or touching another chat", async () => {
  const voice = harness();
  try {
    const finished = voice.store.finishVoiceRecording("audio/webm");
    expect(voice.phase()).toBe("transcribing");
    voice.initial.reject(new Error("transcription unavailable"));
    await finished;
    const failure = voice.failure();
    if (!failure) throw new Error("Missing recording retry.");
    expect(voice.draft(voice.target)).toBe("original draft");
    voice.editDraft({ ...EMPTY_DRAFT, text: "edited draft" });
    voice.setAgent(voice.other.agentId);
    await voice.store.retryVoiceRecording(failure);
    expect(voice.transcribe).toHaveBeenCalledOnce();
    voice.setAgent(voice.target.agentId);
    const retried = voice.store.retryVoiceRecording(failure);
    await voice.store.retryVoiceRecording(failure);
    voice.setAgent(voice.other.agentId);
    voice.retry.resolve({ text: "dictated words" });
    await retried;
    expect(voice.transcribe).toHaveBeenCalledTimes(2);
    expect(voice.transcribe.mock.calls[0]).toEqual(voice.transcribe.mock.calls[1]);
    expect(voice.failure()).toBeUndefined();
    expect(voice.draft(voice.target)).toBe("edited draft dictated words");
    expect(voice.draft(voice.other)).toBe("other draft");
    expect(voice.submit).not.toHaveBeenCalled();
  } finally {
    voice.dispose();
  }
});

it("drops the retry on discard and keeps the existing draft", async () => {
  const voice = harness();
  try {
    const finished = voice.store.finishVoiceRecording("audio/webm");
    voice.initial.reject(new Error("transcription unavailable"));
    await finished;
    const failure = voice.failure();
    if (!failure) throw new Error("Missing recording retry.");
    voice.store.discardVoiceRecordingFailure(failure);
    await voice.store.retryVoiceRecording(failure);
    expect(voice.failure()).toBeUndefined();
    expect(voice.draft(voice.target)).toBe("original draft");
    expect(voice.transcribe).toHaveBeenCalledOnce();
  } finally {
    voice.dispose();
  }
});
