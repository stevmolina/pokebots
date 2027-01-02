/** The holds of `reload-safety.ts` that carry live audio or a screen: these connections stay open. */
const LIVE_HOLDS: ReadonlySet<string> = new Set(["call", "voice", "recording", "speech", "remote-desktop"]);
const SCRIPT = "window.pokebotsReload?.blockers() ?? []";
const ANSWER_MS = 2_000;

interface HoldingWindow {
  isDestroyed(): boolean;
  webContents: { executeJavaScript(code: string): Promise<unknown> };
}

/**
 * The calls, recordings and remote desktop that the windows of this app hold. A window that does not
 * answer counts as one, because it can be in a call.
 */
export async function readWindowHolds(windows: readonly HoldingWindow[], answerMs = ANSWER_MS): Promise<string[]> {
  const holds = await Promise.all(
    windows
      .filter((window) => !window.isDestroyed())
      .map(async (window) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<null>((done) => {
          timer = setTimeout(() => done(null), answerMs);
        });
        try {
          const answer = await Promise.race([window.webContents.executeJavaScript(SCRIPT), late]).catch(() => null);
          if (!Array.isArray(answer)) return ["no-answer"];
          return answer.filter((name): name is string => typeof name === "string" && LIVE_HOLDS.has(name));
        } finally {
          clearTimeout(timer);
        }
      }),
  );
  return [...new Set(holds.flat())];
}
