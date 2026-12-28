interface Reveal {
  start: (done: () => void) => void;
  skip: () => void;
}

/**
 * Bounds the native animated nodes of streamed text. Each word is readable when it arrives, so a word
 * never waits for its fade: when too many words fade, the oldest one ends its fade at once.
 */
export function createStreamRevealPool(limit = 4) {
  const active = new Set<Reveal>();
  return {
    add(item: Reveal) {
      const oldest = active.size >= limit ? active.values().next().value : undefined;
      if (oldest) {
        active.delete(oldest);
        oldest.skip();
      }
      active.add(item);
      item.start(() => active.delete(item));
      return () => {
        active.delete(item);
      };
    },
    clear() {
      for (const item of active) item.skip();
      active.clear();
    },
  };
}

/** Completed text is a single prefix; only a bounded suffix needs React reveal nodes. */
export function streamRevealWindow(body: string, baseline: string, enabled: boolean, limit = 14) {
  if (!enabled || !body.startsWith(baseline)) return { prefix: body, words: [] };
  const words = Array.from(body.slice(baseline.length).matchAll(/\s*\S+\s*|\s+/gu), (match) => ({
    start: baseline.length + match.index,
    end: baseline.length + match.index + match[0].length,
    text: match[0],
  })).slice(-limit);
  return { prefix: body.slice(0, words[0]?.start ?? body.length), words };
}
