import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";

/** A running turn with no update from the provider for this long shows the wait notice. */
const PROVIDER_SILENT_AFTER_MS = 60_000;
/** With no network at all, a few seconds of silence are enough. */
const OFFLINE_SILENT_AFTER_MS = 5_000;

/**
 * How long a running turn has waited for its provider, for the notice above the message box. The
 * agent's own chat and each side thread use it, so both show the same notice.
 *
 * - `waiting`: the turn runs and waits for the provider, not for the user.
 * - `update`: changes when anything of the running turn arrives.
 * - `running`: an open tool step that the host reports; it is not silence.
 */
export function createProviderWait(input: {
  waiting: () => boolean;
  update: () => unknown;
  running?: () => boolean | undefined;
}) {
  const [lastUpdateAt, setLastUpdateAt] = createSignal(Date.now());
  createEffect(input.update, () => {
    setLastUpdateAt(Date.now());
  });
  const [clock, setClock] = createSignal(Date.now());
  createEffect(input.waiting, (waiting) => {
    if (!waiting) return;
    // A wait for the user's answer is not silence, so the count starts again after it.
    setLastUpdateAt(Date.now());
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  });
  const [online, setOnline] = createSignal(navigator.onLine);
  const updateOnline = () => setOnline(navigator.onLine);
  window.addEventListener("online", updateOnline);
  window.addEventListener("offline", updateOnline);
  onCleanup(() => {
    window.removeEventListener("online", updateOnline);
    window.removeEventListener("offline", updateOnline);
  });
  /** Whole minutes of silence, or null below one minute. */
  const silentMinutes = createMemo(() => {
    if (!input.waiting() || input.running?.()) return null;
    const minutes = Math.floor((clock() - lastUpdateAt()) / PROVIDER_SILENT_AFTER_MS);
    return minutes >= 1 ? minutes : null;
  });
  /**
   * `navigator.onLine` is false only when the computer has no network at all, so an offline reading
   * with a few seconds of silence shows at once. A local model can still reply with no network, and
   * its updates keep the notice away. A network with no internet still reads online, and shows as silence.
   */
  const offline = createMemo(() => input.waiting() && !online() && clock() - lastUpdateAt() >= OFFLINE_SILENT_AFTER_MS);
  return { silentMinutes, offline };
}
