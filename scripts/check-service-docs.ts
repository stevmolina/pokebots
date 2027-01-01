import { execFileSync } from "node:child_process";
import { readScriptArguments } from "./script-arguments";

// Fails a pull request that changes a service without a change of docs/services.md. CI runs it in the
// `Check` job. The pull request body (PR_BODY) can say why the page needs no change:
//
//   Service docs: not needed - <reason>
//
//   bun scripts/check-service-docs.ts [--base HEAD^1] [--head HEAD]
//
// Keep the triggers short. A check that fires often gets skip lines, not documentation.

const USAGE = "Usage: bun scripts/check-service-docs.ts [--base <commit>] [--head <commit>]";
const PAGE = "docs/services.md";
const MIN_REASON_LENGTH = 10;

/** A change of one of these files is a change of where or how a service runs. */
const DEPLOY_FILES =
  /^(docker\/auth-api\.Dockerfile|remote\/compose\.yaml|apps\/[^/]+\/wrangler[^/]*\.jsonc|\.github\/workflows\/(mobile-ota|mobile-updates-deploy|update-manifest)\.yml)$/u;
/** Where a new or removed host or credential name shows that a service came or went. */
const SOURCE =
  /^(src\/|apps\/[^/]+\/src\/|packages\/[^/]+\/src\/|remote\/|docker\/|\.github\/workflows\/|apps\/[^/]+\/wrangler|apps\/mobile\/(app\.|eas\.json)|electron-builder)/u;
/** Text, tests and catalogs name many hosts that Pokebots does not use as a service. */
const NOT_SOURCE =
  /(\.(test|md|snap)|\.test\.[a-z]+|\.stories\.[a-z]+|\.generated\.[a-z]+)$|-(e2e|smoke)\b|(^|\/)(content|components|preview|stories|i18n|ui|fixtures)\/|marketplace|plugin|compare|guides|news|landing/iu;
const HOST = /(?:https|wss):\/\/((?:[a-z0-9-]+\.)+[a-z]{2,})(?![a-z0-9.$-])/giu;
const NO_SERVICE_HOST = /(^|\.)(example\.(com|org|net)|example|test|invalid|local|localhost|w3\.org|schema\.org)$/iu;
const CREDENTIAL =
  /\b[A-Z][A-Z0-9_]*_(?:API_KEY|SECRET|TOKEN|CLIENT_ID|CLIENT_SECRET|PRIVATE_KEY|PRIVATE_JWK|WEBHOOK_URL|DSN)\b/gu;
const ENV_FILE = /(^|\/)\.env\.[^/]+$/u;

function git(...args: string[]): string {
  try {
    return execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: "pipe" });
  } catch (error) {
    // `git grep` exits 1 when it finds nothing, and `git show` fails for a file that is not there.
    if (args[0] === "grep" || args[0] === "show") return "";
    throw error;
  }
}

/** True when a source file of `commit` has the text. */
function inSource(commit: string, text: string): boolean {
  return git("grep", "-l", "-I", "-F", "-e", text, commit)
    .split("\n")
    .map((line) => line.slice(commit.length + 1))
    .some((path) => SOURCE.test(path) && !NOT_SOURCE.test(path));
}

function envKeys(commit: string, path: string): Set<string> {
  return new Set(git("show", `${commit}:${path}`).match(/^[A-Z][A-Z0-9_]*(?==)/gmu) ?? []);
}

function serviceChanges(base: string, head: string, files: readonly string[]): string[] {
  const reasons = files.filter((path) => DEPLOY_FILES.test(path)).map((path) => `deployment file changed: ${path}`);

  for (const path of files.filter((file) => ENV_FILE.test(file))) {
    const before = envKeys(base, path);
    const after = envKeys(head, path);
    for (const key of after) if (!before.has(key)) reasons.push(`setting added to ${path}: ${key}`);
    for (const key of before) if (!after.has(key)) reasons.push(`setting removed from ${path}: ${key}`);
  }

  const sources = files.filter((path) => SOURCE.test(path) && !NOT_SOURCE.test(path));
  if (sources.length === 0) return reasons;
  const added: string[] = [];
  const removed: string[] = [];
  for (const line of git("diff", "-U0", "--no-renames", base, head, "--", ...sources).split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added.push(line);
    else if (line.startsWith("-") && !line.startsWith("---")) removed.push(line);
  }
  const hosts = (lines: readonly string[]) =>
    new Set(
      [...lines.join("\n").matchAll(HOST)]
        .map((match) => (match[1] ?? "").toLowerCase())
        .filter((host) => !NO_SERVICE_HOST.test(host)),
    );
  const names = (lines: readonly string[]) => new Set(lines.join("\n").match(CREDENTIAL) ?? []);

  // Only the first use and the last use count. One more call of a known service changes nothing.
  for (const host of hosts(added)) if (!inSource(base, `//${host}`)) reasons.push(`new service host: ${host}`);
  for (const host of hosts(removed)) if (!inSource(head, `//${host}`)) reasons.push(`service host removed: ${host}`);
  for (const name of names(added)) if (!inSource(base, name)) reasons.push(`new credential name: ${name}`);
  for (const name of names(removed)) if (!inSource(head, name)) reasons.push(`credential name removed: ${name}`);
  return reasons;
}

function skipReason(body: string): string {
  // The pull request template shows the line in a comment. That is not an answer.
  const text = body.replace(/<!--[\s\S]*?-->/gu, "");
  const reason = /^[ \t]*Service docs:[ \t]*not needed[ \t]*-(.*)$/imu.exec(text)?.[1]?.trim() ?? "";
  return reason.length >= MIN_REASON_LENGTH && !reason.startsWith("<") ? reason : "";
}

function main(): void {
  const parsed = readScriptArguments({
    usage: USAGE,
    maxPositionals: 0,
    options: { base: { type: "string" }, head: { type: "string" } },
  });
  if (!parsed) return;
  const base = parsed.values.base ?? "HEAD^1";
  const head = parsed.values.head ?? "HEAD";
  const files = git("diff", "--name-only", "--no-renames", base, head).split("\n").filter(Boolean);
  if (files.includes(PAGE)) return void process.stdout.write(`${PAGE} changed.\n`);
  const reasons = serviceChanges(base, head, files);
  if (reasons.length === 0) return void process.stdout.write("No service change found.\n");
  const list = reasons.map((reason) => `  - ${reason}`).join("\n");
  const skip = skipReason(process.env.PR_BODY ?? "");
  if (skip) return void process.stdout.write(`Service change:\n${list}\nSkipped by the pull request: ${skip}\n`);
  process.stderr.write(
    `::error::This pull request changes a service. Update ${PAGE}, or add "Service docs: not needed - <reason>" to the pull request body.\n${list}\n\nA change of the body does not start CI again. After you edit it, run: gh run rerun <run id> --failed\n`,
  );
  process.exitCode = 1;
}

main();
