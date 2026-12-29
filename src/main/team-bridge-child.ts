/**
 * The team WebRTC bridge process: a second Electron that only holds the hidden window with the peer
 * connections and passes its messages over a local socket to the host. `start.ts` loads it in place
 * of the app when the host set `POKEBOTS_TEAM_BRIDGE_DIR`. It opens no database, reads no account
 * and decides nothing about a request. It ends when the host closes the socket or dies.
 */
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { app, type MessagePortMain, protocol } from "electron";
import { readRunnerLines } from "../backend/runner-client/runner-lines";
import { openRunnerFiles, type RunnerFiles, sameSecret } from "../runner/runner-files";
import {
  configureContentSecurityPolicy,
  configureRendererPermissions,
  serveApplicationProtocol,
} from "./renderer-session";
import {
  encodeBridgeData,
  TEAM_BRIDGE_DIR_VARIABLE,
  TEAM_BRIDGE_HELLO_LIMIT_BYTES,
  TEAM_BRIDGE_LINE_LIMIT_BYTES,
  TEAM_BRIDGE_PROTOCOL,
  TEAM_BRIDGE_READY_LINE,
  TEAM_BRIDGE_UNREAD_LIMIT_BYTES,
  type TeamBridgeHostMessage,
  teamBridgeHostMessageSchema,
} from "./team-bridge-protocol";
import { createTeamWebRtcPort, createTeamWebRtcWindow, loadTeamWebRtcPage } from "./team-webrtc-window";

/** A host that started this process and then did not connect is gone. */
const HELLO_LIMIT_MS = 30_000;

const directory = process.env[TEAM_BRIDGE_DIR_VARIABLE] ?? "";
delete process.env[TEAM_BRIDGE_DIR_VARIABLE];

function report(message: string): void {
  process.stderr.write(`[team-bridge] ${message}\n`);
}

function end(files: RunnerFiles | null, code: number): void {
  files?.remove();
  app.exit(code);
}

function serve(files: RunnerFiles): void {
  let host: Socket | null = null;
  let port: MessagePortMain | null = null;
  const deadline = setTimeout(() => end(files, 1), HELLO_LIMIT_MS);

  const send = (message: DynamicRecord) => {
    if (!host || host.destroyed) return;
    host.write(`${JSON.stringify(message)}\n`);
    if (host.writableLength > TEAM_BRIDGE_UNREAD_LIMIT_BYTES) {
      report("The host does not read; the bridge ends.");
      end(files, 1);
    }
  };

  const open = async (hello: Extract<TeamBridgeHostMessage, { type: "hello" }>) => {
    serveApplicationProtocol(hello.rendererRoot);
    configureContentSecurityPolicy();
    configureRendererPermissions();
    const created = createTeamWebRtcWindow(hello.preloadPath);
    created.webContents.on("render-process-gone", (_event, details) => {
      report(`The bridge window ended: ${details.reason}.`);
      end(files, 1);
    });
    created.webContents.on("will-navigate", (event) => event.preventDefault());
    await loadTeamWebRtcPage(created, hello.developmentUrl);
    const channel = createTeamWebRtcPort();
    port = channel.port;
    channel.port.on("message", (event) => {
      // The host checks each field (`parseBridgeMessage`).
      if (isDynamicRecord(event.data)) send({ type: "message", message: encodeBridgeData(event.data) });
    });
    channel.port.on("close", () => end(files, 1));
    channel.port.start();
    send({ type: "hello", protocol: TEAM_BRIDGE_PROTOCOL });
    channel.give(created);
  };

  const receive = (socket: Socket, line: string) => {
    const message = teamBridgeHostMessageSchema.parse(JSON.parse(line));
    if (message.type === "hello") {
      if (host || message.protocol !== TEAM_BRIDGE_PROTOCOL || !sameSecret(message.token, files.token)) {
        socket.destroy();
        return;
      }
      clearTimeout(deadline);
      host = socket;
      open(message).catch(() => {
        report("The bridge window did not start.");
        end(files, 1);
      });
    } else if (socket !== host) socket.destroy();
    else if (message.type === "command") port?.postMessage(message.command);
    else {
      const metrics = app.getAppMetrics();
      send({
        type: "stats",
        processes: metrics.length,
        workingSetKb: metrics.reduce((sum, metric) => sum + metric.memory.workingSetSize, 0),
        queuedBytes: socket.writableLength,
      });
    }
  };

  createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      // The host is gone: the peers of this process have no owner.
      if (socket === host) end(files, 0);
    });
    readRunnerLines(
      socket,
      () => (socket === host ? TEAM_BRIDGE_LINE_LIMIT_BYTES : TEAM_BRIDGE_HELLO_LIMIT_BYTES),
      (line) => {
        try {
          receive(socket, line);
        } catch {
          // No text of the line: it holds a ticket or user data.
          socket.destroy();
        }
      },
    );
  }).listen(files.socketPath, () => {
    files.protectSocket();
    files.publish({ pid: process.pid, build: app.getVersion(), protocol: TEAM_BRIDGE_PROTOCOL });
    process.stdout.write(`${TEAM_BRIDGE_READY_LINE}\n`);
  });
}

// A host that died closes these pipes. A write to them must not end the process with an error dialog.
process.stdout.on("error", () => undefined);
process.stderr.on("error", () => undefined);

if (!directory) app.exit(1);
else {
  app.setPath("userData", join(directory, "profile"));
  // The same background switches as the app, so the page is not slowed down.
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-background-timer-throttling");
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.enableSandbox();
  app.disableHardwareAcceleration();
  protocol.registerSchemesAsPrivileged([
    { scheme: "openbot-app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
  app.on("window-all-closed", () => undefined);
  app
    .whenReady()
    .then(() => {
      const files = openRunnerFiles(directory, "bridge");
      if (!files) {
        report("Another bridge process holds the folder.");
        app.exit(1);
        return;
      }
      serve(files);
    })
    .catch(() => {
      report("The bridge process did not start.");
      app.exit(1);
    });
}
