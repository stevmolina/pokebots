import {
  type AgentProviderId,
  type AgentProviderStatus,
  type AgentTask,
  agentProviderDescriptor,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  isKnownAgentProvider,
  type ServerSummary,
} from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import { ComposerSignInNotice, type ConnectCardAfter } from "@pokebots/ui/features/conversation/ComposerNotice";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, Show, untrack } from "solid-js";
import {
  legacySignInFailure,
  type ResendInput,
  type ResendSubject,
  resendClientMessageId,
  resendSubject,
  type SignInFailure,
  signInName,
  statedSignInFailure,
} from "./connect-card-model";
import type { ConversationProps, ThreadPlacement, ThreadSendResult } from "./conversation-types";
import { type PendingSendStore, pendingSendRetrySafe } from "./stores/pending-send-store";

/** How long "Connected" stays before the card leaves. */
const CONNECTED_MS = 5_000;

export interface ConnectCardChat extends ResendInput {
  /** Names the chat, so a sign-in that started in one chat never sends in another. */
  key: string;
  provider: AgentProviderId;
  status: AgentProviderStatus | undefined;
  /** The error of the failed turn, as the chat has it. */
  error: string | null | undefined;
  pending: readonly (ResendInput["pending"][number] & { error?: string | null; retrySafe?: boolean })[];
  /** The account of the provider that the chat runs on. */
  accountId: string;
  server: ServerSummary | undefined;
  placement: ThreadPlacement | undefined;
  /** Absent where this person cannot sign the provider in. */
  onSignIn?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onSignInWithCode?: ((provider: AgentProviderId) => void) | undefined;
  /** Signs one account in. Used for an account other than the provider's own sign-in. */
  onSignInAccount?: ((provider: AgentProviderId, accountId: string) => void | Promise<void>) | undefined;
  browserAlternative?: boolean | undefined;
  /** Runs the failed message again. Gives false when it did not go. */
  resend: (subject: ResendSubject) => Promise<boolean>;
  onShown?: (() => void) | undefined;
}

/** The provider's status with the state of one account in place of the main account's. */
function accountStatus(
  status: AgentProviderStatus,
  account: NonNullable<AgentProviderStatus["accounts"]>[number],
): AgentProviderStatus {
  const { connectionState: _mainAccount, ...shared } = status;
  return {
    ...shared,
    state: account.state === "connected" ? "available" : account.state === "error" ? "error" : "sign-in-required",
    ...(account.state === "connecting" || account.state === "checking" ? { connectionState: "connecting" } : {}),
    message: account.message,
  };
}

/**
 * The chat as its account sees it. An account other than the provider's own has its own status and its
 * own sign-in, so the card never signs the main account in for it.
 */
function onAccount(chat: ConnectCardChat | undefined): ConnectCardChat | undefined {
  if (!chat || chat.accountId === DEFAULT_PROVIDER_ACCOUNT_ID) return chat;
  const { accountId, onSignInAccount, status } = chat;
  const account = status?.accounts?.find((item) => item.id === accountId);
  return {
    ...chat,
    status: status && account ? accountStatus(status, account) : undefined,
    onSignIn: onSignInAccount ? (provider) => onSignInAccount(provider, accountId) : undefined,
    onSignInWithCode: undefined,
    browserAlternative: false,
  };
}

/** A sign-in that started from this card. */
interface Attempt {
  key: string;
  subject: ResendSubject | null;
  /** What reported the failure at the click, so the same report does not bring the card back. */
  seen: readonly string[];
  /** The provider was seen not ready, so that a later `available` is the end of this sign-in. */
  waited: boolean;
  connecting: boolean;
  failure?: string | undefined;
  after?: ConnectCardAfter | undefined;
  hidden?: boolean | undefined;
}

/**
 * The sign-in card of one chat view. It decides when the card shows, and runs the failed message again
 * once, after a sign-in that started from the card.
 *
 * `handles` says that the card states this error, so the chat shows no second error for it.
 */
export function createConnectCard(source: () => ConnectCardChat | undefined) {
  const { t, sourceText: localize } = useText();
  const [attempt, setAttempt] = createSignal<Attempt | null>(null);
  const chat = createMemo(() => onAccount(source()));

  /** The failure that the chat reports now, and each thing that reports it. */
  const failure = createMemo(() => {
    const current = chat();
    const none: string[] = [];
    if (!current) return { value: null, signals: none };
    const last = current.messages.at(-1);
    const note = last?.actionMarker?.kind === "sign-in-failure" ? last.actionMarker : null;
    // The host's note states the failure as a value. It wins over each sentence that says the same.
    const stated =
      note?.failure && note.failure.provider === current.provider
        ? statedSignInFailure(note.failure, note.text, current.placement?.machines ?? [], localize)
        : null;
    const reports = [
      { id: current.error, text: current.error },
      { id: last?.id, text: note?.text },
      ...current.pending.map((send) => ({
        id: send.clientMessageId,
        text: send.state === "failed" ? send.error : null,
      })),
    ];
    let value: SignInFailure | null = null;
    const signals: string[] = [];
    for (const report of reports) {
      const found =
        stated && report.text === note?.text ? stated : legacySignInFailure(report.text, current.provider, localize);
      if (!found || !report.id) continue;
      // The machine of a session is the narrower answer: the home sign-in does not fix it.
      if (!value || found.kind === "runner") value = found;
      signals.push(report.id);
    }
    return { value, signals };
  });

  const view = createMemo(() => {
    const current = chat();
    // OpenCode signs in with a key in the server settings, which the error banner offers.
    if (!current || current.provider === "opencode") return { handled: false, card: null };
    const { value, signals } = failure();
    const mine = attempt()?.key === current.key ? attempt() : null;
    const onRunner = Boolean(current.placement?.current);
    if (value?.kind === "runner") {
      // Moved home since the failure: the other computer's sign-in no longer matters.
      if (current.placement && !onRunner) return { handled: true, card: null };
      return { handled: true, card: { machine: value.machine } };
    }
    // The dialog signs in on the home, which does not help a session on another computer.
    if (onRunner) return { handled: false, card: null };
    // Another account without a sign-in here keeps the plain error.
    if (current.accountId !== DEFAULT_PROVIDER_ACCOUNT_ID && !current.onSignIn) return { handled: false, card: null };
    const signedOut = current.status?.state === "sign-in-required";
    if (mine?.hidden && !signedOut && signals.every((signal) => mine.seen.includes(signal)))
      return { handled: signals.length > 0, card: null };
    const connected = mine && !mine.hidden ? mine.after : undefined;
    if (!value && !signedOut && !(mine && !mine.hidden)) return { handled: false, card: null };
    const server = current.server;
    const name = signInName(current.provider);
    const blocked =
      current.onSignIn || server?.kind !== "remote"
        ? undefined
        : t(server.role === "member" ? "composer.connect.askAdmin" : "composer.connect.onHost", {
            server: server.name,
            provider: name,
          });
    if (!current.onSignIn && blocked === undefined) return { handled: false, card: null };
    return { handled: true, card: { machine: undefined, expired: value !== null, blocked, connected } };
  });

  function begin(current: ConnectCardChat): void {
    const { signals } = untrack(failure);
    setAttempt({
      key: current.key,
      subject: signals.length > 0 ? resendSubject(current) : null,
      seen: signals,
      waited: current.status?.state !== "available",
      connecting: false,
    });
  }

  function update(change: Partial<Attempt>): void {
    setAttempt((value) => (value ? { ...value, ...change } : value));
  }

  async function signIn(provider: AgentProviderId): Promise<void> {
    const current = untrack(chat);
    if (!current?.onSignIn) return;
    begin(current);
    try {
      await current.onSignIn(provider);
    } catch (error) {
      setAttempt(null);
      throw error;
    }
  }

  /** Runs the failed message again, only while it is still the failed message of the chat. */
  function sendAgain(subject: ResendSubject, current: ConnectCardChat): void {
    update({ after: "resending" });
    void current.resend(subject).then(
      (sent) => {
        if (!sent) update({ after: "send-again" });
      },
      () => update({ after: "send-again" }),
    );
  }

  function unchanged(current: ConnectCardChat, subject: ResendSubject | null): ResendSubject | null {
    if (!subject) return null;
    const now = resendSubject(current);
    return now && now.kind === subject.kind && now.id === subject.id ? now : null;
  }

  createEffect(
    () => {
      const current = chat();
      const value = attempt();
      if (!current || !value || value.key !== current.key || value.after) return null;
      return { current, value, status: current.status };
    },
    (state) => {
      if (!state) return;
      const { current, value, status } = state;
      if (!status) return;
      const connecting = status.connectionState === "connecting";
      if (connecting || status.state !== "available") {
        const waited = true;
        if (connecting) {
          if (!value.connecting || !value.waited) update({ waited, connecting, failure: undefined });
          return;
        }
        if (!value.connecting) {
          if (!value.waited) update({ waited });
          return;
        }
        // The sign-in ended without an account. A cancel leaves no reason, and ends the attempt.
        const reason =
          status.message && status.message !== agentProviderDescriptor(status.id).signInMessage ? status.message : null;
        if (reason || status.state === "error") update({ connecting, failure: reason ?? undefined });
        else setAttempt(null);
        return;
      }
      if (!value.waited || status.message) return;
      const subject = untrack(() => unchanged(current, value.subject));
      // Only a refused send is sure to have run nothing. A stored message's turn can have run a step
      // or a tool that left no record, so the person sends that one again.
      const nothingRan =
        subject?.kind === "pending" &&
        current.pending.find((send) => send.clientMessageId === subject.id)?.retrySafe === true;
      if (subject && nothingRan) sendAgain(subject, current);
      else update({ after: subject ? "send-again" : "left" });
    },
  );

  createEffect(
    () => {
      const value = attempt();
      return value?.after && value.after !== "send-again" && !value.hidden ? value.key : null;
    },
    (key) => {
      if (key === null) return;
      const timer = window.setTimeout(() => update({ hidden: true }), CONNECTED_MS);
      return () => window.clearTimeout(timer);
    },
  );

  const shownKey = createMemo(() => {
    const current = chat();
    return current && view().card ? `${current.key}:${current.provider}` : null;
  });
  const card = () => view().card;
  const failureReason = () => {
    const value = attempt();
    return value && value.key === chat()?.key ? value.failure : undefined;
  };

  const Card = () => (
    // Built again for each chat and provider: what failed for one says nothing about the next.
    <Show when={shownKey()} keyed>
      {(_key) => (
        <ComposerSignInNotice
          provider={chat()?.provider ?? "codex"}
          expired={card()?.expired}
          machine={card()?.machine}
          blocked={card()?.blocked}
          connected={card()?.connected}
          failure={failureReason()}
          signingIn={chat()?.status?.connectionState === "connecting"}
          onSignIn={chat()?.onSignIn ? signIn : undefined}
          browserAlternative={chat()?.browserAlternative}
          onSignInWithCode={
            chat()?.onSignInWithCode
              ? (provider) => {
                  const current = untrack(chat);
                  if (!current?.onSignInWithCode) return;
                  begin(current);
                  current.onSignInWithCode(provider);
                }
              : undefined
          }
          onSendAgain={() => {
            const current = untrack(chat);
            if (!current) return;
            const subject = unchanged(current, untrack(attempt)?.subject ?? null);
            if (subject) sendAgain(subject, current);
            else update({ after: "left" });
          }}
          onRunOnServer={
            card()?.machine !== undefined && chat()?.placement ? () => chat()?.placement?.onChange(null) : undefined
          }
          moving={chat()?.placement?.busy}
          onShown={() => chat()?.onShown?.()}
        />
      )}
    </Show>
  );

  const handles = (error: string | null | undefined) => {
    const current = chat();
    if (!current || !view().handled) return false;
    const last = current.messages.at(-1)?.actionMarker;
    if (last?.kind === "sign-in-failure" && error === last.text) return true;
    return Boolean(legacySignInFailure(error, current.provider, localize));
  };

  return { handles, shown: () => view().card !== null, Card };
}

/** The account a session runs on: its own choice, else the agent's, unless the session runs another provider. */
export function threadAccountId(
  agent: { provider?: string | undefined; providerAccountId?: string | undefined },
  runtime: AgentTask["runtime"],
): string {
  if (runtime?.providerAccountId) return runtime.providerAccountId;
  const ownProvider = !runtime || runtime.provider === agent.provider;
  return (ownProvider ? agent.providerAccountId : undefined) ?? DEFAULT_PROVIDER_ACCOUNT_ID;
}

/** What a side thread view has of its open thread. */
export interface ConnectCardThread {
  task: Pick<AgentTask, "id" | "state" | "outcome" | "error" | "runtime" | "activeTurnId" | "queue">;
  messages: readonly AgentMessage[];
  discontinuous: boolean;
  placement: ThreadPlacement | undefined;
  draftKey: string | undefined;
  deliver:
    | ((text: string, replyToMessageId: string | null, clientMessageId: string) => Promise<ThreadSendResult>)
    | undefined;
  retry: (clientMessageId: string) => void;
}

/** The same card for a side thread, beside the chat or in its place. */
export function createThreadConnectCard(
  props: Pick<
    ConversationProps,
    | "server"
    | "isOwnSender"
    | "onSignInProvider"
    | "onSignInWithCodeProvider"
    | "onSignInProviderAccount"
    | "browserAlternative"
  > & {
    agent: Pick<NonNullable<ConversationProps["agent"]>, "id" | "provider" | "providerAccountId"> | undefined;
    agentStatus: Pick<ConversationProps["agentStatus"], "providers">;
  },
  pendingSends: PendingSendStore,
  thread: () => ConnectCardThread | undefined,
) {
  return createConnectCard(() => {
    const current = thread();
    const agent = props.agent;
    const provider = current?.task.runtime?.provider ?? agent?.provider;
    if (!current || !agent || !provider || !isKnownAgentProvider(provider)) return undefined;
    const { task } = current;
    return {
      key: `${props.server?.id ?? ""}:${agent.id}:${task.id}`,
      provider,
      status: props.agentStatus.providers?.find((item) => item.id === provider),
      error: task.state === "idle" && task.outcome === "failed" ? task.error : null,
      messages: current.messages,
      pending: pendingSends
        .list(current.draftKey)
        .filter((send) => send.state !== "sent")
        .map((send) => ({
          clientMessageId: send.clientMessageId,
          state: send.state,
          error: send.error,
          deliveryUnconfirmed: send.deliveryUnconfirmed,
          retrySafe: pendingSendRetrySafe(send),
        })),
      blocked: Boolean(task.activeTurnId || task.queue?.length || current.discontinuous),
      isOwn: props.isOwnSender,
      accountId: threadAccountId(agent, task.runtime),
      server: props.server,
      placement: current.placement,
      onSignIn: props.onSignInProvider,
      onSignInWithCode: props.onSignInWithCodeProvider,
      onSignInAccount: props.onSignInProviderAccount,
      browserAlternative: props.browserAlternative,
      resend: async (subject) => {
        if (subject.kind === "pending") {
          current.retry(subject.id);
          return true;
        }
        const id = resendClientMessageId(subject.id);
        if (!current.deliver || !id) return false;
        const result = await current.deliver(subject.text, subject.replyToMessageId, id);
        return !("error" in result);
      },
    };
  });
}
