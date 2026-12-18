import { createServer } from "node:http";
import { deflateRawSync } from "node:zlib";
import { compressedRpcResult } from "@pokebots/contracts/team-protocol/compact-rpc-v1";
import { createOpenBotLogger } from "@pokebots/logging";
import {
  buildTimingResponseHeaders,
  DEFAULT_LARGE_PAYLOAD_BYTES,
  DEFAULT_SLOW_RPC_MS,
  DEFAULT_SLOW_UI_MS,
  evaluateServerSlowRpc,
  evaluateSlowRpc,
  formatHandlerMsHeader,
  formatServerSlowRpcSummary,
  formatServerTimingHeader,
  formatSlowRpcSummary,
  parseServerTimingMs,
  resolveLargePayloadBytes,
  resolveSlowRpcThresholdMs,
  resolveSlowUiThresholdMs,
  sanitizeTimingRoute,
  toServerSlowRpcLogData,
  toSlowRpcLogData,
  utf8ByteLength,
} from "@pokebots/team-client/slow-call-timing";
import { afterEach, describe, expect, it } from "vitest";
import { readRecordedRequestBytes, recordRequestBytes } from "./http-body";
import { readHttpResponseTiming, stampHttpResponseTiming, startHttpResponseTiming } from "./team-api/http-timing";

const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
});

describe("slow-call timing thresholds and breakdown", () => {
  it("keeps defaults and honors positive environment overrides", () => {
    expect(resolveSlowRpcThresholdMs({})).toBe(DEFAULT_SLOW_RPC_MS);
    expect(resolveSlowUiThresholdMs({})).toBe(DEFAULT_SLOW_UI_MS);
    expect(resolveLargePayloadBytes({})).toBe(DEFAULT_LARGE_PAYLOAD_BYTES);

    expect(resolveSlowRpcThresholdMs({ POKEBOTS_SLOW_RPC_MS: "750" })).toBe(750);
    expect(resolveSlowUiThresholdMs({ POKEBOTS_SLOW_UI_MS: "250" })).toBe(250);
    expect(resolveLargePayloadBytes({ POKEBOTS_LARGE_PAYLOAD_BYTES: "65536" })).toBe(65_536);

    expect(resolveSlowRpcThresholdMs({ POKEBOTS_SLOW_RPC_MS: "0" })).toBe(DEFAULT_SLOW_RPC_MS);
    expect(resolveSlowRpcThresholdMs({ POKEBOTS_SLOW_RPC_MS: "bad" })).toBe(DEFAULT_SLOW_RPC_MS);
  });

  it("stays completely silent below duration and payload thresholds", () => {
    const fastClient = evaluateSlowRpc({
      method: "GET",
      path: "/v1/agents",
      transport: "webrtc",
      totalMs: 499.4,
      serverMs: 120,
      reqBytes: 128,
      resBytes: 4096,
      status: 200,
      ok: true,
      bufferedBytes: 0,
    });
    expect(fastClient).toBeNull();

    const fastServer = evaluateServerSlowRpc({
      method: "GET",
      path: "/v1/agents",
      transport: "http",
      handlerMs: 499,
      reqBytes: 0,
      resBytes: 262_143,
      status: 200,
      ok: true,
    });
    expect(fastServer).toBeNull();
  });

  it("computes wire wait breakdown and clamps clock skew cleanly", () => {
    const slow = evaluateSlowRpc({
      method: "post",
      path: "/v1/agents/agent-abc123/messages",
      transport: "webrtc",
      totalMs: 642.4,
      serverMs: 410.1,
      reqBytes: 512,
      resBytes: 4096,
      status: 200,
      ok: true,
      bufferedBytes: 2048,
    });
    expect(slow).toEqual({
      kind: "slow-rpc",
      reason: "slow",
      method: "POST",
      route: "/v1/agents/:id/messages",
      transport: "webrtc",
      status: 200,
      ok: true,
      totalMs: 642.4,
      serverMs: 410.1,
      wireMs: 232.3,
      reqBytes: 512,
      resBytes: 4096,
      bufferedBytes: 2048,
      compressedBytes: null,
    });

    const skewed = evaluateSlowRpc({
      method: "GET",
      path: "/v1/status",
      transport: "http",
      totalMs: 505,
      serverMs: 520,
      reqBytes: 0,
      resBytes: 256,
      status: 200,
      ok: true,
    });
    expect(skewed?.wireMs).toBe(0);
  });

  it("triggers on large payloads >= 256 KiB even when fast", () => {
    const large = evaluateSlowRpc({
      method: "GET",
      path: "/v1/agents/12345/conversation",
      transport: "webrtc",
      totalMs: 85,
      serverMs: 42,
      reqBytes: 96,
      resBytes: 300_000,
      status: 200,
      ok: true,
      bufferedBytes: 0,
    });
    expect(large?.reason).toBe("large-payload");
    expect(large?.wireMs).toBe(43);

    const both = evaluateServerSlowRpc({
      method: "POST",
      path: "/v1/files",
      transport: "http",
      handlerMs: 900,
      reqBytes: 300_000,
      resBytes: 128,
      status: 201,
      ok: true,
      wireBytes: 128,
    });
    expect(both?.reason).toBe("slow-and-large");
    expect(both?.handlerMs).toBe(900);
  });
});

describe("route and log secret sanitization", () => {
  it("strips credentials, hosts, query strings, tokens, and dynamic IDs", () => {
    expect(
      sanitizeTimingRoute(
        "https://user:supersecret@host.example.com:8443/v1/agents/550e8400-e29b-41d4-a716-446655440000/conversation?token=Bearer_abc123&prompt=private+msg#hash",
      ),
    ).toBe("/v1/agents/:id/conversation");

    expect(sanitizeTimingRoute("/v1/invites/sk-ant-secretvalue999/accept?inviteToken=abc")).toBe(
      "/v1/invites/:id/accept",
    );
    expect(sanitizeTimingRoute("/v1/agents/abcdefghijklmnopqrstuvwxyzabcdef/messages")).toBe("/v1/agents/:id/messages");
    expect(sanitizeTimingRoute("/v1/agents/my-agent/prompt-cache-ttl")).toBe("/v1/agents/my-agent/prompt-cache-ttl");
  });

  it("never leaks tokens or bodies through @pokebots/logging", () => {
    const lines: string[] = [];
    const logger = createOpenBotLogger("slow-call", (line) => {
      lines.push(line);
    });

    const slow = evaluateSlowRpc({
      method: "POST",
      path: "https://alice:sk-ant-supersecret123456@box.internal/v1/agents/998877/messages?token=ghp_1234567890abcdef",
      transport: "webrtc",
      totalMs: 812,
      serverMs: 530,
      reqBytes: utf8ByteLength('{"text":"private user message sk-ant-supersecret123456"}'),
      resBytes: 2048,
      status: 200,
      ok: true,
      bufferedBytes: 1024,
    });
    expect(slow).not.toBeNull();
    if (!slow) throw new Error("Expected slow report.");

    const summary = formatSlowRpcSummary(slow);
    logger.warn("Slow WebRTC RPC", toSlowRpcLogData(slow));

    expect(lines).toHaveLength(1);
    const logged = lines[0] ?? "";
    expect(summary).toContain("POST /v1/agents/:id/messages");
    expect(summary).toContain("totalMs=812");
    expect(summary).toContain("serverMs=530");
    expect(summary).toContain("wireMs=282");
    expect(summary).toContain("bufferedBytes=1024");
    expect(logged).toContain("[slow-call]");
    expect(logged).toContain("/v1/agents/:id/messages");
    expect(logged).not.toContain("supersecret");
    expect(logged).not.toContain("ghp_");
    expect(logged).not.toContain("sk-ant-");
    expect(logged).not.toContain("private user message");
    expect(logged).not.toContain("alice");
    expect(logged).not.toContain("998877");
  });
});

describe("timing header propagation and HTTP integration", () => {
  it("formats and parses timing headers while staying backwards-compatible when absent", () => {
    const headersMap = buildTimingResponseHeaders(42.34);
    expect(headersMap).toEqual({
      "server-timing": "app;dur=42.3",
      "x-pokebots-handler-ms": "42.3",
    });
    expect(formatServerTimingHeader(42.34)).toBe("app;dur=42.3");
    expect(formatHandlerMsHeader(42.34)).toBe("42.3");

    expect(parseServerTimingMs(headersMap)).toBe(42.3);
    expect(parseServerTimingMs({ "Server-Timing": "db;dur=5, app;dur=19.8" })).toBe(19.8);
    expect(parseServerTimingMs(new Headers({ "server-timing": "app;dur=71.2" }))).toBe(71.2);

    // Older servers omit timing headers altogether.
    expect(parseServerTimingMs(undefined)).toBeNull();
    expect(parseServerTimingMs({})).toBeNull();
    expect(parseServerTimingMs(new Headers())).toBeNull();

    const legacyClientReport = evaluateSlowRpc({
      method: "GET",
      path: "/v1/agents",
      transport: "webrtc",
      totalMs: 615,
      serverMs: parseServerTimingMs(undefined),
      reqBytes: 40,
      resBytes: 500,
      status: 200,
      ok: true,
    });
    expect(legacyClientReport?.serverMs).toBeNull();
    expect(legacyClientReport?.wireMs).toBeNull();
  });

  it("propagates Server-Timing over HTTP and emits redacted server slow-call logs", async () => {
    const lines: string[] = [];
    const logger = createOpenBotLogger("slow-call", (line) => {
      lines.push(line);
    });

    const server = createServer((req, res) => {
      const startedAt = performance.now();
      startHttpResponseTiming(res, startedAt);
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const bodyBytes = Buffer.concat(chunks);
        recordRequestBytes(req, bodyBytes.byteLength);
        const payload = JSON.stringify({ ok: true });
        const resBytes = Buffer.byteLength(payload, "utf8");
        stampHttpResponseTiming(res, resBytes);
        res.writeHead(200, { "Content-Type": "application/json", "Content-Length": String(resBytes) });
        res.end(payload);

        const timing = readHttpResponseTiming(res);
        const serverSlow = evaluateServerSlowRpc({
          method: req.method ?? "GET",
          path: req.url ?? "/",
          transport: "http",
          handlerMs: performance.now() - startedAt,
          reqBytes: readRecordedRequestBytes(req),
          resBytes: timing?.resBytes ?? resBytes,
          status: res.statusCode,
          ok: true,
          thresholdMs: 0,
        });
        if (serverSlow) {
          logger.warn("Slow Team API call", {
            ...toServerSlowRpcLogData(serverSlow),
            summary: formatServerSlowRpcSummary(serverSlow),
          });
        }
      });
    });
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected TCP server address.");
    const port = address.port;
    const reqPayload = JSON.stringify({ secretBody: "Bearer topsecret12345" });
    const response = await fetch(`http://127.0.0.1:${port}/v1/agents/agent-9876/messages?token=secret-token-value`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: reqPayload,
    });

    expect(response.status).toBe(200);
    const parsedServerMs = parseServerTimingMs(response.headers);
    expect(parsedServerMs).not.toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("POST /v1/agents/:id/messages");
    expect(lines[0]).not.toContain("agent-9876");
    expect(lines[0]).not.toContain("secret-token-value");
    expect(lines[0]).not.toContain("topsecret12345");
  });

  it("keeps compressed WebRTC RPC results backwards-compatible when timing headers are attached", () => {
    const deflated = deflateRawSync(Buffer.from(JSON.stringify({ agents: [] }))).toString("base64url");
    const wireResult = {
      status: 200,
      body: null,
      deflated,
      headers: buildTimingResponseHeaders(37.6),
    };
    expect(compressedRpcResult(wireResult)).toEqual({ status: 200, deflated });
    expect(parseServerTimingMs(wireResult.headers)).toBe(37.6);
  });
});
