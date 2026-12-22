import type { ManagedRuntimeId } from "@pokebots/contracts/ipc";
import { isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { PreferenceStore } from "./preference-file";

/** Since when the automatic update of a CLI fails, and the version that is still installed. */
interface AutomaticUpdateFailure {
  since: number;
  installed: string | null;
}

export type AutomaticUpdateFailures = Partial<Record<string, AutomaticUpdateFailure>>;

/** Kept in a file: Pokebots restarts often, and each restart would start the day again. */
export type AutomaticUpdateFailureStore = PreferenceStore<{ failures: AutomaticUpdateFailures }>;

export function createAutomaticUpdateFailureStore(path: string): AutomaticUpdateFailureStore {
  return new PreferenceStore<{ failures: AutomaticUpdateFailures }>({
    path,
    defaultValue: { failures: {} },
    decode: (parsed) => {
      if (!isDynamicRecord(parsed) || parsed.version !== 1 || !isDynamicRecord(parsed.failures)) return null;
      const failures: AutomaticUpdateFailures = {};
      for (const [runtime, failure] of Object.entries(parsed.failures)) {
        if (!isDynamicRecord(failure) || !isNumber(failure.since)) continue;
        failures[runtime] = {
          since: failure.since,
          installed: isString(failure.installed) ? failure.installed : null,
        };
      }
      return { failures };
    },
  });
}

/**
 * Records a failure in `failures`, and answers when the failures of `runtime` began. Another installed
 * version than the recorded one means that an update worked since, from here or from another copy of
 * the app, so the failures begin now.
 */
export function recordAutomaticUpdateFailure(
  failures: AutomaticUpdateFailures,
  runtime: ManagedRuntimeId,
  installed: string | null,
  now: number,
): { since: number; changed: boolean } {
  const failure = failures[runtime];
  if (failure && failure.installed === installed) return { since: failure.since, changed: false };
  failures[runtime] = { since: now, installed };
  return { since: now, changed: true };
}
