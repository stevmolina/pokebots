// Loopback listener for the direct phone resume. TLS stays in front of this port.
// The listener never accepts a public address and never logs frame contents.

import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createPokebotsLogger } from "@pokebots/logging";
import {
  attachDirectHostSocket,
  DIRECT_RESUME_LEASE_MS,
  DIRECT_RESUME_MAX_FRAME_BYTES,
  DIRECT_RESUME_MAX_PENDING_SOCKETS,
  DIRECT_RESUME_MAX_SOCKETS,
  DIRECT_RESUME_RACE_MS,
  type DirectLeaseTable,
} from "@pokebots/team-client/direct-phone-resume";
import type * as Ws from "ws";

const requireModule = createRequire(import.meta.url);
const webSockets: typeof Ws = requireModule(join(dirname(requireModule.resolve("ws/package.json")), "index.js"));
const logger = createPokebotsLogger("direct-phone");

export interface DirectPhoneListener {
  readonly ready: Promise<void>;
  port(): number;
  refuse(): void;
  allow(): void;
  close(): void;
}

function loopback(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return "listen";
}

function frameText(data: Ws.RawData): string | null {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return null;
}

export function startDirectPhoneListener(input: {
  host: "127.0.0.1" | "::1";
  port: number;
  leases: DirectLeaseTable;
  sign: (transcript: string) => string;
  isPrivateNetwork: () => boolean;
  now?: () => number;
  random?: (size: number) => Uint8Array;
}): DirectPhoneListener {
  let refused = input.isPrivateNetwork();
  let closed = false;
  let openSockets = 0;
  let pendingSockets = 0;
  let boundPort = input.port;
  const sockets = new Set<Ws.WebSocket>();
  const server = new webSockets.WebSocketServer({
    host: input.host,
    port: input.port,
    maxPayload: DIRECT_RESUME_MAX_FRAME_BYTES,
    perMessageDeflate: false,
  });

  const ready = new Promise<void>((resolve, reject) => {
    server.once("listening", () => {
      const address = server.address();
      if (!address || typeof address === "string" || !loopback(address.address)) {
        server.close();
        reject(Object.assign(new Error("listen"), { code: "listen" }));
        return;
      }
      boundPort = address.port;
      resolve();
    });
    server.once("error", (error) => {
      const code = errorCode(error);
      logger.warn("direct phone listener stopped", { code });
      reject(Object.assign(new Error("listen"), { code }));
    });
  });

  server.on("connection", (socket, request) => {
    socket.on("error", () => socket.terminate());
    const remote = request.socket.remoteAddress;
    if (closed || refused || input.isPrivateNetwork() || !loopback(remote)) {
      socket.terminate();
      return;
    }
    if (openSockets >= DIRECT_RESUME_MAX_SOCKETS || pendingSockets >= DIRECT_RESUME_MAX_PENDING_SOCKETS) {
      socket.terminate();
      return;
    }
    openSockets += 1;
    pendingSockets += 1;
    sockets.add(socket);
    let pending = true;
    let timer = setTimeout(() => socket.terminate(), DIRECT_RESUME_RACE_MS * 2);
    const release = () => {
      clearTimeout(timer);
      if (!sockets.delete(socket)) return;
      openSockets = Math.max(0, openSockets - 1);
      if (pending) pendingSockets = Math.max(0, pendingSockets - 1);
    };
    const attached = attachDirectHostSocket({
      leases: input.leases,
      sign: input.sign,
      isPrivateNetwork: () => refused || input.isPrivateNetwork(),
      send: (text) => {
        if (socket.readyState === webSockets.WebSocket.OPEN) socket.send(text);
      },
      close: () => socket.close(),
      now: input.now,
      random: input.random,
      onReady: () => {
        if (!pending) return;
        clearTimeout(timer);
        timer = setTimeout(() => socket.terminate(), DIRECT_RESUME_LEASE_MS);
        pending = false;
        pendingSockets = Math.max(0, pendingSockets - 1);
      },
    });
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        attached.finish();
        socket.close();
        return;
      }
      const text = frameText(data);
      if (text === null) {
        attached.finish();
        socket.close();
        return;
      }
      attached.push(text);
    });
    socket.on("close", () => {
      attached.finish();
      release();
    });
    socket.on("error", () => {
      attached.finish();
      socket.close();
    });
  });

  return {
    ready,
    port: () => boundPort,
    refuse() {
      refused = true;
      for (const socket of sockets) socket.terminate();
    },
    allow() {
      if (!closed) refused = false;
    },
    close() {
      if (closed) return;
      closed = true;
      refused = true;
      for (const socket of sockets) socket.terminate();
      server.close();
    },
  };
}
