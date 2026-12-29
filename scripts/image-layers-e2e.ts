#!/usr/bin/env bun
// What a server with one image must download to get another: the layers that they share and the size
// of the rest. It reads manifests only and pulls no image. See docker/Dockerfile.
//
//   bun scripts/image-layers-e2e.ts <old> <new> [--limit-mb 80] [--platform linux/amd64]
//
// <old> and <new> are a file with the manifest of one platform, or an image in a registry, such as
// ghcr.io/stevmolina/pokebots:latest. The report is .openbot-build/image-layers/report.json.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { Schema } from "effect";

const run = promisify(execFile);

const Layer = Schema.Struct({ digest: Schema.String, size: Schema.Number });
const Manifest = Schema.Struct({ layers: Schema.Array(Layer) });
const Index = Schema.Struct({
  manifests: Schema.Array(
    Schema.Struct({
      digest: Schema.String,
      platform: Schema.optional(Schema.Struct({ os: Schema.String, architecture: Schema.String })),
    }),
  ),
});
const decodeDocument = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Union([Manifest, Index])));

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { "limit-mb": { type: "string" }, platform: { type: "string", default: "linux/amd64" } },
});
const [oldImage, newImage] = positionals;
if (!oldImage || !newImage) throw new Error("Usage: image-layers-e2e.ts <old> <new> [--limit-mb N]");
const limit = values["limit-mb"] === undefined ? undefined : Number(values["limit-mb"]);
if (limit !== undefined && !(limit >= 0)) throw new Error("--limit-mb must be a number of megabytes.");

async function inspect(reference: string): Promise<string> {
  const { stdout } = await run("docker", ["buildx", "imagetools", "inspect", "--raw", reference]);
  return stdout;
}

async function readLayers(source: string): Promise<(typeof Layer.Type)[]> {
  const isFile = existsSync(source);
  const document = decodeDocument(isFile ? await readFile(source, "utf8") : await inspect(source));
  if ("layers" in document) return [...document.layers];
  const match = document.manifests.find(
    (entry) => `${entry.platform?.os}/${entry.platform?.architecture}` === values.platform,
  );
  if (!match || isFile) throw new Error(`${source} has no manifest of ${values.platform}.`);
  // The repository of the reference, without its tag or digest.
  const repository = source.replace(/@.*$/, "").replace(/:[^:/]*$/, "");
  return readLayers(`${repository}@${match.digest}`);
}

const megabytes = (layers: readonly { size: number }[]) =>
  Math.round(layers.reduce((total, layer) => total + layer.size, 0) / 100_000) / 10;

const [before, after] = await Promise.all([readLayers(oldImage), readLayers(newImage)]);
const present = new Set(before.map((layer) => layer.digest));
// The classic image store of Docker keeps a layer only with the same layers below it, so a server
// downloads all from the first difference. The containerd image store keeps each layer by itself.
const first = after.findIndex((layer, index) => before[index]?.digest !== layer.digest);
const report = {
  old: oldImage,
  new: newImage,
  platform: values.platform,
  totalMb: megabytes(after),
  downloadMb: megabytes(first < 0 ? [] : after.slice(first)),
  downloadByDigestMb: megabytes(after.filter((layer) => !present.has(layer.digest))),
  // The layer of the app is the last one with files (docker/Dockerfile). An empty one can follow it.
  appBytes: after.findLast((layer) => layer.size > 1_000_000)?.size ?? null,
  limitMb: limit ?? null,
  layers: after.map((layer) => ({ ...layer, shared: present.has(layer.digest) })),
};

const directory = join(import.meta.dirname, "..", ".openbot-build", "image-layers");
await mkdir(directory, { recursive: true });
await writeFile(join(directory, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (limit !== undefined && report.downloadMb > limit) {
  process.stderr.write(`The update downloads ${report.downloadMb} MB, more than the limit of ${limit} MB.\n`);
  process.exitCode = 1;
}
