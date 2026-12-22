import type { OpenBotDesktopApi } from "@pokebots/contracts/ipc";
import type { ShiplyDevice, ShiplySession, ShiplyStatus } from "@pokebots/contracts/team-protocol/shiply-v1";

const UNLINKED: ShiplyStatus = {
  state: "unlinked",
  email: null,
  name: null,
  userCode: null,
  verificationUrl: null,
  expiresAt: null,
  reason: null,
  hostOffer: { supported: true, enabled: false, connected: false },
};

const PHONE: ShiplyDevice = {
  id: "local:preview-iphone",
  shiplyId: null,
  name: "iPhone 17 Pro",
  where: "local",
  computer: null,
  os: "iOS",
  kind: "simulator",
  model: null,
  browser: null,
  provider: null,
  availability: "available",
  note: null,
  free: true,
  estimatedCents: 0,
  maxCents: 0,
  capabilities: ["screen", "tap", "type"],
};

/** The Shiply account of each server. A link connects at once; a start books the preview phone. */
export function createMockShiply(): OpenBotDesktopApi["shiply"] {
  const statuses = new Map<string, ShiplyStatus>();
  const sessions = new Map<string, ShiplySession[]>();
  const status = (serverId: string) => statuses.get(serverId) ?? UNLINKED;
  const set = (serverId: string, next: ShiplyStatus) => {
    statuses.set(serverId, next);
    return next;
  };
  const newSession = (goal: string): ShiplySession => ({
    task: "preview-task",
    lease: "preview-lease",
    goal,
    state: "ready",
    device: {
      id: PHONE.id,
      name: PHONE.name,
      where: PHONE.where,
      computer: null,
      os: PHONE.os,
      kind: PHONE.kind,
      model: null,
      browser: null,
      provider: null,
    },
    reason: "Free on this computer.",
    startedAt: Date.now(),
    endedAt: null,
    expiresAt: Date.now() + 10 * 60_000,
    cost: { estimatedCents: 0, maxCents: 0 },
    control: "agent",
    replay: { state: "none", id: null, mime: null },
    url: null,
  });
  const find = (serverId: string) => (sessions.get(serverId) ?? [])[0] ?? newSession("Preview");
  const unavailable = () => Promise.reject(new Error("Not available in the preview."));
  return {
    status: async (serverId) => status(serverId),
    linkStart: async (serverId) => set(serverId, { ...UNLINKED, state: "linked", email: "person@example.com" }),
    linkCancel: async (serverId) => status(serverId),
    unlink: async (serverId) => set(serverId, UNLINKED),
    setHostOffer: async (input, serverId) =>
      set(serverId, {
        ...status(serverId),
        hostOffer: { supported: true, enabled: input.enabled, connected: input.enabled },
      }),
    devices: async () => ({ devices: [PHONE], connections: [], policy: null }),
    route: async () => ({
      needs: {},
      stages: [],
      choice: { device: PHONE, quoteId: null },
      alternatives: [],
      reason: "Free on this computer.",
      approval: null,
    }),
    start: async (input, serverId) => {
      const session = newSession(input.goal);
      sessions.set(serverId, [session]);
      return { state: "ready", session, reason: session.reason };
    },
    approve: unavailable,
    request: unavailable,
    sessions: async (_input, serverId) => ({ sessions: sessions.get(serverId) ?? [], requests: [] }),
    session: async (_ref, serverId) => find(serverId),
    frame: async () => ({ frame: null, unchanged: false }),
    control: async (input) => ({ control: input.op === "resume" ? "agent" : "you" }),
    stop: async (_ref, serverId) => {
      const session = { ...find(serverId), state: "released" as const, endedAt: Date.now() };
      sessions.set(serverId, [session]);
      return { session };
    },
    replay: unavailable,
  };
}
