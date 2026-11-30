// The Keeper driver of the password-manager engine, end to end, over a fake Keeper Commander bridge
// (`keeper-fakes/fake-commander.ts`) that the driver starts as a real child process. No Keeper
// account and no network. Cases:
// 1. A wrong master password fails with the password message.
// 2. A sign-in asks for a device approval (Continue before the approval says so), then a two-step code
//    (a wrong code asks again), as Keeper does, then connects. The master password reaches the bridge
//    on stdin only, never in an argument, and the stored file has no secret in clear text.
// 3. The browser sees only the logins of the site, without passwords; the fill reads the password
//    and the one-time code. Each call stores the new clone code, so many calls in a row work, also
//    when a call fails after its sign-in. A login whose website changed is not filled on its old site.
// 4. A restart reads the stored connection, and a stopped sign-in leaves nothing.
// 5. Keeper ends the session: the status says expired, also after a failed new sign-in. Disconnect
//    signs out and removes the files. A cancel removes the killed bridge's temporary config.
// 6. The values that the driver registers are redacted in log text.
// 7. The sign-in time limit counts from the last step: a slow device approval and then a slow two-step
//    code still connect, and one step that waits too long fails.
// 8. Keeper Secrets Manager (a stand-in SDK, `keeper-fakes/fake-ksm.ts`): the Mac makes the shared
//    folder, the application and its read-only share once, also when asked again, and one token per
//    machine. A server connects with `key` and reads the logins; a used or malformed token fails. No
//    status, log line or file holds a token or a device key. The Mac removes one machine: it stops
//    reading and the other goes on. The Mac connects itself through KSM and reads through it, also
//    after a restart. A token replaces an account connection on a host. Disconnect removes the device
//    and the files. An account with no Secrets Manager, and a private folder of the shared folder's
//    name, fail with their messages.
// `bun run test:keeper-driver`. Writes .openbot-build/keeper-driver-e2e/report.json.
import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PasswordManagerStatus } from "@pokebots/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { sourceText } from "@pokebots/i18n/source";
import { redactSecrets } from "@pokebots/logging";
import { Effect, Schema } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { EncryptedRecordStore } from "../src/main/password-managers/encrypted-record-store";
import { KeeperDriver, keeperKsmRecordSchema, keeperRecordSchema } from "../src/main/password-managers/keeper-driver";
import { PasswordManagersService } from "../src/main/password-managers/password-managers-service";
import {
  FAKE_KEEPER_CODE,
  FAKE_KEEPER_EMAIL,
  FAKE_KEEPER_LOGIN_PASSWORD,
  FAKE_KEEPER_PASSWORD,
  FAKE_KEEPER_UID,
  readKsmState,
} from "./keeper-fakes/fake-commander";
import { FAKE_KSM_LOGIN_PASSWORD, FAKE_KSM_TOTP, type FakeKsmCall, fakeKsmClient } from "./keeper-fakes/fake-ksm";

const OUT = resolve(import.meta.dirname, "../.openbot-build/keeper-driver-e2e");
const FAKE = resolve(import.meta.dirname, "keeper-fakes/fake-commander.ts");
const WAIT_MS = 20_000;

interface Report {
  passed: boolean;
  checks: string[];
  requests?: unknown[];
  error?: string;
}

const report: Report = { passed: false, checks: [] };
const root = await mkdtemp(join(tmpdir(), "openbot-keeper-driver-e2e-"));
const state = join(root, "keeper-state");
const logPath = join(root, "requests.jsonl");
const storePath = join(root, "openbot-keeper-connector-v1.json");
const ksmPath = join(root, "pokebots-keeper-ksm-v1.json");
const dataDirectory = join(root, "keeper-host");
const drivers: KeeperDriver[] = [];
const ksmCalls: FakeKsmCall[] = [];

/** Stands in for the operating system's encryption: reversible, and never clear text. */
const cipher = {
  encrypt: (value: string) => Buffer.from([...Buffer.from(value, "utf8")].map((byte) => byte ^ 0x5a)),
  decrypt: (value: Buffer) => Buffer.from([...value].map((byte) => byte ^ 0x5a)).toString("utf8"),
};

/** One host: its Commander file, its KSM file and its Commander folder. The default is the Mac. */
interface Host {
  store: string;
  ksm: string;
  data: string;
}
const MAC: Host = { store: storePath, ksm: ksmPath, data: dataDirectory };

function makeDriver(host: Host = MAC, options: { signInTimeoutMs?: number; machineName?: string } = {}): KeeperDriver {
  const driver = new KeeperDriver({
    store: new EncryptedRecordStore({
      path: host.store,
      cipher,
      decode: Schema.decodeUnknownSync(keeperRecordSchema),
      unreadable: sourceText("error.connector.keeperFileUnreadable"),
    }),
    ksmStore: new EncryptedRecordStore({
      path: host.ksm,
      cipher,
      decode: Schema.decodeUnknownSync(keeperKsmRecordSchema),
      unreadable: sourceText("error.connector.keeperFileUnreadable"),
    }),
    dataDirectory: host.data,
    // As the installer answers: the command and the bridge, which the driver starts with the request on stdin.
    installCli: () => Effect.succeed({ command: process.execPath, args: [FAKE, state, logPath] }),
    ksm: fakeKsmClient(state, ksmCalls),
    machineName: options.machineName ?? "e2e Mac",
    ...(options.signInTimeoutMs ? { signInTimeoutMs: options.signInTimeoutMs } : {}),
  });
  drivers.push(driver);
  return driver;
}

function server(name: string): Host {
  return {
    store: join(root, `${name}-keeper.json`),
    ksm: join(root, `${name}-ksm.json`),
    data: join(root, `${name}-host`),
  };
}

/** The account sign-in in Keeper's order: device approval (already approved), then the two-step code. */
async function signIn(driver: KeeperDriver): Promise<void> {
  await runCauseEffect(driver.connect({ kind: "account", email: FAKE_KEEPER_EMAIL, password: FAKE_KEEPER_PASSWORD }));
  await waitFor(driver, "the device approval", (status) => status.step === "device-approval");
  await runCauseEffect(driver.connect({ kind: "code", code: "" }));
  await waitFor(driver, "the two-step code", (status) => status.step === "two-factor");
  await runCauseEffect(driver.connect({ kind: "code", code: FAKE_KEEPER_CODE }));
  await waitFor(driver, "the connection", (status) => status.state === "connected");
}

const failureText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function pass(name: string): void {
  report.checks.push(name);
}

async function waitFor(
  driver: KeeperDriver,
  label: string,
  check: (status: PasswordManagerStatus) => boolean,
): Promise<PasswordManagerStatus> {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const status = driver.status();
    if (check(status)) return status;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(status)}`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

async function requests(): Promise<DynamicRecord[]> {
  const text = await readFile(logPath, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const entry = JSON.parse(line);
      return isDynamicRecord(entry) ? [entry] : [];
    });
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

try {
  await mkdir(state, { recursive: true });
  const driver = makeDriver();
  const engine = new PasswordManagersService([driver]);
  await runCauseEffect(engine.load());
  assert.deepEqual(engine.list(), [
    {
      manager: "keeper",
      state: "disconnected",
      step: null,
      methods: ["account", "key"],
      signInUrl: null,
      vaultNames: [],
      loginCount: null,
      expiresAt: null,
      error: null,
      errorCode: null,
    },
  ]);
  assert.equal(engine.refusal("keeper", { kind: "browser" }), sourceText("error.connector.passwordManagerMethod"));
  assert.equal(engine.refusal("keeper", { kind: "code", code: "1" }), null);
  assert.equal(engine.refusal("keeper", { kind: "key", key: "US:x" }), null);
  pass("Keeper lists the account and key methods, and the engine refuses a browser sign-in");

  // 1. A wrong master password.
  await runCauseEffect(
    engine.connect({ manager: "keeper", method: { kind: "account", email: FAKE_KEEPER_EMAIL, password: "wrong" } }),
  );
  const wrong = await waitFor(driver, "the password failure", (status) => status.state === "failed");
  assert.equal(wrong.error, sourceText("error.connector.keeperPassword"));
  pass("a wrong master password fails with the password message");

  // 2. Device approval, then the two-step code: the order of Keeper.
  const started = await runCauseEffect(
    engine.connect({
      manager: "keeper",
      method: { kind: "account", email: ` ${FAKE_KEEPER_EMAIL} `, password: FAKE_KEEPER_PASSWORD },
    }),
  );
  assert.equal(started.state, "signing-in");
  await waitFor(driver, "the device approval", (status) => status.step === "device-approval" && status.error === null);
  await runCauseEffect(engine.connect({ manager: "keeper", method: { kind: "code", code: "" } }));
  const pending = await waitFor(
    driver,
    "the not approved message",
    (status) => status.step === "device-approval" && status.error !== null,
  );
  assert.equal(pending.error, sourceText("error.connector.keeperNotApproved"));
  assert.equal(pending.errorCode, null);
  await writeFile(join(state, "approved"), "");
  await runCauseEffect(engine.connect({ manager: "keeper", method: { kind: "code", code: "" } }));
  // After the approval the status moves on to the two-step code, with no message of the approval step.
  await waitFor(driver, "the two-step code", (status) => status.step === "two-factor" && status.error === null);
  await runCauseEffect(engine.connect({ manager: "keeper", method: { kind: "code", code: "000000" } }));
  const wrongCode = await waitFor(driver, "the code failure", (status) => status.errorCode === "code");
  assert.equal(wrongCode.step, "two-factor");
  assert.equal(wrongCode.error, sourceText("error.connector.keeperCode"));
  await runCauseEffect(engine.connect({ manager: "keeper", method: { kind: "code", code: FAKE_KEEPER_CODE } }));
  const connected = await waitFor(driver, "the connection", (status) => status.state === "connected");
  assert.deepEqual(connected.vaultNames, ["Shared with Pokebots"]);
  const counted = await waitFor(driver, "the login count", (status) => status.loginCount !== null);
  assert.equal(counted.loginCount, 1, "The login with an id that is not a Keeper uid is left out.");
  pass(
    "a sign-in waits for the device approval, then asks for the two-step code again after a wrong code, then connects",
  );

  const logged = await requests();
  const stored = await readFile(storePath, "utf8");
  for (const secret of [FAKE_KEEPER_PASSWORD, FAKE_KEEPER_CODE, "fake-device-private-key", "clone-"]) {
    assert.ok(!stored.includes(secret), "The stored file has no secret in clear text.");
    assert.ok(!logged.some((entry) => JSON.stringify(entry.argv).includes(secret)), "No argument holds a secret.");
  }
  assert.ok(logged.some((entry) => entry.op === "login" && entry.passwordOk === true));
  assert.equal(
    await runCauseEffect(engine.connect({ manager: "keeper", method: { kind: "code", code: "1" } })).catch(
      (error: unknown) => (error instanceof Error ? error.message : ""),
    ),
    sourceText("error.connector.keeperCodeNotAsked"),
  );
  pass("the master password reaches the bridge on stdin only, and the stored file is encrypted");

  // 3. Logins, fill, and the clone code that changes at each call.
  const [route] = engine.routes();
  assert.ok(route?.prefix === "keeper:" && route.name === "Keeper");
  const logins = await runCauseEffect(driver.loginsFor("https://www.example.com"));
  assert.deepEqual(logins, [{ id: FAKE_KEEPER_UID, title: "Example", username: "ada", hasOneTimePassword: true }]);
  assert.deepEqual(await runCauseEffect(driver.loginsFor("https://example.org")), []);
  assert.equal(
    await runCauseEffect(driver.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")),
    FAKE_KEEPER_LOGIN_PASSWORD,
  );
  assert.equal(await runCauseEffect(driver.secretFor(FAKE_KEEPER_UID, "https://example.com", "totp")), "123456");
  assert.equal(await runCauseEffect(driver.secretFor(FAKE_KEEPER_UID, "https://evil.example", "password")), null);
  assert.equal(await runCauseEffect(driver.secretFor("bad uid!", "https://example.com", "password")), null);
  for (let call = 0; call < 3; call += 1)
    assert.ok(await runCauseEffect(driver.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")));
  assert.ok((await requests()).every((entry) => entry.op === "login" || entry.cloneOk === true));
  pass("the browser sees the site's logins without passwords, the fill reads them, and each new clone code is kept");

  // The login's website changed in Keeper after the list was read: the old page gets nothing.
  await writeFile(join(state, "moved"), "");
  assert.equal(await runCauseEffect(driver.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")), null);
  await rm(join(state, "moved"));
  pass("a login whose website changed in Keeper is not filled on its old site");

  // A call that signs in and then fails still keeps the new clone code, so the next call works.
  await writeFile(join(state, "sync-fail"), "");
  await runCauseEffect(driver.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")).catch(() => null);
  await rm(join(state, "sync-fail"));
  assert.equal(
    await runCauseEffect(driver.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")),
    FAKE_KEEPER_LOGIN_PASSWORD,
  );
  assert.ok((await requests()).every((entry) => entry.op === "login" || entry.cloneOk === true));
  pass("a call that fails after its sign-in keeps the new clone code");

  // 6. Redaction of what the driver registered.
  const line = `password=${FAKE_KEEPER_LOGIN_PASSWORD} master=${FAKE_KEEPER_PASSWORD} code=${FAKE_KEEPER_CODE}`;
  const redacted = redactSecrets(line);
  for (const secret of [FAKE_KEEPER_LOGIN_PASSWORD, FAKE_KEEPER_PASSWORD, FAKE_KEEPER_CODE])
    assert.ok(!redacted.includes(secret), "A registered secret is redacted.");
  pass("the master password, the code and a filled password are redacted in log text");

  // 4. A restart, and a stopped sign-in.
  await runCauseEffect(driver.dispose());
  const restarted = makeDriver();
  await runCauseEffect(restarted.load());
  assert.equal(restarted.status().state, "connected");
  assert.equal((await runCauseEffect(restarted.loginsFor("https://example.com")))?.length, 1);
  pass("a restart reads the stored connection and signs in with Commander's config alone");

  // 5. Keeper ends the session, then disconnect.
  await writeFile(join(state, "expired"), "");
  await runCauseEffect(restarted.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")).catch(() => null);
  const expired = await waitFor(restarted, "the expired session", (status) => status.errorCode === "expired");
  assert.equal(expired.state, "failed");
  assert.equal(expired.error, sourceText("error.connector.keeperExpired"));
  assert.equal(await runCauseEffect(restarted.loginsFor("https://example.com")), null);
  // A new sign-in with a wrong password does not bring the ended session back.
  await runCauseEffect(restarted.connect({ kind: "account", email: FAKE_KEEPER_EMAIL, password: "wrong" }));
  const retried = await waitFor(restarted, "the failed sign-in", (status) => status.state !== "signing-in");
  assert.equal(retried.state, "failed");
  assert.equal(restarted.connected(), false);
  assert.equal(await runCauseEffect(restarted.loginsFor("https://example.com")), null);
  pass("an ended session shows as expired, the browser stops reading, and a failed new sign-in keeps it ended");
  await rm(join(state, "expired"));
  const before = (await requests()).length;
  await runCauseEffect(restarted.disconnect());
  assert.equal(restarted.status().state, "disconnected");
  assert.ok((await requests()).slice(before).some((entry) => entry.op === "logout"));
  assert.ok(!(await exists(storePath)) && !(await exists(dataDirectory)));
  pass("disconnect signs Commander out and removes the stored config and Commander's files");

  const cancelEngine = new PasswordManagersService([restarted]);
  await runCauseEffect(
    cancelEngine.connect({
      manager: "keeper",
      method: { kind: "account", email: FAKE_KEEPER_EMAIL, password: FAKE_KEEPER_PASSWORD },
    }),
  );
  await waitFor(restarted, "the device approval", (status) => status.step === "device-approval");
  assert.ok(await exists(join(dataDirectory, "tmp", "keeper-fake", "config.json")));
  const cancelled = await runCauseEffect(cancelEngine.cancel("keeper"));
  assert.equal(cancelled.state, "disconnected");
  assert.ok(!(await exists(storePath)));
  const deadline = Date.now() + WAIT_MS;
  while ((await exists(join(dataDirectory, "tmp"))) && Date.now() < deadline)
    await new Promise((done) => setTimeout(done, 20));
  assert.ok(!(await exists(join(dataDirectory, "tmp"))), "The killed bridge's temporary config is removed.");
  pass("cancel stops a sign-in that waits for a code, nothing is stored, and the temporary config is removed");

  // 7. The sign-in time limit counts from the last step.
  const STEP_MS = 3_000;
  const slow = makeDriver(server("slow"), { signInTimeoutMs: STEP_MS });
  await runCauseEffect(slow.connect({ kind: "account", email: FAKE_KEEPER_EMAIL, password: FAKE_KEEPER_PASSWORD }));
  await waitFor(slow, "the device approval", (status) => status.step === "device-approval");
  await new Promise((done) => setTimeout(done, STEP_MS - 1_000));
  await runCauseEffect(slow.connect({ kind: "code", code: "" }));
  await waitFor(slow, "the two-step code", (status) => status.step === "two-factor");
  await new Promise((done) => setTimeout(done, STEP_MS - 1_000));
  await runCauseEffect(slow.connect({ kind: "code", code: FAKE_KEEPER_CODE }));
  await waitFor(slow, "the slow connection", (status) => status.state === "connected");
  await runCauseEffect(slow.disconnect());
  await runCauseEffect(slow.connect({ kind: "account", email: FAKE_KEEPER_EMAIL, password: FAKE_KEEPER_PASSWORD }));
  await waitFor(slow, "the device approval", (status) => status.step === "device-approval");
  const timedOut = await waitFor(slow, "the time limit", (status) => status.state === "failed");
  assert.equal(timedOut.error, sourceText("error.connector.keeperSignInTimeout"));
  pass("each sign-in step has the full time limit, and one step that waits too long fails");

  // 8. Keeper Secrets Manager. The Mac signs in with the account again.
  const mac = makeDriver();
  await signIn(mac);
  assert.equal(readKsmState(state).made.folder, 1, "The sign-in made the shared folder.");
  assert.equal(await runCauseEffect(mac.prepareSharing()), "Shared with Pokebots");
  assert.equal(await runCauseEffect(mac.prepareSharing()), "Shared with Pokebots");
  const prepared = readKsmState(state);
  assert.deepEqual(prepared.made, { folder: 1, app: 1, share: 1 });
  assert.equal(prepared.share, "read");
  const resorsiToken = await runCauseEffect(mac.createMachineToken("Resorsi VPS"));
  const personalToken = await runCauseEffect(mac.createMachineToken("Personal\tVPS\u0007"));
  assert.match(resorsiToken, /^US:[A-Za-z0-9_-]{43}$/u);
  assert.notEqual(resorsiToken, personalToken);
  assert.deepEqual(Object.keys(readKsmState(state).clients).sort(), [
    "Pokebots on Personal VPS",
    "Pokebots on Resorsi VPS",
  ]);
  assert.deepEqual(readKsmState(state).made, { folder: 1, app: 1, share: 1 });
  pass("the Mac makes the shared folder, the application and its read-only share once, and one token per machine");

  // A server connects with its token through the engine, as the Team API route does.
  const resorsiHost = server("resorsi");
  const resorsi = makeDriver(resorsiHost);
  const resorsiEngine = new PasswordManagersService([resorsi]);
  await runCauseEffect(resorsiEngine.load());
  const malformed = await runCauseEffect(
    resorsiEngine.connect({ manager: "keeper", method: { kind: "key", key: "not a token" } }),
  ).catch(failureText);
  assert.equal(malformed, sourceText("error.connector.keeperKsmToken"));
  const keyStarted = await runCauseEffect(
    resorsiEngine.connect({ manager: "keeper", method: { kind: "key", key: ` ${resorsiToken} ` } }),
  );
  assert.ok(!JSON.stringify(keyStarted).includes(resorsiToken));
  const keyConnected = await waitFor(resorsi, "the key connection", (status) => status.state === "connected");
  assert.deepEqual(keyConnected.vaultNames, ["Shared with Pokebots"]);
  assert.equal(keyConnected.loginCount, 1, "The note with no password and the bad uid are left out.");
  assert.ok(!(await exists(resorsiHost.store)), "A token connection keeps no Commander session.");
  assert.deepEqual(await runCauseEffect(resorsi.loginsFor("https://www.example.com")), [
    { id: FAKE_KEEPER_UID, title: "Example", username: "ada", hasOneTimePassword: true },
  ]);
  assert.equal(
    await runCauseEffect(resorsi.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")),
    FAKE_KSM_LOGIN_PASSWORD,
  );
  assert.equal(await runCauseEffect(resorsi.secretFor(FAKE_KEEPER_UID, "https://example.com", "totp")), FAKE_KSM_TOTP);
  assert.equal(await runCauseEffect(resorsi.secretFor(FAKE_KEEPER_UID, "https://evil.example", "password")), null);
  pass("a server connects with its token as a key, and reads the shared logins and codes through Secrets Manager");

  // A token works once.
  const reuse = makeDriver(server("reuse"));
  await runCauseEffect(reuse.connect({ kind: "key", key: resorsiToken }));
  const reused = await waitFor(reuse, "the used token", (status) => status.state === "failed");
  assert.equal(reused.error, sourceText("error.connector.keeperKsmTokenRejected"));
  pass("a used token fails with its message");

  // No secret in a status, a log line, the request log or a stored file.
  const personal = makeDriver(server("personal"));
  await runCauseEffect(personal.connect({ kind: "key", key: personalToken }));
  await waitFor(personal, "the second machine", (status) => status.state === "connected");
  const deviceKeys = Object.values(readKsmState(state).clients).flatMap((client) =>
    client.clientId ? [client.clientId] : [],
  );
  assert.equal(deviceKeys.length, 2);
  const statuses = JSON.stringify([mac.status(), resorsi.status(), personal.status(), reuse.status()]);
  const files = (
    await Promise.all([resorsiHost.ksm, server("personal").ksm, storePath].map((path) => readFile(path, "utf8")))
  ).join("\n");
  const requestLog = await readFile(logPath, "utf8");
  for (const secret of [resorsiToken, personalToken, ...deviceKeys, FAKE_KSM_LOGIN_PASSWORD]) {
    assert.ok(!statuses.includes(secret), "No status holds a token, a device key or a password.");
    assert.ok(!files.includes(secret), "No stored file holds one in clear text.");
    assert.ok(!requestLog.includes(secret), "The bridge's request log holds none.");
    assert.ok(!redactSecrets(`line ${secret} end`).includes(secret), "Each one is redacted in log text.");
  }
  pass("no status, stored file or log line holds a token, a device key or a password");

  // The Mac removes one machine: it stops reading, and the other machine goes on.
  assert.equal(await runCauseEffect(mac.removeMachine("Resorsi VPS")), true);
  assert.equal(await runCauseEffect(mac.removeMachine("Resorsi VPS")), false);
  assert.equal(
    await runCauseEffect(resorsi.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")).catch(() => null),
    null,
  );
  const revoked = await waitFor(resorsi, "the removed device", (status) => status.errorCode === "expired");
  assert.equal(revoked.error, sourceText("error.connector.keeperKsmRevoked"));
  assert.equal(await runCauseEffect(resorsi.loginsFor("https://example.com")), null);
  assert.equal(
    await runCauseEffect(personal.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")),
    FAKE_KSM_LOGIN_PASSWORD,
  );
  pass("a machine that the Mac removes stops reading, and the other machine goes on");

  // The Mac connects itself through Secrets Manager and reads through it, also after a restart.
  const self = await runCauseEffect(mac.connectThisComputerWithKsm());
  assert.equal(self.state, "connected");
  assert.ok("Pokebots on e2e Mac" in readKsmState(state).clients);
  assert.ok(await exists(storePath), "The Mac keeps its Commander session to make tokens later.");
  const ksmReads = ksmCalls.length;
  assert.equal(
    await runCauseEffect(mac.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")),
    FAKE_KSM_LOGIN_PASSWORD,
  );
  assert.ok(ksmCalls.length > ksmReads, "The Mac read through Secrets Manager.");
  await runCauseEffect(mac.dispose());
  const macAgain = makeDriver();
  await runCauseEffect(macAgain.load());
  assert.equal(macAgain.status().state, "connected");
  assert.equal(
    await runCauseEffect(macAgain.secretFor(FAKE_KEEPER_UID, "https://example.com", "password")),
    FAKE_KSM_LOGIN_PASSWORD,
  );
  pass("the Mac connects itself through Secrets Manager with its Commander session kept, also after a restart");

  // Failures of the Mac's Secrets Manager requests.
  await writeFile(join(state, "ksm-off"), "");
  assert.equal(
    await runCauseEffect(macAgain.createMachineToken("Other")).catch(failureText),
    sourceText("error.connector.keeperKsmOff"),
  );
  await rm(join(state, "ksm-off"));
  await writeFile(join(state, "private-folder"), "");
  assert.equal(
    await runCauseEffect(macAgain.prepareSharing()).catch(failureText),
    sourceText("error.connector.keeperKsmPrivateFolder", { folder: "Shared with Pokebots" }),
  );
  await rm(join(state, "private-folder"));
  assert.equal(macAgain.status().state, "connected", "A failed Secrets Manager request leaves the connection.");
  assert.equal(
    await runCauseEffect(makeDriver(server("empty")).createMachineToken("x")).catch(failureText),
    sourceText("error.connector.keeperAccountNeeded"),
  );
  pass("no Secrets Manager, a private folder of that name, and no account session fail with their messages");

  const spareToken = await runCauseEffect(macAgain.createMachineToken("Spare"));
  // Disconnect: a server forgets its device config; the Mac also removes its own device.
  await runCauseEffect(personal.disconnect());
  assert.equal(personal.status().state, "disconnected");
  assert.ok(!(await exists(server("personal").ksm)));
  await runCauseEffect(macAgain.disconnect());
  assert.equal(macAgain.status().state, "disconnected");
  assert.ok(!("Pokebots on e2e Mac" in readKsmState(state).clients), "The Mac's own device left the application.");
  assert.ok(!(await exists(ksmPath)) && !(await exists(storePath)) && !(await exists(dataDirectory)));
  pass("disconnect removes the device config, the Mac's own device and the Commander session");
  // The fake keeps one clone code for all hosts, so this runs after the Mac signed out.
  // A token replaces an account connection on a host: the Commander session is signed out and removed.
  const spareHost = server("spare");
  const spare = makeDriver(spareHost);
  await signIn(spare);
  assert.ok(await exists(spareHost.store));
  const logoutsBefore = (await requests()).filter((entry) => entry.op === "logout").length;
  await runCauseEffect(spare.connect({ kind: "key", key: spareToken }));
  await waitFor(spare, "the token connection", (status) => status.state === "connected" && status.loginCount === 1);
  const deadlineSpare = Date.now() + WAIT_MS;
  while ((await exists(spareHost.store)) && Date.now() < deadlineSpare)
    await new Promise((done) => setTimeout(done, 20));
  assert.ok(!(await exists(spareHost.store)) && !(await exists(spareHost.data)));
  assert.equal((await requests()).filter((entry) => entry.op === "logout").length, logoutsBefore + 1);
  pass("a token connection signs out and removes an account session on the same host");

  report.requests = await requests();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  for (const driver of drivers) await runCauseEffect(driver.dispose()).catch(() => undefined);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
