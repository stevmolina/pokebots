import {
  type ManagedVoiceChoice as Choice,
  decodeManagedVoiceChoice,
  encodeManagedVoiceChoice,
  inferManagedVoiceCorrection,
  type ManagedVoiceStatus,
} from "@pokebots/contracts/managed-voice";
import { createManagedVoiceClient } from "@pokebots/team-client/managed-voice";
import * as SecureStore from "expo-secure-store";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "react-native";
import { create } from "zustand";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { currentText } from "@/shared/lib/text";

const useChoices = create<Record<string, Choice | null>>(() => ({}));

export function useManagedVoice(targetKey: string, name: string, serverId?: string) {
  const { session } = useMobileSession();
  const id = session?.user.id;
  const apiUrl = session?.apiUrl;
  const token = session?.sessionToken;
  const key = id ? `pokebots.managed-voice.v1.${encodeURIComponent(id).replaceAll("%", "_")}` : null;
  const calls = useMemo(
    () =>
      apiUrl && token
        ? createManagedVoiceClient((path, init) => {
            const headers = new Headers(init.headers);
            headers.set("Authorization", `Bearer ${token}`);
            return fetch(new URL(path, apiUrl), { ...init, headers });
          })
        : null,
    [apiUrl, token],
  );
  const recoveryScope = useMemo(
    () => (serverId && id && apiUrl ? { key: JSON.stringify([apiUrl, id, targetKey]), serverId } : null),
    [serverId, id, apiUrl, targetKey],
  );
  const [value, setValue] = useState<{
    calls: typeof calls;
    status: ManagedVoiceStatus | null;
    choice: Choice | null;
  }>();
  const current = value?.calls === calls ? value : undefined;
  const savedChoice = useChoices((choices) => (key ? choices[key] : undefined));
  const choice = savedChoice === undefined ? current?.choice : savedChoice;
  const reference = useRef({ calls, targetKey, key });
  reference.current = { calls, targetKey, key };
  const draft = useRef<{ calls: typeof calls; targetKey: string; baseline: string } | null>(null);
  const pending = useRef<Promise<Choice | null> | null>(null);
  useEffect(() => {
    if (!calls || !key) return;
    let active = true;
    void Promise.all([calls.status().catch(() => null), SecureStore.getItemAsync(key).catch(() => null)]).then(
      ([status, stored]) => {
        if (active) setValue({ calls, status, choice: decodeManagedVoiceChoice(stored) });
      },
    );
    return () => {
      active = false;
    };
  }, [calls, key]);

  function setChoice(next: Choice | null): void {
    if (!key) return;
    useChoices.setState({ [key]: next });
    void (
      next ? SecureStore.setItemAsync(key, encodeManagedVoiceChoice(next)) : SecureStore.deleteItemAsync(key)
    ).catch(() => undefined);
  }

  async function ask(): Promise<Choice | null> {
    if (!calls || !key) return null;
    if (choice) return choice;
    if (pending.current) return pending.current;
    const t = currentText().t;
    const request = new Promise<Choice | null>((resolve) => {
      const choose = (choice: Choice) => {
        if (reference.current.calls !== calls || reference.current.targetKey !== targetKey) {
          resolve(null);
          return;
        }
        setChoice(choice);
        resolve(choice);
      };
      Alert.alert(
        t("error.voice.managedNoticeTitle"),
        t("error.voice.managedNotice"),
        [
          { text: t("error.voice.managedLocal"), style: "cancel", onPress: () => choose("local") },
          { text: t("error.voice.managedContinue"), onPress: () => choose("cloud") },
        ],
        { cancelable: true, onDismiss: () => resolve(null) },
      );
    });
    pending.current = request;
    return request.finally(() => {
      if (pending.current === request) pending.current = null;
    });
  }

  return {
    calls,
    recoveryScope,
    ask,
    status: current?.status,
    choice,
    setChoice,
    terms: [name],
    noteDraft(baseline: string) {
      if (reference.current.calls === calls && reference.current.targetKey === targetKey)
        draft.current = { calls, targetKey, baseline };
    },
    learn(edited: string) {
      const original = draft.current;
      draft.current = null;
      if (!calls || !original || original.calls !== calls || original.targetKey !== targetKey) return;
      const correction = inferManagedVoiceCorrection(original.baseline, edited);
      if (correction) void calls.learn(correction).catch(() => undefined);
    },
  };
}

export type MobileManagedVoice = ReturnType<typeof useManagedVoice>;
