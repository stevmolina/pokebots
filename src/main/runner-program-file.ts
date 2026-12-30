// The one file of a headless runner (`runner.js`): which commit it was built from, and whether this
// process can replace it. The supervisor and the build script load this file, so it imports nothing heavy.
import { accessSync, constants, existsSync, lstatSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  isRunnerRevision,
  type RunnerProgramFailure,
  type RunnerProgramKind,
} from "@pokebots/contracts/team-protocol/session-runner-v2";

/** `scripts/build-runner.ts` compiles this text and the commit into the program. */
export const RUNNER_REVISION_PREFIX = "pokebots-runner-build:";

export interface RunnerProgram {
  readonly path: string;
  readonly kind: RunnerProgramKind;
  readonly revision: string | null;
  /** The update that did not take, from the supervisor. */
  readonly failed: { readonly id: string; readonly reason: RunnerProgramFailure } | null;
}

/** The commit in the bytes of a runner program, or null for a file that names none. */
export function runnerProgramRevision(content: Buffer): string | null {
  for (let at = content.indexOf(RUNNER_REVISION_PREFIX); at >= 0; ) {
    const start = at + RUNNER_REVISION_PREFIX.length;
    const revision = content.toString("latin1", start, start + 40);
    if (isRunnerRevision(revision)) return revision;
    at = content.indexOf(RUNNER_REVISION_PREFIX, start);
  }
  return null;
}

/** The commit of the program that runs now. A run from source has none. */
function ownRevision(): string | null {
  const revision = process.env.POKEBOTS_RUNNER_BUILD?.slice(RUNNER_REVISION_PREFIX.length);
  return isRunnerRevision(revision) ? revision : null;
}

function programKind(path: string): RunnerProgramKind {
  if (!path.endsWith(".js")) return "source";
  // A container gets its program from its image, and a package from its package manager or its app.
  if (process.env.OPENBOT_IMAGE_REVISION || existsSync("/.dockerenv") || existsSync("/run/.containerenv"))
    return "container";
  if (existsSync(join(dirname(path), "app.asar"))) return "package";
  // Windows keeps a running file locked.
  if (process.platform === "win32") return "read-only";
  try {
    accessSync(dirname(path), constants.W_OK);
    accessSync(path, constants.W_OK);
    const file = lstatSync(path);
    return file.isFile() && file.uid === process.getuid?.() ? "file" : "read-only";
  } catch {
    return "read-only";
  }
}

/** The program of this process. `path` is the real file, also while an update tries a file beside it. */
export function readRunnerProgram(script: string, failed: RunnerProgram["failed"] = null): RunnerProgram {
  let path = script;
  try {
    path = realpathSync(script);
  } catch {
    // The kind below says that the file cannot be replaced.
  }
  return { path, kind: programKind(path), revision: ownRevision(), failed };
}
