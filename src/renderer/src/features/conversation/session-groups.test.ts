import { createFormat, translateFor } from "@pokebots/i18n";
import { sessionChats } from "@pokebots/ui/features/conversation/threads/session-chats";
import {
  groupSessionsByDay,
  sessionDayLabel,
  sessionRowTime,
} from "@pokebots/ui/features/conversation/threads/session-groups";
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

/** The day headings of the open chats, with the ids under each one. */
function days(sessions: ThreadItem[]) {
  return groupSessionsByDay(sessionChats({ sessions, archived: [] }).open, NOW).map((group) => [
    sessionDayLabel(group.day, NOW, translate, format),
    group.chats.map((chat) => chat.key),
  ]);
}

describe("groupSessionsByDay", () => {
  it("groups by local day, newest first, with one group for each older day", () => {
    expect(
      days([
        item("old", at(12, 9)),
        item("early", at(18, 0, 1)),
        item("yday", at(17, 20)),
        item("older", at(11, 9)),
        item("late", at(18, 9, 59)),
        item("last-year", new Date(2025, 11, 12, 9).toISOString()),
      ]),
    ).toEqual([
      ["Today", ["late", "early"]],
      ["Yesterday", ["yday"]],
      ["Saturday, Dec 12", ["old"]],
      ["Friday, Dec 11", ["older"]],
      ["Dec 12, 2025", ["last-year"]],
    ]);
    expect(days([])).toEqual([]);
  });

  it("puts midnight in the new day and one millisecond before it in the old day", () => {
    const midnight = new Date(2026, 11, 18, 0, 0, 0).getTime();
    expect(
      days([
        item("today-midnight", new Date(midnight).toISOString()),
        item("yesterday-last", new Date(midnight - 1).toISOString()),
        item("yesterday-first", new Date(2026, 11, 17, 0, 0, 0).toISOString()),
      ]),
    ).toEqual([
      ["Today", ["today-midnight"]],
      ["Yesterday", ["yesterday-last", "yesterday-first"]],
    ]);
  });

  it("keeps a draft first in Today, treats the future as today, and an unreadable time as earlier", () => {
    expect(
      days([
        item("bad", "not a date"),
        item("future", at(19, 9)),
        item("draft", at(1, 1), "draft"),
        item("now", at(18, 9)),
      ]),
    ).toEqual([
      ["Today", ["draft", "future", "now"]],
      ["Earlier", ["bad"]],
    ]);
  });
});

describe("sessionRowTime", () => {
  const time = (updatedAt: string, underDay = true, kind: ThreadItem["kind"] = "side") => {
    const [chat] = sessionChats({ sessions: [item("x", updatedAt, kind)], archived: [] }).open;
    return chat ? sessionRowTime(chat, NOW, underDay, translate, format) : undefined;
  };

  it("shows now, minutes and hours inside the last day", () => {
    expect(time(new Date(NOW - 20_000).toISOString())).toBe("now");
    expect(time(new Date(NOW - 2 * 60_000).toISOString())).toBe("2m");
    expect(time(new Date(NOW - 3 * 3_600_000).toISOString())).toBe("3h");
    expect(time(new Date(NOW - 86_400_000 + 60_000).toISOString())).toBe("23h");
  });

  it("shows the time of day under a day heading, and the date without one", () => {
    expect(time(at(16, 9, 5))).toMatch(/^9:05\sAM$/u);
    expect(time(at(16, 9, 5), false)).toBe("Dec 16");
  });

  it("shows nothing for a draft or an unreadable time", () => {
    expect(time(at(18, 9), true, "draft")).toBe("");
    expect(time("not a date")).toBe("");
  });
});
