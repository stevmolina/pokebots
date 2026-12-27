// Quick Chat: a small chat bar that a global shortcut or the menu bar opens above the other apps, and
// the screen picker that puts a part of the screen on its message. The main renderer owns the
// conversations and publishes the selected agent's chat. Main owns the windows, the shortcut, the
// pictures and the send. The page never gets the pixels of a screen that the user did not pick.

import { INPUT_LIMITS } from "./input-limits";
import {
  type AgentDockAction,
  type AgentDockAgent,
  type AgentDockChat,
  isAgentDockAction,
  isAgentDockAgent,
  isAgentDockChat,
} from "./ipc-agent-dock";
import { integerInRange, isBoundedString, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import { isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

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

/**
 * Whether the system gave the shortcut to this app. "taken": another app has it, so it does nothing.
 * "limited": XWayland, where Wayland apps do not pass their keys on.
 */
export type QuickChatShortcutState = "active" | "limited" | "taken" | "off";

/**
 * What the user sees of the bar. The main renderer publishes no messages for a closed bar, and counts
 * them as read only in the chat: one row shows none.
 */
export type QuickChatVisibility = "closed" | "bar" | "chat";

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

/** How a window of the app opens the bar. */
export interface QuickChatOpenInput {
  /** The agent that the bar shows. Missing: the last used agent. */
  agent?: { serverId: string; agentId: string } | undefined;
  /** Also starts the picker, whatever `pointOnOpen` says. */
  point?: boolean | undefined;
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
  /** The bar grew into the chat, or is one row again. */
  | { type: "set-expanded"; expanded: boolean }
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

const SHORTCUT_MODIFIERS = ["Command", "Control", "Alt", "Shift", "Super"] as const;
const SHORTCUT_KEY =
  /^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|Delete|[,./;'[\]\\=`-])$/;

/**
 * An accelerator that the settings can record: modifiers, then one key. Shift alone is not enough,
 * because the shortcut would then take a letter that the user types in another app.
 */
export function isQuickChatShortcut(value: unknown): value is string {
  if (!isBoundedString(value, QUICK_CHAT_LIMITS.shortcut)) return false;
  const parts = value.split("+");
  const key = parts.pop();
  return (
    key !== undefined &&
    SHORTCUT_KEY.test(key) &&
    new Set(parts).size === parts.length &&
    parts.every((part) => isOneOf(SHORTCUT_MODIFIERS, part)) &&
    parts.some((part) => part !== "Shift")
  );
}

export function isQuickChatPreference(value: unknown): value is QuickChatPreference {
  return (
    isDynamicRecord(value) &&
    isBoolean(value.enabled) &&
    (value.shortcut === null || isQuickChatShortcut(value.shortcut)) &&
    isBoolean(value.pointOnOpen)
  );
}

export function isQuickChatSettings(value: unknown): value is QuickChatSettings {
  return (
    isDynamicRecord(value) &&
    isQuickChatPreference(value.preference) &&
    isOneOf(["active", "limited", "taken", "off"] as const, value.shortcutState) &&
    isBoolean(value.supported) &&
    isPickerSupport(value.picker)
  );
}

export function isQuickChatVisibility(value: unknown): value is QuickChatVisibility {
  return isOneOf(["closed", "bar", "chat"] as const, value);
}

export function isQuickChatOpenInput(value: unknown): value is QuickChatOpenInput {
  return (
    isDynamicRecord(value) &&
    (value.agent === undefined ||
      (isDynamicRecord(value.agent) && isIdentifier(value.agent.serverId) && isIdentifier(value.agent.agentId))) &&
    (value.point === undefined || isBoolean(value.point))
  );
}

export function isQuickChatPresentation(value: unknown): value is QuickChatPresentation {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.serverId) &&
    Array.isArray(value.agents) &&
    value.agents.length <= INPUT_LIMITS.agents &&
    value.agents.every(isAgentDockAgent) &&
    (value.agentId === null || isIdentifier(value.agentId)) &&
    (value.chat === null || isAgentDockChat(value.chat))
  );
}

export function isQuickChatState(value: unknown): value is QuickChatState {
  return (
    isDynamicRecord(value) &&
    isBoolean(value.open) &&
    integerInRange(value.openCount, 0, Number.MAX_SAFE_INTEGER) &&
    isBoolean(value.picking) &&
    isPickerSupport(value.picker) &&
    isDynamicRecord(value.permissions) &&
    isBoolean(value.permissions.screen) &&
    isBoolean(value.permissions.accessibility) &&
    Array.isArray(value.picks) &&
    value.picks.length <= QUICK_CHAT_LIMITS.picks &&
    value.picks.every(isPick) &&
    (value.pickError === null ||
      isOneOf(["failed", "permission-screen", "permission-accessibility", "limit"] as const, value.pickError))
  );
}

export function isQuickChatAction(value: unknown): value is QuickChatAction {
  if (!isDynamicRecord(value) || !isString(value.type)) return false;
  switch (value.type) {
    case "start-pick":
    case "stop-pick":
    case "close":
      return true;
    case "set-expanded":
      return isBoolean(value.expanded);
    case "remove-pick":
      return isIdentifier(value.pickId);
    case "open-permission":
      return isOneOf(["screen", "accessibility"] as const, value.permission);
    case "select-agent":
      return isIdentifier(value.serverId) && isIdentifier(value.agentId);
    case "send":
      return (
        isIdentifier(value.serverId) &&
        isIdentifier(value.agentId) &&
        isBoundedString(value.text, INPUT_LIMITS.messageText) &&
        isIdentifier(value.clientMessageId) &&
        Array.isArray(value.pickIds) &&
        value.pickIds.length <= QUICK_CHAT_LIMITS.picks &&
        value.pickIds.every(isIdentifier) &&
        // A pick can go with no text, as an attachment can in the main chat.
        (value.text.trim().length > 0 || value.pickIds.length > 0)
      );
    case "open-agent":
    case "open-link":
    case "open-settings":
    case "respond-approval":
    case "answer-prompt":
    case "respond-takeover":
    case "usage-limit-send":
    case "usage-limit-wait":
      return isAgentDockAction(value);
    default:
      return false;
  }
}

function isPickerSupport(value: unknown): value is ScreenPickerSupport {
  return isOneOf(["ready", "unsupported"] as const, value);
}

function isPick(value: unknown): value is QuickChatPick {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isOneOf(["item", "region"] as const, value.kind) &&
    isBoundedString(value.appName, QUICK_CHAT_LIMITS.appName) &&
    isNullableBoundedString(value.title, QUICK_CHAT_LIMITS.windowTitle) &&
    isNullableBoundedString(value.iconUrl, QUICK_CHAT_LIMITS.iconUrl) &&
    isNullableBoundedString(value.previewUrl, QUICK_CHAT_LIMITS.previewUrl) &&
    isBoolean(value.pending) &&
    isDynamicRecord(value.includes) &&
    isBoolean(value.includes.windowTitle) &&
    isBoolean(value.includes.page) &&
    isBoolean(value.includes.selectedText)
  );
}
