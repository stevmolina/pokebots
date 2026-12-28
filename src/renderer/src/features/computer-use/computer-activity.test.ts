import {
  decodeRemoteComputerSessions,
  type RemoteComputerSession,
  type SessionRunnerSession,
} from "@pokebots/contracts/ipc";
import {
  REMOTE_COMPUTER_CALL_EVENT,
  remoteComputerCallEvent,
} from "@pokebots/contracts/team-protocol/remote-computer-use-v1";
import { describe, expect, it } from "vitest";
import {
  buildComputerActivityAvatarLookup,
  buildComputerActivityEntries,
  resolveComputerActivityAvatar,
  summarizeComputerActivity,
} from "./computer-activity";

function chatSession(overrides: Partial<SessionRunnerSession> = {}): SessionRunnerSession {
  return {
    serverId: "vps-1",
    serverName: "Personal VPS",
    sessionKey: "sess-1",
    agentName: "Builder",
    title: "Fix sidebar",
    provider: "claude",
    workFolder: "/tmp/work",
    startedAt: 1_000,
    busy: true,
    ...overrides,
  };
}

function remoteSession(overrides: Partial<RemoteComputerSession> = {}): RemoteComputerSession {
  return {
    serverId: "vps-1",
    serverName: "Personal VPS",
    agentNames: ["Builder"],
    startedAt: 1_000,
    busy: true,
    ...overrides,
  };
}

describe("buildComputerActivityEntries", () => {
  it("merges screen control and chat into one row when the same bot runs both", () => {
    const entries = buildComputerActivityEntries([remoteSession()], [chatSession()]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      key: "both:vps-1",
      actorLabel: "Builder",
      usesServerFallback: false,
      kinds: ["control", "chat"],
      busy: true,
    });
  });

  it("keeps separate rows when different bots use screen and chat on the same server", () => {
    const entries = buildComputerActivityEntries(
      [remoteSession({ agentNames: ["Builder"] })],
      [chatSession({ agentName: "Scout" })],
    );
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ key: "control:vps-1", actorLabel: "Builder", kinds: ["control"] });
    expect(entries[1]).toMatchObject({ key: "chat:vps-1", actorLabel: "Scout", kinds: ["chat"] });
  });

  it("shows +N count when multiple bots share an activity on the same server", () => {
    const entries = buildComputerActivityEntries(
      [],
      [
        chatSession({ sessionKey: "s1", agentName: "Scout", startedAt: 1_000 }),
        chatSession({ sessionKey: "s2", agentName: "Builder", startedAt: 2_000 }),
      ],
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorLabel: "Builder +1",
      agentNames: ["Builder", "Scout"],
      kinds: ["chat"],
    });
  });

  it("falls back to serverName and merges unnamed screen + chat for older hosts", () => {
    const { agentNames: _omitted, ...unnamedRemote } = remoteSession();
    const entries = buildComputerActivityEntries([unnamedRemote], [chatSession({ agentName: "" })]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      key: "both:vps-1",
      actorLabel: "Personal VPS",
      usesServerFallback: true,
      kinds: ["control", "chat"],
    });
  });
});

describe("remote-computer-use-v1 agentName wire codec", () => {
  it("preserves optional agentName on call-tool events and accepts calls without it", () => {
    const withAgent = remoteComputerCallEvent({
      type: REMOTE_COMPUTER_CALL_EVENT,
      requestId: "req-1",
      operation: "call-tool",
      tool: "click",
      arguments: "{}",
      agentName: "  Builder  ",
    });
    expect(withAgent).toEqual({
      type: REMOTE_COMPUTER_CALL_EVENT,
      requestId: "req-1",
      operation: "call-tool",
      tool: "click",
      arguments: "{}",
      agentName: "Builder",
    });

    const withoutAgent = remoteComputerCallEvent({
      type: REMOTE_COMPUTER_CALL_EVENT,
      requestId: "req-2",
      operation: "call-tool",
      tool: "click",
      arguments: "{}",
    });
    expect(withoutAgent).toEqual({
      type: REMOTE_COMPUTER_CALL_EVENT,
      requestId: "req-2",
      operation: "call-tool",
      tool: "click",
      arguments: "{}",
    });
  });

  it("decodes optional agentNames on IPC remote computer sessions", () => {
    const decoded = decodeRemoteComputerSessions([
      { serverId: "vps-1", serverName: "Personal VPS", agentNames: ["Builder", "Scout"], startedAt: 100, busy: true },
      { serverId: "vps-2", serverName: "Work VPS", startedAt: 200, busy: false },
    ]);
    expect(decoded[0]?.agentNames).toEqual(["Builder", "Scout"]);
    expect(decoded[1]?.agentNames).toBeUndefined();
  });
});

describe("summarizeComputerActivity", () => {
  it("counts total entries, screen entries, and busy screen entries", () => {
    const entries = buildComputerActivityEntries(
      [
        remoteSession({ serverId: "vps-1", serverName: "Personal VPS", agentNames: ["Builder"], busy: true }),
        remoteSession({ serverId: "vps-2", serverName: "Work VPS", agentNames: [], busy: false }),
      ],
      [chatSession({ serverId: "vps-1", serverName: "Personal VPS", agentName: "Scout", busy: false })],
    );
    expect(summarizeComputerActivity(entries)).toEqual({
      totalCount: 3,
      screenCount: 2,
      busyScreenCount: 1,
      anyBusy: true,
    });
  });

  it("reports zero screen counts when only chat sessions are active", () => {
    const entries = buildComputerActivityEntries([], [chatSession({ agentName: "Scout", busy: false })]);
    expect(summarizeComputerActivity(entries)).toEqual({
      totalCount: 1,
      screenCount: 0,
      busyScreenCount: 0,
      anyBusy: false,
    });
  });
});

describe("resolveComputerActivityAvatar", () => {
  const lookup = buildComputerActivityAvatarLookup([
    {
      serverId: "vps-1",
      agents: [
        { name: "Builder", avatarSeed: "builder-vps1", avatarHue: 150 },
        { name: "Scout", avatarSeed: "scout-vps1", avatarHue: 215 },
      ],
    },
    {
      serverId: "vps-2",
      agents: [{ name: "Builder", avatarSeed: "builder-vps2", avatarHue: 30 }],
    },
  ]);

  it("matches the bot on the same server first, ignoring case", () => {
    expect(
      resolveComputerActivityAvatar({ serverId: "vps-2", agentNames: ["builder"], usesServerFallback: false }, lookup),
    ).toMatchObject({ avatarSeed: "builder-vps2", avatarHue: 30 });
  });

  it("falls back to a unique name match when the entry server has no loaded list", () => {
    expect(
      resolveComputerActivityAvatar({ serverId: "vps-3", agentNames: ["Scout"], usesServerFallback: false }, lookup),
    ).toMatchObject({ avatarSeed: "scout-vps1", avatarHue: 215 });
  });

  it("returns undefined for server-fallback or unknown bots so the server icon renders", () => {
    expect(
      resolveComputerActivityAvatar({ serverId: "vps-1", agentNames: ["Builder"], usesServerFallback: true }, lookup),
    ).toBeUndefined();
    expect(
      resolveComputerActivityAvatar(
        { serverId: "vps-1", agentNames: ["UnknownBot"], usesServerFallback: false },
        lookup,
      ),
    ).toBeUndefined();
  });
});
