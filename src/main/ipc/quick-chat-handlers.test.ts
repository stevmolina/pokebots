// @vitest-environment node

import type {
  AgentDockInputRect,
  QuickChatAction,
  QuickChatOpenInput,
  QuickChatPreference,
  QuickChatPresentation,
  QuickChatSettings,
  QuickChatState,
  SetAgentDockInteractiveInput,
} from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { quickChatIpcHandlers } from "./quick-chat-handlers";

// Same reason as define-ipc-group.test.ts: electron cannot be imported outside an Electron process, so
// registrations are captured.
const { registrations } = vi.hoisted(() => ({
  registrations: new Map<string, (event: unknown, payload?: unknown) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle(channel: string, listener: (event: unknown, payload?: unknown) => unknown) {
      registrations.set(channel, listener);
    },
  },
}));

const MAIN_ID = 1;
const BAR_ID = 2;
const OTHER_ID = 3;
/** An extra full window: it has the settings, but the main window publishes the chat. */
const EXTRA_ID = 4;

const PRESENTATION: QuickChatPresentation = { serverId: "local", agents: [], agentId: null, chat: null };

const STATE: QuickChatState = {
  open: true,
  openCount: 1,
  picking: false,
  picker: "unsupported",
  permissions: { screen: false, accessibility: false },
  picks: [],
  pickError: null,
};

const PREFERENCE: QuickChatPreference = { enabled: true, shortcut: "Control+Alt+Space", pointOnOpen: true };

const SETTINGS: QuickChatSettings = {
  preference: PREFERENCE,
  shortcutState: "active",
  supported: true,
  picker: "unsupported",
};

const SEND: QuickChatAction = {
  type: "send",
  serverId: "local",
  agentId: "agent-1",
  text: "Hello",
  clientMessageId: "draft-1",
  pickIds: [],
};

const RECT: AgentDockInputRect = { x: 40, y: 0, width: 680, height: 60 };

function event(senderId: number, url = "openbot-app://app/helper.html?surface=quick-chat") {
  return { senderFrame: { url }, sender: { id: senderId } };
}

function register() {
  const calls: {
    published: (QuickChatPresentation | null)[];
    actions: QuickChatAction[];
    interactive: SetAgentDockInteractiveInput[];
    regions: AgentDockInputRect[][];
    preferences: QuickChatPreference[];
    opened: QuickChatOpenInput[];
  } = { published: [], actions: [], interactive: [], regions: [], preferences: [], opened: [] };
  const { quickChat } = quickChatIpcHandlers({
    quickChat: {
      mainRendererIds: new Set([MAIN_ID]),
      quickChatRendererIds: new Set([BAR_ID]),
      presentation: PRESENTATION,
      state: STATE,
      publish: (presentation) => {
        calls.published.push(presentation);
      },
      performAction: (action) =>
        Effect.sync(() => {
          calls.actions.push(action);
        }),
      setInteractive: (input) => {
        calls.interactive.push(input);
      },
      setInputRegion: (rects) => {
        calls.regions.push(rects);
      },
      open: (input = {}) => {
        calls.opened.push(input);
      },
    },
    quickChatSettings: {
      current: () => SETTINGS,
      setPreference: (preference) =>
        Effect.sync(() => {
          calls.preferences.push(preference);
          return SETTINGS;
        }),
    },
    settingsRendererIds: () => new Set([MAIN_ID, EXTRA_ID]),
  });
  for (const [name, bind] of Object.entries(quickChat)) bind(`quickChat:${name}`);
  const call = (name: string, senderId: number, payload?: unknown) => {
    const listener = registrations.get(`quickChat:${name}`);
    if (!listener) throw new Error(`No handler for ${name}.`);
    return listener(event(senderId), payload);
  };
  return { calls, call };
}

beforeEach(() => registrations.clear());

describe("Quick Chat handlers", () => {
  it("takes the presentation only from the main renderer, and the settings only from an app window", async () => {
    const { calls, call } = register();
    for (const senderId of [BAR_ID, OTHER_ID]) {
      expect(() => call("publishPresentation", senderId, PRESENTATION)).toThrow("outside the main renderer");
      expect(() => call("getSettings", senderId)).toThrow("outside the app window");
      expect(() => call("setPreference", senderId, PREFERENCE)).toThrow("outside the app window");
      expect(() => call("open", senderId)).toThrow("outside the app window");
    }
    expect(() => call("publishPresentation", EXTRA_ID, PRESENTATION)).toThrow("outside the main renderer");
    expect(call("getSettings", EXTRA_ID)).toEqual(SETTINGS);
    call("publishPresentation", MAIN_ID, PRESENTATION);
    call("publishPresentation", MAIN_ID, null);
    call("open", MAIN_ID, { agent: { serverId: "local", agentId: "agent-1" }, point: true });
    expect(call("getSettings", MAIN_ID)).toEqual(SETTINGS);
    expect(await call("setPreference", MAIN_ID, PREFERENCE)).toEqual(SETTINGS);
    expect(calls).toMatchObject({
      published: [PRESENTATION, null],
      preferences: [PREFERENCE],
      opened: [{ agent: { serverId: "local", agentId: "agent-1" }, point: true }],
    });
  });

  it("gives the chat and the state, and takes the actions, only from the Quick Chat window", async () => {
    const { calls, call } = register();
    for (const senderId of [MAIN_ID, OTHER_ID]) {
      expect(() => call("getPresentation", senderId)).toThrow("outside the Quick Chat window");
      expect(() => call("getState", senderId)).toThrow("outside the Quick Chat window");
      expect(() => call("performAction", senderId, SEND)).toThrow("outside the Quick Chat window");
      expect(() => call("setInteractive", senderId, { interactive: true })).toThrow("outside the Quick Chat window");
      expect(() => call("setInputRegion", senderId, [RECT])).toThrow("outside the Quick Chat window");
    }
    expect(call("getPresentation", BAR_ID)).toEqual(PRESENTATION);
    expect(call("getState", BAR_ID)).toEqual(STATE);
    await call("performAction", BAR_ID, SEND);
    call("setInteractive", BAR_ID, { interactive: true });
    call("setInputRegion", BAR_ID, [RECT]);
    expect(calls).toMatchObject({ actions: [SEND], interactive: [{ interactive: true }], regions: [[RECT]] });
  });

  it("checks the sender before it decodes the payload, and refuses a wrong payload", () => {
    const { calls, call } = register();
    expect(() => call("publishPresentation", BAR_ID, { agents: "nope" })).toThrow("outside the main renderer");
    expect(() => call("performAction", MAIN_ID, { type: "unknown" })).toThrow("outside the Quick Chat window");
    expect(() => call("publishPresentation", MAIN_ID, { agents: "nope" })).toThrow("presentation is invalid");
    expect(() => call("performAction", BAR_ID, { type: "hide" })).toThrow("action is invalid");
    expect(() => call("performAction", BAR_ID, { ...SEND, text: "  " })).toThrow("action is invalid");
    expect(() => call("setInteractive", BAR_ID, { interactive: "yes" })).toThrow("interaction state is required");
    expect(() => call("setInputRegion", BAR_ID, [{ ...RECT, width: 0 }])).toThrow("input region is invalid");
    for (const shortcut of ["Space", "Shift+A", "Control+Alt", 5]) {
      expect(() => call("setPreference", MAIN_ID, { ...PREFERENCE, shortcut })).toThrow("preference is invalid");
    }
    for (const input of [undefined, { point: "yes" }, { agent: { serverId: "local" } }]) {
      expect(() => call("open", MAIN_ID, input)).toThrow("open request is invalid");
    }
    expect(calls).toEqual({ published: [], actions: [], interactive: [], regions: [], preferences: [], opened: [] });
  });

  it("rejects a renderer outside the app", () => {
    const { calls } = register();
    const listener = registrations.get("quickChat:publishPresentation");
    expect(() => listener?.(event(MAIN_ID, "https://evil.example/"), PRESENTATION)).toThrow("untrusted renderer");
    expect(calls.published).toEqual([]);
  });
});
