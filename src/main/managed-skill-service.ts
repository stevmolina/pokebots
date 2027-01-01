import { lstat, mkdir, readdir, readFile, realpath, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { agentProviderDescriptor } from "@pokebots/contracts/agent-providers";
import type { AgentSummary, InstalledSkill } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { LEGACY_SKILL_SLUGS } from "@pokebots/contracts/tool-names";
import { createPokebotsLogger, toLogValue } from "@pokebots/logging";
import { Effect, Result, Schema, Semaphore } from "effect";
import { parse as parseYaml } from "yaml";
import { causeHelpers } from "../backend/effect-boundary";
import { isMissingFileError } from "../backend/file-errors";
import { SKILL_OWNERSHIP_MARKER } from "../backend/home-skills";
import { isPathInside } from "../backend/path-containment";

const MANAGED_SKILL_SLUG = "pokebots-site-hosting";
export const SKILL_CREATOR_SKILL_SLUG = "pokebots-skill-creator";
export const DATA_SKILL_SLUG = "pokebots-data";
/** How to use the Second Brain and Rooms apps of the Apps marketplace, when they are connected. */
export const SECOND_BRAIN_SKILL_SLUG = "second-brain";
export const ROOMS_SKILL_SLUG = "rooms";
/** How Pokebots works, what features and tools exist, and how sessions and side threads coordinate. */
export const POKEBOTS_GUIDE_SKILL_SLUG = "pokebots-guide";
/** The skills Pokebots writes into every agent workspace. Add a new managed skill here too. */
export const MANAGED_SKILL_SLUGS: ReadonlySet<string> = new Set([
  MANAGED_SKILL_SLUG,
  SKILL_CREATOR_SKILL_SLUG,
  DATA_SKILL_SLUG,
  SECOND_BRAIN_SKILL_SLUG,
  ROOMS_SKILL_SLUG,
  POKEBOTS_GUIDE_SKILL_SLUG,
]);
export const OWNERSHIP_MARKER = SKILL_OWNERSHIP_MARKER;
/** The workspace skill folders Pokebots writes. Each provider reads at least one of them. */
export const MANAGED_SKILL_FOLDERS = [".agents/skills", ".claude/skills"] as const;

/** How many skills of one workspace are checked at a time. Each skill has two folders. */
const SKILL_COPY_CONCURRENCY = 2;

const logger = createPokebotsLogger("managed-skill-service");

interface SyncTargetsResult {
  collisions: string[];
  failures: { target: string; error: unknown }[];
}

export class ManagedSkillService {
  #content: string | null = null;
  /** The collisions and failures already reported since the start: a failed workspace is checked again. */
  readonly #reported = new Set<string>();

  constructor(
    private readonly sourcePath: string,
    private readonly reportCollision: (target: string) => void = (target) => {
      logger.warn(`Pokebots preserved an unowned managed-skill collision at ${target}.`);
    },
    private readonly reportFailure: (target: string, error: unknown) => void = (target, error) => {
      logger.error(`Pokebots could not synchronize the managed skill at ${target}.`, toLogValue(error));
    },
    private readonly slug = MANAGED_SKILL_SLUG,
  ) {}

  /** False when a copy failed. A skill of the user with the same name is a collision, not a failure. */
  syncAgent(agent: AgentSummary): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      const content = yield* Effect.result(this.content());
      if (Result.isFailure(content)) {
        this.#reportOnce(this.sourcePath, () => this.reportFailure(this.sourcePath, content.failure.cause));
        return false;
      }
      const result = yield* Effect.result(syncTargets(agent.workspacePath, content.success, this.slug));
      if (Result.isFailure(result)) {
        const { workspacePath } = agent;
        this.#reportOnce(workspacePath, () => this.reportFailure(workspacePath, result.failure.cause));
        return false;
      }
      this.reportResult(result.success);
      if (result.success.failures.length > 0) return false;
      const earlier = LEGACY_SKILL_SLUGS.get(this.slug);
      // Only after the new copy is in place, so the agent never has neither.
      if (earlier === undefined) return true;
      const removed = yield* Effect.result(removeOwnedSkill(agent.workspacePath, earlier));
      if (Result.isSuccess(removed)) return true;
      const { workspacePath } = agent;
      this.#reportOnce(`${workspacePath}:${earlier}`, () => this.reportFailure(workspacePath, removed.failure.cause));
      return false;
    });
  }

  private content(): Effect.Effect<string, ManagedSkillFailure> {
    return Effect.gen({ self: this }, function* () {
      if (this.#content !== null) return this.#content;
      const content = yield* managedIO(() => readFile(this.sourcePath, "utf8"));
      if (!content.startsWith(`---\nname: ${this.slug}\n`))
        return yield* new ManagedSkillFailure({ cause: new Error("The managed site hosting skill is invalid.") });
      this.#content = content;
      return content;
    });
  }

  private reportResult(result: SyncTargetsResult): void {
    for (const target of result.collisions) this.#reportOnce(target, () => this.reportCollision(target));
    for (const failure of result.failures)
      this.#reportOnce(failure.target, () => this.reportFailure(failure.target, failure.error));
  }

  #reportOnce(target: string, report: () => void): void {
    if (this.#reported.has(target)) return;
    this.#reported.add(target);
    report();
  }
}

/**
 * Keeps the bundled skills of each agent workspace current. A start does not wait for all workspaces:
 * `ensure` checks one workspace before its provider starts, and `ensureAll` checks the others later.
 */
export class ManagedSkillWorkspaces {
  readonly #workspaces = new Map<string, { path: string; current: boolean; lock: Semaphore.Semaphore }>();

  constructor(private readonly skills: readonly Pick<ManagedSkillService, "syncAgent">[]) {}

  /**
   * Returns when the skills of this workspace are current. The first call since the start does the work,
   * and a call that comes at the same time waits for it. A failed copy is tried again at the next call.
   */
  ensure(agent: AgentSummary): Effect.Effect<void> {
    return Effect.suspend(() => {
      let workspace = this.#workspaces.get(agent.id);
      if (workspace?.path !== agent.workspacePath) {
        workspace = { path: agent.workspacePath, current: false, lock: Semaphore.makeUnsafe(1) };
        this.#workspaces.set(agent.id, workspace);
      }
      const state = workspace;
      if (state.current) return Effect.void;
      return state.lock.withPermit(
        Effect.gen({ self: this }, function* () {
          if (state.current) return;
          const copied = yield* Effect.forEach(this.skills, (skill) => skill.syncAgent(agent), {
            concurrency: SKILL_COPY_CONCURRENCY,
          });
          state.current = copied.every(Boolean);
        }),
      );
    });
  }

  /** One workspace at a time, so the check does not compete with the chat for the disk. */
  ensureAll(agents: readonly AgentSummary[]): Effect.Effect<void> {
    return Effect.forEach(agents, (agent) => this.ensure(agent), { discard: true });
  }
}

const syncTargets = Effect.fn("ManagedSkill.syncTargets")(function* (
  workspacePath: string,
  content: string,
  slug: string,
) {
  const workspaceRoot = yield* managedIO(() => realpath(resolve(workspacePath)));
  const targets = MANAGED_SKILL_FOLDERS.map((folder) => join(workspacePath, folder, slug, "SKILL.md"));
  const resolvedTargets = MANAGED_SKILL_FOLDERS.map((folder) => join(workspaceRoot, folder, slug, "SKILL.md"));
  const results = yield* Effect.forEach(
    resolvedTargets,
    (target) => Effect.result(syncTarget(workspaceRoot, target, content, slug)),
    { concurrency: "unbounded" },
  );
  const collisions: string[] = [];
  const failures: SyncTargetsResult["failures"] = [];
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    const target = targets[index];
    if (!result || !target) continue;
    if (Result.isFailure(result)) failures.push({ target, error: result.failure.cause });
    else if (result.success === "collision") collisions.push(target);
  }
  return { collisions, failures };
});

/**
 * Removes the copies of a skill that Pokebots wrote under an earlier name. A folder without the marker
 * of that name is the user's and stays, and so does each file that the user added to an owned folder.
 */
const removeOwnedSkill = Effect.fn("ManagedSkill.removeOwned")(function* (workspacePath: string, slug: string) {
  const workspaceRoot = yield* managedIO(() => realpath(resolve(workspacePath)));
  for (const folder of MANAGED_SKILL_FOLDERS) {
    const parent = join(workspaceRoot, folder, slug);
    const verified = yield* Effect.result(verifySafeDirectory(workspaceRoot, parent));
    // A missing folder, a link or a file in this place: nothing that Pokebots made is here.
    if (Result.isFailure(verified)) continue;
    const marker = join(parent, OWNERSHIP_MARKER);
    const file = join(parent, "SKILL.md");
    yield* rejectSymlink(marker);
    yield* rejectSymlink(file);
    if ((yield* optionalText(marker)) !== ownershipText(slug)) continue;
    // The skill first: a stop between the two leaves a marker, and the next start removes it.
    yield* removeIfPresent(file);
    yield* removeIfPresent(marker);
    yield* managedIO(() => rmdir(parent)).pipe(Effect.catch(() => Effect.void));
  }
});

const removeIfPresent = Effect.fn("ManagedSkill.removeIfPresent")((path: string) =>
  managedIO(() => unlink(path)).pipe(
    Effect.catch((error) => (isMissingFileError(error.cause) ? Effect.void : Effect.fail(error))),
  ),
);

/** The marker of an owned skill folder. Its `managedBy` value is stored on disk and stays as it was. */
function ownershipText(slug: string): string {
  return `${JSON.stringify({ managedBy: "openbot", slug, version: 1 })}\n`;
}

const syncTarget = Effect.fn("ManagedSkill.syncTarget")(function* (
  workspaceRoot: string,
  target: string,
  content: string,
  slug: string,
): Effect.fn.Return<"synced" | "collision", ManagedSkillFailure> {
  const ownershipContent = ownershipText(slug);
  const parent = dirname(target);
  yield* verifySafeDirectory(workspaceRoot, parent, { create: true });
  const marker = join(parent, OWNERSHIP_MARKER);
  const exists = yield* rejectSymlink(target);
  yield* rejectSymlink(marker);
  if (exists) {
    // Nothing is written yet, so a quit does not wait for these reads on a slow disk.
    if ((yield* Effect.interruptible(optionalText(marker))) !== ownershipContent) return "collision";
    // Every start comes here for each agent. A write of the same text is a file that an antivirus
    // scans and a provider's file watcher reports, for no change.
    if ((yield* Effect.interruptible(optionalText(target))) === content) return "synced";
    yield* atomicWrite(workspaceRoot, target, content);
    return "synced";
  }
  const written = yield* Effect.result(
    verifySafeDirectory(workspaceRoot, parent).pipe(
      Effect.andThen(managedIO(() => writeFile(target, content, { encoding: "utf8", mode: 0o600, flag: "wx" }))),
    ),
  );
  if (Result.isFailure(written)) {
    if (isFileExistsError(written.failure.cause)) return "collision";
    return yield* written.failure;
  }
  const ownership = yield* Effect.result(atomicWrite(workspaceRoot, marker, ownershipContent));
  if (Result.isFailure(ownership)) {
    yield* verifySafeDirectory(workspaceRoot, parent).pipe(
      Effect.andThen(managedIO(() => unlink(target))),
      Effect.catch(() => Effect.void),
    );
    return yield* ownership.failure;
  }
  return "synced";
}, Effect.uninterruptible);

const atomicWrite = Effect.fn("ManagedSkill.atomicWrite")(function* (
  workspaceRoot: string,
  target: string,
  content: string,
) {
  const parent = dirname(target);
  yield* verifySafeDirectory(workspaceRoot, parent);
  const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  yield* managedIO(() => writeFile(temporary, content, { encoding: "utf8", mode: 0o600 }));
  return yield* verifySafeDirectory(workspaceRoot, parent).pipe(
    Effect.andThen(managedIO(() => rename(temporary, target))),
    Effect.ensuring(managedIO(() => unlink(temporary)).pipe(Effect.catch(() => Effect.void))),
  );
});

const verifySafeDirectory = Effect.fn("ManagedSkill.verifyDirectory")(function* (
  workspaceRoot: string,
  directory: string,
  options?: { create: boolean },
) {
  const path = yield* managedSync(() => containedRelativePath(workspaceRoot, directory));
  yield* requireRealDirectory(workspaceRoot);
  let current = workspaceRoot;
  let creating = false;
  for (const segment of path.split(sep).filter(Boolean)) {
    current = join(current, segment);
    // Do not try to create each existing directory at every start. Only a missing path can
    // enter the creation branch. Check each new directory before going on to its children.
    if (options?.create && !creating) {
      const checked = yield* Effect.result(requireRealDirectory(current));
      if (Result.isSuccess(checked)) continue;
      if (!isMissingFileError(checked.failure.cause)) return yield* checked.failure;
      creating = true;
    }
    if (creating) {
      const created = yield* Effect.result(managedIO(() => mkdir(current, { mode: 0o700 })));
      if (Result.isFailure(created) && !isFileExistsError(created.failure.cause)) return yield* created.failure;
    }
    yield* requireRealDirectory(current);
  }
  const resolvedDirectory = yield* managedIO(() => realpath(directory));
  if (!isPathInside(workspaceRoot, resolvedDirectory))
    return yield* new ManagedSkillFailure({
      cause: new Error(`Managed skill target escapes its workspace: ${directory}`),
    });
});

function containedRelativePath(workspaceRoot: string, candidate: string): string {
  if (!isPathInside(workspaceRoot, candidate)) {
    throw new Error(`Managed skill target escapes its workspace: ${candidate}`);
  }
  return relative(workspaceRoot, candidate);
}

const requireRealDirectory = Effect.fn("ManagedSkill.requireDirectory")(function* (path: string) {
  const stats = yield* managedIO(() => lstat(path));
  if (stats.isSymbolicLink() || !stats.isDirectory())
    return yield* new ManagedSkillFailure({ cause: new Error(`Managed skill path must be a real directory: ${path}`) });
});
const rejectSymlink = Effect.fn("ManagedSkill.rejectSymlink")(function* (path: string) {
  const result = yield* Effect.result(managedIO(() => lstat(path)));
  if (Result.isFailure(result)) {
    if (isMissingFileError(result.failure.cause)) return false;
    return yield* result.failure;
  }
  if (result.success.isSymbolicLink())
    return yield* new ManagedSkillFailure({ cause: new Error(`Managed skill path cannot be a symlink: ${path}`) });
  return true;
});
const optionalText = Effect.fn("ManagedSkill.optionalText")((path: string) =>
  managedIO(() => readFile(path, "utf8")).pipe(
    Effect.catch((error) => (isMissingFileError(error.cause) ? Effect.succeed(null) : Effect.fail(error))),
  ),
);

function isFileExistsError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}

/** Read only OpenBot-owned skills from the active provider's skill folder. */
export const listManagedSkillsForChat = Effect.fn("ManagedSkill.listForChat")(function* (agent: AgentSummary) {
  const root = yield* managedIO(() => realpath(agent.workspacePath));
  const reads = agentProviderDescriptor(agent.provider).skillFolders;
  const directory = join(root, MANAGED_SKILL_FOLDERS.find((folder) => reads.includes(folder)) ?? reads[0]);
  const skills: InstalledSkill[] = [];
  yield* Effect.gen(function* () {
    yield* verifySafeDirectory(root, directory);
    for (const entry of yield* managedIO(() => readdir(directory, { withFileTypes: true }))) {
      if (!entry.isDirectory()) continue;
      yield* Effect.gen(function* () {
        const folder = join(directory, entry.name);
        yield* verifySafeDirectory(root, folder);
        const marker = join(folder, OWNERSHIP_MARKER);
        const file = join(folder, "SKILL.md");
        yield* rejectSymlink(marker);
        yield* rejectSymlink(file);
        if ((yield* optionalText(marker)) !== ownershipText(entry.name)) return;
        const content = yield* managedIO(() => readFile(file, "utf8"));
        const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content)?.[1];
        if (!frontmatter) return;
        const metadata = yield* managedSync(() => parseYaml(frontmatter));
        if (!isDynamicRecord(metadata) || metadata.name !== entry.name || typeof metadata.description !== "string")
          return;
        skills.push({
          skillId: entry.name,
          slug: entry.name,
          name: entry.name,
          description: metadata.description,
          installedVersion: 1,
          availableVersion: 1,
          enabled: true,
          state: "installed",
          origin: "managed",
        });
      }).pipe(Effect.catch(() => Effect.void));
    }
  }).pipe(Effect.catch(() => Effect.void));
  return skills;
});

class ManagedSkillFailure extends Schema.TaggedError<ManagedSkillFailure>()("ManagedSkillFailure", {
  cause: Schema.Defect(),
}) {}

const { io: managedIO, sync: managedSync } = causeHelpers(ManagedSkillFailure);
