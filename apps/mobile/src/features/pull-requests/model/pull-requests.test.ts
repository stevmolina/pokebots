import type { PullInput, PullResult } from "@pokebots/contracts/team-protocol/pulls-v1";
import { pullRequestGroups, removableNames, validPullRequestName } from "@pokebots/team-client/pull-request-model";
import { createPullRequestStore } from "@pokebots/team-client/pull-request-store";
import { expect, it, vi } from "vitest";
import { pullRequestActions, pullRequestMenu, requestText } from "./pull-request-actions";
import { changeRows, FIRST_OPEN_GROUPS, lineQuestion, overviewRows } from "./pull-request-rows";

type Pull = PullResult["pulls"][number];
type Check = Pull["checks"][number];

const KEY = "demo/test#1";
const SHA = "a".repeat(40);

function check(state: Check["state"], name: string = state): Check {
  return { name, state, startedAt: null, completedAt: null, url: "" };
}

function sample(change: Partial<Pull> = {}): Pull {
  return {
    repository: "demo/test",
    number: 1,
    url: "https://github.com/demo/test/pull/1",
    title: "Example",
    state: "open",
    draft: false,
    author: "demo",
    sha: SHA,
    head: "task",
    base: "main",
    createdAt: "2026-12-28T04:00:00Z",
    updatedAt: "2026-12-28T05:00:00Z",
    mergedAt: null,
    mergedBy: null,
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    mergeable: "clean",
    autoMerge: false,
    reviewers: [],
    labels: [],
    body: "",
    checks: [],
    files: [],
    commits: [],
    comments: [],
    ...change,
  };
}

/** A host that answers from `reply`, with an app that the test hides and shows. */
function host(reply: (input: PullInput) => PullResult) {
  const calls: PullInput["action"][] = [];
  const app: { hidden: boolean; back: () => void } = { hidden: false, back: () => undefined };
  const store = createPullRequestStore(
    async (input) => {
      calls.push(input.action);
      return reply(input);
    },
    {
      hidden: () => app.hidden,
      onReturn: (listener) => {
        app.back = listener;
        return () => {
          app.back = () => undefined;
        };
      },
    },
  );
  return { calls, app, store };
}

it("gives each state one main action", () => {
  expect(pullRequestActions(sample(), true)).toEqual({ main: "merge", second: "review" });
  expect(pullRequestActions(sample({ checks: [check("running")] }), true)).toEqual({ main: "enable", second: null });
  expect(pullRequestActions(sample({ checks: [check("running")], autoMerge: true }), true)).toEqual({
    main: null,
    second: "cancel",
  });
  expect(pullRequestActions(sample({ checks: [check("running")], draft: true }), true).main).toBeNull();
  expect(pullRequestActions(sample({ state: "merged" }), true)).toEqual({ main: null, second: null });
});

it("hides the changes that the host refuses, but still lets the person ask the bot", () => {
  expect(pullRequestActions(sample(), false).main).toBeNull();
  expect(pullRequestActions(sample({ checks: [check("running")] }), false).main).toBeNull();
  expect(pullRequestActions(sample({ checks: [check("failed")] }), false)).toEqual({
    main: "fix",
    second: "seeFailure",
  });
  expect(pullRequestActions(sample({ mergeable: "conflicts" }), false).main).toBe("resolve");
  expect(pullRequestMenu(sample(), false)).toEqual(["checkout", "link", "github"]);
  expect(pullRequestMenu(sample(), true)).toEqual([
    "edit",
    "request",
    "label",
    "methods",
    "review",
    "checkout",
    "link",
    "github",
  ]);
});

it("offers no edit on an older host, which sends no reviewers", () => {
  const { reviewers: _none, ...older } = sample();
  expect(pullRequestMenu(older, true)).toEqual(["methods", "review", "checkout", "link", "github"]);
});

it("keeps review controls off until the host sends threads", async () => {
  const capable = sample({ threads: [], assignees: ["ada"], behind: true });
  expect(pullRequestMenu(capable, true)).toEqual([
    "edit",
    "request",
    "label",
    "assign",
    "approve",
    "changes",
    "note",
    "methods",
    "review",
    "draft",
    "close",
    "update",
    "checkout",
    "link",
    "github",
  ]);
  const { calls, store } = host(() => ({ write: true, error: null, pulls: [sample()] }));
  const stop = store.watch(KEY);
  await vi.waitFor(() => expect(store.state().write).toBe(true));
  expect(await store.review(KEY, { action: "close" })).toBe(false);
  expect(calls).toEqual(["detail"]);
  stop();
});

it("takes back only a requested person", () => {
  const pull = sample({
    labels: ["bug"],
    reviewers: [
      { name: "ada", state: "requested" },
      { name: "@demo/team", state: "requested" },
      { name: "lin", state: "approved" },
    ],
  });
  expect(removableNames(pull, "request")).toEqual(["ada"]);
  expect(removableNames(pull, "label")).toEqual(["bug"]);
  expect(validPullRequestName("not a name", "request")).toBe(false);
  expect(validPullRequestName("needs review", "label")).toBe(true);
});

it("names the failed checks in the draft for the bot", () => {
  const pull = sample({ checks: [check("passed", "Lint"), check("failed", "Unit tests")] });
  expect(requestText(pull, "fix", "Fix it")).toBe('Fix it · https://github.com/demo/test/pull/1 · "Unit tests"');
});

it("lists the person's turn first", () => {
  const groups = pullRequestGroups([
    sample({ number: 1, state: "merged" }),
    sample({ number: 2, checks: [check("running")] }),
    sample({ number: 3 }),
  ]);
  expect(groups.map((group) => [group.id, group.items.map((pull) => pull.number)])).toEqual([
    ["you", [3]],
    ["working", [2]],
    ["done", [1]],
  ]);
});

it("gives each line of an open file its own row, with the question under the touched line", () => {
  const file = { path: "src/a.ts", status: "modified", additions: 1, deletions: 1, patch: "@@ -4 +4 @@\n-old\n+new" };
  const pull = sample({ files: [file, { ...file, path: "docs/a.md" }] });
  const view = { groups: FIRST_OPEN_GROUPS, files: new Set<string>(), seen: new Set<string>(), line: null };
  expect(changeRows(pull, view).map((row) => row.kind)).toEqual(["progress", "group", "file", "group"]);
  const line = "line:src/a.ts:2";
  const rows = changeRows(pull, { ...view, files: new Set(["src/a.ts"]), line });
  expect(rows.map((row) => row.kind)).toEqual(["progress", "group", "file", "line", "line", "line", "ask", "group"]);
  const asked = rows.find((row) => row.kind === "ask");
  expect(asked && lineQuestion(pull, asked.file, asked.line, "Why?")).toBe(
    "https://github.com/demo/test/pull/1 · src/a.ts#L4\n\n`new`\n\nWhy?",
  );
});

it("does not show the comments of a description template", () => {
  const rows = overviewRows(sample({ body: "<!-- Fill this in -->\n\nIt works." }), new Set(["description"]));
  expect(rows.flatMap((row) => (row.kind === "text" ? row.body : []))).toEqual(["It works.", "It works."]);
});

it("refuses every change until the host allows it", async () => {
  const { calls, store } = host(() => ({ write: false, error: null, pulls: [sample()] }));
  const stop = store.watch(KEY);
  await vi.waitFor(() => expect(store.state().items.size).toBe(1));
  expect(await store.merge(KEY, "squash")).toBe(false);
  expect(await store.comment(KEY, "Hello")).toBe(false);
  expect(calls).toEqual(["detail"]);
  stop();
});

it("reads the pull request again after a lost reply, and does not repeat the change", async () => {
  const { calls, store } = host((input) => {
    if (input.action === "merge") throw new Error("lost reply");
    return { write: true, error: null, pulls: [sample({ state: calls.includes("merge") ? "merged" : "open" })] };
  });
  const stop = store.watch(KEY);
  await vi.waitFor(() => expect(store.state().write).toBe(true));
  expect(await store.merge(KEY, "squash")).toBe(false);
  expect(calls).toEqual(["detail", "merge", "detail"]);
  expect(store.state().status).toBe("uncertain");
  expect(store.state().items.get(KEY)?.state).toBe("merged");
  stop();
});

it("does not read a card again when it scrolls back, and reads nothing in the background", async () => {
  vi.useFakeTimers();
  try {
    const { calls, app, store } = host(() => ({ write: false, error: null, pulls: [sample()] }));
    store.watch(KEY, true)();
    await vi.advanceTimersByTimeAsync(0);
    const stop = store.watch(KEY, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["summary"]);
    app.hidden = true;
    await vi.advanceTimersByTimeAsync(65_000);
    expect(calls).toHaveLength(1);
    app.hidden = false;
    app.back();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    stop();
    await vi.advanceTimersByTimeAsync(130_000);
    expect(calls).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the known pull requests when the list cannot be read", async () => {
  let error: PullResult["error"] = null;
  const { store } = host(() => ({ write: false, error, pulls: error ? [] : [sample()] }));
  await store.refresh("");
  error = "limited";
  await store.refresh("");
  expect(store.state().items.size).toBe(1);
  expect(store.state().status).toBe("limited");
});

it("puts the latest news first in a group, in any order of arrival", () => {
  const older = sample({ number: 1, updatedAt: "2026-12-28T05:00:00Z" });
  const newer = sample({ number: 2, updatedAt: "2026-12-28T06:00:00Z" });
  const numbers = (pulls: Pull[]) => pullRequestGroups(pulls).map((group) => group.items.map((pull) => pull.number));
  expect(numbers([older, newer])).toEqual([[2, 1]]);
  expect(numbers([newer, older])).toEqual([[2, 1]]);
});
