import { isSidebarBuiltInSection } from "@pokebots/ui/features/sidebar/sidebar-top-order";
import { createSignal } from "solid-js";
import { z } from "zod";

const ordersSchema = z.record(z.string(), z.array(z.string()));

/** The view that shows the chats of all machines. Every other view is one server, by its id. */
export const ALL_MACHINES_VIEW = "all";

/**
 * Where this device shows "No folder", Recent and Settled among the folders, for each view. A server that
 * the user did not arrange follows the "All machines" view.
 */
export function createSidebarTopOrders(storageKey: string) {
  let initial: Record<string, string[]> = {};
  try {
    initial = ordersSchema.parse(JSON.parse(window.localStorage.getItem(storageKey) ?? "{}"));
  } catch {
    // Without a readable order, the sections show in their first order.
  }
  const [orders, setOrders] = createSignal<Record<string, string[]>>(initial);
  return {
    topOrder(view: string): readonly string[] {
      const own = orders()[view];
      if (own) return own;
      // A folder id of the view of all machines names its server: `machine:<server>:<id>`.
      const prefix = `machine:${view}:`;
      return (orders()[ALL_MACHINES_VIEW] ?? []).flatMap((id) =>
        isSidebarBuiltInSection(id) ? id : id.startsWith(prefix) ? id.slice(prefix.length) : [],
      );
    },
    saveTopOrder(view: string, order: readonly string[]): void {
      const next = { ...orders(), [view]: [...order] };
      setOrders(next);
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Without storage, the order lasts until the window closes.
      }
    },
  };
}
