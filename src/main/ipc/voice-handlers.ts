// The speech recognition models (Parakeet and Whisper turbo on this computer, ElevenLabs Scribe in
// the cloud), their settings, and dictation. Also the speech model that reads replies aloud, and the
// user's own OpenAI-compatible voice server, which can take either route.

import { randomUUID } from "node:crypto";
import type {
  DraftAttachment,
  GeminiLiveToken,
  SpeechAudio,
  SpeechModelStatus,
  SpeechSettings,
  VoiceDictionarySnapshot,
  VoiceLiveEvent,
  VoiceLiveSession,
  VoiceModelStatus,
  VoiceServerProbe,
  VoiceServerSettings,
  VoiceSettings,
  VoiceStream,
  VoiceTranscriptionResult,
} from "@pokebots/contracts/ipc";
import {
  decodeManagedVoiceStatus,
  decodeManagedVoiceText,
  inferManagedVoiceCorrection,
  MANAGED_VOICE_MAX_WAV,
  MANAGED_VOICE_PATH,
  type ManagedVoiceCommand,
} from "@pokebots/contracts/managed-voice";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  GEMINI_LIVE_CAPABILITY,
  GEMINI_LIVE_LIMIT_MS,
  GEMINI_LIVE_ROUTES,
  geminiLiveField,
  MANAGED_LIVE_TASK_CAPABILITY,
} from "@pokebots/contracts/team-protocol/gemini-live-v1";
import {
  decodeVoiceDraft,
  decodeVoiceDraftInput,
  LIVE_VOICE_DRAFT_CAPABILITY,
  LIVE_VOICE_DRAFT_ROUTE,
  voiceDraftBody,
} from "@pokebots/contracts/team-protocol/live-voice-draft-v1";
import {
  LIVE_VOICE_THREAD_CAPABILITY,
  LIVE_VOICE_THREAD_ROUTES,
} from "@pokebots/contracts/team-protocol/live-voice-thread-v1";
import {
  decodeLiveVoiceSessionResponse,
  isLiveVoiceName,
  LIVE_VOICE_CAPABILITY,
  LIVE_VOICE_ROUTES,
} from "@pokebots/contracts/team-protocol/live-voice-v1";
import {
  decodeVoiceDictionaryCleanupResponse,
  decodeVoiceDictionarySnapshotResponse,
  VOICE_DICTIONARY_CAPABILITY,
  VOICE_DICTIONARY_ROUTES,
} from "@pokebots/contracts/team-protocol/voice-dictionary-v1";
import { applyVoiceDictionaryCleanup, extractWorkspaceTerms } from "@pokebots/contracts/voice-dictionary";
import { sourceText } from "@pokebots/i18n/source";
import { bytesToBase64 } from "@pokebots/team-client/base64";
import { managedVoiceRequest, managedVoiceToken } from "@pokebots/team-client/managed-voice";
import type { WebContents } from "electron";
import type { AgentService } from "../../backend/agent-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { CentralAuthManager } from "../central-auth-manager";
import { acceptEmpty } from "../remote-host-decoding";
import type { RemoteServerManager } from "../remote-server-manager";
import { geminiLiveEnabled, mintGeminiLiveToken } from "../team-api/route-gemini-live";
import { voiceLiveEventFromWire } from "../team-api/route-live-voice";
import { cleanupTranscriptWithGemini, voiceAiCleanupAvailable } from "../voice-ai-cleanup";
import type { VoiceDictionaryStore } from "../voice-dictionary-store";
import type { VoiceServerService } from "../voice-server-service";
import type { VoiceSpeechService } from "../voice-speech-service";
import type { VoiceTranscriptionService } from "../voice-transcription-service";
import { agentRequest } from "./agent-inputs";
import { eventPayloadHandler, handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { routeToServer } from "./route-to-server";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";
import {
  parseGeminiLiveAsk,
  parseGeminiLiveReply,
  parseSpeechApiKey,
  parseSpeechInput,
  parseSpeechSettings,
  parseVoiceApiKey,
  parseVoiceDictionary,
  parseVoiceDictionaryCleanup,
  parseVoiceDictionaryLearn,
  parseVoiceLiveStart,
  parseVoiceLiveStop,
  parseVoiceModelRequest,
  parseVoiceRecording,
  parseVoiceServerConnection,
  parseVoiceServerSave,
  parseVoiceSettings,
  parseVoiceStream,
  parseVoiceStreamAudio,
  parseVoiceTranscription,
} from "./voice-inputs";

export interface VoiceIpcDependencies {
  centralAuth: Pick<CentralAuthManager, "getState" | "requestAuthorized">;
  voice: VoiceTranscriptionService;
  dictionary: VoiceDictionaryStore;
  speech: VoiceSpeechService;
  /** The user's own server. While one of its routes is on, it replaces the model on this computer. */
  server: VoiceServerService;
  /** Keeps a voice turn's recording as an attachment draft. Voice turns go to this computer's host only. */
  service: Pick<
    AgentService,
    | "listAgents"
    | "prepareVoiceRecording"
    | "reserveVoiceThread"
    | "startLiveVoice"
    | "stopLiveVoice"
    | "sendGeminiVoiceRequest"
    | "geminiVoiceReply"
  >;
  /** A joined server answers the WebRTC offer of an agent there with its own Codex sign-in (`live-voice-v1`). */
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability" | "on" | "list">;
  /** Sends a live voice event of a joined server to the windows. */
  forwardLiveEvent(event: VoiceLiveEvent): void;
}

/** Google mints a Gemini 4 Live token in about a second. */
const GEMINI_LIVE_TOKEN_TIMEOUT_MS = 15_000;

function decodeGeminiLiveTokenResponse(value: unknown): GeminiLiveToken {
  return {
    token: geminiLiveField(value, "token"),
    taskSetup: isDynamicRecord(value) && value.taskSetup === true,
  };
}

function decodeGeminiLiveReplyResponse(value: unknown): string | null {
  if (isDynamicRecord(value) && (value.answer === null || typeof value.answer === "string")) return value.answer;
  throw new Error("Invalid Gemini Live reply.");
}

/** A start can wait for the host to start Codex, and then up to 20 seconds for the answer of OpenAI. */
const REMOTE_LIVE_START_TIMEOUT_MS = 60_000;

export function voiceIpcHandlers({
  centralAuth,
  voice,
  dictionary,
  speech,
  server,
  service,
  remoteServers,
  forwardLiveEvent,
}: VoiceIpcDependencies): Pick<IpcGroupHandlers, "voice"> {
  const accountId = () => {
    const auth = centralAuth.getState();
    return auth.status === "signed_in" ? auth.user.id : null;
  };
  const managedRequest = <T>(decode: (value: unknown) => T, body?: ManagedVoiceCommand, expected = accountId()) => {
    const init = managedVoiceRequest(body);
    const headers = new Headers(init.headers);
    if (expected) headers.set("X-OpenBot-Account", expected);
    return runCauseEffect(centralAuth.requestAuthorized(MANAGED_VOICE_PATH, { ...init, headers }, decode, 12_000));
  };
  const managedStatus = () =>
    accountId() ? managedRequest(decodeManagedVoiceStatus).catch(() => null) : Promise.resolve(null);
  const learnManaged = async (raw: string, edited: string, id: string): Promise<VoiceDictionarySnapshot> => {
    const correction = inferManagedVoiceCorrection(raw, edited);
    if (correction && id === accountId() && dictionary.get().autoLearn)
      await managedRequest(() => undefined, { action: "learn", ...correction }, id);
    return dictionary.snapshot(localWorkspaceTerms());
  };
  const remoteTasks = (serverId: string) => remoteServers.supportsCapability(serverId, MANAGED_LIVE_TASK_CAPABILITY);
  const localWorkspaceTerms = () => extractWorkspaceTerms(service.listAgents().map((agent) => agent.name));
  const localCleanup = async (text: string): Promise<VoiceTranscriptionResult> => {
    const terms = localWorkspaceTerms();
    const current = dictionary.get();
    const cleaned = applyVoiceDictionaryCleanup(text, current.entries, terms);
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!current.aiCleanup || !key || !voiceAiCleanupAvailable()) return { text: cleaned };
    return { text: await cleanupTranscriptWithGemini(fetch, key, cleaned, dictionary.vocabulary(terms)) };
  };
  const hasRemoteDictionary = (serverId: string) =>
    remoteServers.supportsCapability(serverId, VOICE_DICTIONARY_CAPABILITY);
  // Gemini 4 Live of the agents on this computer. The host route of a joined server keeps the same records.
  const geminiAsks = new Map<string, { agentId: string; deliveryId: string }>();
  let nextGeminiTokenAt = 0;
  // The joined server serves Gemini 4 Live only to its owner.
  const remoteGemini = (serverId: string) =>
    remoteServers.supportsCapability(serverId, GEMINI_LIVE_CAPABILITY) &&
    remoteServers.list().some((summary) => summary.id === serverId && summary.role === "owner");
  const requireRemoteGemini = (serverId: string) => {
    if (!remoteGemini(serverId)) throw new Error(sourceText("error.team.liveVoiceUnsupported"));
  };
  const requireLocalGemini = () => {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key || !geminiLiveEnabled()) throw new Error(sourceText("error.team.liveVoiceUnsupported"));
    return key;
  };
  // A window that closes, reloads or crashes cannot stop its live voice any more, so main stops it.
  const liveSessions = new WeakMap<WebContents, Set<string>>();
  /** The joined server of each remote session. A session that is not here runs on this computer. */
  const remoteSessions = new Map<string, string>();
  const stopLive = (sessionId: string): Promise<void> => {
    const serverId = remoteSessions.get(sessionId);
    if (serverId === undefined) return runCauseEffect(service.stopLiveVoice(sessionId));
    remoteSessions.delete(sessionId);
    return runCauseEffect(
      remoteServers.request(serverId, LIVE_VOICE_ROUTES.stop, acceptEmpty, {
        method: "POST",
        body: { sessionId },
      }),
    );
  };
  // The host sends a member's live voice events only to that member's connections. A session that
  // the server ended needs no stop.
  remoteServers.on("liveVoice", (_serverId, event) => {
    if (event.kind === "ended") remoteSessions.delete(event.sessionId);
    forwardLiveEvent(voiceLiveEventFromWire(event));
  });
  // The host ends the sessions of a closed event connection, but its end cannot arrive any more. A
  // removed server is not in the list. A retry ("connecting") can restart the event connection too.
  // The stop is for a retry that keeps the connection open; on a closed connection it fails.
  remoteServers.on("changed", (servers) => {
    const online = new Set(servers.filter((summary) => summary.state === "online").map(({ id }) => id));
    for (const [sessionId, serverId] of remoteSessions)
      if (!online.has(serverId)) {
        void stopLive(sessionId).catch(() => undefined);
        forwardLiveEvent({ type: "ended", sessionId, error: null });
      }
  });
  const stopLiveSessions = (owner: WebContents) => {
    const sessions = liveSessions.get(owner);
    if (!sessions) return;
    for (const sessionId of sessions) void stopLive(sessionId).catch(() => undefined);
    sessions.clear();
  };
  const watchLiveOwner = (owner: WebContents, sessionId: string) => {
    const sessions = liveSessions.get(owner);
    if (sessions) {
      sessions.add(sessionId);
      return;
    }
    liveSessions.set(owner, new Set([sessionId]));
    owner.once("destroyed", () => stopLiveSessions(owner));
    owner.on("render-process-gone", () => stopLiveSessions(owner));
    owner.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) stopLiveSessions(owner);
    });
  };
  return {
    voice: {
      getModelStatus: handler((): Promise<VoiceModelStatus> => runCauseEffect(voice.getModelStatus())),
      getModelStatuses: handler((): Promise<VoiceModelStatus[]> => runCauseEffect(voice.getModelStatuses())),
      // The server's model is ready on the server: nothing on this computer is downloaded for it.
      prepareModel: handler(
        (): Promise<VoiceModelStatus> =>
          server.dictates()
            ? Promise.resolve({ modelId: voice.getSettings().modelId, phase: "ready", progress: 100, message: null })
            : runCauseEffect(voice.prepareModel()),
      ),
      downloadModel: payloadHandler(
        parseVoiceModelRequest,
        ({ modelId }): Promise<VoiceModelStatus> => runCauseEffect(voice.downloadModel(modelId)),
      ),
      cancelModelDownload: payloadHandler(
        parseVoiceModelRequest,
        ({ modelId }): Promise<VoiceModelStatus> => runCauseEffect(voice.cancelModelDownload(modelId)),
      ),
      removeModel: payloadHandler(
        parseVoiceModelRequest,
        ({ modelId }): Promise<VoiceModelStatus> => runCauseEffect(voice.removeModel(modelId)),
      ),
      getSettings: handler(async (): Promise<VoiceSettings> => {
        const settings = voice.getSettings();
        if (voice.hasSavedChoice() || server.dictates()) return settings;
        const id = accountId();
        if (!id || !(await managedStatus())?.dictation || accountId() !== id) return settings;
        return { ...settings, managedAccountId: id };
      }),
      setSettings: payloadHandler(
        parseVoiceSettings,
        (settings): Promise<VoiceSettings> => runCauseEffect(voice.setSettings(settings)),
      ),
      transcribe: payloadHandler(
        parseVoiceTranscription,
        async ({ audio, preview, managed, onDevice }): Promise<VoiceTranscriptionResult> => {
          if (onDevice) return runCauseEffect(voice.transcribe(audio, { localFallback: true }));
          if (
            managed &&
            !preview &&
            audio.length <= MANAGED_VOICE_MAX_WAV &&
            !voice.hasSavedChoice() &&
            !server.dictates()
          ) {
            if (managed.accountId !== accountId()) throw new Error(sourceText("error.auth.signInRequired"));
            try {
              const result = await managedRequest(
                decodeManagedVoiceText,
                {
                  action: "dictation",
                  audio: bytesToBase64(audio),
                  terms: managed.terms,
                },
                managed.accountId,
              );
              if (managed.accountId !== accountId()) throw new Error(sourceText("error.auth.signInRequired"));
              return { ...result, managed: true };
            } catch (error) {
              if (managed.accountId !== accountId()) throw error;
              // Reuse the same bytes with the original on-device default.
              return runCauseEffect(voice.transcribe(audio, { localFallback: true }));
            }
          }
          return runCauseEffect(
            server.dictates()
              ? server.transcribe(audio, voice.getSettings().language)
              : voice.transcribe(audio, { preview: preview === true }),
          );
        },
      ),
      setApiKey: payloadHandler(parseVoiceApiKey, async ({ provider, key }): Promise<VoiceModelStatus> => {
        const status = await runCauseEffect(voice.setApiKey(provider, key));
        // ElevenLabs reads replies aloud with the same key, so the speech status changes too.
        if (provider === "elevenlabs") await runCauseEffect(speech.announceStatus());
        return status;
      }),
      startStream: handler((): Promise<VoiceStream> => runCauseEffect(voice.startStream())),
      appendStream: payloadHandler(
        parseVoiceStreamAudio,
        (audio): Promise<void> => runCauseEffect(voice.appendStream(audio)),
      ),
      finishStream: payloadHandler(
        parseVoiceStream,
        (stream): Promise<VoiceTranscriptionResult> => runCauseEffect(voice.finishStream(stream)),
      ),
      cancelStream: payloadHandler(parseVoiceStream, (stream): void => voice.cancelStream(stream)),
      getSpeechSettings: handler((): SpeechSettings => speech.getSettings()),
      setSpeechSettings: payloadHandler(
        parseSpeechSettings,
        (settings): Promise<SpeechSettings> => runCauseEffect(speech.setSettings(settings)),
      ),
      getSpeechModelStatus: handler((): Promise<SpeechModelStatus> => runCauseEffect(speech.getModelStatus())),
      setSpeechApiKey: payloadHandler(parseSpeechApiKey, async ({ provider, key }): Promise<SpeechModelStatus> => {
        if (provider === "xai") return runCauseEffect(speech.setXaiApiKey(key));
        await runCauseEffect(voice.setApiKey("elevenlabs", key));
        return runCauseEffect(speech.announceStatus());
      }),
      downloadSpeechModel: handler((): Promise<SpeechModelStatus> => runCauseEffect(speech.downloadModel())),
      cancelSpeechModelDownload: handler(
        (): Promise<SpeechModelStatus> => runCauseEffect(speech.cancelModelDownload()),
      ),
      removeSpeechModel: handler((): Promise<SpeechModelStatus> => runCauseEffect(speech.removeModel())),
      speak: payloadHandler(
        parseSpeechInput,
        (input): Promise<SpeechAudio> =>
          runCauseEffect(server.speaks() ? server.speak(input.text) : speech.speak(input)),
      ),
      // A server has nothing to load on this computer.
      warmSpeech: handler((): Promise<void> => (server.speaks() ? Promise.resolve() : runCauseEffect(speech.warm()))),
      keepRecording: payloadHandler(parseVoiceRecording, async ({ audio }): Promise<DraftAttachment> => {
        const [draft] = await runCauseEffect(service.prepareVoiceRecording(audio));
        if (!draft) throw new Error(sourceText("error.voice.recordingNotKept"));
        return draft;
      }),
      getServer: handler((): VoiceServerSettings | null => server.get()),
      probeServer: payloadHandler(
        parseVoiceServerConnection,
        (connection): Promise<VoiceServerProbe> => runCauseEffect(server.probe(connection)),
      ),
      setServer: payloadHandler(
        parseVoiceServerSave,
        (save): Promise<VoiceServerSettings | null> => runCauseEffect(server.set(save.server)),
      ),
      // Codex live voice: Codex App Server answers the renderer's WebRTC offer with the user's own
      // Codex sign-in, or a joined server's Codex answers it with that server's sign-in. Main never sees
      // the audio or the credentials.
      reserveLiveThread: scopedHandler(decodeVoiceDraftInput, {
        local: (input) => service.reserveVoiceThread(input, null),
        remote: (input, serverId) => {
          if (!remoteServers.supportsCapability(serverId, LIVE_VOICE_DRAFT_CAPABILITY))
            throw new Error(sourceText("error.team.liveVoiceUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, LIVE_VOICE_DRAFT_ROUTE, decodeVoiceDraft, {
              method: "POST",
              body: voiceDraftBody(input),
            }),
          );
        },
      }),
      startLive: eventPayloadHandler(
        agentRequest(parseVoiceLiveStart),
        async (event, { serverId, payload: input }): Promise<VoiceLiveSession> => {
          // The opt-in is checked here, because the voice goes to OpenAI only while it is on.
          const { codexLive, codexLiveVoice } = speech.getSettings();
          if (!codexLive) throw new Error(sourceText("error.voice.live.off"));
          const session = await routeToServer(serverId, {
            local: () =>
              runCauseEffect(
                service.startLiveVoice(input, codexLiveVoice, null, dictionary.vocabulary(localWorkspaceTerms())),
              ),
            remote: async (target) => {
              // A thread voice needs `live-voice-thread-v1`: an older host would send the speech to the
              // agent's own chat, so it gets no start.
              const thread = input.taskId;
              if (
                !remoteServers.supportsCapability(target, LIVE_VOICE_CAPABILITY) ||
                (thread !== undefined && !remoteServers.supportsCapability(target, LIVE_VOICE_THREAD_CAPABILITY))
              )
                throw new Error(sourceText("error.team.liveVoiceUnsupported"));
              const started = await runCauseEffect(
                remoteServers.request(
                  target,
                  thread === undefined ? LIVE_VOICE_ROUTES.start : LIVE_VOICE_THREAD_ROUTES.start,
                  decodeLiveVoiceSessionResponse,
                  {
                    method: "POST",
                    // The wire fields only, so that a new IPC field does not cross the frozen contract.
                    body: {
                      agentId: input.agentId,
                      ...(thread === undefined ? {} : { taskId: thread }),
                      sdp: input.sdp,
                      // A voice that this contract does not name would make the host refuse the start.
                      ...(isLiveVoiceName(codexLiveVoice) ? { voice: codexLiveVoice } : {}),
                    },
                    timeoutMs: REMOTE_LIVE_START_TIMEOUT_MS,
                  },
                ),
              );
              remoteSessions.set(started.sessionId, target);
              return started;
            },
          });
          if (event.sender.isDestroyed()) {
            await stopLive(session.sessionId);
            throw new Error(sourceText("error.voice.live.disconnected"));
          }
          watchLiveOwner(event.sender, session.sessionId);
          return session;
        },
      ),
      stopLive: eventPayloadHandler(parseVoiceLiveStop, ({ sender }, { sessionId }): Promise<void> => {
        liveSessions.get(sender)?.delete(sessionId);
        return stopLive(sessionId);
      }),
      // Gemini 4 Live: the host of the chat mints a one-use token with its own Gemini key, and the renderer
      // streams the microphone directly to Google. Gemini answers conversation itself and gives explicit agent
      // work to the agent through `geminiLiveAsk`.
      geminiLiveAvailable: scopedQueryHandler({
        local: async () => geminiLiveEnabled() || !!(await managedStatus())?.live,
        remote: async (serverId) =>
          remoteGemini(serverId) || (remoteTasks(serverId) && !!(await managedStatus())?.live),
      }),
      geminiLiveToken: scopedQueryHandler({
        local: async (): Promise<GeminiLiveToken> => {
          const id = accountId();
          if (id && !geminiLiveEnabled()) {
            if (accountId() !== id) throw new Error(sourceText("error.auth.signInRequired"));
            return managedRequest(managedVoiceToken, { action: "live" }, id);
          }
          const key = requireLocalGemini();
          if (Date.now() < nextGeminiTokenAt) throw new Error(sourceText("error.voice.live.disconnected"));
          nextGeminiTokenAt = Date.now() + 5000;
          return { token: await mintGeminiLiveToken(key, true), taskSetup: true };
        },
        remote: async (serverId): Promise<GeminiLiveToken> => {
          const id = accountId();
          if (id && remoteTasks(serverId) && !remoteGemini(serverId)) {
            if (accountId() !== id) throw new Error(sourceText("error.auth.signInRequired"));
            return managedRequest(managedVoiceToken, { action: "live" }, id);
          }
          requireRemoteGemini(serverId);
          return runCauseEffect(
            remoteServers.request(serverId, GEMINI_LIVE_ROUTES.token, decodeGeminiLiveTokenResponse, {
              method: "POST",
              body: { taskSetup: true },
              timeoutMs: GEMINI_LIVE_TOKEN_TIMEOUT_MS,
            }),
          );
        },
      }),
      geminiLiveAsk: scopedHandler(parseGeminiLiveAsk, {
        local: async ({ agentId, taskId, text }): Promise<string> => {
          if (!accountId()) requireLocalGemini();
          if (geminiAsks.size >= 24) throw new Error(sourceText("error.team.requestFailed"));
          const deliveryId = await runCauseEffect(
            service.sendGeminiVoiceRequest(agentId, taskId ?? null, text, undefined),
          );
          const id = randomUUID();
          geminiAsks.set(id, { agentId, deliveryId });
          setTimeout(() => geminiAsks.delete(id), GEMINI_LIVE_LIMIT_MS).unref();
          return id;
        },
        remote: ({ agentId, taskId, text }, serverId): Promise<string> => {
          if (!remoteTasks(serverId)) requireRemoteGemini(serverId);
          return runCauseEffect(
            remoteServers.request(serverId, GEMINI_LIVE_ROUTES.ask, (value) => geminiLiveField(value, "id"), {
              method: "POST",
              body: { agentId, text, ...(taskId ? { taskId } : {}) },
            }),
          );
        },
      }),
      geminiLiveReply: scopedHandler(parseGeminiLiveReply, {
        local: ({ id }): string | null => {
          const ask = geminiAsks.get(id);
          if (!ask) throw new Error(sourceText("error.team.requestFailed"));
          return service.geminiVoiceReply(ask.agentId, ask.deliveryId);
        },
        remote: ({ id }, serverId): Promise<string | null> => {
          if (!remoteTasks(serverId)) requireRemoteGemini(serverId);
          return runCauseEffect(
            remoteServers.request(serverId, GEMINI_LIVE_ROUTES.reply, decodeGeminiLiveReplyResponse, {
              method: "POST",
              body: { id },
            }),
          );
        },
      }),
      getDictionary: scopedQueryHandler({
        local: (): VoiceDictionarySnapshot => dictionary.snapshot(localWorkspaceTerms()),
        remote: (serverId): Promise<VoiceDictionarySnapshot> => {
          if (!hasRemoteDictionary(serverId)) return Promise.resolve(dictionary.snapshot(localWorkspaceTerms()));
          return runCauseEffect(
            remoteServers.request(serverId, VOICE_DICTIONARY_ROUTES.get, decodeVoiceDictionarySnapshotResponse, {
              method: "POST",
              body: {},
            }),
          );
        },
      }),
      setDictionary: scopedHandler(parseVoiceDictionary, {
        local: async (next): Promise<VoiceDictionarySnapshot> => {
          await runCauseEffect(dictionary.set(next));
          return dictionary.snapshot(localWorkspaceTerms());
        },
        remote: async (next, serverId): Promise<VoiceDictionarySnapshot> => {
          // Keep local dictionary in sync too so local Parakeet dictation has the latest words offline.
          await runCauseEffect(dictionary.set(next));
          if (!hasRemoteDictionary(serverId)) return dictionary.snapshot(localWorkspaceTerms());
          return runCauseEffect(
            remoteServers.request(serverId, VOICE_DICTIONARY_ROUTES.set, decodeVoiceDictionarySnapshotResponse, {
              method: "POST",
              body: { dictionary: next },
            }),
          );
        },
      }),
      learnDictionaryEdit: scopedHandler(parseVoiceDictionaryLearn, {
        local: async ({ raw, edited, managedAccountId }): Promise<VoiceDictionarySnapshot> => {
          if (managedAccountId) return learnManaged(raw, edited, managedAccountId);
          await runCauseEffect(dictionary.learnFromEdit(raw, edited));
          return dictionary.snapshot(localWorkspaceTerms());
        },
        remote: async ({ raw, edited, managedAccountId }, serverId): Promise<VoiceDictionarySnapshot> => {
          if (managedAccountId) return learnManaged(raw, edited, managedAccountId);
          await runCauseEffect(dictionary.learnFromEdit(raw, edited));
          if (!hasRemoteDictionary(serverId)) return dictionary.snapshot(localWorkspaceTerms());
          return runCauseEffect(
            remoteServers.request(serverId, VOICE_DICTIONARY_ROUTES.learn, decodeVoiceDictionarySnapshotResponse, {
              method: "POST",
              body: { raw, edited },
            }),
          );
        },
      }),
      cleanupTranscript: scopedHandler(parseVoiceDictionaryCleanup, {
        local: ({ text }): Promise<VoiceTranscriptionResult> => localCleanup(text),
        remote: ({ text }, serverId): Promise<VoiceTranscriptionResult> => {
          if (!hasRemoteDictionary(serverId)) return localCleanup(text);
          return runCauseEffect(
            remoteServers.request(serverId, VOICE_DICTIONARY_ROUTES.cleanup, decodeVoiceDictionaryCleanupResponse, {
              method: "POST",
              body: { text },
            }),
          );
        },
      }),
    },
  };
}
