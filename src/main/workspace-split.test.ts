// The split of `~/OpenBot` between the official app and Pokebots, on synthetic data in a temporary
// folder that mimics a Mac with both apps: 2 agents of the official app, 9 of Pokebots, one of them in
// both, and folders that neither database knows. Everything the official app owns is hashed before and
// after and must not change. The Pokebots chats and agents are written and read by the real stores.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentStore } from "../backend/agent-store";
import { AttachmentFiles } from "../backend/attachment-files";
import { runCauseEffect } from "../backend/effect-boundary";
import { MailboxStore } from "../backend/mailbox-store";
import { PokebotsDatabase } from "../backend/pokebots-database";
import { PREVIOUS_WORKSPACE_FOLDER_NAME, sharedPathFromInput } from "../backend/workspace-paths";
import { readForeignDatabase } from "./foreign-database";
import { queryAgentRecords } from "./workspace-files";
import { prepareWorkspaceFolder, rollbackWorkspaceFolder, type WorkspaceFolderOptions } from "./workspace-folder";

/** In both databases. */
const BOTH = "chief";
const ORIGINAL_ONLY = "agent-original";
const MINE = Array.from({ length: 8 }, (_, index) => `agent-mine-${index + 1}`);
const UNKNOWN = Array.from({ length: 67 }, (_, index) => `agent-left-behind-${index + 1}`);

let root = "";
let home = "";
let previous = "";
let target = "";
let official = "";
let userData = "";
let claude = "";
let fileId = "";
let options: WorkspaceFolderOptions;

async function write(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

const git = (folder: string, ...args: string[]) =>
  execFileSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();

async function openStores() {
  const database = new PokebotsDatabase(userData);
  const folder = prepareWorkspaceFolder(options).root;
  const store = new AgentStore(userData, home, database, undefined, folder);
  await runCauseEffect(store.initialize());
  const mailbox = new MailboxStore(userData, store.sharedRoot, database);
  await runCauseEffect(mailbox.initialize());
  return { database, store, mailbox, folder };
}

/** The Mac before the split, made once. Each test starts from a copy at the same path. */
async function makeMac() {
  // The database of the official app.
  await mkdir(official, { recursive: true });
  const database = new DatabaseSync(join(official, "openbot.db"));
  database.exec("PRAGMA journal_mode=WAL; CREATE TABLE projection_agents (agent_id TEXT, agent_json TEXT)");
  for (const id of [BOTH, ORIGINAL_ONLY]) {
    database
      .prepare("INSERT INTO projection_agents VALUES (?, ?)")
      .run(id, JSON.stringify({ workspacePath: join(previous, "Agents", id) }));
  }
  database.close();
  await write(join(official, "local-servers", "server-original", "server.json"), "{}");
  await write(join(official, "Cookies"), "official sign-in");

  // The Pokebots install, on the folder of an earlier release.
  await mkdir(userData, { recursive: true });
  const pokebots = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, pokebots, undefined, previous);
  await runCauseEffect(store.initialize());
  for (const id of [BOTH, ...MINE]) {
    const agent = await runCauseEffect(store.getOrCreate(id));
    await write(join(agent.workspacePath, "notes.md"), `notes of ${id}`);
  }
  const mailbox = new MailboxStore(userData, store.sharedRoot, pokebots);
  await runCauseEffect(mailbox.initialize());
  await write(join(root, "report.txt"), "the attached report");
  await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "user" },
      recipientAgentIds: [BOTH],
      text: "hello from before the split",
      sourcePaths: [join(root, "report.txt")],
    }),
  );
  fileId = mailbox.listStoredFiles()[0]?.attachment.id ?? "";
  pokebots.close();
  await write(join(userData, "local-servers", "server-mine", "server.json"), "{}");

  // Both apps and earlier installs in one folder.
  await write(join(previous, "Agents", ORIGINAL_ONLY, "work.md"), "the official app's agent");
  for (const id of UNKNOWN) await write(join(previous, "Agents", id, "work.md"), `left behind by ${id}`);
  for (const server of ["server-original", "server-mine", "server-unknown"])
    await write(join(previous, "Servers", server, "Agents", "x.md"), server);
  for (const name of ["Downloads", "Archive", "backups"]) await write(join(previous, name, "file.txt"), name);
  await write(join(previous, "Shared", "plan.md"), "shared plan");
  await symlink(join(previous, "Shared", "plan.md"), join(previous, "Agents", "agent-mine-1", "plan-link"));

  // One repository in the shared folder, with a worktree of each app.
  const repository = join(previous, "Shared", "repo");
  await write(join(repository, "readme.md"), "repo");
  git(repository, "init", "-q", "-b", "main");
  git(repository, "add", ".");
  git(repository, "commit", "-q", "-m", "first");
  git(repository, "worktree", "add", "-q", "-b", "mine", join(previous, "Agents", "agent-mine-1", "tree"));
  git(repository, "worktree", "add", "-q", "-b", "theirs", join(previous, "Agents", ORIGINAL_ONLY, "tree"));

  await write(join(target, "Sessions", "other-server", "session.txt"), "a session");
  const slug = join(previous, "Agents", "agent-mine-1").replace(/[^a-zA-Z0-9]/g, "-");
  await write(join(claude, "projects", slug, "session.jsonl"), "earlier session");
}

/** Each file, folder and link below `folder`, with the content of each file and the text of each link. */
function snapshot(folder: string, skip: (path: string) => boolean = () => false): Record<string, string> {
  const result: Record<string, string> = {};
  const visit = (path: string) => {
    const name = relative(folder, path);
    if (name && skip(name)) return;
    const found = lstatSync(path);
    if (found.isSymbolicLink()) result[name] = `link ${readlinkSync(path)}`;
    else if (found.isDirectory()) {
      if (name) result[name] = "folder";
      for (const child of readdirSync(path).sort()) visit(join(path, child));
    } else result[name] = createHash("sha256").update(readFileSync(path)).digest("hex");
  };
  visit(folder);
  return result;
}

const mineBelow = [...MINE.map((id) => join("Agents", id)), join("Servers", "server-mine")];

/** Everything below `~/OpenBot` and the official data folder that is not only Pokebots'. */
function officialOwns() {
  return {
    data: snapshot(official),
    folder: snapshot(previous, (name) => mineBelow.includes(name)),
  };
}

function expectSplit() {
  for (const item of mineBelow) {
    expect(lstatSync(join(target, item)).isDirectory(), item).toBe(true);
    expect(realpathSync(join(previous, item)), item).toBe(join(target, item));
  }
  expect(lstatSync(previous).isDirectory()).toBe(true);
  expect(lstatSync(join(target, "Agents", BOTH)).isDirectory()).toBe(true);
  expect(lstatSync(join(previous, "Agents", BOTH)).isDirectory()).toBe(true);
  expect(readFileSync(join(target, "Shared", "plan.md"), "utf8")).toBe("shared plan");
  expect(readdirSync(join(target, "Agents")).sort()).toEqual([...MINE, BOTH].sort());
  expect(readdirSync(join(target, "Servers"))).toEqual(["server-mine"]);
  for (const name of ["Downloads", "Archive", "backups"]) expect(existsSync(join(target, name)), name).toBe(false);
}

beforeAll(async () => {
  root = realpathSync(await mkdtemp(join(tmpdir(), "workspace-split-")));
  home = join(root, "mac", "home");
  previous = join(home, PREVIOUS_WORKSPACE_FOLDER_NAME);
  target = join(home, "Pokebots");
  official = join(root, "mac", "appData", PREVIOUS_WORKSPACE_FOLDER_NAME);
  userData = join(root, "mac", "appData", "Pokebots");
  claude = join(home, ".claude");
  options = {
    home,
    userData,
    otherDataFolders: [official],
    separate: true,
    claudeConfigFolders: [claude],
    usedByAnotherProcess: () => false,
  };
  await makeMac();
  cpSync(join(root, "mac"), join(root, "template"), { recursive: true, verbatimSymlinks: true });
}, 120_000);

beforeEach(async () => {
  await rm(join(root, "mac"), { recursive: true, force: true });
  cpSync(join(root, "template"), join(root, "mac"), { recursive: true, verbatimSymlinks: true });
});

afterAll(() => rm(root, { recursive: true, force: true }));

/** Opens Pokebots as the app does and checks its agents, its chat and its file. */
async function expectPokebotsOpens(folder: string) {
  const { database, store, mailbox } = await openStores();
  try {
    for (const id of [BOTH, ...MINE]) {
      const agent = await runCauseEffect(store.existing(id));
      expect(agent.workspacePath).toBe(join(folder, "Agents", id));
      expect(readFileSync(join(agent.workspacePath, "notes.md"), "utf8")).toBe(`notes of ${id}`);
    }
    expect(mailbox.listQueue(BOTH).deliveries.map((delivery) => delivery.text)).toEqual([
      "hello from before the split",
    ]);
    const attachment = await runCauseEffect(mailbox.resolveAttachment(fileId));
    expect(attachment?.path.startsWith(join(folder, "Shared"))).toBe(true);
    expect(attachment && readFileSync(attachment.path, "utf8")).toBe("the attached report");
  } finally {
    database.close();
  }
}

describe("the split of the agent folder", () => {
  it("moves what only Pokebots records, copies what is shared, and changes nothing of the official app", async () => {
    const before = officialOwns();
    const folders = (path: string) => readdirSync(path).length;
    const agentsBefore = folders(join(previous, "Agents"));
    expect(prepareWorkspaceFolder(options)).toEqual({
      root: target,
      status: "split",
      // Both agents of the official app count as known. 67 folders and one server are in neither database.
      detail: "moved 9, copied 2, left 68 that no app records",
    });
    expect(officialOwns()).toEqual(before);
    expectSplit();
    await expectPokebotsOpens(target);
    // A path in an old chat opens the copy.
    expect(sharedPathFromInput(join(target, "Shared"), join(previous, "Shared", "plan.md"))).toBe(
      join(target, "Shared", "plan.md"),
    );
    // Opening the stores, which writes, still changes nothing of the official app.
    expect(officialOwns()).toEqual(before);
    const links = readdirSync(join(previous, "Agents")).filter((name) =>
      lstatSync(join(previous, "Agents", name)).isSymbolicLink(),
    ).length;
    process.stdout.write(
      `agent folders before: ${agentsBefore} in ~/OpenBot, 0 in ~/Pokebots; after: ${folders(join(previous, "Agents"))} entries in ~/OpenBot (${links} links), ${folders(join(target, "Agents"))} in ~/Pokebots\n`,
    );
    const count = Object.keys(before.data).length + Object.keys(before.folder).length;
    process.stdout.write(`official app entries compared: ${count}, changed: 0\n`);
  });

  it("changes nothing on a second start", () => {
    prepareWorkspaceFolder(options);
    const after = { mine: snapshot(target), theirs: officialOwns() };
    expect(prepareWorkspaceFolder(options)).toEqual({ root: target, status: "current" });
    expect({ mine: snapshot(target), theirs: officialOwns() }).toEqual(after);
  });

  it("keeps each stored path and git worktree working, and no git command reaches the original", () => {
    prepareWorkspaceFolder(options);
    const tree = join(previous, "Agents", "agent-mine-1", "tree");
    const copy = join(target, "Shared", "repo");
    expect(git(tree, "rev-parse", "--git-common-dir")).toBe(join(copy, ".git"));
    expect(readlinkSync(join(target, "Agents", "agent-mine-1", "plan-link"))).toBe(join(target, "Shared", "plan.md"));
    const original = join(previous, "Shared", "repo");
    const theirTree = join(previous, "Agents", ORIGINAL_ONLY, "tree");
    const head = git(original, "rev-parse", "mine");
    git(tree, "commit", "-q", "--allow-empty", "-m", "by Pokebots");
    expect(git(original, "rev-parse", "mine")).toBe(head);
    expect(git(copy, "worktree", "list")).not.toContain(theirTree);
    git(copy, "worktree", "prune");
    expect(git(theirTree, "rev-parse", "--git-common-dir")).toBe(join(original, ".git"));
    const slug = join(target, "Agents", "agent-mine-1").replace(/[^a-zA-Z0-9]/g, "-");
    expect(readFileSync(join(claude, "projects", slug, "session.jsonl"), "utf8")).toBe("earlier session");
  });

  it("finishes after a crash at every step", { timeout: 300_000 }, async () => {
    const steps: string[] = [];
    prepareWorkspaceFolder({ ...options, onStep: (step) => steps.push(step) });
    for (let stop = 0; stop < steps.length; stop += 1) {
      await rm(join(root, "mac"), { recursive: true, force: true });
      cpSync(join(root, "template"), join(root, "mac"), { recursive: true, verbatimSymlinks: true });
      const before = officialOwns();
      let step = 0;
      expect(() =>
        prepareWorkspaceFolder({
          ...options,
          onStep: () => {
            if (step++ === stop) throw new Error("crash");
          },
        }),
      ).toThrow("crash");
      expect(officialOwns(), `after a crash at ${steps[stop]} ${stop}`).toEqual(before);
      expect(prepareWorkspaceFolder(options).root).toBe(target);
      expect(prepareWorkspaceFolder(options)).toEqual({ root: target, status: "current" });
      expect(officialOwns(), `after the start that follows ${steps[stop]} ${stop}`).toEqual(before);
      expectSplit();
    }
    await expectPokebotsOpens(target);
    process.stdout.write(`crash points tried: ${steps.length} (${[...new Set(steps)].join(", ")})\n`);
  });

  it("puts everything back when a file system step fails", () => {
    const before = { all: snapshot(previous), target: snapshot(target), data: snapshot(official) };
    for (const failing of ["copied", "renamed", "linked", "rewritten"]) {
      const result = prepareWorkspaceFolder({
        ...options,
        onStep: (step) => {
          if (step === failing) throw Object.assign(new Error("disk"), { code: "EIO" });
        },
      });
      expect(result).toEqual({ root: previous, status: "failed", detail: "EIO" });
      expect({ all: snapshot(previous), target: snapshot(target), data: snapshot(official) }, failing).toEqual(before);
    }
  });

  it("keeps newer work in a copy when a split that stopped is tried again", async () => {
    const stopAt = (error: Error) =>
      prepareWorkspaceFolder({
        ...options,
        onStep: (step) => {
          if (step === "rewritten") throw error;
        },
      });
    expect(() => stopAt(new Error("crash"))).toThrow("crash");
    await write(join(target, "Shared", "plan.md"), "newer plan");
    // A later try that fails must not take the copies away, and one that works must not make them again.
    expect(stopAt(Object.assign(new Error("disk"), { code: "EIO" })).status).toBe("failed");
    expect(readFileSync(join(target, "Shared", "plan.md"), "utf8")).toBe("newer plan");
    expect(readFileSync(join(previous, "Agents", "agent-mine-2", "notes.md"), "utf8")).toBe("notes of agent-mine-2");
    expect(prepareWorkspaceFolder(options).status).toBe("split");
    expect(readFileSync(join(target, "Shared", "plan.md"), "utf8")).toBe("newer plan");
    expect(readFileSync(join(previous, "Shared", "plan.md"), "utf8")).toBe("shared plan");
  });

  it("rolls back to the earlier folder and keeps new paths working", async () => {
    prepareWorkspaceFolder(options);
    await write(join(target, "Shared", "new.md"), "written by Pokebots");
    await write(join(target, "Agents", "agent-mine-2", "new.md"), "written by Pokebots");
    const theirs = snapshot(join(previous, "Agents", ORIGINAL_ONLY));
    expect(rollbackWorkspaceFolder(options)).toEqual({ root: previous, status: "rolled-back" });
    for (const item of mineBelow) {
      expect(lstatSync(join(previous, item)).isDirectory(), item).toBe(true);
      expect(realpathSync(join(target, item)), item).toBe(join(previous, item));
    }
    expect(readFileSync(join(previous, "Shared", "new.md"), "utf8")).toBe("written by Pokebots");
    expect(readFileSync(join(previous, "Agents", "agent-mine-2", "new.md"), "utf8")).toBe("written by Pokebots");
    expect(snapshot(join(previous, "Agents", ORIGINAL_ONLY))).toEqual(theirs);
    expect(prepareWorkspaceFolder(options)).toEqual({ root: previous, status: "rolled-back" });
    await expectPokebotsOpens(previous);
  });

  it.each(["marked", "renamed", "linked", "copied"])("finishes a rollback after a crash at %s", async (failing) => {
    prepareWorkspaceFolder(options);
    const crash = () =>
      rollbackWorkspaceFolder({
        ...options,
        onStep: (step) => {
          if (step === failing) throw new Error("crash");
        },
      });
    expect(crash).toThrow("crash");
    expect(prepareWorkspaceFolder(options)).toEqual({ root: previous, status: "rolled-back" });
    await expectPokebotsOpens(previous);
  });

  it("removes a file of a chat only from the copy", async () => {
    const { database, store, mailbox } = await openStores();
    const original = join(previous, "Shared", "Transfers");
    const stored = snapshot(original);
    try {
      const path = (await runCauseEffect(mailbox.resolveAttachment(fileId)))?.path ?? "";
      await runCauseEffect(mailbox.deleteAgentData(BOTH));
      expect(existsSync(path)).toBe(false);
      // A delete that was queued before the split still names the folder of both apps.
      const files = new AttachmentFiles({
        userDataPath: userData,
        sharedRoot: store.sharedRoot,
        onStored: () => undefined,
      });
      await runCauseEffect(files.remove(join(previous, "Shared", "plan.md")));
      expect(existsSync(join(target, "Shared", "plan.md"))).toBe(false);
      expect(store.sharedRoot).toBe(join(target, "Shared"));
    } finally {
      database.close();
    }
    expect(snapshot(original)).toEqual(stored);
  });

  it("points the exclusions of a copied agent at its copy", async () => {
    await mkdir(join(previous, "Agents", BOTH, "private"), { recursive: true });
    const first = new PokebotsDatabase(userData);
    const store = new AgentStore(userData, home, first, undefined, previous);
    await runCauseEffect(store.initialize());
    await runCauseEffect(
      store.updateAgent({ agentId: BOTH, excludedFolders: [join(previous, "Agents", BOTH, "private")] }),
    );
    first.close();
    const opened = await openStores();
    try {
      const agent = await runCauseEffect(opened.store.existing(BOTH));
      expect(agent.excludedFolders).toEqual([join(target, "Agents", BOTH, "private")]);
    } finally {
      opened.database.close();
    }
  });

  it.each([
    ["the disk is nearly full", { freeBytes: () => 100 * 1024 * 1024 }, "low-disk"],
    ["another process uses a folder", { usedByAnotherProcess: () => true }, "in-use"],
    ["a folder is a mount", { mounted: (folder: string) => folder.endsWith("Shared") }, "mounted"],
  ])("changes nothing when %s", (_name, change, status) => {
    const before = { all: snapshot(previous), target: snapshot(target), data: snapshot(official) };
    expect(prepareWorkspaceFolder({ ...options, ...change })).toEqual({ root: previous, status });
    expect({ all: snapshot(previous), target: snapshot(target), data: snapshot(official) }).toEqual(before);
  });

  it("changes nothing when the official app's agents cannot be read", async () => {
    await writeFile(join(official, "openbot.db"), "not a database, and long enough to be opened");
    const before = { all: snapshot(previous), data: snapshot(official) };
    expect(prepareWorkspaceFolder(options)).toMatchObject({ root: previous, status: "shared" });
    expect({ all: snapshot(previous), data: snapshot(official) }).toEqual(before);
  });

  it("reads the rows of a running official app without writing beside its database", () => {
    const database = new DatabaseSync(join(official, "openbot.db"));
    database.exec("PRAGMA wal_autocheckpoint=0");
    database.prepare("INSERT INTO projection_agents VALUES (?, ?)").run("agent-mine-3", "{}");
    const before = snapshot(official);
    expect(readForeignDatabase(join(official, "openbot.db"), queryAgentRecords).ids).toContain("agent-mine-3");
    expect(snapshot(official)).toEqual(before);
    // The row is only in the log, and it still counts: the agent is then in both apps.
    expect(prepareWorkspaceFolder(options)).toMatchObject({ status: "split" });
    expect(lstatSync(join(previous, "Agents", "agent-mine-3")).isDirectory()).toBe(true);
    database.close();
  });

  it("takes only its own folders when the official app has no data yet, and later writes stay apart", async () => {
    await rm(official, { recursive: true });
    expect(prepareWorkspaceFolder(options)).toMatchObject({ root: target, status: "split" });
    expect(lstatSync(previous).isDirectory()).toBe(true);
    await write(join(previous, "Shared", "later.md"), "written by an official app installed later");
    expect(existsSync(join(target, "Shared", "later.md"))).toBe(false);
  });

  it("does not take the folder into Pokebots when the Pokebots data is not yet its own", () => {
    const before = snapshot(previous);
    const newInstall = { ...options, userData: join(root, "mac", "appData", "empty") };
    expect(prepareWorkspaceFolder(newInstall)).toMatchObject({ root: target, status: "new" });
    expect(snapshot(previous)).toEqual(before);
  });

  /** The state that the release before this one left: everything moved, when the official app had no data. */
  async function movedAsAWhole() {
    await rm(target, { recursive: true });
    const held = join(root, "held");
    await rm(held, { recursive: true, force: true });
    cpSync(official, held, { recursive: true });
    await rm(official, { recursive: true });
    // The earlier move refused folders that it did not know, so the computer had none.
    for (const id of [ORIGINAL_ONLY, ...UNKNOWN]) await rm(join(previous, "Agents", id), { recursive: true });
    for (const server of ["server-original", "server-unknown"])
      await rm(join(previous, "Servers", server), { recursive: true });
    const stock = { ...options, separate: false, otherDataFolders: [] };
    expect(prepareWorkspaceFolder(stock)).toEqual({ root: target, status: "moved" });
    // Then the official app is installed and writes through the link.
    cpSync(held, official, { recursive: true });
    await write(join(previous, "Agents", ORIGINAL_ONLY, "work.md"), "the official app's agent");
  }

  function expectApart() {
    expect(lstatSync(previous).isDirectory()).toBe(true);
    expect(lstatSync(join(previous, "Agents", ORIGINAL_ONLY)).isDirectory()).toBe(true);
    expect(existsSync(join(target, "Agents", ORIGINAL_ONLY))).toBe(false);
    expect(readFileSync(join(previous, "Shared", "plan.md"), "utf8")).toBe("shared plan");
    expect(readFileSync(join(previous, "Downloads", "file.txt"), "utf8")).toBe("Downloads");
    for (const item of mineBelow) expect(realpathSync(join(previous, item)), item).toBe(join(target, item));
  }

  it("replaces the link of an earlier whole move, and gives the official app its folders back", async () => {
    await movedAsAWhole();
    expect(prepareWorkspaceFolder(options)).toMatchObject({ root: target, status: "split" });
    expectApart();
    await write(join(previous, "Shared", "later.md"), "later");
    expect(existsSync(join(target, "Shared", "later.md"))).toBe(false);
    await expectPokebotsOpens(target);
  });

  it("finishes that replacement after a crash at every step", { timeout: 300_000 }, async () => {
    await movedAsAWhole();
    cpSync(join(root, "mac"), join(root, "moved"), { recursive: true, verbatimSymlinks: true });
    const restore = async () => {
      await rm(join(root, "mac"), { recursive: true, force: true });
      cpSync(join(root, "moved"), join(root, "mac"), { recursive: true, verbatimSymlinks: true });
    };
    const steps: string[] = [];
    prepareWorkspaceFolder({ ...options, onStep: (step) => steps.push(step) });
    for (let stop = 0; stop < steps.length; stop += 1) {
      await restore();
      let step = 0;
      expect(() =>
        prepareWorkspaceFolder({
          ...options,
          onStep: () => {
            if (step++ === stop) throw new Error("crash");
          },
        }),
      ).toThrow("crash");
      expect(prepareWorkspaceFolder(options).root, `after ${steps[stop]} ${stop}`).toBe(target);
      expect(prepareWorkspaceFolder(options)).toEqual({ root: target, status: "current" });
      expectApart();
    }
    await rm(join(root, "moved"), { recursive: true, force: true });
    await expectPokebotsOpens(target);
    process.stdout.write(
      `crash points tried after a whole move: ${steps.length} (${[...new Set(steps)].join(", ")})\n`,
    );
  });

  it("keeps the whole move for a server, which has no second app", async () => {
    await rm(official, { recursive: true });
    await rm(target, { recursive: true });
    for (const id of [ORIGINAL_ONLY, ...UNKNOWN]) await rm(join(previous, "Agents", id), { recursive: true });
    for (const server of ["server-original", "server-unknown"])
      await rm(join(previous, "Servers", server), { recursive: true });
    expect(prepareWorkspaceFolder({ ...options, separate: false })).toEqual({ root: target, status: "moved" });
    expect(readlinkSync(previous)).toBe("Pokebots");
  });
});
