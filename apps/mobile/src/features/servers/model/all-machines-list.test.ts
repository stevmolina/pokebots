import type { SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import { describe, expect, it, vi } from "vitest";
import { snoozeKey } from "../../workspace/model/sidebar-layout";
import type { MobileAgent } from "../../workspace/model/workspace-types";
import { allMachinesItems } from "./all-machines-list";

// The app's text store reads native modules; the list gets its `t` as an argument.
vi.mock("@/shared/lib/text", () => ({ currentText: () => ({ t: (key: string) => key }) }));

const agent = (serverId: string, id: string): MobileAgent => ({
  id,
  serverId,
  name: id,
  title: "",
  description: "",
  preview: "",
  updatedLabel: "",
  updatedAt: "2026-12-01T00:00:00Z",
  avatarSeed: id,
  avatarHue: null,
  avatarColor: null,
});

const layout: SidebarLayoutSnapshot = {
  revision: 1,
  sections: [{ id: "work", name: "Work" }],
  order: ["work", "unassigned"],
  agentAssignments: { builder: "work" },
  agentOrder: [],
};

const state = {
  waiting: new Set([snoozeKey("a", "asker")]),
  working: new Set([snoozeKey("b", "runner")]),
  unread: new Set(["builder"]),
  snoozes: {},
  now: 0,
  collapsed: new Set<string>(),
};

const machines = [
  { serverId: "a", layout, agents: [agent("a", "asker"), agent("a", "builder"), agent("a", "idle")] },
  { serverId: "b", layout: null, agents: [agent("b", "runner")] },
];

const keys = (collapsed: string[] = []) =>
  allMachinesItems(machines, { ...state, collapsed: new Set(collapsed) }).map((item) => item.key);

describe("allMachinesItems", () => {
  it("puts each agent of every server in one group, with no server headings", () => {
    expect(keys()).toEqual([
      "heading:waiting",
      `lane:${snoozeKey("a", "asker")}`,
      "heading:working",
      `lane:${snoozeKey("b", "runner")}`,
      "heading:done",
      `lane:${snoozeKey("a", "builder")}`,
      "heading:settled",
      `agent:${snoozeKey("a", "idle")}`,
    ]);
  });

  it("keeps the heading and the count of a closed group", () => {
    expect(keys(["done"])).not.toContain(`lane:${snoozeKey("a", "builder")}`);
    const items = allMachinesItems(machines, { ...state, collapsed: new Set(["done"]) });
    expect(items.find((item) => item.key === "heading:done")).toMatchObject({ count: 1 });
  });
});
