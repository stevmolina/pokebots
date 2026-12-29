import { type NativeModule, requireOptionalNativeModule } from "expo";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import {
  type BackgroundSendSource,
  createBackgroundSendController,
  pendingSendServers,
} from "./background-send-controller";

type BackgroundSendEvents = {
  onExpired: () => void;
};

declare class BackgroundSendNativeModule extends NativeModule<BackgroundSendEvents> {
  setPending(active: boolean): Promise<void>;
}

/** `modules/background-send`. Absent in Expo Go and older binaries; JS still keeps the server active briefly. */
const native = requireOptionalNativeModule<BackgroundSendNativeModule>("OpenBotBackgroundSend");

/**
 * Safety cap on keeping background connections alive if the OS sends no expiration event.
 * On iOS, `OpenBotBackgroundSend` normally emits `onExpired` right before the ~30 s system window ends.
 */
const MAX_BACKGROUND_SEND_MS = Platform.OS === "ios" ? (native ? 35_000 : 25_000) : 60_000;

const controller = createBackgroundSendController({
  foreground: AppState.currentState !== "background",
  maxBackgroundMs: MAX_BACKGROUND_SEND_MS,
  setNativePending: (pending) => {
    void native?.setPending(pending).catch(() => undefined);
  },
});

AppState.addEventListener("change", (state) => {
  if (state === "inactive") return;
  controller.setForeground(state === "active");
});

native?.addListener("onExpired", () => {
  controller.expire();
});

export { pendingSendServers };

export function setBackgroundSendServers(source: BackgroundSendSource, serverIds: ReadonlySet<string>): void {
  controller.setServers(source, serverIds);
}

/** Servers whose outbox still has a message uploading or waiting to send. */
export function useBackgroundSendServers(): ReadonlySet<string> {
  return useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
}
