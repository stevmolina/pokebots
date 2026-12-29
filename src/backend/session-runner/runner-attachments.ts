import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { sourceText } from "@pokebots/i18n/source";
import { redactSecrets } from "@pokebots/logging";

// A provider request cannot grant itself access by naming a file. Only a managed
// input made by the delivery builder has a digest in this process-local map.
const managed = new WeakMap<object, { path: string; sha256: string }>();
export function managedRunnerInput(file: { kind: string; path: string; name: string; sha256?: string }) {
  const item =
    file.kind === "image"
      ? { type: "localImage" as const, path: file.path }
      : { type: "mention" as const, name: file.name, path: file.path };
  if (file.sha256) managed.set(item, { path: file.path, sha256: file.sha256 });
  return item;
}

export function canCarryAttachments(files: readonly { name: string; size: number }[]): boolean {
  return (
    files.length <= MAX_RUNNER_ATTACHMENTS &&
    files.reduce((total, file) => total + file.size, 0) <= MAX_RUNNER_ATTACHMENTS_TOTAL_BYTES &&
    files.every(({ name, size }) => {
      const ext = extensionOf(name);
      return (
        size > 0 &&
        size <= MAX_RUNNER_ATTACHMENT_BYTES &&
        !isForbiddenAttachmentPath(name) &&
        (IMAGE_TYPES.has(ext) || TEXT_TYPES.has(ext) || ext === ".pdf")
      );
    })
  );
}

export const RUNNER_ATTACHMENT_FIELD = "openbotAttachment";
const MAX_RUNNER_ATTACHMENTS = 4;
export const MAX_RUNNER_ATTACHMENT_BYTES = 262_144;
const MAX_RUNNER_ATTACHMENTS_TOTAL_BYTES = 524_288;

/** A refusal that names no path and no content, so it is safe to show and to log. */
export class RunnerAttachmentError extends Error {
  constructor(_reason: string) {
    super(sourceText("error.attachment.unavailable"));
    this.name = "RunnerAttachmentError";
  }
}

const refused = (reason: string): RunnerAttachmentError =>
  new RunnerAttachmentError(`An attachment of this turn cannot run on the computer: ${reason}`);

const IMAGE_TYPES: ReadonlyMap<string, string> = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
]);
const TEXT_TYPES: ReadonlyMap<string, string> = new Map([
  [".txt", "text/plain"],
  [".md", "text/plain"],
]);
const PDF_TYPE = "application/pdf";

/** The item types whose home file one turn may carry. `skill` and remote `image` items stay dropped. */
const TRANSPORTED_TYPES: ReadonlySet<string> = new Set(["localImage", "mention"]);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

/**
 * True for a path whose name marks a secret, a key, a database or a log. The check reads only the
 * name, never the file, and fails closed: a turn that names such a file is refused, not read.
 */
function isForbiddenAttachmentPath(path: string): boolean {
  const parts = path.split(/[\\/]+/u).filter(Boolean);
  const name = (parts.at(-1) ?? "").toLowerCase();
  if (parts.some((part) => [".ssh", ".gnupg", ".aws", ".azure", ".kube"].includes(part.toLowerCase()))) return true;
  if (name.startsWith(".env") || name === ".env") return true;
  if (/^id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/u.test(name) && !name.endsWith(".pub")) return true;
  if (name.startsWith("credentials") || name.includes("secret") || name.includes("token")) return true;
  if ([".pem", ".key", ".p12", ".pfx", ".kdbx", ".log", ".db", ".sqlite", ".sqlite3"].includes(extensionOf(name)))
    return true;
  if (name === "openbot.db" || name.endsWith(".log.txt")) return true;
  return false;
}

function sniffMediaType(name: string, bytes: Uint8Array): string {
  const ext = extensionOf(name);
  const image = IMAGE_TYPES.get(ext);
  if (image) {
    const ok =
      image === "image/png"
        ? bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
        : image === "image/jpeg"
          ? bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
          : image === "image/gif"
            ? bytes.length > 6 && Buffer.from(bytes.subarray(0, 6)).toString("latin1").startsWith("GIF8")
            : bytes.length > 12 &&
              Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "RIFF" &&
              Buffer.from(bytes.subarray(8, 12)).toString("latin1") === "WEBP";
    if (!ok) throw refused("its content is not the image its name claims.");
    return image;
  }
  if (TEXT_TYPES.has(ext)) {
    if (bytes.includes(0)) throw refused("its content is not text.");
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw refused("its content is not text.");
    }
    return "text/plain";
  }
  if (ext === ".pdf" && bytes.length > 5 && Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-")
    return PDF_TYPE;
  throw refused("this kind of file is not supported.");
}

/** The safe file name of one attachment on the runner: hash first, then a cleaned base name. */
function runnerAttachmentFileName(name: string, sha256: string): string {
  const clean = basename(name)
    .replace(/[^A-Za-z0-9._-]+/gu, "-")
    .replace(/^\.+/u, "")
    .slice(0, 80);
  return `${sha256.slice(0, 16)}-${clean || "attachment"}`;
}

interface RunnerAttachment {
  v: 1;
  name: string;
  mediaType: string;
  size: number;
  sha256: string;
  data: string;
}

/** One attachment ready to inline, checked on the home before it leaves. Throws `RunnerAttachmentError`. */
export function encodeRunnerAttachment(name: string, bytes: Uint8Array): RunnerAttachment {
  const base = basename(name);
  if (!base || base !== name) throw refused("its name is not a file name.");
  if (isForbiddenAttachmentPath(base)) throw refused("that kind of file never leaves the home.");
  if (bytes.length === 0) throw refused("it is empty.");
  if (bytes.length > MAX_RUNNER_ATTACHMENT_BYTES) throw refused("it is too large.");
  const mediaType = sniffMediaType(base, bytes);
  const content = Buffer.from(bytes).toString("utf8");
  if (redactSecrets(content) !== content) throw refused("secret");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { v: 1, name: base, mediaType, size: bytes.length, sha256, data: Buffer.from(bytes).toString("base64") };
}

/** One inlined attachment checked on the runner, with its bytes. Throws `RunnerAttachmentError`. */
function decodeRunnerAttachment(value: unknown): {
  attachment: RunnerAttachment;
  bytes: Buffer;
  fileName: string;
} {
  if (!isDynamicRecord(value) || value.v !== 1) throw refused("its form is not supported.");
  const { name, mediaType, size, sha256, data } = value;
  if (
    typeof name !== "string" ||
    typeof mediaType !== "string" ||
    typeof sha256 !== "string" ||
    typeof data !== "string"
  )
    throw refused("its form is not supported.");
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 || size > MAX_RUNNER_ATTACHMENT_BYTES)
    throw refused("it is too large.");
  if (!/^[a-f0-9]{64}$/u.test(sha256)) throw refused("its form is not supported.");
  if (isForbiddenAttachmentPath(name) || basename(name) !== name) throw refused("that kind of file is not accepted.");
  // Base64 of the capped size, with no whitespace or other characters.
  if (data.length > Math.ceil(MAX_RUNNER_ATTACHMENT_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(data))
    throw refused("its content is not readable.");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length !== size) throw refused("its content is not complete.");
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw refused("its content does not match.");
  if (sniffMediaType(name, bytes) !== mediaType) throw refused("its content is not what its name claims.");
  return {
    attachment: { v: 1, name, mediaType, size, sha256, data },
    bytes,
    fileName: runnerAttachmentFileName(name, sha256),
  };
}

/** True for an input item whose home file this turn may carry. */
function isTransportedItem(item: unknown): item is DynamicRecord {
  return isDynamicRecord(item) && typeof item.type === "string" && TRANSPORTED_TYPES.has(item.type);
}

/**
 * The `params` of one turn with the bytes of each named file inlined, or a refusal. `read` is the
 * only file access of the home and gets only a path that an item of this turn names; it must refuse
 * links, folders and oversize files itself. The input is never edited.
 */
export async function inlineTurnAttachments(
  params: DynamicRecord,
  read: (path: string) => Promise<Uint8Array>,
): Promise<DynamicRecord> {
  if (!Array.isArray(params.input)) return params;
  let total = 0;
  let count = 0;
  const replacements = new Map<string, string>();
  const input = await Promise.all(
    params.input.map(async (item) => {
      if (!isTransportedItem(item) || typeof item.path !== "string") return item;
      if (isForbiddenAttachmentPath(item.path)) throw refused("that kind of file never leaves the home.");
      count += 1;
      if (count > MAX_RUNNER_ATTACHMENTS) throw refused("this turn carries too many files.");
      const expected = managed.get(item);
      if (!expected || expected.path !== item.path) throw refused("unmanaged file");
      const bytes = await read(item.path).catch(() => {
        throw refused("read failed");
      });
      const encoded = encodeRunnerAttachment(basename(item.path), bytes);
      if (encoded.sha256 !== expected.sha256) throw refused("changed file");
      const marker = `attachment-${encoded.sha256}`;
      replacements.set(item.path, marker);
      total += bytes.length;
      if (total > MAX_RUNNER_ATTACHMENTS_TOTAL_BYTES) throw refused("the files of this turn are too large together.");
      return { ...item, path: marker, [RUNNER_ATTACHMENT_FIELD]: encoded };
    }),
  );
  if (!count) return params;
  return {
    ...params,
    input: input.map((item) => {
      if (!isDynamicRecord(item) || item.type !== "text" || typeof item.text !== "string") return item;
      let text = item.text;
      for (const [path, marker] of replacements) text = text.replaceAll(path, () => marker);
      return { ...item, text };
    }),
  };
}

/** The attachments that `params` carries, checked, in input order. Throws `RunnerAttachmentError`. */
function planRunnerAttachments(params: DynamicRecord): Array<{ index: number; fileName: string; bytes: Buffer }> {
  if (!Array.isArray(params.input)) return [];
  const planned: Array<{ index: number; fileName: string; bytes: Buffer }> = [];
  let total = 0;
  params.input.forEach((item, index) => {
    if (!isDynamicRecord(item) || !(RUNNER_ATTACHMENT_FIELD in item)) return;
    if (!isTransportedItem(item)) throw refused("this kind of file is not supported.");
    const decoded = decodeRunnerAttachment(item[RUNNER_ATTACHMENT_FIELD]);
    total += decoded.bytes.length;
    if (total > MAX_RUNNER_ATTACHMENTS_TOTAL_BYTES || planned.length >= MAX_RUNNER_ATTACHMENTS)
      throw refused("this turn carries too many files.");
    planned.push({ index, fileName: decoded.fileName, bytes: decoded.bytes });
  });
  return planned;
}

// Private temporary folders stay outside the workspace and its Git handoff.
export async function materializeRunnerAttachments(params: DynamicRecord) {
  const planned = planRunnerAttachments(params);
  const paths = new Map<number, string>();
  if (!planned.length) return { paths, dir: null };
  const dir = await mkdtemp(join(tmpdir(), "pokebots-attachments-"));
  try {
    for (const entry of planned) {
      const file = join(dir, `${entry.index}-${entry.fileName}`);
      await writeFile(file, entry.bytes, { mode: 0o600, flag: "wx" });
      paths.set(entry.index, file);
    }
    return { paths, dir };
  } catch (error) {
    await removeRunnerAttachments(dir);
    throw error;
  }
}

export async function removeRunnerAttachments(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}
