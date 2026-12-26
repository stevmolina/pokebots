// A deliberate exception to the "E2E only" rule, asked for by the product owner: the keys of the
// search palette are pure state moves, so a Vitest file checks them without a DOM.
import {
  backspaceOnEmpty,
  cmdEnterTarget,
  createPointerMoveGuard,
  enterRow,
  lockScope,
  matchingSessions,
  matchSession,
  openSearchPalette,
  parsePaletteQuery,
  RECENT_SESSION_LIMIT,
  recentSessions,
  type SearchPaletteSession,
  sessionsForScope,
  sessionsOfAgent,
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

describe("the forward arrow", () => {
  const global = openSearchPalette("global");

  it("opens the bot of a bot row, clears the query and keeps it for the way back", () => {
    const next = enterRow({ ...global, query: "plan" }, { kind: "agent", agentId: "pokebot" });
    expect(next).toEqual({ mode: "scoped", scopeAgentId: "pokebot", query: "", returnQuery: "plan" });
    expect(next && backspaceOnEmpty(next)).toEqual({ mode: "global", query: "plan" });
  });

  it("opens the bot of a session, message or file row of a bot", () => {
    for (const kind of ["session", "message", "file"] as const) {
      expect(enterRow(global, { kind, agentId: "pokebot" })?.scopeAgentId).toBe("pokebot");
    }
  });

  it("moves the caret on a channel, action or routine row", () => {
    expect(enterRow(global, { kind: "channel" })).toBeUndefined();
    expect(enterRow(global, { kind: "action" })).toBeUndefined();
    expect(enterRow(global, { kind: "routine", agentId: "pokebot" })).toBeUndefined();
    expect(enterRow(global, undefined)).toBeUndefined();
  });

  it("does not lock in the scoped and new session modes", () => {
    expect(enterRow(openSearchPalette("scoped", "a"), { kind: "agent", agentId: "b" })).toBeUndefined();
    expect(enterRow(openSearchPalette("newSession"), { kind: "agent", agentId: "b" })).toBeUndefined();
    expect(lockScope(openSearchPalette("newSession"), "b").mode).toBe("newSession");
  });
});

describe("typed filters", () => {
  it("reads a sign in front of the query", () => {
    expect(parsePaletteQuery("@ship")).toMatchObject({ text: "ship", only: "agents" });
    expect(parsePaletteQuery("# launch")).toMatchObject({ text: "launch", only: "channels" });
    expect(parsePaletteQuery(">")).toMatchObject({ text: "", only: "actions" });
  });

  it("reads an is: word anywhere, and leaves an unknown one as text", () => {
    expect(parsePaletteQuery("is:working ship")).toMatchObject({ text: "ship", status: "working" });
    expect(parsePaletteQuery("ship is:Waiting")).toMatchObject({ text: "ship ", status: "waiting" });
    expect(parsePaletteQuery("is:wor")).toMatchObject({ text: "is:wor", status: undefined });
  });

  it("leaves a sign inside the query alone", () => {
    expect(parsePaletteQuery("issue #12")).toMatchObject({ text: "issue #12", only: undefined });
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

  it("matches the title, then the last message", () => {
    expect(matchingSessions(sessions, "pricing").map((item) => item.id)).toEqual(["old", "new"]);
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
    expect(sessionsForScope(sessions, "a", "pricing").map((item) => item.id)).toEqual(["old", "new"]);
    expect(sessionsForScope(sessions, "b", "pricing")).toEqual([]);
  });

  it("puts a title match before a newer match in the last message", () => {
    const old = session("old", "a", "2026-01-01T00:00:00Z", { title: "Launch plan" });
    const recent = session("new", "a", "2026-02-01T00:00:00Z", { lastMessage: "the launch plan is ready" });
    expect(matchingSessions([recent, old], "launch").map((entry) => entry.id)).toEqual(["old", "new"]);
  });

  it("finds a chat by the name of its bot and a word of its title", () => {
    const list = [
      session("launch", "s", "2026-01-01T00:00:00Z", { title: "Launch day plan" }),
      session("other", "p", "2026-01-02T00:00:00Z", { title: "Launch notes" }),
    ];
    const name = (id: string) => (id === "s" ? "Shiply" : "Pokedev");
    expect(matchingSessions(list, "shiply launch", name).map((entry) => entry.id)).toEqual(["launch"]);
    expect(matchingSessions(list, "ship", name).map((entry) => entry.id)).toEqual(["launch"]);
  });

  it("lists the visited sessions first and leaves out the open one", () => {
    const list = ["1", "2", "3", "4"].map((id) => session(id, "a", `2026-01-0${id}T00:00:00Z`));
    const visited = ["a:4", "a:1", "a:gone"];
    expect(recentSessions(list, 8, visited, "a:4").map((entry) => entry.id)).toEqual(["1", "3", "2"]);
  });

  it("goes back to the last visited session when no session is on screen", () => {
    const list = ["1", "2", "3"].map((id) => session(id, "a", `2026-01-0${id}T00:00:00Z`));
    expect(recentSessions(list, 8, ["a:1", "a:2"]).map((entry) => entry.id)).toEqual(["1", "2", "3"]);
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
