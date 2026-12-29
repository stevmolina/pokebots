import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { TEAM_CURRENT_CAPABILITIES } from "@pokebots/contracts/team-protocol/current";
import {
  decodePullInput,
  PULLS_CAPABILITY,
  PULLS_ROUTE,
  REVIEW_CAPABILITY,
} from "@pokebots/contracts/team-protocol/pulls-v1";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { ChatPulls } from "./chat-pulls";
import type { TeamApiRequestContext } from "./team-api/request-context";
import { attachInternalJsonBody, attachInternalProtocol } from "./team-api/request-helpers";
import { routeChatPulls } from "./team-api/route-chat-pulls";

const key = "demo/test#1",
  sha = "a".repeat(40);
const access = { owner: true, write: true, visible: () => true };
const change = { action: "merge", key, sha, method: "squash" } as const;
function fixture(
  status = 200,
  drop = false,
  trusted = true,
  checks: object[] = [],
  pull: { mergeable_state?: string; state?: string; merged?: boolean } = {},
) {
  const calls: string[] = [];
  const writes: string[] = [];
  const authenticated: boolean[] = [];
  const service = new ChatPulls(
    {
      connectionToken: () => Effect.succeed("fixture"),
      fetch: async (url, init) => {
        calls.push(String(url));
        authenticated.push(new Headers(init?.headers).has("authorization"));
        const raw = init?.body ? String(init.body) : "";
        if (raw.includes("reviewThreads")) {
          if (status !== 200) return new Response("", { status });
          return Response.json({
            data: {
              repository: {
                pullRequest: {
                  reviewThreads: {
                    nodes: [
                      {
                        id: "thread1",
                        isResolved: false,
                        isOutdated: false,
                        path: "a.ts",
                        line: 4,
                        diffSide: "RIGHT",
                        comments: {
                          nodes: [{ databaseId: 9, author: { login: "sam" }, body: "Hi", createdAt: "today" }],
                        },
                      },
                    ],
                  },
                },
              },
            },
          });
        }
        if (status !== 200) return new Response("", { status });
        if (raw) {
          writes.push(raw);
          if (drop) throw new Error("offline");
          return Response.json({ merged: true, data: {} });
        }
        if (String(url).includes("/pulls/comments/"))
          return Response.json({
            pull_request_url: String(url).endsWith("/comments/8")
              ? "https://api.github.com/repos/other/repo/pulls/2"
              : "https://api.github.com/repos/demo/test/pulls/1",
          });
        if (String(url).includes("/reviews?"))
          return Response.json([
            { user: { login: "sam" }, state: "APPROVED" },
            { user: { login: "sam" }, state: "COMMENTED" },
          ]);
        if (String(url).endsWith("/pulls/1"))
          return Response.json({
            node_id: "node",
            state: "open",
            title: "Test",
            user: { login: "dev" },
            head: { sha, ref: "test" },
            base: { ref: "main" },
            created_at: "today",
            updated_at: "today",
            additions: 2,
            deletions: 1,
            changed_files: 1,
            labels: [],
            requested_reviewers: [{ login: "lee" }],
            mergeable_state: "clean",
            ...pull,
          });
        return Response.json(String(url).includes("check-runs") ? { check_runs: checks } : []);
      },
    },
    (_, visible) => new Map(visible("dev") ? [[key, trusted]] : []),
  );
  return { calls, writes, service, authenticated };
}
it("rejects malformed, unknown and unauthorized requests before fetching", async () => {
  const { calls, service } = fixture();
  for (const bad of ["a/..#1", "a/b#0", "a/b#1?", "a/b#1\n", "a/b/c#1"])
    expect(() => decodePullInput({ ...change, key: bad })).toThrow();
  expect((await service.run({ ...change, key: "demo/secret#1" }, access)).error).toBe("access");
  expect((await service.run(change, { ...access, write: false })).error).toBe("access");
  expect(calls).toHaveLength(0);
});
it("shares reads, fetching patches only on demand", async () => {
  const { calls, service } = fixture();
  const [a, b] = await Promise.all([
    service.run({ action: "list" }, access),
    service.run({ action: "detail", key }, access),
  ]);
  expect(a.pulls[0]?.sha).toBe(sha);
  expect(b.error).toBeNull();
  expect(calls).toHaveLength(6);
  await service.run({ action: "files", key }, access);
  expect(calls).toHaveLength(7);
  expect(calls[6]).toContain("/files?");
});
it("gives a card and the list the checks without the panel reads", async () => {
  const check = (name: string, conclusion: string | null) => ({
    name,
    conclusion,
    started_at: null,
    completed_at: null,
    html_url: "https://github.com/demo/test/runs/1",
  });
  const { calls, service } = fixture(200, false, true, [check("Tests", "failure"), check("Build", null)]);
  for (const input of [{ action: "summary", key }, { action: "list" }] as const) {
    const [pull] = (await service.run(input, access)).pulls;
    expect(pull?.checks.map((c) => c.state)).toEqual(["failed", "running"]);
  }
  expect(calls).toHaveLength(2);
});
it("guards direct and automatic merges, and sends comments once", async () => {
  const { writes, service } = fixture();
  expect((await service.run({ ...change, sha: "b".repeat(40) }, access)).error).toBe("changed");
  expect(writes).toHaveLength(0);
  for (const method of ["squash", "merge", "rebase"] as const) {
    expect((await service.run({ ...change, method }, access)).error).toBeNull();
    expect(JSON.parse(writes.at(-1) ?? "")).toEqual({ sha, merge_method: method });
  }
  await service.run({ ...change, action: "enable" }, access);
  expect(writes[3]).toContain(sha);
  await service.run({ action: "disable", key }, access);
  expect(writes[4]).toContain("disablePullRequestAutoMerge");
  await service.run({ action: "comment", key, body: "Hello" }, access);
  expect(writes[5]).toBe('{"body":"Hello"}');
});
it("maps refusals and never retries a lost reply", async () => {
  const { service, writes } = fixture(200, true);
  expect((await service.run(change, access)).error).toBe("uncertain");
  expect(writes).toHaveLength(1);
  for (const [code, error] of [
    [401, "signin"],
    [403, "access"],
    [429, "limited"],
    [503, "offline"],
  ] as const) {
    expect((await fixture(code).service.run({ action: "detail", key }, access)).error).toBe(error);
  }
});
it("requires a negotiated capability and filters hidden agents on the host", async () => {
  const { service, calls } = fixture();
  expect(TEAM_CURRENT_CAPABILITIES).toContain(PULLS_CAPABILITY);
  expect(TEAM_CURRENT_CAPABILITIES).toContain(REVIEW_CAPABILITY);
  const request = new IncomingMessage(new Socket());
  request.method = "POST";
  request.url = PULLS_ROUTE;
  attachInternalProtocol(request, 10, new Set([PULLS_CAPABILITY]));
  const answers: (object | null)[] = [];
  const context: TeamApiRequestContext = {
    request,
    response: new ServerResponse(request),
    method: "POST",
    url: new URL(PULLS_ROUTE, "https://example.org"),
    protocol: 10,
    capabilities: new Set(),
    localAccess: false,
    member: { role: "member", id: "m", name: null, email: null, username: "m", disabled: false, createdAt: "" },
    agentLevel: () => "view",
    token: "",
    sessionId: "",
    sessionExpiresAt: "",
    json: (_, value) => {
      answers.push(value);
      return "handled";
    },
    empty: () => "handled",
  };
  expect(await routeChatPulls(context, service, new Set())).toBe("unmatched");
  context.capabilities.add(PULLS_CAPABILITY);
  attachInternalJsonBody(request, { action: "list" }, 20);
  expect(await routeChatPulls(context, service, new Set(["dev"]))).toBe("handled");
  expect(answers[0]).toEqual({ write: false, pulls: [], error: null });
  attachInternalJsonBody(request, change, 200);
  await routeChatPulls(context, service, new Set());
  expect(answers[1]).toMatchObject({ error: "access" });
  expect(calls).toHaveLength(0);
  request.destroy();
});

it("never sends host credentials for a link supplied by a member", async () => {
  const { service, authenticated } = fixture(200, false, false);
  const result = await service.run({ action: "summary", key }, { ...access, owner: false, write: false });
  expect(result.error).toBeNull();
  expect(authenticated).toEqual([false]);
});

it("keeps decisions after comments and records outstanding requests", async () => {
  const { service } = fixture();
  expect((await service.run({ action: "detail", key }, access)).pulls[0]?.reviewers).toEqual([
    { name: "sam", state: "approved" },
    { name: "lee", state: "requested" },
  ]);
});
it("restricts all edits to known pulls and administrators", async () => {
  const { service, calls, writes } = fixture();
  const inputs = [
    { action: "edit", key, title: "New", body: "", updatedAt: "today" },
    { action: "label", key, name: "a/b" },
    { action: "unlabel", key, name: "a/b" },
    { action: "request", key, name: "lee" },
    { action: "unrequest", key, name: "lee" },
  ] as const;
  for (const input of inputs) {
    expect((await service.run(input, { ...access, write: false })).error).toBe("access");
    expect((await service.run({ ...input, key: "demo/private#2" }, access)).error).toBe("access");
  }
  expect(calls).toHaveLength(0);
  expect((await service.run({ ...inputs[0], updatedAt: "old" }, access)).error).toBe("changed");
  for (const input of inputs) expect((await service.run(input, access)).error).toBeNull();
  expect(writes.map((x) => JSON.parse(x))).toEqual([
    { title: "New", body: "" },
    { labels: ["a/b"] },
    {},
    { reviewers: ["lee"] },
    { reviewers: ["lee"] },
  ]);
  expect(calls.some((url) => url.endsWith("/issues/1/labels/a%2Fb"))).toBe(true);
  expect((await fixture(422).service.run(inputs[1], access)).error).toBe("refused");
  const lost = fixture(200, true);
  expect((await lost.service.run(inputs[3], access)).error).toBe("uncertain");
  expect(lost.writes).toHaveLength(1);
});
it("rejects malformed metadata", () => {
  for (const bad of [
    { action: "edit", title: " ", body: "", updatedAt: "today" },
    { action: "request", name: "a/b" },
    { action: "unlabel", name: ".." },
    { action: "label", name: "a".repeat(51) },
  ])
    expect(() => decodePullInput({ ...bad, key })).toThrow();
});
it("guards review writes and reads threads only on the open pull request", async () => {
  const { service, writes } = fixture();
  const detail = await service.run({ action: "detail", key }, access);
  expect(detail.pulls[0]?.threads).toEqual([
    {
      id: "thread1",
      path: "a.ts",
      line: 4,
      side: "RIGHT",
      resolved: false,
      outdated: false,
      comments: [{ id: 9, author: "sam", body: "Hi", at: "today" }],
    },
  ]);
  expect(detail.pulls[0]?.assignees).toEqual([]);
  expect(detail.pulls[0]?.behind).toBe(false);
  expect((await service.run({ action: "summary", key }, access)).pulls[0]?.threads).toBeUndefined();
  expect((await service.run({ action: "reply", key, id: 8, body: "No" }, access)).error).toBe("changed");
  expect((await service.run({ action: "reply", key, id: 9, body: "Yes" }, access)).error).toBeNull();
  expect(writes.at(-1)).toBe('{"body":"Yes"}');
  expect((await service.run({ action: "resolve", key, id: "missing" }, access)).error).toBe("changed");
  expect((await service.run({ action: "resolve", key, id: "thread1" }, access)).error).toBeNull();
  expect(writes.at(-1)).toContain("resolveReviewThread");
  expect(() =>
    decodePullInput({ action: "line", key, path: "../a.ts", line: 1, side: "RIGHT", body: "x", sha }),
  ).toThrow();
  expect(() => decodePullInput({ action: "submit", key, event: "COMMENT", body: " ", sha })).toThrow();
  expect((await service.run({ action: "submit", key, event: "APPROVE", body: "", sha }, access)).error).toBeNull();
  expect(JSON.parse(writes.at(-1) ?? "")).toEqual({ commit_id: sha, body: "", event: "APPROVE" });
  expect((await service.run({ action: "close", key }, access)).error).toBeNull();
  expect(JSON.parse(writes.at(-1) ?? "")).toEqual({ state: "closed" });
  expect((await service.run({ action: "rerun", key, sha, run: 99 }, access)).error).toBe("changed");
  const failed = fixture(200, false, true, [
    { name: "Test", conclusion: "failure", html_url: "https://github.com/demo/test/actions/runs/42/job/1" },
  ]);
  expect((await failed.service.run({ action: "rerun", key, sha, run: 42 }, access)).error).toBeNull();
  expect(failed.writes).toHaveLength(1);
  expect(failed.calls.some((url) => url.includes("/actions/runs/42/rerun-failed-jobs"))).toBe(true);
  const behind = fixture(200, false, true, [], { mergeable_state: "behind" });
  expect((await behind.service.run({ action: "update", key, sha }, access)).error).toBeNull();
  expect(JSON.parse(behind.writes[0] ?? "")).toEqual({ expected_head_sha: sha });
  expect((await service.run({ action: "update", key, sha }, access)).error).toBe("changed");
  const closed = fixture(200, false, true, [], { state: "closed", merged: false });
  expect((await closed.service.run({ action: "reopen", key }, access)).error).toBeNull();
  expect((await closed.service.run({ action: "draft", key }, access)).error).toBe("changed");
});

it("expires cached reads for the relayed repository without fetching in the background", async () => {
  const { service, calls } = fixture();
  const read = () => service.run({ action: "summary", key }, access);
  await read();
  service.invalidate({ repository: { full_name: "other/test" } });
  await read();
  service.invalidate({ repository: { full_name: "Demo/Test" } });
  expect(calls).toHaveLength(2);
  await read();
  expect(calls).toHaveLength(4);
});
