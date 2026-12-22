import { Effect } from "effect";

/** The speed limit of an automatic download. */
export interface DownloadPaceLimits {
  /** The start of each probe, not measured: the bytes that waited in the buffers arrive in it. */
  settleMs: number;
  /** How long the rest of a probe measures the link. */
  measureMs: number;
  /** How long one measure lasts before the next probe. */
  probeEveryMs: number;
  /** The part of the measured speed that the download takes. */
  share: number;
  /** The lowest limit. It only keeps a download alive. */
  floorBytesPerSecond: number;
}

/**
 * THE RULE: an automatic download takes a quarter of the link, which it measures at full speed for
 * 1.5 s at the start and then once a minute, and never less than 8 KB/s. The limit follows a link
 * that gets faster or slower. A slow link gets a slow download, not a full one: the partial file
 * resumes after a restart. A fast link needs no other case: a quarter of 20 MB/s still finishes a
 * 450 MB CLI in 90 s.
 */
const AUTOMATIC_PACE: DownloadPaceLimits = {
  settleMs: 500,
  measureMs: 1_000,
  probeEveryMs: 60_000,
  share: 0.25,
  floorBytesPerSecond: 8 * 1024,
};
/** The longest one sleep, so a download that the user takes over goes to full speed at once. */
const PACE_STEP_MS = 250;

/**
 * Answers the wait after each chunk of one download. `limited` is read on each step: while it is
 * false, there is no wait.
 */
export function createDownloadPace(
  limited: () => boolean,
  limits: DownloadPaceLimits = AUTOMATIC_PACE,
): (bytes: number) => Effect.Effect<void> {
  /** When the running probe started, or `null` between probes. */
  let probeAt: number | null = null;
  /** When the probe started to measure, and the bytes that arrived since. */
  let measureAt: number | null = null;
  let measured = 0;
  let bytesPerSecond = 0;
  let nextProbeAt = 0;
  /** When the bytes read so far are due at the limit. */
  let due = 0;
  return (bytes) =>
    Effect.suspend(() => {
      if (!limited()) return Effect.void;
      const now = performance.now();
      if (probeAt === null && now >= nextProbeAt) probeAt = now;
      if (probeAt !== null) {
        if (measureAt === null) {
          if (now - probeAt >= limits.settleMs) {
            measureAt = now;
            measured = 0;
          }
          return Effect.void;
        }
        measured += bytes;
        if (now - measureAt < limits.measureMs) return Effect.void;
        const link = (measured * 1_000) / (now - measureAt);
        bytesPerSecond = Math.max(limits.floorBytesPerSecond, link * limits.share);
        probeAt = null;
        measureAt = null;
        nextProbeAt = now + limits.probeEveryMs;
        due = now;
        return Effect.void;
      }
      // A link slower than the limit saves no allowance for a later burst.
      due = Math.max(due, now - PACE_STEP_MS) + (bytes * 1_000) / bytesPerSecond;
      return Effect.gen(function* () {
        for (let left = due - performance.now(); left > 0 && limited(); left = due - performance.now())
          yield* Effect.sleep(Math.min(left, PACE_STEP_MS));
      });
    });
}
