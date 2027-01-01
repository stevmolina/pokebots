import { describe, expect, it } from "vitest";
import { readWindowHolds } from "./window-holds";

const window = (answer: () => Promise<unknown>, destroyed = false) => ({
  isDestroyed: () => destroyed,
  webContents: { executeJavaScript: answer },
});

describe("readWindowHolds", () => {
  it("names only the holds that carry audio or a screen", async () => {
    const holds = await readWindowHolds([
      window(async () => ["typing", "call", "draft"]),
      window(async () => ["call", "remote-desktop"]),
      window(async () => ["gone"], true),
    ]);
    expect(holds).toEqual(["call", "remote-desktop"]);
  });

  it("counts a window that does not answer", async () => {
    await expect(readWindowHolds([window(() => new Promise(() => undefined))], 5)).resolves.toEqual(["no-answer"]);
    await expect(readWindowHolds([window(() => Promise.reject(new Error("gone")))])).resolves.toEqual(["no-answer"]);
  });
});
