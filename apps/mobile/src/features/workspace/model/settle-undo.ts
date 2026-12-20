import { create } from "zustand";

/** How long the undo of a settle stays. */
const UNDO_MS = 6000;

interface SettleUndoOffer {
  /** `settled` or `restored`: what the user did. */
  action: "settled" | "restored";
  undo: () => void;
  /** Runs when the offer ends without an undo. */
  commit?: () => void;
}

/** The last settle or restore, which the user can undo. One at a time: the next one ends the one before. */
export const useSettleUndo = create<{ offer: SettleUndoOffer | null }>(() => ({ offer: null }));

let timer: ReturnType<typeof setTimeout> | null = null;

function take(): SettleUndoOffer | null {
  if (timer) clearTimeout(timer);
  timer = null;
  const { offer } = useSettleUndo.getState();
  if (offer) useSettleUndo.setState({ offer: null });
  return offer;
}

/** Ends the offer and keeps the change. */
export function dismissSettleUndo(): void {
  take()?.commit?.();
}

/** Takes the change back. */
export function undoSettle(): void {
  take()?.undo();
}

export function offerSettleUndo(offer: SettleUndoOffer): void {
  dismissSettleUndo();
  useSettleUndo.setState({ offer });
  timer = setTimeout(dismissSettleUndo, UNDO_MS);
}
