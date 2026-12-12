// Runs real turns of the real `codex app-server` through the Run on path: the home's ProviderRuntime ->
// SessionRunnerHost -> SessionRunnerClient (the runner) -> `codex app-server`. The runner's client is
// wrapped to count the handshake. It checks: no request comes before `initialize`, `initialize` and
// `initialized` run exactly once, the first turn answers, and a second turn on the same session does not
// initialize again. Needs a Codex login in ~/.codex (a copy with no refresh token is used; the login is
// never printed or changed). Costs two tiny turns.
// Run it with `bun scripts/session-runner-codex-real-turn-e2e.ts [--model=<id>]`.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { join } from "node:path";
import { homedir } from "node:os";

// Before the support module points HOME at a temporary folder.
const REAL_HOME = homedir();
const codexPath = execFileSync("which", ["codex"], { encoding: "utf8" }).trim();
process.env.CODEX_HOME = join(REAL_HOME, ".codex");
const { makeCodexHome } = await import("./codex-agent-harness");
const loginHome = await makeCodexHome(join(REAL_HOME, `.codex-run-on-real-turn-${process.pid}`));
const { rm } = await import("node:fs/promises");

const {
  createAgent,
  createHome,
  finish,
  installStandIn,
  MEMBER,
  pass,
  root,
  runCauseEffect,
  waitFor,
} = await import("./session-runner-e2e-support");
const { visibleDynamicTools } = await import("../src/backend/agent/tool-catalog");
const { CodexAppServerClient } = await import("../src/backend/app-server-client");

const argument = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(`--${name}=`.length);
const RUNNER = "runner-codex-0001";
// The host redacts each call it sends to a runner (`SessionRunnerHost.#event`). That turns the `isSecret`
// property of the `ask_user` tool schema into the string "[redacted]", and Codex refuses `thread/start`
// ("expected struct JsonSchema"). `--restore-tools` puts the tool list back on the runner side, to check
// the rest of the path. Without it this check shows the failure.
const restoreTools = process.argv.includes("--restore-tools");
const seen = { initialize: 0, initialized: 0, order: [] as string[], turnErrors: [] as string[] };
// A Codex login with no usage left cannot finish a turn. Its turn still goes through the handshake and
// reaches the model, and Codex answers with its usage-limit error. `--allow-usage-limit` accepts that.
const allowUsageLimit = process.argv.includes("--allow-usage-limit");

function counted(real: InstanceType<typeof CodexAppServerClient>) {
  const request = real.request.bind(real);
  const notify = real.notify.bind(real);
  real.on("notification", (n: { method: string; params?: unknown }) => {
    if (n.method !== "turn/completed") return;
    const turn = (n.params as { turn?: { status?: string; error?: { message?: string } } } | undefined)?.turn;
    if (turn?.status === "failed") seen.turnErrors.push(turn.error?.message ?? "failed");
  });
  real.request = ((method: string, params: unknown, decoder: never, timeoutMs?: number) => {
    seen.order.push(method);
    if (method === "initialize") seen.initialize += 1;
    if (restoreTools && method === "thread/start" && typeof params === "object" && params !== null)
      (params as { dynamicTools?: unknown }).dynamicTools = visibleDynamicTools("codex");
    return request(method, params, decoder, timeoutMs);
  }) as typeof real.request;
  real.notify = ((method: string, params?: unknown) => {
    seen.order.push(`notify:${method}`);
    if (method === "initialized") seen.initialized += 1;
    return notify(method, params as never);
  }) as typeof real.notify;
  return real;
}

await installStandIn();
const h = await createHome({ extraProviders: ["codex"] });
let error: string | undefined;
try {
  const runner = h.addRunner({
    runnerId: RUNNER,
    machineName: "Test Desktop",
    providers: ["codex"],
    makeClient: () => counted(new CodexAppServerClient(codexPath, 120_000, { CODEX_HOME: loginHome })) as never,
  });
  const agent = await createAgent(h, "Codex Run On Bot");
  const { defaultProviderModel } = await import("@pokebots/contracts/ipc");
  await runCauseEffect(
    h.store.updateAgent({
      agentId: agent.id,
      provider: "codex",
      model: argument("model") ?? defaultProviderModel("codex"),
    }),
  );
  await waitFor("the runner to be online", () =>
    h.host.machines(MEMBER, agent.id).some((m) => m.id === runner.runnerId && m.online),
  );
  const first = await runCauseEffect(
    h.service.startTask({
      agentId: agent.id,
      text: "Reply with the single word ok and nothing else.",
      runOn: runner.runnerId,
    }),
  );
  const answer = (id: string) =>
    h.service.readTask(agent.id, id).messages.find((m) => m.role !== "user" && /^\W*ok\W*$/iu.test(m.text.trim()));
  const usageLimited = () => seen.turnErrors.find((message) => /usage limit/iu.test(message));
  await waitFor("the first answer", () => answer(first.id) ?? (allowUsageLimit ? usageLimited() : null), 60_000).catch(() => {
    throw new Error(`No answer. Queue: ${JSON.stringify(h.service.listQueue(agent.id).deliveries.map((d) => [d.status, d.error]))} Task: ${JSON.stringify(h.service.readTask(agent.id, first.id).messages.map((m) => [m.role, m.text.slice(0, 200)]))}`);
  });
  if (!answer(first.id) && usageLimited()) {
    assert.deepEqual(seen.order, ["initialize", "notify:initialized", "thread/start", "turn/start"]);
    assert.equal(seen.initialize, 1);
    assert.equal(seen.initialized, 1);
    pass(`real Codex took the handshake once and started the turn; the model refused it: ${usageLimited()?.slice(0, 60)}`);
    // A second message on the same session: Codex may refuse it too, but it must not be initialized again.
    await runCauseEffect(h.service.sendMessage({ agentId: agent.id, text: "Reply ok again.", taskId: first.id }));
    await waitFor("a second turn", () => seen.order.filter((m) => m === "turn/start").length >= 2, 20_000).catch(
      () => undefined,
    );
    const turns = seen.order.filter((m) => m === "turn/start").length;
    assert.equal(seen.initialize, 1, "A second turn must not initialize again.");
    assert.equal(seen.initialized, 1);
    pass(`a second message on the same session: ${turns} turn/start in all, initialize count still ${seen.initialize}`);
    throw new Error("__done__");
  }
  assert.ok(answer(first.id), `First turn failed: ${JSON.stringify(h.service.readTask(agent.id, first.id))}`);
  // The answer can show before the turn ends; a message sent now would steer it. Wait for the turn to end.
  await waitFor("the first turn to end", () =>
    h.service
      .listQueue(agent.id)
      .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
  90_000,
  );
  const firstRequest = seen.order.findIndex((m) => m !== "initialize" && m !== "notify:initialized");
  assert.equal(seen.order[0], "initialize", `First request was ${seen.order[0]}, not initialize.`);
  assert.equal(seen.order[1], "notify:initialized");
  assert.ok(firstRequest === 2);
  assert.equal(seen.initialize, 1, "initialize must run once.");
  assert.equal(seen.initialized, 1, "initialized must be sent once.");
  pass(`first real Codex turn answered; handshake once (${seen.order.slice(0, 4).join(" > ")})`);

  const second = await h.send(agent.id, "Reply with the single word ok again.", first.id);
  assert.equal(second.status, "completed", second.error ?? "The second turn did not complete.");
  assert.equal(seen.initialize, 1, "A second turn must not initialize again.");
  assert.equal(seen.initialized, 1);
  pass(`second turn on the same session completed; initialize count still ${seen.initialize}`);
} catch (caught) {
  if (!(caught instanceof Error && caught.message === "__done__"))
    error = caught instanceof Error ? (caught.stack ?? caught.message) : String(caught);
  process.stdout.write(`order: ${seen.order.join(" > ")}\n`);
} finally {
  await h.close().catch(() => {});
  await rm(loginHome, { recursive: true, force: true });
  await finish("session-runner-codex-real-turn-e2e", error ? { passed: false, error } : { passed: true });
}
void root;
