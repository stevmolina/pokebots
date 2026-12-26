// @vitest-environment node

import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  QUICK_CHAT_LIMITS,
  type QuickChatPick,
  type QuickChatPresentation,
  type QuickChatSettings,
  type QuickChatState,
} from "@pokebots/contracts/ipc";
import { describe, expect, it } from "vitest";
import {
  decodeQuickChatAction,
  decodeQuickChatPresentation,
  decodeQuickChatSettings,
  decodeQuickChatShown,
  decodeQuickChatState,
} from "./quick-chat-decoding";

const AGENT = {
  id: "agent-1",
  name: "Ada",
  title: "Researcher",
  description: "",
  avatarSeed: "agent-1",
  avatarHue: null,
  avatarColor: null,
  avatarUrl: null,
};

const PRESENTATION: QuickChatPresentation = {
  serverId: "local",
  agents: [AGENT],
  agentId: "agent-1",
  chat: {
    seat: { kind: "agent", id: "agent-1" },
    messages: [],
    working: false,
    wait: null,
    approval: null,
    prompt: null,
    takeover: null,
    usageLimit: null,
  },
};

const PICK: QuickChatPick = {
  id: "pick-1",
  kind: "item",
  appName: "Safari",
  title: "Example",
  iconUrl: null,
  previewUrl: null,
  pending: true,
  includes: { windowTitle: true, page: true, selectedText: false },
};

const STATE: QuickChatState = {
  open: true,
  openCount: 3,
  picking: false,
  picker: "ready",
  permissions: { screen: true, accessibility: false },
  picks: [PICK],
  pickError: "permission-accessibility",
};

const SETTINGS: QuickChatSettings = {
  preference: { enabled: true, shortcut: "Alt+Shift+Space", pointOnOpen: true },
  shortcutState: "taken",
  supported: true,
  picker: "unsupported",
};

const SEND = {
  type: "send",
  serverId: "local",
  agentId: "agent-1",
  text: "Hello",
  clientMessageId: "draft-1",
  pickIds: ["pick-1"],
};

describe("Quick Chat decoding", () => {
  it("accepts a presentation and null, and rejects one that is not whole", () => {
    expect(decodeQuickChatPresentation(PRESENTATION)).toEqual(PRESENTATION);
    expect(decodeQuickChatPresentation(null)).toBeNull();
    const empty = { ...PRESENTATION, agents: [], agentId: null, chat: null };
    expect(decodeQuickChatPresentation(empty)).toEqual(empty);
    for (const patch of [
      { serverId: "" },
      { agentId: undefined },
      { agents: [{ ...AGENT, name: "a".repeat(INPUT_LIMITS.agentName + 1) }] },
      { agents: Array.from({ length: INPUT_LIMITS.agents + 1 }, () => AGENT) },
      { chat: { ...PRESENTATION.chat, working: "yes" } },
    ]) {
      expect(() => decodeQuickChatPresentation({ ...PRESENTATION, ...patch })).toThrow(
        "Invalid Quick Chat presentation.",
      );
    }
  });

  it("accepts a state and rejects one over its limits", () => {
    expect(decodeQuickChatState(STATE)).toEqual(STATE);
    for (const patch of [
      { openCount: -1 },
      { picker: "maybe" },
      { permissions: { screen: true } },
      { pickError: "other" },
      { picks: Array.from({ length: QUICK_CHAT_LIMITS.picks + 1 }, () => PICK) },
      { picks: [{ ...PICK, title: "a".repeat(QUICK_CHAT_LIMITS.windowTitle + 1) }] },
      { picks: [{ ...PICK, previewUrl: "a".repeat(QUICK_CHAT_LIMITS.previewUrl + 1) }] },
      { picks: [{ ...PICK, includes: { windowTitle: true, page: true } }] },
    ]) {
      expect(() => decodeQuickChatState({ ...STATE, ...patch })).toThrow("Invalid Quick Chat state.");
    }
  });

  it("accepts the settings and rejects a shortcut that would take a typed key", () => {
    expect(decodeQuickChatSettings(SETTINGS)).toEqual(SETTINGS);
    const preference = SETTINGS.preference;
    for (const shortcut of [null, "Control+Alt+Space", "Command+K", "Control+`", "Super+F5"]) {
      const good = { ...SETTINGS, preference: { ...preference, shortcut } };
      expect(decodeQuickChatSettings(good)).toEqual(good);
    }
    for (const shortcut of ["", "A", "Shift+A", "F5", "Control", "Control+", "Control+Control+A", "Control+Escape"]) {
      expect(() => decodeQuickChatSettings({ ...SETTINGS, preference: { ...preference, shortcut } })).toThrow(
        "Invalid Quick Chat settings.",
      );
    }
    expect(() => decodeQuickChatSettings({ ...SETTINGS, shortcutState: "other" })).toThrow(
      "Invalid Quick Chat settings.",
    );
  });

  it("accepts the actions of the bar and rejects others", () => {
    const answer = {
      type: "respond-approval",
      serverId: "local",
      agentId: "agent-1",
      requestId: 7,
      decision: "accept",
    };
    for (const good of [
      SEND,
      { ...SEND, text: "" },
      { type: "select-agent", serverId: "local", agentId: "agent-1" },
      { type: "open-agent", serverId: "local", agentId: "agent-1" },
      { type: "open-link", url: "https://example.com" },
      { type: "open-settings" },
      { type: "start-pick" },
      { type: "stop-pick" },
      { type: "remove-pick", pickId: "pick-1" },
      { type: "open-permission", permission: "screen" },
      { type: "close" },
      answer,
    ]) {
      expect(decodeQuickChatAction(good)).toEqual(good);
    }
    for (const bad of [
      { ...SEND, text: "  ", pickIds: [] },
      { ...SEND, clientMessageId: "" },
      { ...SEND, pickIds: Array.from({ length: QUICK_CHAT_LIMITS.picks + 1 }, () => "pick-1") },
      { type: "remove-pick", pickId: "" },
      { type: "open-permission", permission: "camera" },
      { type: "open-link", url: "" },
      { ...answer, decision: "always" },
      // An action of the agent dock only.
      { type: "hide" },
      { type: "open-chat", serverId: "local", seat: null },
    ]) {
      expect(() => decodeQuickChatAction(bad)).toThrow("Invalid Quick Chat action.");
    }
  });

  it("accepts only a boolean for the window state", () => {
    expect(decodeQuickChatShown(true)).toBe(true);
    expect(() => decodeQuickChatShown("yes")).toThrow("Invalid Quick Chat window state.");
  });
});
