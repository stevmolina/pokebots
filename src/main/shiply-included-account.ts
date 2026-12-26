import { registerSecretValue } from "@pokebots/logging";
import { Effect, Redacted } from "effect";
import { includedShiplyFailure, parseJson, responseFailure, type ShiplyApi, ShiplyFailed } from "./shiply-api";

export interface ShiplyIncludedSource {
  /** Changes when the eligible account or authenticated connection changes. */
  identity: string;
  proof: Effect.Effect<Redacted.Redacted<string>, Error>;
}

interface IncludedToken {
  identity: string;
  token: string;
  expiresAt: number;
}

const REFRESH_EARLY_MS = 15_000;
const CACHE_LIMIT = 128;

export function includedDisabled() {
  const failure = includedShiplyFailure("INCLUDED_DISABLED", 503);
  if (!failure) throw new Error("Missing included device error.");
  return failure;
}

/** One memory-only bearer per member and trusted authentication context. */
export class ShiplyIncludedAccount {
  readonly #tokens = new Map<string, IncludedToken>();
  readonly #pending = new Map<string, Promise<IncludedToken>>();
  #stopped = false;

  constructor(
    private readonly api: ShiplyApi,
    private readonly source: (member: string) => ShiplyIncludedSource | null,
    private readonly now: () => number,
  ) {}

  async token(member: string, identity: string, rejected?: string): Promise<string> {
    const source = this.source(member);
    if (this.#stopped || source?.identity !== identity) throw includedDisabled();
    const cached = this.#tokens.get(member);
    if (cached?.identity === identity && cached.expiresAt > this.now() + REFRESH_EARLY_MS && cached.token !== rejected)
      return cached.token;
    this.#tokens.delete(member);
    const key = JSON.stringify([member, identity]);
    const pending = this.#pending.get(key) ?? this.#exchange(member, source).finally(() => this.#pending.delete(key));
    this.#pending.set(key, pending);
    return (await pending).token;
  }

  stop(): void {
    this.#stopped = true;
    this.#tokens.clear();
  }

  async #exchange(member: string, source: ShiplyIncludedSource): Promise<IncludedToken> {
    const proof = await Effect.runPromise(source.proof).catch((error: unknown) => {
      throw error instanceof ShiplyFailed ? error : includedDisabled();
    });
    this.#check(member, source);
    const response = await this.api.send({
      method: "POST",
      path: "/link/included",
      json: { proof: Redacted.value(proof) },
      maxBytes: 16_384,
      timeoutMs: 10_000,
    });
    this.#check(member, source);
    if (response.status !== 200) throw responseFailure(response);
    const body = parseJson(response);
    const token = body.access_token;
    const seconds = body.expires_in;
    if (
      typeof token !== "string" ||
      token.length > 8192 ||
      !/^[A-Za-z0-9._~+/-]+=*$/u.test(token) ||
      body.token_type !== "Bearer" ||
      typeof seconds !== "number" ||
      !Number.isInteger(seconds) ||
      seconds <= 0 ||
      seconds > 300
    )
      throw includedDisabled();
    registerSecretValue(token);
    const record = { identity: source.identity, token, expiresAt: this.now() + seconds * 1000 };
    for (const [memberKey, cached] of this.#tokens) {
      if (cached.expiresAt <= this.now()) this.#tokens.delete(memberKey);
    }
    const oldest = this.#tokens.keys().next().value;
    if (this.#tokens.size >= CACHE_LIMIT && oldest !== undefined) this.#tokens.delete(oldest);
    this.#tokens.set(member, record);
    return record;
  }

  #check(member: string, source: ShiplyIncludedSource): void {
    if (this.#stopped || this.source(member)?.identity !== source.identity) throw includedDisabled();
  }
}
