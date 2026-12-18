import { createFormat, translateFor } from "@pokebots/i18n";
import { groupSessionsByDay, sessionRowTime } from "@pokebots/ui/features/conversation/threads/session-groups";
import type { ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { describe, expect, it } from "vitest";

/** Local times, so the day boundaries hold in any time zone. */
const NOW = new Date(2026, 11, 18, 10, 0, 0).getTime();
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

function item(id: string, updatedAt: string, kind: ThreadItem["kind"] = "side"): ThreadItem {
  return { id, kind, title: id, updatedAt, status: { kind: "idle" } };
}

const translate = translateFor("en");
const format = createFormat("en");

describe("groupSessionsByDay", () => {
  it("groups by local day, newest first, and drops empty groups", () => {
    const groups = groupSessionsByDay(
      [item("old", at(12, 9)), item("early", at(18, 0, 1)), item("yday", at(17, 20)), item("late", at(18, 9, 59))],
      NOW,
    );
    expect(groups.map((group) => [group.id, group.items.map((entry) => entry.id)])).toEqual([
      ["today", ["late", "early"]],
      ["yesterday", ["yday"]],
      ["earlier", ["old"]],
    ]);
    expect(groupSessionsByDay([item("a", at(18, 9))], NOW).map((group) => group.id)).toEqual(["today"]);
    expect(groupSessionsByDay([], NOW)).toEqual([]);
  });

  it("puts midnight in the new day and one millisecond before it in the old day", () => {
    const midnight = new Date(2026, 11, 18, 0, 0, 0).getTime();
    const groups = groupSessionsByDay(
      [
        item("today-midnight", new Date(midnight).toISOString()),
        item("yesterday-last", new Date(midnight - 1).toISOString()),
        item("yesterday-first", new Date(2026, 11, 17, 0, 0, 0).toISOString()),
        item("earlier-last", new Date(new Date(2026, 11, 17, 0, 0, 0).getTime() - 1).toISOString()),
      ],
      NOW,
    );
    expect(groups.map((group) => [group.id, group.items.map((entry) => entry.id)])).toEqual([
      ["today", ["today-midnight"]],
      ["yesterday", ["yesterday-last", "yesterday-first"]],
      ["earlier", ["earlier-last"]],
    ]);
  });

  it("keeps a draft first in Today, treats the future as today, and an unreadable time as earlier", () => {
    const groups = groupSessionsByDay(
      [item("bad", "not a date"), item("future", at(19, 9)), item("draft", at(1, 1), "draft"), item("now", at(18, 9))],
      NOW,
    );
    expect(groups.map((group) => [group.id, group.items.map((entry) => entry.id)])).toEqual([
      ["today", ["draft", "future", "now"]],
      ["earlier", ["bad"]],
    ]);
  });

  it("orders equal times by id", () => {
    const time = at(18, 9);
    expect(groupSessionsByDay([item("b", time), item("a", time)], NOW)[0]?.items.map((entry) => entry.id)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("sessionRowTime", () => {
  const time = (updatedAt: string, kind: ThreadItem["kind"] = "side") =>
    sessionRowTime(item("x", updatedAt, kind), NOW, translate, format);

  it("shows now, minutes and hours inside the last day", () => {
    expect(time(new Date(NOW - 20_000).toISOString())).toBe("now");
    expect(time(new Date(NOW - 2 * 60_000).toISOString())).toBe("2m");
    expect(time(new Date(NOW - 3 * 3_600_000).toISOString())).toBe("3h");
    expect(time(new Date(NOW - 86_400_000 + 60_000).toISOString())).toBe("23h");
  });

  it("shows the weekday inside the last week and the date after it", () => {
    // 2026-12-18 is a Friday: 24 hours before 10:00 is Thursday 10:00.
    expect(time(new Date(NOW - 86_400_000).toISOString())).toBe("Thu");
    expect(time(new Date(NOW - 6 * 86_400_000).toISOString())).toBe("Sat");
    expect(time(new Date(NOW - 7 * 86_400_000).toISOString())).toBe("Dec 11");
  });

  it("shows nothing for a draft or an unreadable time", () => {
    expect(time(at(18, 9), "draft")).toBe("");
    expect(time("not a date")).toBe("");
  });
});
