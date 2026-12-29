/**
 * An update that changes `pokebots-runner` while turns run: the real agent service in separate host
 * processes, real runners of two or three builds (the bundled script, then copies with another hash)
 * and fake CLIs. The turns of the earlier runner go on to their end, new work goes to the runner of
 * the new app, and the earlier one stops after its last work. Also a third update while two runners
 * live, the frozen runner of protocol 2, and an earlier runner that is killed while it drains.
 * A proxy port of the app, which one runner holds, serves the agents of both. No provider account. Report: `.openbot-build/runner-drain-e2e/report.json`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  alive,
  type Build,
  type Case,
  FAKE_CODEX,
  type Host,
  hostProcess,
  killStarted,
  PROXY_HOLDS,
  PROXY_SECRET,
  type Provider,
  providerArgument,
  type State,
  testCase,
  until,
} from "./runner-e2e-harness";
import { FAKE_CLAUDE, run } from "./runner-fake-claude";
import { FAKE_OPENCODE } from "./runner-fake-opencode";

const OUT = resolve(import.meta.dirname, "../.openbot-build/runner-drain-e2e");
const PARALLEL = 4;

type Result = Record<string, number | string | boolean>;
interface Builds {
  a: Build;
  b: Build;
  c: Build;
  /** The frozen runner of protocol 2 as the earlier app's runner. */
  released: Build;
}

/** How long each earlier runner lived after its last work could end. */
const drainMs: number[] = [];

/** The runner that started the CLI of the last turn whose script holds `marker`. */
function runnerOf(test: Case, marker: string): number {
  const script = (text = "") => {
    const encoded = /run:([\w-]+)/u.exec(text)?.[1];
    return encoded ? Buffer.from(encoded, "base64url").toString("utf8") : text;
  };
  const turn = test.turns().findLast((entry) => script(entry.text).includes(marker));
  const parent = test.protocol().find((entry) => entry.pid === turn?.pid && entry.parent)?.parent;
  assert.ok(parent, `The turn "${marker}" ran in a CLI.`);
  return parent;
}

const lastPid = (test: Case, slot: string): number => {
  const pid = test.runnerPid(slot);
  assert.ok(pid, `A runner in ${slot}.`);
  return pid;
};

/** Waits for the end of the runner `pid`, which its last work permits now. */
async function ended(pid: number): Promise<void> {
  const started = performance.now();
  await until(`the end of the runner ${pid}`, () => !alive(pid));
  drainMs.push(Math.round(performance.now() - started));
}

const copies = (test: Case) => readdirSync(join(test.folder, "installed")).length;

const say = (marker: string) => run(["delta", `${marker} `], ["gate", marker], ["delta", "done"]);
const quick = (marker: string) => run(["delta", `${marker} ok`]);

/** The last answer of the chat, byte for byte, and nothing interrupted. */
async function whole(test: Case, host: Host, agentId: string, ...answers: string[]): Promise<State> {
  const state = await test.answer(host, agentId, answers.at(-1) ?? "");
  const done = await test.finished(host, agentId);
  assert.deepEqual(done.text.slice(-answers.length), answers);
  assert.equal(test.interrupted(done), 0, "No turn is interrupted.");
  return state;
}

const clean = (turns: number, test: Case, expected: number): Result => {
  assert.equal(turns, expected, "One turn/start for each message.");
  return { interrupted: 0, lostCharacters: 0, repeated: turns - expected, runnerCopies: copies(test) };
};

/**
 * Claude, one CLI for each chat: a long turn over the change, another chat on the new runner, the
 * next message of the long chat after its turn, and the end of the earlier runner.
 */
async function changeOver(test: Case, builds: Builds): Promise<Result> {
  let host = await test.start(builds.a);
  const first = await host.create("First");
  const second = await host.create("Second");
  await host.call("send", { agentId: first, text: say("long") });
  await test.answer(host, first, "long ");
  const old = lastPid(test, "runner");
  await host.restart();
  host = await test.start(builds.b);
  await test.answer(host, first, "long ");
  await host.call("send", { agentId: second, text: quick("other") });
  await whole(test, host, second, "other ok");
  const next = lastPid(test, "runner-2");
  assert.equal(runnerOf(test, "other ok"), next, "A new turn in another chat uses the new runner.");
  await host.call("send", { agentId: first, text: quick("after") });
  assert.ok(alive(old), "The earlier runner keeps the long turn.");
  test.open("long");
  await whole(test, host, first, "long done", "after ok");
  assert.equal(runnerOf(test, "after ok"), next, "The same chat moves after its turn.");
  await ended(old);
  await until("one copy of a runner", () => copies(test) === 1);
  await host.quit();
  return clean(test.turns().length, test, 5);
}

/** Claude: an agent with background work in the earlier runner stays there, so no chat has two CLIs. */
async function background(test: Case, builds: Builds): Promise<Result> {
  let host = await test.start(builds.a);
  const agent = await host.create("Background");
  const other = await host.create("Other");
  await host.call("send", { agentId: agent, text: run(["background", "sub"], ["delta", "started"]) });
  await test.waits("sub");
  await until("the background work", async () => {
    const value = await host.state(agent);
    return value.activeTurnId === null && value.backgroundWork > 0;
  });
  const old = lastPid(test, "runner");
  await host.restart();
  host = await test.start(builds.b);
  await until("the background work again", async () => (await host.state(agent)).backgroundWork > 0);
  await host.call("send", { agentId: other, text: quick("other") });
  await whole(test, host, other, "other ok");
  await host.call("send", { agentId: agent, text: quick("meanwhile") });
  await whole(test, host, agent, "meanwhile ok");
  assert.equal(runnerOf(test, "meanwhile ok"), old, "The busy agent stays in the earlier runner.");
  test.open("sub");
  await test.answer(host, agent, "the subagent ended");
  await ended(old);
  await host.call("send", { agentId: agent, text: quick("then") });
  await whole(test, host, agent, "then ok");
  assert.equal(runnerOf(test, "then ok"), lastPid(test, "runner-2"));
  await host.quit();
  return clean(test.turns().length, test, 6);
}

/** Claude: a second update while the first drain still runs. The older runner ends first. */
async function thirdUpdate(test: Case, builds: Builds): Promise<Result> {
  let host = await test.start(builds.a);
  const x = await host.create("X");
  const y = await host.create("Y");
  const z = await host.create("Z");
  await host.call("send", { agentId: x, text: say("oldest") });
  await test.answer(host, x, "oldest ");
  const a = lastPid(test, "runner");
  await host.restart();
  host = await test.start(builds.b);
  await host.call("send", { agentId: y, text: say("middle") });
  await test.answer(host, y, "middle ");
  const b = lastPid(test, "runner-2");
  assert.equal(runnerOf(test, "middle"), b);
  await host.restart();
  host = await test.start(builds.c);
  await test.answer(host, x, "oldest ");
  await test.answer(host, y, "middle ");
  await host.call("send", { agentId: z, text: quick("meanwhile") });
  await whole(test, host, z, "meanwhile ok");
  assert.equal(runnerOf(test, "meanwhile ok"), b, "Two runners live, so the middle one takes new work.");
  assert.deepEqual([test.runnerPid("runner"), test.runnerPid("runner-2")], [a, b], "At most two runners.");
  test.open("oldest");
  await whole(test, host, x, "oldest done");
  await ended(a);
  await until("the newest runner", async () => {
    const pid = test.runnerPid("runner");
    return pid !== null && pid !== a && alive(pid);
  });
  const c = lastPid(test, "runner");
  await host.call("send", { agentId: z, text: quick("newest") });
  await whole(test, host, z, "newest ok");
  assert.equal(runnerOf(test, "newest ok"), c, "After the oldest ended, new work uses the newest.");
  assert.ok(alive(b), "The middle runner keeps its turn.");
  test.open("middle");
  await whole(test, host, y, "middle done");
  await ended(b);
  await until("one copy of a runner", () => copies(test) === 1);
  await host.quit();
  return clean(test.turns().length, test, 7);
}

/** Codex and OpenCode have one process for all chats, so each stays in the earlier runner until it is idle. */
async function oneProcessWhenIdle(test: Case, builds: Builds): Promise<Result> {
  let host = await test.start(builds.a);
  const first = await host.create("First");
  const second = await host.create("Second");
  await host.call("send", { agentId: first, text: say("long") });
  await test.answer(host, first, "long ");
  const old = lastPid(test, "runner");
  const { threadId } = await host.state(first);
  await host.restart();
  host = await test.start(builds.b);
  await host.call("send", { agentId: second, text: quick("other") });
  await whole(test, host, second, "other ok");
  assert.equal(runnerOf(test, "other ok"), old, "One process while it has a turn.");
  test.open("long");
  await whole(test, host, first, "long done");
  await ended(old);
  await host.call("send", { agentId: first, text: quick("after") });
  await whole(test, host, first, "long done", "after ok");
  const next = runnerOf(test, "after ok");
  assert.notEqual(next, old, "Then it moves to a new runner.");
  // The folder of the earlier runner is free again.
  assert.equal(lastPid(test, "runner"), next);
  assert.equal((await host.state(first)).threadId, threadId);
  await until("one copy of a runner", () => copies(test) === 1);
  await host.quit();
  return clean(test.turns().length, test, 5);
}

/** The runner of the earlier app speaks protocol 2 as it was released, with an open question. */
async function releasedProtocol(test: Case, builds: Builds): Promise<Result> {
  let host = await test.start(builds.released);
  const agent = await host.create("Released");
  await host.call("send", {
    agentId: agent,
    text: run(["delta", "ask "], ["question"], ["delta", "and "], ["gate", "long"], ["delta", "done"]),
  });
  await until("the card", async () => (await host.state(agent)).questions.length === 1);
  const old = lastPid(test, "runner");
  await host.restart();
  host = await test.start(builds.b);
  const [requestId = ""] = await until("the card again", async () => {
    const { questions } = await host.state(agent);
    return questions.length > 0 && questions;
  });
  await host.call("respond", { requestId: String(requestId), answers: JSON.stringify({ color: ["Blue"] }) });
  // The answered question is a message of its own, after the text of the turn.
  const card = "Question: Which color?\nAnswer: Blue";
  await until("the answer goes on", async () => (await host.state(agent)).text.includes("ask and "));
  test.open("long");
  await whole(test, host, agent, "ask and done", card);
  await ended(old);
  await host.call("send", { agentId: agent, text: quick("after") });
  await whole(test, host, agent, "after ok");
  assert.equal(runnerOf(test, "after ok"), lastPid(test, "runner"));
  const violations = join(test.folder, "runner", "violations.log");
  assert.equal(existsSync(violations) ? readFileSync(violations, "utf8") : "", "", "Only protocol 2 messages.");
  await host.quit();
  return clean(test.turns().length, test, 3);
}

/** A call of an agent to a loopback proxy of the app. Gives the build of the app that answered. */
async function callProxy(port: unknown, path = "/", secret = PROXY_SECRET): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}`, connection: "close" },
    body: "{}",
    signal: AbortSignal.timeout(20_000),
  });
  return response.ok ? response.text() : String(response.status);
}

/**
 * A proxy port has one listener. The earlier runner keeps it while it drains, and the agents of both
 * runners call it there. It moves to the new runner when the earlier one ends.
 */
async function proxyPort(test: Case, builds: Builds): Promise<Result> {
  const [before, after] = [basename(builds.a.script), basename(builds.b.script)];
  let host = await test.start(builds.a);
  const port = await host.call("listen");
  const first = await host.create("First");
  const second = await host.create("Second");
  await host.call("send", { agentId: first, text: say("long") });
  await test.answer(host, first, "long ");
  const old = lastPid(test, "runner");
  assert.equal(await callProxy(port), before);
  await host.restart();
  // No app runs: the call waits in the earlier runner for the next one.
  const inGap = callProxy(port);
  host = await test.start(builds.b);
  assert.equal(await host.call("listen"), port, "The same port.");
  assert.equal(await inGap, after);
  await host.call("send", { agentId: second, text: say("kept") });
  await test.answer(host, second, "kept ");
  const next = lastPid(test, "runner-2");
  assert.equal(await callProxy(port), after, "Two runners live.");
  assert.equal(await callProxy(port, "/", "wrong"), "401");
  // A restart of the app while both live: it claims the port in the runner that holds it.
  await host.restart();
  const between = callProxy(port);
  host = await test.start(builds.b);
  assert.equal(await host.call("listen"), port, "The same port with two earlier runners.");
  assert.equal(await between, after);
  await test.answer(host, first, "long ");
  await test.answer(host, second, "kept ");
  // A call that the app answers when the earlier runner has no other work: it must not be cut.
  const held = callProxy(port, "/hold");
  await until("the held call", () => test.output.includes(PROXY_HOLDS));
  test.open("long");
  await whole(test, host, first, "long done");
  // Nothing tells that a check of the drain passed, so two of its periods pass.
  await Bun.sleep(1_100);
  assert.ok(alive(old), "The earlier runner stays while a call of its port runs.");
  let failed = 0;
  let calls = 0;
  const calling = (async () => {
    while (alive(old)) {
      calls += 1;
      await callProxy(port).then(
        (answer) => assert.equal(answer, after),
        () => (failed += 1),
      );
      await Bun.sleep(50);
    }
  })();
  await host.call("release");
  assert.equal(await held, after);
  await ended(old);
  await calling;
  // A port is closed for a moment while it moves. A client that calls then tries again.
  assert.ok(failed <= 1, `${failed} calls failed while the port moved.`);
  assert.equal(await callProxy(port), after);
  // The new runner has the port now: a call waits in it while no app runs.
  await host.restart();
  const later = callProxy(port);
  host = await test.start(builds.b);
  assert.equal(await host.call("listen"), port);
  assert.equal(await later, after);
  assert.equal(lastPid(test, "runner-2"), next);
  test.open("kept");
  await whole(test, host, second, "kept done");
  await host.quit();
  return { ...clean(test.turns().length, test, 4), callsAtTheMove: calls, failedCallsAtTheMove: failed };
}

/** The earlier runner is killed while it drains: its turn ends as with a CLI that exited. */
async function killedOld(test: Case, builds: Builds): Promise<Result> {
  let host = await test.start(builds.a);
  const first = await host.create("First");
  const second = await host.create("Second");
  await host.call("send", { agentId: first, text: say("lost") });
  await test.answer(host, first, "lost ");
  const old = lastPid(test, "runner");
  const cli = test.turns().at(-1)?.pid ?? 0;
  await host.restart();
  host = await test.start(builds.b);
  await host.call("send", { agentId: second, text: say("kept") });
  await test.answer(host, second, "kept ");
  process.kill(old, "SIGKILL");
  await until("the end of the old CLI", () => !alive(cli));
  const state = await test.finished(host, first);
  test.open("kept");
  await whole(test, host, second, "kept done");
  await host.call("send", { agentId: first, text: quick("again") });
  await test.answer(host, first, "again ok");
  assert.equal(runnerOf(test, "again ok"), lastPid(test, "runner-2"), "The chat goes on in the new runner.");
  await host.quit();
  return { interruptedByTheKill: test.interrupted(state) };
}

async function main(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "pokebots-runner-drain-"));
  const clis = { codex: join(root, "codex"), claude: join(root, "claude"), opencode: join(root, "opencode") };
  const script = resolve(import.meta.dirname, "../out/main/pokebots-runner.js");
  const host = join(OUT, "host.js");
  const started = performance.now();
  const report: { cases: Record<string, Result | string>; seconds?: number; drainMs?: number[] } = { cases: {} };
  const cases: Case[] = [];
  try {
    await writeFile(clis.codex, FAKE_CODEX);
    await writeFile(clis.claude, FAKE_CLAUDE);
    await writeFile(clis.opencode, FAKE_OPENCODE);
    for (const cli of Object.values(clis)) await chmod(cli, 0o755);
    execFileSync(process.execPath, ["run", "build:pokebots-runner"], {
      cwd: resolve(import.meta.dirname, ".."),
      stdio: "pipe",
    });
    execFileSync(process.execPath, ["build", import.meta.filename, "--target=bun", "--outfile", host], {
      stdio: "pipe",
    });
    // The same code with another hash, as a later build of the app has another script.
    const changed = async (name: string) => {
      const path = join(root, `pokebots-runner-${name}.js`);
      await writeFile(path, `${readFileSync(script, "utf8")}\n// build ${name}\n`);
      return { host, script: path };
    };
    const builds: Builds = {
      a: { host, script },
      b: await changed("b"),
      c: await changed("c"),
      released: { host, script: resolve(import.meta.dirname, "runner-protocol-2-peer.js") },
    };
    const scenarios: [string, Provider, (test: Case, builds: Builds) => Promise<Result>][] = [
      ["claude: change over", "claude", changeOver],
      ["claude: background work", "claude", background],
      ["claude: third update", "claude", thirdUpdate],
      ["claude: killed earlier runner", "claude", killedOld],
      ["claude: proxy port", "claude", proxyPort],
      ["codex: change over when idle", "codex", oneProcessWhenIdle],
      ["opencode: change over when idle", "opencode", oneProcessWhenIdle],
      ["codex: runner of protocol 2", "codex", releasedProtocol],
    ];
    const only = process.argv[2];
    const waiting = scenarios.filter(([name]) => !only || name.includes(only));
    const work = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const [name, provider, scenario] = next;
        const folder = name.replaceAll(/[: ]+/gu, "-");
        const test = await testCase(root, builds.a, clis, folder, provider, "--tool-hold-ms=60000");
        cases.push(test);
        try {
          report.cases[name] = await scenario(test, builds);
        } catch (error) {
          report.cases[name] = `FAILED: ${String(error instanceof Error ? error.stack : error)}`;
          mkdirSync(OUT, { recursive: true });
          // With what each runner wrote, which is redacted.
          const runners = ["runner", "runner-2"].flatMap((slot) =>
            ["runner.log", "violations.log"].map((file) => join(test.folder, slot, file)).filter(existsSync),
          );
          writeFileSync(
            join(OUT, `${folder}.log`),
            [
              ...test.output,
              ...test.protocol().map((entry) => JSON.stringify(entry)),
              ...runners.map((path) => `${path}\n${readFileSync(path, "utf8")}`),
            ].join("\n"),
          );
          process.stderr.write(`--- ${name}\n${report.cases[name]}\n${test.output.slice(-25).join("\n")}\n`);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
    const results = Object.values(report.cases);
    assert.ok(!results.some((result) => typeof result === "string"), "A case failed.");
    assert.ok(results.length > 0, "No case has this name.");
  } finally {
    report.seconds = Math.round((performance.now() - started) / 100) / 10;
    report.drainMs = drainMs;
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    // Only the processes that this test started: its hosts, and the runners and CLIs of its folders.
    killStarted(cases);
    await rm(root, { recursive: true, force: true });
    await rm(host, { force: true });
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[2] === "host")
  await hostProcess(process.argv[3] ?? "", process.argv[4] ?? "", providerArgument(process.argv[5]));
else {
  await main();
  process.exit(0);
}
