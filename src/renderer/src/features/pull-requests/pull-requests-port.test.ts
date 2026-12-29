import { diffLines, pullRequestKeysIn, pullRequestMedia } from "@pokebots/team-client/pull-request-model";
import { expect, it, vi } from "vitest";
import { cardMessages, liveSource } from "./pull-requests-port";

it("keeps the original link for copy and a stable display message", () => {
  const message = { author: "assistant", body: "See https://github.com/Test/Repo/pull/3" };
  expect(pullRequestKeysIn(message.body)).toEqual(["test/repo#3"]);
  const format = cardMessages(() => null);
  expect(format(message)).toBe(message);
  expect(pullRequestMedia("![no](https://github.com.bad.example/a.png) ![yes](https://github.com/a.png)")).toHaveLength(
    1,
  );
  expect(diffLines("@@ -1 +1 @@\n-a\n+b").at(-1)).toMatchObject({ kind: "add", side: "RIGHT", number: 1 });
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
  expect(await source.update?.(key, { action: "label", name: "bug" })).toBe(false);
  await source.merge(key, "squash");
  expect(calls).toEqual(["files", "merge", "detail"]);
  expect(source.status?.()).toBe("uncertain");
});

it("refreshes quiet cards and stops while hidden or unmounted", async () => {
  const calls: string[] = [];
  const source = liveSource(async (input) => {
    calls.push(input.action);
    return { write: false, pulls: [], error: null };
  });
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.useFakeTimers();
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setInterval, clearInterval }));
  try {
    const stop = source.watch?.("demo/test#1", true);
    await vi.advanceTimersByTimeAsync(65000);
    expect(calls).toEqual(["summary", "summary"]);
    page.hidden = true;
    await vi.advanceTimersByTimeAsync(65000);
    expect(calls).toHaveLength(2);
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    stop?.();
    await vi.advanceTimersByTimeAsync(65000);
    expect(calls).toHaveLength(3);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
