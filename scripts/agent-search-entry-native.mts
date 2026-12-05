// Native part of scripts/agent-search-entry-e2e.ts, run by it with Bun. Bun resolves the mobile
// `@/` alias at run time; the Node type project does not, so this part stays a `.mts` run by Bun.
// Checks the real native search model and the shared mention ranker that Home `@` uses.
import assert from "node:assert/strict";
import { rankAgentMentions } from "@pokebots/contracts/agent-mention-rank";
import { mobileSearchView } from "../apps/mobile/src/features/search/model/mobile-search";

const local = { id: "notes", serverId: "local", name: "Notes", title: "Local tools", description: "", preview: "" };
const remote = {
  id: "mapper",
  serverId: "remote",
  name: "Tools & Workflows Mapper",
  title: "AI tools and workflow mapping guide",
  description: "",
  preview: "",
};
const accent = { id: "planner", serverId: "local", name: "Café Planner", title: "", description: "", preview: "" };
const known = [local, accent, remote];
function nativeGlobal(query: string) {
  return mobileSearchView({
    query,
    filter: "agents",
    reader: { memberId: null, accountUserId: null },
    agents: [local, accent] as never[],
    searchAgents: known as never[],
    channels: [],
    settings: [],
    messages: { status: "idle" },
    files: { status: "idle" },
    routines: { status: "idle", items: [] },
  });
}
const ids = (view: ReturnType<typeof nativeGlobal>) =>
  view.sections.flatMap(({ results }) =>
    results.map((result) => (result.kind === "agent" ? result.agent.id : result.id)),
  );
assert.deepEqual(ids(nativeGlobal("tool")), ["mapper", "notes"]);
assert.deepEqual(ids(nativeGlobal("tools workflows")), ["mapper"]);
assert.deepEqual(ids(nativeGlobal("cafe")), ["planner"]);
assert.deepEqual(
  rankAgentMentions(known as never[], "workflows").map((agent) => agent.id),
  ["mapper"],
);
assert.deepEqual(
  rankAgentMentions(known as never[], "tool").map((agent) => agent.id),
  ["mapper", "notes"],
);
process.stdout.write("native ok\n");
