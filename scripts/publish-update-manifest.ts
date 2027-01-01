// Publishes a built UI as a signed update (`src/main/renderer-bundles.ts` reads it), in two steps.
//
//   bun scripts/publish-update-manifest.ts sign out/renderer <folder>
//   bun scripts/publish-update-manifest.ts upload <folder>
//
// `sign` writes the files, `commits/<sha>.json` and `channels/main.json` to the folder. It needs
// `POKEBOTS_UPDATE_SIGNING_KEY`, the Ed25519 private key (PKCS8 PEM, as base64), and the build must
// be of the commit that is checked out.
//
// `upload` sends that folder to the publish Worker at `UPDATES_PUBLISH_URL`. It does not need the
// signing key: the Worker checks the GitHub OIDC token of the job. Order: the files that the server
// does not have, then `commits/<sha>.json`, and last `channels/main.json`. So a reader never gets a
// manifest whose files are missing. When an earlier run stored another manifest for the commit,
// that one goes to the channel: it is read from `UPDATES_PUBLIC_URL` and its signature is checked.
import { execFileSync } from "node:child_process";
import { createPrivateKey, createPublicKey, type KeyObject, sign } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { constants, zstdCompressSync } from "node:zlib";
import { createPokebotsLogger } from "@pokebots/logging";
import { parse } from "yaml";
import { z } from "zod";
import { sha256, signingKeyId, verifyManifest } from "../src/main/renderer-bundle-manifest";
import { UPDATE_SIGNING_PUBLIC_KEYS } from "../src/main/update-signing-keys";
import { verifyMacManifest } from "./custom-app-delta.mjs";
import { buildSequence, ipcContractVersion } from "./ipc-contract-version";
import { nativeShellHash } from "./native-shell-hash";
import { readScriptArguments } from "./script-arguments";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const AUDIENCE = "pokebots-updates";
const PUBLIC_URL = "https://updates.pokebots.xyz";
// GitHub OIDC tokens live for a few minutes only.
const TOKEN_MAX_AGE_MS = 3 * 60_000;
const MISSING_LIMIT = 1_000;
const PARALLEL_UPLOADS = 6;

export interface SignInput {
  rendererFolder: string;
  /** Where the signed update goes. */
  folder: string;
  commit: string;
  /** The same for each run of one commit, so that a second run makes the same manifest. */
  createdAt: string;
  sequence: number;
  ipcContractVersion: string;
  privateKey: KeyObject;
  /** zstd level of the files. A test takes a fast one. */
  compressionLevel?: number;
  /** `out/**` and `resources/**` of the Mac app, so the update job needs no build of this commit. */
  mac?: { root: string; nativeShellHash: string } | undefined;
}

/** The `resources/` folders that the Mac app holds, from the builder config. */
export async function macResourceFolders(root: string): Promise<string[]> {
  const config = parse(await readFile(join(root, "electron-builder.custom.yml"), "utf8"));
  const resources = z.array(z.object({ from: z.string(), to: z.string() })).parse(config.extraResources);
  return resources
    .filter((entry) => entry.from.startsWith("resources/"))
    .map((entry) => {
      // The manifest path is also the path in the app.
      if (entry.from !== `resources/${entry.to}`) throw new Error(`${entry.from} has another name in the app.`);
      return entry.to;
    });
}

export async function signUpdate(input: SignInput) {
  const { rendererFolder, folder, privateKey, mac } = input;
  const contents = new Map<string, Buffer>();
  async function scan(base: string, prefix: string) {
    // A configured resource folder with no file is not in the app either.
    const entries = await readdir(join(base, prefix), { recursive: true, withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" && prefix.startsWith("resources/")) return [];
        throw error;
      },
    );
    const paths = entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort();
    const files: { path: string; sha256: string; size: number; executable?: true }[] = [];
    for (const path of paths) {
      const bytes = await readFile(path);
      const hash = sha256(bytes);
      const executable = ((await stat(path)).mode & 0o111) !== 0;
      files.push({
        path: relative(base, path).split(sep).join("/"),
        sha256: hash,
        size: bytes.byteLength,
        ...(executable && { executable }),
      });
      contents.set(hash, bytes);
    }
    return files;
  }
  const files = await scan(rendererFolder, "");
  let macPart: { nativeShellHash: string; files: Awaited<ReturnType<typeof scan>> } | undefined;
  if (mac) {
    const macFiles = await scan(mac.root, "out");
    // The builder config of this checkout names the folders. `mac.root` can be a build output.
    for (const name of await macResourceFolders(PROJECT_ROOT)) {
      macFiles.push(...(await scan(mac.root, `resources/${name}`)));
    }
    macPart = { nativeShellHash: mac.nativeShellHash, files: macFiles };
  }

  const publicKey = createPublicKey(privateKey);
  const keyId = signingKeyId(publicKey);
  const payload = Buffer.from(
    JSON.stringify({
      schema: 1,
      commit: input.commit,
      createdAt: input.createdAt,
      sequence: input.sequence,
      ipcContractVersion: input.ipcContractVersion,
      renderer: { files },
      mac: macPart,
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
  const publicKeys = [publicKey.export({ type: "spki", format: "der" }).toString("base64")];
  verifyManifest(envelope.toString("utf8"), publicKeys);
  if (macPart) verifyMacManifest(envelope.toString("utf8"), publicKeys, input.commit);

  const write = async (key: string, body: Buffer) => {
    const path = join(folder, key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  };
  for (const [hash, bytes] of contents) {
    await write(
      `files/${hash}.zst`,
      zstdCompressSync(bytes, { params: { [constants.ZSTD_c_compressionLevel]: input.compressionLevel ?? 15 } }),
    );
  }
  await write(`commits/${input.commit}.json`, envelope);
  await write("channels/main.json", envelope);
  return { keyId, files: files.length, macFiles: macPart?.files.length ?? 0, envelopeBytes: envelope.byteLength };
}

/** What GitHub gives a job with `id-token: write`, to ask for its OIDC token. */
export interface TokenRequest {
  url: string;
  token: string;
}

function tokenSource(request: TokenRequest): () => Promise<string> {
  let current: { value: Promise<string>; at: number } | null = null;
  async function fetchToken(): Promise<string> {
    const url = new URL(request.url);
    url.searchParams.set("audience", AUDIENCE);
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${request.token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub gave no OIDC token: HTTP ${response.status}.`);
    return z.object({ value: z.string().min(1) }).parse(await response.json()).value;
  }
  return () => {
    if (!current || Date.now() - current.at > TOKEN_MAX_AGE_MS) current = { value: fetchToken(), at: Date.now() };
    return current.value;
  };
}

/** Where apps read, and the keys that they accept. */
export interface PublicChannel {
  url: string;
  publicKeys: readonly string[];
}

/** The manifest that an earlier run stored for this commit, with a signature that an app accepts. */
async function storedCommit({ url, publicKeys }: PublicChannel, commit: string): Promise<Buffer> {
  const response = await fetch(`${url.replace(/\/$/u, "")}/commits/${commit}.json`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`The stored manifest of ${commit} is not readable: HTTP ${response.status}.`);
  const envelope = Buffer.from(await response.arrayBuffer());
  if (verifyManifest(envelope.toString("utf8"), publicKeys).commit !== commit) {
    throw new Error(`The stored manifest of ${commit} names another commit.`);
  }
  return envelope;
}

/** Sends a folder that `signUpdate` wrote to the publish Worker. */
export async function uploadUpdate(
  folder: string,
  publishUrl: string,
  tokenRequest: TokenRequest,
  channelToRead: PublicChannel = { url: PUBLIC_URL, publicKeys: UPDATE_SIGNING_PUBLIC_KEYS },
) {
  const token = tokenSource(tokenRequest);
  async function send(method: "POST" | "PUT", key: string, body: Buffer, accepted: readonly number[]) {
    const bearer = await token();
    const response = await fetch(`${publishUrl.replace(/\/$/u, "")}/${key}`, {
      method,
      headers: {
        authorization: `Bearer ${bearer}`,
        "content-type": key.endsWith(".zst") ? "application/zstd" : "application/json",
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await response.text();
    if (!accepted.includes(response.status)) {
      const reason = text.replaceAll(bearer, "[token]").slice(0, 200);
      throw new Error(`${method} /${key}: HTTP ${response.status} ${reason}`);
    }
    return { status: response.status, text };
  }

  const envelope = await readFile(join(folder, "channels", "main.json"));
  const { payload } = z.object({ payload: z.string() }).parse(JSON.parse(envelope.toString("utf8")));
  const part = z.object({ files: z.array(z.object({ sha256: z.string() })) });
  const manifest = z
    .object({ commit: z.string(), renderer: part, mac: part.optional() })
    .parse(JSON.parse(Buffer.from(payload, "base64").toString("utf8")));
  const named = [...manifest.renderer.files, ...(manifest.mac?.files ?? [])];
  const keys = [...new Set(named.map((file) => `files/${file.sha256}.zst`))];

  const missing: string[] = [];
  for (let start = 0; start < keys.length; start += MISSING_LIMIT) {
    const body = Buffer.from(JSON.stringify({ keys: keys.slice(start, start + MISSING_LIMIT) }));
    const answer = await send("POST", "missing", body, [200]);
    missing.push(...z.object({ missing: z.array(z.string()) }).parse(JSON.parse(answer.text)).missing);
  }
  let uploadedFiles = 0;
  let uploadedBytes = 0;
  const queue = [...missing];
  await Promise.all(
    Array.from({ length: PARALLEL_UPLOADS }, async () => {
      for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
        const bytes = await readFile(join(folder, key));
        const { status } = await send("PUT", key, bytes, [200, 201]);
        if (status !== 201) continue;
        uploadedFiles += 1;
        uploadedBytes += bytes.byteLength;
      }
    }),
  );
  // 409: an earlier run stored other bytes for this commit. A commit manifest never changes.
  const stored = await send("PUT", `commits/${manifest.commit}.json`, envelope, [200, 201, 409]);
  const recovered = stored.status === 409;
  const published = recovered ? await storedCommit(channelToRead, manifest.commit) : envelope;
  // 409: a newer update is there already, so this job is an old one and has nothing more to do.
  const channel = await send("PUT", "channels/main.json", published, [200, 409]);
  return { files: keys.length, uploadedFiles, uploadedBytes, recovered, channelUpdated: channel.status === 200 };
}

if (import.meta.main) {
  const logger = createPokebotsLogger("publish-update-manifest");
  const usage = "Usage: bun scripts/publish-update-manifest.ts sign <renderer folder> <folder> | upload <folder>";
  const parsed = readScriptArguments({ usage, options: {} as const, maxPositionals: 3 });
  if (parsed === null) process.exit(0);
  const [command, first, second] = parsed.positionals;
  const env = (name: string) => {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is not set.`);
    return value;
  };
  if (command === "sign" && first && second) {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: PROJECT_ROOT, encoding: "utf8" }).trim();
    const commit = git("rev-parse", "HEAD");
    const sequence = buildSequence(PROJECT_ROOT, commit);
    if (sequence === null) throw new Error("A shallow clone cannot count the commits. Fetch the full history.");
    // The build output has the paths of the repository: `<root>/out/renderer`, `<root>/out/main` and
    // `<root>/resources`. With the main process there, the manifest gets the Mac part.
    const root = resolve(first, "..", "..");
    const mac = existsSync(join(root, "out", "main"))
      ? { root, nativeShellHash: nativeShellHash(PROJECT_ROOT) }
      : undefined;
    const result = await signUpdate({
      rendererFolder: resolve(first),
      folder: resolve(second),
      commit,
      createdAt: new Date(git("show", "-s", "--format=%cI", commit)).toISOString(),
      sequence,
      ipcContractVersion: ipcContractVersion(PROJECT_ROOT),
      privateKey: createPrivateKey(Buffer.from(env("POKEBOTS_UPDATE_SIGNING_KEY"), "base64").toString("utf8")),
      mac,
    });
    logger.info(`Signed ${commit.slice(0, 7)} (sequence ${sequence}).`, result);
  } else if (command === "upload" && first && !second) {
    const result = await uploadUpdate(
      resolve(first),
      env("UPDATES_PUBLISH_URL"),
      {
        url: env("ACTIONS_ID_TOKEN_REQUEST_URL"),
        token: env("ACTIONS_ID_TOKEN_REQUEST_TOKEN"),
      },
      { url: process.env.UPDATES_PUBLIC_URL || PUBLIC_URL, publicKeys: UPDATE_SIGNING_PUBLIC_KEYS },
    );
    if (result.recovered) logger.info("An earlier run stored this commit. The channel gets that stored manifest.");
    if (result.channelUpdated) logger.info("Published the update.", result);
    else logger.info("A newer update is published already. The channel stays.", result);
  } else {
    throw new Error(usage);
  }
}
