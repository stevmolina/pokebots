import { createContext, useContext } from "react";

/**
 * The calm look (the Grok-style design) is the only look of the app since 2026-11-24. Home draws its rows
 * in the calm look and says so through this context. Rows outside home, where it is false, keep their
 * own look.
 */
export const CalmRowsContext = createContext(false);

/** Whether a home row draws the calm look. */
export function useCalmRows(): boolean {
  return useContext(CalmRowsContext);
}

/**
 * The fill of an agent's message bubble, from the chat down to its bubbles. Null outside a chat view,
 * where the bubble keeps its theme fill.
 */
export const CalmBubbleContext = createContext<string | null>(null);
