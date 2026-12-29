/**
 * The host end of the team WebRTC bridge process: it starts the process, connects to its socket and
 * passes commands and messages. Off by default: `POKEBOTS_TEAM_BRIDGE=process` on a Linux host turns
 * it on. The process ends when this socket closes, so it ends with the host.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createConnection, type Socket } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { readRunnerLines } from "../backend/runner-client/runner-lines";
import {
  bridgeDataBytes,
  encodeBridgeData,
  TEAM_BRIDGE_DIR_VARIABLE,
  TEAM_BRIDGE_LINE_LIMIT_BYTES,
  TEAM_BRIDGE_PEER_QUEUE_LIMIT_BYTES,
  TEAM_BRIDGE_PROTOCOL,
  TEAM_BRIDGE_READY_LINE,
  type TeamBridgeCommand,
  type TeamBridgeStats,
  teamBridgeChildMessageSchema,
} from "./team-bridge-protocol";

/** How long a process that was told to end can take. */
const EXIT_LIMIT_MS = 3_000;

export interface TeamBridgeProcessOptions {
  /** The folder of the socket, the token and the Chromium profile of the bridge process. */
  directory: string;
  /** The app path that an unpackaged Electron needs as an argument; empty in a packaged app. */
  appArguments: readonly string[];
  preloadPath: string;
  rendererRoot: string;
  developmentUrl: string | null;
}

export interface TeamBridgeProcess {
  readonly pid: number;
  /** Throws when the frame is too large or the peer has too many bytes that wait. */
  post(command: TeamBridgeCommand): void;
  stats(): Promise<TeamBridgeStats>;
  close(): void;
}

const endpointSchema = z.object({ socket: z.string(), token: z.string() });

/** The Chromium switches of the host, without the ones that name its profile or its own ports. */
function hostSwitches(argv: readonly string[]): string[] {
  return argv.filter(
    (argument) =>
      argument.startsWith("--") && !/^--(user-data-dir|password-store|remote-debugging|inspect)\b/u.test(argument),
  );
}

function waitForReadyLine(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    const { stdout } = child;
    if (!stdout) return reject(new Error("The bridge process has no output."));
    const lines = createInterface({ input: stdout });
    lines.on("line", (line) => {
      if (line === TEAM_BRIDGE_READY_LINE) resolve();
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => reject(new Error(`The bridge process ended (${signal ?? code}).`)));
  });
}

export async function openTeamBridgeProcess(
  options: TeamBridgeProcessOptions,
  handlers: { onMessage: (message: unknown) => void; onLost: (reason: string) => void },
  signal: AbortSignal,
): Promise<TeamBridgeProcess> {
  const child = spawn(
    process.execPath,
    [...hostSwitches(process.argv.slice(1)), "--password-store=basic", ...options.appArguments],
    {
      env: { ...process.env, [TEAM_BRIDGE_DIR_VARIABLE]: options.directory },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  let socket: Socket | null = null;
  let closing = false;
  const statsWaiters: { resolve: (stats: TeamBridgeStats) => void; reject: (error: Error) => void }[] = [];
  /** The bytes of each `send` that has no answer yet. */
  const waiting = new Map<string, { peerId: string; bytes: number }>();
  const queued = new Map<string, number>();

  const release = (commandId: string) => {
    const entry = waiting.get(commandId);
    if (!entry) return;
    waiting.delete(commandId);
    const rest = (queued.get(entry.peerId) ?? 0) - entry.bytes;
    if (rest > 0) queued.set(entry.peerId, rest);
    else queued.delete(entry.peerId);
  };

  const close = () => {
    if (closing) return;
    closing = true;
    socket?.end();
    for (const waiter of statsWaiters.splice(0)) waiter.reject(new Error("The bridge process closed."));
    if (child.exitCode !== null || child.signalCode !== null) return;
    // With a socket the process ends itself. Without one, nothing tells it to.
    if (!socket) child.kill("SIGKILL");
    else {
      const kill = setTimeout(() => child.kill("SIGKILL"), EXIT_LIMIT_MS);
      kill.unref();
      child.once("exit", () => clearTimeout(kill));
    }
  };

  const lost = (reason: string) => {
    if (closing) return;
    close();
    handlers.onLost(reason);
  };

  const abort = () => close();
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    await waitForReadyLine(child);
    const endpoint = endpointSchema.parse(JSON.parse(await readFile(join(options.directory, "bridge.json"), "utf8")));
    signal.throwIfAborted();
    const connection = createConnection(endpoint.socket);
    socket = connection;
    await new Promise<void>((resolve, reject) => {
      connection.on("error", reject);
      connection.on("close", () => {
        reject(new Error("The bridge process closed its socket."));
        lost("socket closed");
      });
      readRunnerLines(
        connection,
        () => TEAM_BRIDGE_LINE_LIMIT_BYTES,
        (line) => {
          try {
            const message = teamBridgeChildMessageSchema.parse(JSON.parse(line));
            if (message.type === "hello") {
              if (message.protocol === TEAM_BRIDGE_PROTOCOL) resolve();
              else connection.destroy();
            } else if (message.type === "stats") {
              const { type: _type, ...stats } = message;
              statsWaiters.shift()?.resolve(stats);
            } else {
              if (message.message.commandId) release(message.message.commandId);
              handlers.onMessage(message.message);
            }
          } catch {
            // No text of the line: a frame holds user data.
            connection.destroy();
          }
        },
      );
      connection.write(
        `${JSON.stringify({
          type: "hello",
          protocol: TEAM_BRIDGE_PROTOCOL,
          token: endpoint.token,
          preloadPath: options.preloadPath,
          rendererRoot: options.rendererRoot,
          developmentUrl: options.developmentUrl,
        })}\n`,
      );
    });
  } catch (error) {
    close();
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
  }
  child.once("exit", (code, exitSignal) => lost(`process ended: ${exitSignal ?? code}`));

  const write = (line: string) => {
    if (closing || !socket || socket.destroyed) throw new Error("The bridge process is not connected.");
    socket.write(`${line}\n`);
  };
  const pid = child.pid;
  if (pid === undefined) throw new Error("The bridge process has no id.");
  return {
    pid,
    post(command) {
      let bytes = 0;
      if (command.type === "send" || command.type === "send-egress") {
        bytes = bridgeDataBytes(command.data);
        const held = queued.get(command.peerId) ?? 0;
        if (held > 0 && held + bytes > TEAM_BRIDGE_PEER_QUEUE_LIMIT_BYTES)
          throw new Error("Too many bytes wait for this peer.");
      }
      const line = JSON.stringify({ type: "command", command: encodeBridgeData(command) });
      if (Buffer.byteLength(line) > TEAM_BRIDGE_LINE_LIMIT_BYTES) throw new Error("The bridge frame is too large.");
      write(line);
      if (bytes > 0) {
        waiting.set(command.commandId, { peerId: command.peerId, bytes });
        queued.set(command.peerId, (queued.get(command.peerId) ?? 0) + bytes);
      }
    },
    stats: () =>
      new Promise((resolve, reject) => {
        write(JSON.stringify({ type: "stats" }));
        statsWaiters.push({ resolve, reject });
      }),
    close,
  };
}
