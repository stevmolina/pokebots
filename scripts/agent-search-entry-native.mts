// Native part of scripts/agent-search-entry-e2e.ts, run by it with Bun. Bun resolves the mobile
// `@/` alias at run time; the Node type project does not, so this part stays a `.mts` run by Bun.
// Checks the real native search model and the shared mention ranker that Home `@` uses.
import assert from "node:assert/strict";
import { rankAgentMentions } from "@pokebots/contracts/agent-mention-rank";
import { mobileSearchView } from "../apps/mobile/src/features/search/model/mobile-search";
import type { MobileAgent } from "../apps/mobile/src/features/workspace/model/workspace-types";

function agent(id: string, serverId: string, name: string, title = ""): MobileAgent {
  return {
    id,
    serverId,
    name,
    title,
    description: "",
    preview: "",
    updatedLabel: "",
    updatedAt: null,
    avatarSeed: id,
    avatarHue: null,
    avatarColor: null,
  };
}
const local = agent("notes", "local", "Notes", "Local tools");
const remote = agent("mapper", "remote", "Tools & Workflows Mapper", "AI tools and workflow mapping guide");
const accent = agent("planner", "local", "Café Planner");
const known: MobileAgent[] = [local, accent, remote];
function nativeGlobal(query: string) {
  return mobileSearchView({
    query,
    filter: "agents",
    reader: { memberId: null, accountUserId: null },
    agents: [local, accent],
    searchAgents: known,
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
  rankAgentMentions(known, "workflows").map((entry) => entry.id),
  ["mapper"],
);
assert.deepEqual(
  rankAgentMentions(known, "tool").map((entry) => entry.id),
  ["mapper", "notes"],
);
// All: every agent shows before the user types; "Go to" places show only for a typed name.
const many = Array.from({ length: 12 }, (_, index) => agent(`helper-${index}`, "local", `Helper ${index + 1}`));
function nativeAll(query: string, filter: "all" | "settings" = "all") {
  return ids(
    mobileSearchView({
      query,
      filter,
      reader: { memberId: null, accountUserId: null },
      agents: many,
      channels: [],
      settings: [
        { id: "profile", title: "Profile", detail: "Settings" },
        { id: "settingsHome", title: "Settings", detail: "", goTo: true },
        { id: "addAgent", title: "Add agent", detail: "", goTo: true },
      ],
      messages: { status: "idle" },
      files: { status: "idle" },
      routines: { status: "idle", items: [] },
    }),
  );
}
assert.deepEqual(
  nativeAll(""),
  many.map((entry) => entry.id),
);
assert.deepEqual(nativeAll("settings"), ["setting:settingsHome", "setting:profile"]);
assert.deepEqual(nativeAll("add agent"), ["setting:addAgent"]);
assert.deepEqual(nativeAll("", "settings"), ["setting:profile"]);
assert.equal(nativeAll("helper").length, 8);
process.stdout.write("native ok\n");
