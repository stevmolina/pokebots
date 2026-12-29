import { ProviderLogo } from "@pokebots/brand";
import { type AgentProviderId, agentProviderName } from "@pokebots/contracts/agent-providers";
import type { AppFormat } from "@pokebots/i18n";
import { Button, Check, ErrorReference, TriangleAlert } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Show } from "solid-js";
import { createCodeSignInFallback } from "../../components/createCodeSignInFallback";
import { useText } from "../../text";
import { CloseIcon } from "./ConversationIcons";

/**
 * The shared slab every composer notice uses: a warning-toned card in the queue's shape, above the
 * input and under the queue, because the user reads that column top to bottom before they send.
 *
 * `tone` is `danger` for errors and spent plan windows, and `warning` for account setup notices.
 *
 * `onDismiss` decides the rest. A notice the user can clear gets the close button, Escape, and
 * `role="alert"`, because a state the user did not ask for has to announce itself. The states they
 * walked into, such as a signed-out provider, stay until they are resolved, so they
 * only report. `title` is optional: a failure the provider already stated in a sentence gains
 * nothing from a label that repeats the word "error" above it.
 */
export function ComposerNotice(props: {
  tone?: "warning" | "danger";
  title?: string | undefined;
  body: string;
  /** The code of the failure the body states. */
  reference?: string | null | undefined;
  action?: JSX.Element;
  conversationKey?: string | null | undefined;
  onDismiss?: () => void;
}) {
  const { t } = useText();
  return (
    <Show
      when={props.onDismiss}
      fallback={
        <div
          class="composer-notice"
          data-tone={props.tone ?? "warning"}
          data-conversation-key={props.conversationKey ?? undefined}
          role="status"
        >
          <NoticeContent title={props.title} body={props.body} reference={props.reference} action={props.action} />
        </div>
      }
    >
      {(dismiss) => (
        <div
          class="composer-notice"
          data-tone={props.tone ?? "warning"}
          data-conversation-key={props.conversationKey ?? undefined}
          role="alert"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            dismiss()();
          }}
        >
          <NoticeContent title={props.title} body={props.body} reference={props.reference} action={props.action} />
          <Button
            variant="ghost"
            type="button"
            size="sm"
            class="composer-notice-dismiss"
            aria-label={t("composer.notice.dismiss")}
            data-cuelume-tap="close"
            onClick={() => dismiss()()}
          >
            <CloseIcon />
          </Button>
        </div>
      )}
    </Show>
  );
}

/** The icon, copy and optional action the card carries, whichever role announces it. */
function NoticeContent(props: {
  title?: string | undefined;
  body: string;
  reference?: string | null | undefined;
  action?: JSX.Element;
}) {
  return (
    <>
      <TriangleAlert class="composer-notice-icon" aria-hidden="true" />
      <div class="composer-notice-copy">
        <Show when={props.title}>{(title) => <strong>{title()}</strong>}</Show>
        <p>{props.body}</p>
        <ErrorReference reference={props.reference} />
      </div>
      <Show when={props.action}>{props.action}</Show>
    </>
  );
}

/** What the card does about the failed message after a connect that started from it. */
export type ConnectCardAfter = "resending" | "left" | "send-again";

/**
 * A dead or missing provider sign-in, stated in the chat with the one button that fixes it. The same
 * card is for the agent's own chat and for side threads.
 *
 * The card never sends by itself: the consumer decides whether a failed message runs again.
 */
export function ComposerSignInNotice(props: {
  provider: AgentProviderId;
  /** Absent where this person cannot sign the provider in: the card then says who can. */
  onSignIn?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  /** Whether the second action opens the browser instead of requesting a device code. */
  browserAlternative?: boolean | undefined;
  onSignInWithCode?: ((provider: AgentProviderId) => void) | undefined;
  signingIn?: boolean;
  onShown?: () => void;
  /** A turn failed because the sign-in expired. Without it, the provider is only signed out. */
  expired?: boolean | undefined;
  /** Why the sign-in failed. The button then says Try again. */
  failure?: string | null | undefined;
  /** Set when the sign-in that started here worked. */
  connected?: ConnectCardAfter | undefined;
  onSendAgain?: (() => void) | undefined;
  /** Who can sign in, for a person who cannot. */
  blocked?: string | undefined;
  /** The other computer that runs the session: only a sign-in on that computer helps. */
  machine?: string | undefined;
  /** Moves the session to the home server. Absent where the session cannot move. */
  onRunOnServer?: (() => void) | undefined;
  moving?: boolean | undefined;
}) {
  const { t, errorMessage } = useText();
  createEffect(
    () => props.provider,
    () => props.onShown?.(),
  );
  const providerName = () => (props.provider === "antigravity" ? "Antigravity" : agentProviderName(props.provider));
  /**
   * Opening the sign-in guide is a round trip to the main process, and the provider only reports
   * `connecting` once it answers. Without a local pending flag the button looks unpressed for that
   * whole gap, so the user presses it again and opens a second guide.
   */
  const [starting, setStarting] = createSignal(false);
  /** Why the last sign-in could not start. It stays until the next attempt. */
  const [startFailure, setStartFailure] = createSignal<string | null>(null);
  const busy = () => starting() || Boolean(props.signingIn);
  const codeFallback = createCodeSignInFallback(() => Boolean(props.signingIn));
  const failure = () => (busy() ? null : (startFailure() ?? props.failure ?? null));
  const state = () => {
    if (props.machine !== undefined) return "elsewhere";
    if (props.connected) return "connected";
    if (props.blocked !== undefined) return "blocked";
    if (busy()) return "connecting";
    return failure() ? "failed" : "ready";
  };
  const signIn = async () => {
    if (busy() || !props.onSignIn) return;
    setStarting(true);
    setStartFailure(null);
    codeFallback.startedInBrowser();
    try {
      await props.onSignIn(props.provider);
    } catch (error) {
      setStartFailure(errorMessage(error, t("app.provider.connectFailedRetry", { name: providerName() })));
    } finally {
      // A failed sign-in leaves the card in place, so the button has to become pressable again.
      setStarting(false);
    }
  };
  const title = () => {
    switch (state()) {
      case "elsewhere":
        return t("composer.connect.elsewhereTitle", { machine: props.machine ?? "" });
      case "connected":
        return t("composer.connect.connected", { provider: providerName() });
      case "failed":
        return t("composer.connect.failed", { provider: providerName() });
      default:
        return t("composer.connect.title", { provider: providerName() });
    }
  };
  const line = () => {
    switch (state()) {
      case "elsewhere":
        return t("composer.connect.elsewhereBody", { provider: providerName() });
      case "connected":
        if (props.connected === "resending") return t("composer.connect.resending");
        return t("composer.connect.sendWhenReady");
      case "blocked":
        return props.blocked ?? "";
      case "connecting":
        return t("composer.connect.finish");
      case "failed":
        return failure() ?? "";
      default:
        return props.expired ? t("composer.connect.expired") : t("composer.signIn.body", { provider: providerName() });
    }
  };
  const signInState = () => state() === "ready" || state() === "connecting" || state() === "failed";
  return (
    <section class="composer-notice connect-card" data-state={state()} aria-label={title()}>
      <span class="connect-card-mark" aria-hidden="true">
        <ProviderLogo provider={props.provider} class="connect-card-logo" />
        <Show when={state() === "connected"}>
          <span class="connect-card-check">
            <Check />
          </span>
        </Show>
      </span>
      <div class="connect-card-copy" role="status">
        <strong>{title()}</strong>
        <p>{line()}</p>
      </div>
      <div class="connect-card-actions">
        <Show when={signInState() && props.onSignInWithCode}>
          <Show when={props.provider === "codex" || codeFallback.offered()}>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              aria-label={
                props.browserAlternative
                  ? t("provider.action.useBrowser")
                  : t("provider.aria.codeFallback", { name: providerName() })
              }
              onClick={() => {
                codeFallback.startedWithCode();
                props.onSignInWithCode?.(props.provider);
              }}
            >
              {t(props.browserAlternative ? "provider.action.useBrowser" : "provider.action.signInWithCode")}
            </Button>
          </Show>
        </Show>
        <Show when={signInState() && props.onSignIn}>
          <Button
            size="sm"
            type="button"
            loading={busy()}
            loadingLabel={t("composer.connect.connecting")}
            onClick={() => void signIn()}
          >
            {state() === "failed" ? t("common.tryAgain") : t("composer.connect.action")}
          </Button>
        </Show>
        <Show when={state() === "elsewhere" && props.onRunOnServer}>
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={props.moving}
            onClick={() => props.onRunOnServer?.()}
          >
            {t("composer.connect.runOnServer")}
          </Button>
        </Show>
        <Show when={props.connected === "send-again" && props.onSendAgain}>
          <Button variant="outline" size="sm" type="button" onClick={() => props.onSendAgain?.()}>
            {t("chat.send.sendAgain")}
          </Button>
        </Show>
      </div>
    </section>
  );
}

export function ComposerUpdateNotice(props: {
  provider: AgentProviderId;
  onUpdate?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  updating?: boolean;
}) {
  const { t } = useText();
  const [starting, setStarting] = createSignal(false);
  const busy = () => starting() || Boolean(props.updating);
  const update = async () => {
    if (busy()) return;
    setStarting(true);
    try {
      await props.onUpdate?.(props.provider);
    } finally {
      setStarting(false);
    }
  };
  return (
    <ComposerNotice
      body={
        props.onUpdate
          ? t("composer.update.body", { provider: agentProviderName(props.provider) })
          : t("composer.update.manual", { provider: agentProviderName(props.provider) })
      }
      action={
        <Show when={props.onUpdate}>
          <Button
            variant="outline"
            size="sm"
            type="button"
            loading={busy()}
            loadingLabel={t("composer.update.pending")}
            onClick={() => void update()}
          >
            {t("composer.update.action")}
          </Button>
        </Show>
      }
    />
  );
}

/** The reset moment, in the reader's own locale. A window with no reported reset gets no sentence. */
export function formatUsageReset(resetsAt: number | null | undefined, format: AppFormat): string | null {
  if (resetsAt === null || resetsAt === undefined) return null;
  const date = new Date(resetsAt * 1_000);
  if (Number.isNaN(date.getTime())) return null;
  return format.date(date, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * A spent plan window can coexist with paid credits. With `onCredits`, the provider reported that the
 * account keeps working on them, so the notice says that credits are in use, not that work stopped.
 * Dismissing the notice only hides the reading; the provider still decides whether to accept the next turn.
 */
export function ComposerUsageLimitNotice(props: {
  provider: AgentProviderId;
  resetsAt?: number | null;
  onCredits?: boolean;
  onShown?: () => void;
  onDismiss: () => void;
}) {
  const { t, format } = useText();
  createEffect(
    () => props.provider,
    () => props.onShown?.(),
  );
  const resetAt = () => formatUsageReset(props.resetsAt, format);
  const body = () => {
    const provider = agentProviderName(props.provider);
    const reset = resetAt();
    if (props.onCredits)
      return reset
        ? t("composer.usageLimit.creditsResets", { provider, reset })
        : t("composer.usageLimit.credits", { provider });
    return reset
      ? t("composer.usageLimit.resets", { provider, reset })
      : t("composer.usageLimit.selectModel", { provider });
  };
  return (
    <ComposerNotice
      tone={props.onCredits ? "warning" : "danger"}
      title={props.onCredits ? t("composer.usageLimit.creditsTitle") : t("composer.usageLimit.title")}
      body={body()}
      onDismiss={props.onDismiss}
    />
  );
}
