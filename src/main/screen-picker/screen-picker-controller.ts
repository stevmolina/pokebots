// The screen picker of Quick Chat ("Point and Chat"). While it runs, one transparent overlay on each
// display takes the pointer. It outlines the item under the pointer, and a click or a drag picks a part
// of the screen.
//
// The page of an overlay only draws rectangles and reports the pointer. Main finds the windows and items,
// and holds the pictures and the text. It reads both only for an explicit pick, and it never writes
// them to a log or to the disk.

import { isDeepStrictEqual } from "node:util";
import {
  type AgentDockAgent,
  IPC_ENDPOINTS,
  QUICK_CHAT_LIMITS,
  type QuickChatPick,
  type QuickChatPickError,
  type ScreenPickerInput,
  type ScreenPickerPermissions,
  type ScreenPickerSupport,
  type ScreenPickerView,
} from "@pokebots/contracts/ipc";
import type { ScreenPickContext } from "@pokebots/contracts/screen-context";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { Deferred, Effect, Semaphore } from "effect";
import type { BrowserWindow, Display, Rectangle, Screen } from "electron";
import { sendToRenderer } from "../renderer-ipc";
import {
  type NativeTargetFinder,
  NO_DESCRIPTION,
  type PickDescription,
  type PickPoint,
  type PickWindow,
  rectContains,
  rectIntersection,
} from "./native-target-finder";
import { type PickCapturer, type PickPicture, pictureFailed, type ScreenPickerFailed } from "./pick-capture";

const logger = createPokebotsLogger("screen-picker");

/** Windows can move or close under a pointer that stays still. */
const REFRESH_MS = 250;
/** Overlays stay alive this long, so the next start shows them at once. */
const IDLE_DESTROY_MS = 60_000;
const MIN_REGION_SIZE = 8;
/** A region belongs to the window that has at least this share of it. */
const REGION_WINDOW_SHARE = 0.5;
/** The shadow of the bar goes this far out of its shape. */
const ABOVE_WINDOW_MARGIN = 48;
/** The window server draws the screen without the bar and the outlines only some frames later. */
const CONCEAL_SETTLE_MS = 80;
/** A page that draws no frames must not hold a region back. */
const DRAWN_TIMEOUT_MS = 500;

type AgentColor = AgentDockAgent["avatarColor"];

/** A finished pick, for a message. */
export interface ScreenPick {
  id: string;
  png: Uint8Array;
  width: number;
  height: number;
  /** The text that goes with it. The address is http or https, without a user name or password. */
  context: ScreenPickContext;
}

/** A window that stays above the overlays, such as the Quick Chat bar. */
interface ScreenPickerAboveWindow {
  window: BrowserWindow;
  /** The parts that the user sees and clicks, in DIP in the desktop. Missing: the whole window. */
  rects?: Rectangle[];
  /**
   * Linux: hides all of the window while the screen is read, and shows it again. For a window that changes
   * its shape: a new shape in that time would show it. Missing: the picker sets the shape itself.
   */
  setConcealed?: (concealed: boolean) => void;
}

/** What the owner of the picker gives it. The picker can never pick these windows. */
export interface ScreenPickerHost {
  aboveWindows: () => ScreenPickerAboveWindow[];
  /** The user clicked outside every window. The picker has stopped, and the owner closes its bar. */
  onDismiss: () => void;
}

export interface ScreenPickerControllerOptions {
  /** Null: this computer cannot pick from the screen. */
  finder: NativeTargetFinder | null;
  capturer: PickCapturer;
  platform: NodeJS.Platform;
  createWindow: (bounds: Rectangle) => BrowserWindow;
  loadWindow: (window: BrowserWindow) => Promise<void>;
  screen: Pick<Screen, "getAllDisplays" | "getCursorScreenPoint" | "on" | "off">;
  /** False when macOS refuses a picture of the screen. It never asks the user. */
  canCapture: () => boolean;
  /** Asks the system for a permission and opens its settings. */
  openPermission: (permission: keyof ScreenPickerPermissions) => Promise<void>;
  /** The windows of this app that a user can pick, such as the main window. All others are skipped. */
  ownTargetWindows: () => BrowserWindow[];
  /** The picture of an app as a data URL, or null. */
  appIcon: (window: PickWindow) => Promise<string | null>;
  /** The name of a region that belongs to no window. */
  screenName: () => string;
  /** The overlays never have the focus, so Esc comes from the system while the picker runs. */
  stopKey: { register: (stop: () => void) => void; unregister: () => void };
}

interface Overlay {
  window: BrowserWindow;
  rendererId: number;
  displayId: number;
  loaded: boolean;
  view: ScreenPickerView | null;
}

interface Hover {
  window: PickWindow;
  rect: Rectangle;
}

interface PickEntry {
  id: string;
  kind: "item" | "region";
  rect: Rectangle;
  /** The overlays show it. A pick of an earlier start stays a chip, but its window can have moved. */
  marked: boolean;
  iconUrl: string | null;
  context: ScreenPickContext;
  picture: PickPicture | null;
  done: Deferred.Deferred<void, ScreenPickerFailed>;
}

type Target = { kind: "window"; window: PickWindow } | { kind: "above" } | { kind: "outside" };

const NO_HOST: ScreenPickerHost = { aboveWindows: () => [], onDismiss: () => undefined };

export class ScreenPickerController {
  readonly #options: ScreenPickerControllerOptions;
  #host = NO_HOST;
  readonly #listeners = new Set<() => void>();
  #overlays: Overlay[] = [];
  readonly #reconciliation = Semaphore.makeUnsafe(1);
  #picking = false;
  #color: AgentColor = null;
  #pickError: QuickChatPickError | null = null;
  #picks: PickEntry[] = [];
  #nextPick = 1;
  /** Front to back, without the windows that the picker skips. */
  #windows: PickWindow[] = [];
  /** The user clicks the Dock and not the window under it. */
  #dock: Rectangle | null = null;
  #hover: Hover | null = null;
  #pointer: PickPoint | null = null;
  /** One hit test runs at a time. A point that comes in the meantime runs next, and only the newest. */
  #hitTesting = false;
  #hitTestAgain = false;
  readonly #icons = new Map<string, string | null>();
  #refreshTimer: ReturnType<typeof setInterval> | null = null;
  #idleTimer: ReturnType<typeof setTimeout> | null = null;
  #destroyed = false;

  constructor(options: ScreenPickerControllerOptions) {
    this.#options = options;
  }

  /** Sets the owner. Without one, no window stays above the overlays and nobody hears of a dismissal. */
  connect(host: ScreenPickerHost): void {
    this.#host = host;
  }

  /** Called after each change of the fields below. Returns the cleanup. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get support(): ScreenPickerSupport {
    return this.#options.finder ? "ready" : "unsupported";
  }

  get picking(): boolean {
    return this.#picking;
  }

  /** Oldest first. A pick stays until `remove` or `clear`. */
  get picks(): readonly QuickChatPick[] {
    return this.#picks.map(publicPick);
  }

  get pickError(): QuickChatPickError | null {
    return this.#pickError;
  }

  /** Reads the grants. It never asks the user. */
  permissions(): ScreenPickerPermissions {
    const { finder, canCapture } = this.#options;
    if (!finder) return { screen: false, accessibility: false };
    return { screen: canCapture(), accessibility: canReadItems(finder) };
  }

  get overlayRendererIds(): ReadonlySet<number> {
    return new Set(this.#liveOverlays().map(({ rendererId }) => rendererId));
  }

  /** What an overlay draws now, for a page that has just loaded. */
  viewOf(rendererId: number): ScreenPickerView | null {
    const overlay = this.#liveOverlays().find((entry) => entry.rendererId === rendererId);
    return overlay ? this.#viewFor(overlay) : null;
  }

  /**
   * Shows the overlays and starts to follow the pointer. `pickError` says why it did not. Call it when the
   * bar shows, because the picker puts the bar above its overlays. While the picker runs, it only sets
   * the color. Null is the accent of the app.
   */
  start(color: AgentColor): void {
    const { finder, screen, stopKey } = this.#options;
    if (!finder || this.#destroyed) return;
    this.#color = color;
    if (this.#picking) {
      this.#publishViews();
      return;
    }
    this.#pickError = null;
    if (this.#picks.length >= QUICK_CHAT_LIMITS.picks) this.#pickError = "limit";
    // Without Accessibility the picker still finds windows, so only this grant stops it.
    else if (!this.permissions().screen) this.#pickError = "permission-screen";
    if (this.#pickError) {
      this.#notify();
      return;
    }
    this.#picking = true;
    this.#cancelIdleDestroy();
    for (const pick of this.#picks) pick.marked = false;
    screen.on("display-added", this.#onDisplaysChanged);
    screen.on("display-removed", this.#onDisplaysChanged);
    screen.on("display-metrics-changed", this.#onDisplaysChanged);
    stopKey.register(() => this.stop());
    this.#refreshTimer = setInterval(() => this.#refresh(), REFRESH_MS);
    this.#refresh();
    this.#notify();
    Effect.runFork(this.#reconcileOverlays());
  }

  /** Hides the overlays. The picks stay, also one whose picture is still being made. */
  stop(): void {
    if (!this.#picking) return;
    const { finder, screen, stopKey } = this.#options;
    this.#picking = false;
    screen.off("display-added", this.#onDisplaysChanged);
    screen.off("display-removed", this.#onDisplaysChanged);
    screen.off("display-metrics-changed", this.#onDisplaysChanged);
    stopKey.unregister();
    if (this.#refreshTimer) clearInterval(this.#refreshTimer);
    this.#refreshTimer = null;
    this.#hover = null;
    this.#pointer = null;
    this.#windows = [];
    this.#dock = null;
    for (const pick of this.#picks) pick.marked = false;
    this.#publishViews();
    for (const { window } of this.#liveOverlays()) window.hide();
    finder?.release();
    this.#scheduleIdleDestroy();
    this.#notify();
  }

  remove(id: string): void {
    const pick = this.#picks.find((entry) => entry.id === id);
    if (pick) this.#drop(pick, this.#pickError === "limit" ? null : this.#pickError);
  }

  clearError(): void {
    if (this.#pickError === null) return;
    this.#pickError = null;
    this.#notify();
  }

  /** Forgets all picks, for example after a send. */
  clear(): void {
    if (this.#picks.length === 0 && this.#pickError === null) return;
    const picks = this.#picks;
    this.#picks = [];
    this.#pickError = null;
    for (const pick of picks) Deferred.doneUnsafe(pick.done, Effect.fail(pictureFailed()));
    this.#publishViews();
    this.#notify();
  }

  /**
   * The pictures and the text of the picks, in the order of `ids`. Waits for a picture that is still
   * being made. Fails when one is missing, so a message never goes without a part that the user sees on it.
   */
  readonly takePicks = Effect.fn("ScreenPickerController.takePicks")(function* (
    this: ScreenPickerController,
    ids: readonly string[],
  ): Effect.fn.Return<ScreenPick[], ScreenPickerFailed> {
    const found: ScreenPick[] = [];
    for (const id of ids) {
      const pick = this.#picks.find((entry) => entry.id === id);
      if (!pick) return yield* pictureFailed();
      yield* Deferred.await(pick.done);
      if (!pick.picture) return yield* pictureFailed();
      const { png, width, height } = pick.picture;
      found.push({ id, png, width, height, context: { ...pick.context } });
    }
    return found;
  });

  /** Opens the system pane of a permission. The next start reads the permission again. */
  openPermission(permission: keyof ScreenPickerPermissions): void {
    Effect.runFork(
      Effect.tryPromise(() => this.#options.openPermission(permission)).pipe(
        Effect.catch((error) =>
          Effect.sync(() => logger.warn("Unable to open a permission of the screen picker:", toLogValue(error))),
        ),
      ),
    );
  }

  /**
   * What the pointer did on an overlay. For a region it ends after the screen was read, because the page
   * keeps its outlines hidden until then.
   */
  input(rendererId: number, input: ScreenPickerInput): Effect.Effect<void> {
    return Effect.suspend(() => {
      const overlay = this.#liveOverlays().find((entry) => entry.rendererId === rendererId);
      if (!overlay || !this.#picking) return Effect.void;
      const origin = overlay.window.getBounds();
      // An X11 window manager can raise a window at a click, and the overlay then covers the bar.
      if (this.#options.platform === "linux" && (input.type === "pick" || input.type === "region")) {
        this.#raiseAboveWindows();
      }
      if (input.type === "cancel") this.stop();
      else if (input.type === "leave") {
        this.#pointer = null;
        this.#setHover(null);
      } else if (input.type === "move") this.#hoverAt({ x: origin.x + input.x, y: origin.y + input.y });
      else if (input.type === "pick") this.#pickAt({ x: origin.x + input.x, y: origin.y + input.y });
      else {
        const rect = { ...input.rect, x: origin.x + input.rect.x, y: origin.y + input.rect.y };
        return this.#pickRegion(overlay, rect);
      }
      return Effect.void;
    });
  }

  destroy(): void {
    this.stop();
    this.#destroyed = true;
    this.#cancelIdleDestroy();
    this.#destroyOverlays();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  // Targets

  #refresh(): void {
    const { finder, screen } = this.#options;
    if (!finder) return;
    const own = new Set(this.#options.ownTargetWindows().map(nativeWindowId));
    this.#windows = finder.windows().filter((window) => !window.ownWindow || own.has(window.id));
    // Also gives the first outline before the pointer moves.
    this.#hoverAt(screen.getCursorScreenPoint());
    if (finder.dock) Effect.runFork(Effect.map(finder.dock(), (dock) => this.#setDock(dock)));
  }

  #setDock(dock: Rectangle | null): void {
    if (!this.#picking || isDeepStrictEqual(this.#dock, dock)) return;
    this.#dock = dock;
    if (this.#pointer) this.#hoverAt(this.#pointer);
  }

  #targetAt(point: PickPoint): Target {
    if (this.#aboveRects().some((rect) => rectContains(rect, point))) return { kind: "above" };
    if (this.#dock && rectContains(this.#dock, point)) return { kind: "outside" };
    const window = this.#windowAt(point);
    const display = this.#options.screen.getAllDisplays().find(({ bounds }) => rectContains(bounds, point));
    if (!window || !display) return { kind: "outside" };
    // The menu bar, the Dock and the taskbar are outside the work area. A window can go under them, and
    // the user does not see it there. A full-screen window covers them.
    const covers = rectIntersection(window.bounds, display.bounds);
    const fullScreen = covers !== null && isDeepStrictEqual(rounded(covers), display.bounds);
    return fullScreen || rectContains(display.workArea, point) ? { kind: "window", window } : { kind: "outside" };
  }

  #windowAt(point: PickPoint): PickWindow | null {
    const hit = this.#options.finder?.windowAt?.(point, this.#windows);
    if (hit !== undefined) return hit;
    return this.#windows.find(({ bounds }) => rectContains(bounds, point)) ?? null;
  }

  #aboveRects(): Rectangle[] {
    return this.#host
      .aboveWindows()
      .filter(({ window }) => !window.isDestroyed() && window.isVisible())
      .flatMap(({ window, rects }) => rects ?? [window.getBounds()]);
  }

  // Hover

  #hoverAt(point: PickPoint): void {
    this.#pointer = point;
    const target = this.#targetAt(point);
    if (target.kind !== "window") {
      this.#setHover(null);
      return;
    }
    const { window } = target;
    // In a new window, its outline shows at once and the item follows. In the same window the last item
    // stays until the next answer: the outline would else jump to the window between two items.
    if (this.#hover?.window.id !== window.id) this.#setHover({ window, rect: window.bounds });
    this.#hitTest();
  }

  #hitTest(): void {
    const { finder } = this.#options;
    if (!finder) return;
    if (this.#hitTesting) {
      this.#hitTestAgain = true;
      return;
    }
    const point = this.#pointer;
    const target = point && this.#targetAt(point);
    if (!point || target?.kind !== "window") return;
    const { window } = target;
    this.#hitTesting = true;
    this.#hitTestAgain = false;
    Effect.runFork(
      Effect.andThen(finder.itemAt(point, window), (item) =>
        Effect.sync(() => this.#onHitTest(window, item?.rect ?? null)),
      ),
    );
  }

  /** The pointer can be in another window by now. Then the answer is too old. */
  #onHitTest(window: PickWindow, rect: Rectangle | null): void {
    this.#hitTesting = false;
    if (!this.#picking) return;
    const now = this.#pointer && this.#targetAt(this.#pointer);
    if (now?.kind === "window" && now.window.id === window.id) {
      this.#setHover({ window: now.window, rect: rect ?? now.window.bounds });
    }
    if (this.#hitTestAgain) this.#hitTest();
  }

  #setHover(hover: Hover | null): void {
    this.#hover = hover;
    this.#publishViews();
  }

  // Picks

  #pickAt(point: PickPoint): void {
    const target = this.#targetAt(point);
    if (target.kind === "above") return;
    if (target.kind === "outside") {
      this.stop();
      this.#host.onDismiss();
      return;
    }
    const { window } = target;
    // The user picks what the outline shows. A click that came before its answer finds the item again.
    const seen =
      !this.#hitTesting && this.#hover?.window.id === window.id && rectContains(this.#hover.rect, point)
        ? this.#hover.rect
        : null;
    const pick = this.#addPick("item", seen ?? window.bounds, window.appName);
    const finder = this.#options.finder;
    if (!pick || !finder) return;
    const scaleFactor = this.#scaleFactorAt(point);
    const picture = Effect.gen({ self: this }, function* () {
      if (!seen) {
        const item = yield* finder.itemAt(point, window);
        if (item) {
          pick.rect = item.rect;
          this.#publishViews();
        }
      }
      return yield* this.#options.capturer.captureItem(window, pick.rect, scaleFactor);
    });
    this.#finish(pick, window, finder.describe(point, window), picture);
  }

  #pickRegion(overlay: Overlay, dragged: Rectangle): Effect.Effect<void> {
    const displays = this.#options.screen.getAllDisplays();
    const display = displays.find(({ id }) => id === overlay.displayId);
    const region = display && rectIntersection(dragged, display.bounds);
    if (!display || !region || region.width < MIN_REGION_SIZE || region.height < MIN_REGION_SIZE) return Effect.void;
    const rect = rounded(region);
    const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const front = this.#windowAt(centre);
    const shared = front && rectIntersection(front.bounds, rect);
    const window = shared && area(shared) >= area(rect) * REGION_WINDOW_SHARE ? front : null;
    const pick = this.#addPick("region", rect, window?.appName ?? this.#options.screenName());
    const finder = this.#options.finder;
    if (!pick || !finder) return Effect.void;
    // The picture shows the text of a region. The selection of the window can be outside the region.
    const description = window
      ? finder.describe(centre, window).pipe(Effect.map((found) => ({ ...found, selectedText: null })))
      : Effect.succeed(NO_DESCRIPTION);
    const captured = Deferred.makeUnsafe<void>();
    const picture = this.#withoutOwnWindows(
      overlay,
      rect,
      this.#options.capturer.captureRegion(display, rect, displays.length === 1),
    ).pipe(Effect.ensuring(Deferred.succeed(captured, undefined)));
    this.#finish(pick, window, description, picture);
    return Deferred.await(captured);
  }

  /** The chip and the outline show at once. Null when the message has no room for one more. */
  #addPick(kind: PickEntry["kind"], rect: Rectangle, appName: string): PickEntry | null {
    if (this.#picks.length >= QUICK_CHAT_LIMITS.picks) return null;
    const pick: PickEntry = {
      id: `pick-${this.#nextPick}`,
      kind,
      rect,
      marked: true,
      iconUrl: null,
      context: {
        appName: cut(appName, QUICK_CHAT_LIMITS.appName) ?? this.#options.screenName(),
        windowTitle: null,
        pageTitle: null,
        pageUrl: null,
        selectedText: null,
      },
      picture: null,
      done: Deferred.makeUnsafe<void, ScreenPickerFailed>(),
    };
    this.#nextPick += 1;
    this.#picks.push(pick);
    this.#pickError = null;
    return pick;
  }

  #finish(
    pick: PickEntry,
    window: PickWindow | null,
    description: Effect.Effect<PickDescription>,
    picture: Effect.Effect<PickPicture, ScreenPickerFailed>,
  ): void {
    const known = window ? this.#icons.get(iconKey(window)) : undefined;
    if (known) pick.iconUrl = known;
    const icon = window && known === undefined ? this.#readIcon(window) : Effect.succeed(known ?? null);
    Effect.runFork(
      Effect.all(
        [
          Effect.map(description, (found) => {
            Object.assign(pick.context, limitedDescription(found));
            this.#changed(pick);
          }),
          Effect.map(icon, (url) => {
            if (pick.iconUrl === url) return;
            pick.iconUrl = url;
            this.#changed(pick);
          }),
          Effect.map(picture, (made) => {
            pick.picture = made;
          }),
        ],
        { concurrency: "unbounded", discard: true },
      ).pipe(
        Effect.andThen(
          Effect.sync(() => {
            Deferred.doneUnsafe(pick.done, Effect.void);
            this.#changed(pick);
          }),
        ),
        Effect.catch(() => Effect.sync(() => this.#picks.includes(pick) && this.#drop(pick, "failed"))),
      ),
    );
    if (this.#picks.length >= QUICK_CHAT_LIMITS.picks) {
      this.#pickError = "limit";
      this.stop();
      return;
    }
    this.#publishViews();
    this.#notify();
  }

  #changed(pick: PickEntry): void {
    if (this.#picks.includes(pick)) this.#notify();
  }

  #drop(pick: PickEntry, error: QuickChatPickError | null): void {
    this.#picks = this.#picks.filter((entry) => entry !== pick);
    this.#pickError = error;
    Deferred.doneUnsafe(pick.done, Effect.fail(pictureFailed()));
    this.#publishViews();
    this.#notify();
  }

  #readIcon(window: PickWindow): Effect.Effect<string | null> {
    return Effect.tryPromise(() => this.#options.appIcon(window)).pipe(
      Effect.catch(() => Effect.succeed(null)),
      Effect.map((url) => (url && url.length <= QUICK_CHAT_LIMITS.iconUrl ? url : null)),
      Effect.tap((url) => Effect.sync(() => this.#icons.set(iconKey(window), url))),
    );
  }

  #scaleFactorAt(point: PickPoint): number {
    return this.#options.screen.getAllDisplays().find(({ bounds }) => rectContains(bounds, point))?.scaleFactor ?? 1;
  }

  /**
   * Reads the screen under the bar and the outlines. The bar keeps the focus: a hidden bar would lose it,
   * and close. The page of the overlay draws nothing from the end of a drag to the answer of `input`.
   */
  #withoutOwnWindows<A, E>(overlay: Overlay, rect: Rectangle, read: Effect.Effect<A, E>): Effect.Effect<A, E> {
    const covering = this.#host.aboveWindows().filter(({ window, rects }) => {
      if (window.isDestroyed() || !window.isVisible()) return false;
      return (rects ?? [window.getBounds()]).some((part) => rectIntersection(widened(part), rect) !== null);
    });
    // The page has taken its outlines away, but the display can still show them. A capture of the page
    // comes only after a frame without them was made.
    const drawn = Effect.tryPromise(() =>
      overlay.window.webContents.capturePage({ x: 0, y: 0, width: 1, height: 1 }),
    ).pipe(Effect.timeout(DRAWN_TIMEOUT_MS), Effect.ignore);
    const x11 = this.#options.platform === "linux";
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        for (const { window, setConcealed } of covering) {
          // Electron has no opacity on Linux. A window with an empty shape shows nothing there.
          if (!x11) window.setOpacity(0);
          else if (setConcealed) setConcealed(true);
          else window.setShape([]);
        }
      }),
      () => drawn.pipe(Effect.andThen(Effect.sleep(CONCEAL_SETTLE_MS)), Effect.andThen(read)),
      () =>
        Effect.sync(() => {
          for (const { window, rects, setConcealed } of covering) {
            if (window.isDestroyed()) continue;
            if (x11 && setConcealed) {
              setConcealed(false);
              continue;
            }
            if (!x11) {
              window.setOpacity(1);
              continue;
            }
            const { x, y, width, height } = window.getBounds();
            window.setShape(
              rects?.map((part) => ({ ...part, x: part.x - x, y: part.y - y })) ?? [{ x: 0, y: 0, width, height }],
            );
          }
        }),
    );
  }

  // Overlays

  #liveOverlays(): Overlay[] {
    return this.#overlays.filter(({ window }) => !window.isDestroyed());
  }

  #viewFor({ window }: Overlay): ScreenPickerView {
    const bounds = window.getBounds();
    const local = (rect: Rectangle) => ({
      x: rect.x - bounds.x,
      y: rect.y - bounds.y,
      width: rect.width,
      height: rect.height,
    });
    const hover = this.#picking && this.#hover && rectIntersection(this.#hover.rect, bounds) ? this.#hover : null;
    return {
      hover: hover && {
        rect: local(hover.rect),
        label: cut(hover.window.appName, QUICK_CHAT_LIMITS.appName) ?? "",
      },
      picks: this.#picks
        .filter(({ marked, rect }) => marked && rectIntersection(rect, bounds))
        .map(({ id, rect }) => ({ id, rect: local(rect) })),
      color: this.#color,
    };
  }

  #publishViews(): void {
    for (const overlay of this.#liveOverlays()) {
      const view = this.#viewFor(overlay);
      if (isDeepStrictEqual(overlay.view, view)) continue;
      if (sendToRenderer(overlay.window, IPC_ENDPOINTS.screenPicker.view, view)) overlay.view = view;
    }
  }

  readonly #onDisplaysChanged = () => {
    if (!this.#picking) return;
    this.#refresh();
    Effect.runFork(this.#reconcileOverlays());
  };

  /** One overlay for each display, because macOS draws a window on one display only. */
  #reconcileOverlays(): Effect.Effect<void> {
    return this.#reconciliation.withPermit(
      Effect.suspend(() => {
        if (!this.#picking) return Effect.void;
        const displays = this.#options.screen.getAllDisplays();
        this.#overlays = this.#liveOverlays();
        for (const overlay of this.#overlays) {
          if (!displays.some(({ id }) => id === overlay.displayId)) this.#closeOverlay(overlay);
        }
        return Effect.forEach(displays, (display) => this.#showOverlay(display), {
          concurrency: "unbounded",
          discard: true,
        });
      }),
    );
  }

  #showOverlay(display: Display): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      let overlay = this.#overlays.find((entry) => entry.displayId === display.id);
      if (!overlay) {
        const opened = this.#openOverlay(display);
        yield* Effect.tryPromise(() => this.#options.loadWindow(opened.window));
        opened.loaded = true;
        overlay = opened;
      }
      const { window } = overlay;
      if (!this.#picking || !overlay.loaded || window.isDestroyed()) return;
      if (!isDeepStrictEqual(window.getBounds(), display.bounds)) window.setBounds(display.bounds, false);
      if (!window.isVisible()) {
        window.showInactive();
        // An X11 window manager reads the desktop of a window when it maps it: before, the setting is lost.
        if (this.#options.platform === "linux") window.setVisibleOnAllWorkspaces(true);
      }
      this.#raiseAboveWindows();
      this.#publishViews();
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.error("Unable to load the screen picker:", toLogValue(error));
          this.#destroyOverlays();
          this.stop();
        }),
      ),
    );
  }

  #openOverlay(display: Display): Overlay {
    const window = this.#options.createWindow(display.bounds);
    const overlay: Overlay = {
      window,
      rendererId: window.webContents.id,
      displayId: display.id,
      loaded: false,
      view: null,
    };
    this.#overlays.push(overlay);
    window.on("closed", () => {
      this.#overlays = this.#overlays.filter((entry) => entry !== overlay);
    });
    // The page is gone, but its clear window would still take each click on the display.
    window.webContents.on("render-process-gone", () => {
      this.stop();
      this.#closeOverlay(overlay);
    });
    return overlay;
  }

  /**
   * The bar stays above the overlays. On macOS `moveTop` alone leaves a transparent panel where it is, so
   * the bar also gets the level above the one of the overlays, and keeps it.
   */
  #raiseAboveWindows(): void {
    for (const { window } of this.#host.aboveWindows()) {
      if (window.isDestroyed() || !window.isVisible()) continue;
      if (this.#options.platform === "darwin") window.setAlwaysOnTop(true, "status", 1);
      window.moveTop();
    }
  }

  #closeOverlay(overlay: Overlay): void {
    this.#overlays = this.#overlays.filter((entry) => entry !== overlay);
    if (!overlay.window.isDestroyed()) overlay.window.destroy();
  }

  #destroyOverlays(): void {
    for (const overlay of this.#overlays) this.#closeOverlay(overlay);
  }

  #scheduleIdleDestroy(): void {
    this.#cancelIdleDestroy();
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = null;
      if (!this.#picking) this.#destroyOverlays();
    }, IDLE_DESTROY_MS);
  }

  #cancelIdleDestroy(): void {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
  }
}

/** The page of one overlay sends its input. No other page of the app can, not even the main renderer. */
export function requireScreenPickerSender(actualId: number, overlayIds: ReadonlySet<number>): void {
  if (!overlayIds.has(actualId)) throw new Error("Rejected screen picker IPC request outside its overlay windows.");
}

function publicPick(pick: PickEntry): QuickChatPick {
  const { windowTitle, pageTitle, pageUrl, selectedText, appName } = pick.context;
  return {
    id: pick.id,
    kind: pick.kind,
    appName,
    title: pageTitle ?? windowTitle,
    iconUrl: pick.iconUrl,
    previewUrl: pick.picture?.previewUrl ?? null,
    pending: !Deferred.isDoneUnsafe(pick.done),
    includes: {
      windowTitle: windowTitle !== null,
      page: pageTitle !== null || pageUrl !== null,
      selectedText: selectedText !== null,
    },
  };
}

function canReadItems(finder: NativeTargetFinder): boolean {
  try {
    return finder.canReadItems();
  } catch (error) {
    // Windows still work without items.
    logger.warn("Unable to read the Accessibility permission:", toLogValue(error));
    return false;
  }
}

function limitedDescription(found: PickDescription): Omit<ScreenPickContext, "appName"> {
  return {
    windowTitle: cut(found.windowTitle, QUICK_CHAT_LIMITS.windowTitle),
    pageTitle: cut(found.pageTitle, QUICK_CHAT_LIMITS.pageTitle),
    pageUrl: publicUrl(found.pageUrl),
    selectedText: cut(found.selectedText, QUICK_CHAT_LIMITS.selectedText),
  };
}

/** Trims and shortens. Null when nothing is left. */
function cut(text: string | null, limit: number): string | null {
  const trimmed = text?.trim();
  // A cut can split an emoji in two. Its first half goes too.
  return trimmed ? trimmed.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "") : null;
}

/** Only a web address says something to the agent. A local path says something about the user. */
function publicUrl(address: string | null): string | null {
  if (!address || !URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.username = "";
  url.password = "";
  return url.href.length <= QUICK_CHAT_LIMITS.pageUrl ? url.href : url.origin;
}

function nativeWindowId(window: BrowserWindow): number {
  return window.isDestroyed() ? -1 : Number(window.getMediaSourceId().split(":")[1]);
}

/** Two apps can have one name, and two windows of one app have one icon. */
function iconKey(window: PickWindow): string {
  return `${window.pid} ${window.appName}`;
}

function area(rect: Rectangle): number {
  return rect.width * rect.height;
}

function widened(rect: Rectangle): Rectangle {
  return {
    x: rect.x - ABOVE_WINDOW_MARGIN,
    y: rect.y - ABOVE_WINDOW_MARGIN,
    width: rect.width + 2 * ABOVE_WINDOW_MARGIN,
    height: rect.height + 2 * ABOVE_WINDOW_MARGIN,
  };
}

function rounded(rect: Rectangle): Rectangle {
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  return { x, y, width: Math.round(rect.x + rect.width) - x, height: Math.round(rect.y + rect.height) - y };
}
