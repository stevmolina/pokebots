// Exercise the command on a disposable copy of the current commit.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PRODUCT_NAME } from "./pokebots-rename-catalogs";

const root = resolve(import.meta.dirname, "..");
const out = join(root, ".openbot-build/pokebots-rename-e2e");
mkdirSync(out, { recursive: true });
const cwd = mkdtempSync(join(out, "checkout-"));
const read = (file: string) => readFileSync(join(cwd, file), "utf8");
const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
const run = (...args: string[]) =>
  spawnSync(process.execPath, ["scripts/pokebots-rename-all.ts", ...args], { cwd, encoding: "utf8" });
const commit = () =>
  git("-c", "user.name=Rename test", "-c", "user.email=test@example.invalid", "commit", "-qam", "Test rename");
try {
  git("clone", "--shared", "--quiet", "--", root, ".");
  const catalog = "packages/i18n/src/messages/en/connector.ts";
  const client = "src/renderer/src/features/web-client/WebApp.tsx";
  const original = read(catalog);
  const old = read("NOTICE").split("\n")[0]?.trim();
  assert.ok(old && old !== PRODUCT_NAME);
  const scope = `@${old.toLowerCase()}/contracts/`;
  const current = `@${PRODUCT_NAME.toLowerCase()}/contracts/`;
  assert.ok(original.includes(PRODUCT_NAME) && read(client).includes(current));
  writeFileSync(join(cwd, catalog), original.replace(PRODUCT_NAME, old));
  writeFileSync(join(cwd, client), read(client).replace(current, scope));
  const dirty = run("--write");
  assert.match(dirty.stderr, /Commit tracked edits first/);
  commit();
  const preview = run("--check", "--styles");
  assert.equal(preview.status, 1, preview.stderr);
  assert.match(preview.stdout, /Would change/);
  assert.equal(git("diff", "HEAD", "--name-only"), "");
  const write = run("--write", "--styles");
  assert.equal(write.status, 0, write.stderr);
  assert.equal(read(catalog), original);
  assert.ok(!read(client).includes(scope));
  assert.equal(
    git(
      "diff",
      "--name-only",
      "--",
      "LICENSE",
      "NOTICE",
      "src/backend/migrations",
      "electron-builder.custom.yml",
      "apps/mobile/app.json",
      "src/backend/database/database-core.ts",
    ),
    "",
  );
  const report = read(".openbot-build/pokebots-rename/report.json");
  commit();
  const again = run("--check", "--styles");
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Would change 0 files/);
  writeFileSync(join(out, "report.json"), report);
  process.stdout.write(`${write.stdout}${again.stdout}Verified. See .openbot-build/pokebots-rename-e2e/report.json\n`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
