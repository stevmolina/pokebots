import { supportLog } from "../support/model/support-log";

/**
 * Where the save of the preview keys stands. The codes are fixed text: a support log line never
 * holds a key, a server, a count or an error message.
 */
export type PreviewKeyState =
  | "waiting-secret"
  | "waiting-server-list"
  | "native-unavailable"
  | "saved"
  /** The app wrote the file itself, because the installed app has no preview module. */
  | "saved-without-module"
  | "saved-empty"
  | "failed"
  | "removed";

let last: PreviewKeyState | null = null;

/** Writes the state to the support log when it changes, so a report shows why the key file is missing. */
export function logPreviewKeys(state: PreviewKeyState): void {
  if (state === last) return;
  last = state;
  const level = state === "failed" || state === "native-unavailable" ? "warn" : "info";
  supportLog.add(level, "app", `Notifications: preview keys ${state}`);
}
