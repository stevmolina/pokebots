import { SIGN_IN_RELAY_CAPABILITY } from "@pokebots/contracts/team-protocol/sign-in-relay-v1";
import { describe, expect, it, vi } from "vitest";
import { providerRows, relayPage } from "./provider-admin";

vi.mock("@/features/workspace/model/team-request", () => ({ runTeamRequest: vi.fn() }));
vi.mock("@/shared/lib/text", () => ({ currentText: vi.fn() }));

describe("mobile ChatGPT sign-in", () => {
  it("offers a code and a browser flow on hosts that support the relay", () => {
    const chatgpt = providerRows(undefined, undefined, [SIGN_IN_RELAY_CAPABILITY]).find((row) => row.id === "codex");

    expect(chatgpt).toMatchObject({ signIn: "code", alternativeSignIn: "relay" });
  });

  it("keeps the code flow on older hosts without a relay", () => {
    const chatgpt = providerRows(undefined, undefined, []).find((row) => row.id === "codex");

    expect(chatgpt).toMatchObject({ signIn: "code", alternativeSignIn: null });
  });

  it("requires the pasted address for a browser flow that returns to the host", () => {
    const url = "https://login.example.com/?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&state=login";

    expect(relayPage(url)).toEqual({ url, state: "login", paste: true });
    expect(relayPage(url.replace("&state=login", ""))).toEqual({
      error: "mobile.server.providers.relayNoState",
    });
  });
});
