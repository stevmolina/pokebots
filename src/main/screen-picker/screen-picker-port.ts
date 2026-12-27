// What Quick Chat needs from the screen picker. The picker owns its overlays, the pictures and the
// text of the picks; Quick Chat shows the picks as chips and tells the picker when to run.

import type {
  AgentDockAgent,
  QuickChatPick,
  QuickChatPickError,
  ScreenPickerPermissions,
  ScreenPickerSupport,
} from "@pokebots/contracts/ipc";
import type { ScreenPickerHost } from "./screen-picker-controller";

export interface ScreenPickerPort {
  readonly support: ScreenPickerSupport;
  readonly picking: boolean;
  /** Oldest first. A pick stays until the user removes it or a message takes it. */
  readonly picks: readonly QuickChatPick[];
  readonly pickError: QuickChatPickError | null;
  /** Read from the system at each call, and never a prompt. */
  permissions: () => ScreenPickerPermissions;
  /** Sets the window that stays above the overlays, and that hears of a dismissal. */
  connect: (host: ScreenPickerHost) => void;
  /**
   * Null: the accent of the app marks the item under the pointer. While the picker runs, it only changes
   * the color. Without the permission for a picture, it sets `pickError` and does not start.
   */
  start: (color: AgentDockAgent["avatarColor"]) => void;
  stop: () => void;
  remove: (pickId: string) => void;
  /** Forgets a `pickError`, such as a missing permission, when the bar closes. */
  clearError: () => void;
  /** Opens the system pane where the user gives the permission. */
  openPermission: (permission: keyof ScreenPickerPermissions) => void;
  /** Called after each change of the fields above. */
  onChange: (listener: () => void) => () => void;
}
