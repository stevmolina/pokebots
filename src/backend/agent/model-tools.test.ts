// A new agent that has no backup models gets one ready model of each other provider, so a spent
// plan moves it on instead of freezing it.
import type { AgentModelChoice, AgentModelOption } from "@pokebots/contracts/ipc";
import { AGENT_PROVIDERS, defaultProviderModel } from "@pokebots/contracts/ipc";
import { describe, expect, it } from "vitest";
import type { AgentProvider } from "../agent-client";
import { defaultBackupModels } from "./model-tools";

/** One model for each provider: its default, and one more that the default must win over. */
function modelsOf(provider: AgentProvider): AgentModelOption[] {
  const option = (id: string): AgentModelOption => ({
    provider,
    id,
    name: id,
    description: "",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: ["medium"],
  });
  return [option("other-model"), option(defaultProviderModel(provider))];
}

const readyOn =
  (...providers: AgentProvider[]) =>
  (choice: AgentModelChoice) =>
    providers.includes(choice.provider);

describe("defaultBackupModels", () => {
  it("orders the default model of each ready provider as codex, claude, grok, antigravity", () => {
    const backups = defaultBackupModels("pi", modelsOf, readyOn("antigravity", "grok", "claude", "codex"));
    expect(backups).toEqual({
      automatic: true,
      order: [
        { provider: "codex", model: defaultProviderModel("codex") },
        { provider: "claude", model: defaultProviderModel("claude") },
        { provider: "grok", model: defaultProviderModel("grok") },
        { provider: "antigravity", model: defaultProviderModel("antigravity") },
      ],
    });
  });

  it("leaves out the agent's own provider and the providers that are not ready", () => {
    const backups = defaultBackupModels("codex", modelsOf, readyOn("codex", "claude", "grok"));
    expect(backups?.order.map((choice) => choice.provider)).toEqual(["claude", "grok"]);
  });

  it("never adds another provider, even a ready one", () => {
    const backups = defaultBackupModels("codex", modelsOf, readyOn("cursor", "claude", "opencode"));
    expect(backups?.order.map((choice) => choice.provider)).toEqual(["claude"]);
    expect(defaultBackupModels("codex", modelsOf, readyOn("cursor", "opencode"))).toBeNull();
  });

  it("gives no backups when no other provider is ready", () => {
    expect(defaultBackupModels("claude", modelsOf, readyOn("claude"))).toBeNull();
    expect(defaultBackupModels("claude", modelsOf, () => false)).toBeNull();
  });

  it("skips a provider that lists no model", () => {
    const backups = defaultBackupModels(
      "codex",
      (provider) => (provider === "claude" ? [] : modelsOf(provider)),
      readyOn("claude", "grok"),
    );
    expect(backups?.order.map((choice) => choice.provider)).toEqual(["grok"]);
  });

  it("keeps at most the four default providers", () => {
    const backups = defaultBackupModels("pi", modelsOf, (choice) => AGENT_PROVIDERS.includes(choice.provider));
    expect(backups?.order.length).toBe(4);
  });
});
