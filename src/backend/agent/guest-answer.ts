/**
 * The answer to a guest of a shared room: a turn without tools that also gets nothing of this
 * computer. Codex sends `AGENTS.md` of its home folder in each thread and has no switch for it. So
 * when that home has instructions, the turn runs in a new, empty home that holds only the sign-in.
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentModelOption } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { Effect } from "effect";
import type { AgentClient } from "../agent-client";
import { generateTextWithoutTools, type ToollessMode } from "./profile-generation";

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

/**
 * The sign-in of a Codex home for one short turn. It has no refresh token: a refresh from the copy
 * would replace the token of the real home and sign it out. Null when the home keeps no sign-in file,
 * such as a sign-in in the keychain.
 */
async function guestSignIn(home: string): Promise<string | null> {
  try {
    const auth = JSON.parse(await readFile(join(home, "auth.json"), "utf8"));
    if (!isDynamicRecord(auth)) return null;
    return JSON.stringify(
      isDynamicRecord(auth.tokens) ? { ...auth, tokens: { ...auth.tokens, refresh_token: "" } } : auth,
    );
  } catch {
    return null;
  }
}

/** A new home folder with only the sign-in, or null. The caller removes it. */
const makeGuestHome = (home: string) =>
  Effect.promise(async () => {
    const signIn = await guestSignIn(home);
    if (signIn === null) return null;
    const folder = await mkdtemp(join(tmpdir(), "openbot-guest-"));
    try {
      await writeFile(join(folder, "auth.json"), signIn, { mode: 0o600 });
      return folder;
    } catch {
      await rm(folder, { recursive: true, force: true });
      return null;
    }
  });

/** Null when the agent cannot answer without tools on this computer. */
export const generateGuestAnswer = Effect.fn("Agent.generateGuestAnswer")(function* <A, E, R>(input: {
  codex: boolean;
  /** The home folder of the agent's Codex account. Read only for Codex. */
  codexHome: string;
  /** Runs `generate` on a new client. `codexHome` replaces the home folder of the account. */
  run: (
    codexHome: string | undefined,
    generate: (client: AgentClient, cancelled: () => boolean) => ReturnType<typeof generateTextWithoutTools>,
  ) => Effect.Effect<A, E, R>;
  model: AgentModelOption;
  prompt: string;
  /** `webSearch` gives the turn the web search of Codex and no other tool. */
  mode?: Extract<ToollessMode, "text" | "webSearch">;
}) {
  const turn = (client: AgentClient, cancelled: () => boolean) =>
    generateTextWithoutTools(
      client,
      input.model,
      input.prompt,
      cancelled,
      undefined,
      input.mode ?? "text",
      [],
      input.codex ? CODEX_GUEST_CONFIG : {},
    );
  if (!input.codex || !(yield* hasCodexInstructions(input.codexHome))) return yield* input.run(undefined, turn);
  return yield* Effect.acquireUseRelease(
    makeGuestHome(input.codexHome),
    (home) => (home === null ? Effect.succeed(null) : input.run(home, turn)),
    (home) =>
      home === null
        ? Effect.void
        : Effect.promise(() =>
            rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}),
          ),
  );
});
