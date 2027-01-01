import type { PokebotsDesktopApi } from "@pokebots/contracts/ipc";
import type {
  ShiplyDevice,
  ShiplyIncludedUsage,
  ShiplyLinkState,
  ShiplyRequest,
  ShiplySession,
  ShiplyStatus,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import type { ShiplyCalls } from "../features/shiply/shiply-port";

/**
 * Shiply fixtures for the preview and the stories. Nothing here reaches a device or a service:
 * the screens are drawn on a canvas and the prices are examples.
 */
export interface ShiplyMockOptions {
  link?: ShiplyLinkState;
  includedUsage?: ShiplyIncludedUsage;
  /** The sessions that exist at the start. */
  sessions?: ShiplySession[];
  requests?: ShiplyRequest[];
  /** The reads of one session fail as for a session of another member. */
  privateSessions?: boolean;
  /** Every read fails, as with a host that cannot be reached. */
  offline?: boolean;
}

const GOAL = "Check the order form on Huerta Humboldt";

function device(input: Partial<ShiplyDevice> & Pick<ShiplyDevice, "id" | "name" | "where">): ShiplyDevice {
  return {
    shiplyId: input.id,
    computer: null,
    os: "iOS 27",
    kind: "phone",
    model: null,
    browser: null,
    provider: null,
    availability: "available",
    note: null,
    free: true,
    estimatedCents: 0,
    maxCents: 0,
    capabilities: ["view", "input", "replay"],
    ...input,
  };
}

const DEVICES: ShiplyDevice[] = [
  device({ id: "local:PREVIEW-IPHONE", name: "iPhone simulator", where: "local" }),
  device({ id: "host-ipad", name: "iPad simulator", where: "host", computer: "Studio computer", kind: "tablet" }),
  device({ id: "linux-web", name: "Linux browser", where: "linux", os: "Linux", kind: "browser" }),
  device({
    id: "host-old",
    name: "Android emulator",
    where: "host",
    computer: "Studio computer",
    os: "Android 16",
    availability: "offline",
    note: "Studio computer is asleep.",
  }),
  device({
    id: "cloud-iphone",
    name: "Cloud iPhone",
    where: "cloud",
    provider: "Example Cloud",
    free: false,
    estimatedCents: 40,
    maxCents: 120,
  }),
];

export function shiplyMockSession(input: Partial<ShiplySession> = {}): ShiplySession {
  return {
    task: "task-preview",
    lease: "lease-preview",
    goal: GOAL,
    device: {
      id: "linux-web",
      name: "Linux browser",
      where: "linux",
      computer: null,
      os: "Linux",
      kind: "browser",
      model: null,
      browser: "Chromium",
    },
    state: "ready",
    reason: "Free, and the goal needs only a browser.",
    startedAt: Date.now() - 65_000,
    until: Date.now() + 600_000,
    endedAt: null,
    free: true,
    estimatedCents: 0,
    maxCents: 0,
    actualCents: 0,
    capabilities: ["view", "input", "replay"],
    control: "agent",
    replay: { state: "recording", id: null, mime: null },
    endReason: null,
    viewerUrl: null,
    ...input,
  };
}

export function shiplyMockRequest(input: Partial<ShiplyRequest> = {}): ShiplyRequest {
  return {
    requestId: "request-preview",
    goal: GOAL,
    reason: "The goal needs a real iPhone, and no free one is available.",
    device: {
      id: "cloud-iphone",
      name: "Cloud iPhone",
      where: "cloud",
      computer: null,
      os: "iOS 27",
      kind: "phone",
      model: "iPhone 17",
      browser: null,
    },
    approval: { estimatedCents: 40, maxCents: 120, provider: "Example Cloud", minutes: 10 },
    state: "pending",
    session: null,
    createdAt: Date.now(),
    ...input,
  };
}

let frames = 0;

function drawFrame(canvas: HTMLCanvasElement, label: string): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  context.fillStyle = "#f4f1e8";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#2f6b3a";
  context.fillRect(0, 0, width, 90);
  context.fillStyle = "#ffffff";
  context.font = "600 26px sans-serif";
  context.fillText("Huerta Humboldt", 24, 56);
  context.fillStyle = "#1c2433";
  context.font = "20px sans-serif";
  context.fillText(label, 24, 140);
  for (let row = 0; row < 3; row += 1) context.fillRect(24, 180 + row * 70, width - 48, 2);
  context.fillText(`Preview frame ${frames}`, 24, height - 30);
}

function canvasOf(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 390;
  canvas.height = 640;
  return canvas;
}

/** A short recording of the fixture screen. */
async function recording(): Promise<{ mime: string; bytes: Uint8Array }> {
  const canvas = canvasOf();
  drawFrame(canvas, "Replay of the session");
  if (typeof MediaRecorder === "undefined") return { mime: "video/webm", bytes: new Uint8Array([0]) };
  const recorder = new MediaRecorder(canvas.captureStream(10), { mimeType: "video/webm" });
  const parts: Blob[] = [];
  recorder.ondataavailable = (event) => parts.push(event.data);
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start();
  const timer = setInterval(() => {
    frames += 1;
    drawFrame(canvas, "Replay of the session");
  }, 100);
  await new Promise((resolve) => setTimeout(resolve, 800));
  clearInterval(timer);
  recorder.stop();
  await stopped;
  return { mime: "video/webm", bytes: new Uint8Array(await new Blob(parts).arrayBuffer()) };
}

export function createShiplyMock(options: ShiplyMockOptions = {}): ShiplyCalls {
  let link: ShiplyLinkState = options.link ?? "linked";
  let includedUsage = options.includedUsage;
  const included = () => (link === "unlinked" ? includedUsage : undefined);
  let hostOffer = false;
  let sessions = [...(options.sessions ?? [])];
  let requests = [...(options.requests ?? [])];
  let video: { mime: string; bytes: Uint8Array } | undefined;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const reach = () => {
    if (options.offline) throw new Error("The host cannot be reached.");
  };
  const status = (): ShiplyStatus => ({
    state: link,
    ...(included() ? { included: true } : {}),
    email: link === "linked" ? "member@example.com" : null,
    name: link === "linked" ? "Preview member" : null,
    userCode: link === "linking" ? "HQTR-7KPD" : null,
    verificationUrl: link === "linking" ? "https://devices.mcpbox.dev/link" : null,
    expiresAt: link === "linking" ? Date.now() + 540_000 : null,
    reason: null,
    hostOffer: { supported: true, enabled: hostOffer, connected: hostOffer },
  });
  const setLink = (next: ShiplyLinkState) => {
    link = next;
    changed();
    return status();
  };
  const find = (task: string, lease: string) => {
    const session = sessions.find((item) => item.task === task && item.lease === lease);
    if (!session || options.privateSessions) throw new Error("Not found.");
    return session;
  };
  const update = (next: ShiplySession) => {
    sessions = sessions.map((item) => (item.lease === next.lease ? next : item));
    changed();
    return next;
  };
  const book = (deviceId: string | undefined, goal: string) => {
    const chosen = DEVICES.find((item) => item.id === deviceId) ?? DEVICES[2];
    if (!chosen) throw new Error("No device.");
    const session = shiplyMockSession({
      task: `task-${sessions.length + 1}`,
      lease: `lease-${sessions.length + 1}`,
      goal,
      startedAt: Date.now(),
      until: Date.now() + (included()?.maxMinutes ?? 10) * 60_000,
      free: chosen.free,
      maxCents: chosen.maxCents,
      device: {
        id: chosen.id,
        name: chosen.name,
        where: chosen.where,
        computer: chosen.computer,
        os: chosen.os,
        kind: chosen.kind,
        model: chosen.model,
        browser: chosen.browser,
      },
    });
    sessions = [session, ...sessions];
    changed();
    return session;
  };

  return {
    status: async () => {
      reach();
      return status();
    },
    linkStart: async () => setLink("linking"),
    linkCancel: async () => setLink("unlinked"),
    unlink: async () => setLink("unlinked"),
    setHostOffer: async (enabled) => {
      hostOffer = enabled;
      changed();
      return status();
    },
    devices: async () => {
      reach();
      const usage = included();
      if (usage)
        return { devices: DEVICES.filter((item) => item.where === "linux"), connections: [], policy: null, usage };
      if (link !== "linked")
        return { devices: DEVICES.filter((item) => item.where === "local"), connections: [], policy: null };
      return {
        devices: DEVICES,
        connections: [
          {
            provider: "example",
            name: "Example Cloud",
            state: "expired",
            message: "The sign-in ended.",
            url: "https://devices.mcpbox.dev/connections",
          },
        ],
        policy: {
          stopped: false,
          paid: true,
          dailyLimitCents: 500,
          monthlyLimitCents: 5_000,
          spentTodayCents: 0,
          spentMonthCents: 130,
        },
      };
    },
    route: async () => {
      const choice = DEVICES[2];
      return {
        needs: { platforms: ["web"], native: false, why: "A web form." },
        stages: [],
        choice: choice ? { device: choice, quoteId: null } : null,
        alternatives: [],
        reason: "Free, and the goal needs only a browser.",
        approval: null,
      };
    },
    start: async (input) => {
      if (input.device === "cloud-iphone") {
        const request = shiplyMockRequest({ goal: input.goal });
        requests = [request];
        changed();
        return { state: "approval_required", request };
      }
      const usage = included();
      if (usage) includedUsage = { ...usage, remainingStarts: Math.max(0, usage.remainingStarts - 1) };
      const session = book(input.device, input.goal);
      return {
        state: "ready",
        session,
        reason: "Free device.",
        ...(usage && includedUsage ? { usage: includedUsage } : {}),
      };
    },
    approve: async (requestId) => {
      const request = requests.find((item) => item.requestId === requestId);
      if (!request) throw new Error("Not found.");
      const session = book(request.device.id, request.goal);
      requests = requests.map((item) =>
        item === request ? { ...item, state: "started", session: { task: session.task, lease: session.lease } } : item,
      );
      changed();
      return { state: "ready", session, reason: "Approved." };
    },
    request: async (requestId) => {
      reach();
      const request = requests.find((item) => item.requestId === requestId);
      if (!request) throw new Error("Not found.");
      return request;
    },
    sessions: async () => {
      reach();
      return { sessions: options.privateSessions ? [] : sessions, requests };
    },
    session: async ({ task, lease }) => {
      reach();
      return find(task, lease);
    },
    frame: async ({ task, lease }) => {
      reach();
      const session = find(task, lease);
      frames += 1;
      const canvas = canvasOf();
      drawFrame(canvas, session.control === "you" ? "You have control" : "The agent is testing");
      const data = canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "";
      return { frame: { mime: "image/jpeg", data, etag: String(frames) }, unchanged: false };
    },
    control: async (input) => {
      const session = find(input.task, input.lease);
      if (input.op === "take") update({ ...session, control: "you" });
      if (input.op === "resume") update({ ...session, control: "agent" });
      return { control: find(input.task, input.lease).control };
    },
    stop: async ({ task, lease }) => ({
      session: update({
        ...find(task, lease),
        state: "ended",
        endReason: "cancelled",
        endedAt: Date.now(),
        control: "agent",
        replay: { state: "ready", id: "replay-preview", mime: "video/webm" },
      }),
    }),
    replay: async ({ offset }) => {
      video ??= await recording();
      const slice = video.bytes.slice(offset, offset + 768 * 1024);
      let binary = "";
      for (const byte of slice) binary += String.fromCharCode(byte);
      return {
        mime: video.mime,
        size: video.bytes.length,
        offset,
        data: btoa(binary),
        done: offset + slice.length >= video.bytes.length,
      };
    },
    onChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The same fixtures as the preload surface. A change arrives as the `shiply-changed` agent event. */
export function previewShiply(calls: ShiplyCalls, emitChanged: () => void): PokebotsDesktopApi["shiply"] {
  calls.onChanged(emitChanged);
  return {
    status: () => calls.status(),
    linkStart: () => calls.linkStart(),
    linkCancel: () => calls.linkCancel(),
    unlink: () => calls.unlink(),
    setHostOffer: (input) => calls.setHostOffer(input.enabled),
    devices: () => calls.devices(),
    route: (input) => calls.route(input),
    start: (input) => calls.start(input),
    approve: (input) => calls.approve(input.requestId, input.maxCents),
    request: (input) => calls.request(input.requestId),
    sessions: (input) => calls.sessions(input.limit),
    session: (input) => calls.session(input),
    frame: (input) => calls.frame(input),
    control: (input) => calls.control(input),
    stop: (input) => calls.stop(input),
    replay: (input) => calls.replay(input),
  };
}
