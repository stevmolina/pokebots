// Checks that a session on a runner gets the provider handshake exactly once before its first request.
// Codex answers "Not initialized" to each request that comes before `initialize`. The runner reports a
// session open as soon as its process starts, so the home sends the handshake over the runner itself.
// The runner here wraps its provider client as a fake app-server: it refuses each request before
// `initialize` and counts `initialize` requests and `initialized` notifications.
// It checks: the first turn works and the handshake runs once (also over a second turn); a handshake
// that fails ends the open with its error, keeps no open session, and a later turn opens a new one.
// Run it with `bun scripts/session-runner-codex-initialize-e2e.ts`. It writes
// .openbot-build/session-runner-codex-initialize-e2e/report.json.
import assert from "node:assert/strict";
import { Effect } from "effect";
import { type AgentClient, ProviderSessionBusyError } from "../src/backend/agent-client";
import { providerFailure } from "../src/backend/provider-client-effects";
import {
  createAgent,
  createHome,
  failureOf,
  finish,
  installStandIn,
  MEMBER,
  pass,
  runCauseEffect,
  waitFor,
} from "./session-runner-e2e-support";

const NAME = "session-runner-codex-initialize-e2e";
const RUNNER = "runner-init-0001";

const seen: { initialize: number; initialized: number; beforeInitialize: string[] } = {
  initialize: 0,
  initialized: 0,
  beforeInitialize: [],
};
const behavior = { failInitialize: false, abandon: false, busy: false };
let refusedStarts = 0;
let schemaSeen = false;

/** An app-server that, like Codex, refuses each request before `initialize`. */
function fakeAppServer(real: AgentClient): AgentClient {
  let initialized = false;
  // A stopped provider can stay alive after it reports the turn as failed. Only a new
  // client can accept the next start. The host still owns the thread and the delivery.
  let abandoned = false;
  Object.assign(real, {
    replaceForNextTurn: () => Effect.succeed(abandoned),
  });
  const request = real.request.bind(real);
  const notify = real.notify.bind(real);
  real.request = (method, params, decoder, timeoutMs) => {
    if (
      method === "thread/start" &&
      typeof params === "object" &&
      params !== null &&
      "dynamicTools" in params &&
      "testSchema" in params
    ) {
      const text = JSON.stringify(params);
      assert.ok(text.includes('"isSecret":{"type":"boolean"'));
      assert.ok(!text.includes("sample-password-123"));
      assert.ok(text.includes("[redacted]"));
      schemaSeen = true;
      return Effect.succeed(decoder({}));
    }
    if (method === "initialize") {
      seen.initialize += 1;
      if (behavior.failInitialize) return Effect.fail(providerFailure(new Error("initialize timed out")));
      initialized = true;
    } else if (!initialized) {
      seen.beforeInitialize.push(method);
      return Effect.fail(providerFailure(new Error("Not initialized")));
    }
    if (method === "turn/start" && behavior.busy) {
      behavior.busy = false;
      return Effect.fail(providerFailure(new ProviderSessionBusyError("Codex")));
    }
    if (method === "turn/start" && (abandoned || behavior.abandon)) {
      behavior.abandon = false;
      abandoned = true;
      refusedStarts += 1;
      return Effect.fail(providerFailure(new ProviderSessionBusyError("Codex")));
    }
    return request(method, params, decoder, timeoutMs);
  };
  real.notify = (method, params) => {
    if (method === "initialized") seen.initialized += 1;
    notify(method, params);
  };
  return real;
}

await installStandIn();
const h = await createHome();
let error: string | undefined;
try {
  const runner = h.addRunner({ runnerId: RUNNER, machineName: "Test Desktop", wrapClient: fakeAppServer });
  const agent = await createAgent(h, "Init Bot");
  await waitFor("the runner to be online", () =>
    h.host.machines(MEMBER, agent.id).some((m) => m.id === runner.runnerId && m.online),
  );

  // ---- the handshake runs once, and the first turn works ----
  const first = await runCauseEffect(
    h.service.startTask({ agentId: agent.id, text: "[turn:i1] First turn.", runOn: runner.runnerId }),
  );
  await waitFor("the first answer", () =>
    h.service.readTask(agent.id, first.id).messages.find((message) => message.text === "Done: i1"),
  );
  assert.deepEqual(seen.beforeInitialize, [], `Requests came before initialize: ${seen.beforeInitialize.join(", ")}`);
  assert.equal(seen.initialize, 1, "initialize must run once.");
  assert.equal(seen.initialized, 1, "initialized must be sent once.");
  pass("the first turn on a runner succeeds and the handshake runs once");

  const second = await h.send(agent.id, "[turn:i2] Again.", first.id);
  assert.equal(second.status, "completed", second.error ?? "The second turn did not complete.");
  assert.equal(seen.initialize, 1, "A second turn must not initialize again.");
  assert.equal(seen.initialized, 1);
  pass("a second turn on the open session does not initialize again");

  // After a refused start, the next turn must resume the existing thread on a fresh provider.
  const clientsBefore = runner.created.count;
  const current = h.host.client(runner.runnerId, first.threadId ?? "");
  assert.ok(current);
  behavior.busy = true;
  await failureOf(current.request("turn/start", {}, (value) => value));
  assert.equal(behavior.busy, false);
  assert.ok(current.running);
  assert.equal(runner.created.count, clientsBefore);
  pass("a busy provider that cannot be replaced keeps its session");

  behavior.abandon = true;
  const resumed = await h.send(agent.id, "[turn:resume] Resume the chat.", first.id);
  assert.equal(resumed.status, "completed", resumed.error ?? "The chat stayed stuck after a stalled turn.");
  assert.equal(refusedStarts, 1);
  assert.equal(runner.created.count, clientsBefore + 1);
  const messages = h.service.readTask(agent.id, first.id).messages;
  assert.equal(messages.filter((message) => message.text === "Done: resume").length, 1);
  assert.ok(messages.some((message) => message.text === "Done: i1"));
  pass("a refused start resumes once on a fresh provider and keeps the earlier messages");

  const remote = h.host.client(runner.runnerId, first.threadId ?? "");
  assert.ok(remote);
  await runCauseEffect(
    remote.request(
      "thread/start",
      {
        testSchema: true,
        dynamicTools: [
          {
            name: "openbot",
            type: "namespace",
            tools: [
              {
                name: "ask_user",
                type: "function",
                inputSchema: {
                  type: "object",
                  properties: {
                    questions: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          isSecret: { type: "boolean", description: "password=sample-password-123" },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
        password: "sample-password-123",
      },
      (result) => result,
    ),
  );
  assert.ok(schemaSeen, "The runner received the redacted schema.");
  pass("the schema stays valid and its description and request secrets are redacted");

  // ---- a handshake that fails ends the open ----
  behavior.failInitialize = true;
  const before = seen.initialize;
  const failed = await runCauseEffect(
    h.service.startTask({ agentId: agent.id, text: "[turn:i3] Never runs.", runOn: runner.runnerId }),
  );
  const failedText = await waitFor(
    "the failed delivery text",
    () => {
      const messages = h.service.readTask(agent.id, failed.id).messages;
      return messages.some((message) => message.text === "Done: i3") ? "answered" : null;
    },
    3000,
  ).catch(() => "no answer");
  assert.equal(failedText, "no answer", "A session whose handshake failed must not answer.");
  assert.ok(seen.initialize > before, "The handshake was tried.");
  const stillOpen = h.host.client(runner.runnerId, failed.threadId ?? "");
  assert.ok(!stillOpen?.running, "No open session may stay after a failed handshake.");
  pass("a failed handshake does not report the session ready and leaves no open session");

  // ---- a later turn opens a new session and initializes ----
  behavior.failInitialize = false;
  const retry = await runCauseEffect(
    h.service.startTask({ agentId: agent.id, text: "[turn:i4] After.", runOn: runner.runnerId }),
  );
  await waitFor("the answer after the failure", () =>
    h.service.readTask(agent.id, retry.id).messages.find((message) => message.text === "Done: i4"),
  );
  pass("a later session on the same runner opens and initializes normally");
} catch (caught) {
  error = caught instanceof Error ? (caught.stack ?? caught.message) : String(caught);
} finally {
  await h.close().catch(() => {});
  await finish(NAME, error ? { passed: false, error } : { passed: true });
}
