import type { SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import type { MobileTranslate } from "@pokebots/i18n/mobile";
import { describe, expect, it, vi } from "vitest";
import { snoozeKey } from "../../workspace/model/sidebar-layout";
import type { MobileAgent } from "../../workspace/model/workspace-types";
import { type AllMachinesItem, allMachinesFolderKey, allMachinesItems } from "./all-machines-list";

// The app's text store reads native modules; the list gets its `t` as an argument.
vi.mock("@/shared/lib/text", () => ({ currentText: () => ({ t: (key: string) => key }) }));

const t: MobileTranslate = (key, ..._rest: unknown[]) => key;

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

const layoutFor = (assignments: Record<string, string>): SidebarLayoutSnapshot => ({
  revision: 1,
  sections: [{ id: "work", name: "Work" }],
  order: ["work", "unassigned"],
  agentAssignments: assignments,
  agentOrder: [],
});

const layout = layoutFor({ builder: "work" });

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

const keys = (items: AllMachinesItem[]) => items.map((item) => item.key);
const list = (collapsed: string[] = []) => allMachinesItems(machines, { ...state, collapsed: new Set(collapsed) }, t);

describe("allMachinesItems", () => {
  it("puts each agent of every server in one lane, with no server headings", () => {
    expect(keys(list())).toEqual([
      "heading:waiting",
      `lane:${snoozeKey("a", "asker")}`,
      "heading:working",
      `lane:${snoozeKey("b", "runner")}`,
      "heading:done",
      `lane:${snoozeKey("a", "builder")}`,
      "divider:lanes-folders",
      "folder:unassigned",
      `agent:${snoozeKey("a", "idle")}`,
    ]);
  });

  it("hides a folder whose chats are all in lanes", () => {
    expect(keys(list())).not.toContain("folder:Work");
  });

  it("keeps the heading and the count of a closed lane", () => {
    expect(keys(list(["done"]))).not.toContain(`lane:${snoozeKey("a", "builder")}`);
    expect(list(["done"]).find((item) => item.key === "heading:done")).toMatchObject({ count: 1 });
  });

  it("merges folders with the same path across machines, with no machine headings", () => {
    const merged = allMachinesItems(
      [
        { serverId: "a", layout: layoutFor({ one: "work" }), agents: [agent("a", "one")] },
        { serverId: "b", layout: layoutFor({ two: "work" }), agents: [agent("b", "two")] },
      ],
      { ...state, waiting: new Set(), working: new Set(), unread: new Set() },
      t,
    );
    expect(keys(merged)).toEqual(["folder:Work", `agent:${snoozeKey("a", "one")}`, `agent:${snoozeKey("b", "two")}`]);
    expect(merged.find((item) => item.key === "folder:Work")).toMatchObject({
      title: "Work",
      count: 2,
      collapsed: false,
    });
  });

  it("merges the chats in no folder into one Agents group", () => {
    const merged = allMachinesItems(
      [
        { serverId: "a", layout: layoutFor({}), agents: [agent("a", "one")] },
        { serverId: "b", layout: null, agents: [agent("b", "two")] },
      ],
      { ...state, waiting: new Set(), working: new Set(), unread: new Set() },
      t,
    );
    expect(keys(merged)).toEqual([
      "folder:unassigned",
      `agent:${snoozeKey("a", "one")}`,
      `agent:${snoozeKey("b", "two")}`,
    ]);
    expect(merged.find((item) => item.key === "folder:unassigned")).toMatchObject({
      title: "mobile.workspace.section.agents",
      count: 2,
    });
  });

  it("keeps the header of a closed folder and hides its chats", () => {
    const items = allMachinesItems(
      [{ serverId: "a", layout: layoutFor({ one: "work" }), agents: [agent("a", "one")] }],
      {
        ...state,
        waiting: new Set(),
        working: new Set(),
        unread: new Set(),
        collapsed: new Set([allMachinesFolderKey("Work")]),
      },
      t,
    );
    expect(keys(items)).toEqual(["folder:Work"]);
    expect(items.find((item) => item.key === "folder:Work")).toMatchObject({ count: 1, collapsed: true });
  });

  it("shows no divider without lanes", () => {
    const items = allMachinesItems(
      [{ serverId: "a", layout: layoutFor({ one: "work" }), agents: [agent("a", "one")] }],
      { ...state, waiting: new Set(), working: new Set(), unread: new Set() },
      t,
    );
    expect(keys(items)).toEqual(["folder:Work", `agent:${snoozeKey("a", "one")}`]);
  });
});
