// The pointer of an overlay: a move, a click that picks an item, and a drag that picks a region.

import type { ScreenPickerInput, ScreenPickerRect } from "@pokebots/contracts/ipc";

/** A pointer that moves less than this between press and release is a click. */
const DRAG_START_DISTANCE = 4;
/** A smaller drag is a click of an unsteady hand. */
const MIN_REGION_SIZE = 8;
const LEFT_BUTTON = 0;

interface PointerHandlers {
  send: (input: ScreenPickerInput) => void;
  /** The rectangle of the drag, or null when no drag runs. */
  onDrag: (rect: ScreenPickerRect | null) => void;
  onRegion: (rect: ScreenPickerRect) => void;
}

/** Listens on the window, which has nothing else on it. Returns the cleanup. */
export function followPointer({ send, onDrag, onRegion }: PointerHandlers): () => void {
  let press: { x: number; y: number } | null = null;
  let dragging = false;
  let frame: number | null = null;

  const reset = () => {
    press = null;
    if (dragging) onDrag(null);
    dragging = false;
  };
  const dropFrame = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  const down = (event: PointerEvent) => {
    event.preventDefault();
    if (event.button !== LEFT_BUTTON) {
      reset();
      send({ type: "cancel" });
      return;
    }
    press = { x: event.clientX, y: event.clientY };
    document.documentElement.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    const point = { x: event.clientX, y: event.clientY };
    if (press) {
      dragging ||= Math.hypot(point.x - press.x, point.y - press.y) >= DRAG_START_DISTANCE;
      if (dragging) onDrag(rectBetween(press, point));
      return;
    }
    // Main gets one point for each frame: the newest.
    dropFrame();
    frame = requestAnimationFrame(() => {
      frame = null;
      send({ type: "move", ...point });
    });
  };
  const up = (event: PointerEvent) => {
    if (!press || event.button !== LEFT_BUTTON) return;
    const start = press;
    const rect = dragging ? rectBetween(start, { x: event.clientX, y: event.clientY }) : null;
    reset();
    dropFrame();
    if (rect && rect.width >= MIN_REGION_SIZE && rect.height >= MIN_REGION_SIZE) onRegion(rect);
    else send({ type: "pick", ...start });
  };
  const leave = () => {
    dropFrame();
    if (!press) send({ type: "leave" });
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape") send({ type: "cancel" });
  };
  const menu = (event: MouseEvent) => event.preventDefault();
  // Esc hides the window in the middle of a drag, and the release then never comes.
  const hidden = () => {
    if (document.hidden) reset();
  };

  const page = document.documentElement;
  page.addEventListener("pointerdown", down);
  page.addEventListener("pointermove", move);
  page.addEventListener("pointerup", up);
  page.addEventListener("pointercancel", reset);
  page.addEventListener("pointerleave", leave);
  page.addEventListener("contextmenu", menu);
  window.addEventListener("keydown", key);
  document.addEventListener("visibilitychange", hidden);
  return () => {
    dropFrame();
    page.removeEventListener("pointerdown", down);
    page.removeEventListener("pointermove", move);
    page.removeEventListener("pointerup", up);
    page.removeEventListener("pointercancel", reset);
    page.removeEventListener("pointerleave", leave);
    page.removeEventListener("contextmenu", menu);
    window.removeEventListener("keydown", key);
    document.removeEventListener("visibilitychange", hidden);
  };
}

/** Inside the overlay: a captured pointer can leave it. */
function rectBetween(from: { x: number; y: number }, to: { x: number; y: number }): ScreenPickerRect {
  const right = Math.min(window.innerWidth, Math.max(from.x, to.x));
  const bottom = Math.min(window.innerHeight, Math.max(from.y, to.y));
  const x = Math.max(0, Math.min(from.x, to.x));
  const y = Math.max(0, Math.min(from.y, to.y));
  return { x, y, width: right - x, height: bottom - y };
}
