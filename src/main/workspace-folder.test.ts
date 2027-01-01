// The move of `~/OpenBot` to `~/Pokebots`, on synthetic data in a temporary folder. The chats and the
// attachments are written and read by the real stores; the sign-in files are stand-ins that the move
// must leave byte for byte.

import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, renameSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AgentStore } from "../backend/agent-store";
import { AttachmentFiles } from "../backend/attachment-files";
import { runCauseEffect } from "../backend/effect-boundary";
import { MailboxStore } from "../backend/mailbox-store";
import { PokebotsDatabase } from "../backend/pokebots-database";
import { sharedPathFromInput, workspacePathFromInput } from "../backend/workspace-paths";
import { listedInside, mounted, usedByAnotherProcess } from "./workspace-files";
import {
  PREVIOUS_WORKSPACE_FOLDER_NAME as OLD,
  prepareWorkspaceFolder,
  rollbackWorkspaceFolder,
  type WorkspaceFolderOptions,
} from "./workspace-folder";

const cleanup: string[] = [];
afterEach(async () => {
  for (const folder of cleanup.splice(0)) await rm(folder, { recursive: true, force: true });
});

async function computer() {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "workspace-folder-")));
  cleanup.push(root);
  const home = join(root, "home");
  const appData = join(root, "appData");
  const userData = join(appData, "Pokebots");
  await mkdir(home, { recursive: true });
  await mkdir(userData, { recursive: true });
  const previous = join(home, OLD);
  const target = join(home, "Pokebots");
  const claude = join(home, ".claude");
  const options: WorkspaceFolderOptions = {
    home,
    userData,
    otherDataFolders: [join(appData, OLD)],
    claudeConfigFolders: [claude],
    usedByAnotherProcess: () => false,
  };
  return { root, home, appData, userData, previous, target, claude, options };
}

type Computer = Awaited<ReturnType<typeof computer>>;

async function open(pc: Computer, folder: string) {
  const database = new PokebotsDatabase(pc.userData);
  const store = new AgentStore(pc.userData, pc.home, database, undefined, folder);
  await runCauseEffect(store.initialize());
  const mailbox = new MailboxStore(pc.userData, store.sharedRoot, database);
  await runCauseEffect(mailbox.initialize());
  return { database, store, mailbox };
}

/** An install of an earlier release: an agent, a note in its folder, a chat with a file, and a sign-in. */
async function earlierInstall() {
  const pc = await computer();
  const { database, store, mailbox } = await open(pc, pc.previous);
  const agent = await runCauseEffect(store.getOrCreate("chief"));
  await writeFile(join(agent.workspacePath, "notes.md"), "remember this");
  const source = join(pc.root, "report.txt");
  await writeFile(source, "the attached report");
  const receipt = await runCauseEffect(
    mailbox.enqueue({
      sender: { kind: "user" },
      recipientAgentIds: ["chief"],
      text: "hello from before the move",
      sourcePaths: [source],
    }),
  );
  const file = mailbox.listStoredFiles()[0];
  if (!file) throw new Error("The message has no file.");
  database.close();

  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const sealed = Buffer.concat([cipher.update("provider token"), cipher.final()]);
  const signIn = join(pc.userData, "provider-sign-in.bin");
  await writeFile(signIn, Buffer.concat([iv, cipher.getAuthTag(), sealed]));
  const openSignIn = () => {
    const bytes = readFileSync(signIn);
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString();
  };

  const slug = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-");
  const session = join(pc.claude, "projects", slug(join(pc.previous, "Agents", "chief")));
  await mkdir(session, { recursive: true });
  await writeFile(join(session, "session.jsonl"), "earlier session");

  return { ...pc, receipt, fileId: file.attachment.id, signIn, openSignIn, slug };
}

type Install = Awaited<ReturnType<typeof earlierInstall>>;

/** Opens the install as the app does and checks that the chat, the files and the sign-in are there. */
async function expectEverythingOpens(pc: Install, folder: string) {
  const { database, store, mailbox } = await open(pc, folder);
  try {
    const agent = await runCauseEffect(store.existing("chief"));
    expect(agent.workspacePath).toBe(join(folder, "Agents", "chief"));
    expect(readFileSync(join(agent.workspacePath, "notes.md"), "utf8")).toBe("remember this");
    expect(mailbox.listQueue("chief").deliveries.map((delivery) => delivery.text)).toEqual([
      "hello from before the move",
    ]);
    const attachment = await runCauseEffect(mailbox.resolveAttachment(pc.fileId));
    expect(attachment && readFileSync(attachment.path, "utf8")).toBe("the attached report");
    expect(pc.openSignIn()).toBe("provider token");
  } finally {
    database.close();
  }
}

describe("the agent folder move", () => {
  it("moves once, leaves a link, and everything opens", async () => {
    const pc = await earlierInstall();
    const before = readFileSync(pc.signIn);
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.target, status: "moved" });
    expect(lstatSync(pc.target).isDirectory()).toBe(true);
    expect(readlinkSync(pc.previous)).toBe("Pokebots");
    // A path that a routine, a script or a git worktree stored before the move.
    expect(readFileSync(join(pc.previous, "Agents", "chief", "notes.md"), "utf8")).toBe("remember this");
    const session = join(pc.claude, "projects", pc.slug(join(pc.target, "Agents", "chief")), "session.jsonl");
    expect(readFileSync(session, "utf8")).toBe("earlier session");
    await expectEverythingOpens(pc, pc.target);
    expect(readFileSync(pc.signIn).equals(before)).toBe(true);
  });

  it("changes nothing on a second run", async () => {
    const pc = await earlierInstall();
    prepareWorkspaceFolder(pc.options);
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.target, status: "current" });
    await expectEverythingOpens(pc, pc.target);
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.target, status: "current" });
  });

  it.each(["marked", "renamed", "linked"] as const)("finishes after a crash right after it %s", async (stop) => {
    const pc = await earlierInstall();
    const crash = () =>
      prepareWorkspaceFolder({
        ...pc.options,
        onStep: (step) => {
          if (step === stop) throw new Error("crash");
        },
      });
    expect(crash).toThrow("crash");
    const next = prepareWorkspaceFolder(pc.options);
    expect(next.root).toBe(pc.target);
    expect(readlinkSync(pc.previous)).toBe("Pokebots");
    await expectEverythingOpens(pc, pc.target);
  });

  it("knows the folder of a file whose path was stored before the move", async () => {
    const pc = await earlierInstall();
    const transfers = (root: string) => join(root, "Shared", "Transfers");
    await mkdir(join(transfers(pc.previous), "generated", "one"), { recursive: true });
    await writeFile(join(transfers(pc.previous), "generated", "one", "chart.png"), "chart");
    prepareWorkspaceFolder(pc.options);
    const files = new AttachmentFiles({
      userDataPath: pc.userData,
      sharedRoot: join(pc.target, "Shared"),
      onStored: () => undefined,
    });
    const owner = join(transfers(pc.target), "generated", "one");
    const stored = join(transfers(pc.previous), "generated", "one", "chart.png");
    expect(files.generatedRootForPath(stored)).toBe(owner);
    expect(files.transferRootForPath(stored)).toBe(join(transfers(pc.target), "generated"));
    // Also when the file is already gone, and never for a path outside the folder.
    await rm(stored);
    expect(files.generatedRootForPath(stored)).toBe(owner);
    expect(files.generatedRootForPath(join(pc.root, "report.txt"))).toBeNull();
  });

  it("moves back, keeps new paths working, and stays back", async () => {
    const pc = await earlierInstall();
    prepareWorkspaceFolder(pc.options);
    await expectEverythingOpens(pc, pc.target);
    expect(rollbackWorkspaceFolder(pc.options)).toEqual({ root: pc.previous, status: "rolled-back" });
    expect(lstatSync(pc.previous).isDirectory()).toBe(true);
    expect(readlinkSync(pc.target)).toBe(OLD);
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.previous, status: "rolled-back" });
    await expectEverythingOpens(pc, pc.previous);
  });

  // Releases before the move kept the work for other servers in `~/Pokebots/Sessions`.
  async function withSessions() {
    const pc = await earlierInstall();
    await mkdir(join(pc.target, "Sessions", "server", "agent"), { recursive: true });
    await writeFile(join(pc.target, "Sessions", "server", "agent", "work.txt"), "work in progress");
    return pc;
  }
  const work = (folder: string) => readFileSync(join(folder, "Sessions", "server", "agent", "work.txt"), "utf8");

  it("keeps the sessions that are already in the new folder", async () => {
    const pc = await withSessions();
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.target, status: "moved" });
    expect(work(pc.target)).toBe("work in progress");
    await expectEverythingOpens(pc, pc.target);
    expect(rollbackWorkspaceFolder(pc.options).status).toBe("rolled-back");
    expect(work(pc.target)).toBe("work in progress");
  });

  it.each(["marked", "adopted", "renamed", "linked"] as const)(
    "keeps those sessions after a crash right after it %s",
    async (stop) => {
      const pc = await withSessions();
      expect(() =>
        prepareWorkspaceFolder({
          ...pc.options,
          onStep: (step) => {
            if (step === stop) throw new Error("crash");
          },
        }),
      ).toThrow("crash");
      expect(prepareWorkspaceFolder(pc.options).root).toBe(pc.target);
      expect(readlinkSync(pc.previous)).toBe("Pokebots");
      expect(work(pc.target)).toBe("work in progress");
      await expectEverythingOpens(pc, pc.target);
    },
  );

  it("waits while another process works in those sessions", async () => {
    const pc = await withSessions();
    const options = {
      ...pc.options,
      usedByAnotherProcess: (folders: readonly string[]) => folders.includes(pc.target),
    };
    expect(prepareWorkspaceFolder(options)).toEqual({ root: pc.previous, status: "in-use" });
    expect(work(pc.target)).toBe("work in progress");
  });

  it("finishes a rollback after a crash", async () => {
    const pc = await earlierInstall();
    prepareWorkspaceFolder(pc.options);
    expect(() =>
      rollbackWorkspaceFolder({
        ...pc.options,
        onStep: () => {
          throw new Error("crash");
        },
      }),
    ).toThrow("crash");
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.previous, status: "rolled-back" });
    await expectEverythingOpens(pc, pc.previous);
  });
});

describe("a folder that stays at ~/OpenBot", () => {
  async function expectKept(pc: Install, status: string, options: Partial<WorkspaceFolderOptions> = {}) {
    expect(prepareWorkspaceFolder({ ...pc.options, ...options })).toMatchObject({ root: pc.previous, status });
    expect(lstatSync(pc.previous).isDirectory()).toBe(true);
    expect(existsSync(join(pc.previous, ".pokebots-folder.json"))).toBe(false);
    await expectEverythingOpens(pc, pc.previous);
  }

  it("both folders are present: nothing is overwritten", async () => {
    const pc = await earlierInstall();
    await mkdir(join(pc.target, "src"), { recursive: true });
    await writeFile(join(pc.target, "src", "index.ts"), "a clone of the source code");
    await expectKept(pc, "target-exists");
    expect(readFileSync(join(pc.target, "src", "index.ts"), "utf8")).toBe("a clone of the source code");
  });

  it("an empty folder at the new path is not overwritten either", async () => {
    const pc = await earlierInstall();
    await mkdir(pc.target);
    await expectKept(pc, "target-exists");
  });

  it("the official app has data on this computer", async () => {
    const pc = await earlierInstall();
    await mkdir(join(pc.appData, OLD), { recursive: true });
    await writeFile(join(pc.appData, OLD, "openbot.db"), "");
    await expectKept(pc, "shared");
  });

  it("holds an agent that this install does not know", async () => {
    const pc = await earlierInstall();
    await mkdir(join(pc.previous, "Agents", "agent-of-another-app"));
    await expectKept(pc, "shared");
  });

  it.runIf(process.platform === "linux")("sees a real mount point", () => {
    expect(mounted("/proc", "/")).toBe(true);
    expect(mounted(tmpdir(), tmpdir())).toBe(false);
  });

  it("is a mount point", async () => {
    const pc = await earlierInstall();
    await expectKept(pc, "mounted", { mounted: () => true });
  });

  it("is on a nearly full disk", async () => {
    const pc = await earlierInstall();
    await expectKept(pc, "low-disk", { freeBytes: () => 1024 });
  });

  it("holds the program that runs", async () => {
    const pc = await earlierInstall();
    await expectKept(pc, "in-use", { executablePath: join(pc.previous, "app", "Pokebots") });
  });

  it.runIf(process.platform === "linux")("is the working folder of another process", async () => {
    const pc = await earlierInstall();
    const child = spawn("sleep", ["30"], { cwd: join(pc.previous, "Agents", "chief") });
    await once(child, "spawn");
    try {
      expect(usedByAnotherProcess([pc.previous])).toBe(true);
      await expectKept(pc, "in-use", { usedByAnotherProcess: undefined });
    } finally {
      child.kill();
      await once(child, "exit");
    }
    expect(usedByAnotherProcess([pc.previous])).toBe(false);
    expect(prepareWorkspaceFolder({ ...pc.options, usedByAnotherProcess: undefined }).status).toBe("moved");
  });

  it("is a link that the user made to another disk", async () => {
    const pc = await earlierInstall();
    const disk = join(pc.root, "disk", OLD);
    await mkdir(dirname(disk), { recursive: true });
    renameSync(pc.previous, disk);
    await symlink(disk, pc.previous);
    expect(prepareWorkspaceFolder(pc.options)).toMatchObject({ root: pc.previous, status: "linked" });
    expect(readlinkSync(pc.previous)).toBe(disk);
    await expectEverythingOpens(pc, pc.previous);
  });

  it("is absent while agents work in it, as with a drive that is not connected", async () => {
    const pc = await earlierInstall();
    renameSync(pc.previous, join(pc.root, "unplugged"));
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.previous, status: "missing" });
    expect(existsSync(pc.target)).toBe(false);
  });
});

describe("a new install", () => {
  it("starts in ~/Pokebots, and stays there on the next start", async () => {
    const pc = await computer();
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.target, status: "new" });
    const { database, store } = await open(pc, pc.target);
    await runCauseEffect(store.getOrCreate("chief"));
    database.close();
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.target, status: "current" });
    expect(existsSync(pc.previous)).toBe(false);
  });

  it("leaves the official app's folder as it is", async () => {
    const pc = await computer();
    await mkdir(join(pc.previous, "Agents", "theirs"), { recursive: true });
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.target, status: "new" });
    expect(lstatSync(pc.previous).isDirectory()).toBe(true);
    expect(existsSync(join(pc.previous, "Agents", "theirs"))).toBe(true);
    expect(existsSync(join(pc.previous, ".pokebots-folder.json"))).toBe(false);
  });

  it("takes a folder that holds only sessions", async () => {
    const pc = await computer();
    await mkdir(join(pc.target, "Sessions"), { recursive: true });
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.target, status: "new" });
  });

  it("does not write into a folder named Pokebots that holds other files", async () => {
    const pc = await computer();
    await mkdir(join(pc.target, "src"), { recursive: true });
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.previous, status: "target-exists" });
    expect(existsSync(join(pc.target, ".pokebots-folder.json"))).toBe(false);
  });

  it("does not send an earlier install into the folder that another install made", async () => {
    const pc = await earlierInstall();
    const beta = { ...pc.options, userData: join(pc.appData, "Pokebots Desktop") };
    expect(prepareWorkspaceFolder(beta).status).toBe("new");
    expect(prepareWorkspaceFolder(pc.options)).toEqual({ root: pc.previous, status: "target-exists" });
    await expectEverythingOpens(pc, pc.previous);
  });
});

it("reads the shared folder and an agent folder under the new and the old name", () => {
  for (const name of ["Pokebots", OLD]) {
    expect(sharedPathFromInput("/shared", `~/${name}/Shared/a.txt`)).toBe(join("/shared", "a.txt"));
    expect(workspacePathFromInput("/agent", "chief", `~/${name}/Agents/chief/a.txt`)).toBe(join("/agent", "a.txt"));
  }
});

it("reads the macOS list of open files, without this process", () => {
  const uses = (path: string) => path.startsWith("/home/a/work/");
  expect(listedInside("p42\nfcwd\nn/home/a/work/Agents/chief\n", uses)).toBe(true);
  expect(listedInside(`p${process.pid}\nn/home/a/work/x\np43\nn/home/a/other\n`, uses)).toBe(false);
});
