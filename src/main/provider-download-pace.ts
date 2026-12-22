/** The speed limit of an automatic download. */
export interface DownloadPaceLimits {
  /** How long one piece should take at full speed. A piece that takes four times as long is cut. */
  pieceMs: number;
  /** The smallest and the largest piece that one request asks for. */
  minPieceBytes: number;
  maxPieceBytes: number;
  /** The part of the link that the download takes. */
  share: number;
  /** The lowest speed. It only keeps a download alive. */
  floorBytesPerSecond: number;
  /** The measured speed of each piece. Tests report it. */
  measured?: (bytesPerSecond: number) => void;
}

/**
 * THE RULE: an automatic download asks for a piece that takes about 1.5 s, reads it at full speed,
 * and then waits three times as long as it took, so it takes a quarter of the link. It never goes
 * below 8 KB/s. Each piece measures the link, so the next one follows a faster or slower link.
 *
 * The pieces are separate `Range` requests because a slower read does not slow a sender at once:
 * megabytes collect in the socket buffers, and a later full-speed read takes them from memory and
 * measures that instead of the link. A request for one piece leaves nothing behind.
 */
const AUTOMATIC_PACE: DownloadPaceLimits = {
  pieceMs: 1_500,
  minPieceBytes: 32 * 1024,
  maxPieceBytes: 8 * 1024 * 1024,
  share: 0.25,
  floorBytesPerSecond: 8 * 1024,
};
/** How much larger than the one before a piece can be, so one quick answer does not ask for minutes. */
const PIECE_GROWTH = 4;

export function createDownloadPace(limits: DownloadPaceLimits = AUTOMATIC_PACE) {
  let pieceBytes = limits.minPieceBytes;
  return {
    pieceBytes: () => pieceBytes,
    /** The time after which a piece is cut, because the link became much slower than for the last one. */
    longestPieceMs: limits.pieceMs * PIECE_GROWTH,
    /** Takes the `bytes` that one piece brought in `ms`, and answers the wait before the next one. */
    pauseAfter(bytes: number, ms: number): number {
      const bytesPerSecond = (bytes * 1_000) / Math.max(1, ms);
      limits.measured?.(bytesPerSecond);
      pieceBytes = Math.round(
        Math.max(
          limits.minPieceBytes,
          Math.min(limits.maxPieceBytes, pieceBytes * PIECE_GROWTH, (bytesPerSecond * limits.pieceMs) / 1_000),
        ),
      );
      return Math.max(0, Math.min(ms * (1 / limits.share - 1), (bytes * 1_000) / limits.floorBytesPerSecond - ms));
    },
  };
}
