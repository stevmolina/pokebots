import type { IntegrationProfile } from "@pokebots/contracts/team-protocol/pokebots-integrations-v1";
import { Effect, Redacted, Semaphore } from "effect";
import type { IntegrationCredential } from "../backend/integration-credential";
import type { CentralAuthManager } from "./central-auth-manager";
import { type IntegrationAudience, localIntegrationCredential } from "./integration-credentials";

const CACHED_BEARER_TTL_MS = 4 * 60_000;

export interface CachedIntegrationCredential<Audience extends IntegrationAudience = IntegrationAudience>
  extends IntegrationCredential<Audience> {
  invalidate: (token: string) => void;
}

export function currentIntegrationCredential<Audience extends IntegrationAudience>(
  auth: Pick<CentralAuthManager, "getState" | "requestIntegrationBearer" | "integrationAccountsAvailable">,
  audience: Audience,
  profile?: IntegrationProfile,
) {
  if (!auth.integrationAccountsAvailable()) return undefined;
  const state = auth.getState();
  return state.status === "signed_in"
    ? localIntegrationCredential(auth, state.user.id, {
        audience,
        ...(profile ? { profile } : {}),
      })
    : undefined;
}

/**
 * Per-account in-memory bearer cache for long-lived background loops such as bridged channels.
 * Clears automatically when the host signs out or switches account, and exposes `invalidate`
 * so a 401 forces a single fresh token exchange.
 */
export function createCachedIntegrationCredential<Audience extends IntegrationAudience>(
  auth: Pick<CentralAuthManager, "getState" | "requestIntegrationBearer" | "integrationAccountsAvailable">,
  audience: Audience,
  profile?: IntegrationProfile,
): {
  current: () => CachedIntegrationCredential<Audience> | undefined;
  clear: () => void;
} {
  const lock = Semaphore.makeUnsafe(1);
  let cached: { userId: string; token: Redacted.Redacted<string>; expiresAt: number } | null = null;
  let generation = 0;

  const clear = () => {
    generation += 1;
    cached = null;
  };

  return {
    clear,
    current() {
      if (!auth.integrationAccountsAvailable()) {
        clear();
        return undefined;
      }
      const state = auth.getState();
      if (state.status !== "signed_in") {
        clear();
        return undefined;
      }
      const userId = state.user.id;
      if (cached && cached.userId !== userId) clear();
      return {
        audience,
        invalidate(rejectedToken: string) {
          if (cached && cached.userId === userId && Redacted.value(cached.token) === rejectedToken) {
            clear();
          }
        },
        bearer: lock.withPermit(
          Effect.gen(function* () {
            const startedGen = generation;
            const live = auth.getState();
            if (!auth.integrationAccountsAvailable() || live.status !== "signed_in" || live.user.id !== userId) {
              clear();
              return yield* Effect.fail(new Error("Integration credential unavailable."));
            }
            if (cached && cached.userId === userId && cached.expiresAt > Date.now()) {
              return cached.token;
            }
            const token = yield* auth.requestIntegrationBearer(userId, {
              audience,
              ...(profile ? { profile } : {}),
            });
            const after = auth.getState();
            if (
              generation === startedGen &&
              auth.integrationAccountsAvailable() &&
              after.status === "signed_in" &&
              after.user.id === userId
            ) {
              cached = { userId, token, expiresAt: Date.now() + CACHED_BEARER_TTL_MS };
            }
            return token;
          }),
        ),
      };
    },
  };
}
