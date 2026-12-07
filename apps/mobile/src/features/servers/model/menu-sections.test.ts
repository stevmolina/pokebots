import { describe, expect, it } from "vitest";
import type { DrawerToolId } from "./drawer-tools";
import { menuSectionOrder, moveMenuTool } from "./menu-sections";

const ALL: DrawerToolId[] = [
  "tasks",
  "rooms",
  "routines",
  "workflows",
  "marketplace",
  "usage",
  "library",
  "brain",
  "providers",
  "remoteDesktop",
  "members",
];

describe("menu sections", () => {
  it("groups the tools into Work, Tools and Machine settings, in the saved order", () => {
    expect(menuSectionOrder(ALL, [])).toEqual([
      { section: "work", ids: ["tasks", "rooms", "routines"] },
      { section: "tools", ids: ["workflows", "marketplace", "library", "brain", "remoteDesktop"] },
      { section: "machineSettings", ids: ["usage", "providers", "members"] },
    ]);
  });

  it("leaves out the unpinned tools and the ones the server does not have", () => {
    const sections = menuSectionOrder(["routines", "tasks", "usage", "providers"], ["providers"]);
    expect(sections.map((card) => card.ids)).toEqual([["routines", "tasks"], [], ["usage"]]);
  });
});

describe("moving a menu tool", () => {
  it("swaps the tool with its neighbour in the same card only", () => {
    const work: DrawerToolId[] = ["tasks", "rooms", "routines"];
    expect(moveMenuTool(ALL, work, "rooms", 1).slice(0, 3)).toEqual(["tasks", "routines", "rooms"]);
    expect(moveMenuTool(ALL, work, "rooms", -1).slice(0, 3)).toEqual(["rooms", "tasks", "routines"]);
  });

  it("skips tools of other cards that sit between them", () => {
    const settings: DrawerToolId[] = ["usage", "providers", "members"];
    const moved = moveMenuTool(ALL, settings, "providers", 1);
    expect(moved.indexOf("members")).toBe(ALL.indexOf("providers"));
    expect(moved.indexOf("providers")).toBe(ALL.indexOf("members"));
    expect(moved.indexOf("remoteDesktop")).toBe(ALL.indexOf("remoteDesktop"));
  });

  it("keeps the order at the ends of a card", () => {
    const work: DrawerToolId[] = ["tasks", "rooms", "routines"];
    expect(moveMenuTool(ALL, work, "tasks", -1)).toEqual(ALL);
    expect(moveMenuTool(ALL, work, "routines", 1)).toEqual(ALL);
  });
});
