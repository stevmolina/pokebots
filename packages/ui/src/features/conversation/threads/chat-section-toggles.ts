import { createSignal } from "solid-js";

/** Keep the list open or closed across pane changes. */
const [open, setOpen] = createSignal(true);
export function chatSectionOpen(): boolean {
  return open();
}
export function toggleChatSection(): void {
  setOpen((value) => !value);
}
