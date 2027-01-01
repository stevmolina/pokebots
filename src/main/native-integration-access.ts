import type {
  IntegrationFailureReason,
  IntegrationStatus,
  IntegrationStatusEntry,
  IntegrationStatusState,
} from "@pokebots/contracts/ipc";
import { createPokebotsLogger, registerSecretValue } from "@pokebots/logging";
import { Effect, Redacted, Semaphore } from "effect";
import type { IntegrationCredential } from "../backend/integration-credential";
import type { NativeIntegration, NativeIntegrationSource } from "../backend/native-integrations";
import type { CentralAuthManager } from "./central-auth-manager";
import type { IntegrationAudience } from "./integration-credentials";
import type { JoinedIntegrationAccess } from "./joined-integration-access";
import { currentIntegrationCredential } from "./local-integration-credential";

const logger = createPokebotsLogger("native-integrations");

/** An account token lasts 5 minutes. A cached one is used for 4, so a request never carries a stale one. */
const CACHED_TOKEN_MS = 4 * 60_000;

export type AccountIntegration = IntegrationAudience;

/** Where the access of an integration comes from: an account, or the host's Agent Computer key. */
export type IntegrationHolder =
  | { via: "local"; accountId: string }
  | { via: "owner"; accountId: string; memberId: string }
  | { via: "key" };

type Outcome = { ok: true } | { ok: false; reason: IntegrationFailureReason };

interface CachedToken {
  /** Whose token it is: the signed-in person here, or the server owner. A change drops the token. */
  identity: string;
  token: Redacted.Redacted<string>;
  expiresAt: number;
}

export interface NativeIntegrationAccessOptions {
  auth: Pick<CentralAuthManager, "getState" | "requestIntegrationBearer" | "integrationAccountsAvailable">;
  /**
   * The joined-server path (`JoinedIntegrationAccess`), or `null` when this build's account service has
   * no integrations. On a server, nobody signs in to the host itself: the owner's client gives the host
   * a grant when it connects, and the host exchanges that grant for the owner's tokens.
   */
  joined: () =>
    | (Pick<JoinedIntegrationAccess, "credentialForMember" | "hasMemberGrant"> &
        Partial<Pick<JoinedIntegrationAccess, "memberGrantRevoked">>)
    | null;
  /** The owner of this server and the owner's account, or `null` (a desktop, or an owner with no account). */
  owner: () => { memberId: string; accountId: string } | null;
  /** Whether this host has an Agent Computer API key of its own. */
  computerKey?: () => boolean;
  now?: () => number;
}

/**
 * The Pokebots account tokens of this host for Second Brain, Rooms and Agent Computer, and whether
 * each one works now.
 *
 * Whose account: the person signed in to Pokebots on this computer, or, on a server with nobody
 * signed in, the server owner through the grant that the owner's client gave. A token is cached for 4
 * of its 5 minutes, and a refusal drops it, so the next request asks for a new one.
 *
 * The status keeps the last failure of each integration, so a screen can say "Reconnect" rather than
 * the failure staying in the log only.
 */
export class NativeIntegrationAccess implements NativeIntegrationSource {
  readonly #options: NativeIntegrationAccessOptions;
  readonly #now: () => number;
  readonly #tokens = new Map<AccountIntegration, CachedToken>();
  readonly #locks = new Map<AccountIntegration, Semaphore.Semaphore>();
  readonly #failures = new Map<AccountIntegration, { reason: IntegrationFailureReason; at: number }>();
  /** The last log line of each integration, so a failure that repeats each minute is logged once. */
  readonly #logged = new Map<AccountIntegration, string>();

  constructor(options: NativeIntegrationAccessOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /** The account credential of `integration` now, or `undefined` when no account token can be had. */
  credential<Audience extends AccountIntegration>(integration: Audience): IntegrationCredential<Audience> | undefined {
    const source = this.#source(integration);
    if (!source) return undefined;
    return {
      audience: integration,
      bearer: this.#bearer(integration).pipe(
        Effect.flatMap((token) =>
          token ? Effect.succeed(token) : Effect.fail(new Error("Pokebots integration token unavailable.")),
        ),
      ),
    };
  }

  available(integration: AccountIntegration): boolean {
    return this.#source(integration) !== null;
  }

  holder(integration: AccountIntegration): IntegrationHolder | null {
    const source = this.#source(integration);
    if (source) return source.holder;
    return integration === "computer" && this.#options.computerKey?.() === true ? { via: "key" } : null;
  }

  account(integration: AccountIntegration): string | null {
    const holder = this.holder(integration);
    return holder && holder.via !== "key" ? holder.accountId : null;
  }

  /**
   * Whether the access that `holder` gave is taken away: a sign-out, another account, a removed
   * key, or a grant that a person or the account service removed. A health answer, a sign-in that
   * loads or has an error, a lost connection and a grant that lapsed are not: access can return.
   */
  revoked(holder: IntegrationHolder): boolean {
    if (holder.via === "key") return this.#options.computerKey?.() !== true;
    if (holder.via === "local") {
      const state = this.#options.auth.getState();
      if (state.status === "signed_in") return state.user.id !== holder.accountId;
      return state.status !== "loading" && state.status !== "error";
    }
    const owner = this.#options.owner();
    if (!owner || owner.memberId !== holder.memberId || owner.accountId !== holder.accountId) return true;
    return this.#options.joined()?.memberGrantRevoked?.(owner) === true;
  }

  bearer(integration: NativeIntegration): Effect.Effect<string | null> {
    return this.#bearer(integration).pipe(Effect.map((token) => (token ? Redacted.value(token) : null)));
  }

  refresh(integration: NativeIntegration, rejected: string): Effect.Effect<string | null> {
    return Effect.suspend(() => {
      const cached = this.#tokens.get(integration);
      if (cached && Redacted.value(cached.token) === rejected) this.#tokens.delete(integration);
      return this.bearer(integration).pipe(
        Effect.tap((token) =>
          Effect.sync(() => {
            // The server refused the token, and the account service gave the same one again.
            // A failed exchange already reported `token`.
            if (token === rejected) this.report(integration, { ok: false, reason: "rejected" });
          }),
        ),
      );
    });
  }

  report(integration: AccountIntegration, outcome: Outcome): void {
    if (outcome.ok) {
      this.#failures.delete(integration);
      this.#logged.delete(integration);
      return;
    }
    this.#failures.set(integration, { reason: outcome.reason, at: this.#now() });
    if (this.#logged.get(integration) === outcome.reason) return;
    this.#logged.set(integration, outcome.reason);
    logger.warn("A Pokebots account integration failed.", { integration, reason: outcome.reason });
  }

  /** Forgets the cached tokens and failures, after a sign-out or an account change. */
  clear(): void {
    this.#tokens.clear();
    this.#failures.clear();
    this.#logged.clear();
  }

  status(): IntegrationStatus {
    const integrations: AccountIntegration[] = ["brain", "rooms", "computer"];
    return { integrations: integrations.map((integration) => this.#entry(integration)) };
  }

  #entry(integration: AccountIntegration): IntegrationStatusEntry {
    const keyed = integration === "computer" && this.#options.computerKey?.() === true;
    const reachable = keyed || this.#source(integration) !== null;
    // A failure of an account that is signed out now is not news: the state says signed out.
    const failure = reachable ? this.#failures.get(integration) : undefined;
    const state: IntegrationStatusState = failure
      ? "error"
      : reachable
        ? "connected"
        : this.#options.auth.integrationAccountsAvailable()
          ? "signedOut"
          : "unavailable";
    return {
      integration,
      state,
      ...(failure ? { reason: failure.reason, failedAt: failure.at } : {}),
    };
  }

  /**
   * Where a token for `integration` comes from now, or `null`. The person signed in here first; then,
   * on a server, the owner's grant.
   */
  #source(
    integration: AccountIntegration,
  ): { identity: string; holder: IntegrationHolder; credential: IntegrationCredential<AccountIntegration> } | null {
    const { auth, owner } = this.#options;
    if (!auth.integrationAccountsAvailable()) return null;
    const local = currentIntegrationCredential(auth, integration);
    const state = auth.getState();
    if (local && state.status === "signed_in")
      return {
        identity: `local:${state.user.id}`,
        holder: { via: "local", accountId: state.user.id },
        credential: local,
      };
    const member = owner();
    const joined = this.#options.joined();
    if (!joined || !member || !joined.hasMemberGrant(member)) return null;
    return {
      identity: `owner:${member.memberId}:${member.accountId}`,
      holder: { via: "owner", accountId: member.accountId, memberId: member.memberId },
      credential: joined.credentialForMember(member, { audience: integration }),
    };
  }

  #lock(integration: AccountIntegration): Semaphore.Semaphore {
    let lock = this.#locks.get(integration);
    if (!lock) {
      lock = Semaphore.makeUnsafe(1);
      this.#locks.set(integration, lock);
    }
    return lock;
  }

  /** One token exchange at a time for each integration, so a burst of MCP requests asks once. */
  #bearer(integration: AccountIntegration): Effect.Effect<Redacted.Redacted<string> | null> {
    return this.#lock(integration).withPermit(
      Effect.gen({ self: this }, function* () {
        const source = this.#source(integration);
        if (!source) {
          this.#tokens.delete(integration);
          return null;
        }
        const cached = this.#tokens.get(integration);
        if (cached && cached.identity === source.identity && cached.expiresAt > this.#now()) return cached.token;
        const token = yield* source.credential.bearer.pipe(
          Effect.map((value): Redacted.Redacted<string> | null => value),
          Effect.orElseSucceed(() => null),
        );
        if (!token) {
          this.#tokens.delete(integration);
          this.report(integration, { ok: false, reason: "token" });
          return null;
        }
        registerSecretValue(Redacted.value(token));
        // The source can go during the exchange: a call of the old account then gets no token.
        if (this.#source(integration)?.identity !== source.identity) return null;
        this.#tokens.set(integration, {
          identity: source.identity,
          token,
          expiresAt: this.#now() + CACHED_TOKEN_MS,
        });
        // A token clears an earlier token failure. A refusal of the server stays until a call works.
        if (this.#failures.get(integration)?.reason === "token") this.report(integration, { ok: true });
        return token;
      }),
    );
  }
}
