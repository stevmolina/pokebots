import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Deferred, Effect } from "effect";
import { createdPullRequest, type PullRequestRef } from "../src/backend/agent-tasks/thread-pull-requests";
import { codingBrief, codingWakeText, loadShipSkill, workerBrief } from "../src/backend/coding-completion/coding-brief";
import { CodingCompletion } from "../src/backend/coding-completion/coding-completion";
import { readCodingIntent } from "../src/backend/coding-completion/coding-request";
import type {
  CodingChat,
  CodingGitHub,
  CodingHost,
  CodingPullRequestStatus,
} from "../src/backend/coding-completion/types";
import { PHRASES } from "./coding-completion-phrases";

/**
 * Drives the real coding completion engine and its real file on a temporary profile. GitHub, the chats
 * and the clock are fakes. Report: `.openbot-build/coding-completion-e2e/report.json`.
 */
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 11, 1);

type WakeResult = "queued" | "running" | "completed" | "failed" | "refused";

const OPEN: CodingPullRequestStatus = {
  state: "open",
  draft: false,
  baseRef: "main",
  defaultBranch: "main",
  headRef: "work",
  headSha: "a".repeat(40),
  mergeSha: null,
  mergedAt: null,
  autoMerge: false,
  merge: "clean",
  checks: "passed",
  review: "none",
};

/** One host with its chats and one GitHub. Both survive a restart of the engine. */
class World {
  now = START;
  readonly file: string;
  readonly chats = new Map<string, CodingChat | null>();
  readonly pulls = new Map<string, CodingPullRequestStatus>();
  readonly deployments = new Map<string, "yes" | "no" | "unknown">();
  /** The turns that started, by key. The host never starts one key twice. */
  readonly turns = new Map<string, { result: WakeResult; text: string; agentId: string; taskId: string | null }>();
  readonly questions = new Map<string, { open: boolean; explanation: string; options: readonly string[] }>();
  shown = 0;
  githubDown = false;
  /** The pull requests that one sweep can read. Past it GitHub says nothing. */
  budget = Number.POSITIVE_INFINITY;
  #left = Number.POSITIVE_INFINITY;
  autoReport = true;
  nextResult: WakeResult = "completed";
  verification: "pending" | "failed" | "verified" | undefined;
  beforeRead: (() => Effect.Effect<void>) | undefined;
  beforeWake: (() => void) | undefined;
  engine: CodingCompletion;
  #request = 0;

  constructor(profile: string, name: string) {
    this.file = join(profile, `${name}.json`);
    this.engine = this.restart();
  }

  restart(): CodingCompletion {
    this.engine = new CodingCompletion({
      file: this.file,
      github: this.github,
      host: this.host,
      now: () => this.now,
    });
    return this.engine;
  }

  readonly github: CodingGitHub = {
    beginSweep: () => {
      this.#left = this.budget;
    },
    pullRequest: (ref) =>
      Effect.suspend(() => {
        const before = this.beforeRead;
        this.beforeRead = undefined;
        return before ? before() : Effect.void;
      }).pipe(
        Effect.map(() => {
          const status = this.pulls.get(`${ref.owner}/${ref.repo}#${ref.number}`);
          if (this.#left <= 0) return { ...OPEN, state: "unknown", limited: true };
          this.#left -= 1;
          return this.githubDown || !status ? { ...OPEN, state: "unknown" } : { ...status };
        }),
      ),
    deployed: (_ref, sha, evidence) =>
      Effect.sync(() => this.deployments.get(sha) ?? (evidence ? this.deployments.get(evidence) : undefined) ?? "no"),
  };

  readonly host: CodingHost = {
    chat: (agentId, taskId) => {
      const chat = this.chats.get(`${agentId}:${taskId}`);
      return chat ? structuredClone(chat) : chat;
    },
    wake: ({ agentId, taskId, key, text }) =>
      Effect.sync(() => {
        this.beforeWake?.();
        const known = this.turns.get(key);
        if (known) return known.result;
        if (this.autoReport && this.nextResult === "completed" && text.includes("GitHub confirms")) {
          this.reply(
            "Merged " +
              text
                .split("\n")
                .filter((line) => line.startsWith("- https"))
                .join(" "),
            agentId,
            taskId,
          );
        }
        this.turns.set(key, { result: this.nextResult, text, agentId, taskId });
        return this.nextResult;
      }),
    askPerson: ({ key, explanation, options }) => {
      if (this.questions.get(key)?.open) return;
      this.shown += 1;
      this.questions.set(key, { open: true, explanation, options });
    },
    closeQuestion: (_agentId, _taskId, key) => {
      const question = this.questions.get(key);
      if (question) question.open = false;
    },
    changed: () => undefined,
    verification: () => this.verification,
  };

  chat(agentId = "owner", taskId: string | null = null): CodingChat {
    const key = `${agentId}:${taskId}`;
    const found = this.chats.get(key);
    if (found) return found;
    const chat: CodingChat = { agentId, taskId, status: "completed", lastReply: null, opened: [] };
    this.chats.set(key, chat);
    return chat;
  }

  say(text: string, agentId = "owner", taskId: string | null = null, requestId = `message-${++this.#request}`) {
    this.chat(agentId, taskId);
    return this.engine.personMessage({ agentId, taskId, requestId, text });
  }

  reply(text: string, agentId = "owner", taskId: string | null = null): void {
    this.chat(agentId, taskId).lastReply = { text, at: this.now };
  }

  /** The chat, or a worker below it, opens a pull request. */
  open(
    number: number,
    status: Partial<CodingPullRequestStatus> = {},
    repo = "app",
    chat = this.chat(),
  ): PullRequestRef {
    const ref = { owner: "acme", repo, number, openedAt: this.now };
    this.pulls.set(`acme/${repo}#${number}`, { ...OPEN, headRef: `work-${number}`, ...status });
    chat.opened = [...(chat.opened ?? []), ref];
    return ref;
  }

  set(number: number, change: Partial<CodingPullRequestStatus>, repo = "app"): void {
    const key = `acme/${repo}#${number}`;
    this.pulls.set(key, { ...(this.pulls.get(key) ?? OPEN), ...change });
  }

  merge(number: number, change: Partial<CodingPullRequestStatus> = {}, repo = "app"): void {
    this.set(number, { state: "merged", mergedAt: this.now, mergeSha: `${number}`.padStart(40, "0"), ...change }, repo);
  }

  async pass(after = 0): Promise<void> {
    this.now += after;
    await Effect.runPromise(this.engine.reconcile());
  }

  get state(): string | undefined {
    return this.engine.status()[0]?.state;
  }

  get codes(): string[] {
    return this.engine.status()[0]?.blockers.map((blocker) => blocker.code) ?? [];
  }

  get openQuestions() {
    return [...this.questions.values()].filter((question) => question.open);
  }

  lastText(): string {
    return [...this.turns.values()].at(-1)?.text ?? "";
  }
}

/** The process that dies: before the send, or after the host took the wake and before the engine knows it. */
async function runVictim(file: string, sent: string, when: string): Promise<void> {
  const world = new World(join(file, ".."), "unused");
  const kill = () => process.kill(process.pid, "SIGKILL");
  const engine = new CodingCompletion({
    file,
    github: world.github,
    host: {
      ...world.host,
      wake: ({ key }) =>
        Effect.sync(() => {
          if (when === "after-send") appendFileSync(sent, `${key}\n`);
          kill();
          return "queued" as const;
        }),
    },
    now: () => START + HOUR,
  });
  world.chat();
  await Effect.runPromise(engine.reconcile());
}

const [mode, victimFile, victimSent, victimWhen] = process.argv.slice(2);
if (mode === "--victim" && victimFile && victimSent && victimWhen) {
  await runVictim(victimFile, victimSent, victimWhen);
  process.exit(3);
}

const startedAt = Date.now();
const profile = await mkdtemp(join(tmpdir(), "pokebots-coding-completion-"));
const checks: Record<string, boolean> = {};
let count = 0;

async function check(name: string, run: (world: World) => Promise<void> | void): Promise<void> {
  count += 1;
  try {
    await run(new World(profile, `case-${count}`));
    checks[name] = true;
  } catch (cause) {
    checks[name] = false;
    process.stderr.write(`FAILED ${name}\n${cause instanceof Error ? cause.stack : String(cause)}\n`);
  }
}

const failedPhrases: string[] = [];
for (const phrase of PHRASES) {
  const intent = readCodingIntent(phrase.text);
  const criteria = intent.kind === "implement" ? intent.criteria : intent.kind === "amend" ? intent.change : {};
  const same =
    intent.kind === phrase.kind &&
    criteria.finish === phrase.finish &&
    criteria.base === phrase.base &&
    criteria.deployment === phrase.deployment &&
    (phrase.explicit === undefined || (intent.kind === "implement" && intent.explicit === phrase.explicit)) &&
    (phrase.prs === undefined ||
      (intent.kind === "implement" && String(intent.pullRequests.map((ref) => ref.number)) === String(phrase.prs)));
  if (!same) failedPhrases.push(phrase.text);
}
checks.classifierPhrases = PHRASES.length >= 60 && failedPhrases.length === 0;

try {
  await check("a request that is not code writes nothing to the disk", async (world) => {
    assert.equal(world.say("Write an email about the bug"), null);
    assert.equal(world.say("How would we fix the login bug?"), null);
    assert.equal(world.say("cancel"), null);
    assert.equal(world.say("ok merge it"), null);
    await world.pass(HOUR);
    assert.equal(existsSync(world.file), false);
    assert.deepEqual(world.engine.openChats(), []);
  });

  await check("criteria are durable and private before personMessage returns", (world) => {
    const work = world.say("Fix the login bug and merge it into develop");
    assert.equal(statSync(world.file).mode & 0o777, 0o600);
    const saved = JSON.parse(readFileSync(world.file, "utf8")).works[0];
    assert.deepEqual(saved.criteria, { finish: "merged", base: "develop", deployment: false });
    assert.equal(saved.id, work?.id);
    assert.equal(readFileSync(world.file, "utf8").includes("login"), false, "the file keeps no message text");
    assert.deepEqual(world.engine.openChats(), [{ agentId: "owner", taskId: null, since: START }]);
    world.restart();
    assert.equal(world.engine.needsBrief("owner", null)?.id, work?.id);
  });

  await check("a turn that only says done stays open and gets one wake for each delay", async (world) => {
    world.say("Implement the export feature");
    world.now += MINUTE;
    world.reply("Done! Everything is merged and works.");
    await world.pass();
    assert.equal(world.turns.size, 0, "30 seconds did not pass");
    await world.pass(30 * SECOND);
    assert.equal(world.turns.size, 1);
    assert.match(world.lastText(), /no pull request/u);
    world.reply("Done.");
    await world.pass();
    await world.pass(4 * MINUTE);
    assert.equal(world.turns.size, 1);
    await world.pass(MINUTE);
    assert.equal(world.turns.size, 2);
    assert.equal(world.state, "open");
  });

  await check("a merged pull request that the owner already reported is done without a wake", async (world) => {
    world.say("Fix the login bug");
    world.open(12);
    world.now += MINUTE;
    world.merge(12);
    world.now += SECOND;
    world.reply("I merged #12 into main and checked the login.");
    await world.pass();
    assert.equal(world.state, "done");
    assert.equal(world.turns.size, 0);
    assert.deepEqual(world.engine.openChats(), []);
  });

  await check("a merge without a report wakes once and its end is done", async (world) => {
    world.say("Fix the login bug");
    world.open(12);
    world.reply("I opened #12. It will be merged when the checks pass.");
    world.now += MINUTE;
    world.merge(12);
    world.nextResult = "running";
    await world.pass(MINUTE);
    assert.equal(world.state, "reporting");
    assert.match(world.lastText(), /GitHub confirms[\s\S]*Report the final result/u);
    world.chat().status = "busy";
    await world.pass(MINUTE);
    assert.equal(world.state, "reporting");
    const [key, turn] = [...world.turns.entries()][0] ?? [];
    assert.ok(key && turn);
    world.reply("Merged #12 and verified login.");
    world.turns.set(key, { ...turn, result: "completed" });
    world.chat().status = "completed";
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
    assert.equal(world.turns.size, 1);
  });

  await check("with several pull requests, one that is open keeps the work open", async (world) => {
    world.say("Add the endpoint in the backend and the frontend");
    world.open(1);
    world.open(2, {}, "web");
    world.now += MINUTE;
    world.merge(1);
    world.reply("Merged #1 and #2.");
    await world.pass(MINUTE);
    assert.equal(world.state, "open");
    assert.deepEqual(world.codes, ["not-merged"]);
    assert.match(world.lastText(), /acme\/web\/pull\/2/u);
    world.merge(2, {}, "web");
    world.reply("Merged #1 and #2.");
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
  });

  await check("a pull request of a worker is required", async (world) => {
    world.say("Implement the API");
    // The host lists what a worker below the chat opened in the same field.
    world.open(7);
    await world.pass(MINUTE);
    assert.deepEqual(
      world.engine.get("owner", null)?.pullRequests.map((pull) => [pull.number, pull.source]),
      [[7, "opened"]],
    );
    assert.equal(world.state, "open");
  });

  await check("an old pull request does not answer the request", async (world) => {
    world.set(3, { state: "merged", mergedAt: START - 24 * HOUR, mergeSha: "3".repeat(40) });
    world.say("Fix the API bug");
    world.chat().opened = [
      { owner: "acme", repo: "app", number: 3 },
      { owner: "acme", repo: "app", number: 4, openedAt: START - HOUR },
    ];
    const url = "https://github.com/acme/app/pull/3";
    const refused = await Effect.runPromise(world.engine.addPullRequest("owner", null, url));
    assert.equal(refused.ok, false);
    world.githubDown = true;
    assert.equal((await Effect.runPromise(world.engine.addPullRequest("owner", null, url))).ok, true);
    world.githubDown = false;
    world.reply("Merged #3.");
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["no-pull-request"]);
    assert.equal(world.state, "open");
  });

  await check("a closed pull request needs another one before it can be replaced", async (world) => {
    world.say("Fix the API bug");
    world.open(5);
    await world.pass(MINUTE);
    const url = "https://github.com/acme/app/pull/5";
    const replace = () => Effect.runPromise(world.engine.replacePullRequest("owner", null, url));
    assert.equal((await replace()).ok, false, "it is still open");
    world.set(5, { state: "closed" });
    assert.equal((await replace()).ok, false, "nothing else is left");
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["closed"]);
    world.open(6);
    await world.pass();
    assert.equal((await replace()).ok, true);
    await world.pass();
    assert.deepEqual(world.codes, ["not-merged"]);
    world.merge(6);
    world.reply("Merged #6.");
    await world.pass(MINUTE);
    assert.equal(world.state, "done", "the replaced one does not come back from the list of the chat");
  });

  await check("a stacked pull request counts only when its commits reach the target", async (world) => {
    world.say("Implement the feature");
    world.open(1, { headRef: "part-1" });
    world.open(2, { headRef: "part-2", baseRef: "part-1" });
    world.now += MINUTE;
    world.merge(2);
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["not-merged"], "the base pull request still has to merge");
    world.now += MINUTE;
    world.merge(1);
    await world.pass(MINUTE);
    assert.equal(world.state, "done");

    const late = new World(profile, "stacked-late");
    late.say("Implement the feature");
    late.open(1, { headRef: "part-1" });
    late.open(2, { headRef: "part-2", baseRef: "part-1" });
    late.merge(1);
    late.now += MINUTE;
    late.merge(2);
    await late.pass(MINUTE);
    assert.deepEqual(
      late.codes,
      ["wrong-base"],
      "the second merge came after the first one, so its commits stay behind",
    );
    assert.equal(late.state, "open");
  });

  await check("the target branch of the person decides", async (world) => {
    world.say("Fix the bug and merge it into develop");
    world.open(1);
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["wrong-base"]);
    assert.match(world.lastText(), /Required branch: `develop`/u);
    world.set(1, { baseRef: "develop" });
    world.now += MINUTE;
    world.merge(1);
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
  });

  await check("a default branch with the name master is the target", async (world) => {
    world.say("Fix the bug and merge it into main");
    world.open(1, { baseRef: "master", defaultBranch: "master" });
    world.now += MINUTE;
    world.merge(1);
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
  });

  await check("a pull request for review is done while it is open", async (world) => {
    world.say("Implement the feature and open a PR for my review");
    world.open(9, { draft: true });
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["draft"]);
    assert.match(world.lastText(), /Do not merge it/u);
    world.set(9, { draft: false });
    world.reply("PR #9 is ready for your review.");
    await world.pass(MINUTE);
    assert.equal(world.state, "done");

    const next = world.say("ok merge it");
    assert.equal(next?.criteria.finish, "merged");
    assert.deepEqual(
      next?.pullRequests.map((pull) => pull.number),
      [9],
    );
    assert.equal(world.engine.status().length, 2, "finished work gives a new record");
  });

  await check("a second request during open work joins it, after done it is new", async (world) => {
    const first = world.say("Fix the login bug");
    world.open(1);
    world.now += MINUTE;
    world.merge(1);
    world.now += MINUTE;
    const second = world.say("Now add an endpoint for exports too and deploy it");
    assert.equal(second?.id, first?.id);
    assert.deepEqual(second?.criteria, { finish: "merged", base: null, deployment: true });
    world.reply("Merged #1.");
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["no-pull-request"], "the earlier merge does not answer the second request");
    world.open(2);
    world.now += MINUTE;
    world.merge(2);
    world.deployments.set("2".padStart(40, "0"), "yes");
    world.reply("Merged #1 and #2. Both are live.");
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
    world.now += MINUTE;
    const third = world.say("Implement the import feature");
    assert.notEqual(third?.id, first?.id);
    assert.deepEqual(third?.pullRequests, []);
  });

  await check("two chats of one agent do not share work", async (world) => {
    world.say("Fix the login bug", "owner", "thread-a");
    world.say("Implement the export feature", "owner", "thread-b");
    world.open(1, {}, "app", world.chat("owner", "thread-a"));
    world.now += MINUTE;
    world.merge(1);
    world.reply("Merged #1.", "owner", "thread-a");
    await world.pass(MINUTE);
    assert.equal(world.engine.get("owner", "thread-a"), undefined);
    assert.equal(world.engine.get("owner", "thread-b")?.state, "open");
    assert.deepEqual(
      world.engine.openChats().map((chat) => chat.taskId),
      ["thread-b"],
    );
    assert.deepEqual(
      [...world.turns.values()].map((turn) => turn.taskId),
      ["thread-b"],
    );
  });

  await check("a repeated delivery changes nothing", async (world) => {
    world.say("Fix the login bug", "owner", null, "one");
    const before = readFileSync(world.file, "utf8");
    world.say("Fix the login bug", "owner", null, "one");
    assert.equal(readFileSync(world.file, "utf8"), before);
    world.say("cancel", "owner", null, "two");
    assert.equal(world.state, "canceled");
    world.restart();
    assert.equal(world.say("Fix the login bug", "owner", null, "one"), null);
    assert.equal(world.engine.status().length, 1);
  });

  await check("a message during a GitHub read is never lost", async (world) => {
    world.say("Fix the login bug");
    world.open(1);
    await world.pass(MINUTE);
    const turns = world.turns.size;
    world.beforeRead = () => Effect.sync(() => void world.say("cancel"));
    await world.pass(HOUR);
    assert.equal(world.state, "canceled");
    assert.equal(world.turns.size, turns);

    world.say("Implement the export feature");
    world.open(2);
    world.beforeRead = () => Effect.sync(() => void world.say("don't merge yet"));
    await world.pass(MINUTE);
    assert.equal(world.engine.get("owner", null)?.criteria.finish, "pull-request");
    assert.equal(world.state, "reporting");
  });

  await check("Stop during a wake wins over the result of that wake", async (world) => {
    world.say("Fix the login bug");
    world.beforeWake = () => world.engine.personStopped("owner", null);
    await world.pass(MINUTE);
    world.beforeWake = undefined;
    assert.equal(world.state, "paused");
    assert.deepEqual(world.engine.openChats(), []);
    await world.pass(HOUR);
    assert.equal(world.turns.size, 1);
    world.say("continue");
    assert.equal(world.state, "open");
  });

  await check("a second reconcile during a pass does not run beside it", async (world) => {
    world.say("Fix the login bug");
    world.open(1);
    const gate = Effect.runSync(Deferred.make<void>());
    world.beforeRead = () => Deferred.await(gate);
    const first = world.pass(MINUTE);
    await world.pass();
    Effect.runSync(Deferred.succeed(gate, undefined));
    await first;
    assert.equal(world.turns.size, 1);
  });

  await check("a busy, limited or asking chat gets no wake", async (world) => {
    world.say("Fix the login bug");
    for (const status of ["busy", "limited", "needs-user"] as const) {
      world.chat().status = status;
      await world.pass(HOUR);
    }
    assert.equal(world.turns.size, 0);
    world.chat().status = "interrupted";
    await world.pass();
    assert.equal(world.turns.size, 1);
  });

  await check("a sensitive change stays open for repairs and stops before merge", async (world) => {
    world.say("Implement a live database migration");
    world.open(1, { checks: "failed", merge: "conflict" });
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["conflict", "checks-failed"]);
    world.set(1, { checks: "passed", merge: "clean" });
    world.reply("PR #1 is ready.");
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
  });

  await check("failed checks recover after three attempts and a restart", async (world) => {
    world.say("Fix the login bug");
    world.open(1, { checks: "failed" });
    for (let turn = 0; turn < 3; turn += 1) await world.pass(20 * MINUTE);
    world.restart();
    await world.pass(20 * MINUTE);
    assert.equal(world.turns.size, 4);
    assert.equal(world.shown, 0);
    world.merge(1);
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
  });

  await check("a coding request ends at the merge, also when nothing is installed yet", async (world) => {
    world.autoReport = false;
    const work = world.say("Fix the login bug");
    assert.ok(work);
    world.open(10);
    world.merge(10);
    for (const text of [codingBrief(work, "Wait for the app."), workerBrief(work), codingWakeText(work, [])]) {
      assert.match(text, /The work ends at the merge that GitHub shows/u);
      assert.match(text, /Do not wait for app builds, TestFlight, server installs or device checks/u);
      assert.doesNotMatch(text, /keep working|await_event|after-merge rules/u);
    }
    world.reply("Merged #10. The Mac build is pending and it is not installed yet.");
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
    assert.equal(world.turns.size, 0);
  });

  /** Many quiet sweeps. A second report wake or a question would come in this time. */
  const wait = async (world: World) => {
    for (let turn = 0; turn < 30; turn += 1) await world.pass(20 * MINUTE);
  };
  const reportWakes = (world: World) =>
    [...world.turns.values()].filter(({ text }) => text.includes("GitHub confirms"));
  const merged = (world: World, ask = "Fix the login bug") => {
    world.autoReport = false;
    world.say(ask);
    world.open(12);
    world.now += MINUTE;
    world.merge(12);
  };

  await check("a report in Spanish without a merge word ends the work without a wake", async (world) => {
    merged(world);
    world.now += SECOND;
    world.reply("El PR #12 está integrado en main.");
    await wait(world);
    assert.equal(world.state, "done");
    assert.equal(reportWakes(world).length, 0);
  });

  await check("one merge gives at most one report wake, whatever the report says", async (world) => {
    merged(world);
    world.nextResult = "running";
    await world.pass(MINUTE);
    const [key, turn] = [...world.turns.entries()][0] ?? [];
    assert.ok(key && turn);
    world.nextResult = "completed";
    world.turns.set(key, { ...turn, result: "completed" });
    world.now += MINUTE;
    world.reply("Ya está integrado en main.");
    await wait(world);
    assert.equal(reportWakes(world).length, 1);
    assert.equal(world.shown, 0, "the person gets no question");
    assert.equal(world.state, "done");
  });

  await check("a message or a question during the report turn gives no second report wake", async (world) => {
    for (const interrupt of [
      () => void world.say("thanks"),
      () => void world.say("ok merge it"),
      () => void world.engine.needsPerson("owner", null, "Which color next?", ["Red", "Blue"]),
      () => {
        world.engine.personStopped("owner", null);
        world.say("continue");
      },
    ]) {
      world.turns.clear();
      merged(world);
      world.nextResult = "running";
      await world.pass(MINUTE);
      const [key, turn] = [...world.turns.entries()][0] ?? [];
      assert.ok(key && turn);
      interrupt();
      world.nextResult = "completed";
      world.turns.set(key, { ...turn, result: "completed" });
      world.reply("Listo.");
      await wait(world);
      assert.equal(reportWakes(world).length, 1);
      assert.equal(world.state, "done");
      world.chat().opened = [];
      world.chat().lastReply = null;
    }
  });

  await check("a report wake that failed is sent again, and the first one that ends is the last", async (world) => {
    merged(world);
    for (const result of ["refused", "failed", "completed"] as const) {
      world.nextResult = result;
      await world.pass(20 * MINUTE);
    }
    await wait(world);
    assert.equal(reportWakes(world).length, 3);
    assert.equal(world.shown, 0);
    assert.equal(world.state, "done");
  });

  await check("a pull request or a request after the merge goes on, with its own report", async (world) => {
    merged(world);
    world.beforeWake = () => {
      world.beforeWake = undefined;
      world.open(13);
    };
    await world.pass(MINUTE);
    assert.equal(world.state, "open");
    assert.deepEqual(world.codes, ["not-merged"]);
    world.merge(13);
    await wait(world);
    assert.equal(world.state, "done");
    assert.equal(reportWakes(world).length, 2, "one for each merge");

    const more = new World(profile, "more-code");
    merged(more);
    more.nextResult = "running";
    await more.pass(MINUTE);
    more.nextResult = "completed";
    more.now += MINUTE;
    more.say("Implement the export feature too");
    await more.pass(MINUTE);
    assert.equal(more.state, "open");
    assert.deepEqual(more.codes, ["no-pull-request"]);
  });

  const release = (world: World, proven = true) => {
    merged(world, "Fix the login bug in the app and ship it to TestFlight");
    if (proven) world.deployments.set("12".padStart(40, "0"), "yes");
  };

  await check("a release report with unknown words ends the work after one wake", async (world) => {
    release(world);
    world.beforeWake = () => world.reply("El PR #12 ya se puede usar en TestFlight.");
    await wait(world);
    assert.equal(reportWakes(world).length, 1);
    assert.equal(world.shown, 0);
    assert.equal(world.state, "done");
  });

  await check("a release report that says pending stays open and asks once after three wakes", async (world) => {
    release(world);
    world.beforeWake = () => world.reply("Merged #12. TestFlight is pending.");
    await world.pass(MINUTE);
    assert.equal(world.state, "reporting");
    world.chat().status = "busy";
    await wait(world);
    assert.equal(reportWakes(world).length, 1, "an open wait keeps the chat busy, so nobody is disturbed");
    assert.equal(world.shown, 0);
    world.chat().status = "completed";
    await wait(world);
    world.restart();
    await wait(world);
    assert.equal(reportWakes(world).length, 3);
    assert.equal(world.shown, 1);
    assert.equal(world.state, "needs-user");
    world.beforeWake = () => world.reply("Ya se puede usar.");
    world.say("Try again");
    await wait(world);
    assert.equal(reportWakes(world).length, 4);
    assert.equal(world.state, "done");
  });

  await check("a release without proof never ends by a report", async (world) => {
    release(world, false);
    world.beforeWake = () => world.reply("Merged #12. It is live.");
    await wait(world);
    assert.equal(reportWakes(world).length, 0);
    assert.notEqual(world.state, "done");
    assert.equal(world.engine.get("owner", null)?.deploymentConfirmedBy, null);

    // The after-merge steps open one more pull request, and its commit has no proof yet.
    const more = new World(profile, "unproven-commit");
    release(more);
    more.beforeWake = () => {
      more.beforeWake = undefined;
      more.reply("Listo.");
      more.open(13);
      more.merge(13);
    };
    await wait(more);
    assert.deepEqual(more.codes, ["deployment"]);
    assert.notEqual(more.state, "done");
  });

  await check("a merge by somebody else during the report turn is still reported", async (world) => {
    world.autoReport = false;
    world.say("Implement the feature and open a PR for my review");
    world.open(9);
    world.nextResult = "running";
    await world.pass(MINUTE);
    const [key, turn] = [...world.turns.entries()][0] ?? [];
    assert.ok(key && turn);
    world.now += MINUTE;
    world.merge(9);
    world.turns.set(key, { ...turn, result: "completed" });
    world.nextResult = "completed";
    await wait(world);
    assert.equal(world.turns.size, 2);
    assert.match(world.lastText(), /somebody merged it/u);
    assert.equal(world.state, "done");
  });

  await check("records of an older version that wait for a report end without another wake", async (world) => {
    merged(world);
    world.nextResult = "running";
    await world.pass(MINUTE);
    const [key, turn] = [...world.turns.entries()][0] ?? [];
    assert.ok(key && turn);
    world.nextResult = "completed";
    const saved = JSON.parse(readFileSync(world.file, "utf8"));
    const [work] = saved.works;
    work.wake = { key, reason: "report", at: work.wake.at, settled: true };
    work.wakes = 24;
    world.reply("Ya está integrado en main.");
    const release = {
      ...work,
      criteria: { ...work.criteria, deployment: true },
      deploymentConfirmedBy: "github",
    };
    const question = { key: "old", code: "report", explanation: "?", options: [], answers: [] };
    for (const [record, result, wakes] of [
      [work, "completed", 1],
      [{ ...work, state: "needs-user", question }, "completed", 1],
      [{ ...work, wakes: 1 }, "failed", 2],
      [release, "completed", 1],
      [{ ...release, state: "needs-user", question }, "completed", 1],
    ] as const) {
      world.turns.clear();
      world.turns.set(key, { ...turn, result });
      writeFileSync(world.file, JSON.stringify({ ...saved, works: [record] }));
      world.restart();
      await wait(world);
      assert.equal(world.state, "done");
      assert.equal(world.turns.size, wakes);
      assert.equal(world.shown, 0);
    }
  });

  await check("a requested release stays with the agent, which waits outside its turn", async (world) => {
    const work = world.say("Fix the login bug in the app and ship it to TestFlight");
    assert.equal(work?.criteria.deployment, true);
    assert.ok(work);
    for (const text of [codingBrief(work, ""), workerBrief(work), codingWakeText(work, [])]) {
      assert.match(text, /you own it until it is proven/u);
      assert.match(text, /pokebots\.await_event/u);
      assert.doesNotMatch(text, /The work ends at the merge that GitHub shows/u);
    }
  });

  await check("a completed report turn cannot close a pending release", async (world) => {
    world.autoReport = false;
    world.say("Fix the login bug in the app and ship it to TestFlight");
    world.open(10);
    world.merge(10);
    world.deployments.set("10".padStart(40, "0"), "yes");
    world.reply("Merged #10. TestFlight is pending.");
    await world.pass(MINUTE);
    assert.equal(world.state, "reporting");
    world.restart();
    world.reply("Merged #10. I couldn’t verify its installation.");
    await world.pass(20 * MINUTE);
    assert.equal(world.state, "reporting");
    assert.equal(world.turns.size, 2);
    world.reply("Merged #10. Verified login on the installed build.");
    await world.pass();
    assert.equal(world.state, "done");
  });

  await check("three wakes without progress ask the person, and the answers work", async (world) => {
    world.say("Fix the login bug");
    world.open(1, { merge: "conflict" });
    for (let turn = 0; turn < 4; turn += 1) await world.pass(20 * MINUTE);
    assert.equal(world.turns.size, 3);
    assert.equal(new Set(world.turns.keys()).size, 3);
    assert.equal(world.state, "needs-user");
    const [question] = world.openQuestions;
    assert.match(question?.explanation ?? "", /acme\/app#1/u);
    assert.deepEqual(question?.options, ["Try again", "Leave the pull request open", "Cancel this work"]);
    await world.pass(HOUR);
    world.restart();
    await world.pass(HOUR);
    assert.equal(world.shown, 1, "one question, also after a restart");
    assert.equal(world.turns.size, 3);
    world.say("Try again");
    assert.equal(world.openQuestions.length, 0);
    await world.pass(MINUTE);
    assert.equal(world.turns.size, 4);
    for (let turn = 0; turn < 4; turn += 1) await world.pass(20 * MINUTE);
    assert.equal(world.state, "needs-user");
    world.say("Leave the pull request open");
    await world.pass(MINUTE);
    assert.equal(world.state, "done", "the wake reported the open pull request");
  });

  await check("progress starts the attempts again, but not without end", async (world) => {
    world.say("Fix the login bug");
    world.open(1, { checks: "failed" });
    for (let turn = 0; turn < 40; turn += 1) {
      await world.pass(20 * MINUTE);
      world.set(1, { headSha: `${turn}`.padStart(40, "b") });
    }
    assert.equal(world.turns.size, 24);
    assert.equal(world.state, "needs-user");
    assert.equal(world.shown, 1);
  });

  await check("a merge by hand closes the question and goes on to the report", async (world) => {
    world.say("Fix the login bug");
    world.open(1, { review: "required", merge: "blocked", autoMerge: true });
    await world.pass(MINUTE);
    await world.pass(10 * MINUTE);
    assert.equal(world.state, "needs-user", "only a person can approve");
    assert.equal(world.turns.size, 0);
    world.merge(1);
    await world.pass(MINUTE);
    assert.equal(world.openQuestions.length, 0);
    assert.equal(world.state, "done");
    assert.equal(world.turns.size, 1);
  });

  await check("running checks are quiet for two hours and then wake", async (world) => {
    world.say("Fix the login bug");
    world.open(1, { checks: "pending", autoMerge: true });
    await world.pass(MINUTE);
    await world.pass(HOUR);
    assert.equal(world.turns.size, 0);
    await world.pass(HOUR);
    assert.equal(world.turns.size, 1);
  });

  await check("GitHub down for an hour asks once and heals by itself", async (world) => {
    world.say("Fix the login bug");
    world.open(1, { checks: "pending" });
    await world.pass(MINUTE);
    world.githubDown = true;
    for (let minute = 0; minute < 60; minute += 5) await world.pass(5 * MINUTE);
    assert.equal(world.turns.size, 0);
    assert.equal(world.shown, 1);
    assert.equal(world.state, "needs-user");
    world.githubDown = false;
    world.merge(1);
    world.reply("Merged #1.");
    await world.pass(MINUTE);
    assert.equal(world.openQuestions.length, 0);
    assert.equal(world.state, "done");
  });

  await check("a deployment needs proof from GitHub or a person", async (world) => {
    world.say("Fix the login bug and deploy it");
    world.open(1);
    world.now += MINUTE;
    world.merge(1);
    world.reply("Merged #1 and it is live.");
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["deployment"]);
    const run = "https://github.com/acme/app/actions/runs/77";
    assert.equal(world.engine.deploymentEvidence("owner", null, "https://example.com/ok").ok, false);
    assert.equal(world.engine.deploymentEvidence("owner", null, run).ok, true);
    for (let turn = 0; turn < 26; turn += 1) await world.pass(20 * MINUTE);
    assert.equal(world.openQuestions[0]?.options[0], "It is live");
    world.say("is it live?");
    assert.equal(world.engine.get("owner", null)?.deploymentConfirmedBy, null);
    world.say("It is live");
    assert.equal(world.engine.get("owner", null)?.deploymentConfirmedBy, "person");
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
  });

  await check("verified completion does its own wakes", async (world) => {
    world.say("Fix the login bug and deploy it");
    world.open(1);
    world.now += MINUTE;
    world.merge(1);
    world.verification = "pending";
    await world.pass(HOUR);
    assert.equal(world.state, "open");
    assert.equal(world.turns.size, 0);
    world.verification = "verified";
    await world.pass(MINUTE);
    assert.equal(world.engine.status()[0]?.deploymentConfirmedBy, "verified-completion");
  });

  await check("a clock that goes back holds nothing", async (world) => {
    world.say("Fix the login bug");
    await world.pass(MINUTE);
    assert.equal(world.turns.size, 1);
    await world.pass(-24 * HOUR);
    await world.pass(5 * MINUTE);
    assert.equal(world.turns.size, 2);
    world.open(1);
    world.now += MINUTE;
    world.merge(1);
    await world.pass(MINUTE);
    assert.equal(world.engine.status()[0]?.pullRequests.length, 1);
  });

  await check("deleted chats cancel and archived chats pause", async (world) => {
    world.say("Fix the login bug", "owner", "gone");
    world.say("Fix the login bug", "owner", "archived");
    world.chats.delete("owner:gone");
    world.chats.set("owner:archived", null);
    await world.pass(HOUR);
    assert.deepEqual(
      world.engine.status().map((work) => work.state),
      ["paused", "canceled"],
    );
    assert.equal(world.turns.size, 0);
  });

  await check("a pull request enrolls a chat once", async (world) => {
    const enroll = (text: string | null, openedAt = world.now) =>
      world.engine.enroll({ agentId: "owner", taskId: null, openedAt, text });
    assert.equal(enroll("continue", START - HOUR), null, "from before the engine existed");
    world.now += MINUTE;
    assert.equal(enroll("Review PR 12"), null);
    const work = enroll("looks good, but do not merge");
    assert.equal(work?.criteria.finish, "pull-request");
    world.open(1);
    world.reply("PR #1 is ready.");
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
    assert.equal(enroll("continue", START + MINUTE), null, "finished work covers it");
    world.now += MINUTE;
    world.restart();
    assert.ok(enroll("continue", world.now - SECOND), "opened just before the restart");
  });

  await check("tools refuse an easy way out", (world) => {
    assert.equal(world.engine.release("owner", null, "no code").ok, false, "no work");
    world.say("Implement dark mode in the settings page");
    assert.equal(world.engine.release("owner", null, "").ok, false);
    const work = world.engine.get("owner", null);
    assert.equal(work?.explicit, false);
    assert.equal(world.engine.release("owner", null, "The person wants a text.").ok, true);
    assert.equal(world.state, "canceled");
    world.say("Fix the login bug and open a PR");
    assert.equal(world.engine.release("owner", null, "Not needed").ok, false, "explicit");
    assert.equal(world.engine.rescope("owner", null, { finish: "pull-request" }, "").ok, false);
    assert.equal(world.engine.rescope("owner", null, { finish: "pull-request" }, "Fix the login bug").ok, false);
    assert.equal(world.engine.rescope("owner", null, { finish: "pull-request" }, "I merge it").ok, false);
    world.say("Is this one safe? Then I'll review it before anybody else");
    world.say("Why is it slow? Merge it into develop when it is ready");
    assert.equal(world.engine.get("owner", null)?.criteria.base, "develop");
    const later = "Merge it into develop";
    assert.equal(world.engine.rescope("owner", null, { base: "main" }, later).ok, false);
    assert.equal(world.engine.rescope("owner", null, { finish: "pull-request" }, later).ok, false);
    assert.equal(world.engine.rescope("owner", null, { base: "develop" }, later).ok, true);
    world.say("Leave the pull request open");
    assert.equal(world.engine.rescope("owner", null, { finish: "merged" }, later).ok, false, "an older wish");
    assert.equal(world.engine.get("owner", null)?.criteria.finish, "pull-request");
    assert.equal(world.engine.needsPerson("owner", null, "Which color?", ["Red", "Blue"]).ok, true);
    assert.equal(world.state, "needs-user");
    assert.equal(world.openQuestions.length, 1);
    world.say("Red");
    assert.equal(world.state, "open");
    assert.equal(world.openQuestions.length, 0);
  });

  await check("any readable repository joins, and the person's pull request stays until a yes", async (world) => {
    const url = (repo: string, number: number) => `https://github.com/acme/${repo}/pull/${number}`;
    const add = (repo: string, number: number) =>
      Effect.runPromise(world.engine.addPullRequest("owner", null, url(repo, number)));
    const replace = () => Effect.runPromise(world.engine.replacePullRequest("owner", null, url("app", 1)));
    for (const [repo, number] of [
      ["app", 1],
      ["app", 2],
      ["web", 3],
      ["docs", 4],
      ["other", 5],
    ] as const)
      world.set(number, {}, repo);
    world.say(`Fix the checks of ${url("app", 1)} and merge it, and fix the page in the docs repo`);
    const unread = await add("typo", 9);
    assert.match(unread.ok ? "" : unread.error, /could not read this pull request/u);
    assert.equal((await add("app", 2)).ok, true, "the repository of the work");
    assert.equal((await add("docs", 4)).ok, true, "named by the person");
    assert.equal((await add("web", 3)).ok, true, "a repository that nobody named");
    assert.equal((await add("other", 5)).ok, true);
    assert.equal(world.openQuestions.length, 0, "the person gets no question about it");

    world.set(1, { state: "closed" });
    const kept = await replace();
    assert.match(kept.ok ? "" : kept.error, /only the person can drop it/u);
    for (const [answer, ok] of [
      ["No, keep it", false],
      ["Yes, replace it", true],
    ] as const) {
      world.engine.needsPerson("owner", null, `Does #2 replace ${url("app", 1)}?`, ["Yes, replace it", "No, keep it"]);
      world.say(answer);
      assert.equal((await replace()).ok, ok, answer);
    }
  });

  await check("an old merge that the person names does not answer a request for new code", async (world) => {
    const url = "https://github.com/acme/app/pull/3";
    world.set(3, { state: "merged", mergedAt: START - HOUR, mergeSha: "3".repeat(40) });
    world.say(`Merge ${url} and implement the same endpoint in the mobile app`);
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["no-pull-request"]);
    world.say("cancel");
    world.say(`Merge ${url}`);
    await world.pass(MINUTE);
    assert.equal(world.state, "done", "a merge request is answered by the merge that exists");
  });

  await check("the owner settles a merge from before the request without the person", async (world) => {
    const url = "https://github.com/acme/app/pull/3";
    const add = (alreadyMerged?: boolean, target = url) =>
      Effect.runPromise(world.engine.addPullRequest("owner", null, target, alreadyMerged));
    const begin = (text: string) => {
      world.now += MINUTE;
      world.say(text);
      assert.equal(world.state, "open");
    };
    const report = async () => {
      world.now += SECOND;
      world.reply("Pull request #3 is merged and live.");
      await world.pass(MINUTE);
    };
    world.set(3, { state: "merged", mergedAt: START - HOUR, mergeSha: "3".repeat(40) });

    begin("Finish the dark mode and merge it");
    const released = world.engine.release("owner", null, "Already merged");
    assert.ok(!released.ok && released.error.includes("a `reason` that says"), "the refusal says what to do");
    const asked = world.engine.needsPerson("owner", null, `Does ${url} complete this?`, ["Yes, it is already done"]);
    assert.ok(!asked.ok && asked.error.includes("a `reason` that says"), "the old question is refused");
    const old = await add();
    assert.ok(!old.ok && old.error.includes("a `reason` that says"), "the owner must say that it checked the merge");
    await report();
    assert.equal(world.state, "open", "the text of the agent alone ends nothing");
    assert.equal((await add(true)).ok, true);
    world.restart();
    await report();
    assert.equal(world.state, "done");

    begin(`Merge ${url} and implement the same endpoint in the mobile app`);
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["no-pull-request"]);
    assert.equal((await add()).ok, false, "it is in the list, and still does not answer new code");
    assert.equal((await add(true)).ok, true);
    world.now += MINUTE;
    world.say("Fix the login bug too");
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["no-pull-request"], "new code needs its own pull request");
    world.say("cancel");

    world.set(4, { state: "open" });
    begin("Finish the light mode and merge it");
    assert.equal((await add(true, "https://github.com/acme/app/pull/4")).ok, true);
    await world.pass(MINUTE);
    assert.deepEqual(world.codes, ["not-merged"], "GitHub decides, not the owner");
    assert.equal(world.shown, 0, "the person got no question");
  });

  await check("the host finds a pull request that a longer command opened", () => {
    const url = "https://github.com/acme/app/pull/12";
    const found = (command: string, aggregatedOutput: string, exitCode = 0) =>
      createdPullRequest({ type: "commandExecution", command, exitCode, aggregatedOutput });
    const remote = "remote:   https://github.com/acme/app/pull/new/work\nremote:";
    for (const [command, output] of [
      ["gh pr create --fill", `${url}\n`],
      ["/bin/zsh -lc 'gh pr create --fill'", url],
      [
        "git push -q\ngh pr create -R acme/app --body-file b.md; gh pr merge work --auto",
        `${remote}\n${url}\n[12,true]`,
      ],
      ["ssh vps 'cd app && gh pr create --fill'", `${url}\nShell cwd was reset to /data`],
      ["ssh vps 'gh pr create --fill'", `Notes\n\n${url}`],
      ["U=$(gh pr create --fill); echo $U", url],
    ] as const)
      assert.equal(found(command, output), url, command);
    assert.equal(found("gh pr create --fill", url, 1), null, "it failed");
    assert.equal(found("gh pr view 12 --json url -q .url", url), null, "only a read");
    assert.equal(found('grep -rn "gh pr create" docs', url), null, "only a search");
    assert.equal(found("gh pr create --fill; gh pr list", `${url}\n${url}3`), null, "a listing names no result");
    assert.equal(found("gh pr create --fill", `see ${url} for more`), null, "a link inside a text");
  });

  await check("words of the person hold the work until a request to go on", async (world) => {
    for (const [hold, resume] of [
      ["Actually don't code yet, just give me a plan", "go ahead"],
      ["Stop, I will do it myself", "Implement the export feature"],
      ["don't do it anymore", "continue"],
      ["no lo hagas", "ok merge it"],
      ["Don't push to GitHub, keep it local", "yes, do it"],
    ] as const) {
      world.say("Fix the login bug");
      const turns = world.turns.size;
      world.say(hold);
      assert.equal(world.state, "paused", hold);
      world.say("thanks");
      world.say("What about the second option?");
      await world.pass(HOUR);
      assert.equal(world.state, "paused", hold);
      assert.equal(world.turns.size, turns);
      assert.deepEqual(world.engine.openChats(), []);
      world.restart();
      world.say(resume);
      assert.equal(world.state, "open", resume);
      await world.pass(HOUR);
      assert.equal(world.turns.size, turns + 1);
      world.say("cancel");
    }
    assert.equal(world.say("Fix the login bug, locally only, no PR"), null, "nothing to track");
    assert.equal(world.say("Fix the login bug and push directly to main"), null);
    assert.equal(world.openQuestions.length, 0);
  });

  await check("do not merge #12 limits only the work that has #12", async (world) => {
    world.say("Implement the approval flow for rooms");
    world.say("Don't merge #784, it belongs to somebody else");
    assert.equal(world.engine.get("owner", null)?.criteria.finish, "merged");
    world.open(12);
    world.say("Don't merge #12 yet");
    assert.equal(world.engine.get("owner", null)?.criteria.finish, "pull-request");
  });

  await check("a missing review must last ten minutes on one head", async (world) => {
    world.say("Fix the login bug");
    world.open(1, { checks: "pending" });
    await world.pass(MINUTE);
    await world.pass(HOUR);
    const blocked = { checks: "passed", review: "required", merge: "blocked" } as const;
    world.set(1, blocked);
    await world.pass(MINUTE);
    await world.pass(9 * MINUTE);
    assert.equal(world.shown, 0);
    world.set(1, { ...blocked, headSha: "c".repeat(40) });
    await world.pass(MINUTE);
    await world.pass(9 * MINUTE);
    assert.equal(world.shown, 0, "a new head starts the time again");
    await world.pass(MINUTE);
    assert.equal(world.shown, 1);
    assert.equal(world.turns.size, 0);
    world.set(1, { ...blocked, review: "changes-requested" });
    await world.pass(MINUTE);
    assert.equal(world.openQuestions.length, 0, "the agent answers a review");
    assert.equal(world.turns.size, 1);
    assert.match(world.lastText(), /asked for changes/u);
  });

  await check("a small budget reads each work in turn and never asks the person", async (world) => {
    world.budget = 2;
    for (let number = 1; number <= 7; number += 1) {
      const chat = world.chat("owner", `thread-${number}`);
      world.say("Fix the login bug", "owner", `thread-${number}`);
      world.open(number, { checks: "pending" }, "app", chat);
    }
    for (let sweep = 0; sweep < 4; sweep += 1) await world.pass(MINUTE);
    assert.ok(world.engine.status().every((work) => work.pullRequests[0]?.status?.state === "open"));
    for (let sweep = 0; sweep < 60; sweep += 1) await world.pass(MINUTE);
    world.budget = 0;
    for (let sweep = 0; sweep < 90; sweep += 1) await world.pass(MINUTE);
    assert.equal(world.shown, 0);
    assert.equal(world.turns.size, 0);
    assert.ok(world.engine.status().every((work) => work.unreadableSince === null));

    const wide = new World(profile, "wide");
    wide.budget = 2;
    wide.say("Fix the login bug");
    for (let number = 1; number <= 3; number += 1) wide.open(number, { checks: "failed" });
    await wide.pass(MINUTE);
    assert.equal(wide.turns.size, 0, "one pull request is not read yet");
    await wide.pass(MINUTE);
    assert.equal(wide.turns.size, 1);

    const down = new World(profile, "down");
    down.say("Fix the login bug");
    down.open(1, { checks: "pending" });
    await down.pass(MINUTE);
    down.githubDown = true;
    await down.pass(MINUTE);
    down.budget = 0;
    for (let sweep = 0; sweep < 60; sweep += 1) await down.pass(MINUTE);
    down.budget = 1;
    await down.pass(MINUTE);
    assert.equal(down.shown, 0, "the hour without a budget does not count as unreadable");
    await down.pass(30 * MINUTE);
    assert.equal(down.shown, 1);
  });

  await check("a canceled message gives back the pause or the question before it", async (world) => {
    world.say("Fix the login bug");
    world.engine.personStopped("owner", null);
    world.say("Also add a test and merge it into develop", "owner", null, "queued-1");
    assert.equal(world.state, "open");
    world.engine.requestCanceled("owner", null, "queued-1");
    assert.equal(world.state, "paused");
    assert.equal(world.engine.get("owner", null)?.criteria.base, null);

    world.say("continue");
    world.say("Also add a test", "owner", null, "queued-2");
    world.engine.personStopped("owner", null);
    world.engine.requestCanceled("owner", null, "queued-2");
    assert.equal(world.state, "paused", "the Stop came after the message");

    world.say("continue");
    world.engine.needsPerson("owner", null, "Which color?", ["Red", "Blue"]);
    world.say("Also add a test", "owner", null, "queued-3");
    assert.equal(world.openQuestions.length, 0);
    world.engine.requestCanceled("owner", null, "queued-3");
    assert.equal(world.state, "needs-user");
    assert.equal(world.openQuestions[0]?.explanation, "Which color?");
  });

  await check("a question comes back when another message closed its card, and Skip pauses", async (world) => {
    world.say("Fix the login bug");
    world.engine.needsPerson("owner", null, "Which color?", ["Red", "Blue"]);
    for (const question of world.questions.values()) question.open = false;
    await world.pass(MINUTE);
    assert.equal(world.openQuestions.length, 1);
    await world.pass(MINUTE);
    assert.equal(world.shown, 2);
    world.engine.questionSkipped("owner", null);
    await world.pass(HOUR);
    assert.equal(world.state, "paused");
    assert.equal(world.openQuestions.length, 0);
  });

  await check("Send now goes on, and a Stop of that turn pauses", (world) => {
    world.say("Fix the login bug");
    world.say("Use the new parser", "owner", null, "now");
    world.engine.personStopped("owner", null);
    world.engine.messageStarted("owner", null, "unknown");
    assert.equal(world.state, "paused");
    world.engine.messageStarted("owner", null, "now");
    assert.equal(world.state, "open");
    world.engine.personStopped("owner", null);
    world.engine.messageStarted("owner", null, "now");
    assert.equal(world.state, "paused");
    world.say("don't code yet", "owner", null, "hold");
    world.engine.messageStarted("owner", null, "hold");
    assert.equal(world.state, "paused", "the words of the message hold it");
  });

  await check("a merge by somebody else ends the work with one report", async (world) => {
    world.say("Implement the feature and open a PR for my review");
    world.open(9);
    world.reply("PR #9 is ready for your review.");
    world.now += MINUTE;
    world.merge(9);
    await world.pass(MINUTE);
    assert.equal(world.state, "done");
    assert.equal(world.turns.size, 1);
    assert.match(world.lastText(), /somebody merged it/u);

    const late = new World(profile, "late-merge");
    late.say("Fix the login bug");
    late.open(1, { checks: "failed" });
    for (let turn = 0; turn < 40; turn += 1) {
      await late.pass(20 * MINUTE);
      late.set(1, { headSha: `${turn}`.padStart(40, "b") });
    }
    assert.equal(late.turns.size, 24);
    late.merge(1);
    await late.pass(MINUTE);
    assert.equal(late.turns.size, 25, "one report after the limit");
    assert.equal(late.state, "done");
  });

  await check("work that waits for a person ends after 60 days", async (world) => {
    world.say("Fix the login bug", "owner", "stopped");
    world.engine.personStopped("owner", "stopped");
    world.say("Fix the login bug", "owner", "asked");
    world.engine.needsPerson("owner", "asked", "Which color?", []);
    await world.pass(MINUTE);
    await world.pass(59 * 24 * HOUR);
    assert.deepEqual(
      world.engine.status().map((work) => work.state),
      ["needs-user", "paused"],
    );
    await world.pass(24 * HOUR);
    assert.deepEqual(
      world.engine.status().map((work) => work.state),
      ["canceled", "canceled"],
    );
    assert.equal(world.openQuestions.length, 0);
  });

  await check("a failed wake gets a new key and a lost one is sent again", async (world) => {
    world.say("Fix the login bug");
    world.nextResult = "refused";
    await world.pass(MINUTE);
    await world.pass(5 * MINUTE);
    assert.equal(world.turns.size, 2);
    world.nextResult = "queued";
    await world.pass(15 * MINUTE);
    assert.equal(world.turns.size, 3);
    await world.pass(MINUTE);
    assert.equal(world.turns.size, 3, "the same key asks for its state");
  });

  await check("one broken chat does not stop the others", async (world) => {
    world.say("Fix the login bug", "broken");
    world.say("Fix the login bug", "healthy");
    const { chat } = world.host;
    world.host.chat = (agentId, taskId) => {
      if (agentId === "broken") throw new Error("no chat");
      return chat(agentId, taskId);
    };
    await world.pass(MINUTE);
    assert.deepEqual(
      [...world.turns.values()].map((turn) => turn.agentId),
      ["healthy"],
    );
  });

  await check("a damaged file moves aside and good records stay", (world) => {
    world.say("Fix the login bug");
    const saved = JSON.parse(readFileSync(world.file, "utf8"));
    saved.works.push({ id: "broken" });
    writeFileSync(world.file, JSON.stringify(saved));
    world.restart();
    assert.equal(world.engine.openChats().length, 1);
    writeFileSync(world.file, '{"version":1,"works":[');
    world.restart();
    assert.deepEqual(world.engine.status(), []);
    assert.ok(world.say("Fix the login bug"));
    const aside = readdirSync(profile).filter((name) => world.file.endsWith(name.split(".corrupt-")[0] ?? "-"));
    assert.ok(aside.some((name) => name.includes(".corrupt-")));
  });

  await check("a file that this version cannot read stays as it is", (world) => {
    world.say("Fix the login bug");
    const good = readFileSync(world.file, "utf8");
    const newer = JSON.stringify({ ...JSON.parse(good), version: 2, more: true });
    writeFileSync(world.file, newer);
    world.restart();
    assert.equal(world.say("Fix the login bug"), null);
    assert.equal(world.engine.enroll({ agentId: "owner", taskId: null, openedAt: world.now, text: null }), null);
    assert.equal(readFileSync(world.file, "utf8"), newer);

    rmSync(world.file);
    mkdirSync(world.file);
    world.restart();
    assert.equal(world.say("Fix the login bug"), null, "a read error is no damage");
    assert.ok(statSync(world.file).isDirectory());
    rmSync(world.file, { recursive: true });
    writeFileSync(world.file, good);
    world.restart();
    assert.equal(world.engine.openChats().length, 1, "the work is back");
    const name = world.file.split("/").at(-1) ?? "-";
    assert.ok(!readdirSync(profile).some((entry) => entry.startsWith(`${name}.corrupt-`)));
  });

  await check("the file keeps the last 200 finished records", (world) => {
    for (let index = 0; index < 205; index += 1) {
      world.now += SECOND;
      world.say("Fix the login bug", "owner", `thread-${index}`);
      world.say("cancel", "owner", `thread-${index}`);
    }
    world.say("Fix the login bug", "owner", "last");
    assert.equal(world.engine.status().length, 201);
    assert.equal(world.engine.openChats().length, 1);
    assert.equal(world.engine.enroll({ agentId: "owner", taskId: "thread-0", openedAt: START, text: null }), null);
  });

  for (const when of ["before-send", "after-send"] as const) {
    await check(`SIGKILL ${when} gives exactly one turn`, async (world) => {
      const work = world.say("Fix the login bug");
      const sent = `${world.file}.sent`;
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--victim", world.file, sent, when], {
        stdio: "inherit",
      });
      const [code, signal] = await once(child, "exit");
      assert.equal(code, null);
      assert.equal(signal, "SIGKILL");
      const key = `coding:${work?.id}:1`;
      assert.deepEqual(JSON.parse(readFileSync(world.file, "utf8")).works[0].wake.key, key);
      if (when === "after-send") {
        assert.equal(readFileSync(sent, "utf8"), `${key}\n`);
        world.turns.set(key, { result: "completed", text: "", agentId: "owner", taskId: null });
      }
      world.now = START + HOUR + SECOND;
      world.restart();
      await world.pass();
      assert.deepEqual([...world.turns.keys()], [key]);
      await world.pass(MINUTE);
      assert.equal(world.turns.size, 1);
    });
  }

  await check("a stale wake from before a crash is not sent after a merge", async (world) => {
    const work = world.say("Fix the login bug");
    const child = spawn(
      process.execPath,
      [fileURLToPath(import.meta.url), "--victim", world.file, `${world.file}.sent`, "before-send"],
      { stdio: "inherit" },
    );
    await once(child, "exit");
    world.open(1);
    world.now = START + HOUR + SECOND;
    world.merge(1);
    world.restart();
    await world.pass(MINUTE);
    assert.deepEqual([...world.turns.keys()], [`coding:${work?.id}:2`]);
    assert.match(world.lastText(), /GitHub confirms/u);
  });

  await check("the briefs hold the criteria and the ship skill", async (world) => {
    const work = world.say("Fix the login bug and merge it into develop");
    assert.ok(work);
    const folder = join(profile, "skills");
    await mkdir(join(folder, "ship"), { recursive: true });
    await writeFile(join(folder, "ship", "SKILL.md"), "---\nname: ship\n---\n\nRun the special step.\n");
    const brief = codingBrief(work, loadShipSkill([join(profile, "missing"), folder]));
    assert.match(brief, /branch `develop`/u);
    assert.match(brief, /finished turn does not finish this work/u);
    assert.match(brief, /Run the special step/u);
    assert.match(brief, /that file wins/u);
    await writeFile(join(folder, "ship", "SKILL.md"), "x".repeat(25 * 1024));
    assert.match(loadShipSkill([folder]), /^# Ship/u);
    assert.match(workerBrief(work), /The owner keeps the responsibility/u);
    assert.ok(workerBrief(work).length < brief.length);
  });

  const passed = Object.values(checks).every(Boolean);
  const report = { passed, durationMs: Date.now() - startedAt, phrases: PHRASES.length, failedPhrases, checks };
  const output = join(process.cwd(), ".openbot-build", "coding-completion-e2e");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!passed) process.exitCode = 1;
} finally {
  await rm(profile, { recursive: true, force: true });
}
