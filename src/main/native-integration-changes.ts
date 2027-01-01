import { createPokebotsLogger } from "@pokebots/logging";
import { Effect } from "effect";
import type { RuntimeRefreshReason } from "../backend/agent/thread-lifecycle";
import type { AgentLifecycleFailed } from "../backend/agent-service";
import type { AccountIntegration, IntegrationHolder, NativeIntegrationAccess } from "./native-integration-access";

/*
 * What a change of the account integrations does to the provider sessions of the agents. A removed
 * access closes them at once. Tools that are unavailable for now, or new, wait for background work.
 */

const logger = createPokebotsLogger("native-integrations");

const INTEGRATIONS: readonly AccountIntegration[] = ["brain", "rooms", "computer"];

export interface NativeIntegrationCheckOptions {
  access: Pick<NativeIntegrationAccess, "holder" | "revoked">;
  agents: {
    refreshAllAgentRuntimes(reason: RuntimeRefreshReason): Effect.Effect<void, AgentLifecycleFailed>;
    restoreUnavailableRuntimes(): Effect.Effect<void, AgentLifecycleFailed>;
  };
}

/**
 * A check to run after each possible change. It answers `null` when nothing changed, else the work
 * on the sessions. Sessions are marked when the Effect runs, in the order of the checks.
 */
export function createNativeIntegrationCheck({
  access,
  agents,
}: NativeIntegrationCheckOptions): () => Effect.Effect<void, AgentLifecycleFailed> | null {
  /** The access that the sessions were started with. An unavailable one stays until it is revoked. */
  const held = new Map(INTEGRATIONS.map((integration) => [integration, access.holder(integration)]));
  const unavailable = new Set<AccountIntegration>();

  return () => {
    let revoked = false;
    let added = false;
    let lost = false;
    let restored = false;
    for (const integration of INTEGRATIONS) {
      const before = held.get(integration) ?? null;
      const now = access.holder(integration);
      if (before && (access.revoked(before) || otherAccount(before, now))) {
        revoked = true;
        held.set(integration, now);
        unavailable.delete(integration);
      } else if (!now) {
        if (before && !unavailable.has(integration)) {
          unavailable.add(integration);
          lost = true;
        }
      } else if (!before) {
        held.set(integration, now);
        added = true;
      } else {
        restored = unavailable.delete(integration) || restored;
        // A key that stands in for a lapsed account keeps the account, so its sign-out still counts.
        if (now.via !== "key" || before.via === "key") held.set(integration, now);
      }
    }
    if (!revoked && !added && !lost && !restored) return null;
    logger.info("The Pokebots account integrations changed.", { revoked, added, lost, restored });
    if (revoked) return agents.refreshAllAgentRuntimes("revoked");
    const work: Effect.Effect<void, AgentLifecycleFailed>[] = [];
    if (restored && unavailable.size === 0) work.push(agents.restoreUnavailableRuntimes());
    if (added || (restored && unavailable.size > 0)) work.push(agents.refreshAllAgentRuntimes("changed"));
    if (lost) work.push(agents.refreshAllAgentRuntimes("unavailable"));
    return Effect.all(work, { discard: true });
  };
}

function otherAccount(before: IntegrationHolder, now: IntegrationHolder | null): boolean {
  return before.via !== "key" && now !== null && now.via !== "key" && now.accountId !== before.accountId;
}

/**
 * The reason for a change of a tool set that the app builds itself, such as Computer Use or GitHub:
 * `changed` when entries were only added, else `revoked`.
 */
export function trackToolAdditions(read: () => readonly string[]): () => RuntimeRefreshReason {
  let before = read();
  return () => {
    const now = read();
    const onlyAdded = now.length > before.length && before.every((entry) => now.includes(entry));
    before = now;
    return onlyAdded ? "changed" : "revoked";
  };
}
