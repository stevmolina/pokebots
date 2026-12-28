import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { TEAM_CURRENT_CAPABILITIES } from "@pokebots/contracts/team-protocol/current";
import { decodePullInput, PULLS_CAPABILITY, PULLS_ROUTE } from "@pokebots/contracts/team-protocol/pulls-v1";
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
function fixture(status = 200, drop = false, trusted = true, checks: object[] = []) {
  const calls: string[] = [];
  const writes: string[] = [];
  const authenticated: boolean[] = [];
  const service = new ChatPulls(
    {
      connectionToken: () => Effect.succeed("fixture"),
      fetch: async (url, init) => {
        calls.push(String(url));
        authenticated.push(new Headers(init?.headers).has("authorization"));
        if (status !== 200) return new Response("", { status });
        if (init?.body) {
          writes.push(String(init.body));
          if (drop) throw new Error("offline");
          return Response.json({ merged: true, data: {} });
        }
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
            mergeable_state: "clean",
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
  expect(calls).toHaveLength(4);
  await service.run({ action: "files", key }, access);
  expect(calls).toHaveLength(5);
  expect(calls[4]).toContain("/files?");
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
