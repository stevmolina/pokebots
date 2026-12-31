import { sourceText } from "@pokebots/i18n/source";
import type { AgentMessage } from "@pokebots/ui/data";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal, Show } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { type ConnectCardChat, createConnectCard, threadAccountId } from "./connect-card";
import { legacySignInFailure, resendClientMessageId, resendSubject } from "./connect-card-model";

const HOME = sourceText("error.provider.signInExpired", { provider: "ChatGPT" });
const RUNNER = sourceText("error.agent.runnerSignInExpired", { machine: "Ada's MacBook", provider: "ChatGPT" });
const CONNECT = { name: "Connect" };
const SEND_AGAIN = { name: "Send again" };
const same = (text: string) => text;

const question: AgentMessage = { id: "m1", author: "you", body: "Ship it", time: "" };

function status(state: "available" | "sign-in-required", connecting = false) {
  return {
    id: "codex" as const,
    state,
    version: null,
    message: null,
    ...(connecting ? { connectionState: "connecting" as const } : {}),
  };
}

function chat(change: Partial<ConnectCardChat> = {}): ConnectCardChat {
  return {
    key: "a:1",
    provider: "codex",
    status: status("sign-in-required"),
    error: HOME,
    messages: [question],
    pending: [],
    blocked: false,
    isOwn: () => true,
    accountId: "default",
    server: undefined,
    placement: undefined,
    onSignIn: vi.fn(),
    resend: vi.fn(async () => true),
    ...change,
  };
}

function show(initial: ConnectCardChat) {
  const [value, setValue] = createSignal(initial);
  let handles = (_error: string) => false;
  render(() => {
    const card = createConnectCard(value);
    handles = card.handles;
    return (
      <Show when={card.shown()}>
        <card.Card />
      </Show>
    );
  });
  return {
    update: (change: Partial<ConnectCardChat>) => setValue((current) => ({ ...current, ...change })),
    handles: (error: string) => handles(error),
  };
}

describe("sign-in failure text", () => {
  it("reads the two sentences of the host, and nothing else", () => {
    expect(legacySignInFailure(HOME, "codex", same)).toEqual({ kind: "home" });
    expect(legacySignInFailure(RUNNER, "codex", same)).toEqual({ kind: "runner", machine: "Ada's MacBook" });
    expect(legacySignInFailure("Your refresh token was revoked. Please sign in again.", "codex", same)).toBeNull();
  });

  it("does not run again a message that the agent answered, or one with a newer message", () => {
    const input = { pending: [], blocked: false, isOwn: () => true };
    expect(resendSubject({ ...input, messages: [question] })).toMatchObject({ kind: "message", id: "m1" });
    const answered: AgentMessage = { id: "m2", author: "agent", body: "Done", time: "" };
    expect(resendSubject({ ...input, messages: [question, answered] })).toBeNull();
    expect(resendSubject({ ...input, messages: [question], blocked: true })).toBeNull();
  });
});

/** The stored note of a failed turn, as the chat row gets it. */
function note(text: string, scope: "home" | "runner"): AgentMessage {
  return {
    id: "n1",
    author: "agent",
    body: "",
    time: "",
    actionMarker: {
      kind: "sign-in-failure",
      provider: "codex",
      failure: {
        kind: "sign-in-expired",
        provider: "codex",
        scope,
        ...(scope === "runner" ? { machineId: "runner-1" } : {}),
      },
      text,
      timestamp: "",
    },
  };
}

describe("sign-in card", () => {
  it("shows Connect for the note's value, whatever the note says", () => {
    show(chat({ messages: [question, note("Words that no client knows.", "home")] }));
    expect(screen.getByRole("button", CONNECT)).toBeTruthy();
  });

  it("names the computer of a runner's note, and never signs in the home server for it", () => {
    show(chat({ messages: [question, note(RUNNER, "runner")] }));
    expect(screen.queryByRole("button", CONNECT)).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Ada's MacBook");
  });

  it("gives no Connect button for the raw text of an older host", () => {
    show(chat({ status: status("available"), error: "Your refresh token was revoked." }));
    expect(screen.queryByRole("button", CONNECT)).toBeNull();
  });

  it("never signs in the home server for a session of another computer", () => {
    const onSignIn = vi.fn();
    show(chat({ error: RUNNER, onSignIn }));
    expect(screen.queryByRole("button", CONNECT)).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Ada's MacBook");
    expect(onSignIn).not.toHaveBeenCalled();
  });

  it("sends a stored message again only when the person asks, one time", async () => {
    const resend = vi.fn(async () => true);
    const card = show(chat({ resend }));
    expect(card.handles(HOME)).toBe(true);
    fireEvent.click(screen.getByRole("button", CONNECT));
    card.update({ status: status("sign-in-required", true) });
    card.update({ status: status("available") });
    await vi.waitFor(() => expect(screen.getByRole("button", SEND_AGAIN)).toBeDefined());
    expect(resend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", SEND_AGAIN));
    card.update({ status: status("available") });
    await vi.waitFor(() => expect(screen.getByText("Running your message again.")).toBeDefined());
    expect(resend).toHaveBeenCalledTimes(1);
    expect(resend).toHaveBeenCalledWith({ kind: "message", id: "m1", text: "Ship it", replyToMessageId: null });
  });

  it("retries a refused send by itself one time, because nothing ran", async () => {
    const resend = vi.fn(async () => true);
    const pending = [{ clientMessageId: "p1", state: "failed", error: HOME, retrySafe: true }];
    const card = show(chat({ resend, error: null, messages: [], pending }));
    fireEvent.click(screen.getByRole("button", CONNECT));
    card.update({ status: status("sign-in-required", true) });
    card.update({ status: status("available") });
    card.update({ status: status("available") });
    await vi.waitFor(() => expect(resend).toHaveBeenCalledTimes(1));
    expect(resend).toHaveBeenCalledWith({ kind: "pending", id: "p1" });
  });

  it("gives a resend the same id as the phone", () => {
    expect(resendClientMessageId("m1")).toBe("sign-in-resend-m1");
    expect(resendClientMessageId("not an id")).toBeNull();
  });

  it("signs in the agent's own account, never the main one", () => {
    const onSignIn = vi.fn();
    const onSignInAccount = vi.fn();
    const account = { id: "a0123456789abcdef", label: null, email: null, state: "signed-out" as const, message: null };
    show(
      chat({
        accountId: account.id,
        status: { ...status("available"), accounts: [account] },
        onSignIn,
        onSignInAccount,
      }),
    );
    fireEvent.click(screen.getByRole("button", CONNECT));
    expect(onSignInAccount).toHaveBeenCalledWith("codex", account.id);
    expect(onSignIn).not.toHaveBeenCalled();
  });

  it("keeps the plain error for another account that this window cannot sign in", () => {
    const card = show(chat({ accountId: "a0123456789abcdef" }));
    expect(screen.queryByRole("button", CONNECT)).toBeNull();
    expect(card.handles(HOME)).toBe(false);
  });

  it("gives a side session the account that its runtime uses", () => {
    const agent = { provider: "codex", providerAccountId: "a0123456789abcdef" };
    const runtime = { provider: "codex" as const, model: "m", reasoningEffort: "medium" as const };
    expect(threadAccountId(agent, null)).toBe(agent.providerAccountId);
    expect(threadAccountId(agent, runtime)).toBe(agent.providerAccountId);
    expect(threadAccountId(agent, { ...runtime, provider: "claude" })).toBe("default");
    // A session that chose its own account runs on no other.
    expect(threadAccountId(agent, { ...runtime, providerAccountId: "b0123456789abcdef" })).toBe("b0123456789abcdef");
    expect(threadAccountId(agent, { ...runtime, providerAccountId: "default" })).toBe("default");
  });

  it("does not run it again when the sign-in started somewhere else", () => {
    const resend = vi.fn(async () => true);
    const card = show(chat({ resend }));
    card.update({ status: status("available") });
    expect(resend).not.toHaveBeenCalled();
  });
});
