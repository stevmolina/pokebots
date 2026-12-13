// Measures how fast the phone recovers from a drop while it is online, over a far path.
//
// The real peer code runs in Chrome (`scripts/mobile-reconnect-page.ts`, `runDrop`): the
// `createRemoteTeamPeer` call of the phone's bridge page, the phone's recovery loop
// (`createRemoteConnectionRecovery`) and its outbox rule. Signal and the host are fakes in the same
// page; the WebRTC connection is real, and the far path is the model of that page (round trips of
// `--latency` milliseconds). The drops:
// - network-loss-3s: the phone has no network for 3 s. Its sockets lose every frame, no close
//   arrives, and its path stays down until an ICE restart has used a new candidate. The platform
//   reports nothing when the network comes back.
// - network-loss-3s-online: the same loss, and the platform tells the page that the network is back.
// - data-channel-close: the host closes the phone's RPC data channel.
// - signal-socket-close: Signal closes the phone's socket while the path stays up.
//
// One second after the drop the person sends a message. The report holds, per scenario, the
// median of: ms until the path is usable again, ms until the phone reports the server online again,
// and ms until the host answers that message.
//
// Run: `bun scripts/mobile-drop-recovery-e2e.ts [--latency=280] [--runs=3] [--label=before]`
// Writes .openbot-build/mobile-drop-recovery-e2e/report.json and report.md, and exits non-zero when
// a run does not finish.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createOpenBotLogger } from "@pokebots/logging";
import { chromium } from "playwright-core";
import { argument } from "./channel-e2e-support";
import type { DropResult, DropScenario } from "./mobile-reconnect-page";

const NAME = "mobile-drop-recovery-e2e";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build", NAME);
const ENTRY = resolve(import.meta.dirname, "mobile-reconnect-page.ts");
const PAGE_URL = "https://mobile-drop-recovery.test/";
const logger = createOpenBotLogger(NAME);

const latencyMs = Number(argument("latency") ?? "280");
assert.ok(Number.isInteger(latencyMs) && latencyMs > 0, "--latency takes a whole number of milliseconds.");
const runs = Number(argument("runs") ?? "3");
assert.ok(Number.isInteger(runs) && runs >= 1, "--runs takes a whole number, 1 or more.");
const label = argument("label") ?? null;
const browserExecutable = argument("browser-executable");

const SCENARIOS: DropScenario[] = [
  "network-loss-3s",
  "network-loss-3s-online",
  "data-channel-close",
  "signal-socket-close",
];

function median(values: readonly (number | null)[]): number | null {
  const sorted = values.filter((value): value is number => value !== null).toSorted((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[middle] ?? null) : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
}

const cell = (value: number | null) => (value === null ? "-" : `${value}`);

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

type Summary = Record<
  DropScenario,
  { pathMs: number | null; onlineMs: number | null; offlineMs: number | null; queuedStartMs: number | null; queuedSendMs: number | null; attempts: number }
>;

function summarize(results: readonly DropResult[]): Summary {
  const summary = {} as Summary;
  for (const scenario of SCENARIOS) {
    const of = results.filter((result) => result.scenario === scenario);
    summary[scenario] = {
      pathMs: median(of.map((result) => result.pathMs)),
      onlineMs: median(of.map((result) => result.onlineMs)),
      offlineMs: median(of.map((result) => result.offlineMs)),
      queuedStartMs: median(of.map((result) => result.queuedStartMs)),
      queuedSendMs: median(of.map((result) => result.queuedSendMs)),
      attempts: median(of.map((result) => result.attempts)) ?? 0,
    };
  }
  return summary;
}

function table(summary: Summary): string {
  const lines = [
    "| Scenario | Path back (ms) | Online again (ms) | Message put to the peer (ms) | Message answered (ms) | Attempts |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const scenario of SCENARIOS) {
    const row = summary[scenario];
    lines.push(
      `| ${scenario} | ${cell(row.pathMs)} | ${cell(row.onlineMs)} | ${cell(row.queuedStartMs)} | ${cell(row.queuedSendMs)} | ${row.attempts} |`,
    );
  }
  return lines.join("\n");
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const script = await bundle();
  const browser = await chromium.launch({
    ...(browserExecutable ? { executablePath: browserExecutable } : { channel: "chrome" }),
    // Real addresses in the candidates, so the host in the same page reaches the phone's connection.
    args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
  });
  const results: DropResult[] = [];
  try {
    for (const scenario of SCENARIOS)
      for (let index = 0; index < runs; index += 1) {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.route(PAGE_URL, (route) =>
          route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Mobile drop recovery</title>" }),
        );
        await page.goto(PAGE_URL);
        await page.addScriptTag({ content: script });
        const result = await page.evaluate(
          (options) => {
            const harness = window.mobileReconnect;
            if (!harness) throw new Error("The page has no harness.");
            return harness.runDrop(options);
          },
          { scenario, rt: latencyMs },
        );
        await context.close();
        logger.info(
          `${scenario} run ${index + 1}: path ${result.pathMs ?? "-"} ms, online ${result.onlineMs ?? "-"} ms, message ${result.queuedSendMs ?? "-"} ms${result.errors.length ? `, errors: ${result.errors.join("; ")}` : ""}`,
        );
        results.push(result);
      }
  } finally {
    await browser.close();
  }

  const summary = summarize(results);
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const report = { createdAt: new Date().toISOString(), commit, label, latencyMs, runs, summary, results };
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  if (label) writeFileSync(resolve(OUT, `report-${label}.json`), `${JSON.stringify(report, null, 2)}\n`);
  const markdown = `# Mobile drop recovery, ${latencyMs} ms round trip, median of ${runs} runs${label ? ` (${label}, ${commit})` : ` (${commit})`}\n\n${table(summary)}\n`;
  writeFileSync(resolve(OUT, "report.md"), markdown);
  logger.info(`Wrote ${resolve(OUT, "report.json")} and report.md.\n${markdown}`);

  const unfinished = results.filter((result) => result.errors.includes("deadline"));
  assert.equal(
    unfinished.length,
    0,
    `${unfinished.length} runs did not finish: ${unfinished.map((result) => result.scenario).join(", ")}`,
  );
  const unsettled = results.filter((result) => result.queuedStartMs === null);
  assert.equal(unsettled.length, 0, `${unsettled.length} runs never put the queued message to the peer.`);
}

await main();
