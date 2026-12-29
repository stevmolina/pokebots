import { connect } from "node:http2";

const MAX_APNS_RESPONSE_BYTES = 16 * 1024;

type ApnsHttp2Connect = (authority: string) => ReturnType<typeof connect>;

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
    return new Promise((resolve, reject) => {
      const signal = init.signal;
      signal?.throwIfAborted();
      const session = connectSession(url.origin);
      let settled = false;
      const finish = () => {
        signal?.removeEventListener("abort", abort);
        session.destroy();
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        reject(error);
        finish();
      };
      const abort = () => fail(new Error("APNs request cancelled"));
      signal?.addEventListener("abort", abort, { once: true });
      session.on("error", fail);

      let stream: ReturnType<typeof session.request>;
      try {
        const headers = Object.fromEntries(new Headers(init.headers));
        stream = session.request({ ...headers, ":method": "POST", ":path": url.pathname });
      } catch (error) {
        fail(error instanceof Error ? error : new Error("APNs request failed"));
        return;
      }
      let status: number | null = null;
      let bodyBytes = 0;
      const chunks: Buffer[] = [];
      stream.on("response", (response) => {
        const parsed = Number(response[":status"]);
        status = Number.isInteger(parsed) && parsed >= 200 && parsed <= 599 ? parsed : 502;
      });
      stream.on("data", (chunk: Buffer | Uint8Array | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bodyBytes += buffer.length;
        if (bodyBytes > MAX_APNS_RESPONSE_BYTES) {
          fail(new Error("APNs response too large"));
          return;
        }
        chunks.push(buffer);
      });
      stream.on("error", fail);
      stream.on("aborted", () => fail(new Error("APNs stream aborted")));
      stream.on("end", () => {
        if (settled) return;
        if (status === null) {
          fail(new Error("APNs stream ended without response"));
          return;
        }
        settled = true;
        const body = nullBodyStatus(status) ? null : Buffer.concat(chunks).toString("utf8") || null;
        resolve(new Response(body, { status }));
        finish();
      });
      stream.end(typeof init.body === "string" ? init.body : undefined);
    });
  };
}

/** Apple's push endpoints require HTTP/2. Keep tokens out of logs and follow no redirects. */
export const fetchApns = createApnsFetch();
