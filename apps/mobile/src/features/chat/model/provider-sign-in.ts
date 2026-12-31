import { agentProviderName } from "@pokebots/contracts/agent-providers";
import {
  type AgentProviderId,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  type HostProviderAccounts,
  type ProviderSignInFailure,
} from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/mobile";

/**
 * The rules of the Connect card that a chat shows for an expired AI provider sign-in. The host's note
 * states the failure as a value (`providerSignInFailure`). The text matching below is only the legacy
 * fallback for a host that sends no note.
 */

function matches(error: string, message: string, localize: (text: string) => string): boolean {
  return error === message || error === localize(message);
}

/**
 * Whose sign-in a failed message ran into, or null for another error. The host's value decides. A
 * runner's sentence names the provider, and `isFailedRunner` then checks the machine.
 */
export function failedSignInScope(
  stated: ProviderSignInFailure | undefined,
  reason: string,
  provider: AgentProviderId,
  localize: (text: string) => string,
): ProviderSignInFailure["scope"] | null {
  if (provider === "opencode") return null;
  if (stated?.provider === provider) return stated.scope;
  if (legacyHomeSignInExpired(reason, provider, localize)) return "home";
  return reason.includes(agentProviderName(provider)) ? "runner" : null;
}

/** Whether `machine` is the computer whose sign-in failed the message. */
export function isFailedRunner(
  stated: ProviderSignInFailure | undefined,
  reason: string,
  provider: AgentProviderId,
  machine: { id: string; name: string },
  localize: (text: string) => string,
): boolean {
  if (stated?.provider === provider && stated.machineId) return stated.machineId === machine.id;
  return legacyRunnerSignInExpired(reason, provider, machine.name, localize);
}

/** Legacy: whether the text says that the home server's own sign-in expired. OpenCode signs in with a key. */
function legacyHomeSignInExpired(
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

/** Legacy: whether the text says that the sign-in of `machine`, a runner, expired. */
function legacyRunnerSignInExpired(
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

/**
 * The account that the chat's turns run on, or null when the phone cannot tell. The host does not send
 * it with the agent: only its list of accounts names the agents on an account after the first.
 */
export function signInAccountId(input: {
  agentId: string;
  /** The account that the session chose for itself. It runs on no other. */
  threadAccountId: string | undefined;
  /** The session runs on the agent's provider. On another one it uses that provider's own sign-in. */
  ownProvider: boolean;
  /** The host has accounts after the first (`provider-accounts-v1`). */
  hasAccounts: boolean;
  accounts: HostProviderAccounts | undefined;
}): string | null {
  if (input.threadAccountId) return input.threadAccountId;
  if (!input.ownProvider || !input.hasAccounts) return DEFAULT_PROVIDER_ACCOUNT_ID;
  if (!input.accounts) return null;
  return (
    input.accounts.agents.find((entry) => entry.agentId === input.agentId)?.accountId ?? DEFAULT_PROVIDER_ACCOUNT_ID
  );
}

/**
 * The sign-in page of an account after the first, as its settings page opens it. `text` keeps the error
 * text: the account is connected again, or the phone has no sign-in for it.
 */
export function accountSignInMethod(input: {
  state: string | undefined;
  /** An API key has no sign-in page. */
  keyAccount: boolean;
  /** The host relays this provider's browser sign-in. */
  relay: boolean;
  /** The host has the code sign-in for this provider. */
  code: boolean;
}): "relay" | "account-code" | "text" {
  if (!input.state || input.state === "connected" || input.keyAccount) return "text";
  if (input.relay) return "relay";
  return input.code && (input.state === "signed-out" || input.state === "error") ? "account-code" : "text";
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

/**
 * `tap` offers Send again, and `none` leaves the message to the person. The card never sends by itself:
 * a turn can run tools and write nothing, and the phone has no record that proves no step ran. The host
 * sends no trace, and the phone keeps progress lines in memory only.
 */
export type SignInResendMode = "tap" | "none";

export function signInResendMode(input: {
  /** Nothing follows the message: no newer message, and no answer of its turn. */
  isLastRow: boolean;
  /** A turn runs, or a message waits on this phone or in the queue. */
  busy: boolean;
  /** The reader wrote it. */
  own: boolean;
  /** The phone cannot upload the files of a sent message again. */
  hasFiles: boolean;
  canSend: boolean;
  id: string | null;
}): SignInResendMode {
  if (!input.isLastRow || input.busy || !input.own || input.hasFiles || !input.canSend || !input.id) return "none";
  return "tap";
}

/** `connected` shows Connected, and `resent` also says that the message runs again. */
export type SignInPhase = "started" | "connected" | "resent";

/** The sign-ins that a card started, for this run of the app only: after a restart no card says Connected. */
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
    resent(key: string) {
      set(key, "resent");
    },
  };
}

export const signInAttempts = createSignInAttempts();
