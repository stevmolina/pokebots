import type { AgentModelOption, AgentProviderId } from "@pokebots/contracts/ipc";
import { describe, expect, it } from "vitest";
import { modelSheetProviders, modelSheetRows, shortModelName } from "./model-sheet";

function model(provider: AgentProviderId, id: string, name: string, listing?: "new" | "older"): AgentModelOption {
  return {
    provider,
    id,
    name,
    description: "",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium"],
    ...(listing ? { listing } : {}),
  };
}

const MODELS = [
  model("claude", "opus-5-5", "Claude Opus 5.5", "new"),
  model("claude", "sonnet-5-5", "Claude Sonnet 5.5"),
  model("claude", "opus-5", "Claude Opus 5", "older"),
  model("claude", "sonnet-5", "Claude Sonnet 5", "older"),
  model("codex", "gpt-6.2-sol", "GPT-6.2 Sol"),
  model("codex", "gpt-5", "GPT-5", "older"),
];

describe("model sheet providers", () => {
  it("puts the agent's provider first, then the others in the picker order", () => {
    expect(modelSheetProviders(MODELS, "codex")).toEqual(["codex", "claude"]);
    expect(modelSheetProviders(MODELS, "claude")).toEqual(["claude", "codex"]);
  });

  it("keeps the agent's provider even when it lists no model", () => {
    expect(modelSheetProviders(MODELS, "grok")).toEqual(["grok", ...modelSheetProviders(MODELS, "claude")]);
  });
});

describe("model sheet rows", () => {
  it("lists the chosen provider with the agent's model first and the older models folded", () => {
    const rows = modelSheetRows(MODELS, {
      provider: "claude",
      selection: { provider: "claude", id: "sonnet-5-5" },
      search: "",
    });
    expect(rows.selected?.id).toBe("sonnet-5-5");
    expect(rows.main.map((option) => option.id)).toEqual(["opus-5-5"]);
    expect(rows.older.map((option) => option.id)).toEqual(["opus-5", "sonnet-5"]);
  });

  it("never folds the agent's model, even when it is older", () => {
    const rows = modelSheetRows(MODELS, {
      provider: "claude",
      selection: { provider: "claude", id: "opus-5" },
      search: "",
    });
    expect(rows.selected?.id).toBe("opus-5");
    expect(rows.older.map((option) => option.id)).toEqual(["sonnet-5"]);
  });

  it("has no check on another provider's chip", () => {
    const rows = modelSheetRows(MODELS, {
      provider: "codex",
      selection: { provider: "claude", id: "opus-5-5" },
      search: "",
    });
    expect(rows.selected).toBeUndefined();
    expect(rows.main.map((option) => option.id)).toEqual(["gpt-6.2-sol"]);
    expect(rows.older.map((option) => option.id)).toEqual(["gpt-5"]);
  });

  it("shows every model when a provider has only older ones", () => {
    const rows = modelSheetRows([model("grok", "g1", "Grok 1", "older"), model("grok", "g2", "Grok 2", "older")], {
      provider: "grok",
      selection: { provider: "claude", id: "opus-5-5" },
      search: "",
    });
    expect(rows.main.map((option) => option.id)).toEqual(["g1", "g2"]);
    expect(rows.older).toEqual([]);
  });

  it("searches every provider and folds nothing", () => {
    const rows = modelSheetRows(MODELS, {
      provider: "codex",
      selection: { provider: "claude", id: "opus-5-5" },
      search: "  OPUS ",
    });
    expect(rows.selected?.id).toBe("opus-5-5");
    expect(rows.main.map((option) => option.id)).toEqual(["opus-5"]);
    expect(rows.older).toEqual([]);
  });

  it("matches every word of the search, in the name, the id or the provider", () => {
    const rows = modelSheetRows(MODELS, {
      provider: "claude",
      selection: { provider: "claude", id: "x" },
      search: "claude 5.5",
    });
    expect(rows.main.map((option) => option.id)).toEqual(["opus-5-5", "sonnet-5-5"]);
    expect(
      modelSheetRows(MODELS, { provider: "claude", selection: { provider: "claude", id: "x" }, search: "gpt-5" }).main,
    ).toHaveLength(1);
  });
});

describe("short model names", () => {
  it("drops the provider word as desktop does", () => {
    expect(shortModelName({ provider: "claude", name: "Claude Opus 5.5" })).toBe("Opus 5.5");
    expect(shortModelName({ provider: "codex", name: "GPT-6.2 Sol" })).toBe("GPT-6.2 Sol");
    expect(shortModelName({ provider: "claude", name: "Claude " })).toBe("Claude ");
  });
});
