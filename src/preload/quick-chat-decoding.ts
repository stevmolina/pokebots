// What main sends for Quick Chat: the chat and the window state for the bar, and the settings and the
// actions for the main renderer.

import {
  isQuickChatAction,
  isQuickChatPresentation,
  isQuickChatSettings,
  isQuickChatState,
  type QuickChatAction,
  type QuickChatPresentation,
  type QuickChatSettings,
  type QuickChatState,
} from "@pokebots/contracts/ipc";

/** Null: there is no chat to show. */
export function decodeQuickChatPresentation(value: unknown): QuickChatPresentation | null {
  if (value === null || isQuickChatPresentation(value)) return value;
  throw new Error("Invalid Quick Chat presentation.");
}

export function decodeQuickChatState(value: unknown): QuickChatState {
  if (isQuickChatState(value)) return value;
  throw new Error("Invalid Quick Chat state.");
}

export function decodeQuickChatAction(value: unknown): QuickChatAction {
  if (isQuickChatAction(value)) return value;
  throw new Error("Invalid Quick Chat action.");
}

export function decodeQuickChatSettings(value: unknown): QuickChatSettings {
  if (isQuickChatSettings(value)) return value;
  throw new Error("Invalid Quick Chat settings.");
}

export function decodeQuickChatShown(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  throw new Error("Invalid Quick Chat window state.");
}
