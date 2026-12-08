import type { SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import { mobileTranslateFor } from "@pokebots/i18n/mobile";
import { describe, expect, it, vi } from "vitest";
import { snoozeKey } from "../../workspace/model/sidebar-layout";
import type { MobileAgent } from "../../workspace/model/workspace-types";
import { allMachinesItems } from "./all-machines-list";

// The app's text store reads native modules; the list gets its `t` as an argument.
vi.mock("@/shared/lib/text", () => ({ currentText: () => ({ t: (key: string) => key }) }));

const t = mobileTranslateFor("en");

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
  order: "manual" as const,
};

const machines = (collapsed: string[] = []) => [
  {
    serverId: "a",
    layout,
    agents: [agent("a", "asker"), agent("a", "builder")],
    collapsedSectionIds: new Set(collapsed),
  },
  { serverId: "b", layout: null, agents: [agent("b", "runner")], collapsedSectionIds: new Set<string>() },
];

const keys = (collapsed?: string[]) => allMachinesItems(machines(collapsed), state, t).map((item) => item.key);

describe("allMachinesItems", () => {
  it("puts the groups of all servers above each server's folders", () => {
    expect(keys()).toEqual([
      "heading:waiting",
      `lane:${snoozeKey("a", "asker")}`,
      "heading:working",
      `lane:${snoozeKey("b", "runner")}`,
      "heading:done",
      `lane:${snoozeKey("a", "builder")}`,
      "machine:a",
      "folder:a:work",
      `agent:${snoozeKey("a", "builder")}`,
      "folder:a:unassigned",
      `agent:${snoozeKey("a", "asker")}`,
      "machine:b",
      `agent:${snoozeKey("b", "runner")}`,
    ]);
  });

  it("hides the chats of a closed folder and counts its unread chats", () => {
    expect(keys(["work"])).not.toContain(`agent:${snoozeKey("a", "builder")}`);
    const folder = allMachinesItems(machines(["work"]), state, t).find((item) => item.key === "folder:a:work");
    expect(folder).toMatchObject({ count: 1, collapsed: true, unread: 1 });
  });
});
