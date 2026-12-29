// Publishes a built UI as a signed update (`src/main/renderer-bundles.ts` reads it).
//
//   bun scripts/publish-update-manifest.ts out/renderer [--local=<folder>]
//
// Without `--local` it writes to Cloudflare R2 through the S3 API, with `R2_ACCOUNT_ID`, `R2_BUCKET`,
// `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. `POKEBOTS_UPDATE_SIGNING_KEY` is the Ed25519
// private key: PKCS8 PEM, as base64. The build must be of the commit that is checked out.
//
// Order: the files that the target does not have, then `commits/<sha>.json`, and last
// `channels/main.json`, only when its sequence is higher than the one there. So a reader never gets a
// manifest whose files are missing.
import { execFileSync } from "node:child_process";
import { createHash, createHmac, createPrivateKey, createPublicKey, type KeyObject, sign } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { constants, zstdCompressSync } from "node:zlib";
import { createOpenBotLogger } from "@pokebots/logging";
import { z } from "zod";
import { sha256, signingKeyId, verifyManifest } from "../src/main/renderer-bundle-manifest";
import { buildSequence, ipcContractVersion } from "./ipc-contract-version";
import { readScriptArguments } from "./script-arguments";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const IMMUTABLE = "public, max-age=31536000, immutable";

export interface PublishTarget {
  /** The stored object, or null when there is none. */
  read(key: string): Promise<Buffer | null>;
  has(key: string): Promise<boolean>;
  write(key: string, body: Buffer, contentType: string, cacheControl: string): Promise<void>;
}

export function folderTarget(folder: string): PublishTarget {
  const read = async (key: string) => {
    try {
      return await readFile(join(folder, key));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
  };
  return {
    read,
    has: async (key) => (await read(key)) !== null,
    write: async (key, body) => {
      const path = join(folder, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(`${path}.tmp`, body);
      await rename(`${path}.tmp`, path);
    },
  };
}

interface R2Settings {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** R2 through its S3 API, signed with AWS Signature Version 4. */
function r2Target({ accountId, bucket, accessKeyId, secretAccessKey }: R2Settings): PublishTarget {
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();
  async function send(method: string, key: string, body?: Buffer, headers: Record<string, string> = {}) {
    const path = `/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
    const date = new Date().toISOString().replace(/[-:]|\.\d{3}/gu, "");
    const day = date.slice(0, 8);
    const bodyHash = createHash("sha256")
      .update(body ?? "")
      .digest("hex");
    const signed = { host, "x-amz-content-sha256": bodyHash, "x-amz-date": date };
    const signedNames = Object.keys(signed).join(";");
    const canonical = [
      method,
      path,
      "",
      ...Object.entries(signed).map(([name, value]) => `${name}:${value}`),
      "",
      signedNames,
      bodyHash,
    ].join("\n");
    const scope = `${day}/auto/s3/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", date, scope, sha256(canonical)].join("\n");
    const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), "auto"), "s3"), "aws4_request");
    const response = await fetch(`https://${host}${path}`, {
      method,
      headers: {
        ...headers,
        "x-amz-content-sha256": bodyHash,
        "x-amz-date": date,
        authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedNames}, Signature=${hmac(signingKey, toSign).toString("hex")}`,
      },
      ...(body ? { body: new Uint8Array(body) } : {}),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok && response.status !== 404) {
      throw new Error(`R2 ${method} ${key}: HTTP ${response.status} ${await response.text()}`);
    }
    return response;
  }
  return {
    read: async (key) => {
      const response = await send("GET", key);
      return response.status === 404 ? null : Buffer.from(await response.arrayBuffer());
    },
    has: async (key) => (await send("HEAD", key)).status !== 404,
    write: async (key, body, contentType, cacheControl) => {
      const response = await send("PUT", key, body, { "content-type": contentType, "cache-control": cacheControl });
      if (!response.ok) throw new Error(`R2 PUT ${key}: HTTP ${response.status}`);
    },
  };
}

export interface PublishInput {
  rendererFolder: string;
  commit: string;
  sequence: number;
  ipcContractVersion: string;
  privateKey: KeyObject;
  target: PublishTarget;
}

export async function publishUpdateManifest(input: PublishInput) {
  const { rendererFolder, target, privateKey } = input;
  const files: { path: string; sha256: string; size: number }[] = [];
  let uploadedFiles = 0;
  let uploadedBytes = 0;
  const entries = await readdir(rendererFolder, { recursive: true, withFileTypes: true });
  const paths = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  const contents = new Map<string, Buffer>();
  for (const path of paths) {
    const bytes = await readFile(path);
    const hash = sha256(bytes);
    files.push({ path: relative(rendererFolder, path).split(sep).join("/"), sha256: hash, size: bytes.byteLength });
    contents.set(hash, bytes);
  }

  const publicKey = createPublicKey(privateKey);
  const keyId = signingKeyId(publicKey);
  const payload = Buffer.from(
    JSON.stringify({
      schema: 1,
      commit: input.commit,
      createdAt: new Date().toISOString(),
      sequence: input.sequence,
      ipcContractVersion: input.ipcContractVersion,
      renderer: { files },
    }),
  );
  const envelope = Buffer.from(
    JSON.stringify({
      keyId,
      payload: payload.toString("base64"),
      signature: sign(null, payload, privateKey).toString("base64"),
    }),
  );
  // Fails here, not in each app, for a path or a size that the app refuses.
  verifyManifest(envelope.toString("utf8"), [publicKey.export({ type: "spki", format: "der" }).toString("base64")]);

  for (const [hash, bytes] of contents) {
    const key = `files/${hash}.zst`;
    if (await target.has(key)) continue;
    const compressed = zstdCompressSync(bytes, { params: { [constants.ZSTD_c_compressionLevel]: 15 } });
    await target.write(key, compressed, "application/zstd", IMMUTABLE);
    uploadedFiles += 1;
    uploadedBytes += compressed.byteLength;
  }
  const commitKey = `commits/${input.commit}.json`;
  if (!(await target.has(commitKey))) await target.write(commitKey, envelope, "application/json", IMMUTABLE);

  const channelKey = "channels/main.json";
  const channelUpdated = input.sequence > (await publishedSequence(target, channelKey));
  if (channelUpdated) await target.write(channelKey, envelope, "application/json", "no-cache");
  return { keyId, files: files.length, uploadedFiles, uploadedBytes, channelUpdated };
}

/** The sequence of the manifest there, without a check of its signature: a new key must not block. */
async function publishedSequence(target: PublishTarget, key: string): Promise<number> {
  const stored = await target.read(key);
  if (!stored) return 0;
  const envelope = z.object({ payload: z.string() }).parse(JSON.parse(stored.toString("utf8")));
  const payload = JSON.parse(Buffer.from(envelope.payload, "base64").toString("utf8"));
  return z.object({ sequence: z.number() }).parse(payload).sequence;
}

if (import.meta.main) {
  const logger = createOpenBotLogger("publish-update-manifest");
  const parsed = readScriptArguments({
    usage: "Usage: bun scripts/publish-update-manifest.ts <renderer folder> [--local=<folder>]",
    options: { local: { type: "string" } } as const,
    maxPositionals: 1,
  });
  if (parsed === null) process.exit(0);
  const [rendererFolder] = parsed.positionals;
  if (!rendererFolder) throw new Error("Give the renderer folder, such as out/renderer.");
  const env = (name: string) => {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is not set.`);
    return value;
  };
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: PROJECT_ROOT, encoding: "utf8" }).trim();
  const sequence = buildSequence(PROJECT_ROOT, commit);
  if (sequence === null) throw new Error("A shallow clone cannot count the commits. Fetch the full history.");
  const result = await publishUpdateManifest({
    rendererFolder: resolve(rendererFolder),
    commit,
    sequence,
    ipcContractVersion: ipcContractVersion(PROJECT_ROOT),
    privateKey: createPrivateKey(Buffer.from(env("POKEBOTS_UPDATE_SIGNING_KEY"), "base64").toString("utf8")),
    target: parsed.values.local
      ? folderTarget(resolve(parsed.values.local))
      : r2Target({
          accountId: env("R2_ACCOUNT_ID"),
          bucket: env("R2_BUCKET"),
          accessKeyId: env("R2_ACCESS_KEY_ID"),
          secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
        }),
  });
  logger.info(`Published ${commit.slice(0, 7)} (sequence ${sequence}).`, result);
}
