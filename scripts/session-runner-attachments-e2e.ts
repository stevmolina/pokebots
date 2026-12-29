// Checks safe attachment transport for a trusted (`owner-server`) runner, with the real home client
// (`RemoteSessionClient`) and the real runner (`SessionRunnerClient`) linked as the Team API links
// them: a call is JSON text to `handleCall`, an answer comes back on the `out` route. The provider is
// a fake that records what it was asked and reads the files it was pointed at.
//
// It checks: a trusted turn carries only the files its items name, outside the work folder, with the
// home path and the inlined bytes gone; an untrusted turn reads nothing and drops each file to the
// usual note; an old runner drops a carried file to the same note; a secret-named, log, oversize or
// tampered file, and a carried file outside a turn, are refused before the provider runs; the files
// of a session are removed when it closes.
// Run: `bun scripts/session-runner-attachments-e2e.ts`. Writes the report under `.openbot-build/`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { SessionRunnerServer } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import {
  SESSION_RUNNER_CALL_EVENT,
  type SessionRunnerCallEvent,
  type SessionRunnerOpened,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import { Effect } from "effect";
import type { AgentClient } from "../src/backend/agent-client";
import type { AppServerNotification, AppServerRequest, RequestId, ResponseDecoder } from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import { RemoteSessionClient } from "../src/backend/session-runner/remote-session-client";
import {
  encodeRunnerAttachment,
  managedRunnerInput,
  RUNNER_ATTACHMENT_FIELD,
} from "../src/backend/session-runner/runner-attachments";
import { SessionRunnerClient } from "../src/main/session-runner-client";
import { RUNNER_DROPPED_NOTE, sanitizeRunnerRequest } from "../src/main/session-runner-params";

const NAME = "session-runner-attachments-e2e";
const SERVER = "server-1";
const checks: string[] = [];
const pass = (name: string) => {
  checks.push(name);
  process.stdout.write(`ok - ${name}\n`);
};
const settle = (ms = 150) => new Promise<void>((done) => setTimeout(done, ms));
async function waitFor(label: string, read: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (read()) return;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await settle(25);
  }
}

const root = await mkdtemp(join(tmpdir(), "openbot-runner-attachments-"));
const homeDir = join(root, "home-files");
const workRoot = join(root, "work");
mkdirSync(homeDir, { recursive: true });
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);
const pngPath = join(homeDir, "photo.png");
const notePath = join(homeDir, "notes.txt");
writeFileSync(pngPath, png);
writeFileSync(notePath, "runner note\n");
writeFileSync(join(homeDir, "credentials.png"), png);
writeFileSync(join(homeDir, "debug.log"), "log line\n");
writeFileSync(join(homeDir, "big.png"), Buffer.concat([png, Buffer.alloc(300_000)]));

interface ProviderEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  diagnostic: [message: string];
  exit: [error: Error];
}

class FakeProvider extends EventEmitter<ProviderEvents> implements AgentClient {
  readonly provider: AgentClient["provider"] = "claude";
  running = false;
  readonly calls: Array<{ method: string; params: unknown }> = [];
  start(): void {
    this.running = true;
  }
  stop() {
    this.running = false;
    return Effect.void;
  }
  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    this.calls.push({ method, params });
    return providerSync(() => decoder({ thread: { id: "thread-1" } }));
  }
  notify(): void {}
  respond(_id: RequestId, _result: unknown): void {}
  respondError(_id: RequestId, _error: Parameters<AgentClient["respondError"]>[1]): void {}
}

const fake = new FakeProvider();
const wire: string[] = [];
const pending = new Map<string, (reply: { ok: boolean; value: unknown }) => void>();
let remote: RemoteSessionClient | null = null;
let callSeq = 0;

const runner = new SessionRunnerClient({
  acceptManagedAttachments: true,
  servers: (): SessionRunnerServer[] => [
    { serverId: SERVER, serverName: "Test host", enabled: true, supported: true, connected: true },
  ],
  disable: () => Effect.void,
  send: (_serverId, _path, body) =>
    Effect.sync(() => {
      if (!("messages" in body)) return;
      for (const message of body.messages) {
        if (message.kind === "reply" && message.callId) {
          pending.get(message.callId)?.({ ok: message.ok ?? false, value: JSON.parse(message.payload) });
          pending.delete(message.callId);
        } else if (message.kind === "notification" || message.kind === "request") {
          remote?.receive(message.kind, JSON.parse(message.payload));
        }
      }
    }),
  createClient: () => fake,
  providers: () => ["claude"],
  machineName: () => "Test Runner",
  runnerId: () => "runner-1",
  workRoot: () => workRoot,
});

function callRunner(
  operation: SessionRunnerCallEvent["operation"],
  payload: unknown,
): Promise<{ ok: boolean; value: unknown }> {
  const callId = `call-${++callSeq}`;
  const event: SessionRunnerCallEvent = {
    type: SESSION_RUNNER_CALL_EVENT,
    callId,
    sessionKey: "session-1",
    operation,
    payload: JSON.stringify(payload),
  };
  wire.push(event.payload);
  return new Promise((resolveReply) => {
    pending.set(callId, resolveReply);
    runner.handleCall(SERVER, event);
  });
}

function inputOf(params: unknown): DynamicRecord[] {
  if (!isDynamicRecord(params) || !Array.isArray(params.input)) return [];
  return params.input.filter(isDynamicRecord);
}

function openedOf(value: unknown): SessionRunnerOpened {
  assert.ok(isDynamicRecord(value) && typeof value.workFolder === "string");
  return {
    workFolder: value.workFolder,
    contextCompaction: null,
    compactsItself: false,
    provisionalAnswers: false,
    turnContext: false,
    userInputNote: false,
  };
}

let error: string | undefined;
try {
  runner.start();
  const openedReply = await callRunner("open", {
    provider: "claude",
    agentId: "agent-1",
    threadId: "thread-1",
    agentName: "Bot",
    title: "Attachments",
  });
  assert.equal(openedReply.ok, true, JSON.stringify(openedReply));
  const opened = openedOf(openedReply.value);
  let trusted = true;
  remote = new RemoteSessionClient({
    provider: "claude",
    runnerId: "runner-1",
    opened,
    canSendAttachments: () => trusted,
    transport: {
      call: async (operation, payload) => {
        const reply = await callRunner(operation, payload);
        if (!reply.ok) throw new Error(JSON.stringify(reply.value));
        return reply.value;
      },
      post: (operation, payload) => {
        const event: SessionRunnerCallEvent = {
          type: SESSION_RUNNER_CALL_EVENT,
          callId: `post-${++callSeq}`,
          sessionKey: "session-1",
          operation,
          payload: JSON.stringify(payload),
        };
        runner.handleCall(SERVER, event);
      },
    },
  });

  // ---- trusted: only the files that this turn names, outside the work folder ----
  const beforeWire = wire.length;
  await Effect.runPromise(
    remote.request(
      "turn/start",
      {
        threadId: "thread-1",
        input: [
          { type: "text", text: `Look at ${pngPath}` },
          managedRunnerInput({
            kind: "image",
            name: "photo.png",
            path: pngPath,
            sha256: createHash("sha256").update(png).digest("hex"),
          }),
          managedRunnerInput({
            kind: "file",
            name: "notes.txt",
            path: notePath,
            sha256: createHash("sha256").update(readFileSync(notePath)).digest("hex"),
          }),
        ],
      },
      (value: unknown) => value,
    ),
  );
  const turn = fake.calls.at(-1);
  assert.ok(turn);
  assert.equal(turn.method, "turn/start");
  const sent = JSON.stringify(turn.params);
  assert.ok(!sent.includes(homeDir), `The home path reached the runner: ${sent}`);
  assert.ok(!sent.includes(RUNNER_ATTACHMENT_FIELD), "The inlined bytes reached the provider.");
  const input = inputOf(turn.params);
  const imagePath = String(input[1]?.path);
  const noteLocal = String(input[2]?.path);
  assert.ok(!imagePath.startsWith(opened.workFolder));
  assert.ok(!wire.slice(beforeWire).join("").includes(homeDir));
  assert.equal(input[0]?.text, `Look at ${imagePath}`);
  assert.deepEqual(readFileSync(imagePath), png);
  assert.equal(readFileSync(noteLocal, "utf8"), "runner note\n");
  assert.ok(wire.slice(beforeWire).join("").includes(png.toString("base64")), "The bytes did not cross the wire.");
  pass("a trusted turn carries the named image and file into a private folder, with no home path");

  // ---- untrusted: nothing is read and the runner drops each file to the note ----
  trusted = false;
  const wireBeforePlain = wire.length;
  const callsBeforePlain = fake.calls.length;
  await Effect.runPromise(
    remote.request(
      "turn/start",
      { threadId: "thread-1", input: [{ type: "localImage", path: pngPath }] },
      (value: unknown) => value,
    ),
  );
  assert.equal(fake.calls.length, callsBeforePlain + 1);
  const plainCall = fake.calls.at(-1);
  assert.ok(plainCall);
  assert.deepEqual(inputOf(plainCall.params), [{ type: "text", text: RUNNER_DROPPED_NOTE }]);
  assert.ok(!wire.slice(wireBeforePlain).join("").includes(png.toString("base64")), "An untrusted turn carried bytes.");
  pass("an untrusted turn carries no bytes and drops the file to the usual note");

  // ---- an old runner drops a carried file to the same note ----
  const inlined = {
    threadId: "thread-1",
    input: [{ type: "localImage", path: pngPath, [RUNNER_ATTACHMENT_FIELD]: encodeRunnerAttachment("photo.png", png) }],
  };
  const oldView = sanitizeRunnerRequest("turn/start", inlined, opened.workFolder);
  assert.deepEqual(inputOf(oldView), [{ type: "text", text: RUNNER_DROPPED_NOTE }]);
  pass("a runner that writes no carried file drops it to the usual note, as an old runner does");

  // ---- refusals on the home: secret-named, log and oversize files never cross ----
  trusted = true;
  for (const [label, path] of [
    ["a secret-named file", join(homeDir, "credentials.png")],
    ["an unmanaged file", pngPath],
    ["a log file", join(homeDir, "debug.log")],
    ["an oversize file", join(homeDir, "big.png")],
  ] as const) {
    const wireCount = wire.length;
    const callCount = fake.calls.length;
    const failure = await Effect.runPromise(
      remote
        .request(
          "turn/start",
          { threadId: "thread-1", input: [{ type: "localImage", path }] },
          (value: unknown) => value,
        )
        .pipe(Effect.flip),
    );
    assert.ok(failure.cause);
    assert.equal(wire.length, wireCount, `${label} crossed the wire.`);
    assert.equal(fake.calls.length, callCount, `${label} reached the provider.`);
    pass(`${label} is refused on the home and nothing is sent`);
  }

  // ---- refusals on the runner: tampered bytes and a carried file outside a turn ----
  const good = encodeRunnerAttachment("notes.txt", Buffer.from("runner note\n"));
  const tampered = { ...good, sha256: "0".repeat(64) };
  const callCount = fake.calls.length;
  const badTurn = await callRunner("request", {
    method: "turn/start",
    params: {
      threadId: "thread-1",
      input: [{ type: "mention", name: "notes.txt", path: notePath, [RUNNER_ATTACHMENT_FIELD]: tampered }],
    },
  });
  assert.equal(badTurn.ok, false);
  assert.ok(isDynamicRecord(badTurn.value));
  assert.equal(badTurn.value.kind, "refused");
  const badMethod = await callRunner("request", {
    method: "thread/read",
    params: {
      threadId: "thread-1",
      input: [{ type: "mention", name: "notes.txt", path: notePath, [RUNNER_ATTACHMENT_FIELD]: good }],
    },
  });
  assert.equal(badMethod.ok, false);
  assert.ok(isDynamicRecord(badMethod.value));
  assert.equal(badMethod.value.kind, "refused");
  assert.equal(fake.calls.length, callCount, "A refused request reached the provider.");
  pass("tampered bytes and a carried file outside a turn are refused on the runner");

  // ---- close removes the files that the session carried in ----
  assert.ok(existsSync(imagePath));
  await Effect.runPromise(remote.stop());
  await waitFor("the carried files to be removed", () => !existsSync(imagePath) && !existsSync(noteLocal));
  pass("closing the session removes the files that its turns carried in");
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
} finally {
  await runner.dispose().catch(() => undefined);
  const out = resolve(import.meta.dirname, "../.openbot-build", NAME);
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, "report.json"),
    `${JSON.stringify({ passed: error === undefined, checks, ...(error ? { error } : {}) }, null, 2)}\n`,
  );
  await rm(root, { recursive: true, force: true });
  process.stdout.write(
    `${error === undefined ? "PASS" : "FAIL"} ${checks.length} checks ${join(out, "report.json")}\n`,
  );
  if (error) process.stdout.write(`${error}\n`);
  process.exitCode = error === undefined ? 0 : 1;
  setTimeout(() => process.exit(process.exitCode ?? 1), 200).unref();
}
