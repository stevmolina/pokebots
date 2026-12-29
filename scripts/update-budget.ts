#!/usr/bin/env bun
// Compares measured values with the budgets of an update (`scripts/update-budgets.json`).
//
//   bun scripts/update-budget.ts <group>... [--warn] [--budgets=<file>] [--root=<folder>]
//
// A group is the set of budgets whose reports one CI job makes. Each budget names a JSON report and a
// path in it. The table goes to stdout and to the job summary. Exit 1 for a broken `block` budget, for
// a `block` budget with no measurement, and for a time above ten times its last value (a hang). Each
// other problem is a warning. With `--warn` nothing fails: a size on `main` can come from two pull
// requests that each fit. See docs/development-checks.md (Update budgets).
import { appendFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { z } from "zod";
import { readScriptArguments } from "./script-arguments";

const TIME_UNITS = ["ms", "seconds"];
/** A time above this many times its last value is a hang, not a slow runner. */
const HANG_FACTOR = 10;

const Budget = z
  .strictObject({
    group: z.string().regex(/^[a-z]+$/u),
    label: z.string(),
    report: z.string(),
    path: z.string(),
    unit: z.enum(["bytes", "count", "ms", "seconds"]),
    measured: z.number().nonnegative(),
    limit: z.number().nonnegative(),
    min: z.number().optional(),
    gate: z.enum(["block", "warn"]),
  })
  .refine((budget) => budget.gate === "warn" || !TIME_UNITS.includes(budget.unit), {
    message: "A time only warns.",
  });
export type Budget = z.infer<typeof Budget>;

export const Budgets = z.strictObject({ budgets: z.array(Budget) });

/** The numbers at `path`: one number, or each number of an array. `null` when there is no measurement. */
async function measure(root: string, budget: Budget): Promise<number[] | null> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(join(root, budget.report), "utf8"));
  } catch {
    return null;
  }
  for (const key of budget.path.split(".")) {
    if (!isDynamicRecord(value)) return null;
    value = value[key];
  }
  const values = Array.isArray(value) ? value : [value];
  return values.length > 0 && values.every((entry) => Number.isFinite(entry)) ? values.map(Number) : null;
}

function show(value: number, unit: Budget["unit"]): string {
  if (unit === "bytes") return `${(value / 1_000_000).toFixed(2)} MB`;
  return unit === "count" ? String(value) : `${value} ${unit}`;
}

type Result = "pass" | "warn" | "FAIL";

function judge(budget: Budget, values: number[] | null): { result: Result; reason: string } {
  const broken: Result = budget.gate === "block" ? "FAIL" : "warn";
  if (!values) return { result: broken, reason: "no measurement" };
  const worst = Math.max(...values);
  if (budget.min !== undefined && Math.min(...values) < budget.min)
    return { result: broken, reason: "under the limit" };
  if (TIME_UNITS.includes(budget.unit) && worst > budget.measured * HANG_FACTOR)
    return { result: "FAIL", reason: "hang" };
  return worst > budget.limit ? { result: broken, reason: "over the limit" } : { result: "pass", reason: "" };
}

async function checkBudgets(budgets: readonly Budget[], root: string) {
  const rows = await Promise.all(
    budgets.map(async (budget) => {
      const values = await measure(root, budget);
      return { budget, values, ...judge(budget, values) };
    }),
  );
  const table = [
    "| Budget | Now | Limit | Last measured | Result |",
    "| --- | --- | --- | --- | --- |",
    ...rows.map(({ budget, values, result, reason }) => {
      const now = values ? show(Math.max(...values), budget.unit) : "none";
      const verdict = reason ? `${result}: ${reason}` : result;
      return `| ${budget.label} | ${now} | ${show(budget.limit, budget.unit)} | ${show(budget.measured, budget.unit)} | ${verdict} |`;
    }),
  ].join("\n");
  return { rows, table };
}

if (import.meta.main) {
  const parsed = readScriptArguments({
    usage: "bun scripts/update-budget.ts <group>... [--warn] [--budgets=<file>] [--root=<folder>]",
    options: { budgets: { type: "string" }, root: { type: "string" }, warn: { type: "boolean" } },
    maxPositionals: 8,
  });
  if (parsed !== null) {
    const root = resolve(parsed.values.root ?? join(import.meta.dirname, ".."));
    const file = parsed.values.budgets ?? join(import.meta.dirname, "update-budgets.json");
    const { budgets } = Budgets.parse(JSON.parse(await readFile(file, "utf8")));
    const groups = parsed.positionals;
    if (groups.length === 0 || groups.some((group) => !budgets.some((budget) => budget.group === group)))
      throw new Error(`Name a group of the budget file. Got: ${groups.join(" ") || "none"}.`);
    const { rows, table } = await checkBudgets(
      budgets.filter((budget) => groups.includes(budget.group)),
      root,
    );
    const title = `### Update budgets: ${groups.join(", ")}`;
    process.stdout.write(`${title}\n\n${table}\n`);
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (summary) await appendFile(summary, `${title}\n\n${table}\n\n`);
    for (const { budget, result, reason } of rows) {
      if (result === "pass") continue;
      const level = result === "FAIL" && !parsed.values.warn ? "error" : "warning";
      process.stdout.write(
        `::${level}::Update budget "${budget.label}": ${reason}. See scripts/update-budgets.json.\n`,
      );
    }
    if (!parsed.values.warn && rows.some((row) => row.result === "FAIL")) process.exitCode = 1;
  }
}
