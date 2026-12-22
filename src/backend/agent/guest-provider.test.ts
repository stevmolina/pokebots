import type { AgentModelChoice, AgentModelOption, AgentSummary } from "@pokebots/contracts/ipc";
import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import { answerForGuest } from "./guest-provider";

const option = (provider: AgentModelOption["provider"], id: string): AgentModelOption => ({
  provider,
  id,
  name: id,
  description: "",
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: ["medium"],
});
const models = [option("grok", "grok-4"), option("codex", "gpt-5"), option("claude", "sonnet")];
const agent = (
  provider: AgentSummary["provider"],
  model: string,
  providerAccountId?: string,
): Parameters<typeof answerForGuest>[0] => ({ provider, model, ...(providerAccountId ? { providerAccountId } : {}) });

/** What each provider does: text, null for "cannot run without tools here", or a failure. */
async function run(
  from: Parameters<typeof answerForGuest>[0],
  results: Partial<Record<AgentModelChoice["provider"], string | null | Error>>,
) {
  const tried: AgentModelChoice[] = [];
  const exit = await Effect.runPromiseExit(
    answerForGuest(from, {
      models,
      ready: (choice) => choice.provider in results,
      answer: (choice) => {
        tried.push(choice);
        const result = results[choice.provider] ?? null;
        return result instanceof Error ? Effect.fail(result) : Effect.succeed(result);
      },
    }),
  );
  return {
    answer: Exit.isSuccess(exit) ? exit.value : "FAILED",
    tried: tried.map((choice) => choice.provider),
    all: tried,
  };
}

describe("who writes a guest answer", () => {
  it("is the agent's own model, on its own account", async () => {
    const result = await run(agent("codex", "gpt-5", "work"), { codex: "own", claude: "other" });
    expect(result.answer).toBe("own");
    expect(result.all).toEqual([{ provider: "codex", model: "gpt-5", providerAccountId: "work" }]);
  });

  it("is never a provider with tools of its own, also when it is the agent's", async () => {
    expect(await run(agent("grok", "grok-4"), { grok: "with tools", claude: "safe" })).toMatchObject({
      answer: "safe",
      tried: ["claude"],
    });
    expect(await run(agent("grok", "grok-4"), { grok: "with tools" })).toMatchObject({ answer: null, tried: [] });
  });

  it("is the next provider when one cannot run without tools here, or fails", async () => {
    expect((await run(agent("codex", "gpt-5"), { codex: null, claude: "other" })).answer).toBe("other");
    expect((await run(agent("codex", "gpt-5"), { codex: new Error("down"), claude: "other" })).answer).toBe("other");
  });

  it("is nobody, as a failure and not as a refusal, when each one failed", async () => {
    expect((await run(agent("codex", "gpt-5"), { codex: new Error("down") })).answer).toBe("FAILED");
    expect((await run(agent("codex", "gpt-5"), { codex: null })).answer).toBeNull();
  });
});
