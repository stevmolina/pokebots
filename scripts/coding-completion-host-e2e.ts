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
import {
  AGENT_PROVIDERS,
  type AgentAccessLevel,
  type AgentEvent,
  type ConversationMessageSender,
  SIGNED_OUT_CHANNEL_MEMBER_ID,
} from "@pokebots/contracts/ipc";
import { translateFor } from "@pokebots/i18n";
import { Effect } from "effect";
import { z } from "zod";
import { ROOMS_SENDER, VERIFIED_WORK_SENDER } from "../src/backend/agent/automatic-senders";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { pullRequestKey } from "../src/backend/agent-tasks/thread-pull-requests";
import type { CodingGitHub, CodingPullRequestStatus, CodingWork } from "../src/backend/coding-completion/types";

const OUT = resolve(import.meta.dirname, "../.openbot-build/coding-completion-host-e2e");
const SHIP_MARKER = "SHIP-SKILL-OF-THIS-CHECK";
const BLOCK = "<openbot_coding_work>";
const READER = "local-user:e2e";
/** The automatic settle waits a while after a person read a chat, so its sweep runs at a later time. */
const HOUR_MS = 60 * 60_000;
const MIA: ConversationMessageSender = { id: "member-mia", name: "Mia" };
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
  agentId?: string;
  brief?: string;
  question?: string;
  options?: string[];
  questions?: { id: string; question: string }[];
}
/** What the fake agent does in one turn, in this order. */
type Step =
  | { compacts: true }
  | { edits: string }
  | { opens: string }
  | { tool: string; args: ToolArguments; tag: string }
  | { text: string };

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
    if (step.compacts) for (const method of ["item/started", "item/completed"])
      write({ method, params: { threadId, turnId, item: { type: "contextCompaction", id } } });
    else if (step.edits) write({method:"item/completed",params:{threadId,turnId,item:{type:"fileChange",id,status:"completed",changes:[{path:step.edits,kind:{type:"update"},diff:""}]}}});
    else if (step.opens) write({ method: "item/completed", params: { threadId, turnId, item: { type: "commandExecution", id,
      command: "git push -q; ssh vps 'cd app && gh pr create --fill'; date", status: "completed", exitCode: 0,
      aggregatedOutput: "remote: pushed\\n" + step.opens + "\\nTue Dec 29\\n" } } });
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
        timeout: 120_000,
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
  const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
  const { POKEBOTS_DYNAMIC_TOOLS } = await import("../src/backend/pokebots-tools");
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
    deployed: () => Effect.succeed("yes"),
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
  /** The access of each member of this server to each agent, as the host keeps it. */
  const access = new Map<string, Map<string, AgentAccessLevel>>();
  const remotePerson = (id: string) => id !== SIGNED_OUT_CHANNEL_MEMBER_ID && id !== READER;
  const events: AgentEvent[] = [];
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
    const database = new PokebotsDatabase(userData);
    const store = new AgentStore(userData, join(root, "home"), database);
    const mailbox = new MailboxStore(userData, store.sharedRoot, database);
    const service = new AgentService({
      store,
      mailbox,
      browser,
      preferredProvider: "codex",
      offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
      memoryReviewInterval: () => 0,
      // The rules of `HostService`: an id that is no member has no access.
      channelRemotePerson: remotePerson,
      channelPersonAgentLevel: (personId, agentId) =>
        remotePerson(personId) ? (access.get(personId)?.get(agentId) ?? "none") : "manage",
      personCanAdminister: (personId) => !remotePerson(personId),
    });
    service.on("event", (event) => events.push(event));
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
  const wakes = (agentId: string, taskId: string | null = null) =>
    host.mailbox.chatMessages(agentId, taskId).filter(({ memberId }) => memberId === "coding-completion");
  /** The ends of the wake turns of a chat, in order: loud when a client notifies the person about it. */
  const wakeEnds = (agentId: string, taskId: string | null = null) => {
    const woken = new Set(
      wakes(agentId, taskId).map(({ deliveryId }) => host.mailbox.getDelivery(deliveryId)?.delivery.turnId),
    );
    return events.flatMap((event) => {
      const turn = event.type === "thread-turn-completed" ? event.turn : event;
      if (turn.type !== "turn-completed" || turn.agentId !== agentId || !woken.has(turn.turnId)) return [];
      const loud = turn.origin !== "agent" && !turn.quiet && !turn.continues;
      return [`${loud ? "loud" : "quiet"} ${turn.status}`];
    });
  };
  const prompts = (agentId: string) => events.filter((event) => event.type === "prompt" && event.agentId === agentId);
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
  const answer = (card: ReturnType<typeof cards>[number], option: number) => {
    const [question] = card.questions;
    return runCauseEffect(
      host.service.respondToPrompt({
        requestId: card.requestId,
        answers: { [question?.id ?? ""]: [question?.options?.[option]?.label ?? "Yes"] },
      }),
    );
  };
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
        !POKEBOTS_DYNAMIC_TOOLS.tools.some(({ name }) => name === "coding_work"),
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
      "a wake turn that leaves the work open is quiet, and the report is loud",
      wakeEnds(owner).join() === "quiet completed,loud completed",
      wakeEnds(owner),
    );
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
      "the wakes without progress are quiet, and the question notifies once",
      wakeEnds(stalled).join() === "quiet completed,quiet completed,quiet completed" && prompts(stalled).length === 1,
      { ends: wakeEnds(stalled), prompts: prompts(stalled).length },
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
    set(9, { checks: "pending" });
    await say(reviewer, "Fix the bug in the parser, but do not merge");
    await until(
      "the review checks",
      () => work(reviewer)?.blockers.some((blocker) => blocker.code === "waiting-checks") === true,
    );
    check("a review PR waits for CI", inWorking(reviewer), work(reviewer)?.state);
    set(9, {});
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
    const editor = await agent("Editor", () => [
      { edits: "src/header.tsx" },
      { text: "Implemented locally, UI only." },
    ]);
    await say(editor, "The header looks a bit off");
    await until("the edit starts work", () => wakes(editor).length > 0);
    check("an edit alone wakes the owner", work(editor)?.origin === "request", work(editor)?.state);
    await say(editor, "Cancel this work");
    const local = await agent("Local", () => [{ edits: "src/header.tsx" }, { text: "Implemented locally." }]);
    await say(local, "The header looks a bit off. Keep it local.");
    await idle(local, 1);
    check("local work stays local", !work(local), wakes(local).length);
    let reports = 0;
    let releases = 0;
    const opener = await agent("Opener", ({ text }) => {
      if (text.includes("GitHub confirms")) {
        reports += 1;
        return [{ text: "Ya está integrado en main. TestFlight queda pendiente." }];
      }
      return [{ edits: "src/header.tsx" }, { opens: link(10) }, { text: "I changed the header." }];
    });
    set(10, { checks: "pending" });
    await say(opener, "The header looks a bit off");
    await until("the work of the pull request", () => work(opener)?.pullRequests.length === 1);
    check("a pull request without a request starts work and holds the chat", inWorking(opener), work(opener)?.criteria);
    merge(10);
    await until("the report", () => work(opener)?.state === "done");
    check(
      "one report after the merge ends the work, in any language, also when a build is pending",
      reports === 1,
      reports,
    );
    const releaser = await agent("Releaser", ({ text }) =>
      text.includes("GitHub confirms")
        ? [
            {
              text:
                ++releases === 1 ? "Merged #52. TestFlight is pending." : "La versión ya se puede usar en TestFlight.",
            },
          ]
        : [{ opens: link(52) }, { text: "The checks run." }],
    );
    set(52, { checks: "pending" });
    await say(releaser, "Fix the login bug in the app and ship it to TestFlight");
    await until("the pull request of the release", () => work(releaser)?.pullRequests.length === 1);
    merge(52);
    await until("the report of the release", () => work(releaser)?.state === "done");
    check("a requested release that is pending needs another report", releases === 2, releases);
  }

  /** The host restarts while GitHub still runs the checks of one chat and another one waits for a person. */
  const restarted = await agent("Restarted", ({ text }) =>
    text.includes("GitHub confirms")
      ? [{ text: `Merged ${link(11)}.` }]
      : [{ opens: link(11) }, { text: "The checks run." }],
  );
  const scripted = await agent("Scripted", async (_turn, index) => {
    if (index === 0) await new Promise(() => undefined);
    return [{ text: "Ready." }];
  });
  let orphanedNow = false;
  const orphaned = await agent("Orphaned", () =>
    orphanedNow && !tools.has("orphaned")
      ? [{ tool: "start_agent_task", args: { brief: "Check the export." }, tag: "orphaned" }, { text: "Ready." }]
      : [{ opens: link(18) }, { text: "The checks run." }],
  );
  async function restarts(): Promise<void> {
    set(18, { checks: "pending" });
    await say(orphaned, "Implement light mode in the settings page");
    await idle(orphaned, 1);
    await until("the pull request of the orphan", () => work(orphaned)?.pullRequests.length === 1);
    set(11, { checks: "pending" });
    await say(restarted, "Implement dark mode in the settings page");
    await idle(restarted, 1);
    await until("the pull request of the restart", () => work(restarted)?.pullRequests.length === 1);
    await settle();
    check("running checks need no wake", wakes(restarted).length === 0 && inWorking(restarted));
    const [asked] = cards(stalled);
    const askedAt = fact(stalled)?.askedAt;
    await say(scripted, "Tell me a joke");
    await until("the held turn of the scripted chat", () => turns(scripted).length > 0);
    await runCauseEffect(
      host.service.sendMessage({
        agentId: scripted,
        text: "Implement dark mode in the settings page",
        clientMessageId: "automation:nightly",
        queueOnly: true,
      }),
    );
    await host.stop();
    const before = events.length;
    // Work whose message is gone, and that no memory and no earlier wake can tie to a person.
    const file = JSON.parse(readFileSync(workFile, "utf8"));
    for (const item of file.works)
      if (item.agentId === orphaned) Object.assign(item, { messages: ["gone"], wakesAtMessage: item.wakes });
    writeFileSync(workFile, JSON.stringify(file));
    orphanedNow = true;
    set(18, { checks: "failed" });
    host = await start();
    check("after a restart the chat is still in Working", inWorking(restarted));
    await until("the question after the restart", () => cards(stalled).length > 0);
    await settle();
    check(
      "a restart shows the question once and wakes nobody again",
      cards(stalled).length === 1 && wakes(stalled).length === 3 && wakes(restarted).length === 0,
      { cards: cards(stalled).length, wakes: wakes(stalled).length },
    );
    check(
      "it is the same card with its first time, and it does not notify again",
      cards(stalled)[0]?.requestId === asked?.requestId &&
        askedAt !== undefined &&
        fact(stalled)?.askedAt === askedAt &&
        !events.slice(before).some((event) => event.type === "prompt" && event.agentId === stalled),
      { before: askedAt, after: fact(stalled)?.askedAt },
    );
    const { messages } = await runCauseEffect(host.service.readConversation(stalled));
    check(
      "the chat has the question once",
      messages.filter(({ itemType }) => itemType === "question_prompt").length === 1,
      messages.map(({ itemType }) => itemType),
    );
    await until("the scripted message", () => turns(scripted).some(({ text }) => text.includes("Implement dark mode")));
    await settle();
    check(
      "a message of a script is no request of a person, also after a restart",
      !work(scripted) && wakes(scripted).length === 0,
      work(scripted),
    );
    await until("the wake with no known person", () => tools.has("orphaned"));
    check(
      "a wake for a person that nobody knows has no rights",
      tools.get("orphaned")?.success === false,
      tools.get("orphaned"),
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

  /** The rights of a wake are the rights of the person who asked for the work, at the time of the turn. */
  async function rights(): Promise<void> {
    const helper = await agent("Helper", () => [{ text: "Helped." }]);
    const secret = await agent("Secret", () => [{ text: "Never." }]);
    const start_ = (tag: string, agentId?: string): Step => ({
      tool: "start_agent_task",
      args: { brief: `Check the export (${tag}).`, ...(agentId ? { agentId } : {}) },
      tag,
    });
    let demoted = false;
    const lead = await agent("Lead", ({ text }, index) => {
      if (index === 0) return [{ text: "Done." }];
      if (text.includes("GitHub confirms")) return [{ text: `Merged ${link(12)}.` }];
      if (!tools.has("member-secret"))
        return [
          start_("member-self"),
          start_("member-helper", helper),
          start_("member-secret", secret),
          { text: "Workers run." },
        ];
      if (!demoted || tools.has("member-demoted")) return [{ text: "Ready." }];
      return [start_("member-demoted", helper), { text: "No worker." }];
    });
    access.set(
      MIA.id,
      new Map([
        [lead, "chat"],
        [helper, "chat"],
      ]),
    );
    await runCauseEffect(
      host.service.sendMessage({ agentId: lead, text: "Add an export button to the settings page and ship it." }, MIA),
    );
    await until("the workers of the wake", () => tools.has("member-secret"));
    check(
      "a wake for a member starts workers of the agents that the member can use, and of no other agent",
      tools.get("member-self")?.success === true &&
        tools.get("member-helper")?.success === true &&
        tools.get("member-secret")?.success === false &&
        turns(secret).length === 0,
      ["member-self", "member-helper", "member-secret"].map((tag) => tools.get(tag)),
    );
    access.get(MIA.id)?.set(helper, "none");
    demoted = true;
    // The person can answer a question that came meanwhile. The chat then gets wakes again.
    await until("the wake after the change of access", () => {
      if (tools.has("member-demoted")) return true;
      const [card] = cards(lead);
      if (card && !host.service.isAgentWorking(lead)) void answer(card, 0);
      return false;
    });
    check(
      "a wake has no right that the member lost after the request",
      tools.get("member-demoted")?.success === false,
      tools.get("member-demoted"),
    );
    const local = await agent("Local", ({ text }, index) => {
      if (index === 0) return [{ text: "Done." }];
      if (text.includes("GitHub confirms")) return [{ text: `Merged ${link(13)}.` }];
      return tools.has("local-helper") ? [{ text: "Ready." }] : [start_("local-helper", helper), { text: "It runs." }];
    });
    await say(local, "Fix the login bug");
    await until("the worker of the local wake", () => tools.has("local-helper"));
    check("a wake for the person at this computer starts a worker", tools.get("local-helper")?.success === true);
    for (const id of [lead, local]) await say(id, "Cancel this work");
  }
  /** "Send now" puts a waiting message first and interrupts the turn before it. */
  async function sendsNow(): Promise<void> {
    const hurried = await agent("Hurried", async (_turn, index) => {
      if (index === 0) await new Promise(() => undefined);
      return [{ text: "Continuing." }];
    });
    await say(hurried, "Add a logout button to the settings page");
    await until("the held turn", () => turns(hurried).length > 0);
    const waiting = await say(hurried, "Also add a test for it", true);
    const id = waiting.deliveries[0]?.id ?? "";
    const active = await until("the turn", () =>
      host.service.getRuntimeSnapshot().activeTurns.find(({ agentId }) => agentId === hurried),
    );
    await runCauseEffect(host.service.reorderQueue({ agentId: hurried, deliveryIds: [id] }));
    await runCauseEffect(host.service.interrupt(hurried, active.turnId));
    await idle(hurried, 2);
    await until("a wake after send now", () => wakes(hurried).length > 0);
    check("a message that goes now keeps the work open", work(hurried)?.state === "open", work(hurried)?.state);
    await say(hurried, "Cancel this work");
  }

  /** The agent asks the person. Other messages of the host and a question of the agent do not lose the card. */
  async function asks(): Promise<void> {
    const reason = "The store needs your approval in App Store Connect. Did you give it?";
    let answered = false;
    const asker = await agent("Asker", ({ text }, index) => {
      if (index === 0)
        return [
          {
            tool: "coding_work",
            args: { action: "needs_user", question: reason, options: ["Yes", "No"] },
            tag: "needs",
          },
          { text: "I wait for you." },
        ];
      if (text.includes("Nightly question"))
        return [
          { tool: "ask_user", args: { questions: [{ id: "color", question: "Which color?" }] }, tag: "color" },
          { text: "Thanks." },
        ];
      if (!answered) return [{ text: "Noted." }];
      merge(14);
      return [{ opens: link(14) }, { text: `Merged ${link(14)}.` }];
    });
    await say(asker, "Implement the store page and ship it.");
    const card = await until("the question of the agent for the person", () => cards(asker)[0]);
    check(
      "needs_user shows its question with the options in Needs You",
      card.questions[0]?.question === reason &&
        card.questions[0].options?.map(({ label }) => label).join() === "Yes,No" &&
        work(asker)?.state === "needs-user",
      card.questions,
    );
    await idle(asker, 1);
    const askedAt = fact(asker)?.askedAt;
    await runCauseEffect(
      host.service.sendMessage({ agentId: asker, text: "Someone wrote in the room." }, ROOMS_SENDER),
    );
    await idle(asker, 2);
    await runCauseEffect(host.service.sendMessage({ agentId: asker, text: "Check it." }, VERIFIED_WORK_SENDER));
    await idle(asker, 3);
    await runCauseEffect(
      host.service.sendMessage({ agentId: asker, text: "Nightly note.", clientMessageId: "automation:note" }),
    );
    await idle(asker, 4);
    check(
      "messages that no person wrote keep the card",
      cards(asker).length === 1 &&
        prompts(asker).length === 1 &&
        !events.some((event) => event.type === "agent-input-resolved" && event.requestId === card.requestId),
      cards(asker),
    );
    await runCauseEffect(
      host.service.sendMessage({ agentId: asker, text: "Nightly question.", clientMessageId: "automation:question" }),
    );
    const color = await until("the question of the agent", () =>
      cards(asker).find(({ questions }) => questions[0]?.question === "Which color?"),
    );
    check("a question of the agent takes the place of the card", cards(asker).length === 1, cards(asker).length);
    await answer(color, 0);
    await until("the card again", () => cards(asker).some(({ requestId }) => requestId === card.requestId));
    check(
      "after its answer the first card is back, with its first time and no second notification",
      cards(asker).length === 1 && fact(asker)?.askedAt === askedAt && prompts(asker).length === 2,
      { askedAt, now: fact(asker)?.askedAt, prompts: prompts(asker).length },
    );
    await idle(asker, 5);
    answered = true;
    await answer(card, 0);
    await until("the end after the answer", () => work(asker)?.state === "done");
    check("the answer to needs_user continues the work to its end", cards(asker).length === 0);
  }

  /** An agent cannot end work early with a quote of the person that does not ask for it. */
  async function rescopes(): Promise<void> {
    const quote = "Fix the bug in the importer and ship it";
    const scoped = await agent("Scoped", ({ text }, index) => {
      if (index === 0)
        return [
          { tool: "coding_work", args: { action: "rescope", finish: "pull-request", quote }, tag: "scope" },
          { opens: link(15) },
          { text: `Opened PR ${link(15)}` },
        ];
      if (!text.includes("GitHub confirms")) merge(15);
      return [{ text: `Merged ${link(15)}. The importer works.` }];
    });
    set(15, {});
    await say(scoped, `${quote}.`);
    await until("the end of the work with a refused rescope", () => work(scoped)?.state === "done");
    check(
      "a quote that does not ask for it cannot weaken the finish",
      tools.get("scope")?.success === false &&
        tools.get("scope")?.contentItems[0]?.text.includes("does not clearly ask for this change") === true &&
        work(scoped)?.criteria.finish === "merged" &&
        pulls.get("acme/app#15")?.state === "merged",
      { result: tools.get("scope") },
    );
  }

  /** A side chat owns its work, and the agent's own chat stays free. */
  async function side(): Promise<void> {
    const sider = await agent("Sider", ({ text }) => {
      if (text.includes("GitHub confirms")) return [{ text: `Merged ${link(16)}. The filter is in main.` }];
      if (!text.includes("The host still holds your coding request open")) return [{ text: "Started." }];
      merge(16);
      return [{ opens: link(16) }, { text: "I merge it now." }];
    });
    const { id: taskId } = await runCauseEffect(
      host.service.startTask({ agentId: sider, text: "Add a filter to the search page and ship it." }),
    );
    await until("the end of the work of the side chat", () => work(sider)?.state === "done");
    check(
      "a side chat owns its work, gets the wakes and reports once",
      work(sider)?.taskId === taskId &&
        wakes(sider).length === 0 &&
        !inWorking(sider) &&
        wakeEnds(sider, taskId).filter((end) => end.startsWith("loud")).length === 1 &&
        wakeEnds(sider, taskId).at(-1) === "loud completed",
      { wakes: wakes(sider, taskId).length, ends: wakeEnds(sider, taskId) },
    );
  }

  /** One wake turn merges and reports. Its end is quiet, because only GitHub can prove the merge. */
  async function reportsEarly(): Promise<void> {
    const quick = await agent("Quick", (_turn, index) => {
      if (index === 0) return [{ text: "Done." }];
      merge(17);
      return [{ opens: link(17) }, { text: `Merged ${link(17)}. The logout button is in main.` }];
    });
    await say(quick, "Add a logout button to the settings page");
    await until("the end of the quick work", () => work(quick)?.state === "done");
    await settle();
    check(
      "a report in the turn that merged is loud once, after GitHub has the merge",
      wakes(quick).length === 1 && wakeEnds(quick).join() === "quiet completed,loud completed",
      { wakes: wakes(quick).length, ends: wakeEnds(quick) },
    );
  }

  /** The provider compacts its session in place, so the criteria are gone from it. */
  async function compacts(): Promise<void> {
    const packed = await agent("Packed", (_turn, index) =>
      index === 1 ? [{ compacts: true }, { text: "Done." }] : [{ text: "Done." }],
    );
    await say(packed, "Fix the login bug");
    await idle(packed, 4);
    check(
      "after a compaction the next turn has the criteria and the skill again, once",
      turns(packed)
        .map(({ text }) => text.includes(BLOCK) && text.includes(SHIP_MARKER))
        .join() === "true,false,true,false",
      turns(packed).map(({ text }) => text.includes(BLOCK)),
    );
    await say(packed, "Cancel this work");
  }

  if (!policy) await off();
  else {
    await say(ordinary, ORDINARY);
    await Promise.all([lands(), stalls(), stops(), review(), queued(), evidence(), idle(ordinary, 1)]);
    await Promise.all([rights(), sendsNow(), asks(), rescopes(), side(), reportsEarly(), compacts()]);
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
