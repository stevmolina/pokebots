#!/usr/bin/env bun
import { mkdirSync } from "node:fs";
// The headless runner CLI: pairs this machine with a home server
// (`join`), runs sessions for it (`run`), shows `status`, forgets a
// pairing (`leave`), and (on the home machine) manages pairing codes
// (`owner issue|list|revoke`).
//
// Secrets never travel on the command line: the pairing code comes from
// `--code-file` or standard input (a hidden prompt on a terminal), and the
// runner token lives in `servers.json` (mode 0600), passed only in the
// Authorization header. Usage and the systemd setup are in
// docs/headless-runner.md.
import { hostname } from "node:os";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { isAgentProvider } from "@pokebots/contracts/agent-providers";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { redactText, registerSecretValue } from "@pokebots/logging";
import packageJson from "../package.json";
import { startHeadlessRunner } from "../src/main/headless-runner";
import {
  defaultPairingDir,
  defaultRunnerDir,
  defaultUserDataDir,
  ensureRunnerDir,
  homeServerId,
  loadPairedHomes,
  type RunnerPairedHome,
  readRunnerId,
  readSecretFile,
  removePairedHome,
  savePairedHome,
} from "../src/main/headless-runner-store";
import {
  isRunnerMachineKind,
  pairRunner,
  RUNNER_TOKEN_PREFIX,
  RunnerHomeError,
  type RunnerMachineKind,
  resolveHomeUrl,
} from "../src/main/headless-runner-transport";

const USAGE = `Usage:
  openbot-runner join <home-url> [--name <name>] [--kind server|desktop] [--code-file <path>] [--dir <dir>]
  openbot-runner run [--dir <dir>] [--home <home-url>]
  openbot-runner explain < server.log
  openbot-runner status [--dir <dir>]
  openbot-runner leave <home-url> [--dir <dir>]
  openbot-runner owner issue [--trust strict|owner-server] [--ttl-minutes <n>] [--store-dir <dir>]
  openbot-runner owner list [--store-dir <dir>] [--json]
  openbot-runner owner revoke <runner-id> [--store-dir <dir>]

<home-url> is the home server, such as https://openbot.example.com. Plain http
works only to this computer, for development. The pairing code comes from
standard input (a hidden prompt on a terminal) or --code-file, never from an
argument: arguments stay visible to other users in the process list.`;

import { readRunnerProgram } from "../src/main/runner-program-file";
import { supervisedChild } from "../src/main/runner-supervisor";
import { serverRunnerId } from "../src/main/session-runner-client";
import { openRunnerPairingStore } from "../src/main/session-runner-pairing";

function fail(message: string, code = 1): never {
  process.stderr.write(`${redactText(message)}\n`);
  process.exit(code);
}

type FlagValues = ReturnType<typeof parseArgs>["values"];

function appVersion(): string | null {
  const version = packageJson.version;
  return typeof version === "string" ? version : null;
}

function parseFlags(
  args: string[],
  spec: NonNullable<Parameters<typeof parseArgs>[0]>["options"],
  allowPositionals: number,
) {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args,
      options: { ...spec, help: { type: "boolean", short: "h" } },
      strict: true,
      allowPositionals: true,
    });
    if (parsed.positionals.length > allowPositionals)
      throw new Error(`Unexpected argument '${parsed.positionals[allowPositionals] ?? ""}'.`);
  } catch (error) {
    process.stderr.write(`${redactText(error instanceof Error ? error.message : String(error))}\n\n${USAGE}\n`);
    process.exit(2);
  }
  if (parsed.values.help === true) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(0);
  }
  return parsed;
}

function stringFlag(values: FlagValues, name: string): string | undefined {
  const value = values[name];
  return typeof value === "string" && value ? value : undefined;
}

/** Reads piped stdin to the end. Null when stdin is a terminal. */
function readPipedStdin(): Promise<string | null> {
  if (stdin.isTTY) return Promise.resolve(null);
  return new Promise((resolve) => {
    let text = "";
    stdin.setEncoding("utf8");
    stdin.on("data", (chunk: string) => {
      text += chunk;
    });
    stdin.on("end", () => resolve(text));
    stdin.on("error", () => resolve(text));
  });
}

/** A hidden prompt for a terminal: the code never echoes. */
async function readHiddenPrompt(prompt: string): Promise<string> {
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve) => {
    let text = "";
    const onData = (chunk: Buffer) => {
      const char = chunk.toString("utf8");
      if (char === "\n" || char === "\r" || char === "\u0004") {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.off("data", onData);
        stdout.write("\n");
        resolve(text);
      } else if (char === "\u0003") {
        stdin.setRawMode(false);
        stdin.pause();
        process.exit(130);
      } else if (char === "\u007f") {
        text = text.slice(0, -1);
      } else if (char >= " " || char === "\t") {
        text += char;
      }
    };
    stdin.on("data", onData);
  });
}

async function readPairingCode(codeFile?: string): Promise<string> {
  if (codeFile) return readSecretFile(codeFile);
  const piped = await readPipedStdin();
  if (piped !== null) {
    const code = piped.trim();
    if (!code) fail("The pairing code on standard input is empty.");
    return code;
  }
  if (!stdin.isTTY) fail("Pipe the pairing code on standard input, or use --code-file.");
  const code = (await readHiddenPrompt("Pairing code: ")).trim();
  if (!code) fail("The pairing code is empty.");
  return code;
}

function defaultMachineName(): string {
  try {
    return hostname().slice(0, 64) || "server";
  } catch {
    return "server";
  }
}

function runnerDirOf(values: FlagValues): string {
  return ensureRunnerDir(stringFlag(values, "dir") ?? defaultRunnerDir());
}

async function joinCommand(args: string[]): Promise<void> {
  const parsed = parseFlags(
    args,
    {
      name: { type: "string" },
      kind: { type: "string" },
      "code-file": { type: "string" },
      dir: { type: "string" },
    },
    1,
  );
  const homeArg = parsed.positionals[0];
  if (!homeArg) fail(`Give the home URL.\n\n${USAGE}`, 2);
  const kindRaw = stringFlag(parsed.values, "kind") ?? "server";
  if (!isRunnerMachineKind(kindRaw)) fail(`--kind is server or desktop, not ${kindRaw}.`, 2);
  const kind: RunnerMachineKind = kindRaw;
  let homeUrl: string;
  try {
    homeUrl = resolveHomeUrl(homeArg);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 2);
  }
  const dir = runnerDirOf(parsed.values);
  const code = await readPairingCode(stringFlag(parsed.values, "code-file"));
  // Exact-match masking: a one-time code is random text that no redaction rule can see.
  registerSecretValue(code, { allowShort: true });
  const runnerId = serverRunnerId(readRunnerId(dir), homeServerId(homeUrl));
  const name = (stringFlag(parsed.values, "name") ?? defaultMachineName()).slice(0, 64);
  let answer: { token: string; runnerId: string };
  try {
    answer = await pairRunner(homeUrl, { code, runnerId, name, kind }, { appVersion: appVersion() });
  } catch (error) {
    if (error instanceof RunnerHomeError) fail(error.message);
    fail(error instanceof Error ? error.message : String(error));
  }
  if (!answer.token.startsWith(RUNNER_TOKEN_PREFIX)) fail("The home answered the pairing with an invalid token.");
  registerSecretValue(answer.token);
  savePairedHome(dir, {
    id: homeServerId(homeUrl),
    homeUrl,
    name,
    kind,
    token: answer.token,
    pairedAt: new Date().toISOString(),
  });
  process.stdout.write(
    `Paired ${name} with ${homeUrl} as ${kind}.\nStart it with: bun scripts/pokebots-headless-runner.ts run --dir ${dir}\n`,
  );
}

function pickHome(dir: string, homeFlag?: string): RunnerPairedHome {
  const homes = loadPairedHomes(dir);
  if (homeFlag) {
    const homeUrl = resolveHomeUrl(homeFlag);
    const found = homes.find((entry) => entry.homeUrl === homeUrl || entry.id === homeServerId(homeUrl));
    if (!found) fail(`This machine is not paired with ${homeUrl}: run join first.`);
    return found;
  }
  if (homes.length === 0) fail("This machine is paired with no home: run join first.");
  if (homes.length > 1)
    fail(
      `This machine is paired with ${homes.length} homes: name one with --home.\n` +
        homes.map((entry) => `  ${entry.homeUrl} (${entry.name})`).join("\n"),
    );
  const only = homes[0];
  if (!only) fail("This machine is paired with no home: run join first.");
  return only;
}

async function runCommand(args: string[]): Promise<void> {
  const supervisor = supervisedChild();
  const program = readRunnerProgram(supervisor?.program ?? process.argv[1] ?? "", supervisor?.failed ?? null);
  const parsed = parseFlags(args, { dir: { type: "string" }, home: { type: "string" } }, 0);
  const dir = runnerDirOf(parsed.values);
  const home = pickHome(dir, stringFlag(parsed.values, "home"));
  let runner: Awaited<ReturnType<typeof startHeadlessRunner>>;
  try {
    runner = await startHeadlessRunner({
      dir,
      homeUrl: home.homeUrl,
      token: home.token,
      name: home.name,
      kind: home.kind,
      appVersion: appVersion(),
      onUnauthorized: () => void shutdown(0),
      program,
      ...(supervisor
        ? {
            onConnected: supervisor.connected,
            onReplace: (id: string, file: string) => {
              supervisor.replace(id, file);
              // The message leaves before the process ends.
              setTimeout(() => process.exit(0), 100);
            },
          }
        : {}),
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  process.stdout.write(
    `Runner ${runner.runnerId} serves ${home.homeUrl} as ${home.kind} ` +
      `(providers: ${runner.providers().join(", ") || "none signed in"}).\n`,
  );
  let stopping = false;
  const shutdown = async (code: number) => {
    if (stopping) return;
    stopping = true;
    try {
      await runner.stop();
    } finally {
      process.exit(code);
    }
  };
  const stop = () => shutdown(0);
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
  supervisor?.onOrphaned(() => void stop());
  // The poll loop and the state heartbeat keep the process alive.
  await new Promise(() => undefined);
}

async function statusCommand(args: string[]): Promise<void> {
  const parsed = parseFlags(args, { dir: { type: "string" } }, 0);
  const dir = runnerDirOf(parsed.values);
  const homes = loadPairedHomes(dir);
  process.stdout.write(`Runner id: ${readRunnerId(dir)} (in ${dir})\n`);
  if (homes.length === 0) {
    process.stdout.write("Paired homes: none. Run join first.\n");
    return;
  }
  process.stdout.write("Paired homes:\n");
  for (const entry of homes)
    process.stdout.write(`  ${entry.homeUrl} as ${entry.kind} (${entry.name}, paired ${entry.pairedAt})\n`);
}

async function leaveCommand(args: string[]): Promise<void> {
  const parsed = parseFlags(args, { dir: { type: "string" } }, 1);
  const homeArg = parsed.positionals[0];
  if (!homeArg) fail(`Give the home URL to forget.\n\n${USAGE}`, 2);
  let homeUrl: string;
  try {
    homeUrl = resolveHomeUrl(homeArg);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 2);
  }
  const dir = runnerDirOf(parsed.values);
  if (removePairedHome(dir, homeServerId(homeUrl))) process.stdout.write(`Forgot ${homeUrl}.\n`);
  else fail(`This machine is not paired with ${homeUrl}.`);
}

function pairingStoreDir(values: FlagValues): string {
  const userData = stringFlag(values, "user-data-dir") ?? defaultUserDataDir();
  return stringFlag(values, "store-dir") ?? defaultPairingDir(userData);
}

function openPairingStore(storeDir: string) {
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  return openRunnerPairingStore(storeDir);
}

async function ownerIssue(args: string[]): Promise<void> {
  const parsed = parseFlags(
    args,
    {
      trust: { type: "string" },
      "ttl-minutes": { type: "string" },
      "store-dir": { type: "string" },
      "user-data-dir": { type: "string" },
    },
    0,
  );
  const trust = stringFlag(parsed.values, "trust") ?? "strict";
  if (trust !== "strict" && trust !== "owner-server") fail("--trust is strict or owner-server.", 2);
  const ttlRaw = stringFlag(parsed.values, "ttl-minutes") ?? "15";
  const ttlMinutes = Number(ttlRaw);
  if (!Number.isInteger(ttlMinutes) || ttlMinutes <= 0 || ttlMinutes > 24 * 60) fail("--ttl-minutes is 1 to 1440.", 2);
  const store = openPairingStore(pairingStoreDir(parsed.values));
  const issued = await store.issuePairingCode({ trust, ttlMs: ttlMinutes * 60_000 });
  process.stdout.write(
    `Pairing code (${trust}, one use, ${ttlMinutes} min): ${issued}\n` +
      "The runner operator runs: openbot-runner join <home-url>\n",
  );
}

async function ownerList(args: string[]): Promise<void> {
  const parsed = parseFlags(
    args,
    {
      json: { type: "boolean" },
      "store-dir": { type: "string" },
      "user-data-dir": { type: "string" },
    },
    0,
  );
  const store = openPairingStore(pairingStoreDir(parsed.values));
  const runners = store.listPairedRunners();
  if (parsed.values.json === true) {
    process.stdout.write(`${JSON.stringify(runners, null, 2)}\n`);
    return;
  }
  if (runners.length === 0) {
    process.stdout.write("Paired runners: none.\n");
    return;
  }
  process.stdout.write("Paired runners:\n");
  for (const entry of runners)
    process.stdout.write(
      `  ${entry.runnerId} ${entry.name} ${entry.kind} ${entry.trust} member ${entry.memberId} since ${new Date(entry.createdAt).toISOString()}\n`,
    );
}

async function ownerRevoke(args: string[]): Promise<void> {
  const parsed = parseFlags(args, { "store-dir": { type: "string" }, "user-data-dir": { type: "string" } }, 1);
  const runnerId = parsed.positionals[0];
  if (!runnerId) fail(`Give the runner id.\n\n${USAGE}`, 2);
  const store = openPairingStore(pairingStoreDir(parsed.values));
  if (await store.revokeRunner(runnerId)) process.stdout.write(`Revoked ${runnerId}.\n`);
  else fail(`No paired runner ${runnerId}.`);
}

async function ownerCommand(args: string[]): Promise<void> {
  const [sub, ...rest] = args;
  if (sub === "issue") return ownerIssue(rest);
  if (sub === "list") return ownerList(rest);
  if (sub === "revoke") return ownerRevoke(rest);
  fail(`owner is issue, list or revoke.\n\n${USAGE}`, 2);
}

const placementReasons = new Map([
  ["selected", "selected"],
  ["rank", "another machine ranked first on pressure or won a tie"],
  ["busy", "resource pressure, startup or concurrency limit"],
  ["offline", "no fresh heartbeat"],
  ["session", "no active server session"],
  ["provider", "provider missing or signed out"],
  ["home-provider", "home cannot run this provider"],
  ["github", "GitHub unavailable"],
  ["manual-only", "manual selection only"],
  ["folders", "requires home folders"],
  ["account", "requires a home account"],
  ["attachments", "attachments require the home"],
  ["home-only", "restricted to the home"],
  ["provider-tools", "no trusted tool bridge"],
  ["waiting-for-link", "waiting for runner connection"],
  ["no-reading", "no complete sample"],
]);

// Logs can also contain chat data. Print only validated fields and fixed descriptions.
async function explainPlacement(): Promise<void> {
  const lines = createInterface({ input: stdin, crlfDelay: Infinity });
  const marker = "[session-runner-host] Auto placement ";
  for await (const line of lines) {
    const start = line.indexOf(marker);
    if (start < 0) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line.slice(start + marker.length));
    } catch {
      continue;
    }
    if (!isDynamicRecord(entry) || !Array.isArray(entry.readings) || !isAgentProvider(entry.provider)) continue;
    const when = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/u.exec(line)?.[0] ?? "";
    stdout.write(`${when} Auto ${entry.provider}\n`);
    for (const reading of entry.readings) {
      if (
        !isDynamicRecord(reading) ||
        typeof reading.machine !== "number" ||
        !Number.isSafeInteger(reading.machine) ||
        reading.machine < 0 ||
        typeof reading.reason !== "string"
      )
        continue;
      const reason = placementReasons.get(reading.reason);
      if (!reason) continue;
      const machine = reading.machine === 0 ? "Home" : `Runner ${reading.machine}`;
      const score =
        typeof reading.score === "number" && Number.isFinite(reading.score)
          ? ` (pressure ${reading.score.toFixed(3)})`
          : "";
      stdout.write(`  ${machine}  ${reason}${score}\n`);
    }
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "explain") return explainPlacement();
  if (command === "join") return joinCommand(rest);
  if (command === "run") return runCommand(rest);
  if (command === "status") return statusCommand(rest);
  if (command === "leave") return leaveCommand(rest);
  if (command === "owner") return ownerCommand(rest);
  if (command === "--help" || command === "-h" || command === undefined) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  fail(`Unknown command ${command}.\n\n${USAGE}`, 2);
}

await main().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : String(error));
});
