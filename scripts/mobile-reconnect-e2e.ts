// Measures how fast the phone connects again to its servers over a far path, before and after the
// peer page keeps connection hints (`apps/mobile/src/features/workspace/model/peer-hints.ts`) and all
// servers start at once on a return to the app.
//
// The real peer code runs in Chrome (`scripts/mobile-reconnect-page.ts`): the `createRemoteTeamPeer`
// call of the phone's bridge page, without the hint store (`before`, as released) and with it
// (`after`). Signal and the host are fakes in the same page; the WebRTC connection is real, and the
// page header says how the far path is modelled. The scenarios:
// - cold-start: the app starts after 8 hours. A new page; the kept ICE servers are too old to use.
// - return-60s: a return after 60 s. The page and its connection stay; Signal is renewed and ICE restarts.
// - return-15m: a return after 15 min. The page stays; the host dropped the connection, so the peer
//   makes a new one on the same session.
// - return-15m-reload: as return-15m, but iOS ended the web view's process, so the page is new.
// - three-servers-return: return-15m-reload with 3 servers. `before` also holds the other servers
//   until the selected one is online or 3 s pass, as the phone did before this change.
//
// With `--page-changes`, it checks another thing: the same peer reads a chat page while the host sends the
// changed messages only (`conversation-page-delta-v1`), and an answer that does not fit its page.
//
// Run: `bun scripts/mobile-reconnect-e2e.ts [--latency=260] [--runs=3] [--browser-executable=<path>]`.
// Writes .openbot-build/mobile-reconnect-e2e/report.json and report.md, and exits non-zero when a run
// fails or `after` is not faster where the hints apply.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPokebotsLogger } from "@pokebots/logging";
import { chromium } from "playwright-core";
import { argument } from "./channel-e2e-support";
import type { Mode, RunResult, Scenario, StepTimes } from "./mobile-reconnect-page";

const NAME = "mobile-reconnect-e2e";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", NAME);
const ENTRY = resolve(import.meta.dirname, "mobile-reconnect-page.ts");
const PAGE_URL = "https://mobile-reconnect.test/";
const logger = createPokebotsLogger(NAME);

const latencyMs = Number(argument("latency") ?? "260");
assert.ok(Number.isInteger(latencyMs) && latencyMs > 0, "--latency takes a whole number of milliseconds.");
const runs = Number(argument("runs") ?? "3");
assert.ok(Number.isInteger(runs) && runs >= 1, "--runs takes a whole number, 1 or more.");
const browserExecutable = argument("browser-executable");

const SCENARIOS: Scenario[] = ["cold-start", "return-60s", "return-15m", "return-15m-reload", "three-servers-return"];
const MODES: Mode[] = ["before", "after"];
/** The scenarios where the page is new, so the hints must save round trips. */
const HINT_SCENARIOS = new Set<Scenario>(["cold-start", "return-15m-reload", "three-servers-return"]);
const STEPS: (keyof StepTimes)[] = [
  "ticket",
  "signalOpen",
  "ready",
  "channels",
  "auth",
  "connect",
  "compatibility",
  "firstRead",
];
const STEP_NAMES: Record<keyof StepTimes, string> = {
  ticket: "ticket",
  signalOpen: "signal open",
  ready: "ready",
  channels: "channels",
  auth: "auth",
  connect: "connect",
  compatibility: "compatibility",
  firstRead: "first read",
};

function median(values: readonly number[]): number | null {
  const sorted = values.filter(Number.isFinite).toSorted((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] ?? null)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
}

/** The median of each step of the selected server, and the time until all servers had their first read. */
function summarize(results: readonly RunResult[]) {
  const step = (name: keyof StepTimes) => median(results.map((result) => result.servers[0]?.[name] ?? Number.NaN));
  const steps: Record<keyof StepTimes, number | null> = {
    ticket: step("ticket"),
    signalOpen: step("signalOpen"),
    ready: step("ready"),
    channels: step("channels"),
    auth: step("auth"),
    connect: step("connect"),
    compatibility: step("compatibility"),
    firstRead: step("firstRead"),
  };
  return { steps, allServersMs: median(results.map((result) => result.allServersMs)) };
}

type Summary = Record<Scenario, Record<Mode, ReturnType<typeof summarize>>>;

async function bundle(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [ENTRY],
    target: "browser",
    format: "iife",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  });
  if (!result.success) {
    for (const message of result.logs) logger.error(String(message));
    throw new Error("The page did not build.");
  }
  const [output] = result.outputs;
  if (!output) throw new Error("The page build has no output.");
  return output.text();
}

const cell = (value: number | null) => (value === null ? "-" : `${value}`);
const roundTrips = (value: number | null) => (value === null ? "-" : (value / latencyMs).toFixed(1));

function table(summary: Summary): string {
  const lines: string[] = [];
  for (const scenario of SCENARIOS) {
    const { before, after } = summary[scenario];
    lines.push(
      `### ${scenario}`,
      "",
      "| Step (ms after start) | Before | After | Saved |",
      "| --- | --- | --- | --- |",
    );
    for (const step of STEPS) {
      const a = before.steps[step];
      const b = after.steps[step];
      lines.push(`| ${STEP_NAMES[step]} | ${cell(a)} | ${cell(b)} | ${a !== null && b !== null ? a - b : "-"} |`);
    }
    if (scenario === "three-servers-return") {
      const a = before.allServersMs;
      const b = after.allServersMs;
      lines.push(`| all 3 servers read | ${cell(a)} | ${cell(b)} | ${a !== null && b !== null ? a - b : "-"} |`);
    }
    const a = scenario === "three-servers-return" ? before.allServersMs : before.steps.firstRead;
    const b = scenario === "three-servers-return" ? after.allServersMs : after.steps.firstRead;
    lines.push("", `Total: ${roundTrips(a)} RT before, ${roundTrips(b)} RT after.`, "");
  }
  return lines.join("\n");
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const script = await bundle();
  const pageChanges = process.argv.includes("--page-changes");
  const browser = await chromium.launch({
    // CI installs the browser of Playwright, and runs only `--page-changes`.
    ...(browserExecutable ? { executablePath: browserExecutable } : pageChanges ? {} : { channel: "chrome" }),
    // Real addresses in the candidates, so the host in the same page reaches the phone's connection.
    args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
  });
  if (process.argv.includes("--foreground")) {
    try {
      const results = [];
      for (const scenario of ["healthy", "stale", "network-moved"] as const) {
        for (const mode of MODES) {
          const record = scenario === "stale" && process.argv.includes("--record");
          const context = await browser.newContext(
            record ? { viewport: { width: 900, height: 500 }, recordVideo: { dir: OUT } } : {},
          );
          const page = await context.newPage();
          await page.route(PAGE_URL, (route) =>
            route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Foreground recovery</title>" }),
          );
          await page.goto(PAGE_URL);
          await page.addScriptTag({ content: script });
          const result = await page.evaluate(
            ({ scenario, mode }) => {
              if (!window.mobileReconnect) throw new Error("The page has no harness.");
              return window.mobileReconnect.runForeground(scenario, mode);
            },
            { scenario, mode },
          );
          const video = page.video();
          if (record) {
            await page.screenshot({ path: resolve(OUT, `stale-${mode}.png`) });
            // Hold the final measured events for the viewer.
            await page.waitForTimeout(1_600);
          }
          await context.close();
          if (video) renameSync(await video.path(), resolve(OUT, `stale-${mode}.webm`));
          results.push(result);
          logger.info(JSON.stringify(result));
          assert.equal(result.keptBeforeProbe, scenario !== "network-moved");
          assert.equal(result.probeAnswered, scenario !== "stale");
        }
      }
      const before = results.find((result) => result.scenario === "stale" && result.mode === "before");
      const after = results.find((result) => result.scenario === "stale" && result.mode === "after");
      assert.ok(before && after && after.firstProbeMs < before.firstProbeMs);
      writeFileSync(resolve(OUT, "foreground.json"), JSON.stringify(results, null, 2));
      return;
    } finally {
      await browser.close();
    }
  }
  if (pageChanges) {
    try {
      const page = await (await browser.newContext()).newPage();
      await page.route(PAGE_URL, (route) =>
        route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Changed messages</title>" }),
      );
      await page.goto(PAGE_URL);
      await page.addScriptTag({ content: script });
      const result = await page.evaluate(() => {
        if (!window.mobileReconnect) throw new Error("The page has no harness.");
        return window.mobileReconnect.runPageChanges();
      });
      writeFileSync(resolve(OUT, "page-changes.json"), `${JSON.stringify(result, null, 2)}\n`);
      assert.deepEqual(result.pauses, [
        { step: "ticket", background: true, offline: 0, hostOffline: false },
        { step: "signal", background: true, offline: 0, hostOffline: false },
        { step: "failure", background: false, offline: 1, hostOffline: true },
        { step: "quick-return", background: false, offline: 0, hostOffline: false },
      ]);
      const first = { ok: true, texts: ["First", "Second", "Third"], references: ["quoted"] };
      const changed = { ok: true, texts: ["First", "Third, edited", "Fourth"], references: ["quoted"] };
      const failed = { ok: false, texts: [], references: [] };
      assert.deepEqual(result.reads, [first, changed, changed, failed, first]);
      assert.deepEqual(result.resumedMarks, { reads: [] });
      const [a, b] = ["A".repeat(43), "B".repeat(43)];
      assert.deepEqual(
        result.asks.map(({ pageTag, pageDelta }) => [pageTag, pageDelta === true]),
        [
          ["", false],
          [a, true],
          [b, true],
          [b, true],
          ["", false],
        ],
      );
      logger.info("The phone and web peer showed the changed messages, and read the full page after a bad answer.");
      return;
    } finally {
      await browser.close();
    }
  }
  const results: RunResult[] = [];
  try {
    for (const scenario of SCENARIOS)
      for (let index = 0; index < runs; index += 1)
        for (const mode of MODES) {
          const context = await browser.newContext();
          const page = await context.newPage();
          await page.route(PAGE_URL, (route) =>
            route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Mobile reconnect</title>" }),
          );
          await page.goto(PAGE_URL);
          await page.addScriptTag({ content: script });
          const result = await page.evaluate(
            (options) => {
              const harness = window.mobileReconnect;
              if (!harness) throw new Error("The page has no harness.");
              return harness.run(options);
            },
            { scenario, mode, rt: latencyMs },
          );
          await context.close();
          logger.info(
            `${scenario} ${mode} run ${index + 1}: first read ${result.servers[0]?.firstRead ?? "-"} ms, all ${result.allServersMs} ms${result.errors.length ? `, errors: ${result.errors.join("; ")}` : ""}`,
          );
          results.push(result);
        }
  } finally {
    await browser.close();
  }

  const of = (scenario: Scenario) => {
    const pick = (mode: Mode) =>
      summarize(results.filter((result) => result.scenario === scenario && result.mode === mode));
    return { before: pick("before"), after: pick("after") };
  };
  const summary: Summary = {
    "cold-start": of("cold-start"),
    "return-60s": of("return-60s"),
    "return-15m": of("return-15m"),
    "return-15m-reload": of("return-15m-reload"),
    "three-servers-return": of("three-servers-return"),
  };
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const report = { createdAt: new Date().toISOString(), commit, latencyMs, runs, summary, results };
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  const markdown = `# Mobile reconnect, ${latencyMs} ms round trip, median of ${runs} runs\n\n${table(summary)}`;
  writeFileSync(resolve(OUT, "report.md"), markdown);
  logger.info(`Wrote ${resolve(OUT, "report.json")} and report.md.\n${markdown}`);

  const failed = results.filter(
    (result) => result.errors.length > 0 || result.servers.some((steps) => steps.firstRead === null),
  );
  assert.equal(
    failed.length,
    0,
    `${failed.length} runs failed: ${failed.map((result) => result.errors.join("; ")).join(" | ")}`,
  );
  for (const scenario of HINT_SCENARIOS) {
    const { before, after } = summary[scenario];
    const a = scenario === "three-servers-return" ? before.allServersMs : before.steps.firstRead;
    const b = scenario === "three-servers-return" ? after.allServersMs : after.steps.firstRead;
    assert.ok(
      a !== null && b !== null && b < a - latencyMs,
      `${scenario}: after (${b} ms) is not faster than before (${a} ms).`,
    );
  }
}

await main();
