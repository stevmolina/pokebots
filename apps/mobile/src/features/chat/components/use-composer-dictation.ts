import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { router } from "expo-router";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { BackHandler, Keyboard } from "react-native";
import { Easing, ReduceMotion, type SharedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { speechNative } from "@/features/voice/model/speech-native";
import { holdRestart } from "@/shared/lib/restart-hold";
import { type DictationPhase, dictationDraft } from "../model/voice-dictation";
import type { MobileManagedVoice } from "./use-managed-voice";
import { useVoiceDictation, type VoiceDictation } from "./use-voice-dictation";

export interface ComposerDictation {
  available: boolean;
  /** Dictation listens hands-free, from the press on the mic until Stop. */
  active: boolean;
  /** True from the start until the last words are in the draft. Send waits, and a key stops it. */
  busy: boolean;
  phase: DictationPhase;
  recovery?: VoiceDictation["recovery"];
  /** Input level from 0 to 1. */
  level: SharedValue<number>;
  /** 0 with the composer at rest, 1 while dictation listens. Drives the composer on the UI thread. */
  presence: SharedValue<number>;
  /** Listens and writes the speech after the draft. False when the recognizer cannot start. */
  start: () => boolean;
  /** Stop, and keep the text. */
  finish: () => void;
}

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const PRESENCE_MS = 220;

/**
 * Dictation into the composer draft. The words go into the field while the user speaks, and nothing
 * is sent: the user reads the text, edits it and presses Send. The recognizer is the one of
 * Settings > Voice; its session and its errors stay in `useVoiceDictation`.
 */
export function useComposerDictation({
  enabled,
  focused,
  draft,
  onDraft,
  managedVoice,
}: {
  /** False stops listening and keeps the text, for example when the chat goes offline. */
  enabled: boolean;
  /** The chat is the screen in front. Only then does Android back belong to dictation. */
  focused: boolean;
  draft: string;
  onDraft: (value: string | ((draft: string) => string)) => void;
  managedVoice?: MobileManagedVoice | undefined;
}): ComposerDictation {
  const [active, setActive] = useState(false);
  const activeRef = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const presence = useSharedValue(0);
  const appendDraft = useCallback(
    (text: string) => {
      onDraft((current) => dictationDraft(current, text));
      return dictationDraft(draftRef.current, text);
    },
    [onDraft],
  );
  const dictation = useVoiceDictation({ enabled, onDraft, appendDraft, managedVoice });
  const { start: listen, finish: stop, phase, recovery } = dictation;
  const busy = active || phase === "stopping";

  const moveTo = useCallback(
    (next: boolean) => {
      activeRef.current = next;
      setActive(next);
      presence.set(
        withTiming(next ? 1 : 0, { duration: PRESENCE_MS, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      );
    },
    [presence],
  );

  const start = useCallback(() => {
    if (activeRef.current || recovery || !listen(draftRef.current)) return false;
    moveTo(true);
    return true;
  }, [listen, moveTo, recovery]);

  const finish = useCallback(() => {
    if (!activeRef.current) return;
    moveTo(false);
    void stop();
  }, [moveTo, stop]);

  // The session can end without the user: an error, a denied permission, the app in the background or
  // a lost server. The draft already has what was said.
  const previousPhase = useRef(phase);
  useEffect(() => {
    const ended = previousPhase.current !== "idle" && phase === "idle";
    previousPhase.current = phase;
    if (ended && activeRef.current) moveTo(false);
  }, [phase, moveTo]);

  // A screen lock ends the session, so the screen stays on while the user speaks hands-free.
  const keepAwakeTag = useId();
  useEffect(() => {
    if (!busy) return;
    activateKeepAwakeAsync(keepAwakeTag).catch(() => {});
    const releaseRestart = holdRestart();
    return () => {
      releaseRestart();
      deactivateKeepAwake(keepAwakeTag).catch(() => {});
    };
  }, [busy, keepAwakeTag]);

  // Android back stops dictation and keeps the text before it leaves the chat.
  useEffect(() => {
    if (!active || !focused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      finish();
      return true;
    });
    return () => subscription.remove();
  }, [active, focused, finish]);

  const { available, level } = dictation;
  // One object while its values stay, so the composer does not render again with each render of the chat.
  return useMemo(
    () => ({ available, active, busy, phase, level, presence, start, finish, recovery }),
    [available, active, busy, phase, level, presence, start, finish, recovery],
  );
}

/**
 * A build without the speech module, such as Expo Go, still shows the mic, as it shows Settings > Voice.
 * A tap opens Settings > Voice, which says that voice is not available.
 */
export function useComposerDictationWithSettings(dictation: ComposerDictation): ComposerDictation {
  return useMemo(
    () =>
      !speechNative && !dictation.available
        ? {
            ...dictation,
            available: true,
            start: () => {
              // The keyboard has no place over Settings > Voice, as a long press on the mic closes it too.
              Keyboard.dismiss();
              router.push("/settings/voice");
              return false;
            },
          }
        : dictation,
    [dictation],
  );
}
