import { requireOptionalNativeModule } from "expo";
import { clearedStatusWidget } from "./model/status-widget-copy";
import type { StatusWidgetBridge, StatusWidgetProps } from "./model/status-widget-state";

/**
 * `expo-widgets` requires its native module when it loads. A build without the widget extension,
 * such as a personal install, opens without widgets.
 */
export function statusWidget(empty: StatusWidgetProps): StatusWidgetBridge | null {
  if (!requireOptionalNativeModule("ExpoWidgets")) return null;
  try {
    const widgets: typeof import("./status-widget-widgets.ios") = require("./status-widget-widgets.ios");
    return widgets.statusWidgetBridge(empty);
  } catch {
    return null;
  }
}

/** Drops the widget copy. Sign-out, an expired session, and a start with no session call this. */
export function clearStatusWidget(): void {
  const empty = clearedStatusWidget();
  statusWidget(empty)?.clear(empty);
}
