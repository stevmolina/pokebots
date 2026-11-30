// A stand-in for OpenBot's Keeper Commander bridge (`openbot_keeper.py`) for `keeper-driver-e2e.ts`. It
// speaks the same line protocol and acts as Keeper does: a master password, a two-step code, a device
// approval, and a clone code that changes at each sign-in. It needs no Keeper account and no network.
//
// The driver gives the bridge a clean environment, so the test names two paths as arguments: the state
// folder, with the files `approved` (the user approved the device), `expired` (Keeper ended the
// persistent login) and `clone` (the clone code that Keeper accepts next), and the log, where each
// request is appended without its secrets.
//
// The Keeper Secrets Manager side lives in `ksm.json` in the same folder (`fake-ksm.ts` reads it too):
// the shared folder, the application "Pokebots", its share of the folder, its devices and their
// tokens, and how many times each part was made. The files `ksm-off` (the account has no Secrets
// Manager) and `private-folder` (the vault has a private folder of the shared folder's name) make
// the `ksm-*` requests fail as the bridge does.

import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";

const STATE = process.argv[2] ?? "";
const LOG = process.argv[3] ?? "";
export const FAKE_KEEPER_EMAIL = "ada@example.com";
export const FAKE_KEEPER_PASSWORD = "correct horse battery staple";
export const FAKE_KEEPER_CODE = "424242";
export const FAKE_KEEPER_EMAIL_CODE = "737373";
export const FAKE_KEEPER_LOGIN_PASSWORD = "e2e-Example-Login-Password!";
export const FAKE_KEEPER_UID = "AbCdEfGhIjKlMnOpQrStUv";

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();

async function readLine(): Promise<DynamicRecord | null> {
  const next = await lines.next();
  if (next.done) return null;
  const value = JSON.parse(next.value);
  return isDynamicRecord(value) ? value : null;
}

function send(message: DynamicRecord): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function log(entry: DynamicRecord): void {
  if (LOG) appendFileSync(LOG, `${JSON.stringify({ ...entry, argv: process.argv.slice(2), pid: process.pid })}\n`);
}

function nextClone(): string {
  const clone = `clone-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(join(STATE, "clone"), clone);
  return clone;
}

function config(clone: string): DynamicRecord {
  return {
    config_storage: "file",
    server: "keepersecurity.com",
    user: FAKE_KEEPER_EMAIL,
    device_token: "fake-device-token-value",
    private_key: "fake-device-private-key",
    clone_code: clone,
  };
}

async function login(request: DynamicRecord): Promise<void> {
  // As the bridge does: Commander's config sits in a private temporary folder while the call runs.
  const temp = join(process.env.TMPDIR ?? "", "keeper-fake");
  mkdirSync(temp, { recursive: true });
  writeFileSync(join(temp, "config.json"), "{}");
  await loginSteps(request);
  rmSync(temp, { recursive: true, force: true });
}

async function loginSteps(request: DynamicRecord): Promise<void> {
  const passwordOk = request.email === FAKE_KEEPER_EMAIL && request.password === FAKE_KEEPER_PASSWORD;
  log({ op: "login", passwordOk });
  if (!passwordOk) return send({ event: "error", code: "password", config: null });
  // Keeper asks for the device approval before the two-step code. The file `approval-last` keeps the
  // older order of this fake, the two-step code first.
  if (existsSync(join(STATE, "approval-last"))) {
    if (!(await twoFactor())) return;
    if (!(await deviceApproval())) return;
  } else {
    if (!(await deviceApproval())) return;
    if (!(await twoFactor())) return;
  }
  send({ event: "step", step: "setup", error: null });
  // As the bridge does: the sign-in makes the shared folder when the vault has none.
  const ksm = readKsmState(STATE);
  if (!ksm.folder)
    saveKsmState(STATE, { ...ksm, folder: "shared", made: { ...ksm.made, folder: ksm.made.folder + 1 } });
  send({ event: "done", config: config(nextClone()), folder: "Shared with Pokebots", loginCount: 1 });
}

/** The Keeper Secrets Manager side of the fake vault. */
export interface FakeKsmState {
  folder: "shared" | null;
  app: boolean;
  share: "read" | "edit" | null;
  /** The devices of the application by name, with the token that makes each and its config's client id. */
  clients: Record<string, { token: string; clientId: string | null }>;
  made: { folder: number; app: number; share: number };
}

export function readKsmState(state: string): FakeKsmState {
  const path = join(state, "ksm.json");
  if (!existsSync(path))
    return { folder: null, app: false, share: null, clients: {}, made: { folder: 0, app: 0, share: 0 } };
  return JSON.parse(readFileSync(path, "utf8"));
}

export function saveKsmState(state: string, value: FakeKsmState): void {
  writeFileSync(join(state, "ksm.json"), JSON.stringify(value));
}

/** As `ksm_prepare` of the bridge: each part that is there stays. A failure is the bridge's error code. */
function ksmPrepare(): FakeKsmState | "folder-private" | "ksm-off" {
  if (existsSync(join(STATE, "private-folder"))) return "folder-private";
  if (existsSync(join(STATE, "ksm-off"))) return "ksm-off";
  const ksm = readKsmState(STATE);
  const made = { ...ksm.made };
  if (!ksm.folder) made.folder += 1;
  if (!ksm.app) made.app += 1;
  if (ksm.share === null) made.share += 1;
  const next: FakeKsmState = { ...ksm, folder: "shared", app: true, share: "read", made };
  saveKsmState(STATE, next);
  return next;
}

function ksmName(request: DynamicRecord): string | null {
  return typeof request.name === "string" && request.name.trim() && request.name.length <= 128 ? request.name : null;
}

function ksm(request: DynamicRecord, next: DynamicRecord): void {
  const name = ksmName(request);
  log({ op: request.op, name });
  if (request.op === "ksm-client-remove") {
    if (!name) {
      send({ event: "error", code: "failed", config: next });
      return;
    }
    const current = readKsmState(STATE);
    const removed = name in current.clients;
    const { [name]: _gone, ...clients } = current.clients;
    saveKsmState(STATE, { ...current, clients });
    send({ event: "done", config: next, removed });
    return;
  }
  const prepared = ksmPrepare();
  if (typeof prepared === "string") {
    send({ event: "error", code: prepared, config: next });
    return;
  }
  if (request.op === "ksm-setup") {
    send({ event: "done", config: next, folder: "Shared with Pokebots" });
    return;
  }
  if (!name) {
    send({ event: "error", code: "failed", config: next });
    return;
  }
  // A machine of the same name loses its old device, as in the bridge.
  const token = `US:${randomBytes(32).toString("base64url")}`;
  saveKsmState(STATE, { ...prepared, clients: { ...prepared.clients, [name]: { token, clientId: null } } });
  send({ event: "done", config: next, token, folder: "Shared with Pokebots" });
}

/** The two-step code step. False when the driver closed stdin. */
async function twoFactor(): Promise<boolean> {
  let error: string | null = null;
  for (;;) {
    send({ event: "step", step: "two-factor", error });
    const answer = await readLine();
    if (!answer) return false;
    if (answer.code === FAKE_KEEPER_CODE) return true;
    error = "code";
  }
}

/** The device approval step: an empty answer checks the approval, or the code from the email approves. */
async function deviceApproval(): Promise<boolean> {
  let error: string | null = null;
  for (;;) {
    send({ event: "step", step: "device-approval", error });
    const answer = await readLine();
    if (!answer) return false;
    if (answer.code === FAKE_KEEPER_EMAIL_CODE) return true;
    if (answer.code === "" && existsSync(join(STATE, "approved"))) return true;
    error = answer.code === "" ? "pending" : "code";
  }
}

/** A stored session works only with the clone code of the last sign-in, as at Keeper. */
function stored(request: DynamicRecord): DynamicRecord | null {
  const sent = isDynamicRecord(request.config) ? request.config.clone_code : null;
  const expected = existsSync(join(STATE, "clone")) ? readFileSync(join(STATE, "clone"), "utf8") : null;
  const ok = !existsSync(join(STATE, "expired")) && sent === expected;
  log({ op: request.op, cloneOk: sent === expected, uid: request.uid ?? null, kind: request.kind ?? null });
  if (!ok) {
    send({ event: "error", code: "expired", config: isDynamicRecord(request.config) ? request.config : null });
    return null;
  }
  return config(nextClone());
}

async function main(): Promise<void> {
  const request = await readLine();
  if (!request) return;
  if (request.op === "login") return login(request);
  const next = stored(request);
  if (!next) return;
  if (typeof request.op === "string" && request.op.startsWith("ksm-")) return ksm(request, next);
  if (existsSync(join(STATE, "sync-fail"))) {
    // The sign-in worked and gave a new clone code, then the vault read failed.
    send({ event: "error", code: "failed", config: next });
    return;
  }
  if (request.op === "list") {
    send({
      event: "done",
      config: next,
      folder: "Shared with Pokebots",
      logins: [
        {
          uid: FAKE_KEEPER_UID,
          title: "Example",
          username: "ada",
          urls: ["https://example.com/login"],
          hasTotp: true,
          revision: 7,
        },
        {
          uid: "bad uid!",
          title: "Not a Keeper uid",
          username: null,
          urls: ["https://example.com"],
          hasTotp: false,
          revision: 1,
        },
      ],
    });
  } else if (request.op === "secret") {
    const value =
      request.uid !== FAKE_KEEPER_UID ? null : request.kind === "totp" ? "123456" : FAKE_KEEPER_LOGIN_PASSWORD;
    const urls = existsSync(join(STATE, "moved")) ? ["https://elsewhere.example"] : ["https://example.com/login"];
    send({ event: "done", config: next, value, urls });
  } else if (request.op === "logout") {
    send({ event: "done", config: null });
  } else {
    send({ event: "error", code: "failed", config: next });
  }
}

if (import.meta.main) {
  await main();
  // The driver keeps stdin open, as for the real bridge, which exits after its last line.
  await new Promise<void>((resolve) => process.stdout.write("", () => resolve()));
  process.exit(0);
}
