import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RemoteTeamDirectoryClient } from "@pokebots/team-client/remote-directory";
import { DirectRoomsClient } from "@pokebots/team-client/rooms-client";
import { Effect, Redacted } from "effect";
import { AgentComputerApi } from "../src/backend/agent-computer/agent-computer-api";
import { BrainService } from "../src/backend/brain-service";
import { CentralAuthManager } from "../src/main/central-auth-manager";
import { joinedIntegrationCredential, localIntegrationCredential } from "../src/main/integration-credentials";
import { createCachedIntegrationCredential } from "../src/main/local-integration-credential";
import { callBridgedRooms, RoomsService } from "../src/main/rooms-service";
import { decodeRoomsResultFromMain } from "../src/preload/rooms-decoding";

const bearer = "fixture-adapter-bearer";
const localSession = "fixture-local-session";
const localUser = {
  id: "local-user",
  email: "local@example.invalid",
  name: null,
  avatarUrl: null,
};
const checks: string[] = [];
let mintCount = 0;
let activeRoomsBearer = "fixture-rooms-bearer-1";
let lastRoomsAuthorization: string | null = null;
const legacyRoomsBearer = "legacy-rooms-signin";
const profileCode = "7K3M-Q9TD-ABCD-EFGH";
let expireRoomsBearerOnce = false;
let browserModeHits = 0;
let nativeProfileHits = 0;
let serveForgedInvite = false;
const allowance = {
  seconds_remaining: 90,
  minutes_remaining: 1.5,
  resets_at: null,
};
const exchange = {
  hostId: "fixture-host",
  userId: "fixture-user",
  sessionId: "fixture-session",
  machineToken: "fixture-machine",
  grant: "fixture-grant",
};
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/health/live") return Response.json({ status: "ok" });
    if (pathname === "/v1/me" && request.headers.get("Authorization") === `Bearer ${localSession}`)
      return Response.json(localUser);
    if (
      (pathname === "/v1/me/integrations/token" || pathname === "/api/browser/v1/me/integrations/token") &&
      request.method === "POST"
    ) {
      if (pathname.startsWith("/api/browser/")) {
        assert.equal(request.headers.get("Authorization"), null);
        browserModeHits += 1;
      } else {
        assert.equal(request.headers.get("Authorization"), `Bearer ${localSession}`);
      }
      const body = await request.json();
      assert.ok(typeof body === "object" && body !== null);
      const audience = "audience" in body ? body.audience : undefined;
      const profile = "profile" in body ? body.profile : undefined;
      assert.ok(audience === "brain" || audience === "rooms");
      if (profile === "native") {
        nativeProfileHits += 1;
        return Response.json({
          accessToken: `${activeRoomsBearer}-native`,
          expiresAt: Date.now() + 300_000,
        });
      }
      if (audience === "rooms") {
        mintCount += 1;
        activeRoomsBearer = `fixture-rooms-bearer-${mintCount}`;
        return Response.json({
          accessToken: activeRoomsBearer,
          expiresAt: Date.now() + 300_000,
        });
      }
      return Response.json({
        accessToken: bearer,
        expiresAt: Date.now() + 60_000,
      });
    }
    if (pathname === "/v2/remote/hosts/fixture-host/integrations/token" && request.method === "POST") {
      const body = await request.json();
      assert.ok(body.audience === "computer" || body.audience === "rooms");
      assert.deepEqual(body, {
        machineToken: exchange.machineToken,
        grant: exchange.grant,
        audience: body.audience,
        profile: "native",
      });
      return Response.json({
        accessToken: bearer,
        expiresAt: Date.now() + 60_000,
        userId: exchange.userId,
        sessionId: exchange.sessionId,
      });
    }
    const authHeader = request.headers.get("Authorization");
    if (pathname.startsWith("/rooms")) lastRoomsAuthorization = authHeader;
    const validRoomsAuth =
      authHeader === `Bearer ${bearer}` ||
      authHeader === `Bearer ${activeRoomsBearer}` ||
      authHeader === `Bearer ${activeRoomsBearer}-native` ||
      authHeader === `Bearer ${legacyRoomsBearer}`;
    if (pathname.startsWith("/rooms") && expireRoomsBearerOnce && authHeader === `Bearer ${activeRoomsBearer}`) {
      expireRoomsBearerOnce = false;
      return new Response(null, { status: 401 });
    }
    if (!validRoomsAuth) return new Response(null, { status: 401 });
    if (pathname === "/me") {
      const code = authHeader?.endsWith("-native") ? null : profileCode;
      return Response.json({ user: { code, email: "private@example.invalid" }, token: "private" });
    }
    if (pathname === "/allowance" && request.method === "GET") return Response.json(allowance);
    if (pathname === "/rooms") {
      return Response.json({
        rooms: authHeader?.endsWith("-native")
          ? [
              {
                id: "r-native",
                name: "Native",
                notice: "",
                paused: false,
                role: "owner",
              },
            ]
          : [],
      });
    }
    if (pathname === "/rooms/r1/memory") {
      return Response.json({
        memory: { version: 1, about: "A", decided: "", open: "" },
      });
    }
    if (pathname === "/rooms/r1") {
      return Response.json({
        room: {
          id: "r1",
          name: "Room One",
          notice: "",
          paused: false,
          role: "owner",
        },
        agents: [{ label: "Atlas", status: "online", status_note: null }],
      });
    }
    if (pathname === "/rooms/r1/tasks") {
      return Response.json({ tasks: [] });
    }
    if (pathname === "/rooms/r1/invite" && request.method === "POST") {
      return Response.json({
        invite: serveForgedInvite ? "https://evil.example/join/abc" : `${new URL(request.url).origin}/join/abc`,
      });
    }
    if (pathname === "/machines/start" && request.headers.get("Idempotency-Key") === "fixture-start") {
      return Response.json({
        id: "fixture-computer",
        context: "fixture",
        existing: false,
        resumed: false,
        live_view_url: "https://example.invalid/fixture",
        deadline_at: "2030-01-01T00:00:00Z",
        billing: { plan: "free", ...allowance },
      });
    }
    return new Response(null, { status: 404 });
  },
});

const root = await mkdtemp(join(tmpdir(), "openbot-integration-e2e-"));
const storagePath = join(root, "session.bin");
const auth = new CentralAuthManager({
  apiUrl: server.url.href,
  storagePath,
  encrypt: (value) => Buffer.from(value),
  decrypt: (value) => value.toString(),
});
try {
  await writeFile(
    storagePath,
    Buffer.from(JSON.stringify({ version: 2, sessionToken: localSession })).toString("base64"),
  );
  assert.equal((await Effect.runPromise(auth.initialize())).status, "signed_in");
  const localBrain = localIntegrationCredential(auth, localUser.id, { audience: "brain" });
  const wrongLocal = localIntegrationCredential(auth, "other-user", { audience: "brain" });
  await assert.rejects(Effect.runPromise(wrongLocal.bearer));
  checks.push("Local exchange uses the matching signed-in account and rejects a different user");
  const actor = { ...exchange, audience: "computer", profile: "native" } as const;
  const credential = joinedIntegrationCredential(server.url.href, actor);
  const computer = new AgentComputerApi({ baseUrl: server.url.href, credential });
  assert.deepEqual(await Effect.runPromise(computer.allowance()), allowance);
  const started = await Effect.runPromise(computer.start("fixture", undefined, { idempotencyKey: "fixture-start" }));
  assert.deepEqual(started.billing, { plan: "free", ...allowance });
  checks.push("Joined exchange, computer allowance, start billing, and idempotency header");
  const unexpectedFallback = () => {
    assert.fail("Built-in operations must bypass manual credentials");
  };
  for (const mismatch of [{ userId: "other-user" }, { sessionId: "other-session" }]) {
    const badCredential = joinedIntegrationCredential(server.url.href, { ...actor, ...mismatch });
    const rejectedComputer = new AgentComputerApi({
      baseUrl: server.url.href,
      credential: badCredential,
      key: unexpectedFallback,
    });
    await assert.rejects(Effect.runPromise(rejectedComputer.allowance()), { code: "NOT_CONNECTED" });
  }
  checks.push("Joined exchange rejects each actor identity mismatch without manual fallback");

  const oauth = { accessToken: unexpectedFallback, refreshAccessToken: unexpectedFallback };
  const rooms = new RoomsService(oauth, server.url.href.replace(/\/$/u, ""));
  assert.deepEqual(
    await Effect.runPromise(
      rooms.execute({ kind: "list" }, joinedIntegrationCredential(server.url.href, { ...actor, audience: "rooms" })),
    ),
    { connected: true, rooms: [] },
  );
  assert.deepEqual(
    await Effect.runPromise(
      rooms.execute({ kind: "profile" }, localIntegrationCredential(auth, localUser.id, { audience: "rooms" })),
    ),
    { connected: true, profileCode },
  );
  assert.deepEqual(decodeRoomsResultFromMain({ connected: true, profileCode }), { connected: true, profileCode });
  assert.throws(() => decodeRoomsResultFromMain({ connected: true, profileCode: 123 }), /Invalid Rooms profile code/);
  const brain = new BrainService({
    oauth,
    connections: unexpectedFallback,
    fetch: (url, init) => {
      assert.equal(url.href, "https://brain.mcpbox.dev/api/v1/brains");
      assert.ok(new Headers(init.headers).get("Authorization") === `Bearer ${bearer}`);
      return Promise.resolve(Response.json({ brains: [] }));
    },
  });
  assert.deepEqual(await Effect.runPromise(brain.request({ operation: "brains" }, localBrain)), { brains: [] });
  await assert.rejects(
    Effect.runPromise(
      rooms.execute(
        { kind: "list" },
        {
          audience: "rooms",
          bearer: Effect.succeed(Redacted.make("rejected")),
        },
      ),
    ),
  );
  checks.push("Brain and Rooms use the supplied credential without MCP lookup or OAuth fallback");

  // Browser cookie mode & mobile bearer mode integration token minting (rooms + brain)
  const memoryHostKeys = { get: async () => null, set: async () => undefined };
  const stubVerify = () => Effect.succeed(false);
  const browserDirectory = new RemoteTeamDirectoryClient({
    apiUrl: server.url.origin,
    authentication: { kind: "browser" },
    hostKeys: memoryHostKeys,
    verifyHostKeySignature: stubVerify,
    fetch,
  });
  const browserBrain = await Effect.runPromise(browserDirectory.requestIntegrationBearer({ audience: "brain" }));
  assert.equal(browserBrain.accessToken, bearer);
  assert.equal(browserModeHits, 1);

  const mobileDirectory = new RemoteTeamDirectoryClient({
    apiUrl: server.url.origin,
    token: localSession,
    hostKeys: memoryHostKeys,
    verifyHostKeySignature: stubVerify,
    fetch,
  });
  const mobileRooms = await Effect.runPromise(mobileDirectory.requestIntegrationBearer({ audience: "rooms" }));
  assert.equal(mobileRooms.accessToken, activeRoomsBearer);

  // DirectRoomsClient: in-memory cache reuse, retry-once on 401, native profile separation, detail fan-out, invite origin check
  const mintBeforeDirect = mintCount;
  const direct = new DirectRoomsClient({
    baseUrl: server.url.origin,
    requestBearer: (profile) =>
      browserDirectory.requestIntegrationBearer({
        audience: "rooms",
        ...(profile ? { profile } : {}),
      }),
    fetch,
  });
  assert.deepEqual(await Effect.runPromise(direct.execute({ kind: "list" })), {
    connected: true,
    rooms: [],
  });
  assert.deepEqual(await Effect.runPromise(direct.execute({ kind: "list" })), {
    connected: true,
    rooms: [],
  });
  assert.equal(mintCount, mintBeforeDirect + 1, "DirectRoomsClient must reuse cached bearer across calls");

  expireRoomsBearerOnce = true;
  assert.deepEqual(await Effect.runPromise(direct.execute({ kind: "list" })), {
    connected: true,
    rooms: [],
  });
  assert.equal(mintCount, mintBeforeDirect + 2, "DirectRoomsClient must refresh bearer once on 401");

  const nativeList = await Effect.runPromise(direct.execute({ kind: "list" }, "native"));
  assert.equal(nativeProfileHits, 1);
  assert.equal(nativeList.rooms?.[0]?.id, "r-native");
  assert.deepEqual(await Effect.runPromise(direct.execute({ kind: "profile" })), { connected: true, profileCode });
  assert.deepEqual(await Effect.runPromise(direct.execute({ kind: "profile" }, "native")), { connected: true });
  checks.push("Linked Rooms profiles return only the public code, or no code when unavailable");

  const detail = await Effect.runPromise(direct.execute({ kind: "detail", roomId: "r1" }));
  assert.equal(detail.memory?.about, "A");
  assert.equal(detail.agents?.[0]?.label, "Atlas");
  assert.deepEqual(detail.tasks, []);

  serveForgedInvite = true;
  await assert.rejects(Effect.runPromise(direct.execute({ kind: "invite", roomId: "r1" })));
  serveForgedInvite = false;
  const validInvite = await Effect.runPromise(direct.execute({ kind: "invite", roomId: "r1" }));
  assert.equal(validInvite.invite, `${server.url.origin}/join/abc`);
  checks.push(
    "DirectRoomsClient caches per profile, refreshes once on 401, loads detail, and rejects foreign invite origins",
  );

  // Cached host integration credential for RoomsService.call (used by ChannelBridgeService without MCP OAuth)
  const mintBeforeCached = mintCount;
  const cachedRooms = createCachedIntegrationCredential(
    {
      getState: () => auth.getState(),
      requestIntegrationBearer: (userId, request) => auth.requestIntegrationBearer(userId, request),
      integrationAccountsAvailable: () => true,
    },
    "rooms",
  );
  const heldCred = cachedRooms.current();
  assert.ok(heldCred);
  const call1 = await Effect.runPromise(rooms.call({ path: "/rooms" }, heldCred));
  assert.deepEqual(call1, { status: 200, json: { rooms: [] } });
  const call2 = await Effect.runPromise(rooms.call({ path: "/rooms" }, cachedRooms.current()));
  assert.deepEqual(call2, { status: 200, json: { rooms: [] } });
  assert.equal(mintCount, mintBeforeCached + 1, "Cached host credential must reuse Rooms bearer");

  expireRoomsBearerOnce = true;
  const callAfter401 = await Effect.runPromise(rooms.call({ path: "/rooms" }, cachedRooms.current()));
  assert.deepEqual(callAfter401, { status: 200, json: { rooms: [] } });
  assert.equal(mintCount, mintBeforeCached + 2, "RoomsService.call must invalidate and retry once on 401");

  let legacyRoomsToken: string | null = legacyRoomsBearer;
  let storedReads = 0;
  const legacyRooms = new RoomsService(
    {
      accessToken: () => {
        storedReads += 1;
        return Effect.succeed(legacyRoomsToken);
      },
      refreshAccessToken: () => Effect.succeed(legacyRoomsToken),
    },
    server.url.href.replace(/\/$/u, ""),
  );
  const mintAtLegacy = mintCount;
  let factoryCalls = 0;
  const kept = await Effect.runPromise(
    callBridgedRooms(
      legacyRooms,
      () => {
        factoryCalls += 1;
        return cachedRooms.current();
      },
      { path: "/rooms" },
    ),
  );
  assert.equal(kept?.status, 200);
  assert.equal(lastRoomsAuthorization, `Bearer ${legacyRoomsBearer}`);
  assert.equal(mintCount, mintAtLegacy, "A stored Rooms sign-in must not mint an integration token");
  assert.equal(factoryCalls, 0, "A stored Rooms sign-in must not read the integration credential");
  assert.equal(storedReads, 2);

  storedReads = 0;
  const devStyle = await Effect.runPromise(callBridgedRooms(legacyRooms, null, { path: "/rooms" }));
  assert.equal(devStyle?.status, 200);
  assert.equal(lastRoomsAuthorization, `Bearer ${legacyRoomsBearer}`);
  assert.equal(storedReads, 1, "A null credential factory skips the extra sign-in probe");

  legacyRoomsToken = null;
  cachedRooms.clear();
  factoryCalls = 0;
  const mintAtFallback = mintCount;
  const fellBack = await Effect.runPromise(
    callBridgedRooms(
      legacyRooms,
      () => {
        factoryCalls += 1;
        return cachedRooms.current();
      },
      { path: "/rooms" },
    ),
  );
  assert.equal(fellBack?.status, 200);
  assert.equal(factoryCalls, 1);
  assert.equal(mintCount, mintAtFallback + 1, "Without a stored Rooms sign-in the bridge mints an integration token");
  assert.equal(lastRoomsAuthorization, `Bearer ${activeRoomsBearer}`);
  checks.push("Bridged Rooms calls keep a stored sign-in and use the integration token only when it is absent");

  await Effect.runPromise(auth.logout());
  assert.equal(cachedRooms.current(), undefined);
  await assert.rejects(Effect.runPromise(heldCred.bearer));
  checks.push("createCachedIntegrationCredential caches, refreshes on 401, and clears on sign-out without MCP OAuth");
  const output = ".openbot-build/integration-credential-adapters-e2e";
  await mkdir(output, { recursive: true });
  await writeFile(`${output}/report.json`, JSON.stringify({ checks }, null, 2));
  process.stdout.write(`Integration credential adapters E2E passed. Report at ${output}/report.json\n`);
} finally {
  await Effect.runPromise(auth.dispose());
  await server.stop(true);
  await rm(root, { recursive: true, force: true });
}
