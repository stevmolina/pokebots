import { createEffect, createSignal, onCleanup, untrack } from "solid-js";

/** How long a chat waits after a turn ends before it shows text that is still marked "streaming". */
const STALE_STREAM_MS = 3_000;

/**
 * Whether a turn can still write its text: the turn that runs now, or one that just ended. A chat can
 * keep a message "streaming" after its turn ends, as when a joined server misses a refresh (#5847).
 * A joined server sends the final copy after the turn ends, so the final copy usually comes first.
 * Each ended turn waits on its own timer, so a next turn that starts at once does not end the wait
 * early. Text with no turn can wait while any turn runs or ends.
 */
export function createTurnWriting(
  activeTurnId: () => string | null | undefined,
): (turnId: string | undefined) => boolean {
  const [endingTurnIds, setEndingTurnIds] = createSignal<ReadonlySet<string>>(new Set<string>());
  const endingTimers = new Set<ReturnType<typeof setTimeout>>();
  let lastTurnId = untrack(activeTurnId) ?? undefined;
  createEffect(activeTurnId, (turnId) => {
    const ended = lastTurnId;
    lastTurnId = turnId ?? undefined;
    if (!ended || ended === turnId) return;
    setEndingTurnIds((ids) => new Set(ids).add(ended));
    const timer = setTimeout(() => {
      endingTimers.delete(timer);
      setEndingTurnIds((ids) => new Set([...ids].filter((id) => id !== ended)));
    }, STALE_STREAM_MS);
    endingTimers.add(timer);
  });
  onCleanup(() => {
    for (const timer of endingTimers) clearTimeout(timer);
  });
  return (turnId) =>
    turnId === undefined
      ? Boolean(activeTurnId()) || endingTurnIds().size > 0
      : turnId === activeTurnId() || endingTurnIds().has(turnId);
}
