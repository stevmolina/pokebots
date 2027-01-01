import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { answerAway } from "./local-server-child";

async function calls(away: boolean, quiet: boolean): Promise<string[]> {
  const made: string[] = [];
  await Effect.runPromise(
    answerAway(away, () => quiet, {
      releaseDevices: () => Effect.sync(() => void made.push("release")),
      restoreDevices: () => Effect.sync(() => void made.push("restore")),
    }),
  );
  return made;
}

describe("a server on this computer while the desktop app is away", () => {
  it("closes its device connections only when it has no work", async () => {
    expect(await calls(true, true)).toEqual(["release"]);
    expect(await calls(true, false)).toEqual(["restore"]);
  });

  it("connects again when the desktop app returns", async () => {
    expect(await calls(false, true)).toEqual(["restore"]);
    expect(await calls(false, false)).toEqual(["restore"]);
  });
});
