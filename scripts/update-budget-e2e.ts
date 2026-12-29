#!/usr/bin/env bun
// The update budgets (`scripts/update-budget.ts`), run as CI runs it, in a child process with its own
// folder for each case: a report over a `block` limit fails, a slow one warns, a hang fails, a missing
// measurement of a `block` budget fails, and a normal one passes. Also checks that each group of the real
// budget file runs in a workflow, so that no budget is silently unused.
// Writes .openbot-build/update-budget-e2e/report.json
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Budget, Budgets } from "./update-budget";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "update-budget-e2e");
const work = await mkdtemp(join(tmpdir(), "pokebots-update-budget-"));

const budget = (path: string, unit: Budget["unit"], limit: number, gate: Budget["gate"], min?: number): Budget => ({
  group: "test",
  label: path,
  report: "report.json",
  path,
  unit,
  measured: limit,
  limit,
  ...(min !== undefined && { min }),
  gate,
});
const FIXTURE = [
  budget("size.bytes", "bytes", 1_000, "block"),
  budget("lost", "count", 0, "block"),
  budget("owners", "count", 1, "block", 1),
  budget("startMs", "ms", 100, "warn"),
];
const NORMAL = { size: { bytes: 1_000 }, lost: 0, owners: [1, 1], startMs: 90 };

type Json = number | string | null | Json[] | { [key: string]: Json | undefined };

async function run(
  name: string,
  report: Json,
  budgets: Json = { budgets: FIXTURE.map((entry) => ({ ...entry })) },
  flags: string[] = [],
) {
  const folder = join(work, name);
  await mkdir(folder);
  await writeFile(join(folder, "budgets.json"), JSON.stringify(budgets));
  if (report) await writeFile(join(folder, "report.json"), JSON.stringify(report));
  const summary = join(folder, "summary.md");
  return new Promise<{ status: number; output: string; summary: string }>((done) => {
    execFile(
      process.execPath,
      [
        join(import.meta.dirname, "update-budget.ts"),
        "test",
        `--root=${folder}`,
        `--budgets=${folder}/budgets.json`,
        ...flags,
      ],
      { env: { ...process.env, GITHUB_STEP_SUMMARY: summary }, timeout: 30_000 },
      async (error, stdout, stderr) =>
        done({
          status: error ? Number(error.code ?? -1) : 0,
          output: `${stdout}${stderr}`,
          summary: await readFile(summary, "utf8").catch(() => ""),
        }),
    );
  });
}

const cases: Record<string, { report: Json; status: number; expected: RegExp[]; budgets?: Json; flags?: string[] }> = {
  "normal passes": { report: NORMAL, status: 0, expected: [/\| size\.bytes .*\| pass \|/u, /\| owners .*\| pass \|/u] },
  "over a block limit fails": {
    report: { ...NORMAL, size: { bytes: 1_001 } },
    status: 1,
    expected: [/FAIL: over the limit/u, /::error::Update budget "size\.bytes"/u],
  },
  "over a block limit on main warns": {
    report: { ...NORMAL, size: { bytes: 1_001 } },
    status: 0,
    expected: [/FAIL: over the limit/u, /::warning::Update budget "size\.bytes"/u],
    flags: ["--warn"],
  },
  "a lost turn fails": { report: { ...NORMAL, lost: 1 }, status: 1, expected: [/\| lost .*FAIL: over/u] },
  "two database owners fail": {
    report: { ...NORMAL, owners: [1, 2] },
    status: 1,
    expected: [/\| owners .*FAIL: over/u],
  },
  "no database owner fails": { report: { ...NORMAL, owners: [0, 1] }, status: 1, expected: [/FAIL: under/u] },
  "a slow run warns": {
    report: { ...NORMAL, startMs: 900 },
    status: 0,
    expected: [/warn: over the limit/u, /::warning::Update budget "startMs"/u],
  },
  "a hang fails": { report: { ...NORMAL, startMs: 1_001 }, status: 1, expected: [/FAIL: hang/u] },
  "a missing value fails": {
    report: { size: {}, lost: 0, owners: [], startMs: 90 },
    status: 1,
    expected: [/\| size\.bytes \| none .*FAIL: no measurement/u, /\| owners \| none .*FAIL: no measurement/u],
  },
  "a missing report fails": { report: null, status: 1, expected: [/\| lost \| none .*FAIL: no measurement/u] },
  "a missing time only warns": {
    report: { ...NORMAL, startMs: null },
    status: 0,
    expected: [/\| startMs \| none .*warn: no measurement/u],
  },
  "a time that blocks is refused": {
    report: NORMAL,
    status: 1,
    expected: [/A time only warns/u],
    budgets: { budgets: [{ ...budget("startMs", "ms", 100, "block") }] },
  },
};

const report: { cases: Record<string, string>; groups?: string[]; passed: boolean } = { cases: {}, passed: false };
try {
  await Promise.all(
    Object.entries(cases).map(async ([name, test]) => {
      const result = await run(name.replaceAll(" ", "-"), test.report, test.budgets, test.flags);
      try {
        assert.equal(result.status, test.status, result.output);
        for (const pattern of test.expected) assert.match(result.output, pattern);
        if (!test.budgets) assert.ok(result.summary.includes("| Budget |"), "The table is in the job summary.");
        report.cases[name] = "passed";
      } catch (error) {
        report.cases[name] = `FAILED: ${error instanceof Error ? error.message : String(error)}`;
      }
    }),
  );
  assert.deepEqual(
    Object.values(report.cases).filter((result) => result !== "passed"),
    [],
  );

  const real = Budgets.parse(JSON.parse(await readFile(join(ROOT, "scripts/update-budgets.json"), "utf8")));
  const workflows = join(ROOT, ".github", "workflows");
  const texts = await Promise.all((await readdir(workflows)).map((file) => readFile(join(workflows, file), "utf8")));
  report.groups = [...new Set(real.budgets.map((entry) => entry.group))];
  for (const group of report.groups)
    assert.ok(
      texts.some((text) => new RegExp(`scripts/update-budget\\.ts ${group}\\b`, "u").test(text)),
      `No workflow checks the group "${group}".`,
    );
  for (const entry of real.budgets)
    assert.ok(entry.measured <= entry.limit, `The limit of "${entry.label}" is under its last value.`);
  report.passed = true;
} finally {
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(work, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
