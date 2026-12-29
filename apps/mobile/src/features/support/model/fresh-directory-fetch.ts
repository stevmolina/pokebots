import { requireOptionalNativeModule } from "expo";
import { withRequestLog } from "./support-log";

interface FreshNative {
  request(
    id: string,
    url: string,
    method: string,
    headers: Record<string, string>,
    body: string | null,
  ): Promise<unknown>;
  cancel(id: string): Promise<void>;
}

/** `modules/fresh-connection`. Absent in Expo Go, on Android, and in a binary built before this module. */
const native = requireOptionalNativeModule<FreshNative>("PokebotsFreshConnection");

let nextId = 0;

function requestId(): string {
  nextId += 1;
  return `${nextId}-${Math.random().toString(16).slice(2)}`;
}

function headerRecord(headers: HeadersInit | undefined): Record<string, string> {
  const record: Record<string, string> = {};
  if (!headers) return record;
  const pairs =
    headers instanceof Headers ? headers.entries() : Array.isArray(headers) ? headers : Object.entries(headers);
  for (const [key, value] of pairs) record[key] = value;
  return record;
}

function isFreshResult(value: unknown): value is { status: number; body: string } {
  if (typeof value !== "object" || value === null) return false;
  const status = "status" in value ? value.status : undefined;
  const body = "body" in value ? value.body : undefined;
  return typeof status === "number" && typeof body === "string";
}

function canceled(): Error {
  return Object.assign(new Error("The request was canceled."), { name: "AbortError" });
}

const sendFresh: typeof fetch = (input, init) => {
  if (!native || typeof native.request !== "function") {
    return Promise.reject(new Error("The fresh connection is unavailable."));
  }
  const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const id = requestId();
  const signal = init?.signal;
  if (signal?.aborted) return Promise.reject(canceled());
  const onAbort = () => {
    try {
      void native.cancel(id).catch(() => undefined);
    } catch {
      // The native module is already gone.
    }
  };
  const rawBody = init?.body;
  const body = typeof rawBody === "string" ? rawBody : rawBody == null ? null : undefined;
  if (body === undefined) return Promise.reject(new Error("The account request could not be sent."));
  signal?.addEventListener("abort", onAbort, { once: true });
  return native
    .request(id, target, (init?.method ?? "GET").toUpperCase(), headerRecord(init?.headers), body)
    .then((result) => {
      if (!isFreshResult(result)) throw new Error("The account service could not be reached.");
      return new Response(result.body, { status: result.status });
    })
    .catch((error: unknown) => {
      if (signal?.aborted) throw canceled();
      throw error;
    })
    .finally(() => signal?.removeEventListener("abort", onAbort));
};

/**
 * A fresh iOS account connection, logged like the shared fetch. Undefined when this build has no
 * native module, so the directory keeps the one shared connection.
 */
export function freshDirectoryFetch(): typeof fetch | undefined {
  if (!native || typeof native.request !== "function" || typeof native.cancel !== "function") return undefined;
  return withRequestLog<RequestInfo | URL, RequestInit, Response>(sendFresh);
}
