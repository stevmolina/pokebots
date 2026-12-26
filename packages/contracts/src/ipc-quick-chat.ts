// Quick Chat: a small chat bar that a global shortcut or the menu bar opens above the other apps, and
// the screen picker that puts a part of the screen on its message. The main renderer owns the
// conversations and publishes the selected agent's chat. Main owns the windows, the shortcut, the
// pictures and the send. The page never gets the pixels of a screen that the user did not pick.

import type { AgentDockAction, AgentDockAgent, AgentDockChat } from "./ipc-agent-dock";

export const QUICK_CHAT_LIMITS = {
  /** The parts of the screen on one message. Below the attachment limit of a message. */
  picks: 6,
  shortcut: 100,
  appName: 200,
  windowTitle: 500,
  pageTitle: 500,
  pageUrl: 2048,
  /** The highlighted text of one pick. */
  selectedText: 4000,
  /** The preview picture of a pick, a data URL of a small PNG. */
  previewUrl: 200_000,
  iconUrl: 100_000,
} as const;

export interface QuickChatPreference {
  enabled: boolean;
  /** An Electron accelerator, or null for no shortcut. */
  shortcut: string | null;
  /** Opening the bar also starts the picker, when this computer can pick and has the permissions. */
  pointOnOpen: boolean;
}

/** Whether the system gave the shortcut to this app. "taken": another app has it, so it does nothing. */
export type QuickChatShortcutState = "active" | "taken" | "off";

/** Why the picker cannot run here. "unsupported": native Wayland, or a server. */
export type ScreenPickerSupport = "ready" | "unsupported";

/** macOS permissions. `screen` is needed for a picture, `accessibility` to find items and their text. */
export interface ScreenPickerPermissions {
  screen: boolean;
  accessibility: boolean;
}

export interface QuickChatSettings {
  preference: QuickChatPreference;
  shortcutState: QuickChatShortcutState;
  /** False where no window can show above other apps. The settings then say so. */
  supported: boolean;
  picker: ScreenPickerSupport;
}

/** What the main renderer publishes: the selectable agents of the active server and the open chat. */
export interface QuickChatPresentation {
  serverId: string;
  agents: AgentDockAgent[];
  /** The last used agent. Null when the server has no agent. */
  agentId: string | null;
  chat: AgentDockChat | null;
}

/** One picked part of the screen, as a chip shows it. The full picture and text stay in main. */
export interface QuickChatPick {
  id: string;
  kind: "item" | "region";
  appName: string;
  /** The page title, the window title, or null. */
  title: string | null;
  iconUrl: string | null;
  previewUrl: string | null;
  /** The picture is still being made. A send waits for it. */
  pending: boolean;
  /** Which text goes with the picture, so the chip can say so before the user sends it. */
  includes: { windowTitle: boolean; page: boolean; selectedText: boolean };
}

export type QuickChatPickError = "failed" | "permission-screen" | "permission-accessibility" | "limit";

/** What main tells the Quick Chat window. */
export interface QuickChatState {
  open: boolean;
  /** Changes at each opening, so the page takes the focus and starts its opening motion again. */
  openCount: number;
  picking: boolean;
  picker: ScreenPickerSupport;
  permissions: ScreenPickerPermissions;
  picks: QuickChatPick[];
  pickError: QuickChatPickError | null;
}

type Answer = Extract<
  AgentDockAction,
  { type: "respond-approval" | "answer-prompt" | "respond-takeover" | "usage-limit-send" | "usage-limit-wait" }
>;

export type QuickChatAction =
  | { type: "select-agent"; serverId: string; agentId: string }
  /** Main sends it with the pictures and the text of `pickIds`. A retry keeps its `clientMessageId`. */
  | {
      type: "send";
      serverId: string;
      agentId: string;
      text: string;
      clientMessageId: string;
      pickIds: string[];
    }
  | { type: "open-agent"; serverId: string; agentId: string }
  | { type: "open-link"; url: string }
  | { type: "open-settings" }
  | { type: "start-pick" }
  | { type: "stop-pick" }
  | { type: "remove-pick"; pickId: string }
  /** Opens the system pane of a missing permission. */
  | { type: "open-permission"; permission: keyof ScreenPickerPermissions }
  | { type: "close" }
  | Answer;

/** A rectangle in the px of one overlay window, which covers one display. */
export interface ScreenPickerRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What an overlay draws: the item under the pointer and the picks that stay marked. */
export interface ScreenPickerView {
  hover: { rect: ScreenPickerRect; label: string } | null;
  picks: { id: string; rect: ScreenPickerRect }[];
  /** The chat color of the selected agent, or null for the accent of the app. */
  color: AgentDockAgent["avatarColor"];
}

/** What the pointer does on an overlay. Points are in the px of that overlay. */
export type ScreenPickerInput =
  | { type: "move"; x: number; y: number }
  | { type: "leave" }
  | { type: "pick"; x: number; y: number }
  | { type: "region"; rect: ScreenPickerRect }
  | { type: "cancel" };
