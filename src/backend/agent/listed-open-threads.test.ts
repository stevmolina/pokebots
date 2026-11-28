import { describe, expect, it } from "vitest";
import { LISTED_OPEN_THREADS, listedOpenThreads } from "./listed-open-threads";

function thread(id: string, updatedAt: string, extra?: { closedAt?: string; routineId?: string; threadId?: string }) {
  return {
    id,
    title: id,
    threadId: extra?.threadId ?? `thread-${id}`,
    updatedAt,
    closedAt: extra?.closedAt ?? null,
    routineId: extra?.routineId ?? null,
  };
}

describe("listedOpenThreads", () => {
  it("keeps the newest open side threads and marks the current one", () => {
    const listed = listedOpenThreads(
      [
        thread("old", "2026-11-01T00:00:00.000Z"),
        thread("new", "2026-11-28T00:00:00.000Z", { threadId: "here" }),
        thread("closed", "2026-11-29T00:00:00.000Z", { closedAt: "2026-11-29T00:00:00.000Z" }),
        thread("routine", "2026-11-29T00:00:00.000Z", { routineId: "heartbeat" }),
      ],
      new Set(["here"]),
    );
    expect(listed).toEqual([
      { id: "new", title: "new", current: true },
      { id: "old", title: "old" },
    ]);
  });

  it("stops after the list limit", () => {
    const tasks = Array.from({ length: LISTED_OPEN_THREADS + 3 }, (_, index) =>
      thread(`t${index}`, `2026-11-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`),
    );
    expect(listedOpenThreads(tasks)).toHaveLength(LISTED_OPEN_THREADS);
    expect(listedOpenThreads(tasks)[0]?.id).toBe(`t${LISTED_OPEN_THREADS + 2}`);
  });
});
