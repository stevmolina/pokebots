// The Quick Chat window: a transparent window above the other apps with a chat bar in its middle. It is
// made ahead of time and stays hidden, so the shortcut shows it at once. The main renderer publishes the
// chat; the window sends its actions here. Main sends the message and gives the other actions to the
// main renderer.

import { isDeepStrictEqual } from "node:util";
import {
  type AgentDockInputRect,
  IPC_ENDPOINTS,
  type QuickChatAction,
  type QuickChatPresentation,
  type QuickChatState,
  type SetAgentDockInteractiveInput,
} from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { createOpenBotLogger, type Logger, toLogValue } from "@pokebots/logging";
import { Effect, Schema } from "effect";
import type { BrowserWindow, Display, Rectangle, Screen } from "electron";
import { causeHelpers } from "../backend/effect-boundary";
import type { AgentDockWindowControllerOptions } from "./agent-dock-window";
import { letPointerThrough } from "./pointer-forwarding-gate";
import { sendToRenderer } from "./renderer-ipc";
import type { ScreenPickerPort } from "./screen-picker/screen-picker-port";
import { SendOnce } from "./send-once";

const logger = createOpenBotLogger("quick-chat-window");

/** The chat card at its largest, 680 × 560, and 40px at each side for its shadow. */
const QUICK_CHAT_WINDOW_SIZE = { width: 760, height: 640 } as const;
/** The room between the top of the window and the bar, which `quick-chat.css` leaves for the shadow. */
const QUICK_CHAT_BAR_INSET = 40;
/** The top of the bar, as a part of the height of the display. */
const QUICK_CHAT_BAR_TOP = 0.24;
/** The window is made this long after the start, so it does not compete with the main window. */
const PREWARM_DELAY_MS = 4_000;
/** The page fades the bar out in 120 ms. The window hides after that. */
const HIDE_DELAY_MS = 140;
/** A window whose page stopped opens again, as many times as this in `REOPEN_WINDOW_MS`. */
const REOPEN_MAX = 3;
const REOPEN_WINDOW_MS = 60_000;
/** X11: a shape outside the window, so nothing shows. An empty list would show all of it. */
const NO_SHAPE: AgentDockInputRect[] = [{ x: -2, y: -2, width: 1, height: 1 }];

export type QuickChatSendAction = Extract<QuickChatAction, { type: "send" }>;
/** An action that the main renderer does. Main does the others itself. */
type ForwardedAction = Exclude<
  QuickChatAction,
  { type: "send" | "close" | "start-pick" | "stop-pick" | "remove-pick" | "open-permission" }
>;

/** A Quick Chat operation that failed. The cause is what the bar reads. */
export class QuickChatFailed extends Schema.TaggedError<QuickChatFailed>()("QuickChatFailed", {
  cause: Schema.Defect(),
}) {}

export const { rewrap: toQuickChatFailed } = causeHelpers(QuickChatFailed);

export interface QuickChatWindowControllerOptions
  extends Pick<
    AgentDockWindowControllerOptions,
    | "windowKind"
    | "createWindow"
    | "loadWindow"
    | "getMainWindow"
    | "presentMainWindow"
    | "pointerForwarding"
    | "topmost"
  > {
  screen: Pick<Screen, "getCursorScreenPoint" | "getDisplayNearestPoint">;
  /** Makes the main window when there is none, without showing it. */
  ensureMainWindow: () => Promise<BrowserWindow>;
  /** Null: this build or this computer has no picker. */
  picker: ScreenPickerPort | null;
  /** The user wants the picker to start when the bar opens. */
  pointOnOpen: () => boolean;
  sendMessage: (action: QuickChatSendAction) => Effect.Effect<void, QuickChatFailed>;
  /** 0 makes the window at once, for the end-to-end check. */
  prewarmDelayMs?: number;
  logger?: Logger;
}

export class QuickChatWindowController {
  readonly #options: QuickChatWindowControllerOptions;
  readonly #sends = new SendOnce<QuickChatFailed>();
  #enabled = false;
  #destroyed = false;
  #presentation: QuickChatPresentation | null = null;
  #open = false;
  #openCount = 0;
  #window: BrowserWindow | null = null;
  /** The page read its state, so it can show the opening. */
  #ready = false;
  #prewarmTimer: ReturnType<typeof setTimeout> | null = null;
  #hideTimer: ReturnType<typeof setTimeout> | null = null;
  #reopens: number[] = [];
  /** The main window whose page published the chat, so it also takes the actions. */
  #host: BrowserWindow | null = null;
  readonly #followedWindows = new WeakSet<BrowserWindow>();
  /** Actions for a main window that still loads. They go out at its first publish. */
  #waiting: ForwardedAction[] = [];
  readonly #unsubscribePicker: (() => void) | undefined;

  constructor(options: QuickChatWindowControllerOptions) {
    this.#options = options;
    this.#unsubscribePicker = options.picker?.onChange(() => this.#sendState());
  }

  /** False where no window can show above the other apps: on native Wayland and on a server. */
  get supported(): boolean {
    return this.#options.windowKind !== null;
  }

  get presentation(): QuickChatPresentation | null {
    return this.#presentation;
  }

  get state(): QuickChatState {
    const { picker } = this.#options;
    return {
      open: this.#open,
      openCount: this.#openCount,
      picking: picker?.picking ?? false,
      picker: picker?.support ?? "unsupported",
      permissions: picker?.permissions() ?? { screen: false, accessibility: false },
      picks: [...(picker?.picks ?? [])],
      pickError: picker?.pickError ?? null,
    };
  }

  get mainRendererIds(): ReadonlySet<number> {
    const window = this.#options.getMainWindow();
    return new Set(window && !window.isDestroyed() ? [window.webContents.id] : []);
  }

  get quickChatRendererIds(): ReadonlySet<number> {
    const window = this.#liveWindow();
    return new Set(window ? [window.webContents.id] : []);
  }

  #liveWindow(): BrowserWindow | null {
    return this.#window && !this.#window.isDestroyed() ? this.#window : null;
  }

  /** On: makes the hidden window some seconds later. Off: closes it. */
  setEnabled(enabled: boolean): void {
    const next = enabled && this.supported && !this.#destroyed;
    if (this.#enabled === next) return;
    this.#enabled = next;
    if (!next) {
      this.#reset();
      return;
    }
    this.#prewarmTimer = setTimeout(() => {
      this.#prewarmTimer = null;
      this.#ensureWindow();
    }, this.#options.prewarmDelayMs ?? PREWARM_DELAY_MS);
  }

  /** Null: there is no chat to show, such as while no server is active. */
  publish(presentation: QuickChatPresentation | null): void {
    const main = this.#options.getMainWindow();
    if (main && !main.isDestroyed() && this.#host !== main) {
      this.#host = main;
      this.#followHost(main);
      // A new page does not know whether the bar is open, and can have missed an action.
      sendToRenderer(main, IPC_ENDPOINTS.quickChat.shown, this.#open);
      for (const action of this.#waiting.splice(0)) sendToRenderer(main, IPC_ENDPOINTS.quickChat.action, action);
    }
    if (isDeepStrictEqual(this.#presentation, presentation)) return;
    this.#presentation = presentation;
    sendToRenderer(this.#liveWindow(), IPC_ENDPOINTS.quickChat.presentation, presentation);
  }

  #followHost(main: BrowserWindow): void {
    if (this.#followedWindows.has(main)) return;
    this.#followedWindows.add(main);
    main.webContents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument && this.#host === main) this.#host = null;
    });
  }

  /** The shortcut: opens the bar, takes the focus back to an open bar, or closes a bar that has it. */
  toggle(): void {
    const window = this.#liveWindow();
    if (!this.#open || !window) this.open();
    else if (window.isFocused()) this.close();
    else this.#focus(window);
  }

  open(): void {
    if (!this.#enabled) return;
    const window = this.#ensureWindow();
    if (!window) return;
    this.#cancelHide();
    if (this.#open) {
      if (this.#ready) this.#focus(window);
      return;
    }
    this.#open = true;
    this.#openCount += 1;
    if (this.#ready) this.#show(window);
    this.#announce();
    this.#wakeMainWindow();
    this.#pointOnOpen();
  }

  close(): void {
    if (!this.#open) return;
    this.#open = false;
    this.#options.picker?.stop();
    this.#announce();
    const window = this.#liveWindow();
    if (!window) return;
    if (this.#options.windowKind !== "x11") letPointerThrough(this.#options.pointerForwarding, window, true);
    this.#cancelHide();
    this.#hideTimer = setTimeout(() => {
      this.#hideTimer = null;
      if (this.#open || window.isDestroyed()) return;
      // A hidden panel gives the key focus back to the app that the user works in.
      window.hide();
      window.setFocusable(false);
    }, HIDE_DELAY_MS);
  }

  #announce(): void {
    this.#sendState();
    sendToRenderer(this.#options.getMainWindow(), IPC_ENDPOINTS.quickChat.shown, this.#open);
  }

  #sendState(): void {
    sendToRenderer(this.#liveWindow(), IPC_ENDPOINTS.quickChat.state, this.state);
  }

  /**
   * Outside the shapes of the page, the pointer goes to the apps under the window. The page asks for the
   * keyboard when the user clicks the bar after another app took the focus.
   */
  setInteractive(input: SetAgentDockInteractiveInput): void {
    const window = this.#liveWindow();
    if (!window || !this.#open) return;
    // On X11 the window shape lets the pointer through: a window that ignores the pointer gets no moves.
    if (this.#options.windowKind !== "x11") {
      letPointerThrough(this.#options.pointerForwarding, window, !input.interactive);
    }
    if (input.keyboard === true && !window.isFocused()) this.#focus(window);
  }

  /** X11: only these parts of the window take the pointer, and only they show. Windows: the pointer zone. */
  setInputRegion(rects: AgentDockInputRect[]): void {
    const window = this.#liveWindow();
    if (!window) return;
    if (this.#options.windowKind === "x11") {
      window.setShape(rects.length > 0 ? rects : NO_SHAPE);
      // The part that a larger shape adds is black until the page draws it again.
      window.webContents.invalidate();
    } else this.#options.pointerForwarding?.setZone(window, rects);
  }

  performAction(action: QuickChatAction): Effect.Effect<void, QuickChatFailed> {
    return Effect.suspend(() => {
      const { picker } = this.#options;
      switch (action.type) {
        case "send":
          return this.#send(action);
        case "close":
          this.close();
          return Effect.void;
        case "start-pick":
          if (picker?.support === "ready") picker.start(this.#agentColor());
          return Effect.void;
        case "stop-pick":
          picker?.stop();
          return Effect.void;
        case "remove-pick":
          picker?.remove(action.pickId);
          return Effect.void;
        case "open-permission":
          picker?.openPermission(action.permission);
          return Effect.void;
        default:
          return this.#forward(action);
      }
    });
  }

  #send(action: QuickChatSendAction): Effect.Effect<void, QuickChatFailed> {
    this.#options.picker?.stop();
    return this.#sends
      .run([action.serverId, action.agentId, action.clientMessageId], this.#options.sendMessage(action))
      .pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            for (const pickId of action.pickIds) this.#options.picker?.remove(pickId);
          }),
        ),
      );
  }

  #forward(action: ForwardedAction): Effect.Effect<void, QuickChatFailed> {
    return Effect.gen({ self: this }, function* () {
      const window = yield* Effect.tryPromise({
        try: () => this.#options.ensureMainWindow(),
        catch: (cause) => new QuickChatFailed({ cause }),
      });
      if (action.type === "open-agent" || action.type === "open-settings") {
        // The bar must not cover the window that the user asked for.
        this.close();
        this.#options.presentMainWindow(window);
      }
      if (this.#host !== window) {
        this.#waiting.push(action);
        return;
      }
      if (!sendToRenderer(window, IPC_ENDPOINTS.quickChat.action, action)) {
        return yield* new QuickChatFailed({
          cause: new Error(sourceText("error.backend.windowTemporarilyUnavailable")),
        });
      }
    });
  }

  /** On macOS the user can close the main window. The chat still needs its page, but not on screen. */
  #wakeMainWindow(): void {
    const main = this.#options.getMainWindow();
    if (main && !main.isDestroyed()) return;
    void this.#options
      .ensureMainWindow()
      .catch((error: unknown) => this.#logger.error("Unable to load the app for Quick Chat:", toLogValue(error)));
  }

  #pointOnOpen(): void {
    const { picker } = this.#options;
    if (picker?.support !== "ready" || !this.#options.pointOnOpen()) return;
    const { screen, accessibility } = picker.permissions();
    if (screen && accessibility) picker.start(this.#agentColor());
  }

  #agentColor() {
    const presentation = this.#presentation;
    const agent = presentation?.agents.find(({ id }) => id === presentation.agentId);
    return agent?.chatColor ?? agent?.avatarColor ?? null;
  }

  get #logger(): Logger {
    return this.#options.logger ?? logger;
  }

  #show(window: BrowserWindow): void {
    const { screen, windowKind } = this.#options;
    window.setBounds(quickChatWindowBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint())), false);
    // X11 shows a new window black until its first frame. The page sends its shape again after that frame.
    if (windowKind === "x11") window.setShape(NO_SHAPE);
    window.setFocusable(true);
    // Not `show()`: on macOS that activates the app and brings the main window up.
    window.showInactive();
    // An X11 window manager reads the desktop of a window when it maps it: before, the setting is lost.
    if (windowKind === "x11") window.setVisibleOnAllWorkspaces(true);
    window.moveTop();
    this.#focus(window);
  }

  #focus(window: BrowserWindow): void {
    window.setFocusable(true);
    window.focus();
    window.webContents.focus();
  }

  #ensureWindow(): BrowserWindow | null {
    const existing = this.#liveWindow();
    if (existing) return existing;
    if (!this.#enabled) return null;
    this.#cancelPrewarm();
    const { screen, windowKind, pointerForwarding, topmost } = this.#options;
    try {
      const window = this.#options.createWindow(
        quickChatWindowBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint())),
      );
      this.#window = window;
      this.#ready = false;
      const owned = () => this.#window === window && !window.isDestroyed();
      window.setHasShadow(false);
      // Only macOS uses the level: see the agent dock window.
      window.setAlwaysOnTop(true, windowKind === "panel" ? "floating" : "normal");
      topmost?.keep(window);
      if (windowKind === "panel") {
        window.excludedFromShownWindowsMenu = true;
        window.setWindowButtonVisibility(false);
        window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
        window.setHiddenInMissionControl(true);
      }
      // Until the page reports its shape, no part of the window takes the pointer or shows.
      if (windowKind === "x11") window.setShape(NO_SHAPE);
      else letPointerThrough(pointerForwarding, window, true);
      window.webContents.on("did-finish-load", () => {
        if (!owned()) return;
        this.#ready = true;
        sendToRenderer(window, IPC_ENDPOINTS.quickChat.presentation, this.#presentation);
        if (this.#open) this.#show(window);
        this.#sendState();
      });
      // A stopped page shows nothing, but its window can still take the pointer. A new one lets it through.
      window.webContents.on("render-process-gone", () => {
        if (!owned()) return;
        this.#closeWindow();
        this.close();
        if (this.#mayReopen()) this.#ensureWindow();
      });
      window.on("closed", () => {
        if (this.#window === window) this.#window = null;
      });
      void this.#options.loadWindow(window).catch((error: unknown) => {
        this.#logger.error("Unable to load Quick Chat:", toLogValue(error));
        if (!owned()) return;
        this.#closeWindow();
        this.close();
      });
      return window;
    } catch (error) {
      this.#logger.error("Unable to make the Quick Chat window:", toLogValue(error));
      this.#closeWindow();
      return null;
    }
  }

  #mayReopen(): boolean {
    const now = Date.now();
    this.#reopens = this.#reopens.filter((time) => now - time < REOPEN_WINDOW_MS);
    if (this.#reopens.length >= REOPEN_MAX) return false;
    this.#reopens.push(now);
    return true;
  }

  #cancelPrewarm(): void {
    if (this.#prewarmTimer !== null) clearTimeout(this.#prewarmTimer);
    this.#prewarmTimer = null;
  }

  #cancelHide(): void {
    if (this.#hideTimer !== null) clearTimeout(this.#hideTimer);
    this.#hideTimer = null;
  }

  #closeWindow(): void {
    const window = this.#liveWindow();
    this.#window = null;
    this.#ready = false;
    window?.destroy();
  }

  #reset(): void {
    this.#cancelPrewarm();
    this.#cancelHide();
    this.close();
    this.#cancelHide();
    this.#closeWindow();
    this.#waiting = [];
    this.#presentation = null;
  }

  destroy(): void {
    this.#destroyed = true;
    this.#enabled = false;
    this.#reset();
    this.#unsubscribePicker?.();
  }
}

/**
 * In the middle of the display's width, with the bar at a fixed part of its height. The window stays
 * inside the work area, and on a low display it is lower.
 */
function quickChatWindowBounds({ bounds, workArea }: Pick<Display, "bounds" | "workArea">): Rectangle {
  const width = Math.min(QUICK_CHAT_WINDOW_SIZE.width, workArea.width);
  const height = Math.min(QUICK_CHAT_WINDOW_SIZE.height, workArea.height);
  const top = Math.round(bounds.y + bounds.height * QUICK_CHAT_BAR_TOP) - QUICK_CHAT_BAR_INSET;
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.max(workArea.y, Math.min(top, workArea.y + workArea.height - height)),
    width,
    height,
  };
}
