// Checks "Run on" step 3: one computer, two joined servers, and no mixing between them. One real
// `SessionRunnerClient` serves two servers (S1 on, S2 off), and each server has its own real
// `SessionRunnerHost`. The switch of each server is the real `RemoteServerStore` (`sharesSessions`,
// `setSessionSharing`), kept in a file. The Team API between them is a direct link per server.
//
// It checks: only the server with the switch on gets `available: true`; a call from the other server is
// refused with kind "refused" and starts no provider client; work folders sit under the server id; a
// runner that told only host 1 is unknown on host 2; turning S2 on and S1 off moves the availability;
// Stop on S1 ends S1 sessions only; the switch is stored per server id and is off for a new server.
// `bun run test:session-runner-isolation`. Writes .openbot-build/session-runner-isolation-e2e/report.json.
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  SESSION_RUNNER_CALL_EVENT,
  SESSION_RUNNER_ROUTES,
  type SessionRunnerCallEvent,
  type SessionRunnerOutMessage,
} from "@pokebots/contracts/team-protocol/session-runner-v1";
import { Effect } from "effect";
import { RemoteServerStore } from "../src/main/remote-server-store";
import type { StoredRemoteServer } from "../src/main/remote-server-stored-shape";
import {
  ClientClass,
  failureOf,
  finish,
  HostClass,
  installStandIn,
  MEMBER,
  newClaudeClient,
  pass,
  root,
  runCauseEffect,
  serverRunnerId,
  sessionWorkFolder,
  settle,
  sourceText,
  startLog,
  waitFor,
} from "./session-runner-e2e-support";

const NAME = "session-runner-isolation-e2e";
const S1 = "server-one";
const S2 = "server-two";
const S3 = "server-three";
const RUNNER = "runner-iso-0001";
/** The ids that each server knows the runner by. */
const ID1 = serverRunnerId(RUNNER, S1);
const ID2 = serverRunnerId(RUNNER, S2);
const AGENT = "agent-iso";
const workRoot = join(root, "work");
const cipher = { encrypt: (value: string) => Buffer.from(value), decrypt: (value: Buffer) => value.toString() };

const storedServer = (id: string): StoredRemoteServer => ({
  id,
  name: `Server ${id}`,
  apiUrl: `https://${id}.example.test`,
  fingerprint: `fingerprint-${id}`,
  username: "member",
  encryptedToken: Buffer.from("token").toString("base64"),
  remoteDesktopAvailable: false,
  role: "member",
});

await installStandIn();
const storePath = join(root, "remote-servers.json");
const store = new RemoteServerStore({ path: storePath, cipher });
await runCauseEffect(store.load());
await runCauseEffect(store.adopt(storedServer(S1)));
await runCauseEffect(store.adopt(storedServer(S2)));

// A host per server, and the link from each host to the one client.
const hosts = { [S1]: new HostClass(), [S2]: new HostClass() };
const states: Record<string, Array<{ available: boolean }>> = { [S1]: [], [S2]: [] };
const outs: Record<string, SessionRunnerOutMessage[]> = { [S1]: [], [S2]: [] };
const created = { count: 0 };
const lastAvailable = (serverId: string) => states[serverId]?.at(-1)?.available;
const sessionOf = (serverId: string) => `session-of-${serverId}`;

const client = new ClientClass({
  servers: () =>
    [S1, S2].map((serverId) => ({
      serverId,
      serverName: `Server ${serverId}`,
      enabled: store.sharesSessions(serverId),
      supported: true,
      connected: true,
    })),
  disable: (serverId) => store.setSessionSharing(serverId, false),
  send: (serverId, path, body) =>
    Effect.sync(() => {
      const host = serverId === S1 ? hosts[S1] : hosts[S2];
      if (path === SESSION_RUNNER_ROUTES.state && "available" in body) {
        states[serverId]?.push(body);
        host.setState(MEMBER, sessionOf(serverId), body);
      } else if (path === SESSION_RUNNER_ROUTES.out && "messages" in body) {
        outs[serverId]?.push(...body.messages);
        host.receive(MEMBER, sessionOf(serverId), body.messages);
      }
      return {};
    }),
  createClient: () => {
    created.count += 1;
    return newClaudeClient();
  },
  providers: () => ["claude"],
  machineName: () => "Shared Desktop",
  runnerId: () => RUNNER,
  workRoot: () => workRoot,
});
for (const serverId of [S1, S2] as const)
  hosts[serverId].attach({
    send: (sessionId, event) => {
      if (sessionId !== sessionOf(serverId)) return false;
      setImmediate(() => client.handleCall(serverId, event));
      return true;
    },
    agentsOnlyFor: (memberId) => (memberId === MEMBER ? [AGENT] : []),
  });

const openEvent = (callId: string, session: string): SessionRunnerCallEvent => ({
  type: SESSION_RUNNER_CALL_EVENT,
  callId,
  sessionKey: `key-${callId}`,
  operation: "open",
  payload: JSON.stringify({ provider: "claude", agentId: AGENT, threadId: session, agentName: "Iso", title: "Iso" }),
});
const openInput = (session: string) => ({
  session,
  agentId: AGENT,
  agentName: "Iso Bot",
  threadId: session,
  title: "Iso Bot",
  provider: "claude" as const,
});

let error: string | undefined;
try {
  // ---- S1 on, S2 off ----
  assert.equal(store.sharesSessions(S1), false, "A new server starts with the switch off.");
  assert.equal(store.sharesSessions(S2), false);
  client.start();
  await settle(100);
  assert.equal(states[S1]?.length, 0, "Nothing is announced while every switch is off.");
  await runCauseEffect(store.setSessionSharing(S1, true));
  client.reconcile();
  await waitFor("host 1 to see the runner", () => hosts[S1].refusal(ID1, AGENT) === null);
  assert.deepEqual(
    states[S1]?.map((state) => state.available),
    [true],
  );
  assert.deepEqual(states[S2], [], "Server 2 got no state at all.");
  pass("only the server with the switch on gets an available state");

  assert.deepEqual(
    hosts[S1].machines(MEMBER, AGENT).map((machine) => [machine.kind, machine.online]),
    [
      ["home", true],
      ["computer", true],
    ],
  );
  assert.deepEqual(
    hosts[S2].machines(MEMBER, AGENT).map((machine) => machine.kind),
    ["home"],
    "Host 2 lists only its home.",
  );
  assert.equal(hosts[S2].ownerOf(ID2), null);
  // The id that server 1 knows is not the id of this computer on server 2.
  assert.notEqual(ID1, ID2);
  assert.equal(hosts[S2].refusal(ID1, AGENT), sourceText("error.agent.runnerUnknown"));
  assert.equal(hosts[S2].refusal(ID2, AGENT), sourceText("error.agent.runnerUnknown"));
  assert.ok((await failureOf(hosts[S2].open(ID2, openInput("t-x")))).includes(sourceText("error.agent.runnerUnknown")));
  assert.equal(
    hosts[S2].receive(MEMBER, sessionOf(S1), []),
    false,
    "Host 2 takes no message of the session of host 1.",
  );
  pass("a runner that told only host 1 is unknown on host 2: machines() shows only the home, refusal is runnerUnknown");

  // ---- a call from the server whose switch is off ----
  for (const [index, operation] of (["open", "request", "work-push", "work-fetch"] as const).entries()) {
    const event = { ...openEvent(`off-${index}`, "thread-off"), operation };
    client.handleCall(S2, event);
    const reply = await waitFor(`the refusal of ${operation}`, () =>
      outs[S2]?.find((message) => message.callId === event.callId),
    );
    assert.equal(reply.kind, "reply");
    assert.equal(reply.ok, false);
    assert.equal(JSON.parse(reply.payload).kind, "refused", `${operation} from S2 is refused`);
  }
  await settle();
  assert.equal(created.count, 0, "No provider client was made for the refused calls.");
  assert.deepEqual(startLog(), [], "No provider process started.");
  assert.deepEqual(client.sessions(), []);
  pass("a call from the server whose switch is off is refused with kind 'refused' and starts nothing");

  // ---- sessions on S1 only, and folders under the server id ----
  const c1 = await Effect.runPromise(hosts[S1].open(ID1, openInput("same-thread")));
  assert.equal(created.count, 1);
  assert.equal(c1.workFolder, sessionWorkFolder(workRoot, S1, AGENT, "same-thread"));
  assert.ok(c1.workFolder.startsWith(join(workRoot, S1)));
  assert.deepEqual(
    client.sessions().map((session) => session.serverId),
    [S1],
  );
  pass("a session of S1 starts, with a work folder under S1");

  // ---- S2 on as well ----
  await runCauseEffect(store.setSessionSharing(S2, true));
  client.reconcile();
  await waitFor("host 2 to see the runner", () => hosts[S2].refusal(ID2, AGENT) === null);
  const c2 = await Effect.runPromise(hosts[S2].open(ID2, openInput("same-thread")));
  assert.equal(c2.workFolder, sessionWorkFolder(workRoot, S2, AGENT, "same-thread"));
  assert.notEqual(c2.workFolder, c1.workFolder, "The same session name gets a folder per server.");
  assert.ok(c2.workFolder.startsWith(join(workRoot, S2)) && !c2.workFolder.startsWith(join(workRoot, S1)));
  assert.deepEqual(
    client
      .sessions()
      .map((session) => session.serverId)
      .sort(),
    [S1, S2],
  );
  pass("with both switches on, each server gets its own session and its own work folder");

  // ---- Stop on S1 ----
  await runCauseEffect(client.stop(S1));
  assert.equal(store.sharesSessions(S1), false, "Stop turns the switch of S1 off.");
  assert.equal(store.sharesSessions(S2), true, "Stop leaves the switch of S2.");
  assert.deepEqual(
    client.sessions().map((session) => session.serverId),
    [S2],
  );
  await waitFor("the S1 session to be lost on host 1", () => !c1.running);
  assert.equal(c2.running, true, "The S2 session still runs.");
  await waitFor("host 1 to see the runner gone", () => hosts[S1].refusal(ID1, AGENT) !== null);
  assert.equal(hosts[S2].refusal(ID2, AGENT), null, "Host 2 still sees the runner.");
  assert.equal(lastAvailable(S1), false);
  assert.equal(lastAvailable(S2), true);
  client.handleCall(S1, openEvent("after-stop", "again"));
  const refused = await waitFor("the refusal after Stop", () =>
    outs[S1]?.find((message) => message.callId === "after-stop"),
  );
  assert.equal(JSON.parse(refused.payload).kind, "refused");
  const again = await failureOf(hosts[S1].open(ID1, openInput("again")));
  assert.ok(again.length > 0);
  assert.deepEqual(
    client.sessions().map((session) => session.serverId),
    [S2],
  );
  pass("Stop on S1 ends the S1 sessions only and refuses later S1 calls; the S2 session keeps running");

  // ---- S2 off, S1 on: the availability moves ----
  await runCauseEffect(store.setSessionSharing(S1, true));
  client.resume(S1);
  await runCauseEffect(store.setSessionSharing(S2, false));
  client.reconcile();
  await waitFor("host 1 to see the runner again", () => hosts[S1].refusal(ID1, AGENT) === null);
  await waitFor("host 2 to see the runner gone", () => hosts[S2].refusal(ID2, AGENT) !== null);
  await waitFor("the S2 session to end", () => !c2.running);
  assert.deepEqual(client.sessions(), []);
  assert.equal(lastAvailable(S1), true);
  assert.equal(lastAvailable(S2), false);
  assert.deepEqual(
    hosts[S2].machines(MEMBER, AGENT).map((machine) => [machine.kind, machine.online]),
    [
      ["home", true],
      ["computer", false],
    ],
    "Host 2 remembers the runner as offline.",
  );
  pass("turning S2 off and S1 on moves the availability, and the S2 session ends");

  // ---- the switch is stored per server id ----
  const reloaded = new RemoteServerStore({ path: storePath, cipher });
  await runCauseEffect(reloaded.load());
  assert.equal(reloaded.sharesSessions(S1), true, "S1 is on after a restart.");
  assert.equal(reloaded.sharesSessions(S2), false, "S2 is off after a restart.");
  await runCauseEffect(store.adopt(storedServer(S3)));
  assert.equal(store.sharesSessions(S3), false, "A server that is joined later starts off.");
  const missing = await failureOf(store.setSessionSharing("no-such-server", true));
  assert.ok(missing.length > 0, "An unknown server cannot get the switch.");
  assert.equal(store.sharesSessions("no-such-server"), false);
  await runCauseEffect(store.remove(S1));
  assert.equal(store.sharesSessions(S1), false, "Removing a server clears its switch.");
  await runCauseEffect(store.adopt(storedServer(S1)));
  assert.equal(store.sharesSessions(S1), false, "A server that is joined again starts off.");
  const afterRemove = new RemoteServerStore({ path: storePath, cipher });
  await runCauseEffect(afterRemove.load());
  assert.equal(afterRemove.sharesSessions(S1), false);
  pass("the switch is stored per server id, is off for a new or re-joined server, and goes with a removed server");
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
} finally {
  await client.dispose().catch(() => {});
  for (const host of Object.values(hosts)) host.stop();
  await finish(NAME, { passed: error === undefined, ...(error ? { error } : {}) });
}
