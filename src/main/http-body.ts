import type { IncomingMessage } from "node:http";

const recordedRequestBytes = new WeakMap<IncomingMessage, number>();

/** Records observed incoming request body bytes for slow-call diagnostics. */
export function recordRequestBytes(request: IncomingMessage, bytes: number): void {
  if (Number.isFinite(bytes) && bytes >= 0) recordedRequestBytes.set(request, Math.round(bytes));
}

/** Returns observed request body bytes, falling back to `Content-Length` when present. */
export function readRecordedRequestBytes(request: IncomingMessage): number {
  const recorded = recordedRequestBytes.get(request);
  if (recorded !== undefined) return recorded;
  const rawLength = request.headers["content-length"];
  if (typeof rawLength === "string") {
    const parsed = Number(rawLength.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
  }
  return 0;
}

/** The request body, or null when it is larger than `limit` bytes. Reading stops at the chunk that passes the limit. */
export async function readBodyWithin(request: IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    recordRequestBytes(request, size);
    if (size > limit) return null;
    chunks.push(bytes);
  }
  recordRequestBytes(request, size);
  return Buffer.concat(chunks);
}
