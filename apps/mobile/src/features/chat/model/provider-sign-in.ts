import { agentProviderName } from "@pokebots/contracts/agent-providers";
import type { AgentProviderId } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/mobile";

/**
 * The rules of the Connect card that a chat shows for an expired AI provider sign-in. A host sends
 * the failure as English source text, so the card matches that text, also in the reader's language.
 * A host that sends other words keeps the plain error text.
 */

function matches(error: string, message: string, localize: (text: string) => string): boolean {
  return error === message || error === localize(message);
}

/** Whether the home server's own sign-in of the provider expired. OpenCode signs in with a key. */
export function isHomeSignInExpired(
  error: string,
  provider: AgentProviderId,
  localize: (text: string) => string,
): boolean {
  if (provider === "opencode") return false;
  return matches(
    error,
    sourceText("error.provider.signInExpired", { provider: agentProviderName(provider) }),
    localize,
  );
}

/** Whether the sign-in of `machine`, a runner, expired. The home sign-in does not fix that one. */
export function isRunnerSignInExpired(
  error: string,
  provider: AgentProviderId,
  machine: string,
  localize: (text: string) => string,
): boolean {
  return matches(
    error,
    sourceText("error.agent.runnerSignInExpired", { machine, provider: agentProviderName(provider) }),
    localize,
  );
}

/**
 * What the newest failure offers. `connect` is the button. `ask-admin` and `computer` are a plain
 * sentence. `text` keeps the error text: the provider is available again, or the phone cannot tell.
 */
export type SignInAccess = "connect" | "ask-admin" | "computer" | "text";

export function signInAccess(input: {
  /** The member's role can sign the server in. */
  administers: boolean;
  /** `canManageProviders`: the role, and a host that is online and serves the providers. */
  canManage: boolean;
  /** The provider's row, once the host's status arrived. */
  row: { state: string | undefined; canSignIn: boolean; runtimeReady: boolean } | null;
}): SignInAccess {
  if (!input.administers) return "ask-admin";
  if (!input.canManage || !input.row?.state || input.row.state === "available") return "text";
  return input.row.canSignIn && input.row.runtimeReady ? "connect" : "computer";
}

const CLIENT_MESSAGE_ID = /^[a-zA-Z0-9_-]{1,128}$/u;

/**
 * The `clientMessageId` of the second run of a failed message. It comes from the failed message, so
 * every device of this person sends the same one, and the host stores it once.
 */
export function signInResendId(failedMessageId: string): string | null {
  const id = `sign-in-resend-${failedMessageId}`;
  return CLIENT_MESSAGE_ID.test(id) ? id : null;
}

/** `auto` runs the message again, `tap` offers Send again, and `none` leaves it to the person. */
export type SignInResendMode = "auto" | "tap" | "none";

export function signInResendMode(input: {
  /** Nothing follows the message: no newer message, and no work of its turn. */
  isLastRow: boolean;
  /** A turn runs, or a message waits on this phone or in the queue. */
  busy: boolean;
  /** The reader wrote it. */
  own: boolean;
  /** The phone cannot upload the files of a sent message again. */
  hasFiles: boolean;
  canSend: boolean;
  /** `canRetryMessage`: the host stores a repeated `clientMessageId` once. */
  repeatSafe: boolean;
  id: string | null;
}): SignInResendMode {
  if (!input.isLastRow || input.busy || !input.own || input.hasFiles || !input.canSend || !input.id) return "none";
  return input.repeatSafe ? "auto" : "tap";
}

/**
 * `connected` is a sign-in that ended well and that no card acted on yet. `done` shows Connected,
 * and `resent` also says that the message runs again.
 */
export type SignInPhase = "started" | "connected" | "done" | "resent";

/** The sign-ins that a card started, for this run of the app only: after a restart nothing resends. */
export function createSignInAttempts() {
  const phases = new Map<string, SignInPhase>();
  const listeners = new Set<() => void>();
  function set(key: string, phase: SignInPhase) {
    phases.set(key, phase);
    for (const notify of listeners) notify();
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    phase: (key: string) => phases.get(key),
    start(key: string) {
      set(key, "started");
    },
    /** The sign-in page reports that the sign-in it ran for `key` ended well. */
    succeed(key: string) {
      if (phases.get(key) === "started") set(key, "connected");
    },
    /** True once for each successful sign-in: the caller then acts on it. */
    claim(key: string): boolean {
      if (phases.get(key) !== "connected") return false;
      set(key, "done");
      return true;
    },
    resent(key: string) {
      set(key, "resent");
    },
  };
}

export const signInAttempts = createSignInAttempts();
