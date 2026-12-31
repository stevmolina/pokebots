import { localizeSourceText, sourceText } from "@pokebots/i18n/mobile";
import { describe, expect, it } from "vitest";
import {
  accountSignInMethod,
  createSignInAttempts,
  failedSignInScope,
  isFailedRunner,
  signInAccess,
  signInAccountId,
  signInResendId,
  signInResendMode,
} from "./provider-sign-in";

const spanish = (text: string) => localizeSourceText(text, "es");
const home = sourceText("error.provider.signInExpired", { provider: "ChatGPT" });
const runner = sourceText("error.agent.runnerSignInExpired", { machine: "Studio", provider: "ChatGPT" });

describe("a failed message", () => {
  const studio = { id: "runner-1", name: "Studio" };

  it("takes the sign-in and the computer from the host's value, whatever the text says", () => {
    const stated = { kind: "sign-in-expired", provider: "claude", scope: "home" } as const;
    expect(failedSignInScope(stated, "Words that no client knows.", "claude", spanish)).toBe("home");
    const remote = { ...stated, scope: "runner", machineId: "runner-1" } as const;
    expect(failedSignInScope(remote, "Words that no client knows.", "claude", spanish)).toBe("runner");
    expect(isFailedRunner(remote, "Words", "claude", studio, spanish)).toBe(true);
    expect(isFailedRunner(remote, "Words", "claude", { id: "runner-2", name: "Studio" }, spanish)).toBe(false);
    // A value for another provider says nothing about this one.
    expect(failedSignInScope(stated, "Words", "codex", spanish)).toBeNull();
  });

  it("reads the sentences of a host that sends no value", () => {
    expect(failedSignInScope(undefined, home, "codex", spanish)).toBe("home");
    expect(failedSignInScope(undefined, spanish(home), "codex", spanish)).toBe("home");
    expect(failedSignInScope(undefined, home, "claude", spanish)).toBeNull();
    // An older host sends the provider's own words: no card.
    expect(failedSignInScope(undefined, "Your access token could not be refreshed.", "codex", spanish)).toBeNull();
    // Another computer's expired sign-in is never the server's.
    expect(failedSignInScope(undefined, runner, "codex", spanish)).toBe("runner");
    expect(isFailedRunner(undefined, runner, "codex", studio, spanish)).toBe(true);
    expect(isFailedRunner(undefined, runner, "codex", { id: "runner-2", name: "Laptop" }, spanish)).toBe(false);
  });
});

describe("what the card offers", () => {
  const signedOut = { state: "sign-in-required", canSignIn: true, runtimeReady: true };

  it("gives a member a sentence, not a button", () => {
    expect(signInAccess({ administers: false, canManage: false, row: null })).toBe("ask-admin");
  });

  it("connects only when the host says the provider is not available", () => {
    expect(signInAccess({ administers: true, canManage: true, row: signedOut })).toBe("connect");
    expect(signInAccess({ administers: true, canManage: true, row: { ...signedOut, state: "available" } })).toBe(
      "text",
    );
    expect(signInAccess({ administers: true, canManage: true, row: null })).toBe("text");
    expect(signInAccess({ administers: true, canManage: false, row: signedOut })).toBe("text");
    expect(signInAccess({ administers: true, canManage: true, row: { ...signedOut, canSignIn: false } })).toBe(
      "computer",
    );
  });
});

describe("an agent on a second account", () => {
  const accounts = { providers: [], agents: [{ agentId: "a", accountId: "work" }] };
  const agent = { agentId: "a", threadAccountId: undefined, ownProvider: true, hasAccounts: true, accounts };

  it("signs in its account, never the provider's own sign-in", () => {
    expect(signInAccountId(agent)).toBe("work");
    expect(signInAccountId({ ...agent, agentId: "b" })).toBe("default");
    expect(signInAccountId({ ...agent, ownProvider: false })).toBe("default");
    expect(signInAccountId({ ...agent, accounts: undefined })).toBeNull();
    // A session that chose its own account runs on no other.
    expect(signInAccountId({ ...agent, threadAccountId: "home" })).toBe("home");
    expect(signInAccountId({ ...agent, threadAccountId: "default" })).toBe("default");
  });

  it("offers only a sign-in that the phone can open for that account", () => {
    const signedOut = { state: "signed-out", keyAccount: false, relay: true, code: true };
    expect(accountSignInMethod(signedOut)).toBe("relay");
    expect(accountSignInMethod({ ...signedOut, relay: false })).toBe("account-code");
    expect(accountSignInMethod({ ...signedOut, relay: false, code: false })).toBe("text");
    expect(accountSignInMethod({ ...signedOut, keyAccount: true })).toBe("text");
    expect(accountSignInMethod({ ...signedOut, state: "connected" })).toBe("text");
  });
});

describe("the resend", () => {
  const safe = {
    isLastRow: true,
    busy: false,
    own: true,
    hasFiles: false,
    canSend: true,
    id: signInResendId("delivery-1"),
  };

  // A turn that ran tools and wrote nothing looks like this too, and the phone cannot tell.
  it("never runs by itself, also when nothing follows the message", () => {
    expect(signInResendMode(safe)).toBe("tap");
  });

  it("leaves a message with a newer message, work or files to the person", () => {
    for (const change of [{ isLastRow: false }, { busy: true }, { own: false }, { hasFiles: true }])
      expect(signInResendMode({ ...safe, ...change })).toBe("none");
    expect(signInResendId("outbox:local")).toBeNull();
  });

  it("says Connected only after a sign-in that the card started", () => {
    const attempts = createSignInAttempts();
    attempts.succeed("a");
    expect(attempts.phase("a")).toBeUndefined();
    attempts.start("a");
    attempts.succeed("a");
    expect(attempts.phase("a")).toBe("connected");
    attempts.resent("a");
    attempts.succeed("a");
    expect(attempts.phase("a")).toBe("resent");
  });
});
