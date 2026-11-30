// Keeper Secrets Manager (KSM) as the read path of one machine. The Mac that signed in to Keeper with
// the account makes a KSM application "Pokebots", shares the folder "Shared with Pokebots" to it
// read-only, and makes a one-time access token for each machine (`keeper-helper-script.ts`). A machine
// redeems its token here into a KSM device config. That config reads only what is shared to the
// application, and Keeper can remove one device without the others. The machine never holds the
// account's master password or its Commander session.
//
// The SDK (`@keeper-security/secrets-manager-core`, MIT) keeps its config in a storage object. Here the
// object stays in memory; the driver stores it encrypted, as JSON, in its own record file. The SDK sits
// behind `KeeperKsmClient`, so the e2e test passes a stand-in.

import {
  getFolders,
  getSecrets,
  getTotpCode,
  initializeStorage,
  inMemoryStorage,
  KeeperThrottleError,
} from "@keeper-security/secrets-manager-core";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { sourceText } from "@pokebots/i18n/source";
import { registerSecretValue } from "@pokebots/logging";
import { Effect } from "effect";
import type { PasswordManagerError } from "./driver";
import { keeperFailure } from "./keeper-failure";

/** One login that the browser can fill, without its password. */
export interface KeeperLogin {
  readonly uid: string;
  readonly title: string;
  readonly username: string | null;
  readonly urls: readonly string[];
  readonly hasTotp: boolean;
  readonly revision: number;
}

export interface KeeperKsmRecord {
  readonly recordUid: string;
  readonly folderUid?: string | undefined;
  readonly revision?: number | undefined;
  /** The decrypted record: `{ title, type, fields: [{ type, value: [] }], custom: [...] }`. */
  readonly data: unknown;
}

export interface KeeperKsmFolder {
  readonly folderUid: string;
  readonly parentUid?: string | undefined;
  readonly name?: string | undefined;
}

/** One read. `config` is the SDK storage after the read: a read can change it, such as the first one. */
export interface KeeperKsmRead {
  readonly config: DynamicRecord;
  readonly records: readonly KeeperKsmRecord[];
  /** Empty for a read of named records. */
  readonly folders: readonly KeeperKsmFolder[];
}

/** The SDK calls that the driver makes. Each one rejects with the SDK's own error. */
export interface KeeperKsmClient {
  /** Binds a one-time access token to a new device config and reads the records once. */
  redeem(token: string): Promise<KeeperKsmRead>;
  /** Reads with a stored config: every shared record and the shared folders, or only `uids`. */
  read(config: DynamicRecord, uids?: readonly string[]): Promise<KeeperKsmRead>;
  /** The current code of an `otpauth://` URI, or null. */
  totp(uri: string): Promise<string | null>;
}

/** Each request of the SDK. A token redeem makes two. */
const REQUEST_MS = 20_000;

/** The SDK's storage object: each value it keeps at the top level is text. */
type SdkStorage = Record<string, string>;

async function sdkRead(config: SdkStorage, uids?: readonly string[]): Promise<KeeperKsmRead> {
  const options = { storage: inMemoryStorage(config), requestTimeoutMs: REQUEST_MS };
  const secrets = await getSecrets(options, uids ? [...uids] : undefined);
  const folders = uids ? [] : await getFolders(options);
  return { config, records: secrets.records, folders };
}

/** The SDK. The token binds at the first `getSecrets`, so `redeem` returns the config after that read. */
export const keeperKsmSdk: KeeperKsmClient = {
  redeem: async (token) => {
    const config: SdkStorage = {};
    await initializeStorage(inMemoryStorage(config), token);
    return sdkRead(config);
  },
  read: (config, uids) => {
    const storage: SdkStorage = {};
    for (const [key, value] of Object.entries(config)) if (typeof value === "string") storage[key] = value;
    return sdkRead(storage, uids);
  },
  totp: async (uri) => (await getTotpCode(uri))?.code ?? null,
};

/**
 * A one-time access token as Keeper makes it: 32 random bytes in URL-safe base64, after an optional
 * region (`US:`) or host prefix. The SDK needs the prefix to find the region, so a token without one
 * is refused here.
 */
const KSM_TOKEN = /^[A-Za-z0-9.-]{1,253}:[A-Za-z0-9_-]{43}$/u;

export function isKeeperKsmToken(value: string): boolean {
  return KSM_TOKEN.test(value);
}

/** The fields of the SDK config that give access. The host name and the public keys are not secret. */
const CONFIG_SECRETS = ["clientId", "clientKey", "privateKey", "appKey"] as const;

export function registerKeeperKsmConfig(config: DynamicRecord): void {
  registerSecretValue(JSON.stringify(config));
  for (const name of CONFIG_SECRETS) {
    const value = config[name];
    if (typeof value === "string" && value) registerSecretValue(value);
  }
}

function errorText(cause: unknown): string {
  return (cause instanceof Error ? cause.message : String(cause)).toLowerCase();
}

function throttled(cause: unknown): boolean {
  return cause instanceof KeeperThrottleError || errorText(cause).includes("throttl");
}

/**
 * Keeper answers a removed device, or a config that it no longer knows, with `access_denied` or
 * `invalid_client`. The text of the answer is the SDK error's message.
 */
const REVOKED = ["access_denied", "invalid_client", "signature is invalid", "unable to validate", "client id"];

/** The failure of a read with a stored config. A removed device ends the connection (`expired`). */
function readFailure(cause: unknown): PasswordManagerError {
  if (throttled(cause)) return keeperFailure(sourceText("error.connector.keeperThrottled"));
  const text = errorText(cause);
  if (REVOKED.some((word) => text.includes(word)))
    return keeperFailure(sourceText("error.connector.keeperKsmRevoked"), "expired");
  return keeperFailure(sourceText("error.connector.keeperKsmFailed"));
}

function fieldValues(data: DynamicRecord, type: string): string[] {
  const values: string[] = [];
  for (const list of [data.fields, data.custom]) {
    if (!Array.isArray(list)) continue;
    for (const field of list) {
      if (!isDynamicRecord(field) || field.type !== type || !Array.isArray(field.value)) continue;
      for (const value of field.value) if (typeof value === "string" && value) values.push(value);
    }
  }
  return values;
}

/** A record with a password, as the Commander path also reads it; any other record is left out. */
function loginOf(record: KeeperKsmRecord): KeeperLogin | null {
  const data = record.data;
  if (!isDynamicRecord(data) || fieldValues(data, "password").length === 0) return null;
  const usernames = [...fieldValues(data, "login"), ...fieldValues(data, "email")];
  return {
    uid: record.recordUid,
    title: typeof data.title === "string" ? data.title : "",
    username: usernames[0] ?? null,
    urls: fieldValues(data, "url"),
    hasTotp: fieldValues(data, "oneTimeCode").length > 0,
    revision: typeof record.revision === "number" ? record.revision : 0,
  };
}

/** The logins of one read, and the names of the shared folders at its top. */
export interface KeeperKsmList {
  readonly config: DynamicRecord;
  readonly logins: readonly KeeperLogin[];
  readonly folderNames: readonly string[];
}

function listOf(read: KeeperKsmRead): KeeperKsmList {
  registerKeeperKsmConfig(read.config);
  const logins = read.records.flatMap((record) => {
    const login = loginOf(record);
    return login ? [login] : [];
  });
  const folderNames = read.folders.flatMap((folder) => (!folder.parentUid && folder.name ? [folder.name] : []));
  return { config: read.config, logins, folderNames };
}

/** Redeems `token` and reads the logins once. A token that reads nothing still connects. */
export function redeemKeeperKsm(
  client: KeeperKsmClient,
  token: string,
): Effect.Effect<KeeperKsmList, PasswordManagerError> {
  return Effect.suspend(() => {
    registerSecretValue(token);
    if (!isKeeperKsmToken(token)) return Effect.fail(keeperFailure(sourceText("error.connector.keeperKsmToken")));
    return Effect.tryPromise({
      try: () => client.redeem(token),
      catch: (cause) =>
        throttled(cause)
          ? keeperFailure(sourceText("error.connector.keeperThrottled"))
          : keeperFailure(sourceText("error.connector.keeperKsmTokenRejected")),
    }).pipe(Effect.map(listOf));
  });
}

/** Every login that the application can read, with the stored config. */
export function listKeeperKsm(
  client: KeeperKsmClient,
  config: DynamicRecord,
): Effect.Effect<KeeperKsmList, PasswordManagerError> {
  return Effect.tryPromise({ try: () => client.read(config), catch: readFailure }).pipe(Effect.map(listOf));
}

/**
 * The password or the current one-time code of one record, and its websites now. The value is null
 * when the record is not shared to the application or has no such value.
 */
export function readKeeperKsmSecret(
  client: KeeperKsmClient,
  config: DynamicRecord,
  uid: string,
  kind: "password" | "totp",
): Effect.Effect<{ config: DynamicRecord; value: string | null; urls: string[] }, PasswordManagerError> {
  return Effect.gen(function* () {
    const read = yield* Effect.tryPromise({ try: () => client.read(config, [uid]), catch: readFailure });
    registerKeeperKsmConfig(read.config);
    const record = read.records.find((entry) => entry.recordUid === uid);
    const data = record && isDynamicRecord(record.data) ? record.data : null;
    if (!data) return { config: read.config, value: null, urls: [] };
    const urls = fieldValues(data, "url");
    if (kind === "password") return { config: read.config, value: fieldValues(data, "password")[0] ?? null, urls };
    const uri = fieldValues(data, "oneTimeCode")[0];
    if (!uri) return { config: read.config, value: null, urls };
    const code = yield* Effect.tryPromise({
      try: () => client.totp(uri),
      catch: () => keeperFailure(sourceText("error.connector.keeperKsmFailed")),
    });
    return { config: read.config, value: code, urls };
  });
}
