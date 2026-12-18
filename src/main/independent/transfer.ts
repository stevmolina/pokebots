import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { redactSecrets } from "@pokebots/logging";
import { z } from "zod";
import type { PeerStorage } from "./storage";

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
export const threadInfo = z.strictObject({
  id: z.uuid(),
  agentId: identifier,
  title: z.string().min(1).max(120),
  owner: identifier,
  epoch: z.int().positive(),
  status: z.enum(["idle", "busy", "moving", "moved"]),
});
export type ThreadInfo = z.infer<typeof threadInfo>;
const entry = z.strictObject({ role: z.enum(["user", "assistant"]), text: z.string(), requestId: identifier });
export type Entry = z.infer<typeof entry>;
const file = z.strictObject({
  path: z.string().min(1).max(1024),
  content: z.string().nullable(),
  executable: z.boolean(),
});
const transfer = z.strictObject({
  ticket: z.uuid(),
  from: identifier,
  to: identifier,
  thread: threadInfo,
  history: z.array(entry).max(20000),
  files: z.array(file).max(2000),
});
type TransferFile = z.infer<typeof file>;
const record = z.strictObject({
  info: threadInfo,
  workspace: z.uuid(),
  history: z.array(entry),
  bundle: transfer.optional(),
  accepted: z.uuid().optional(),
});
type ThreadRecord = z.infer<typeof record>;

export interface NativeSnapshot {
  title: string;
  history: Entry[];
  workspace: string;
}
export type NativeMigration = (
  agentId: string,
  taskId: string | null,
  stage: (id: string, snapshot: NativeSnapshot) => void,
) => string;

function fail(reason: string): never {
  throw new Error(reason);
}
function fsyncDir(dir: string) {
  const fd = fs.openSync(dir, "r");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
const SECRET_EXTENSIONS = new Set([".pem", ".key", ".p12", ".pfx", ".der", ".asc", ".gpg", ".kdbx"]);
const SECRET_KEY_FILE = /^(id_rsa|id_ed25519|id_ecdsa|id_dsa)/;
const SECRET_TOKEN_NAME = /(^|[._-])tokens?([._-]|$)/;

function assertSafeFileName(rel: string): void {
  const base = path.posix.basename(rel).toLowerCase();
  if (
    base === ".env" ||
    base.startsWith(".env.") ||
    SECRET_EXTENSIONS.has(path.posix.extname(base)) ||
    SECRET_KEY_FILE.test(base) ||
    base.includes("secret") ||
    base.includes("credential") ||
    base.includes("privatekey") ||
    base.includes("private_key") ||
    SECRET_TOKEN_NAME.test(base)
  ) {
    fail(`refused secret file: ${rel}`);
  }
}

function checkPath(rel: string) {
  if (rel.includes("\\") || rel.includes("\0") || rel.includes("\uFFFD")) fail("Unsupported filename");
  for (const part of rel.split("/")) {
    if (
      !part ||
      part === "." ||
      part === ".." ||
      part.length > 255 ||
      /^(\.git|\.ssh|\.aws|\.npmrc|\.netrc|\.codex|auth\.json)$/iu.test(part)
    )
      fail("Unsafe path");
    assertSafeFileName(part);
  }
}

export function safeText(text: string) {
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:password|api[_-]?key|token|secret)\s*["']?\s*[:=]/iu.test(text))
    return false;
  for (let start = 0; start < text.length; start += 3072) {
    const piece = text.slice(start, start + 4096);
    if (redactSecrets(piece) !== piece) return false;
  }
  return true;
}

function checkFile(data: Buffer) {
  if (data.length > 8 * 1024 * 1024 || !safeText(data.toString("utf8"))) fail("Unsafe workspace content");
}

function collectWorkspaceFiles(root: string) {
  const files: TransferFile[] = [];
  let total = 0;
  function walk(dir: string) {
    if (fs.realpathSync(dir) !== dir || !fs.lstatSync(dir).isDirectory()) fail("Expected a directory");
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const rel = path.relative(root, full);
      checkPath(rel);
      if (files.length >= 2000) fail("Too many files");
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) {
        files.push({ path: rel, content: null, executable: false });
        walk(full);
      } else {
        total += stat.size;
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 8 * 1024 * 1024 || total > 30 * 1024 * 1024)
          fail("Unsupported file");
        const fd = fs.openSync(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        try {
          const opened = fs.fstatSync(fd);
          if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1 || opened.size !== stat.size)
            fail("Workspace changed");
          const data = fs.readFileSync(fd);
          if (data.length !== stat.size || fs.fstatSync(fd).ctimeMs !== stat.ctimeMs) fail("Workspace changed");
          checkFile(data);
          files.push({ path: rel, content: data.toString("base64"), executable: (stat.mode & 0o111) !== 0 });
        } finally {
          fs.closeSync(fd);
        }
      }
    }
  }
  walk(root);
  return files;
}

// A fresh generation keeps even a partial write invisible. Old generations remain for recovery.
// Directory entries precede their children. Never follow, replace, or silently omit a file.
function restore(root: string, files: TransferFile[]) {
  fs.mkdirSync(root, { mode: 0o700 });
  const dirs = [root];
  for (const item of files) {
    checkPath(item.path);
    const full = path.join(root, item.path);
    if (item.content === null) {
      fs.mkdirSync(full, { mode: 0o700 });
      dirs.push(full);
    } else {
      const data = Buffer.from(item.content, "base64");
      if (data.toString("base64") !== item.content) fail("Invalid encoding");
      checkFile(data);
      fs.writeFileSync(full, data, { flush: true, flag: "wx", mode: item.executable ? 0o700 : 0o600 });
    }
  }
  for (const dir of dirs.reverse()) fsyncDir(dir);
  fsyncDir(path.dirname(root));
}

export class ThreadStore {
  constructor(
    private readonly db: PeerStorage,
    private readonly root: string,
    private readonly machineId: string,
  ) {
    fs.mkdirSync(root, { mode: 0o700, recursive: true });
    fsyncDir(path.dirname(root));
  }
  #read(id: string) {
    return record.parse(this.db.read("thread:" + id));
  }
  #save(row: ThreadRecord) {
    this.db.write("thread:" + row.info.id, row);
    return row.info;
  }
  migrate(agentId: string, taskId: string | null, fence: NativeMigration) {
    const id = fence(agentId, taskId, (newId, snapshot) => {
      const info = threadInfo.parse({
        id: newId,
        agentId,
        title: snapshot.title,
        owner: this.machineId,
        epoch: 1,
        status: "idle",
      });
      if (this.db.read("thread:" + newId) || this.db.read("stage:" + newId)) fail("Existing snapshot");
      const history = transfer.shape.history.parse(snapshot.history);
      if (!history.length || !safeText(info.title) || history.some((e) => !safeText(e.text)))
        fail("Unsupported history");
      const files = collectWorkspaceFiles(snapshot.workspace);
      const bundle = transfer.parse({
        ticket: randomUUID(),
        from: this.machineId,
        to: this.machineId,
        thread: info,
        history,
        files,
      });
      // Leave space for the actual destination identifier.
      if (Buffer.byteLength(JSON.stringify(bundle)) > 48 * 1024 * 1024 - 128) fail("Snapshot too large");
      const workspace = randomUUID();
      restore(path.join(this.root, workspace), files);
      if (JSON.stringify(collectWorkspaceFiles(snapshot.workspace)) !== JSON.stringify(files))
        fail("Workspace changed");
      this.db.write(`source:${newId}`, { id: newId, agentId, taskId });
      this.db.write("stage:" + newId, { info, workspace, history });
    });
    // Retrying after a crash uses the durable native id. Never recreate the
    // old generation, including after this thread has moved to the peer.
    this.db.activate(id);
    const row = this.#read(id);
    if (row.info.agentId !== agentId) fail("Wrong agent");
    return row.info;
  }
  create(agentId: string, title: string) {
    const info = threadInfo.parse({
      id: randomUUID(),
      agentId,
      title,
      owner: this.machineId,
      epoch: 1,
      status: "idle",
    });
    const workspace = randomUUID();
    restore(path.join(this.root, workspace), []);
    return this.#save({ info, workspace, history: [] });
  }
  directory() {
    return this.db.threads().map((row) => threadInfo.parse(row));
  }
  history(id: string) {
    return this.#read(id).history;
  }
  workspace(id: string) {
    return path.join(this.root, this.#read(id).workspace);
  }
  begin(id: string, requestId: string, text: string) {
    const row = this.#read(id);
    if (row.info.owner !== this.machineId) fail("Wrong owner");
    const duplicate = row.history.find((e) => e.requestId === requestId);
    if (duplicate) {
      if (duplicate.text !== text) fail("Request id reused");
      return false;
    }
    if (row.info.status !== "idle") fail("Thread not idle");
    row.info.status = "busy";
    row.history.push({ role: "user", requestId, text });
    this.#save(row);
    return true;
  }
  finish(id: string, requestId: string, text: string) {
    const row = this.#read(id);
    if (row.info.status !== "busy" || row.history.at(-1)?.requestId !== requestId) fail("Wrong turn");
    row.history.push({ role: "assistant", requestId, text });
    row.info.status = "idle";
    this.#save(row);
  }
  prepare(id: string, target: string) {
    const row = this.#read(id);
    if (row.info.status === "moving" && row.bundle?.to === target) return row.bundle;
    if (row.info.status !== "idle" || row.info.owner !== this.machineId || target === this.machineId)
      fail("Thread not idle");
    const bundle = transfer.parse({
      ticket: randomUUID(),
      from: this.machineId,
      to: target,
      thread: row.info,
      history: row.history,
      files: collectWorkspaceFiles(this.workspace(id)),
    });
    if (bundle.history.some((e) => !safeText(e.text)) || Buffer.byteLength(JSON.stringify(bundle)) > 48 * 1024 * 1024)
      fail("Cannot transfer");
    row.info.status = "moving";
    row.bundle = bundle;
    this.#save(row);
    return bundle;
  }
  accept(input: unknown, source: string) {
    const bundle = transfer.parse(input);
    const { thread, ticket, history, files } = bundle;
    if (bundle.to !== this.machineId || bundle.from !== source || thread.owner !== source || thread.status !== "idle")
      fail("Wrong peer");
    if (!safeText(thread.title) || history.some((item) => !safeText(item.text))) fail("Unsafe transcript");
    const previous = record.optional().parse(this.db.read("thread:" + thread.id));
    if (previous?.accepted === ticket && previous.info.owner === this.machineId) return previous.info;
    if (
      previous &&
      (previous.info.status !== "moved" ||
        previous.info.owner !== source ||
        thread.epoch !== previous.info.epoch + 1 ||
        previous.info.agentId !== thread.agentId)
    )
      fail("Stale transfer");
    if (!previous && thread.epoch !== 1) fail("Missing fence");
    const workspace = randomUUID();
    restore(path.join(this.root, workspace), files);
    return this.#save({
      info: { ...thread, owner: this.machineId, epoch: thread.epoch + 1 },
      history,
      workspace,
      accepted: ticket,
    });
  }
  confirm(id: string, target: string, ticket: string) {
    const row = this.#read(id);
    if (row.info.status !== "moving" || row.bundle?.ticket !== ticket || row.bundle.to !== target) fail("Wrong ticket");
    row.info.status = "moved";
    row.info.owner = target;
    delete row.bundle;
    this.#save(row);
  }
}
