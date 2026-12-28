import { connect } from "node:http2";

/** Apple's push endpoints require HTTP/2. Keep tokens out of logs and follow no redirects. */
export function fetchApns(input: string, init: RequestInit): Promise<Response> {
  const url = new URL(input);
  if (url.origin !== "https://api.push.apple.com" && url.origin !== "https://api.sandbox.push.apple.com") {
    return Promise.reject(new Error("Unexpected APNs origin"));
  }
  return new Promise((resolve, reject) => {
    const signal = init.signal;
    signal?.throwIfAborted();
    const session = connect(url.origin);
    const finish = () => {
      signal?.removeEventListener("abort", abort);
      session.destroy();
    };
    const fail = (error: Error) => {
      reject(error);
      finish();
    };
    const abort = () => fail(new Error("APNs request cancelled"));
    signal?.addEventListener("abort", abort, { once: true });
    session.on("error", fail);

    const headers = Object.fromEntries(new Headers(init.headers));
    const stream = session.request({ ...headers, ":method": "POST", ":path": url.pathname });
    let status = 502;
    const chunks: Buffer[] = [];
    stream.on("response", (response) => {
      status = Number(response[":status"]) || 502;
    });
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("error", fail);
    stream.on("aborted", () => fail(new Error("APNs stream aborted")));
    stream.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      resolve(new Response(body || null, { status }));
      finish();
    });
    stream.end(typeof init.body === "string" ? init.body : undefined);
  });
}
