import { diffLines, pullRequestKeysIn, pullRequestMedia } from "@pokebots/ui/features/pull-requests/pull-request-model";
import { expect, it } from "vitest";
import { cardMessages, liveSource } from "./pull-requests-port";

it("keeps the original link for copy and a stable display message", () => {
  const message = { author: "assistant", body: "See https://github.com/Test/Repo/pull/3" };
  expect(pullRequestKeysIn(message.body)).toEqual(["test/repo#3"]);
  const format = cardMessages(() => null);
  expect(format(message)).toBe(message);
  expect(pullRequestMedia("![no](https://github.com.bad.example/a.png) ![yes](https://github.com/a.png)")).toHaveLength(
    1,
  );
  expect(diffLines("@@ -1 +1 @@\n-a\n+b").at(-1)?.kind).toBe("add");
});
it("does no work until shown and refuses writes without permission", async () => {
  const calls: string[] = [];
  const source = liveSource(async (input) => {
    calls.push(input.action);
    return { error: null, write: false, pulls: [] };
  });
  await source.comment("test/repo#3", "Hello");
  expect(calls).toEqual([]);
  await source.files?.("test/repo#3");
  expect(calls).toEqual(["files"]);
});
