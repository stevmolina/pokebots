// Fixture for scripts/agent-search-entry-e2e.ts: the real shared search palette in new-session mode and the real
// merged "All machines" list, with synthetic agents on two servers. Both servers hold an agent
// with the id "mapper", as a server copied from another does.

import type { AgentProfile } from "@pokebots/ui/data";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { GlobalSearch } from "../packages/ui/src/components/GlobalSearch";
import { indexSearchAgents, matchingAgents } from "../packages/ui/src/components/global-search-model";
import { normalizedSearchText } from "../packages/ui/src/components/global-search-text";
import {
  type AllMachinesSource,
  machineAgentTarget,
  mergeAllMachinesSidebar,
} from "../src/renderer/src/features/servers/all-machines-sidebar";

function profile(id: string, name: string, title = "", description = ""): AgentProfile {
  return {
    id,
    name,
    title,
    description,
    notifications: true,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId: null,
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
    time: "",
    preview: "",
  };
}

const target = profile("mapper", "Tools & Workflows Mapper", "AI tools and workflow mapping guide");
const localAgents = [
  profile("lab", "Resorsi Lab", "Internal tools & Slack demos at Resorsi"),
  profile("package", "Package", "Bundled AI tools proposal partner"),
  profile("ambassador", "Codex Ambassador", "Codex & AI agents content and ambassador prep", "Use tools."),
  profile("sales", "Manuel Sales", "Sales tools prototypes & feasibility partner"),
  target,
  profile("flights", "Flights", "Finds affordable flights and helps book them", "Use tools."),
  profile("accent", "Café Planner"),
];
const remoteAgents = [profile("mapper", "Overseas Agent")];
const moreAgents = Array.from({ length: 14 }, (_, index) => profile(`helper-${index}`, `Helper ${index + 1}`));

const sources: AllMachinesSource[] = [
  { serverId: "local", agents: localAgents, agentStates: {}, agentMoods: {}, layout: null },
  { serverId: "remote", agents: remoteAgents, agentStates: {}, agentMoods: {}, layout: null },
];
const merged = mergeAllMachinesSidebar({ sources, activeServerId: "local", filter: null });

function Fixture() {
  const [picked, setPicked] = createSignal("");
  const [open, setOpen] = createSignal(true);
  const scenario = new URLSearchParams(location.search).get("view");
  const agents = scenario === "long" ? moreAgents : merged.agents;
  return (
    <>
      <output id="picked">{picked()}</output>
      {["tool", "tools and workflows", "tools workflows", "overseas agent", "cafe"].map((query) => (
        <output id={`global-${query.replaceAll(" ", "-")}`}>
          {matchingAgents(indexSearchAgents(merged.agents), normalizedSearchText(query))
            .map((item) => item.agent.name)
            .join("|")}
        </output>
      ))}
      <GlobalSearch
        open={open()}
        mode="newSession"
        agents={agents}
        onOpenChange={setOpen}
        onSelectAgent={() => undefined}
        onSelectMessage={() => undefined}
        onNewSession={(rowId) => {
          if (scenario === "long") {
            setPicked(rowId);
            return;
          }
          const targetRef = machineAgentTarget({ merged, rowId, activeServerId: "local" });
          setPicked(`${targetRef.serverId}:${targetRef.agentId}`);
        }}
      />
    </>
  );
}

render(() => <Fixture />, document.body);
