// What Quick Chat needs from the screen picker. The picker owns its overlays, the pictures and the
// text of the picks; Quick Chat shows the picks as chips and tells the picker when to run.

import type {
  AgentDockAgent,
  QuickChatPick,
  QuickChatPickError,
  ScreenPickerPermissions,
  ScreenPickerSupport,
} from "@pokebots/contracts/ipc";

export interface ScreenPickerPort {
  readonly support: ScreenPickerSupport;
  readonly picking: boolean;
  /** Oldest first. A pick stays until the user removes it or a message takes it. */
  readonly picks: readonly QuickChatPick[];
  readonly pickError: QuickChatPickError | null;
  /** Read from the system at each call, and never a prompt. */
  permissions: () => ScreenPickerPermissions;
  /** Null: the accent of the app marks the item under the pointer. */
  start: (color: AgentDockAgent["avatarColor"]) => void;
  stop: () => void;
  remove: (pickId: string) => void;
  /** Opens the system pane where the user gives the permission. */
  openPermission: (permission: keyof ScreenPickerPermissions) => void;
  /** Called after each change of the fields above. */
  onChange: (listener: () => void) => () => void;
}
