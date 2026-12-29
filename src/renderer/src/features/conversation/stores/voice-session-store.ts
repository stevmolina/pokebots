import { createEffect, createRoot, createSignal, getOwner, onCleanup, runWithOwner } from "solid-js";
import type { createCodexLiveConversation } from "./codex-live-conversation-store";
import type { createGeminiLiveConversation } from "./gemini-live-conversation-store";
import type { createVoiceConversation } from "./voice-conversation-store";

export type VoiceConversationKind = "transcribed" | "codex-live" | "gemini-live";
type VoiceConversation =
  | ReturnType<typeof createCodexLiveConversation>
  | ReturnType<typeof createGeminiLiveConversation>
  | ReturnType<typeof createVoiceConversation>;

/** The chat that a voice conversation talks to: the agent's own chat, or one side thread of the agent. */
export interface VoiceTarget {
  readonly serverId?: string;
  readonly agentId: string;
  readonly taskId?: string | undefined;
}

/** One key for each chat: the agent's own chat and each of its side threads have their own conversation. */
export function voiceTargetKey(target: VoiceTarget): string {
  return JSON.stringify([target.serverId ?? "local", target.agentId, target.taskId]);
}

interface VoiceSession {
  readonly key: string;
  readonly kind: VoiceConversationKind;
  readonly conversation: VoiceConversation;
  readonly dispose: () => void;
}

/**
 * The voice conversation of this server. It starts from the message box and stops with End: the pill
 * at the top of the chat or side thread shows it until the view changes.
 * One runs at a time, because it holds the microphone.
 */
export function createVoiceSessions() {
  const owner = getOwner();
  let session: VoiceSession | undefined;
  /** The chat whose voice conversation is on, also before the conversation starts. */
  const [activeKey, setActiveKey] = createSignal<string | null>(null);

  function end(ended: VoiceSession | undefined = session): void {
    if (!ended || ended !== session) return;
    session = undefined;
    ended.dispose();
  }

  onCleanup(() => end());
  return {
    /** True while the voice conversation with this chat is on. */
    active(target: VoiceTarget): boolean {
      return activeKey() === voiceTargetKey(target);
    },
    /** Turns on the voice conversation with this chat. Another one ends first. */
    start(target: VoiceTarget): void {
      const key = voiceTargetKey(target);
      if (activeKey() === key) return;
      if (session?.key !== key) end();
      setActiveKey(key);
    },
    /** Ends the voice conversation with this chat. */
    stop(target: VoiceTarget): void {
      const key = voiceTargetKey(target);
      if (activeKey() !== key) return;
      setActiveKey(null);
      if (session?.key === key) end();
    },
    /** The kind of the conversation that runs with this chat, or null. */
    running(target: VoiceTarget): VoiceConversationKind | null {
      return session?.key === voiceTargetKey(target) ? session.kind : null;
    },
    /** The conversation with this chat. Another one ends first. */
    open(
      target: VoiceTarget,
      kind: VoiceConversationKind,
      create: () => VoiceConversation,
    ): VoiceConversation | undefined {
      const key = voiceTargetKey(target);
      if (activeKey() !== key) return undefined;
      if (session?.key === key && session.kind === kind) return session.conversation;
      end();
      const next = runWithOwner(owner, () =>
        createRoot((dispose): VoiceSession => {
          const opened: VoiceSession = { key, kind, conversation: create(), dispose };
          // A conversation that is turned off, also one that opened after End, must not keep the microphone.
          createEffect(
            () => activeKey() === key,
            (on) => {
              if (!on) queueMicrotask(() => end(opened));
            },
          );
          return opened;
        }),
      );
      session = next;
      return next.conversation;
    },
    /** Ends the conversation of this kind. It stays on, so it starts again when its chat opens again. */
    end(kind: VoiceConversationKind): void {
      if (session?.kind === kind) end();
    },
  };
}
