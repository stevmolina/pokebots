/** The line framing of the `pokebots-runner` socket, for the broker and the host. */
import type { Socket } from "node:net";

const NEWLINE = 0x0a;

/** Calls `onLine` for each line, and closes the socket when a line passes the limit. */
export function readRunnerLines(socket: Socket, limit: () => number, onLine: (line: string) => void): void {
  let parts: Buffer[] = [];
  let held = 0;
  socket.on("data", (chunk: Buffer) => {
    let start = 0;
    while (!socket.destroyed) {
      const newline = chunk.indexOf(NEWLINE, start);
      const piece = chunk.subarray(start, newline < 0 ? chunk.length : newline);
      if (held + piece.length > limit()) {
        socket.destroy();
        return;
      }
      parts.push(piece);
      held += piece.length;
      if (newline < 0) return;
      const line = Buffer.concat(parts).toString("utf8");
      parts = [];
      held = 0;
      start = newline + 1;
      onLine(line);
    }
  });
}
