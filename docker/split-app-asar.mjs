// Moves the dependencies of a release out of app.asar, into app.asar.unpacked, so that the server
// image can put them in their own layer (docker/Dockerfile). A new commit then changes app.asar, but
// not the dependencies. This is the format of `asarUnpack` in electron-builder: Electron reads an
// unpacked file through the same path, so no code changes. Only the server image does this. Linux
// does not check the integrity of app.asar, so the fuses of the release stay true.
//
//   bun split-app-asar.mjs <resources folder>
import { chmod, mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const MOVED = "node_modules";

const resources = process.argv[2];
if (!resources) throw new Error("Usage: split-app-asar.mjs <resources folder>");

const archive = join(resources, "app.asar");
const source = await readFile(archive);
// Two Chromium pickles: the size of the second one, then the header JSON with its length.
const headerSize = source.readUInt32LE(4);
const header = JSON.parse(source.toString("utf8", 16, 16 + source.readUInt32LE(12)));
const contents = 8 + headerSize;

const kept = [];
const moved = [];
let offset = 0;
function walk(node, path) {
  for (const [name, entry] of Object.entries(node.files)) {
    const relative = path ? `${path}/${name}` : name;
    if (entry.files) walk(entry, relative);
    // Links and files that are unpacked already have no bytes in the archive.
    else if (entry.offset !== undefined) {
      const start = contents + Number(entry.offset);
      const data = source.subarray(start, start + entry.size);
      if (data.length !== entry.size) throw new Error(`app.asar is too short for ${relative}`);
      if (relative.startsWith(`${MOVED}/`)) {
        delete entry.offset;
        entry.unpacked = true;
        moved.push({ relative, data, executable: entry.executable === true });
      } else {
        entry.offset = String(offset);
        offset += entry.size;
        kept.push(data);
      }
    }
  }
}
walk(header, "");
if (moved.length === 0) throw new Error(`app.asar has no files in ${MOVED}/`);

for (const file of moved) {
  const target = join(`${archive}.unpacked`, file.relative);
  await mkdir(dirname(target), { recursive: true, mode: 0o755 });
  await writeFile(target, file.data);
  await chmod(target, file.executable ? 0o755 : 0o644);
}

const json = Buffer.from(JSON.stringify(header));
const padded = Math.ceil(json.length / 4) * 4;
const prefix = Buffer.alloc(16 + padded);
prefix.writeUInt32LE(4, 0);
prefix.writeUInt32LE(8 + padded, 4);
prefix.writeUInt32LE(4 + padded, 8);
prefix.writeUInt32LE(json.length, 12);
json.copy(prefix, 16);

const next = `${archive}.next`;
const file = await open(next, "w", 0o644);
await file.writeFile(prefix);
for (const data of kept) await file.writeFile(data);
await file.close();
await rename(next, archive);
console.log(`Moved ${moved.length} files of ${MOVED}/ out of app.asar.`);
