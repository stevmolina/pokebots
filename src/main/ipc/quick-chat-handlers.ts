// Quick Chat: the main renderer publishes the chat and changes the settings, and the bar's window
// reads them, sends its actions, and says which parts of it take the pointer.

import type { QuickChatPreference, QuickChatSettings } from "@pokebots/contracts/ipc";
import type { Effect } from "effect";
import type { IpcMainInvokeEvent } from "electron";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { QuickChatWindowController } from "../quick-chat-window";
import {
  parseQuickChatAction,
  parseQuickChatInputRegion,
  parseQuickChatInteractive,
  parseQuickChatOpen,
  parseQuickChatPreference,
  parseQuickChatPresentation,
} from "./app-inputs";
import { authorizedHandler, eventHandler, type IpcGroupHandlers } from "./define-ipc-group";

export interface QuickChatIpcDependencies {
  quickChat: Pick<
    QuickChatWindowController,
    | "mainRendererIds"
    | "quickChatRendererIds"
    | "presentation"
    | "state"
    | "publish"
    | "performAction"
    | "setInteractive"
    | "setInputRegion"
    | "open"
  >;
  quickChatSettings: {
    current: () => QuickChatSettings;
    setPreference: (preference: QuickChatPreference) => Effect.Effect<QuickChatSettings, { readonly cause: unknown }>;
  };
  /** The windows that have the settings: the main window and the extra full windows. */
  settingsRendererIds: () => ReadonlySet<number>;
}

export function quickChatIpcHandlers({
  quickChat,
  quickChatSettings,
  settingsRendererIds,
}: QuickChatIpcDependencies): Pick<IpcGroupHandlers, "quickChat"> {
  const fromMainRenderer = (event: IpcMainInvokeEvent) =>
    requireQuickChatSender(event.sender.id, quickChat.mainRendererIds, "main renderer");
  const fromSettings = (event: IpcMainInvokeEvent) =>
    requireQuickChatSender(event.sender.id, settingsRendererIds(), "app window");
  const fromQuickChat = (event: IpcMainInvokeEvent) =>
    requireQuickChatSender(event.sender.id, quickChat.quickChatRendererIds, "Quick Chat window");

  return {
    quickChat: {
      publishPresentation: authorizedHandler(fromMainRenderer, parseQuickChatPresentation, (_event, presentation) =>
        quickChat.publish(presentation),
      ),
      getPresentation: eventHandler((event) => {
        fromQuickChat(event);
        return quickChat.presentation;
      }),
      getState: eventHandler((event) => {
        fromQuickChat(event);
        return quickChat.state;
      }),
      performAction: authorizedHandler(fromQuickChat, parseQuickChatAction, (_event, action) =>
        runCauseEffect(quickChat.performAction(action)),
      ),
      setInteractive: authorizedHandler(fromQuickChat, parseQuickChatInteractive, (_event, input) =>
        quickChat.setInteractive(input),
      ),
      setInputRegion: authorizedHandler(fromQuickChat, parseQuickChatInputRegion, (_event, rects) =>
        quickChat.setInputRegion(rects),
      ),
      getSettings: eventHandler((event) => {
        fromSettings(event);
        return quickChatSettings.current();
      }),
      setPreference: authorizedHandler(fromSettings, parseQuickChatPreference, (_event, preference) =>
        runCauseEffect(quickChatSettings.setPreference(preference)),
      ),
      open: authorizedHandler(fromSettings, parseQuickChatOpen, (_event, input) => quickChat.open(input)),
    },
  };
}

function requireQuickChatSender(senderId: number, allowed: ReadonlySet<number>, owner: string): void {
  if (!allowed.has(senderId)) throw new Error(`Blocked Quick Chat request from outside the ${owner}.`);
}
