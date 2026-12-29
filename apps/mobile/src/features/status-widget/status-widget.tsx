import type { StatusWidgetBridge, StatusWidgetProps } from "./model/status-widget-state";

/** Android and the web client have no iPhone widget extension. */
export const statusWidget: (empty: StatusWidgetProps) => StatusWidgetBridge | null = () => null;

/** Android and the web client keep no widget copy. */
export function clearStatusWidget(): void {}
