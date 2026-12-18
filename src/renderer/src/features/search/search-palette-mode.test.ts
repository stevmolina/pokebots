// A deliberate exception to the "E2E only" rule, asked for by the product owner: the keys of the
// search palette are pure state moves, so a Vitest file checks them without a DOM.
import {
  backspaceOnEmpty,
  cmdEnterTarget,
  createPointerMoveGuard,
  lockScope,
  matchingSessions,
  matchSession,
  openSearchPalette,
  RECENT_SESSION_LIMIT,
  recentSessions,
  type SearchPaletteSession,
  sessionsForScope,
  sessionsOfAgent,
  tabOnRow,
} from "@pokebots/ui/components/search-palette-mode";
import { comboMatches, shortcutCombos, shortcutMatches } from "@pokebots/ui/features/shortcuts/shortcut-registry";
import { describe, expect, it } from "vitest";
import { lastMessageText } from "./search-palette-sessions";

function session(id: string, agentId: string, updatedAt: string, extra: Partial<SearchPaletteSession> = {}) {
  return { id, agentId, title: `Session ${id}`, updatedAt, ...extra } satisfies SearchPaletteSession;
}

describe("opening the palette", () => {
  it("opens global and new session modes with no scope", () => {
    expect(openSearchPalette("global", "pokebot")).toEqual({ mode: "global", query: "" });
    expect(openSearchPalette("newSession", "pokebot")).toEqual({ mode: "newSession", query: "" });
  });

  it("scopes to the active bot, and opens global when no bot is active", () => {
    expect(openSearchPalette("scoped", "pokebot")).toEqual({ mode: "scoped", scopeAgentId: "pokebot", query: "" });
    expect(openSearchPalette("scoped")).toEqual({ mode: "global", query: "" });
  });
});

describe("locking the scope", () => {
  const global = openSearchPalette("global");

  it("locks on Tab over a bot row and clears the query", () => {
    const next = tabOnRow({ ...global, query: "plan" }, { kind: "agent", agentId: "pokebot" });
    expect(next).toEqual({ mode: "scoped", scopeAgentId: "pokebot", query: "" });
  });

  it("locks on Tab over a session, message or file row of a bot", () => {
    for (const kind of ["session", "message", "file"] as const) {
      expect(tabOnRow(global, { kind, agentId: "pokebot" })?.scopeAgentId).toBe("pokebot");
    }
  });

  it("keeps the old Tab on a channel, action or routine row", () => {
    expect(tabOnRow(global, { kind: "channel" })).toBeUndefined();
    expect(tabOnRow(global, { kind: "action" })).toBeUndefined();
    expect(tabOnRow(global, { kind: "routine", agentId: "pokebot" })).toBeUndefined();
    expect(tabOnRow(global, undefined)).toBeUndefined();
  });

  it("does not lock in the scoped and new session modes", () => {
    expect(tabOnRow(openSearchPalette("scoped", "a"), { kind: "agent", agentId: "b" })).toBeUndefined();
    expect(tabOnRow(openSearchPalette("newSession"), { kind: "agent", agentId: "b" })).toBeUndefined();
    expect(lockScope(openSearchPalette("newSession"), "b").mode).toBe("newSession");
  });
});

describe("Backspace", () => {
  it("removes the chip in an empty input", () => {
    expect(backspaceOnEmpty(openSearchPalette("scoped", "pokebot"))).toEqual({ mode: "global", query: "" });
  });

  it("keeps the chip while the input has text", () => {
    const state = { ...openSearchPalette("scoped", "pokebot"), query: "x" };
    expect(backspaceOnEmpty(state)).toBe(state);
  });

  it("does nothing outside the scoped mode", () => {
    const global = openSearchPalette("global");
    expect(backspaceOnEmpty(global)).toBe(global);
  });
});

describe("Cmd+Enter", () => {
  it("starts a session with the bot of a bot, session, message or file row", () => {
    for (const kind of ["agent", "session", "message", "file", "routine"] as const) {
      expect(cmdEnterTarget({ kind, agentId: "pokebot" })).toBe("pokebot");
    }
  });

  it("has no target on a row with no bot", () => {
    expect(cmdEnterTarget({ kind: "channel" })).toBeUndefined();
    expect(cmdEnterTarget({ kind: "action" })).toBeUndefined();
    expect(cmdEnterTarget({ kind: "routine" })).toBeUndefined();
    expect(cmdEnterTarget(undefined)).toBeUndefined();
  });
});

describe("sessions", () => {
  const sessions = [
    session("old", "a", "2026-01-01T10:00:00.000Z", { title: "Pricing review" }),
    session("new", "a", "2026-03-01T10:00:00.000Z", { title: "Launch plan", lastMessage: "The pricing page is live" }),
    session("mid", "b", "2026-02-01T10:00:00.000Z", { title: "Notes" }),
    session("none", "a", "", { title: "Undated" }),
  ];

  it("matches the title and the last message", () => {
    expect(matchingSessions(sessions, "pricing").map((item) => item.id)).toEqual(["new", "old"]);
    expect(matchingSessions(sessions, "  LAUNCH ").map((item) => item.id)).toEqual(["new"]);
    expect(matchingSessions(sessions, "missing")).toEqual([]);
  });

  it("matches one session by title or last message", () => {
    const [first, second] = sessions;
    expect(first && matchSession(first, "pricing")).toBe(true);
    expect(second && matchSession(second, "pricing")).toBe(true);
    expect(first && matchSession(first, "page is live")).toBe(false);
    expect(first && matchSession(first, "")).toBe(true);
  });

  it("lists the newest first, and undated sessions last", () => {
    expect(matchingSessions(sessions, "").map((item) => item.id)).toEqual(["new", "mid", "old", "none"]);
  });

  it("filters the sessions of one bot", () => {
    expect(sessionsForScope(sessions, "a", "").map((item) => item.id)).toEqual(["new", "old", "none"]);
    expect(sessionsForScope(sessions, "a", "pricing").map((item) => item.id)).toEqual(["new", "old"]);
    expect(sessionsForScope(sessions, "b", "pricing")).toEqual([]);
  });

  it("caps the recent sessions", () => {
    const many = Array.from({ length: 20 }, (_, index) =>
      session(`s${index}`, "a", new Date(Date.UTC(2026, 0, index + 1)).toISOString()),
    );
    const recent = recentSessions(many);
    expect(recent).toHaveLength(RECENT_SESSION_LIMIT);
    expect(recent[0]?.id).toBe("s19");
    expect(recentSessions(many, 3).map((item) => item.id)).toEqual(["s19", "s18", "s17"]);
  });

  it("leaves out closed and waiting-for-delete threads, and lists the main chat", () => {
    const built = sessionsOfAgent({
      agentId: "a",
      main: { title: "Main chat", lastMessage: " hello ", updatedAt: "2026-03-01T00:00:00.000Z" },
      tasks: [
        { id: "t1", title: "Open", state: "idle", updatedAt: "2026-03-02T00:00:00.000Z" },
        { id: "t2", title: "Closed", state: "closed", updatedAt: "2026-03-03T00:00:00.000Z" },
        { id: "t3", title: "Deleting", state: "idle", updatedAt: "2026-03-04T00:00:00.000Z" },
      ],
      hidden: new Set(["t3"]),
      lastMessage: (id) => (id === "t1" ? "last words" : undefined),
    });
    expect(built.map((item) => item.id)).toEqual(["main", "t1"]);
    expect(built[0]).toMatchObject({ main: true, lastMessage: "hello" });
    expect(built[1]?.lastMessage).toBe("last words");
  });

  it("reads the last readable message of a loaded thread", () => {
    expect(lastMessageText(undefined)).toBeUndefined();
    expect(
      lastMessageText([
        { text: "first", source: "user" },
        { text: "  second\n line ", source: "assistant" },
        { text: "internal", source: "system" },
        { text: "   ", source: "assistant" },
      ]),
    ).toBe("second line");
  });
});

describe("the searchInBot shortcut", () => {
  const key = { key: "k", code: "KeyK", altKey: false };

  it("is Cmd+Shift+K on a Mac and Ctrl+Shift+K elsewhere", () => {
    expect(shortcutMatches("searchInBot", { ...key, metaKey: true, ctrlKey: false, shiftKey: true }, "mac")).toBe(true);
    expect(shortcutMatches("searchInBot", { ...key, metaKey: false, ctrlKey: true, shiftKey: true }, "pc")).toBe(true);
    expect(shortcutMatches("searchInBot", { ...key, metaKey: false, ctrlKey: true, shiftKey: true }, "mac")).toBe(
      false,
    );
    expect(shortcutMatches("searchInBot", { ...key, metaKey: true, ctrlKey: false, shiftKey: false }, "mac")).toBe(
      false,
    );
  });

  it("works while typing in the message box", () => {
    expect(shortcutMatches("searchInBot", { ...key, metaKey: true, ctrlKey: false, shiftKey: true }, "mac", true)).toBe(
      true,
    );
  });

  it("does not take the keys of Search, and Search does not take Shift+K", () => {
    const shifted = { ...key, metaKey: true, ctrlKey: false, shiftKey: true };
    const plain = { ...key, metaKey: true, ctrlKey: false, shiftKey: false };
    expect(shortcutMatches("search", shifted, "mac")).toBe(false);
    expect(shortcutMatches("search", { ...shifted, metaKey: false, ctrlKey: true }, "pc")).toBe(false);
    expect(shortcutMatches("search", plain, "mac")).toBe(true);
    expect(shortcutMatches("searchInBot", plain, "mac")).toBe(false);
    const [combo] = shortcutCombos("search", "mac");
    expect(combo && comboMatches(combo, shifted, "mac")).toBe(false);
  });
});

describe("pointer moves over the results", () => {
  it("ignores the first move, which only records where a resting pointer is", () => {
    const moved = createPointerMoveGuard();
    expect(moved(40, 120)).toBe(false);
  });

  it("ignores a move with the same coordinates, as when rows slide under a resting pointer", () => {
    const moved = createPointerMoveGuard();
    moved(40, 120);
    expect(moved(40, 120)).toBe(false);
    expect(moved(40, 120)).toBe(false);
  });

  it("lets a real move through", () => {
    const moved = createPointerMoveGuard();
    moved(40, 120);
    expect(moved(41, 120)).toBe(true);
    expect(moved(41, 150)).toBe(true);
    expect(moved(41, 150)).toBe(false);
  });
});
