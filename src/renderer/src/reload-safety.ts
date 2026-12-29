/**
 * A signed UI update reloads the window (`src/main/renderer-bundles.ts`). The reload keeps what is
 * in storage, such as the composer text and the open chat. It loses what is only in this page.
 * `window.pokebotsReload.blockers()` names what the reload would lose now; main reloads only when
 * the list is empty. That the function exists also tells main that this UI started.
 */
import { onCleanup } from "solid-js";
import { readChatWindowTarget } from "./features/window/chat-window";

declare global {
  interface Window {
    pokebotsReload?: { blockers: () => string[] };
  }
}

const TYPING_QUIET_MS = 30_000;
/** An open dialog, or a toast with an action such as Undo. */
const OPEN_DIALOG = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-sonner-toast] [data-button]';
/** These inputs keep no text: their value is saved when they change. */
const NO_TEXT_INPUTS = new Set(["button", "checkbox", "color", "file", "radio", "range", "submit"]);

const holds = new Map<symbol, { name: string; holds: () => boolean }>();
const edited = new Set<HTMLElement>();
let lastInputAt = Number.NEGATIVE_INFINITY;

/** Names a state that a reload would lose, while `blocks` answers true. Ends with the owner. */
export function useReloadBlocker(name: string, blocks: () => boolean): void {
  const key = Symbol(name);
  holds.set(key, { name, holds: blocks });
  onCleanup(() => holds.delete(key));
}

/** True when a text field that the user wrote in still has text that no storage keeps. */
function hasUnsavedText(): boolean {
  // The main window saves the text of its message box. A chat window saves no drafts.
  const keptBox = readChatWindowTarget(window.location.search) ? null : ".composer[data-draft-kept]";
  for (const element of edited) {
    if (!element.isConnected) {
      edited.delete(element);
      continue;
    }
    if (keptBox && element.closest(keptBox)) continue;
    if (element instanceof HTMLInputElement && NO_TEXT_INPUTS.has(element.type)) continue;
    const text =
      element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
        ? element.value
        : (element.textContent ?? "");
    if (text.trim()) return true;
  }
  return false;
}

function blockers(): string[] {
  const names = new Set<string>();
  if (performance.now() - lastInputAt < TYPING_QUIET_MS) names.add("typing");
  if ([...document.querySelectorAll(OPEN_DIALOG)].some((element) => element.checkVisibility())) names.add("dialog");
  if (hasUnsavedText()) names.add("unsaved-text");
  for (const hold of holds.values()) if (hold.holds()) names.add(hold.name);
  return [...names];
}

/** Call once, after the app rendered. `states` are blockers that live outside the component tree. */
export function startReloadSafety(states: Record<string, () => boolean>): void {
  for (const [name, blocks] of Object.entries(states)) holds.set(Symbol(name), { name, holds: blocks });
  for (const type of ["keydown", "input", "paste", "drop", "compositionupdate"]) {
    window.addEventListener(
      type,
      (event) => {
        lastInputAt = performance.now();
        if (type === "input" && event.target instanceof HTMLElement) edited.add(event.target);
      },
      { capture: true, passive: true },
    );
  }
  window.pokebotsReload = { blockers };
}
