// @vitest-environment node

// The secret rules of the headless runner wire: the URL policy, the
// forbidden redirects, the header-only token, and redacted failures.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isLoopbackHostname,
  postRunnerJson,
  RunnerHomeError,
  resolveHomeUrl,
  runnerFailureText,
} from "./headless-runner-transport";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolveHomeUrl", () => {
  it("takes https and trims a trailing slash", () => {
    expect(resolveHomeUrl("https://home.example.com/")).toBe("https://home.example.com");
  });

  it("keeps a base path of the home", () => {
    expect(resolveHomeUrl("https://home.example.com/openbot/")).toBe("https://home.example.com/openbot");
  });

  it("allows plain http to this computer for development", () => {
    expect(resolveHomeUrl("http://localhost:3000")).toBe("http://localhost:3000");
    expect(resolveHomeUrl("http://127.0.0.1:8080/x/")).toBe("http://127.0.0.1:8080/x");
    expect(resolveHomeUrl("http://[::1]:3000")).toBe("http://[::1]:3000");
  });

  it("refuses plain http to another machine", () => {
    expect(() => resolveHomeUrl("http://home.example.com")).toThrow("must be https");
    expect(() => resolveHomeUrl("http://192.168.1.10")).toThrow("must be https");
  });

  it("refuses a URL with a userinfo secret", () => {
    expect(() => resolveHomeUrl("https://user:pass@home.example.com")).toThrow("credentials");
  });

  it("refuses text that is not a URL", () => {
    expect(() => resolveHomeUrl("not a url")).toThrow("absolute http(s) URL");
  });
});

describe("isLoopbackHostname", () => {
  it("names this computer only", () => {
    expect(isLoopbackHostname("localhost")).toBe(true);
    expect(isLoopbackHostname("127.0.0.1")).toBe(true);
    expect(isLoopbackHostname("127.0.1.1")).toBe(true);
    expect(isLoopbackHostname("::1")).toBe(true);
    expect(isLoopbackHostname("example.com")).toBe(false);
    expect(isLoopbackHostname("192.168.1.1")).toBe(false);
    expect(isLoopbackHostname("127.0.0.1.evil.com")).toBe(false);
  });
});

describe("runnerFailureText", () => {
  it("reads the reason the home gave", () => {
    expect(runnerFailureText(409, JSON.stringify({ error: "The code was used." }))).toBe("The code was used.");
  });

  it("falls back to the status for a body that is not JSON", () => {
    expect(runnerFailureText(500, "<html>bad</html>")).toBe("HTTP 500");
  });

  it("never carries a bearer token", () => {
    const token = "sr2_testtoken0123456789";
    const text = runnerFailureText(401, JSON.stringify({ error: `denied for Bearer ${token}` }));
    expect(text).not.toContain(token);
  });
});

describe("postRunnerJson", () => {
  it("sends the token in the header only, and forbids redirects", async () => {
    const seen: Array<{ url: string; headers: Headers; redirect: string | undefined; body: string }> = [];
    vi.stubGlobal("fetch", async (url: string, init: { headers: Headers; redirect?: string; body?: string }) => {
      seen.push({ url, headers: new Headers(init.headers), redirect: init.redirect, body: init.body ?? "" });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const token = "sr2_testtoken0123456789";
    await postRunnerJson("https://home.example.com", token, "/v1/runner/state", { available: true });
    expect(seen).toHaveLength(1);
    const first = seen[0];
    expect(first?.url).toBe("https://home.example.com/v1/runner/state");
    expect(first?.url).not.toContain(token);
    expect(first?.body).not.toContain(token);
    expect(first?.headers.get("authorization")).toBe(`Bearer ${token}`);
    expect(first?.redirect).toBe("error");
  });

  it("reports a refused token without the token", async () => {
    const token = "sr2_testtoken0123456789";
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "no" }), { status: 401 }));
    const failure = await postRunnerJson("https://home.example.com", token, "/v1/runner/state", {}).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(RunnerHomeError);
    if (failure instanceof RunnerHomeError) expect(failure.status).toBe(401);
    expect(failure).toBeInstanceOf(Error);
    if (failure instanceof Error) {
      expect(failure.message).not.toContain(token);
      expect(failure.message).toBe("The home rejected the runner token.");
    }
  });

  it("never sends the pairing code in the URL", async () => {
    const seen: Array<{ url: string; body: string }> = [];
    vi.stubGlobal("fetch", async (url: string, init: { body?: string }) => {
      seen.push({ url, body: init.body ?? "" });
      return new Response(JSON.stringify({ token: "sr2_testtoken0123456789", runnerId: "r1" }), { status: 200 });
    });
    await postRunnerJson("https://home.example.com", null, "/v1/runner/pair", { code: "ABCD-1234" });
    expect(seen[0]?.url).toBe("https://home.example.com/v1/runner/pair");
    expect(seen[0]?.url).not.toContain("ABCD-1234");
    expect(seen[0]?.body).toContain("ABCD-1234");
  });
});
