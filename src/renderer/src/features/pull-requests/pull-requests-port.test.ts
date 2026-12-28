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
it("keeps card text stable and rereads a lost merge before enabling writes", async () => {
  const sha = "c".repeat(40);
  const calls: string[] = [];
  const source = liveSource(async (input) => {
    calls.push(input.action);
    if (input.action === "merge") {
      expect(input.sha).toBe(sha);
      throw Error("lost reply");
    }
    return {
      write: true,
      error: null,
      pulls: [
        {
          sha,
          repository: "demo/test",
          number: 1,
          title: "Example",
          state: "open",
          draft: false,
          url: "https://github.com/demo/test/pull/1",
          author: "demo",
          head: "task",
          base: "main",
          createdAt: "",
          updatedAt: "",
          mergedAt: null,
          mergedBy: null,
          additions: 0,
          deletions: 0,
          changedFiles: 0,
          mergeable: "clean",
          autoMerge: false,
          labels: [],
          body: "",
          checks: [],
          files: [],
          comments: [],
          commits: [],
        },
      ],
    };
  });
  const key = "demo/test#1";
  await source.files?.(key);
  const format = cardMessages(() => source);
  const original = { author: "assistant", body: "Review https://github.com/demo/test/pull/1" };
  const copy = format(original);
  expect(copy.body).toBe("Review");
  expect(format(original)).toBe(copy);
  expect(original.body).toContain("github.com");
  await source.merge(key, "squash");
  expect(calls).toEqual(["files", "merge", "detail"]);
  expect(source.status?.()).toBe("uncertain");
});
