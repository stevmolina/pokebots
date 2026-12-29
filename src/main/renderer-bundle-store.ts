/**
 * The UI bundles on disk, in `<userData>/renderer-bundles/`. Agents can write to `userData`, so
 * nothing here is trusted: each load verifies the signature again, and each read verifies the file
 * against the signed manifest.
 *
 * - `manifests/<commit>.json`: the signed envelope, as it was downloaded.
 * - `files/<sha256>`: the files that the embedded UI does not have.
 * - `state.json`: which bundle is active.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { zstdDecompress } from "node:zlib";
import { Effect, Schema } from "effect";
import { z } from "zod";
import { MANIFEST_LIMITS, type ManifestPayload, matchesFile, sha256, verifyManifest } from "./renderer-bundle-manifest";

const decompress = promisify(zstdDecompress);
const DOWNLOADS_AT_ONCE = 6;

export class RendererUpdateFailure extends Schema.TaggedError<RendererUpdateFailure>()("RendererUpdateFailure", {
  cause: Schema.Defect(),
}) {}

export const attempt = <A>(operation: () => PromiseLike<A>): Effect.Effect<A, RendererUpdateFailure> =>
  Effect.tryPromise({ try: operation, catch: (cause) => new RendererUpdateFailure({ cause }) });

export interface RendererBundle {
  commit: string;
  sequence: number;
  ipcContractVersion: string;
  files: ReadonlyMap<string, { sha256: string; size: number }>;
}

export function toBundle(payload: ManifestPayload): RendererBundle {
  return {
    commit: payload.commit,
    sequence: payload.sequence,
    ipcContractVersion: payload.ipcContractVersion,
    files: new Map(payload.renderer.files.map((file) => [file.path, { sha256: file.sha256, size: file.size }])),
  };
}

const commitSchema = z.string().regex(/^[0-9a-f]{40}$/u);
const stateSchema = z.object({
  highestSequence: z.number().int().nonnegative(),
  active: commitSchema.nullable(),
  previous: commitSchema.nullable(),
  /** Downloaded and verified, and waits for a safe moment. */
  pending: commitSchema.nullable(),
  /** Set before the reload that activates a bundle, and cleared when its UI started. */
  activating: commitSchema.nullable(),
  bad: z.array(commitSchema).max(100),
});

export type RendererBundleState = z.infer<typeof stateSchema>;

export function createRendererBundleStore(directory: string, embeddedRoot: string) {
  const filesDirectory = join(directory, "files");
  const manifestsDirectory = join(directory, "manifests");
  const statePath = join(directory, "state.json");
  /** The files of the embedded UI by their hash. The app does not download these. */
  let embedded: Map<string, string> | undefined;

  async function writeAtomically(path: string, data: string | Uint8Array): Promise<void> {
    const temporary = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporary, data, { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  }

  async function prepare(): Promise<void> {
    for (const path of [directory, filesDirectory, manifestsDirectory]) {
      await mkdir(path, { recursive: true, mode: 0o700 });
    }
  }

  async function readState(): Promise<RendererBundleState> {
    try {
      return stateSchema.parse(JSON.parse(await readFile(statePath, "utf8")));
    } catch {
      return { highestSequence: 0, active: null, previous: null, pending: null, activating: null, bad: [] };
    }
  }

  async function writeState(state: RendererBundleState): Promise<void> {
    await writeAtomically(statePath, JSON.stringify(state));
  }

  /** The bundle of a saved manifest, or null when it is missing or its signature is not valid. */
  async function load(commit: string, publicKeys: readonly string[]): Promise<RendererBundle | null> {
    try {
      const path = join(manifestsDirectory, `${commit}.json`);
      if ((await stat(path)).size > MANIFEST_LIMITS.envelopeBytes) return null;
      const payload = verifyManifest(await readFile(path, "utf8"), publicKeys);
      return payload.commit === commit ? toBundle(payload) : null;
    } catch {
      return null;
    }
  }

  async function indexEmbedded(): Promise<Map<string, string>> {
    if (embedded) return embedded;
    const found = new Map<string, string>();
    for (const entry of await readdir(embeddedRoot, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      found.set(sha256(await readFile(path)), path);
    }
    embedded = found;
    return found;
  }

  /** The bytes of one file of a bundle, or null when no copy of it matches the signed hash. */
  async function read(file: { sha256: string; size: number }): Promise<Uint8Array<ArrayBuffer> | null> {
    for (const path of [(await indexEmbedded()).get(file.sha256), join(filesDirectory, file.sha256)]) {
      if (!path) continue;
      try {
        const bytes = await readFile(path);
        if (matchesFile(bytes, file)) return new Uint8Array(bytes);
      } catch {
        // Missing: try the next copy.
      }
    }
    return null;
  }

  /** Stores the manifest and each file that is not here yet. `fetchFile` gets the compressed file. */
  const install = Effect.fn("RendererBundleStore.install")(function* (
    envelopeText: string,
    bundle: RendererBundle,
    fetchFile: (name: string, maxBytes: number) => Effect.Effect<Uint8Array, RendererUpdateFailure>,
  ) {
    yield* attempt(prepare);
    const missing = new Map<string, { sha256: string; size: number }>();
    for (const file of bundle.files.values()) {
      if (!(yield* attempt(() => read(file)))) missing.set(file.sha256, file);
    }
    yield* Effect.forEach(
      missing.values(),
      Effect.fnUntraced(function* (file) {
        const compressed = yield* fetchFile(`files/${file.sha256}.zst`, file.size + 64 * 1024);
        const bytes = yield* attempt(() => decompress(compressed, { maxOutputLength: Math.max(file.size, 1) }));
        if (!matchesFile(bytes, file)) {
          return yield* new RendererUpdateFailure({ cause: new Error(`The file ${file.sha256} does not match.`) });
        }
        yield* attempt(() => writeAtomically(join(filesDirectory, file.sha256), bytes));
      }),
      { concurrency: DOWNLOADS_AT_ONCE, discard: true },
    );
    yield* attempt(() => writeAtomically(join(manifestsDirectory, `${bundle.commit}.json`), envelopeText));
    return missing.size;
  });

  /** Deletes each manifest and file that no bundle in `keep` uses. */
  async function prune(keep: readonly RendererBundle[]): Promise<void> {
    const manifests = new Set(keep.map((bundle) => `${bundle.commit}.json`));
    const files = new Set(keep.flatMap((bundle) => [...bundle.files.values()].map((file) => file.sha256)));
    for (const [folder, wanted] of [
      [manifestsDirectory, manifests],
      [filesDirectory, files],
    ] as const) {
      for (const name of await readdir(folder).catch(() => [])) {
        if (!wanted.has(name)) await rm(join(folder, name), { recursive: true, force: true });
      }
    }
  }

  return { prepare, readState, writeState, load, read, install, prune };
}
