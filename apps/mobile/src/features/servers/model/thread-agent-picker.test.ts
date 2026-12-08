import { describe, expect, it } from "vitest";
import type { MobileAgent } from "../../workspace/model/workspace-types";
import { matchNewThreadAgents } from "./thread-agent-picker";

const agent = (id: string, name: string, title = "", description = ""): MobileAgent => ({
  id,
  serverId: "s",
  name,
  title,
  description,
  preview: "",
  updatedLabel: "",
  updatedAt: null,
  avatarSeed: id,
  avatarHue: null,
  avatarColor: null,
});

const agents = [
  agent("content", "Content", "X and LinkedIn content", "Writes posts"),
  agent("mapper", "Tools & Workflows Mapper", "Maps tools", "Finds the right tool"),
  agent("asado", "Asado Argentino", "Parrilla planner", "Lista de compras"),
];

describe("matchNewThreadAgents", () => {
  it("lists every agent with no search", () => {
    expect(matchNewThreadAgents(agents, "  ")).toEqual(agents);
  });

  it("puts the agent the name starts with first", () => {
    expect(matchNewThreadAgents(agents, "cont").map((item) => item.id)).toEqual(["content"]);
  });

  it("finds an agent by a word of its title", () => {
    expect(matchNewThreadAgents(agents, "parrilla").map((item) => item.id)).toEqual(["asado"]);
  });

  it("reads & as and, as the home search does", () => {
    expect(matchNewThreadAgents(agents, "tools and workflows").map((item) => item.id)).toEqual(["mapper"]);
  });

  it("lists nothing when no agent answers", () => {
    expect(matchNewThreadAgents(agents, "zebra")).toEqual([]);
  });
});
