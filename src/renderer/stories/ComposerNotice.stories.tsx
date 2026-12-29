import {
  ComposerSignInNotice,
  ComposerUpdateNotice,
  ComposerUsageLimitNotice,
} from "@pokebots/ui/features/conversation/ComposerNotice";
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const meta = {
  title: "Conversation/Composer notice",
  component: ComposerSignInNotice,
  args: {
    provider: "codex",
    onSignIn: fn(),
  },
  parameters: { layout: "centered", a11y: { test: "error" } },
} satisfies Meta<typeof ComposerSignInNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The composer column, so the notice is judged at the width it actually renders at. */
function ComposerStack(props: { children: JSX.Element }) {
  return (
    <div class="composer-wrap" style={{ width: "640px", padding: "16px" }}>
      {props.children}
    </div>
  );
}

/** A fixed moment, so the story reads the same on every run and in every review screenshot. */
const USAGE_RESETS_AT = Date.UTC(2026, 8, 21, 9, 0) / 1_000;

function card(args: Parameters<typeof ComposerSignInNotice>[0]) {
  return (
    <ComposerStack>
      <div class="composer-stack">
        <ComposerSignInNotice {...args} />
      </div>
    </ComposerStack>
  );
}

/** Signed out before a send. */
export const SignInRequired: Story = { render: card };

/** A turn failed because the sign-in expired. */
export const ConnectExpired: Story = {
  args: { expired: true, onSignInWithCode: fn(), browserAlternative: false },
  render: card,
};

export const ClaudeSignInRequired: Story = { args: { provider: "claude", expired: true }, render: card };

/** The provider already reports `connecting`, so the action cannot be pressed a second time. */
export const SigningIn: Story = { args: { signingIn: true, onSignInWithCode: fn() }, render: card };

export const Connected: Story = { args: { connected: "resending" }, render: card };

/** The failed message is left to the person. */
export const ConnectedSendAgain: Story = { args: { connected: "send-again", onSendAgain: fn() }, render: card };

export const CouldNotConnect: Story = {
  args: { expired: true, failure: "The sign-in window closed before it finished." },
  render: card,
};

/** A member who cannot sign in the server reads who can. */
export const AskAnAdmin: Story = {
  args: { expired: true, onSignIn: undefined, blocked: "Ask an admin of Studio to connect ChatGPT." },
  render: card,
};

/** The session runs on another computer: the home sign-in does not help. */
export const OtherComputer: Story = { args: { machine: "Ada's MacBook", onRunOnServer: fn() }, render: card };

/** Select Sign in: after 25 s of `connecting`, the notice offers the code sign-in beside it. */
export const SigningInWithCodeFallback: Story = {
  args: { provider: "claude", onSignInWithCode: fn() },
  render: (args) => {
    const [signingIn, setSigningIn] = createSignal(false);
    return (
      <ComposerStack>
        <ComposerSignInNotice {...args} signingIn={signingIn()} onSignIn={() => setSigningIn(true)} />
      </ComposerStack>
    );
  },
};

const ALL_STATES: Partial<Parameters<typeof ComposerSignInNotice>[0]>[] = [
  { expired: true, onSignInWithCode: () => undefined },
  { signingIn: true, onSignInWithCode: () => undefined },
  { connected: "resending" },
  { connected: "send-again", onSendAgain: () => undefined },
  { failure: "The sign-in window closed before it finished." },
  { onSignIn: undefined, blocked: "Ask an admin of Studio to connect ChatGPT." },
  { machine: "Ada's MacBook", onRunOnServer: () => undefined },
  { provider: "claude", expired: true },
];

/** Every state of the sign-in card, at the width of the chat column or of the screen. */
export const AllConnectStates: Story = {
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <div
      class="composer-wrap"
      style={{ display: "grid", gap: "12px", width: "min(640px, 100%)", margin: "0 auto", padding: "12px" }}
    >
      {ALL_STATES.map((state) => (
        <div class="composer-stack">
          <ComposerSignInNotice {...args} {...state} />
        </div>
      ))}
    </div>
  ),
};

export const AllConnectStatesLight: Story = { ...AllConnectStates, globals: { colorScheme: "light" } };

/** A spent plan notice can be dismissed without changing the provider's quota reading. */
export const UsageLimitReached: Story = {
  render: () => {
    const [dismissed, setDismissed] = createSignal(false);
    return (
      <ComposerStack>
        <Show when={!dismissed()}>
          <ComposerUsageLimitNotice provider="codex" resetsAt={USAGE_RESETS_AT} onDismiss={() => setDismissed(true)} />
        </Show>
      </ComposerStack>
    );
  },
};

/** Codex reports credits for the account, so the card says that work goes on, on credits. */
export const UsageLimitOnCredits: Story = {
  render: () => {
    const [dismissed, setDismissed] = createSignal(false);
    return (
      <ComposerStack>
        <Show when={!dismissed()}>
          <ComposerUsageLimitNotice
            provider="codex"
            resetsAt={USAGE_RESETS_AT}
            onCredits
            onDismiss={() => setDismissed(true)}
          />
        </Show>
      </ComposerStack>
    );
  },
};

/** Some providers report a spent window with no reset time, so the card names the way out instead. */
export const UsageLimitWithoutReset: Story = {
  render: () => {
    const [dismissed, setDismissed] = createSignal(false);
    return (
      <ComposerStack>
        <Show when={!dismissed()}>
          <ComposerUsageLimitNotice provider="claude" resetsAt={null} onDismiss={() => setDismissed(true)} />
        </Show>
      </ComposerStack>
    );
  },
};

export const UpdateRequired: Story = {
  render: () => (
    <ComposerStack>
      <ComposerUpdateNotice provider="codex" onUpdate={fn()} />
    </ComposerStack>
  ),
};

export const Updating: Story = {
  render: () => (
    <ComposerStack>
      <ComposerUpdateNotice provider="codex" onUpdate={fn()} updating />
    </ComposerStack>
  ),
};

export const ManualUpdateRequired: Story = {
  render: () => (
    <ComposerStack>
      <ComposerUpdateNotice provider="codex" />
    </ComposerStack>
  ),
};
