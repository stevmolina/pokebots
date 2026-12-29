import type { StatusWidgetBridge, StatusWidgetProps } from "./model/status-widget-state";

/** Android and the web client have no iPhone widget extension. */
export function statusWidget(_empty: StatusWidgetProps): StatusWidgetBridge | null {
  return null;
}

/** Android and the web client keep no widget copy. */
export function clearStatusWidget(): void {}
