// A fake Shiply (https://devices.mcpbox.dev) on a loopback port, for `scripts/shiply-e2e.ts`. It
// implements the calls that Pokebots makes: the device link with refresh rotation, the device
// operations, frames, control, replays, the event stream and the host poll. Each person sees only
// their own sessions. It has switches for an outage, a lost refresh answer, an expired access token
// and a removed link. It holds no real credential.

import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";

export const FIXTURE_PAID_DEVICE = "cloud:namespace:ios.simulator";
export const FIXTURE_FREE_DEVICE = "linux:chromium";
export const FIXTURE_MAX_CENTS = 60;
/** The replay of each session: larger than two chunks of `shiply-v1`. */
export const FIXTURE_REPLAY = randomBytes(2 * 1024 * 1024);
/** The frame of each session: the PNG signature and a mark. */
export const FIXTURE_FRAME = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from("frame")]);

type Body = DynamicRecord;

const label = (value: unknown) =>
  typeof value === "string" && value.length > 0 && value.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(value);
const uuid = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);

interface Link {
  id: string;
  email: string;
  scopes: string[];
  access: Map<string, number>;
  refresh: string;
  /** The refresh token before this one stays valid for a lost answer. */
  previous: string | null;
  revoked: boolean;
  included?: boolean;
}

interface Pending {
  deviceCode: string;
  userCode: string;
  scopes: string[];
  decision: "pending" | "denied" | { email: string };
}

interface Session {
  owner: string;
  key: string;
  value: Body;
}

export interface HostCommand {
  id: string;
  device: string;
  lease: string;
  action: Body;
  deadline: number;
  task?: string;
}

export async function startShiplyFixture(
  options: { verifyIncludedProof?: (proof: string) => Promise<string | null>; verificationOrigin?: string } = {},
) {
  const pending: Pending[] = [];
  const links: Link[] = [];
  const sessions: Session[] = [];
  const approvals = new Map<string, { email: string; device: string }>();
  const streams = new Set<{ email: string; response: ServerResponse }>();
  /** Every secret that the fixture made. None may reach a client, an agent or a log. */
  const secrets: string[] = [];
  const hostPolls: Body[] = [];
  const controls: Body[] = [];
  const hostReplies: Body[] = [];
  const hostReplays: { query: string; bytes: Buffer }[] = [];
  const hostCommands: HostCommand[] = [];
  const hostLeases: { lease: string; device: string; until: number; task: string }[] = [];
  const counts = { refresh: 0, revoke: 0, replayRanges: 0, approve: 0, included: 0 };
  let offline = false;
  let loseRefreshAnswer = false;
  let sequence = 0;
  let base = "";

  const secret = (prefix: string) => {
    const value = `${prefix}${randomBytes(18).toString("base64url")}`;
    secrets.push(value);
    return value;
  };

  function send(response: ServerResponse, status: number, body: Body | null) {
    response.writeHead(status, body ? { "content-type": "application/json" } : {});
    response.end(body ? JSON.stringify(body) : undefined);
  }

  function tokens(link: Link): Body {
    const access = secret("shl_");
    link.access.set(access, Date.now() + 3_600_000);
    link.previous = link.refresh || null;
    link.refresh = secret("shr_");
    return {
      access_token: access,
      refresh_token: link.refresh,
      token_type: "Bearer",
      expires_in: 3_600,
      scope: link.scopes.join(" "),
      link: { id: link.id, name: link.email.split("@")[0], email: link.email },
    };
  }

  function linkToken(response: ServerResponse, body: Body) {
    if (body.grant_type === "device_code") {
      const flow = pending.find((entry) => entry.deviceCode === body.device_code);
      if (!flow) return send(response, 400, { error: "expired_token" });
      if (flow.decision === "pending") return send(response, 400, { error: "authorization_pending" });
      if (flow.decision === "denied") return send(response, 400, { error: "access_denied" });
      const link: Link = {
        id: `link-${links.length + 1}`,
        email: flow.decision.email,
        scopes: flow.scopes,
        access: new Map(),
        refresh: "",
        previous: null,
        revoked: false,
      };
      links.push(link);
      pending.splice(pending.indexOf(flow), 1);
      return send(response, 200, tokens(link));
    }
    counts.refresh += 1;
    const link = links.find((entry) => entry.refresh === body.refresh_token || entry.previous === body.refresh_token);
    if (!link || link.revoked) return send(response, 400, { error: "invalid_grant" });
    const answer = tokens(link);
    if (loseRefreshAnswer) {
      loseRefreshAnswer = false;
      // The token rotated, and the answer does not arrive. The old token stays valid.
      link.previous = String(body.refresh_token);
      response.destroy();
      return;
    }
    return send(response, 200, answer);
  }

  const free = (id: string) => id !== FIXTURE_PAID_DEVICE;

  function device(id: string): Body {
    const host = /^host:([^:]+):(.+)$/u.exec(id);
    return {
      id,
      name: host ? "Offered iPhone" : free(id) ? "Linux browser" : "Cloud iPhone",
      where: host ? "host" : free(id) ? "linux" : "cloud",
      os: free(id) && !host ? "linux" : "ios",
      kind: free(id) && !host ? "container" : "simulator",
      model: null,
      browser: free(id) && !host ? "chromium" : null,
      provider: free(id) ? "shiply-linux" : "namespace",
      host: host ? { id: host[1], name: "E2E Mac" } : null,
      availability: "available",
      note: null,
      free: free(id),
      estimatedCents: free(id) ? 0 : 40,
      maxCents: free(id) ? 0 : FIXTURE_MAX_CENTS,
      capabilities: ["screen", "tap", "input"],
      // A field that no contract names. It must not pass to a client.
      apiKey: "fixture-provider-key",
    };
  }

  function offered(email: string): string[] {
    const latest = hostPolls.findLast((poll) => poll.email === email);
    if (!latest || !isDynamicRecord(latest.host) || !Array.isArray(latest.devices)) return [];
    const hostId = String(latest.host.id);
    return latest.devices.filter(isDynamicRecord).map((entry) => `host:${hostId}:${String(entry.id)}`);
  }

  function session(owner: string, ref: Body): Session | undefined {
    return sessions.find(
      (entry) => entry.owner === owner && entry.value.task === ref.task && entry.value.lease === ref.lease,
    );
  }

  function emit(email: string, type = "session") {
    sequence += 1;
    for (const stream of streams)
      if (stream.email === email) stream.response.write(`data: ${JSON.stringify({ seq: sequence, type })}\n\n`);
  }

  function operation(response: ServerResponse, link: Link, name: string, body: Body) {
    const owner = link.email;
    const policy = {
      stopped: false,
      paid: true,
      dailyLimitCents: 500,
      monthlyLimitCents: 2_000,
      spentTodayCents: 0,
      spentMonthCents: 0,
    };
    const usage = link.included
      ? {
          usage: {
            remainingCents: 30,
            remainingStarts: Math.max(0, 2 - sessions.filter((entry) => entry.owner === owner).length),
            resetAt: Date.now() + 2_592_000_000,
            dailyResetAt: Date.now() + 86_400_000,
            maxMinutes: 5,
          },
        }
      : {};
    if (name === "device_list")
      return send(
        response,
        200,
        link.included
          ? { devices: [device(FIXTURE_FREE_DEVICE)], ...usage }
          : {
              devices: [device(FIXTURE_FREE_DEVICE), device(FIXTURE_PAID_DEVICE), ...offered(owner).map(device)],
              connections: [
                { provider: "namespace", name: "Namespace", state: "connected", message: null, url: `${base}/x` },
              ],
              policy,
            },
      );
    if (name === "device_route")
      return send(response, 200, {
        needs: { platforms: ["web"], native: false, why: "The goal needs a web page only." },
        stages: [{ platform: "web", native: false, why: "Cheap check first." }],
        choice: { ...device(FIXTURE_FREE_DEVICE), quoteId: "quote-free" },
        alternatives: [{ ...device(FIXTURE_PAID_DEVICE), quoteId: "quote-paid" }],
        reason: "Free Linux browser.",
        approval: null,
      });
    if (name === "device_start") {
      if (link.included && Number(body.minutes) > 5)
        return send(response, 400, { error: "INCLUDED_DURATION", ...usage });
      if (link.included && body.platform === "linux" && body.goal === "Test a native Linux app")
        return send(response, 400, { error: "INCLUDED_UNSUPPORTED", ...usage });
      if (link.included && body.platform === "ios")
        return send(response, 200, {
          state: "unavailable",
          code: "INCLUDED_UNAVAILABLE",
          reason: "No included iOS provider is available.",
          ...usage,
        });
      const id = typeof body.device === "string" ? body.device : FIXTURE_FREE_DEVICE;
      const known = sessions.find((entry) => entry.owner === owner && entry.key === body.key);
      if (known) return send(response, 200, { state: "ready", session: known.value, reason: "Same key.", attempts: 1 });
      if (!free(id)) {
        const approval = typeof body.approval === "string" ? approvals.get(body.approval) : undefined;
        if (!approval || approval.email !== owner || approval.device !== id)
          return send(response, 200, {
            state: "approval_required",
            approval: { estimatedCents: 40, maxCents: FIXTURE_MAX_CENTS, provider: "namespace", minutes: 10 },
            choice: { ...device(id), quoteId: "quote-paid" },
            reason: "A paid iPhone needs an approval.",
          });
        approvals.delete(String(body.approval));
      }
      const number = sessions.length + 1;
      const value: Body = {
        task: `task-${number}`,
        lease: `lease-${number}`,
        goal: body.goal,
        device: device(id),
        state: "ready",
        reason: "Ready.",
        startedAt: Date.now(),
        until: Date.now() + (link.included ? 300_000 : 600_000),
        endedAt: null,
        free: free(id),
        estimatedCents: free(id) ? 0 : 40,
        maxCents: free(id) ? 0 : FIXTURE_MAX_CENTS,
        actualCents: 0,
        capabilities: ["screen", "tap", "input"],
        control: "agent",
        replay: { state: "recording", id: null, mime: null },
        endReason: null,
        viewerUrl: "https://devices.mcpbox.dev/s/1",
      };
      sessions.push({ owner, key: String(body.key), value });
      emit(owner);
      return send(response, 200, {
        state: "ready",
        session: value,
        reason: "Ready.",
        attempts: 1,
        ...(usage.usage
          ? { usage: { ...usage.usage, remainingStarts: Math.max(0, usage.usage.remainingStarts - 1) } }
          : {}),
      });
    }
    if (name === "session_list")
      return send(response, 200, {
        sessions: sessions.filter((entry) => entry.owner === owner).map((e) => e.value),
      });
    const current = session(owner, body);
    if (!current) return send(response, 404, { error: { code: "NOT_FOUND" } });
    if (name === "session_get") return send(response, 200, current.value);
    if (name === "device_act") {
      const action = isDynamicRecord(body.action) ? body.action : {};
      return send(
        response,
        200,
        action.type === "screen" ? { base64: FIXTURE_FRAME.toString("base64") } : { ok: true },
      );
    }
    if (name === "device_release" || name === "device_next") {
      Object.assign(current.value, {
        state: "ended",
        endedAt: Date.now(),
        endReason: "released",
        replay: { state: "ready", id: `replay-${String(current.value.lease)}`, mime: "video/mp4" },
      });
      emit(owner);
      return send(response, 200, { ok: true });
    }
    return send(response, 404, { error: { code: "NOT_FOUND" } });
  }

  async function route(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const body = (): Body => {
      const value = raw.length ? JSON.parse(raw.toString("utf8")) : {};
      return isDynamicRecord(value) ? value : {};
    };
    if (offline) return send(response, 503, { error: "unavailable" });

    if (url.pathname === "/link/device_authorization") {
      const input = body();
      if (!isDynamicRecord(input.client) || !label(input.client.name) || !uuid(input.client.instance))
        return send(response, 400, { error: "invalid_request" });
      const flow: Pending = {
        deviceCode: secret("dev_"),
        userCode: `CODE-${pending.length + links.length + 1}`,
        scopes: Array.isArray(input.scopes) ? input.scopes.map(String) : [],
        decision: "pending",
      };
      pending.push(flow);
      return send(response, 200, {
        device_code: flow.deviceCode,
        user_code: flow.userCode,
        verification_uri: `${options.verificationOrigin ?? base}/dashboard`,
        verification_uri_complete: `${options.verificationOrigin ?? base}/dashboard?link=${flow.userCode}`,
        expires_in: 600,
        interval: 1,
      });
    }
    if (url.pathname === "/link/included") {
      const { proof } = body();
      const email = typeof proof === "string" ? await options.verifyIncludedProof?.(proof) : null;
      if (!email || typeof proof !== "string") return send(response, 401, { error: { code: "INVALID_PROOF" } });
      counts.included += 1;
      secrets.push(proof);
      const access = secret("shi_");
      links.push({
        id: `included-${counts.included}`,
        email,
        scopes: ["devices", "control", "replays"],
        access: new Map([[access, Date.now() + 300_000]]),
        refresh: "",
        previous: null,
        revoked: false,
        included: true,
      });
      return send(response, 200, { access_token: access, expires_in: 300, token_type: "Bearer" });
    }
    if (url.pathname === "/link/token") return linkToken(response, body());
    if (url.pathname === "/link/revoke") {
      counts.revoke += 1;
      const { token } = body();
      for (const link of links) if (link.refresh === token || link.previous === token) link.revoked = true;
      return send(response, 200, {});
    }

    const bearer = request.headers.authorization?.replace(/^Bearer /u, "") ?? "";
    const link = links.find((entry) => entry.access.has(bearer));
    if (!link) return send(response, 401, { error: { code: "TOKEN_EXPIRED" } });
    if (link.revoked) return send(response, 401, { error: { code: "LINK_REVOKED" } });
    if ((link.access.get(bearer) ?? 0) < Date.now()) return send(response, 401, { error: { code: "TOKEN_EXPIRED" } });

    if (url.pathname === "/api/v1/events") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(":ok\n\n");
      const stream = { email: link.email, response };
      streams.add(stream);
      response.on("close", () => streams.delete(stream));
      return;
    }
    const ref: Body = { task: url.searchParams.get("task"), lease: url.searchParams.get("lease") };
    if (url.pathname === "/api/v1/session/frame") {
      if (!session(link.email, ref)) return send(response, 404, { error: { code: "NOT_FOUND" } });
      if (request.headers["if-none-match"] === '"one"') return send(response, 304, null);
      response.writeHead(200, { "content-type": "image/png", etag: '"one"' });
      return response.end(FIXTURE_FRAME);
    }
    if (url.pathname === "/api/v1/session/control") {
      const input = body();
      if (!session(link.email, input)) return send(response, 404, { error: { code: "NOT_FOUND" } });
      if (!uuid(input.holder)) return send(response, 400, { error: "BAD_HOLDER" });
      if (
        isDynamicRecord(input.action) &&
        input.action.type === "tap" &&
        (!Number.isInteger(input.action.x) || !Number.isInteger(input.action.y))
      )
        return send(response, 400, { error: "BAD_COORDINATE" });
      controls.push(input);
      return send(response, 200, { control: input.op === "resume" ? "agent" : "you" });
    }
    if (url.pathname.startsWith("/api/v1/replays/")) {
      const lease = url.pathname.slice("/api/v1/replays/replay-".length);
      if (!sessions.some((entry) => entry.owner === link.email && entry.value.lease === lease))
        return send(response, 404, { error: { code: "NOT_FOUND" } });
      const range = /^bytes=(\d+)-(\d+)$/u.exec(request.headers.range ?? "");
      const start = Number(range?.[1] ?? 0);
      const end = Math.min(Number(range?.[2] ?? FIXTURE_REPLAY.length - 1), FIXTURE_REPLAY.length - 1);
      counts.replayRanges += 1;
      response.writeHead(206, {
        "content-type": "video/mp4",
        "content-range": `bytes ${start}-${end}/${FIXTURE_REPLAY.length}`,
      });
      return response.end(FIXTURE_REPLAY.subarray(start, end + 1));
    }
    if (url.pathname === "/api/v1/spend/approve") {
      if (!link.scopes.includes("spend")) return send(response, 403, { error: { code: "SCOPE" } });
      const input = body();
      counts.approve += 1;
      const approval = secret("apv_");
      approvals.set(approval, { email: link.email, device: String(input.device) });
      return send(response, 200, { approval, expiresAt: Date.now() + 600_000 });
    }
    if (url.pathname === "/api/v1/host/poll") {
      if (!link.scopes.includes("host")) return send(response, 403, { error: { code: "SCOPE" } });
      const input = body();
      if (
        !isDynamicRecord(input.host) ||
        !label(input.host.name) ||
        !uuid(input.host.id) ||
        !Array.isArray(input.devices) ||
        input.devices.some((device) => !isDynamicRecord(device) || !label(device.name)) ||
        !Array.isArray(input.replies) ||
        input.replies.some(
          (reply) => !isDynamicRecord(reply) || (reply.data !== undefined && typeof reply.data !== "string"),
        )
      )
        return send(response, 400, { error: "BAD_HOST_POLL" });
      hostPolls.push({ ...input, email: link.email });
      if (Array.isArray(input.replies)) hostReplies.push(...input.replies.filter(isDynamicRecord));
      // Held a short time, as the real poll is, so that the host does not spin.
      await Bun.sleep(hostCommands.length ? 0 : 20);
      return send(response, 200, { commands: hostCommands.splice(0), leases: hostLeases, epoch: 1 });
    }
    if (url.pathname === "/api/v1/host/replay") {
      hostReplays.push({ query: url.search, bytes: raw });
      return send(response, 200, {});
    }
    const name = /^\/api\/v1\/([a-z_]+)$/u.exec(url.pathname)?.[1];
    if (name) return operation(response, link, name, body());
    return send(response, 404, { error: { code: "NOT_FOUND" } });
  }

  const server = createServer((request, response) => {
    route(request, response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The fixture has no port.");
  base = `http://127.0.0.1:${address.port}`;

  const linkOf = (email: string) => links.findLast((entry) => entry.email === email && !entry.revoked);

  return {
    url: base,
    secrets,
    counts,
    hostPolls,
    controls,
    hostReplies,
    hostReplays,
    hostCommands,
    hostLeases,
    emit,
    /** The person compares the code on the Shiply page and approves. */
    approve(userCode: string, email: string) {
      const flow = pending.find((entry) => entry.userCode === userCode);
      if (!flow) throw new Error("No link waits for this code.");
      flow.decision = { email };
    },
    deny(userCode: string) {
      const flow = pending.find((entry) => entry.userCode === userCode);
      if (flow) flow.decision = "denied";
    },
    revoke(email: string) {
      const link = linkOf(email);
      if (link) link.revoked = true;
    },
    expireAccess(email: string) {
      const link = linkOf(email);
      if (link) for (const token of link.access.keys()) link.access.set(token, 0);
    },
    setOffline(value: boolean) {
      offline = value;
      if (value) for (const stream of streams) stream.response.destroy();
    },
    loseNextRefreshAnswer() {
      loseRefreshAnswer = true;
    },
    streams: (email: string) => [...streams].filter((stream) => stream.email === email).length,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
