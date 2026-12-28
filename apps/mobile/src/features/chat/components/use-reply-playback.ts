import { useEffect, useRef, useState } from "react";
import type { createReplyReveal } from "../model/reply-reveal";
import { REPLY_FLUSH_AFTER_MS, replyFlushes, replyWordDelay } from "../model/reply-reveal";

/** The clock of the reply haptics. The text does not wait for it: all received words show at once. */
export interface ReplyPlayback {
  /** How many words of each reply the haptics played. */
  progress: Map<string, number>;
  id: string;
  enabled: boolean;
  complete: boolean;
  onWord: (word: string, index: number) => void;
  /** The haptics of the remaining words of a complete reply became one knock. */
  onFlush: () => void;
  onComplete: () => void;
}

export function useReplyPlayback(plan: ReturnType<typeof createReplyReveal>, playback?: ReplyPlayback) {
  const [flushed, setFlushed] = useState(false);
  const callbacks = useRef(playback);
  const currentPlan = useRef(plan);
  useEffect(() => {
    callbacks.current = playback;
    currentPlan.current = plan;
  }, [playback, plan]);
  const enabled = playback?.enabled ?? false;
  const id = playback?.id;
  const progress = playback?.progress;
  useEffect(() => {
    if (enabled) return;
    if (id && progress) progress.set(id, plan.words.length);
  }, [enabled, id, progress, plan.words.length]);
  useEffect(() => {
    if (!enabled || !id || !progress) {
      return;
    }
    let position = progress.get(id) ?? 0;
    let played = false;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const tick = () => {
      const words = currentPlan.current.words;
      // The host already has the whole reply. Do not tap for a long time after its text shows.
      if (
        callbacks.current?.complete &&
        Date.now() - started >= REPLY_FLUSH_AFTER_MS &&
        replyFlushes(words, position)
      ) {
        position = words.length;
        progress.set(id, position);
        setFlushed(true);
        callbacks.current.onFlush();
        return;
      }
      const word = words[position];
      if (word === undefined) {
        if (callbacks.current?.complete) {
          if (played) callbacks.current.onComplete();
          return;
        }
        // Keep one clock while the provider streams. Incoming chunks must not
        // reset the next word and starve the haptics during rapid updates.
        timer = setTimeout(tick, 32);
        return;
      }
      position += 1;
      played = true;
      progress.set(id, position);
      callbacks.current?.onWord(word, position - 1);
      timer = setTimeout(tick, position < words.length ? replyWordDelay(word) : 180);
    };
    timer = setTimeout(tick, 32);
    return () => clearTimeout(timer);
  }, [enabled, id, progress]);
  return { flushed };
}
