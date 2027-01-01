import { connect } from "node:http2";

const MAX_APNS_RESPONSE_BYTES = 16 * 1024;

function ignoreLateError(): void {
  // Keep a stateless error listener attached during and after teardown so late
  // HTTP/2 stream or session errors cannot crash the process or retain request state.
}

function destroySafely(target: { readonly destroyed: boolean; destroy(): unknown }): void {
  if (!target.destroyed) {
    try {
      target.destroy();
    } catch {
      // Ignore teardown errors on already-closing streams and sessions.
    }
  }
}

interface ApnsHttp2Stream {
  readonly destroyed: boolean;
  on(event: "response", listener: (headers: Record<string, number | string | string[] | undefined>) => void): unknown;
  on(event: "data", listener: (chunk: Buffer | Uint8Array | string) => void): unknown;
  on(event: "end" | "aborted" | "close" | "timeout", listener: () => void): unknown;
  on(event: "error", listener: (error: unknown) => void): unknown;
  off(event: "response", listener: (headers: Record<string, number | string | string[] | undefined>) => void): unknown;
  off(event: "data", listener: (chunk: Buffer | Uint8Array | string) => void): unknown;
  off(event: "end" | "aborted" | "close" | "timeout", listener: () => void): unknown;
  off(event: "error", listener: (error: unknown) => void): unknown;
  end(chunk?: string): unknown;
  destroy(): unknown;
}

interface ApnsHttp2Session {
  readonly destroyed: boolean;
  request(headers: Record<string, string>): ApnsHttp2Stream;
  on(event: "error", listener: (error: unknown) => void): unknown;
  on(event: "close" | "timeout", listener: () => void): unknown;
  off(event: "error", listener: (error: unknown) => void): unknown;
  off(event: "close" | "timeout", listener: () => void): unknown;
  destroy(): unknown;
}

type ApnsHttp2Connect = (authority: string) => ApnsHttp2Session;

function nullBodyStatus(status: number): boolean {
  return status === 204 || status === 205 || status === 304;
}

/**
 * Creates an HTTP/2 fetch transport for Apple Push Notification service. Keeps tokens out of logs,
 * follows no redirects, and caps the response body size.
 */
export function createApnsFetch(
  connectSession: ApnsHttp2Connect = connect,
): (input: string, init: RequestInit) => Promise<Response> {
  return function fetchApns(input: string, init: RequestInit): Promise<Response> {
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      return Promise.reject(new Error("Unexpected APNs origin"));
    }
    if (url.origin !== "https://api.push.apple.com" && url.origin !== "https://api.sandbox.push.apple.com") {
      return Promise.reject(new Error("Unexpected APNs origin"));
    }
    const signal = init.signal;
    if (signal?.aborted) {
      return Promise.reject(new Error("APNs request cancelled"));
    }
    return new Promise((resolve, reject) => {
      const session = connectSession(url.origin);
      let stream: ApnsHttp2Stream | null = null;
      let closeImmediate: ReturnType<typeof setImmediate> | null = null;
      let settled = false;
      let status: number | null = null;
      let bodyBytes = 0;
      const chunks: Buffer[] = [];

      const onAbort = () => fail(new Error("APNs request cancelled"));
      const onTimeout = () => fail(new Error("APNs request timed out"));
      const onSessionError = (error: unknown) => {
        fail(error instanceof Error ? error : new Error("APNs transport error"));
      };
      const onSessionClose = () => {
        if (settled || closeImmediate !== null) return;
        // Defer past current tick/nextTick so a completed stream whose `end` event is queued settles first.
        closeImmediate = setImmediate(() => {
          closeImmediate = null;
          if (!settled) fail(new Error("APNs session closed before end"));
        });
      };
      const onResponse = (response: Record<string, number | string | string[] | undefined>) => {
        if (settled) return;
        const parsed = Number(response[":status"]);
        status = Number.isInteger(parsed) && parsed >= 200 && parsed <= 599 ? parsed : 502;
      };
      const onData = (chunk: Buffer | Uint8Array | string) => {
        if (settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bodyBytes += buffer.length;
        if (bodyBytes > MAX_APNS_RESPONSE_BYTES) {
          fail(new Error("APNs response too large"));
          return;
        }
        chunks.push(buffer);
      };
      const onStreamError = (error: unknown) => {
        fail(error instanceof Error ? error : new Error("APNs stream error"));
      };
      const onStreamAborted = () => fail(new Error("APNs stream aborted"));
      const onStreamClose = () => {
        if (settled) return;
        fail(new Error("APNs stream closed before end"));
      };
      const onEnd = () => {
        if (settled) return;
        if (status === null) {
          fail(new Error("APNs stream ended without response"));
          return;
        }
        settled = true;
        const body = nullBodyStatus(status) ? null : Buffer.concat(chunks).toString("utf8") || null;
        const response = new Response(body, { status });
        finish();
        resolve(response);
      };

      const finish = () => {
        if (closeImmediate !== null) {
          clearImmediate(closeImmediate);
          closeImmediate = null;
        }
        signal?.removeEventListener("abort", onAbort);
        chunks.length = 0;
        const activeStream = stream;
        if (activeStream) {
          activeStream.on("error", ignoreLateError);
          activeStream.off("response", onResponse);
          activeStream.off("data", onData);
          activeStream.off("end", onEnd);
          activeStream.off("error", onStreamError);
          activeStream.off("aborted", onStreamAborted);
          activeStream.off("close", onStreamClose);
          activeStream.off("timeout", onTimeout);
        }
        session.on("error", ignoreLateError);
        session.off("error", onSessionError);
        session.off("close", onSessionClose);
        session.off("timeout", onTimeout);
        if (activeStream) {
          destroySafely(activeStream);
        }
        destroySafely(session);
      };

      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        finish();
        reject(error);
      };

      session.on("error", onSessionError);
      session.on("close", onSessionClose);
      session.on("timeout", onTimeout);
      signal?.addEventListener("abort", onAbort, { once: true });

      let requestedStream: ApnsHttp2Stream;
      try {
        const headers = Object.fromEntries(new Headers(init.headers));
        requestedStream = session.request({ ...headers, ":method": "POST", ":path": url.pathname });
      } catch (error) {
        fail(error instanceof Error ? error : new Error("APNs request failed"));
        return;
      }

      if (settled) {
        requestedStream.on("error", ignoreLateError);
        destroySafely(requestedStream);
        return;
      }

      stream = requestedStream;
      stream.on("error", onStreamError);
      stream.on("response", onResponse);
      stream.on("aborted", onStreamAborted);
      stream.on("close", onStreamClose);
      stream.on("timeout", onTimeout);
      stream.on("end", onEnd);
      stream.on("data", onData);

      if (settled) return;
      try {
        stream.end(typeof init.body === "string" ? init.body : undefined);
      } catch (error) {
        fail(error instanceof Error ? error : new Error("APNs request failed"));
      }
    });
  };
}

/** Apple's push endpoints require HTTP/2. Keep tokens out of logs and follow no redirects. */
export const fetchApns = createApnsFetch();
