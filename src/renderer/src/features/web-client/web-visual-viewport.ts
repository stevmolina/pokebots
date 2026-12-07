/**
 * Keeps the web app on the part of the screen that the user sees.
 *
 * iOS and iPadOS do not resize the page when the keyboard opens: the keyboard covers the bottom of
 * the page, and Safari moves the page to show the focused field. The viewport units also do not
 * always reach the bottom edge, so a page sized with `100dvh` can stop above the home indicator.
 * The visual viewport is the part that shows. The app follows it:
 * - The inline `top` and `height` of the app root place it over the visual viewport.
 * - `data-web-keyboard-open` says that a keyboard covers the bottom, so the stylesheet removes the
 *   room for the home indicator, which the keyboard covers.
 *
 * Safari sends `resize` and `scroll` many times while the keyboard opens and while the user types or
 * pans. The code writes only the values that changed, and it writes `top` and `height`, not custom
 * properties. A custom property on the root inherits, so each new value restyled every element of
 * the app (about 70 ms on an iPad layout); a new `height` restyles only the root.
 *
 * Dialogs, sheets and menus are not in the app root: their portals are children of `body`, and a
 * fixed overlay covers the layout viewport, so the keyboard covered the bottom of a sheet. Each
 * portal root gets the visible area as custom properties (see `OVERLAY_*` below), and the stylesheet
 * places the overlays with them. These properties inherit only into that portal, a few hundred
 * elements at most, never into the app, so a write per frame stays cheap. A portal that opens
 * later gets the values when it is added, before its first paint.
 *
 * While the user zooms with two fingers, the app does not follow, so the zoom works as usual.
 */

const WEB_KEYBOARD_OPEN_ATTRIBUTE = "data-web-keyboard-open";
/** The top of the visible area, from the top of the layout viewport. */
const OVERLAY_TOP = "--web-viewport-top";
/** The height of the visible area. */
const OVERLAY_HEIGHT = "--web-viewport-height";
/** The part of the layout viewport under the visible area: the keyboard. */
const OVERLAY_BOTTOM = "--web-viewport-bottom";
/** The room a sheet keeps for the home indicator. The keyboard covers the indicator. */
const SHEET_BOTTOM = "--web-phone-sheet-bottom";

/** A visual viewport this much shorter than the layout viewport has a keyboard under it. */
const KEYBOARD_MIN_HEIGHT = 120;
/** Zoom levels this close to 1 are not a pinch zoom. */
const SCALE_TOLERANCE = 0.01;

interface OverlayArea {
  top: string;
  height: string;
  bottom: string;
  keyboardOpen: boolean;
}

function writeOverlayArea(target: HTMLElement, area: OverlayArea | null) {
  const style = target.style;
  if (!area) {
    style.removeProperty(OVERLAY_TOP);
    style.removeProperty(OVERLAY_HEIGHT);
    style.removeProperty(OVERLAY_BOTTOM);
    style.removeProperty(SHEET_BOTTOM);
    return;
  }
  style.setProperty(OVERLAY_TOP, area.top);
  style.setProperty(OVERLAY_HEIGHT, area.height);
  style.setProperty(OVERLAY_BOTTOM, area.bottom);
  if (area.keyboardOpen) style.setProperty(SHEET_BOTTOM, "0px");
  else style.removeProperty(SHEET_BOTTOM);
}

export function trackVisualViewport(element: HTMLElement): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  let frame = 0;
  let height = "";
  let top = "";
  let bottom = "";
  let keyboardOpen = false;

  /** The children of `body` that hold portals: every child except the one that holds the app. */
  function overlayRoots(): HTMLElement[] {
    const roots: HTMLElement[] = [];
    for (const child of document.body.children) {
      if (child instanceof HTMLElement && !child.contains(element)) roots.push(child);
    }
    return roots;
  }

  function overlayArea(): OverlayArea | null {
    return height ? { top, height, bottom, keyboardOpen } : null;
  }

  function write(nextHeight: string, nextTop: string, nextBottom: string, nextKeyboardOpen: boolean) {
    const overlayChanged = nextHeight !== height || nextTop !== top || nextBottom !== bottom;
    const keyboardChanged = nextKeyboardOpen !== keyboardOpen;
    if (nextHeight !== height) {
      height = nextHeight;
      element.style.height = height;
    }
    if (nextTop !== top) {
      top = nextTop;
      element.style.top = top;
    }
    bottom = nextBottom;
    if (keyboardChanged) {
      keyboardOpen = nextKeyboardOpen;
      element.toggleAttribute(WEB_KEYBOARD_OPEN_ATTRIBUTE, keyboardOpen);
    }
    if (!overlayChanged && !keyboardChanged) return;
    const area = overlayArea();
    for (const root of overlayRoots()) writeOverlayArea(root, area);
  }

  /** The stylesheet places the app over the layout viewport again. */
  function clear() {
    write("", "", "", false);
  }

  function apply() {
    frame = 0;
    if (!viewport || Math.abs(viewport.scale - 1) > SCALE_TOLERANCE) {
      clear();
      return;
    }
    const layoutHeight = document.documentElement.clientHeight;
    const covered = Math.max(0, layoutHeight - viewport.offsetTop - viewport.height);
    write(
      `${viewport.height}px`,
      `${viewport.offsetTop}px`,
      `${covered}px`,
      layoutHeight - viewport.height > KEYBOARD_MIN_HEIGHT,
    );
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(apply);
  }

  // A dialog that opens while the keyboard is up gets the visible area before its first paint.
  const portals = new MutationObserver((records) => {
    const area = overlayArea();
    if (!area) return;
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof HTMLElement && !node.contains(element)) writeOverlayArea(node, area);
      }
    }
  });

  viewport.addEventListener("resize", schedule);
  viewport.addEventListener("scroll", schedule);
  portals.observe(document.body, { childList: true });
  apply();
  return () => {
    if (frame) cancelAnimationFrame(frame);
    viewport.removeEventListener("resize", schedule);
    viewport.removeEventListener("scroll", schedule);
    portals.disconnect();
    clear();
  };
}
