// The Shiply link of each member of this host: the device authorization flow (RFC 8628), the token
// refresh and the authorized calls. A member key is the member id of the Team session, or `local`
// for a signed-out person at this computer. A method reads only the link of the key that it gets.
// Tokens stay here and in the encrypted store. They do not go to a renderer, a member or an agent.

import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import type { ShiplyStatus } from "@pokebots/contracts/team-protocol/shiply-v1";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsLogger, registerSecretValues } from "@pokebots/logging";
import { Effect } from "effect";
import { readLimitedBody } from "../backend/limited-body";
import {
  isTransient,
  parseJson,
  responseFailure,
  SHIPLY_MAX_JSON_BYTES,
  type ShiplyApi,
  ShiplyFailed,
  type ShiplyRequestOptions,
  type ShiplyResponse,
  shiplyFailure,
} from "./shiply-api";
import { ShiplyIncludedAccount, type ShiplyIncludedSource } from "./shiply-included-account";
import type { ShiplyLinkRecord, ShiplyLinkStore } from "./shiply-link-store";

const logger = createPokebotsLogger("shiply-accounts");
const REFRESH_EARLY_MS = 60_000;
const SCOPES = ["devices", "replays", "control", "spend"];
const HOST_SCOPE = "host";
const STUDIO_ORIGIN = "https://shiply.mcpbox.dev";

/** Shiply accepts labels of at most 80 characters without control or format characters. */
export function shiplyLabel(name: string, fallback: string): string {
  return (
    name
      .replace(/[\p{Cc}\p{Cf}]/gu, "")
      .trim()
      .slice(0, 80)
      .trim() || fallback
  );
}

export type ShiplyWait = (ms: number, signal: AbortSignal) => Promise<void>;

/** Waits `ms`, or less when `signal` aborts. */
export const waitFor: ShiplyWait = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });

interface Pending {
  userCode: string;
  verificationUrl: string;
  expiresAt: number;
  abort: AbortController;
}

export interface ShiplyAccountsOptions {
  api: ShiplyApi;
  store: ShiplyLinkStore;
  /** The name of this computer that the Shiply page shows. */
  computerName: () => string;
  /** The wait between two token polls. A test makes it short. */
  wait?: ShiplyWait | undefined;
  now?: (() => number) | undefined;
  included?: ((member: string) => ShiplyIncludedSource | null) | undefined;
}

export class ShiplyAccounts {
  readonly #options: ShiplyAccountsOptions;
  readonly #included: ShiplyIncludedAccount;
  readonly #pending = new Map<string, Pending>();
  readonly #linkStarting = new Map<string, AbortController>();
  readonly #refreshing = new Map<string, Promise<ShiplyLinkRecord>>();
  readonly #unlinked = new Set<string>();
  /** Grows at each link and unlink, so a late answer of an older link does not come back. */
  readonly #generation = new Map<string, number>();
  readonly #offline = new Set<string>();
  /** Why the last link attempt ended, until the next one. */
  readonly #linkFailure = new Map<string, string>();
  readonly #listeners = new Set<(member: string) => void>();

  constructor(options: ShiplyAccountsOptions) {
    this.#options = options;
    this.#included = new ShiplyIncludedAccount(
      options.api,
      (member) => this.#includedSource(member, true),
      () => this.#now(),
    );
  }

  get api(): ShiplyApi {
    return this.#options.api;
  }

  get store(): ShiplyLinkStore {
    return this.#options.store;
  }

  /** Runs when the link of a member changes. */
  onChanged(listener: (member: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** A link that works as far as this host knows. */
  linked(member: string): boolean {
    const record = this.store.get(member);
    return !this.#unlinked.has(member) && record !== null && record.reconnectReason === null;
  }

  #includedSource(member: string, existingIncluded = false): ShiplyIncludedSource | null {
    if (this.#unlinked.has(member) || (!existingIncluded && this.store.get(member))) return null;
    return this.#options.included?.(member) ?? null;
  }

  included(member: string): boolean {
    return this.#includedSource(member) !== null;
  }

  canUse(member: string): boolean {
    return this.linked(member) || this.included(member);
  }

  linkedMembers(): string[] {
    return this.store.keys().filter((member) => this.linked(member));
  }

  /** `host` when the person allowed this computer to offer its devices. */
  hasHostScope(member: string): boolean {
    return (
      this.linked(member) &&
      (this.store
        .get(member)
        ?.scope.split(/[\s,]+/u)
        .includes(HOST_SCOPE) ??
        false)
    );
  }

  status(member: string): Omit<ShiplyStatus, "hostOffer"> {
    const empty = { email: null, name: null, userCode: null, verificationUrl: null, expiresAt: null, reason: null };
    const pending = this.#pending.get(member);
    if (pending) {
      const { userCode, verificationUrl, expiresAt } = pending;
      return { ...empty, state: "linking", userCode, verificationUrl, expiresAt };
    }
    const record = this.store.get(member);
    if (!record || this.#unlinked.has(member))
      return { ...empty, state: "unlinked", reason: this.#linkFailure.get(member) ?? null };
    const person = { ...empty, email: record.email || null, name: record.name || null };
    if (record.reconnectReason !== null) return { ...person, state: "reconnect", reason: record.reconnectReason };
    if (this.#offline.has(member)) return { ...person, state: "offline", reason: sourceText("error.shiply.offline") };
    return { ...person, state: "linked" };
  }

  /** Starts the device authorization flow and polls until the person approves, denies, or the code ends. */
  linkStart(member: string, options: { host: boolean }): Effect.Effect<void, ShiplyFailed> {
    return this.#effect(async () => {
      if (this.linked(member)) return;
      this.#cancelPending(member);
      this.#linkFailure.delete(member);
      const abort = new AbortController();
      this.#linkStarting.set(member, abort);
      try {
        const response = await this.api.send({
          method: "POST",
          path: "/link/device_authorization",
          json: {
            client: {
              app: "pokebots",
              name: shiplyLabel(this.#options.computerName(), "Pokebots"),
              instance: this.store.hostId,
            },
            scopes: options.host ? [...SCOPES, HOST_SCOPE] : SCOPES,
          },
          signal: abort.signal,
        });
        if (abort.signal.aborted) return;
        if (response.status !== 200) throw responseFailure(response);
        const body = parseJson(response);
        const deviceCode = body.device_code;
        const userCode = body.user_code;
        const url = body.verification_uri_complete ?? body.verification_uri;
        const verificationUrl = typeof url === "string" ? this.#verificationUrl(url) : null;
        if (typeof deviceCode !== "string" || typeof userCode !== "string" || !verificationUrl)
          throw shiplyFailure("BAD_ANSWER", sourceText("error.shiply.badAnswer"), response.status);
        registerSecretValues([deviceCode]);
        const pending: Pending = {
          userCode: userCode.slice(0, 32),
          verificationUrl,
          expiresAt: this.#now() + seconds(body.expires_in, 600) * 1_000,
          abort,
        };
        this.#pending.set(member, pending);
        this.#changed(member);
        void this.#poll(member, pending, deviceCode, seconds(body.interval, 5));
      } catch (error) {
        if (!abort.signal.aborted) throw error;
      } finally {
        if (this.#linkStarting.get(member) === abort) this.#linkStarting.delete(member);
      }
    });
  }

  linkCancel(member: string): Effect.Effect<void> {
    return Effect.sync(() => {
      this.#linkFailure.delete(member);
      if (this.#cancelPending(member)) this.#changed(member);
    });
  }

  /** Deletes the link here first, then revokes it at Shiply. Shiply may be offline. */
  unlink(member: string): Effect.Effect<void, ShiplyFailed> {
    return this.#effect(async () => {
      this.#cancelPending(member);
      this.#linkFailure.delete(member);
      this.#bump(member);
      this.#offline.delete(member);
      this.#unlinked.add(member);
      const record = this.store.get(member);
      try {
        await Effect.runPromise(this.store.set(member, null));
        this.#unlinked.delete(member);
      } finally {
        this.#changed(member);
        if (record?.refreshToken) await this.#revoke(record.refreshToken);
      }
    });
  }

  /**
   * One authorized call with the link of `member`. It refreshes the access token when it ends soon
   * or when Shiply says that it expired. An answer of status 400 or more fails.
   */
  async call(
    member: string,
    options: Omit<ShiplyRequestOptions, "token">,
    existingIncluded = false,
  ): Promise<ShiplyResponse> {
    const response = await this.#authorized(
      member,
      async (token) => {
        const answer = await this.api.send({ ...options, token });
        return { status: answer.status, answer, failure: answer.status >= 400 ? responseFailure(answer) : null };
      },
      undefined,
      existingIncluded,
    );
    return response.answer;
  }

  /** The event stream of a member. The caller cancels the response. */
  async open(member: string, options: { path: string; signal: AbortSignal }): Promise<Response> {
    const opened = await this.#authorized(
      member,
      async (token) => {
        const answer = await this.api.stream({
          method: "GET",
          path: options.path,
          token,
          signal: options.signal,
          headers: { accept: "text/event-stream" },
        });
        if (answer.status === 200) return { status: 200, answer, failure: null };
        const bytes = await Effect.runPromise(
          readLimitedBody(answer, SHIPLY_MAX_JSON_BYTES, () =>
            shiplyFailure("NETWORK", sourceText("error.shiply.offline")),
          ),
        );
        return {
          status: answer.status,
          answer,
          failure: responseFailure({ status: answer.status, headers: answer.headers, bytes }),
        };
      },
      (result) => void result.answer.body?.cancel().catch(() => undefined),
    );
    return opened.answer;
  }

  async #authorized<T extends { status: number; failure: ShiplyFailed | null }>(
    member: string,
    run: (token: string) => Promise<T>,
    dispose?: (result: T) => void,
    existingIncluded = false,
  ): Promise<T> {
    const generation = this.#generationOf(member);
    const included = this.#includedSource(member, existingIncluded);
    if (existingIncluded && !included) throw this.#notLinked();
    if (included) {
      const send = async (token: string) => {
        this.#checkGeneration(member, generation);
        if (this.#includedSource(member, existingIncluded)?.identity !== included.identity) throw this.#notLinked();
        const result = await run(token);
        if (
          this.#generationOf(member) !== generation ||
          this.#includedSource(member, existingIncluded)?.identity !== included.identity
        ) {
          dispose?.(result);
          throw this.#notLinked();
        }
        return result;
      };
      const token = await this.#included.token(member, included.identity);
      let result = await send(token);
      if (result.failure?.status === 401 && result.failure.code === "TOKEN_EXPIRED")
        result = await send(await this.#included.token(member, included.identity, token));
      if (result.failure) throw result.failure;
      return result;
    }
    const send = async (record: ShiplyLinkRecord) => {
      this.#checkGeneration(member, generation);
      const result = await run(record.accessToken);
      if (this.#generationOf(member) !== generation) {
        dispose?.(result);
        throw this.#notLinked();
      }
      return result;
    };
    try {
      let record = await this.#fresh(member, false);
      let result = await send(record);
      if (result.failure?.status === 401 && result.failure.code === "TOKEN_EXPIRED") {
        record = await this.#fresh(member, true, record.accessToken);
        result = await send(record);
      }
      if (result.failure) {
        if (result.failure.status === 401) await this.#refused(member, generation, result.failure.code);
        throw result.failure;
      }
      this.#online(member);
      return result;
    } catch (error) {
      if (this.#generationOf(member) === generation && error instanceof ShiplyFailed && isTransient(error))
        this.#unreachable(member);
      throw error;
    }
  }

  /** Stops every poll. The links stay. */
  readonly stop = (): void => {
    this.#included.stop();
    for (const member of new Set([...this.#pending.keys(), ...this.#linkStarting.keys()])) this.#cancelPending(member);
  };

  async #fresh(member: string, force: boolean, usedToken?: string): Promise<ShiplyLinkRecord> {
    if (this.#unlinked.has(member)) throw this.#notLinked();
    const running = this.#refreshing.get(member);
    if (running) return running;
    const record = this.store.get(member);
    if (!record) throw this.#notLinked();
    if (record.reconnectReason !== null) throw shiplyFailure("RECONNECT", record.reconnectReason, 401);
    // A call that another call already refreshed for uses the new token and does not refresh again.
    if (force && usedToken !== undefined && record.accessToken !== usedToken) return record;
    if (!force && record.accessExpiresAt - this.#now() > REFRESH_EARLY_MS) return record;
    const refresh = this.#refresh(member, record).finally(() => this.#refreshing.delete(member));
    this.#refreshing.set(member, refresh);
    return refresh;
  }

  async #refresh(member: string, record: ShiplyLinkRecord): Promise<ShiplyLinkRecord> {
    const generation = this.#generationOf(member);
    const exchange = () =>
      this.api.send({
        method: "POST",
        path: "/link/token",
        json: { grant_type: "refresh_token", refresh_token: record.refreshToken },
      });
    // Shiply keeps the old refresh token for 60 seconds, so one more try gets a lost answer back.
    let response = await exchange().catch(exchange);
    if (response.status >= 500) response = await exchange();
    if (response.status !== 200) {
      const failure = responseFailure(response);
      if (!isTransient(failure)) await this.#refused(member, generation, failure.code);
      throw failure;
    }
    const next = this.#tokens(parseJson(response), record);
    if (this.#generationOf(member) !== generation) {
      await this.#revoke(next.refreshToken);
      throw this.#notLinked();
    }
    await Effect.runPromise(this.store.set(member, next));
    this.#checkGeneration(member, generation);
    return next;
  }

  /** Shiply refused the link. Keep who it was, drop the tokens, and say why. */
  async #refused(member: string, generation: number, code: string): Promise<void> {
    const record = this.store.get(member);
    if (!record || record.reconnectReason !== null || this.#generationOf(member) !== generation) return;
    const reason = sourceText(code === "LINK_REVOKED" ? "error.shiply.linkRevoked" : "error.shiply.linkExpired");
    await Effect.runPromise(
      this.store.set(member, {
        ...record,
        accessToken: "",
        refreshToken: "",
        accessExpiresAt: 0,
        reconnectReason: reason,
      }),
    ).catch(() => logger.warn("A refused Shiply link could not be saved."));
    this.#changed(member);
  }

  #tokens(body: DynamicRecord, previous: ShiplyLinkRecord | null): ShiplyLinkRecord {
    const access = body.access_token;
    const refresh = body.refresh_token;
    if (typeof access !== "string" || typeof refresh !== "string" || !access || !refresh)
      throw shiplyFailure("BAD_ANSWER", sourceText("error.shiply.badAnswer"), 200);
    registerSecretValues([access, refresh]);
    const link = isDynamicRecord(body.link) ? body.link : {};
    const value = (input: unknown, fallback: string) => (typeof input === "string" ? input.slice(0, 320) : fallback);
    const linkId = value(link.id, previous?.linkId ?? "");
    if (!linkId || (previous && previous.linkId !== linkId))
      throw shiplyFailure("BAD_ANSWER", sourceText("error.shiply.badAnswer"), 200);
    return {
      accessToken: access,
      refreshToken: refresh,
      accessExpiresAt: this.#now() + seconds(body.expires_in, 3_600) * 1_000,
      scope: value(body.scope, previous?.scope ?? ""),
      linkId,
      name: value(link.name, previous?.name ?? ""),
      email: value(link.email, previous?.email ?? ""),
      reconnectReason: null,
    };
  }

  async #poll(member: string, pending: Pending, deviceCode: string, interval: number): Promise<void> {
    const wait = this.#options.wait ?? waitFor;
    let delay = interval;
    let failure: string | null = sourceText("error.shiply.codeExpired");
    while (!pending.abort.signal.aborted && this.#now() < pending.expiresAt) {
      await wait(delay * 1_000, pending.abort.signal);
      if (pending.abort.signal.aborted) return;
      if (this.#now() >= pending.expiresAt) break;
      let response: ShiplyResponse;
      try {
        response = await this.api.send({
          method: "POST",
          path: "/link/token",
          json: { grant_type: "device_code", device_code: deviceCode },
        });
      } catch {
        continue;
      }
      if (response.status === 200) {
        try {
          const record = this.#tokens(parseJson(response), null);
          if (pending.abort.signal.aborted) return await this.#revoke(record.refreshToken);
          this.#bump(member);
          this.#offline.delete(member);
          try {
            await Effect.runPromise(this.store.set(member, record));
          } catch (error) {
            await this.#revoke(record.refreshToken);
            throw error;
          }
          if (pending.abort.signal.aborted) {
            if (this.store.get(member) === record) await Effect.runPromise(this.store.set(member, null));
            await this.#revoke(record.refreshToken);
            return;
          }
          this.#unlinked.delete(member);
          failure = null;
        } catch {
          failure = sourceText("error.shiply.linkFailed");
        }
        break;
      }
      if (response.status >= 500 || response.status === 429) continue;
      const code = responseFailure(response).code;
      if (code === "authorization_pending") continue;
      if (code === "slow_down") {
        delay += 5;
        continue;
      }
      failure = sourceText(code === "access_denied" ? "error.shiply.linkDenied" : "error.shiply.codeExpired");
      break;
    }
    if (this.#pending.get(member) !== pending) return;
    this.#pending.delete(member);
    if (failure) this.#linkFailure.set(member, failure);
    this.#changed(member);
  }

  async #revoke(token: string): Promise<void> {
    await this.api
      .send({ method: "POST", path: "/link/revoke", json: { token }, timeoutMs: 10_000 })
      .catch(() => logger.warn("Shiply did not confirm the removal of a link."));
  }

  #cancelPending(member: string): boolean {
    const starting = this.#linkStarting.get(member);
    const pending = this.#pending.get(member);
    starting?.abort();
    pending?.abort.abort();
    this.#linkStarting.delete(member);
    this.#pending.delete(member);
    return starting !== undefined || pending !== undefined;
  }

  #online(member: string): void {
    if (this.#offline.delete(member)) this.#changed(member);
  }

  #unreachable(member: string): void {
    if (!this.linked(member) || this.#offline.has(member)) return;
    this.#offline.add(member);
    this.#changed(member);
  }

  #verificationUrl(value: string): string | null {
    try {
      const url = new URL(value);
      const allowed = url.origin === STUDIO_ORIGIN || url.origin === this.api.origin;
      return allowed && !url.username && !url.password && url.pathname === "/dashboard" ? url.href : null;
    } catch {
      return null;
    }
  }

  #notLinked(): ShiplyFailed {
    return shiplyFailure("NOT_LINKED", sourceText("error.shiply.notLinked"), 401);
  }

  #checkGeneration(member: string, generation: number): void {
    if (this.#generationOf(member) !== generation) throw this.#notLinked();
  }

  #generationOf(member: string): number {
    return this.#generation.get(member) ?? 0;
  }

  #bump(member: string): void {
    this.#generation.set(member, this.#generationOf(member) + 1);
  }

  #changed(member: string): void {
    for (const listener of this.#listeners) listener(member);
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  #effect<A>(run: () => Promise<A>): Effect.Effect<A, ShiplyFailed> {
    return Effect.tryPromise({ try: run, catch: toShiplyFailed });
  }
}

export function toShiplyFailed(error: unknown): ShiplyFailed {
  if (error instanceof ShiplyFailed) return error;
  logger.warn("A Shiply operation failed.", { error: error instanceof Error ? error.name : typeof error });
  return shiplyFailure("INTERNAL", sourceText("error.shiply.failed"));
}

function seconds(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
