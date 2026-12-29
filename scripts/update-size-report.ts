#!/usr/bin/env bun
// The sizes of the built app for the update budgets (`scripts/update-budgets.json`): what a client
// downloads for a new UI, and for all of `out/`. Each file is compressed alone, as the update server
// holds it (`scripts/publish-update-manifest.ts`). Run after `bun run build`.
// Writes .openbot-build/update-size/report.json. A missing folder writes no report.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { constants, zstdCompress } from "node:zlib";

const compress = promisify(zstdCompress);
const ROOT = resolve(import.meta.dirname, "..");
// Level 15 of the publisher takes six times as long for 4% smaller files. A budget needs only the same
// level each time.
const LEVEL = 9;
const PARALLEL = 4;

async function compressedBytes(folder: string): Promise<number> {
  const entries = await readdir(join(ROOT, folder), { recursive: true, withFileTypes: true });
  const queue = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  if (queue.length === 0) throw new Error(`${folder} has no file. Build the app first.`);
  let total = 0;
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
        const packed = await compress(await readFile(path), { params: { [constants.ZSTD_c_compressionLevel]: LEVEL } });
        total += packed.byteLength;
      }
    }),
  );
  return total;
}

const uiBytes = await compressedBytes("out/renderer");
const outBytes = uiBytes + (await compressedBytes("out/main")) + (await compressedBytes("out/preload"));
const directory = join(ROOT, ".openbot-build", "update-size");
await mkdir(directory, { recursive: true });
await writeFile(join(directory, "report.json"), `${JSON.stringify({ uiBytes, outBytes }, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ uiBytes, outBytes })}\n`);
