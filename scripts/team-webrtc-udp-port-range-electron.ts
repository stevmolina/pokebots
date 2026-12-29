// Electron side of scripts/team-webrtc-udp-port-range-e2e.ts.
// One real Electron process gathers host ICE candidates on 127.0.0.1 with no STUN or TURN server.
// The team window opts in through POKEBOTS_TEAM_UDP_PORT_RANGE. Another window in the same process does not.
import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { app, BrowserWindow, type WebContents } from "electron";
import { readTeamUdpPortRange, TEAM_UDP_PORT_RANGE_ENV } from "../src/main/team-udp-port-range";
import { applyTeamWebRtcUdpPortRange } from "../src/main/team-webrtc-window";

const EXAMPLE = "20000-20031";
const EXAMPLE_MIN = 20000;
const EXAMPLE_MAX = 20031;

const ACCEPTED: ReadonlyArray<readonly [string, string, number, number]> = [
  ["example", EXAMPLE, EXAMPLE_MIN, EXAMPLE_MAX],
  ["span-16", "1024-1039", 1024, 1039],
  ["span-128", "20000-20127", 20000, 20127],
  ["top", "65408-65535", 65408, 65535],
];

const REJECTED: ReadonlyArray<readonly [string, string]> = [
  ["empty", ""],
  ["single", "20000"],
  ["span-15", "20000-20014"],
  ["span-129", "20000-20128"],
  ["below-1024", "1023-1038"],
  ["above-65535", "65409-65536"],
  ["reversed", "20031-20000"],
  ["leading-zero", "020000-20031"],
  ["space", "20000-20031 "],
  ["hex", "0x4e20-0x4e3f"],
  ["plus", "+20000-20031"],
  ["suffix", "20000-20031/udp"],
];

interface GatheredCandidate {
  readonly type: string;
  readonly protocol: string;
  readonly port: number;
}

interface PortRangeReading {
  readonly min: number;
  readonly max: number;
}

function argument(name: string): string {
  const value = process.argv.find((item) => item.startsWith(`--${name}=`));
  if (!value) throw new Error(`Missing --${name}.`);
  return value.slice(name.length + 3);
}

const reportPath = argument("report");
app.setPath("userData", argument("user-data"));
app.disableHardwareAcceleration();
app.on("window-all-closed", () => undefined);
process.stdout.on("error", () => undefined);
process.stderr.on("error", () => undefined);

function writeReport(report: unknown): void {
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}

function fail(reason: string): void {
  writeReport({ status: "failed", reason, electron: process.versions.electron ?? null });
  app.exit(1);
}

function readRange(contents: WebContents): PortRangeReading {
  if (typeof contents.getWebRTCUDPPortRange !== "function") throw new Error("Missing getWebRTCUDPPortRange.");
  const value = contents.getWebRTCUDPPortRange();
  if (typeof value.min !== "number" || typeof value.max !== "number") {
    throw new Error("getWebRTCUDPPortRange did not return min and max.");
  }
  return { min: value.min, max: value.max };
}

function assertUnrestricted(range: PortRangeReading, reason: string): void {
  if (range.min !== 0 || range.max !== 0) throw new Error(reason);
}

function readCandidates(value: unknown): GatheredCandidate[] {
  if (!Array.isArray(value)) throw new Error("Candidate gathering did not return a list.");
  const candidates: GatheredCandidate[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) throw new Error("A candidate was not a record.");
    if (!("type" in item) || !("protocol" in item) || !("port" in item)) throw new Error("A candidate missed a field.");
    const { type, protocol, port } = item;
    if (
      typeof type !== "string" ||
      typeof protocol !== "string" ||
      typeof port !== "number" ||
      !Number.isInteger(port)
    ) {
      throw new Error("A candidate field had the wrong type.");
    }
    candidates.push({ type, protocol, port });
  }
  return candidates;
}

function udpPorts(candidates: readonly GatheredCandidate[]): number[] {
  return candidates.filter((item) => item.protocol.toLowerCase() === "udp").map((item) => item.port);
}

function outsideExample(ports: readonly number[]): number[] {
  return ports.filter((port) => port < EXAMPLE_MIN || port > EXAMPLE_MAX);
}

const GATHER = `new Promise((resolve) => {
  const found = [];
  const pc = new RTCPeerConnection({ iceServers: [] });
  const finish = () => resolve(found);
  const timer = setTimeout(finish, 5000);
  pc.onicecandidate = (event) => {
    if (!event.candidate) {
      clearTimeout(timer);
      finish();
      return;
    }
    found.push({ type: event.candidate.type, protocol: event.candidate.protocol, port: event.candidate.port });
  };
  pc.createDataChannel("team");
  pc.createOffer().then((offer) => pc.setLocalDescription(offer)).catch(() => {
    clearTimeout(timer);
    resolve([]);
  });
})`;

function openWindow(): BrowserWindow {
  return new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
}

function checkParser(): void {
  for (const [label, raw, min, max] of ACCEPTED) {
    const read = readTeamUdpPortRange(raw);
    if (!read || read.min !== min || read.max !== max) throw new Error(`Rejected a usable range (${label}).`);
  }
  if (readTeamUdpPortRange(undefined) !== null) throw new Error("Accepted an absent value.");
  for (const [label, raw] of REJECTED) {
    if (readTeamUdpPortRange(raw) !== null) throw new Error(`Accepted a rejected value (${label}).`);
  }
}

function listen(): Promise<Server> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><title>probe</title>");
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function pageUrl(server: Server): string {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The probe page did not listen.");
  return `http://127.0.0.1:${address.port}/`;
}

async function gather(window: BrowserWindow, url: string): Promise<GatheredCandidate[]> {
  await window.loadURL(url);
  return readCandidates(await window.webContents.executeJavaScript(GATHER));
}

void app.whenReady().then(async () => {
  delete process.env[TEAM_UDP_PORT_RANGE_ENV];
  const windows: BrowserWindow[] = [];
  let server: Server | null = null;
  try {
    checkParser();
    server = await listen();
    const url = pageUrl(server);

    const plain = openWindow();
    windows.push(plain);
    if (typeof plain.webContents.setWebRTCUDPPortRange !== "function")
      throw new Error("Missing setWebRTCUDPPortRange.");
    applyTeamWebRtcUdpPortRange(plain.webContents);
    const defaultRange = readRange(plain.webContents);
    assertUnrestricted(defaultRange, "The default window restricted UDP ports.");
    const defaultUdp = udpPorts(await gather(plain, url));
    if (defaultUdp.length === 0) throw new Error("The default window gathered no UDP candidate.");
    const defaultOutside = outsideExample(defaultUdp);
    if (defaultOutside.length === 0) throw new Error("The default window only used the example UDP range.");

    process.env[TEAM_UDP_PORT_RANGE_ENV] = REJECTED[2]?.[1] ?? "";
    const ignored = openWindow();
    windows.push(ignored);
    applyTeamWebRtcUdpPortRange(ignored.webContents);
    assertUnrestricted(readRange(ignored.webContents), "A rejected value restricted UDP ports.");

    process.env[TEAM_UDP_PORT_RANGE_ENV] = EXAMPLE;
    const ranged = openWindow();
    windows.push(ranged);
    applyTeamWebRtcUdpPortRange(ranged.webContents);
    const applied = readRange(ranged.webContents);
    if (applied.min !== EXAMPLE_MIN || applied.max !== EXAMPLE_MAX) {
      throw new Error("The team window did not keep the example range.");
    }
    const rangedUdp = udpPorts(await gather(ranged, url));
    if (rangedUdp.length === 0) throw new Error("The team window gathered no UDP candidate.");
    if (rangedUdp.some((port) => port < EXAMPLE_MIN || port > EXAMPLE_MAX)) {
      throw new Error("A team UDP candidate used a port outside the range.");
    }

    process.env[TEAM_UDP_PORT_RANGE_ENV] = REJECTED[3]?.[1] ?? "";
    applyTeamWebRtcUdpPortRange(ranged.webContents);
    const kept = readRange(ranged.webContents);
    if (kept.min !== EXAMPLE_MIN || kept.max !== EXAMPLE_MAX) {
      throw new Error("A rejected value changed the UDP range.");
    }

    const plainAfterGather = udpPorts(await gather(plain, url));
    const plainAfterOutside = outsideExample(plainAfterGather);
    if (plainAfterOutside.length === 0) throw new Error("The team range also restricted another window.");
    const otherWindowRange = readRange(plain.webContents);
    assertUnrestricted(otherWindowRange, "Another window inherited the team UDP range.");
    delete process.env[TEAM_UDP_PORT_RANGE_ENV];

    writeReport({
      status: "passed",
      electron: process.versions.electron ?? null,
      api: "WebContents.setWebRTCUDPPortRange",
      externalService: false,
      iceServers: [],
      exampleRange: { min: EXAMPLE_MIN, max: EXAMPLE_MAX },
      defaultRange,
      defaultUdpPorts: defaultUdp,
      defaultOutsideCount: defaultOutside.length,
      rejectedLeavesUnrestricted: true,
      rangedUdpPorts: rangedUdp,
      rangedAllInside: true,
      rejectedLeavesExistingRange: true,
      otherWindowUdpPorts: plainAfterGather,
      otherWindowOutsideCount: plainAfterOutside.length,
      otherWindowRange,
      acceptedLabels: ACCEPTED.map(([label]) => label),
      rejectedLabels: REJECTED.map(([label]) => label),
    });
    app.exit(0);
  } catch (error) {
    fail(error instanceof Error ? error.message : "The candidate check failed.");
  } finally {
    delete process.env[TEAM_UDP_PORT_RANGE_ENV];
    for (const window of windows) {
      if (!window.isDestroyed()) window.destroy();
    }
    server?.close();
  }
});
