import { localizeSourceText, sourceText } from "@pokebots/i18n/mobile";
import { describe, expect, it } from "vitest";
import {
  createSignInAttempts,
  isHomeSignInExpired,
  isRunnerSignInExpired,
  signInAccess,
  signInResendId,
  signInResendMode,
} from "./provider-sign-in";

const spanish = (text: string) => localizeSourceText(text, "es");
const home = sourceText("error.provider.signInExpired", { provider: "ChatGPT" });
const runner = sourceText("error.agent.runnerSignInExpired", { machine: "Studio", provider: "ChatGPT" });

describe("sign-in failure text", () => {
  it("matches the home text as sent and localized, for the agent's provider only", () => {
    expect(isHomeSignInExpired(home, "codex", spanish)).toBe(true);
    expect(isHomeSignInExpired(spanish(home), "codex", spanish)).toBe(true);
    expect(isHomeSignInExpired(home, "claude", spanish)).toBe(false);
    // An older host sends the provider's own words: no card.
    expect(isHomeSignInExpired("Your access token could not be refreshed.", "codex", spanish)).toBe(false);
  });

  it("never takes another computer's expired sign-in for the server's", () => {
    expect(isHomeSignInExpired(runner, "codex", spanish)).toBe(false);
    expect(isRunnerSignInExpired(runner, "codex", "Studio", spanish)).toBe(true);
    expect(isRunnerSignInExpired(runner, "codex", "Laptop", spanish)).toBe(false);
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

describe("the resend", () => {
  const safe = {
    isLastRow: true,
    busy: false,
    own: true,
    hasFiles: false,
    canSend: true,
    repeatSafe: true,
    id: signInResendId("delivery-1"),
  };

  it("runs by itself only when a repeat stores nothing", () => {
    expect(signInResendMode(safe)).toBe("auto");
    expect(signInResendMode({ ...safe, repeatSafe: false })).toBe("tap");
  });

  it("leaves a message with a newer message, work or files to the person", () => {
    for (const change of [{ isLastRow: false }, { busy: true }, { own: false }, { hasFiles: true }])
      expect(signInResendMode({ ...safe, ...change })).toBe("none");
    expect(signInResendId("outbox:local")).toBeNull();
  });

  it("is claimed once, and only after a sign-in that the card started succeeded", () => {
    const attempts = createSignInAttempts();
    attempts.succeed("a");
    expect(attempts.claim("a")).toBe(false);
    attempts.start("a");
    expect(attempts.claim("a")).toBe(false);
    attempts.succeed("a");
    expect(attempts.claim("a")).toBe(true);
    attempts.succeed("a");
    expect(attempts.claim("a")).toBe(false);
  });
});
