/**
 * The answer to a guest of a shared room: a turn without tools that also gets nothing of this
 * computer. Codex sends `AGENTS.md` of its home folder in each thread and has no switch for it, so
 * with such a file a Codex agent does not answer.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentModelOption } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { AgentClient } from "../agent-client";
import { generateTextWithoutTools } from "./profile-generation";

const CODEX_INSTRUCTION_FILES = ["AGENTS.md", "AGENTS.override.md"];

/** Keys that keep skills, apps, folder paths and permission text out of a Codex thread. */
const CODEX_GUEST_CONFIG = {
  "skills.include_instructions": false,
  include_permissions_instructions: false,
  include_environment_context: false,
  include_collaboration_mode_instructions: false,
  include_apps_instructions: false,
};

/** Whether a Codex home has instructions. A file that cannot be read counts as present. */
const hasCodexInstructions = Effect.fnUntraced(function* (home: string) {
  for (const name of CODEX_INSTRUCTION_FILES) {
    const present = yield* Effect.promise(() =>
      readFile(join(home, name), "utf8").then(
        (text) => text.trim() !== "",
        (cause: unknown) => !(cause instanceof Error && "code" in cause && cause.code === "ENOENT"),
      ),
    );
    if (present) return true;
  }
  return false;
});

/** Null when the agent cannot answer without tools on this computer. */
export const generateGuestAnswer = Effect.fn("Agent.generateGuestAnswer")(function* (
  client: AgentClient,
  model: AgentModelOption,
  prompt: string,
  cancelled: () => boolean,
  /** The home folder of the account that `client` uses. Read only for Codex. */
  codexHome: string,
) {
  const codex = client.provider === "codex";
  if (codex && (yield* hasCodexInstructions(codexHome))) return null;
  return yield* generateTextWithoutTools(
    client,
    model,
    prompt,
    cancelled,
    undefined,
    "text",
    [],
    codex ? CODEX_GUEST_CONFIG : {},
  );
});
