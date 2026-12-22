/**
 * Reads one public web page for an agent that answers another person of a shared room. The address
 * comes from a model that read untrusted text, so this never reaches this computer or its networks:
 * http and https on their usual ports only, public addresses only, checked again on each redirect, and
 * the connection goes to the address that was checked. It sends no cookies, sign-ins or proxy settings.
 */
import { type ClientRequest, Agent as HttpAgent, request as httpRequest, type IncomingMessage } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { networkInterfaces } from "node:os";
import { Effect, Schema } from "effect";
import { type AddressLookup, hostAddresses, isPublicAddress, systemAddressLookup } from "./network-address";

export class GuestWebError extends Schema.TaggedError<GuestWebError>()("GuestWebError", {
  reason: Schema.Literals(["address", "blocked", "redirects", "status", "type", "failed"]),
}) {}

export interface GuestWebOptions {
  resolve?: AddressLookup;
  /** The address and port to connect to. For tests: a loopback server stands for a public one. */
  connect?: (address: string, port: number) => { address: string; port: number };
  timeoutMs?: number;
}

const TIMEOUT_MS = 15_000;
const BODY_BYTES = 512 * 1024;
const TEXT_CHARACTERS = 8_000;
const REDIRECTS = 3;
const USER_AGENT = "Mozilla/5.0 (compatible; PageReader/1.0)";
const REDIRECT_STATUS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** Special ranges that `isPublicAddress` calls public: documentation, benchmarks, cloud metadata, relays. */
const RESERVED = new BlockList();
RESERVED.addSubnet("192.0.0.0", 24, "ipv4");
RESERVED.addSubnet("192.0.2.0", 24, "ipv4");
RESERVED.addSubnet("192.88.99.0", 24, "ipv4");
RESERVED.addSubnet("198.18.0.0", 15, "ipv4");
RESERVED.addSubnet("198.51.100.0", 24, "ipv4");
RESERVED.addSubnet("203.0.113.0", 24, "ipv4");
RESERVED.addAddress("168.63.129.16", "ipv4");
/** Only 2000::/3 is global unicast. In it, 2001::/23 holds Teredo and other special uses, and 2002::/16 is 6to4. */
const GLOBAL_IPV6 = new BlockList();
GLOBAL_IPV6.addSubnet("2000::", 3, "ipv6");
const RESERVED_IPV6 = new BlockList();
RESERVED_IPV6.addSubnet("2001::", 23, "ipv6");
RESERVED_IPV6.addSubnet("2001:db8::", 32, "ipv6");
RESERVED_IPV6.addSubnet("2002::", 16, "ipv6");
RESERVED_IPV6.addSubnet("3fff::", 20, "ipv6");

/** Whether a guest lookup may connect to this address. */
export function isGuestWebAddress(address: string): boolean {
  if (!isPublicAddress(address)) return false;
  if (isIP(address) === 4) {
    if (RESERVED.check(address, "ipv4")) return false;
  } else if (!GLOBAL_IPV6.check(address, "ipv6") || RESERVED_IPV6.check(address, "ipv6")) return false;
  // An address of this computer reaches the services that listen on it. In a container or behind a router
  // the public address is not in this list: a lookup reaches there only what the internet reaches too.
  return !Object.values(networkInterfaces()).some((items) =>
    items?.some((item) => {
      const own = new BlockList();
      own.addAddress(item.address.split("%")[0] ?? item.address, item.family === "IPv6" ? "ipv6" : "ipv4");
      return own.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
    }),
  );
}

/** The page address, or null for one that a guest lookup never opens. */
function pageUrl(value: string, base?: URL): URL | null {
  if (!URL.canParse(value, base)) return null;
  const url = new URL(value, base);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  // `URL` leaves out the usual port of the protocol, so any port that is left is another one.
  if (url.username || url.password || url.port || !url.hostname) return null;
  url.hash = "";
  return url;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Elements whose content is not text for a reader. */
const HIDDEN: ReadonlySet<string> = new Set(["script", "style", "noscript", "template", "svg", "iframe"]);
const BLOCKS: ReadonlySet<string> = new Set(
  "p div br li h1 h2 h3 h4 h5 h6 tr section article title header footer ul ol table".split(" "),
);

/**
 * The words of a page. Nothing runs and nothing else loads. It reads the page once from start to end:
 * a pattern with a search for each tag takes minutes on a page of open tags, and that stops the server.
 */
export function pageText(html: string): string {
  // Only A to Z: another letter can change its length, and then the positions do not fit.
  const lower = html.replace(/[A-Z]+/gu, (letters) => letters.toLowerCase());
  const parts: string[] = [];
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) break;
    parts.push(html.slice(at, open));
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    const name = /^\/?([a-z][a-z\d]{0,15})/u.exec(lower.slice(open + 1, open + 20))?.[1] ?? "";
    const hidden = HIDDEN.has(name) && lower[open + 1] !== "/";
    const close = hidden ? lower.indexOf(`</${name}`, open) : open;
    const end = close < 0 ? -1 : html.indexOf(">", close);
    parts.push(BLOCKS.has(name) ? "\n" : " ");
    at = end < 0 ? html.length : end + 1;
  }
  parts.push(html.slice(at));
  return parts.join("").replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/giu, (whole, decimal, hex, name) => {
    if (name) return ENTITIES[String(name).toLowerCase()] ?? whole;
    const code = decimal ? Number(decimal) : Number.parseInt(String(hex), 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  });
}

function tidy(text: string): string {
  return text
    .replace(/[^\S\n]+/gu, " ")
    .replace(/ ?\n[\s]*/gu, "\n")
    .trim()
    .slice(0, TEXT_CHARACTERS);
}

type Page = { redirect: string } | { text: string };

/** One GET to `target`, for the host of `url`. */
function get(url: URL, target: { address: string; port: number }, signal: AbortSignal): Promise<Page> {
  return new Promise((resolve, reject) => {
    const fail = (reason: GuestWebError["reason"]) => reject(new GuestWebError({ reason }));
    // The name was resolved and checked before. The connection uses that answer, never a second one.
    const lookup: LookupFunction = (_host, options, done) => {
      const family = isIP(target.address);
      if (options.all) done(null, [{ address: target.address, family }]);
      else done(null, target.address, family);
    };
    const secure = url.protocol === "https:";
    const options = {
      method: "GET",
      host: url.hostname.replace(/^\[|\]$/gu, ""),
      port: target.port,
      path: `${url.pathname}${url.search}`,
      lookup,
      signal,
      // Its own agent: the global one can hold a proxy or an open connection.
      agent: secure ? new HttpsAgent({ keepAlive: false }) : new HttpAgent({ keepAlive: false }),
      maxHeaderSize: 16 * 1024,
      headers: {
        host: url.host,
        "user-agent": USER_AGENT,
        accept: "text/html,text/plain,application/json;q=0.9",
        "accept-encoding": "identity",
      },
    };
    const received = (response: IncomingMessage) => {
      const status = response.statusCode ?? 0;
      const { location } = response.headers;
      if (REDIRECT_STATUS.has(status) && location) {
        response.destroy();
        resolve({ redirect: location });
        return;
      }
      const type = (response.headers["content-type"] ?? "").toLowerCase();
      const encoding = response.headers["content-encoding"];
      const readable = /^(?:text\/(?:html|plain|markdown|xml|csv)|application\/(?:json|xml|xhtml\+xml))\b/u.test(type);
      if (status < 200 || status > 299 || !readable || (encoding && encoding !== "identity")) {
        response.destroy();
        fail(status < 200 || status > 299 ? "status" : "type");
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let ended = false;
      const end = () => {
        if (ended) return;
        ended = true;
        const body = Buffer.concat(chunks).subarray(0, BODY_BYTES).toString("utf8");
        resolve({ text: tidy(/html/u.test(type) ? pageText(body) : body) });
      };
      response.on("data", (chunk: Buffer) => {
        if (ended) return;
        chunks.push(chunk);
        size += chunk.length;
        if (size < BODY_BYTES) return;
        end();
        response.destroy();
      });
      response.on("end", end);
      response.on("error", () => fail("failed"));
      response.on("close", () => fail("failed"));
    };
    const request: ClientRequest = secure ? httpsRequest(options, received) : httpRequest(options, received);
    request.on("error", () => fail("failed"));
    request.end();
  });
}

/** The text of one public page, and the address that it came from. */
export const readGuestWebPage = Effect.fn("GuestWeb.read")(function* (
  address: string,
  {
    resolve = systemAddressLookup,
    connect = (host, port) => ({ address: host, port }),
    timeoutMs,
  }: GuestWebOptions = {},
) {
  const read = Effect.gen(function* () {
    let url = pageUrl(address);
    for (let hop = 0; hop <= REDIRECTS; hop += 1) {
      if (!url) return yield* new GuestWebError({ reason: "address" });
      const page: URL = url;
      const addresses = yield* hostAddresses(page, resolve).pipe(
        Effect.mapError(() => new GuestWebError({ reason: "failed" })),
      );
      const [first] = addresses;
      // One private answer is enough to refuse the name: it can be the one that a client would use.
      if (!first || !addresses.every(isGuestWebAddress)) return yield* new GuestWebError({ reason: "blocked" });
      const answer = yield* Effect.tryPromise({
        try: (signal) => get(page, connect(first, page.protocol === "https:" ? 443 : 80), signal),
        catch: (cause) => (cause instanceof GuestWebError ? cause : new GuestWebError({ reason: "failed" })),
      });
      if ("text" in answer) return { url: page.href, text: answer.text };
      url = pageUrl(answer.redirect, page);
    }
    return yield* new GuestWebError({ reason: "redirects" });
  });
  return yield* read.pipe(
    Effect.timeoutOrElse({
      duration: timeoutMs ?? TIMEOUT_MS,
      orElse: () => Effect.fail(new GuestWebError({ reason: "failed" })),
    }),
  );
});
