/**
 * Which model writes the answer to a guest of a shared room. An agent whose own provider cannot run
 * without tools still answers: another signed-in provider of this server writes the text, under the
 * name of the agent. No provider gets a tool, whichever one writes.
 */
import type { AgentModelChoice, AgentModelOption, AgentSummary } from "@pokebots/contracts/ipc";
import { PICKER_PROVIDERS } from "@pokebots/contracts/ipc";
import { createPokebotsLogger } from "@pokebots/logging";
import { Effect, Result } from "effect";
import type { AgentProvider } from "../agent-client";
import { startingModel } from "./model-choice";

const logger = createPokebotsLogger("guest-provider");

/**
 * The providers whose side turn starts with no tools at all. A guest answer also gets no instruction
 * file of this computer: see `generateGuestAnswer`.
 */
const TOOL_FREE_PROVIDERS: ReadonlySet<AgentProvider> = new Set([
  "codex",
  "claude",
  "pi",
  "inception",
  "deepseek",
  "openrouter",
]);

/** The model of the agent and at most two others: an outage does not make a guest wait for each provider. */
const GUEST_MODEL_TRIES = 3;

type GuestAgent = Pick<AgentSummary, "provider" | "model" | "providerAccountId">;

/** The models that can answer for `agent` without tools, its own first. */
function guestModels(
  agent: GuestAgent,
  models: readonly AgentModelOption[],
  ready: (choice: AgentModelChoice) => boolean,
): AgentModelChoice[] {
  const own: AgentModelChoice[] = TOOL_FREE_PROVIDERS.has(agent.provider)
    ? [{ provider: agent.provider, model: agent.model, providerAccountId: agent.providerAccountId }]
    : [];
  const others = PICKER_PROVIDERS.flatMap((provider) => {
    if (provider === agent.provider || !TOOL_FREE_PROVIDERS.has(provider)) return [];
    const model = startingModel(provider, [...models], { provider, model: null });
    const choice = model && { provider, model: model.id };
    return choice && ready(choice) ? [choice] : [];
  });
  return [...own, ...others].slice(0, GUEST_MODEL_TRIES);
}

/**
 * The first answer that a model gives. Null when no provider of this server can run without tools;
 * the last failure when one can, and none answered.
 */
export const answerForGuest = Effect.fn("Agent.answerForGuest")(function* <E>(
  agent: GuestAgent,
  port: {
    models: readonly AgentModelOption[];
    /** Whether the provider is signed in and no spent plan holds the model. */
    ready: (choice: AgentModelChoice) => boolean;
    /** Null when the model cannot run without tools on this computer. */
    answer: (choice: AgentModelChoice) => Effect.Effect<string | null, E>;
  },
) {
  let failure: E | null = null;
  for (const choice of guestModels(agent, port.models, port.ready)) {
    const answer = yield* Effect.result(port.answer(choice));
    if (Result.isFailure(answer)) {
      failure = answer.failure;
      logger.warn("A model could not answer a guest.", { provider: choice.provider, error: String(failure) });
    } else if (answer.success !== null) return answer.success;
  }
  return failure === null ? null : yield* Effect.fail(failure);
});
