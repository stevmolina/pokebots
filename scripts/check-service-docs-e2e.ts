import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Runs scripts/check-service-docs.ts on the commits of a temporary repository.

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(projectRoot, "scripts/check-service-docs.ts");
const reportPath = join(projectRoot, ".openbot-build/check-service-docs-e2e.json");
const repository = await mkdtemp(join(tmpdir(), "check-service-docs-"));

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", ...args], {
    cwd: repository,
    encoding: "utf8",
  }).trim();

async function commit(files: Record<string, string>): Promise<string> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(repository, path)), { recursive: true });
    await writeFile(join(repository, path), content);
  }
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", "e2e");
  return git("rev-parse", "HEAD");
}

const SERVICE = "src/transport.ts";
const before = `const url = "https://analytics.old-host.dev/track";\n`;
const after = `const url = "https://api.new-host.dev/track";\n`;

const cases: { name: string; files: Record<string, string>; body?: string; status: number }[] = [
  { name: "fires for a changed service host", files: { [SERVICE]: after }, status: 1 },
  { name: "passes with a change of the page", files: { [SERVICE]: after, "docs/services.md": "new\n" }, status: 0 },
  {
    name: "passes with a reason",
    files: { [SERVICE]: after },
    body: "Service docs: not needed - the host is a test double",
    status: 0,
  },
  { name: "fails with an empty reason", files: { [SERVICE]: after }, body: "Service docs: not needed - ", status: 1 },
  {
    name: "fails with the line in a comment",
    files: { [SERVICE]: after },
    body: "<!--\nService docs: not needed - the text of the template\n-->",
    status: 1,
  },
  { name: "fires for a new setting", files: { ".env.production": "A=1\nNEW_SETTING=2\n" }, status: 1 },
  { name: "ignores a new value of a setting", files: { ".env.production": "A=2\n" }, status: 0 },
  { name: "ignores an unrelated change", files: { [SERVICE]: `${before}export const retries = 2;\n` }, status: 0 },
  { name: "ignores a host in a test", files: { "src/transport.test.ts": after }, status: 0 },
];

try {
  git("init", "-q");
  const base = await commit({ [SERVICE]: before, ".env.production": "A=1\n", "docs/services.md": "old\n" });
  const results = [];
  for (const { name, files, body, status } of cases) {
    git("checkout", "-q", "--detach", base);
    const head = await commit(files);
    const run = spawnSync(process.execPath, [script, "--base", base, "--head", head], {
      cwd: repository,
      encoding: "utf8",
      env: { ...process.env, PR_BODY: body ?? "" },
    });
    results.push({ name, expected: status, actual: run.status, output: `${run.stdout}${run.stderr}`.trim() });
  }
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(results, null, 2)}\n`);
  const failed = results.filter((result) => result.actual !== result.expected);
  for (const result of failed) process.stderr.write(`FAILED: ${result.name}\n${result.output}\n`);
  process.stdout.write(`${results.length - failed.length} of ${results.length} cases passed. Report: ${reportPath}\n`);
  if (failed.length > 0) process.exitCode = 1;
} finally {
  await rm(repository, { recursive: true, force: true });
}
