// Checks that the host holds a coding request open until GitHub has the work, in the real agent service.
// Two child processes run the real agent service, SQLite stores, coding completion engine and automatic
// settle on temporary profiles, with a fake Codex app-server and a fake GitHub: one with the policy, one
// with OPENBOT_CODING_COMPLETION=off. Each turn asks this script what the agent does, so the script sees
// the exact input of the provider and the files on disk before a turn runs.
// Run: `bun scripts/coding-completion-host-e2e.ts`. Writes .openbot-build/coding-completion-host-e2e/report.json.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@pokebots/contracts/ipc";
import { translateFor } from "@pokebots/i18n";
import { Effect } from "effect";
import { z } from "zod";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { pullRequestKey } from "../src/backend/agent-tasks/thread-pull-requests";
import type { CodingGitHub, CodingPullRequestStatus, CodingWork } from "../src/backend/coding-completion/types";

const OUT = resolve(import.meta.dirname, "../.openbot-build/coding-completion-host-e2e");
const SHIP_MARKER = "SHIP-SKILL-OF-THIS-CHECK";
const BLOCK = "<openbot_coding_work>";
const READER = "local-user:e2e";
/** The automatic settle waits a while after a person read a chat, so its sweep runs at a later time. */
const HOUR_MS = 60 * 60_000;
const ORDINARY = "What is the capital of France?";

const resultSchema = z.object({
  checks: z.array(z.object({ name: z.string(), detail: z.unknown() })),
  ordinaryInput: z.array(z.string()),
});
const turnRequest = z.object({ threadId: z.string(), cwd: z.string(), items: z.array(z.string()) });
const toolResult = z.object({ success: z.boolean(), contentItems: z.array(z.object({ text: z.string() })) });

interface ToolArguments {
  action?: string;
  reason?: string;
  finish?: string;
  quote?: string;
  recipientAgentIds?: string[];
  text?: string;
  newThread?: boolean;
}
/** What the fake agent does in one turn, in this order. */
type Step = { opens: string } | { tool: string; args: ToolArguments; tag: string } | { text: string };

const FAKE_CODEX = `#!/usr/bin/env node
const { createInterface } = require("node:readline");
if (process.argv.includes("--version")) { process.stdout.write("codex-cli 0.160.1\\n"); process.exit(0); }
const driver = process.env.CODING_E2E_DRIVER;
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const post = (path, body) => fetch(driver + path, { method: "POST", body: JSON.stringify(body) }).then((answer) => answer.json());
const replies = new Map();
const live = new Set();
let count = 0;
const finish = (threadId, turnId, status) => {
  if (live.delete(turnId)) write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status } } });
};
async function run(threadId, turnId, params) {
  const steps = await post("/turn", { threadId, cwd: params.cwd || "", items: (params.input || []).map((item) => item.text || "") });
  for (const step of steps) {
    if (!live.has(turnId)) return;
    const id = "item-" + process.pid + "-" + ++count;
    if (step.opens) write({ method: "item/completed", params: { threadId, turnId, item: { type: "commandExecution", id,
      command: "gh pr create --fill", status: "completed", exitCode: 0, aggregatedOutput: step.opens + "\\n" } } });
    else if (step.tool) {
      const result = await new Promise((done) => {
        replies.set(id, done);
        write({ id, method: "item/tool/call", params: { threadId, turnId, callId: id, namespace: "openbot",
          tool: "tool_call", arguments: { name: "openbot." + step.tool, arguments: step.args } } });
      });
      await post("/tool", { tag: step.tag, result });
    } else write({ method: "item/completed", params: { threadId, turnId,
      item: { type: "agentMessage", id, text: step.text, phase: "final_answer" } } });
  }
  finish(threadId, turnId, "completed");
}
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const params = message.params || {};
  const respond = (result) => write({ id: message.id, result });
  switch (message.method) {
    case "account/read": return respond({ account: { type: "chatgpt", email: "fixture@example.test" } });
    case "account/rateLimits/read": return respond({ rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null });
    case "model/list": return respond({ data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] });
    case "plugin/list": return respond({ marketplaces: [] });
    case "config/read": return respond({ config: { mcp_servers: {} }, layers: [] });
    case "thread/start": return respond({ thread: { id: "thread-" + process.pid + "-" + ++count, turns: [] } });
    case "thread/resume": case "thread/read": return respond({ thread: { id: params.threadId, turns: [] } });
    case "hooks/list": case "thread/turns/list": case "thread/items/list": return respond({ data: [], nextCursor: null });
    case "turn/start": {
      const turnId = "turn-" + process.pid + "-" + ++count;
      live.add(turnId);
      respond({ turn: { id: turnId, status: "inProgress", items: [] } });
      write({ method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } });
      return void run(params.threadId, turnId, params);
    }
    case "turn/interrupt": respond({}); return finish(params.threadId, params.turnId, "interrupted");
    default: {
      const reply = replies.get(message.id);
      if (reply) { replies.delete(message.id); return reply(message.result); }
      if (message.id !== undefined) respond({});
    }
  }
});
`;

const childRoot = process.env.CODING_E2E_ROOT;
if (childRoot) await child(childRoot, process.env.OPENBOT_CODING_COMPLETION !== "off");
else await main();

async function main(): Promise<void> {
  const startedAt = Date.now();
  const run = async (policy: "on" | "off") => {
    const root = await mkdtemp(join(tmpdir(), `pokebots-coding-${policy}-`));
    try {
      const home = join(root, "home");
      mkdirSync(join(home, ".agents/skills/ship"), { recursive: true });
      writeFileSync(
        join(home, ".agents/skills/ship/SKILL.md"),
        `---\nname: ship\ndescription: Ships a change.\n---\n${SHIP_MARKER}\n`,
      );
      writeFileSync(join(root, "codex"), FAKE_CODEX, { mode: 0o755 });
      const process_ = Bun.spawn([process.execPath, import.meta.path], {
        env: {
          ...process.env,
          HOME: home,
          CODEX_HOME: join(home, ".codex"),
          OPENBOT_CODEX_PATH: join(root, "codex"),
          CODING_E2E_ROOT: root,
          OPENBOT_CODING_COMPLETION: policy,
        },
        stdout: "inherit",
        stderr: "inherit",
        timeout: 90_000,
      });
      assert.equal(await process_.exited, 0, `The host with the policy ${policy} failed.`);
      return resultSchema.parse(JSON.parse(readFileSync(join(root, "result.json"), "utf8")));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  const [on, off] = await Promise.all([run("on"), run("off")]);
  assert.deepEqual(on.ordinaryInput, off.ordinaryInput);
  const checks = [
    ...on.checks,
    ...off.checks,
    { name: "an ordinary chat gets the same input with and without the policy", detail: on.ordinaryInput.length },
  ];
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, "report.json"),
    `${JSON.stringify({ passed: true, durationMs: Date.now() - startedAt, checks }, null, 2)}\n`,
  );
  process.stdout.write(`${checks.length} checks passed in ${Date.now() - startedAt} ms.\n`);
}

async function child(root: string, policy: boolean): Promise<void> {
  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { OpenBotDatabase } = await import("../src/backend/openbot-database");
  const { OPENBOT_DYNAMIC_TOOLS } = await import("../src/backend/openbot-tools");
  const { CodingCompletionHost } = await import("../src/main/coding-completion-host");
  const { ThreadSettlementService } = await import("../src/main/thread-settlement");
  const { ThreadSettlementStore } = await import("../src/main/thread-settlement-store");

  const userData = join(root, "user-data");
  const workFile = join(userData, "coding-completion-v1.json");
  const checks: { name: string; detail: unknown }[] = [];
  const check = (name: string, passed: boolean, detail: unknown = true) => {
    assert.ok(passed, `${name}: ${JSON.stringify(detail)}`);
    checks.push({ name, detail });
    process.stdout.write(`ok ${name}\n`);
  };
  async function until<T>(name: string, read: () => T | undefined | false | null, ms = 15_000): Promise<T> {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = read();
      if (value !== undefined && value !== false && value !== null) return value;
      assert.ok(Date.now() < deadline, `Timed out waiting for ${name}. Work: ${JSON.stringify(stored())}`);
      await Bun.sleep(20);
    }
  }

  // The fake GitHub.
  const open: CodingPullRequestStatus = {
    state: "open",
    draft: false,
    baseRef: "main",
    defaultBranch: "main",
    headRef: "work",
    headSha: "b".repeat(40),
    mergeSha: null,
    mergedAt: null,
    autoMerge: false,
    merge: "clean",
    checks: "passed",
    review: "none",
  };
  const pulls = new Map<string, CodingPullRequestStatus>();
  const link = (number: number) => `https://github.com/acme/app/pull/${number}`;
  const set = (number: number, change: Partial<CodingPullRequestStatus>) =>
    pulls.set(`acme/app#${number}`, { ...open, ...change });
  const merge = (number: number) => set(number, { state: "merged", mergeSha: "c".repeat(40), mergedAt: Date.now() });
  const github: CodingGitHub = {
    beginSweep: () => undefined,
    pullRequest: (ref) => Effect.sync(() => pulls.get(pullRequestKey(ref)) ?? { ...open, state: "unknown" }),
    deployed: () => Effect.succeed("no"),
  };

  // The fake agents. Each one has a script for its turns; `inputs` keeps what the provider got.
  interface Turn {
    items: string[];
    text: string;
    recordOnDisk: boolean;
  }
  const inputs = new Map<string, Turn[]>();
  const scripts = new Map<string, (turn: Turn, index: number) => Step[] | Promise<Step[]>>();
  const tools = new Map<string, z.infer<typeof toolResult>>();
  const workspaces = new Map<string, string>();
  const stored = (): CodingWork[] => (existsSync(workFile) ? JSON.parse(readFileSync(workFile, "utf8")).works : []);
  const driver = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.json();
      if (new URL(request.url).pathname === "/tool") {
        const { tag, result } = z.object({ tag: z.string(), result: toolResult }).parse(body);
        tools.set(tag, result);
        return Response.json({});
      }
      const { cwd, items } = turnRequest.parse(body);
      const text = items.join("\n");
      if (text.includes("Write a concise 3 to 6 word title")) return Response.json([{ text: "A title" }]);
      const agentId = workspaces.get(cwd) ?? "";
      const turn = { items, text, recordOnDisk: stored().some((work) => work.agentId === agentId) };
      const turns = [...(inputs.get(agentId) ?? []), turn];
      inputs.set(agentId, turns);
      return Response.json((await scripts.get(agentId)?.(turn, turns.length - 1)) ?? [{ text: "Ready." }]);
    },
  });
  process.env.CODING_E2E_DRIVER = `http://127.0.0.1:${driver.port}`;

  const unused = () => Effect.die(new Error("Not used by this check."));
  const browser: AgentBrowserHost = {
    listTabs: () => [],
    beginTakeover: unused,
    endTakeover: () => {},
    userControlTabFor: () => null,
    awaitUserControlRelease: unused,
    resolveUploadTarget: unused,
    handleDynamicTool: unused,
    onChanged: () => () => {},
    onControlChanged: () => () => {},
    onDocumentChanged: () => () => {},
    clearControls: () => {},
    endControl: () => {},
    close: () => Effect.void,
    clearAgentSession: () => Effect.void,
    shareTab: () => undefined,
    unshareThread: () => undefined,
    agentTab: () => null,
  };

  // The same order as `application-services.ts`.
  async function start() {
    const database = new OpenBotDatabase(userData);
    const store = new AgentStore(userData, join(root, "home"), database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const service = new AgentService({
      store,
      mailbox,
      browser,
      preferredProvider: "codex",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
      memoryReviewInterval: () => 0,
    });
    const coding = new CodingCompletionHost({
      service,
      userData,
      github,
      translate: translateFor("en"),
      enabled: policy,
      sweepMs: 150,
      wakeDelayMs: 60,
    });
    const settlementStore = new ThreadSettlementStore(join(userData, "settlement.json"));
    await runCauseEffect(settlementStore.load());
    const settlement = new ThreadSettlementService({
      store: settlementStore,
      facts: (agentIds) => service.threadSettlementFacts(agentIds),
      readMarks: (threadId) => service.threadReadMarks(threadId),
      keyForReader: () => "owner",
      pullRequests: (threadId, activityAt) => service.threadSettlementPullRequests(threadId, activityAt),
      pullRequestDetails: (ref) =>
        Effect.sync(() => {
          const status = pulls.get(pullRequestKey(ref));
          return {
            state: status?.state ?? "unknown",
            mergedAt: status?.mergedAt ?? null,
            closedAt: status?.mergedAt ?? null,
          };
        }),
      ownerKey: "owner",
      personKeys: () => [],
      preference: () => ({ idleDays: 3, mergedPullRequests: true }),
      idleMs: 1,
    });
    await runCauseEffect(service.initialize());
    coding.start();
    return {
      service,
      mailbox,
      settlement,
      async stop() {
        await coding.close();
        await runCauseEffect(service.stop());
        database.close();
      },
    };
  }
  let host = await start();

  const agentNames = new Map<string, string>();
  async function agent(name: string, script: (turn: Turn, index: number) => Step[] | Promise<Step[]>): Promise<string> {
    const { id, workspacePath } = await runCauseEffect(
      host.service.createAgentProfile({
        name,
        description: name,
        avatarSeed: name.toLowerCase(),
        avatarHue: null,
        provider: "codex",
      }),
    );
    workspaces.set(workspacePath, id);
    scripts.set(id, script);
    agentNames.set(id, name);
    return id;
  }
  /** The person reads the whole chat, and an hour passes. */
  async function readAndSweep(agentId: string) {
    const { messages } = await runCauseEffect(host.service.readConversation(agentId));
    await runCauseEffect(host.service.markConversationRead(agentId, READER, messages.at(-1)?.id ?? null));
    await runCauseEffect(host.settlement.sweepNow(undefined, Date.now() + HOUR_MS));
  }
  const say = (agentId: string, text: string, queueOnly = false) =>
    runCauseEffect(host.service.sendMessage({ agentId, text, queueOnly }));
  const work = (agentId: string) => stored().findLast((candidate) => candidate.agentId === agentId);
  const turns = (agentId: string) => inputs.get(agentId) ?? [];
  const wakes = (agentId: string) =>
    host.mailbox.chatMessages(agentId, null).filter(({ memberId }) => memberId === "coding-completion");
  const inWorking = (agentId: string) =>
    host.service.getRuntimeSnapshot().backgroundWork?.some((chat) => chat.agentId === agentId && !chat.taskId) === true;
  const fact = (agentId: string) =>
    host.service.threadSettlementFacts(new Set([agentId])).find(({ threadId }) => threadId === "main");
  const cards = (agentId: string) =>
    host.service.getRuntimeSnapshot().pendingPrompts.filter((prompt) => prompt.agentId === agentId);
  const idle = (agentId: string, count: number) =>
    until(
      `turn ${count} of ${agentNames.get(agentId)}`,
      () => turns(agentId).length >= count && !host.service.isAgentWorking(agentId),
    );
  /** Several sweeps with short wake delays: a wake that should not come would come in this time. */
  const settle = () => Bun.sleep(700);

  const ordinary = await agent("Ordinary", () => [{ text: "Paris." }]);

  async function off(): Promise<void> {
    const coder = await agent("Coder", () => [{ text: "Done." }]);
    await Promise.all([say(ordinary, ORDINARY), say(coder, "Add an export button to the settings page and ship it.")]);
    await Promise.all([idle(ordinary, 1), idle(coder, 1)]);
    await settle();
    check(
      "with the switch off there is no record, block, wake, hold or tool",
      !existsSync(workFile) &&
        turns(coder).length === 1 &&
        !turns(coder)[0]?.text.includes(BLOCK) &&
        !inWorking(coder) &&
        fact(coder)?.status === "completed" &&
        !OPENBOT_DYNAMIC_TOOLS.tools.some(({ name }) => name === "coding_work"),
      { turns: turns(coder).length, status: fact(coder)?.status },
    );
  }

  /** A worker opens the pull request, the owner stops too early, the host brings it to the merge and the report. */
  async function lands(): Promise<void> {
    const worker = await agent("Worker", () => [
      { tool: "coding_work", args: { action: "status" }, tag: "worker-status" },
      { tool: "coding_work", args: { action: "release", reason: "No code." }, tag: "worker-release" },
      { opens: link(7) },
      { text: "The export button is in review." },
    ]);
    let mayMerge = () => {};
    const merging = new Promise<void>((done) => {
      mayMerge = done;
    });
    const owner = await agent("Owner", async ({ text }, index) => {
      if (index === 0)
        return [
          {
            tool: "send_message",
            args: { recipientAgentIds: [worker], text: "Build the export button.", newThread: true },
            tag: "delegate",
          },
          { text: "Done." },
        ];
      if (!text.includes("The host still holds your coding request open") && !text.includes("GitHub confirms"))
        return [{ text: "The worker is finished." }];
      if (text.includes("GitHub confirms")) return [{ text: `Merged ${link(7)}. The export button is live in main.` }];
      await merging;
      merge(7);
      return [{ text: "I merge it now." }];
    });
    set(7, {});
    await say(owner, "Add an export button to the settings page and ship it.");
    const askedAt = Date.now();
    await until("the first turn of the owner", () => turns(owner).length > 0);
    const [first] = turns(owner);
    check("the criteria are on disk before the provider gets the turn", first?.recordOnDisk === true);
    const block = first?.items.find((item) => item.startsWith(`${BLOCK}\n`));
    check(
      "the first turn has the criteria and the ship skill in a block of its own",
      block?.includes("is merged into the default branch") === true &&
        block.includes(SHIP_MARKER) &&
        first?.items.at(-1) === "Add an export button to the settings page and ship it.",
      block,
    );
    await until("the worker", () => tools.has("worker-release"));
    check(
      "a worker gets its own block, can read the work of the owner and cannot release it",
      turns(worker)[0]?.text.includes("You are a worker on a coding request") === true &&
        tools.get("worker-status")?.contentItems[0]?.text.includes('"state":"open"') === true &&
        tools.get("worker-release")?.success === false,
      tools.get("worker-status"),
    );
    await until("the wake of the owner", () => wakes(owner).length === 1);
    check(
      "a final answer without a merge keeps the chat in Working and unsettled",
      inWorking(owner) && fact(owner)?.status === "busy",
      { status: fact(owner)?.status },
    );
    await readAndSweep(owner);
    check("the automatic settle leaves it open", !host.settlement.settledByAnyone(owner, "main"));
    check(
      "the pull request of the worker belongs to the owner's work",
      work(owner)
        ?.pullRequests.map(({ number, source }) => `${source}:${number}`)
        .join() === "opened:7",
      work(owner)?.pullRequests,
    );
    const person = fact(owner)?.userAt ?? 0;
    check("a wake is no message of a person", person > 0 && person <= askedAt, { person, askedAt });
    mayMerge();
    await until("the end of the work", () => work(owner)?.state === "done");
    await until("the end of the hold", () => !inWorking(owner) && fact(owner)?.status === "completed");
    const report = turns(owner).filter(({ text }) => text.includes("GitHub confirms"));
    check("after the merge the owner reports once, and the chat is complete", report.length === 1, {
      wakes: wakes(owner).length,
      turns: turns(owner).length,
    });
    check(
      "the block goes to the owner once",
      turns(owner).filter(({ text }) => text.includes(BLOCK)).length === 1,
      turns(owner).length,
    );
    const { messages } = await runCauseEffect(host.service.readConversation(owner));
    check(
      "the block is not in the chat and not in the search",
      messages.every(({ text }) => !text.includes(BLOCK) && !text.includes(SHIP_MARKER)) &&
        host.service.searchConversationMessages(SHIP_MARKER).results.length === 0,
      messages.length,
    );
    await readAndSweep(owner);
    check("the finished chat settles by itself", host.settlement.settledByAnyone(owner, "main"), {
      fact: fact(owner),
      marks: host.service.threadReadMarks(fact(owner)?.storageThreadId ?? ""),
    });
  }

  /** The agent makes no progress: three wakes, then one question, also after a restart. */
  let fixed = false;
  const stalled = await agent("Stalled", ({ text }) => {
    if (!fixed) return [{ text: "Done." }];
    if (text.includes("GitHub confirms")) return [{ text: `Merged ${link(8)}.` }];
    merge(8);
    return [{ opens: link(8) }, { text: `Merged ${link(8)}.` }];
  });
  async function stalls(): Promise<void> {
    await say(stalled, "Fix the login bug");
    const card = await until("the question", () => cards(stalled)[0]);
    check(
      "three wakes without progress give one question with the reason",
      wakes(stalled).length === 3 &&
        cards(stalled).length === 1 &&
        card.detached === true &&
        card.questions[0]?.question.includes("there is no pull request") === true,
      card.questions,
    );
    check(
      "the question is in Needs You and not in Working",
      !inWorking(stalled) && fact(stalled)?.status === "needs-user" && work(stalled)?.state === "needs-user",
    );
  }

  /** Stop ends the wakes. The next message of the person continues the work. */
  async function stops(): Promise<void> {
    const stopped = await agent("Stopped", async (_turn, index) => {
      if (index === 0) await new Promise(() => undefined);
      return [{ text: "Continuing." }];
    });
    await say(stopped, "Add a logout button to the settings page");
    const active = await until("the held turn", () =>
      turns(stopped).length > 0
        ? host.service.getRuntimeSnapshot().activeTurns.find(({ agentId }) => agentId === stopped)
        : undefined,
    );
    await runCauseEffect(host.service.interrupt(stopped, active.turnId));
    await until("the stop", () => !host.service.isAgentWorking(stopped));
    await settle();
    check(
      "Stop pauses the work: no wake and no hold",
      work(stopped)?.state === "paused" && wakes(stopped).length === 0 && !inWorking(stopped),
      work(stopped)?.state,
    );
    await say(stopped, "continue");
    check("the next message of the person continues it", work(stopped)?.state === "open", work(stopped)?.state);
    await idle(stopped, 2);
    await until("a wake after the continue", () => wakes(stopped).length > 0);
    await runCauseEffect(host.service.sendMessage({ agentId: stopped, text: "Cancel this work" }));
  }

  /** "Do not merge" ends with an open pull request. Only words of the person can change that. */
  async function review(): Promise<void> {
    const reviewer = await agent("Reviewer", () => [
      {
        tool: "coding_work",
        args: { action: "rescope", finish: "merged", quote: "please merge it for me now" },
        tag: "forged",
      },
      { opens: link(9) },
      { text: `Opened PR ${link(9)}` },
    ]);
    set(9, {});
    await say(reviewer, "Fix the bug in the parser, but do not merge");
    await until("the end of the review work", () => work(reviewer)?.state === "done");
    await settle();
    check(
      "do not merge ends with an open pull request and no wake",
      work(reviewer)?.criteria.finish === "pull-request" &&
        pulls.get("acme/app#9")?.state === "open" &&
        wakes(reviewer).length === 0 &&
        !inWorking(reviewer),
      { state: work(reviewer)?.state, wakes: wakes(reviewer).length },
    );
    check("a quote that no person wrote changes nothing", tools.get("forged")?.success === false, tools.get("forged"));
  }

  /** A person cancels or edits a request that still waits in the queue. */
  async function queued(): Promise<void> {
    let release = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    const queue = await agent("Queue", async (_turn, index) => {
      if (index === 0) await held;
      return [{ text: "Ready." }];
    });
    await say(queue, "Tell me a joke");
    await until("the held turn", () => turns(queue).length > 0);
    const canceled = await say(queue, "Implement dark mode in the settings page", true);
    const before = work(queue)?.state;
    await runCauseEffect(host.service.cancelQueuedMessage(queue, canceled.deliveries[0]?.id ?? ""));
    check("a canceled request in the queue ends its work", before === "open" && work(queue)?.state === "canceled", {
      before,
      after: work(queue)?.state,
    });
    const edited = await say(queue, "Refactor the export module", true);
    const change = {
      agentId: queue,
      deliveryId: edited.deliveries[0]?.id ?? "",
      keepAttachmentIds: [],
      attachmentDraftIds: [],
    };
    await runCauseEffect(host.service.updateQueuedMessage({ ...change, text: "Thank you!" }));
    const thanks = work(queue)?.state;
    await runCauseEffect(
      host.service.updateQueuedMessage({ ...change, text: "Fix the bug in the parser, but do not merge" }),
    );
    check(
      "an edited request in the queue is read again",
      thanks === "canceled" && work(queue)?.state === "open" && work(queue)?.criteria.finish === "pull-request",
      { thanks, criteria: work(queue)?.criteria },
    );
    await runCauseEffect(host.service.cancelQueuedMessage(queue, change.deliveryId));
    release();
    await idle(queue, 1);
  }

  /** The person never asked for code, but the chat opened a pull request. */
  async function evidence(): Promise<void> {
    const opener = await agent("Opener", () => [{ opens: link(10) }, { text: "I changed the header." }]);
    set(10, { checks: "pending" });
    await say(opener, "The header looks a bit off");
    await until("the work of the pull request", () => work(opener)?.origin === "pull-request");
    check("a pull request without a request starts work and holds the chat", inWorking(opener), work(opener)?.criteria);
    merge(10);
    await until("the report", () => work(opener)?.state === "done");
  }

  /** The host restarts while GitHub still runs the checks of one chat and another one waits for a person. */
  const restarted = await agent("Restarted", ({ text }) =>
    text.includes("GitHub confirms")
      ? [{ text: `Merged ${link(11)}.` }]
      : [{ opens: link(11) }, { text: "The checks run." }],
  );
  async function restarts(): Promise<void> {
    set(11, { checks: "pending" });
    await say(restarted, "Implement dark mode in the settings page");
    await idle(restarted, 1);
    await until("the pull request of the restart", () => work(restarted)?.pullRequests.length === 1);
    await settle();
    check("running checks need no wake", wakes(restarted).length === 0 && inWorking(restarted));
    await host.stop();
    host = await start();
    check("after a restart the chat is still in Working", inWorking(restarted));
    await until("the question after the restart", () => cards(stalled).length > 0);
    await settle();
    check(
      "a restart shows the question once and wakes nobody again",
      cards(stalled).length === 1 && wakes(stalled).length === 3 && wakes(restarted).length === 0,
      { cards: cards(stalled).length, wakes: wakes(stalled).length },
    );
    merge(11);
    await until("the end after the restart", () => work(restarted)?.state === "done");
    check("the merge after the restart gives one report", wakes(restarted).length === 1, wakes(restarted).length);

    fixed = true;
    const [card] = cards(stalled);
    assert.ok(card);
    const option = card.questions[0]?.options?.[0]?.label ?? "";
    await runCauseEffect(
      host.service.respondToPrompt({
        requestId: card.requestId,
        answers: { [card.questions[0]?.id ?? ""]: [option] },
      }),
    );
    await until("the end of the stalled work", () => work(stalled)?.state === "done");
    check("the answer continues the work to its end", cards(stalled).length === 0, { option });
  }

  if (!policy) await off();
  else {
    await say(ordinary, ORDINARY);
    await Promise.all([lands(), stalls(), stops(), review(), queued(), evidence(), idle(ordinary, 1)]);
    check(
      "an ordinary chat has no record, block or wake",
      !work(ordinary) && wakes(ordinary).length === 0 && !turns(ordinary)[0]?.text.includes(BLOCK),
    );
    await restarts();
  }
  const [question] = turns(ordinary);
  await host.stop();
  await driver.stop(true);
  writeFileSync(join(root, "result.json"), JSON.stringify({ checks, ordinaryInput: question?.items ?? [] }));
  process.exit(0);
}
