// Checks that an agent does not stand still while a person is away, on the real `AttentionRegistry` with
// a short `personWaitMs`. After that time the call of a question, a confirm card, a key form or a browser
// takeover gets an answer that nobody answered yet, the card stays open, and the person's late answer
// reaches the agent once. Time never approves an action, and a secret question, a plan card, a tool
// approval and a routine run wait as before. Also reads the texts of the agent for the same rules: when
// to ask, what a "no" means, the order of a sign-in, and the one click of a security check.
// `question-steer-order-e2e.ts` runs a late answer through the real service and the Claude client. No
// provider, page or account is used.
// `bun run test:person-wait`. Writes .openbot-build/person-wait-e2e/report.json.
import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  type AgentEvent,
  type AgentSummary,
  type BrowserTab,
  type ConversationSnapshot,
  DEFAULT_AGENT_DEFAULTS,
} from "@pokebots/contracts/ipc";
import {
  UI_CONFIRM_PREVIEW_ANSWER_ID,
  type UiBlockSpec,
  uiBlockAnswersFromResponse,
} from "@pokebots/contracts/ui-blocks";
import { Effect } from "effect";
import { reduceThreadWaits } from "../apps/mobile/src/features/workspace/model/thread-waits";
import { AttentionRegistry, PERSON_WAIT_MS, type SurfacedUiBlock } from "../src/backend/agent/attention-registry";
import { developerInstructions } from "../src/backend/agent/developer-instructions";
import { BUILTIN_TOOL_CATALOG } from "../src/backend/agent/tool-catalog";
import { toolGuidance } from "../src/backend/agent/tool-guidance";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { RequestId } from "../src/backend/protocol";

const OUT = resolve(import.meta.dirname, "../.openbot-build/person-wait-e2e");
const AGENT = "agent-1";
const THREAD = "thread-1";
const TAB = "tab-1";
const WAIT_MS = 40;
const OWNER = { sender: { id: "owner", name: "Ada" }, privileged: true };

/** Records what Pokebots answers to the agent. The process never starts. */
class RecordingClient extends CodexAppServerClient {
  readonly answers = new Map<RequestId, string>();

  constructor(readonly userInputNote: boolean) {
    super("/nonexistent/codex");
  }

  override get running(): boolean {
    return true;
  }

  override respond(id: RequestId, result: unknown): void {
    assert(!this.answers.has(id), "a call got two answers");
    this.answers.set(id, JSON.stringify(result));
  }
}

const client = new RecordingClient(false);
const noteClient = new RecordingClient(true);
const snapshot: ConversationSnapshot = {
  agentId: AGENT,
  threadId: THREAD,
  activeTurnId: null,
  revision: 0,
  messages: [],
};
const tab: BrowserTab = {
  id: TAB,
  title: "Sign in with code 991177",
  url: "https://shop.example.test/login?code=991177",
  loading: false,
  ownerThreadId: THREAD,
  ownerAgentId: AGENT,
};
const events: AgentEvent[] = [];
const lateAnswers: string[] = [];
const registry = new AttentionRegistry({
  conversation: {
    agentForThread: (threadId) => (threadId === THREAD ? AGENT : undefined),
    publicThreadId: (_agentId, threadId) => threadId,
    ensureSnapshot: () => snapshot,
    emitConversation: () => {
      snapshot.revision += 1;
    },
  },
  browser: {
    listTabs: () => [tab, { ...tab, id: "tab-2" }],
    beginTakeover: () => Effect.void,
    endTakeover: () => {},
  },
  hostedSites: { prepareApproval: () => Effect.succeed(null), resolveApproval: () => Effect.void },
  routines: { markNeedsAttention: () => {}, markRunningForTurn: () => {} },
  emit: (event) => events.push(event),
  emitError: () => {},
  emitRuntimeSnapshot: () => {},
  lateAnswerTarget: () => ({}),
  sendLateAnswer: (_agentId, _target, text) => lateAnswers.push(text),
  routineTurn: (turnId) => turnId.startsWith("routine"),
  personWaitMs: WAIT_MS,
});

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Long after the limit: a call that still has no answer waits for the person. */
const afterLimit = () => sleep(WAIT_MS * 5);

async function answered(id: RequestId, from = client): Promise<string> {
  for (let waited = 0; waited < 3_000; waited += 10) {
    const answer = from.answers.get(id);
    if (answer !== undefined) return answer;
    await sleep(10);
  }
  throw new Error("The call still waits: the agent stands still.");
}

const prompt = (requestId: RequestId) =>
  registry.runtimeAttention().pendingPrompts.find((pending) => pending.requestId === requestId);
const takeovers = () => registry.runtimeAttention().pendingBrowserTakeovers;
const answerPrompt = (requestId: RequestId, answers: Record<string, string[]>) =>
  runCauseEffect(registry.respondToPrompt({ requestId, answers }, OWNER));
const takeLate = () => lateAnswers.splice(0);

let nextRequest = 1;

function askUser(turnId: string, isSecret = false): number {
  const id = nextRequest++;
  registry.surfaceDynamicPrompt(client, {
    id,
    method: "item/tool/call",
    params: {
      threadId: THREAD,
      turnId,
      callId: `call-${id}`,
      namespace: "openbot",
      tool: "ask_user",
      arguments: { questions: [{ id: "q1", header: "Plan", question: "Which plan?", isSecret }] },
    },
  });
  return id;
}

function requestUserInput(from: RecordingClient, turnId: string): number {
  const id = nextRequest++;
  registry.surfacePrompt(from, {
    id,
    method: "item/tool/requestUserInput",
    params: {
      threadId: THREAD,
      turnId,
      itemId: `item-${id}`,
      questions: [{ id: "q1", header: "Plan", question: "Which plan?", options: null }],
    },
  });
  return id;
}

function showBlock(turnId: string, spec: UiBlockSpec, more: Partial<SurfacedUiBlock> = {}): number {
  const id = nextRequest++;
  registry.surfaceUiBlock(
    client,
    { id, method: "item/tool/call", params: { threadId: THREAD, turnId } },
    { blockId: `block-${id}`, spec, ...more },
  );
  return id;
}

function takeOver(turnId: string, tool: "request_takeover" | "submit_secret" = "request_takeover") {
  const id = nextRequest++;
  let result: string | undefined;
  const call = runCauseEffect(
    registry.surfaceBrowserTakeover(client, {
      id,
      method: "item/tool/call",
      params: {
        threadId: THREAD,
        turnId,
        callId: `call-${id}`,
        namespace: "openbot_browser",
        tool,
        arguments: { tabId: TAB },
      },
    }),
  ).then((value) => {
    result = JSON.stringify(value);
  });
  return { call, result: () => result };
}

const confirmSpec = {
  type: "confirm",
  title: "Pay the invoice?",
  fields: [{ label: "Total", value: "$40" }],
  actions: [
    { id: "pay", label: "Pay", style: "primary" },
    { id: "keep", label: "Not now" },
  ],
} satisfies UiBlockSpec;
const draftSpec = {
  type: "confirm",
  title: "Send this to Ann?",
  preview: "Hi Ann, see you on Monday.",
  actions: [
    { id: "send", label: "Send", style: "primary" },
    { id: "edit_preview", label: "Edit" },
  ],
} satisfies UiBlockSpec;

const steps: Array<{ step: string; result: unknown }> = [];
async function step(name: string, run: () => Promise<unknown>): Promise<void> {
  try {
    steps.push({ step: name, result: (await run()) ?? "ok" });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    steps.push({ step: name, result: { failed: reason } });
    process.exitCode = 1;
  }
  registry.expireDetached(null, null);
  takeLate();
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

await step("the limit is five minutes", async () => {
  assert.equal(PERSON_WAIT_MS, 300_000);
});

await step("a question answers its call at the limit, stays open, and its late answer arrives once", async () => {
  const id = askUser("turn-1");
  const result = await answered(id);
  assert.match(result, /waiting/);
  assert.match(result, /Continue now/);
  assert.match(result, /no answer is not approval/);
  assert.equal(prompt(id)?.detached, true, "the card closed");
  assert.deepEqual(registry.waitsFor(AGENT), [], "the agent still shows as waiting");
  registry.clearForTurn(THREAD, "turn-1", true);
  assert.equal(prompt(id)?.detached, true, "the end of the turn closed the card");
  await answerPrompt(id, { q1: ["The small one"] });
  assert.deepEqual(lateAnswers, ["> Which plan?\n\nThe small one"]);
  await assert.rejects(answerPrompt(id, { q1: ["The big one"] }), "a second answer was taken");
  assert.equal(lateAnswers.length, 1);
  return { result, late: lateAnswers[0] };
});

await step("a skip rejects the step, not the task", async () => {
  const id = askUser("turn-2");
  await answerPrompt(id, {});
  const result = await answered(id);
  assert.match(result, /skipped/);
  assert.match(result, /do not do it another way/);
  assert.match(result, /Go on with the task by another approach/);
  assert.deepEqual(lateAnswers, []);
  return result;
});

await step(
  "a question of the provider's own tool detaches with a note, and never with an invented answer",
  async () => {
    const noted = requestUserInput(noteClient, "turn-3");
    const withNote = await answered(noted, noteClient);
    assert.deepEqual(JSON.parse(withNote).answers, {});
    assert.match(withNote, /Nobody answered yet/);
    assert.equal(prompt(noted)?.detached, true);
    await answerPrompt(noted, { q1: ["The small one"] });
    assert.deepEqual(takeLate(), ["> Which plan?\n\nThe small one"]);
    const plain = requestUserInput(client, "turn-3");
    assert.deepEqual(JSON.parse(await answered(plain)), { answers: {} });
    assert.equal(prompt(plain)?.detached, true);
    return withNote;
  },
);

await step("a secret question waits in its call", async () => {
  const id = askUser("turn-4", true);
  await afterLimit();
  assert.equal(client.answers.get(id), undefined, "the secret question detached");
  assert.equal(prompt(id)?.detached, undefined);
  registry.clearForTurn(THREAD, "turn-4", false);
});

await step("time never approves a confirm card; a late press does", async () => {
  const id = showBlock("turn-5", confirmSpec);
  const result = await answered(id);
  assert.match(result, /\\"approved\\":false/);
  assert.match(result, /Not approved/);
  assert.doesNotMatch(result, /actionId|answered\\"/);
  await afterLimit();
  assert.equal(prompt(id)?.detached, true, "the card closed");
  assert.deepEqual(lateAnswers, [], "time answered the card");
  registry.clearForTurn(THREAD, "turn-5", true);
  await answerPrompt(id, uiBlockAnswersFromResponse(confirmSpec, { actionId: "pay" }));
  assert.equal(lateAnswers.length, 1);
  assert.match(lateAnswers[0] ?? "", /Pay the invoice\?[\s\S]*\n\nPay$/);
  return { result, late: lateAnswers[0] };
});

await step("a late approval of an edited draft names the edited text", async () => {
  const id = showBlock("turn-6", draftSpec);
  await answered(id);
  const edited = "Hi Ann, see you on Tuesday.";
  await answerPrompt(id, {
    ...uiBlockAnswersFromResponse(draftSpec, { actionId: "send" }),
    [UI_CONFIRM_PREVIEW_ANSWER_ID]: [edited],
  });
  assert.equal(lateAnswers.length, 1);
  assert(lateAnswers[0]?.includes(edited), "the agent would send the old text");
  assert(!lateAnswers[0]?.includes("Monday"));
  return lateAnswers[0];
});

await step("a plan card and a tool approval wait for the person", async () => {
  const plan = showBlock("turn-7", confirmSpec, { holdsWork: true });
  const approval = nextRequest++;
  registry.surfaceApproval(
    client,
    {
      id: approval,
      method: "item/commandExecution/requestApproval",
      params: { threadId: THREAD, turnId: "turn-7", itemId: "item", command: "rm -r data" },
    },
    "command",
  );
  await afterLimit();
  assert.equal(client.answers.get(plan), undefined);
  assert.equal(client.answers.get(approval), undefined, "time answered a tool approval");
  assert.equal(registry.runtimeAttention().pendingApprovals.length, 1);
  registry.clearForTurn(THREAD, "turn-7", false);
});

await step("a routine run waits, so that it does not look finished", async () => {
  const id = askUser("routine-1");
  const takeover = takeOver("routine-1");
  await afterLimit();
  assert.equal(client.answers.get(id), undefined);
  assert.equal(takeover.result(), undefined);
  registry.clearForTurn(THREAD, "routine-1", false);
  await takeover.call;
});

await step("a takeover returns at the limit, and Done tells the agent once", async () => {
  const takeover = takeOver("turn-8");
  await Promise.race([takeover.call, sleep(3_000)]);
  const result = takeover.result() ?? "";
  assert.match(result, /waiting/, "the takeover still holds the agent");
  assert.match(result, /do all other work now/);
  assert.equal(registry.browserTakeoverBlocks(AGENT, THREAD, TAB), true, "the agent can touch the person's tab");
  assert.equal(registry.browserTakeoverBlocks(AGENT, THREAD, "tab-2"), false, "the agent cannot use another tab");
  registry.clearForTurn(THREAD, "turn-8", true);
  assert.equal(takeovers().length, 1, "the end of the turn closed the card");
  const again = takeOver("turn-9");
  await Promise.race([again.call, sleep(3_000)]);
  assert.match(again.result() ?? "", /waiting/);
  assert.equal(takeovers().length, 1, "a second card opened for the tab");
  const requestId = takeovers()[0]?.requestId;
  assert(requestId !== undefined);
  await runCauseEffect(registry.respondToBrowserTakeover({ requestId, decision: "complete" }));
  assert.deepEqual(lateAnswers, ["> shop.example.test\n\nI’m done"]);
  assert.equal(takeovers().length, 0);
  assert.equal(registry.browserTakeoverBlocks(AGENT, THREAD, TAB), false);
  return { result, late: lateAnswers[0] };
});

await step("a cancelled late takeover sends no message, and a Stop closes one", async () => {
  const takeover = takeOver("turn-10");
  await Promise.race([takeover.call, sleep(3_000)]);
  const requestId = takeovers()[0]?.requestId;
  assert(requestId !== undefined);
  await runCauseEffect(registry.respondToBrowserTakeover({ requestId, decision: "cancel" }));
  assert.deepEqual(lateAnswers, []);
  const stopped = takeOver("turn-11");
  await Promise.race([stopped.call, sleep(3_000)]);
  assert.equal(takeovers().length, 1);
  registry.clearForTurn(THREAD, "turn-11", false);
  assert.equal(takeovers().length, 0, "a Stop left the card open");
  assert.deepEqual(lateAnswers, []);
});

await step("the phone keeps a takeover that outlives its turn, and drops an approval", async () => {
  const at = { agentId: AGENT, threadId: THREAD, turnId: "turn-12" };
  const seen = [
    { type: "browser-takeover-requested", request: { ...at, requestId: 1, tabId: TAB } },
    { type: "prompt", ...at, requestId: 2, questions: [] },
  ] satisfies AgentEvent[];
  const waits = seen.reduce<ReturnType<typeof reduceThreadWaits>>(
    (current, event) => reduceThreadWaits(current, event, () => false),
    [],
  );
  const ended = reduceThreadWaits(
    [...waits, { ...at, requestId: 3, reason: "approval", task: false }],
    { type: "turn-completed", ...at, status: "completed" },
    () => false,
  );
  assert.deepEqual(
    ended.map((wait) => wait.reason),
    ["takeover", "question"],
  );
  const resolved = reduceThreadWaits(
    ended,
    { type: "browser-takeover-resolved", agentId: AGENT, requestId: 1 },
    () => false,
  );
  assert.deepEqual(
    resolved.map((wait) => wait.reason),
    ["question"],
  );
});

await step("the texts of the agent agree with each other", async () => {
  const agent: AgentSummary = {
    id: AGENT,
    name: "Tester",
    title: "",
    description: "",
    notifications: false,
    provider: "codex",
    model: "gpt-5.5",
    reasoningEffort: "medium",
    threadId: null,
    workspacePath: "/workspace",
    preview: "",
    updatedAt: null,
    avatarSeed: AGENT,
    avatarHue: null,
    avatarUrl: null,
  };
  for (const provider of ["claude", "codex"] as const) {
    const text = developerInstructions({ ...agent, provider }, "/shared", [], "/automation", DEFAULT_AGENT_DEFAULTS, {
      sideThread: false,
      passwordVault: true,
      storedMemoryCount: 0,
      sectionTeammates: null,
      homeSkills: [],
    });
    for (const rule of [
      "check files, memory, past chats, and saved logins",
      "a login neither saved nor open through Google, GitHub, or Apple",
      "An empty answer is never approval",
      "rejects that option, not the task",
      "what you assumed, and what needs the user",
      "A declined or unapproved send is final",
      "tells you to stop or cancel your work, in any words, stop at once",
      "Before a payment, read back the item, price, and total and get confirmation",
    ])
      assert(text.includes(rule), `${provider}: the instructions lost "${rule}"`);
  }
  const guidance = toolGuidance("openbot_browser", "request_takeover").join("\n");
  const order = ["an open tab or session", "a saved login", "Continue with Google", "request_takeover is last"].map(
    (part) => guidance.indexOf(part),
  );
  assert(!order.includes(-1), "the sign-in order is not complete");
  assert.deepEqual(
    order,
    order.toSorted((left, right) => left - right),
  );
  assert.match(guidance, /Approve only ordinary sign-in scopes/);
  // Each text about a CAPTCHA sends the agent to the snapshot's own next step first, not to the person.
  const texts = [
    ...BUILTIN_TOOL_CATALOG.map((entry) => JSON.stringify(entry)),
    ...BUILTIN_TOOL_CATALOG.flatMap((entry) => toolGuidance(entry.namespace, entry.tool)),
    developerInstructions(agent, "/shared", [], "/automation", DEFAULT_AGENT_DEFAULTS, {
      sideThread: false,
      passwordVault: true,
      storedMemoryCount: 0,
      sectionTeammates: null,
      homeSkills: [],
    }),
  ];
  for (const line of texts.flatMap((text) => text.split("\n")).filter((text) => text.includes("CAPTCHA")))
    for (const at of line.matchAll(/CAPTCHA/g))
      assert.match(line.slice(at.index, at.index + 60), /challenge\.next/, `a CAPTCHA rule skips challenge.next`);
});

const failed = steps.filter(({ result }) => typeof result === "object" && result !== null && "failed" in result);
await writeFile(resolve(OUT, "report.json"), `${JSON.stringify({ ok: failed.length === 0, steps }, null, 2)}\n`);
for (const { step: name, result } of failed) process.stderr.write(`FAIL ${name}: ${JSON.stringify(result)}\n`);
process.stdout.write(`person-wait-e2e: ${steps.length - failed.length} of ${steps.length} steps passed\n`);
