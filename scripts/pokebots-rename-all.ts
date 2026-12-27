// Preview committed source by default. Apply one verified patch with --write.
// --check exits 1 for pending changes. --styles includes the shared CSS namespace.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { run as catalogs, PRODUCT_NAME } from "./pokebots-rename-catalogs";
import { run as packages } from "./pokebots-rename-packages";

const root = resolve(import.meta.dirname, "..");
const output = join(root, ".openbot-build/pokebots-rename");
const oldName = "OpenBot";
const prefix = `--${oldName.toLowerCase()}-`;
const target = `--${PRODUCT_NAME.toLowerCase()}-`;
const labels = [
  ["apps/mobile/src/features/settings/screens/about-settings-screen.tsx", `const PRODUCT_NAME = "${oldName}";`],
  ["packages/brand/src/AppLogo.tsx", `"Animate ${oldName} logo"`],
  ["apps/mobile/src/features/rating-ask/model/rating-ask.ts", `"Feedback for ${oldName} @`],
] as const;

function git(cwd: string, args: string[], input?: string) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 128 << 20, input });
}

function paths(cwd: string, args: string[]) {
  return git(cwd, args).split("\0").filter(Boolean);
}

function rewrite(cwd: string, styles: boolean) {
  const options = { root: cwd, check: false, format: false, report: null };
  const scopes = packages(options);
  if (scopes.aliasEdits.some((edit) => edit.status === "anchor-missing")) {
    throw new Error("Missing migration alias anchor. Check the package alias definitions.");
  }
  const messages = catalogs(options);
  const updatedLabels = [];
  for (const [file, text] of labels) {
    const path = join(cwd, file);
    const before = readFileSync(path, "utf8");
    if (!before.includes(text)) continue;
    writeFileSync(path, before.replaceAll(text, text.replace(oldName, PRODUCT_NAME)));
    updatedLabels.push(file);
  }

  let tokens = 0;
  if (styles) {
    // Match consumers, declarations and dynamic prefix lookups together.
    const files = paths(cwd, [
      "grep",
      "-IlzF",
      "-e",
      prefix,
      "-e",
      target,
      "--",
      "apps",
      "packages",
      "src",
      "tools/ui-foundation",
      ".storybook",
      ".github",
      "docs",
      "scripts/*-e2e.ts",
      "scripts/generate-logo-color-icons.ts",
      "scripts/marketplace-card-page.ts",
    ]);
    const updates = new Map<string, string>();
    let hasTarget = false;
    for (const file of files) {
      const path = join(cwd, file);
      const before = readFileSync(path, "utf8");
      if (before.includes(target)) hasTarget = true;
      if (!before.includes(prefix)) continue;
      if (/(?:^|\s)--openbot-[\w-]+(?:=|\s|$)/m.test(before) && !file.endsWith(".css"))
        throw new Error(`Check possible command option in ${file}.`);
      tokens += before.split(prefix).length - 1;
      updates.set(path, before.replaceAll(prefix, target));
    }
    if (hasTarget && tokens) throw new Error("Both CSS namespaces are in use.");
    for (const [path, content] of updates) writeFileSync(path, content);
  }
  return { tokens, updatedLabels, messages: messages.valuesChanged, scopes: scopes.scopesRenamed };
}

function main() {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const check = args.includes("--check");
  const styles = args.includes("--styles");
  if ((write && check) || args.some((arg) => !["--write", "--check", "--styles"].includes(arg))) {
    throw new Error("Usage: bun scripts/pokebots-rename-all.ts [--write | --check] [--styles]");
  }
  const clean = () => {
    if (git(root, ["status", "--porcelain", "--untracked-files=no"])) throw new Error("Commit tracked edits first.");
  };
  clean();
  mkdirSync(output, { recursive: true });
  const copy = mkdtempSync(join(output, "preview-"));
  try {
    git(root, ["clone", "--quiet", "--shared", "--", root, copy]);
    const commit = git(copy, ["rev-parse", "HEAD"]).trim();
    const counts = rewrite(copy, styles);
    const files = paths(copy, ["diff", "--name-only", "-z"]);
    const patch = git(copy, ["diff", "--no-ext-diff", "--no-textconv", "--binary"]);
    const second = rewrite(copy, styles);
    if (
      second.tokens ||
      second.updatedLabels.length ||
      second.messages ||
      second.scopes ||
      git(copy, ["diff", "--no-ext-diff", "--no-textconv", "--binary"]) !== patch
    )
      throw new Error("A second pass changed the result.");
    const remaining = paths(copy, ["grep", "-IilzF", "-e", oldName]);
    if (patch) {
      git(copy, ["diff", "--check"]);
      clean();
      if (git(root, ["rev-parse", "HEAD"]).trim() !== commit) throw new Error("The checkout changed during preview.");
      git(root, ["apply", "--check"], patch);
      if (write) git(root, ["apply"], patch);
    }
    const report = { commit, write, styles, ...counts, second, files, remaining };
    writeFileSync(join(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(
      `${write ? "Changed" : "Would change"} ${files.length} files. ${remaining.length} files retain references.\n` +
        `${JSON.stringify(counts)}\nReport: .openbot-build/pokebots-rename/report.json\n`,
    );
    if (check && patch) process.exitCode = 1;
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

main();
