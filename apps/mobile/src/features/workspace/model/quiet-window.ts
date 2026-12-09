// This file imports no app module, so a script under `scripts/` can load it.
import type { RemoteRecoveryStatus } from "@pokebots/team-client";

/** How long a return to the app, or a drop from online, stays quiet before "Reconnecting". */
export const QUIET_RESUME_MS = 5_000;

/**
 * A drop from an online server starts the same quiet window as a return to the app.
 * The first status of that drop is `connecting`. A failed rebuild leaves that window.
 */
export function quietDropFromOnline(
  previousPhase: RemoteRecoveryStatus["phase"] | undefined,
  nextPhase: RemoteRecoveryStatus["phase"],
): boolean {
  return previousPhase === "online" && nextPhase === "connecting";
}
