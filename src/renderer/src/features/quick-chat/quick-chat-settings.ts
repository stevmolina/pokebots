import type { QuickChatSettings } from "@pokebots/contracts/ipc";
import { createSignal, onSettled } from "solid-js";
import { quickChatPort } from "./quick-chat-port";

/** The Quick Chat settings that main owns. Null until main answers. */
export function createQuickChatSettings(): () => QuickChatSettings | null {
  const [settings, setSettings] = createSignal<QuickChatSettings | null>(null);
  onSettled(() => {
    let active = true;
    let received = false;
    const unsubscribe = quickChatPort().onSettings((value) => {
      received = true;
      setSettings(value);
    });
    void quickChatPort()
      .getSettings()
      .then((value) => {
        if (active && !received) setSettings(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unsubscribe();
    };
  });
  return settings;
}
