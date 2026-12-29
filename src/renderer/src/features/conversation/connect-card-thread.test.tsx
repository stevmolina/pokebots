import { sourceText } from "@pokebots/i18n/source";
import { render, screen } from "@solidjs/testing-library";
import { Show } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { createThreadConnectCard } from "./connect-card";
import { createPendingSendStore } from "./stores/pending-send-store";

describe("sign-in card of a side session", () => {
  it("shows for a thread whose turn failed on the expired sign-in", () => {
    const props = {
      server: undefined,
      agent: { id: "a", provider: "codex" as const },
      agentStatus: {},
      onSignInProvider: vi.fn(),
      isOwnSender: () => true,
    };
    const task = {
      id: "t",
      activeTurnId: null,
      state: "idle" as const,
      outcome: "failed" as const,
      error: sourceText("error.provider.signInExpired", { provider: "ChatGPT" }),
    };
    render(() => {
      const card = createThreadConnectCard(props, createPendingSendStore(), () => ({
        task,
        messages: [],
        discontinuous: false,
        placement: undefined,
        draftKey: undefined,
        deliver: undefined,
        retry: () => undefined,
      }));
      return (
        <Show when={card.shown()}>
          <card.Card />
        </Show>
      );
    });
    expect(screen.getByRole("button", { name: "Connect" })).toBeDefined();
  });
});
