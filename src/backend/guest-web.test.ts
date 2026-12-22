// @vitest-environment node
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { type GuestWebError, isGuestWebAddress, pageText, readGuestWebPage } from "./guest-web";

const PUBLIC = "93.184.216.34";
const servers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((close) => close()));
});

/** A web server on this computer that stands for the public address. */
async function web(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  const seen: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    seen.push(request);
    handler(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  const address = server.address();
  const port = address && typeof address === "object" ? address.port : 0;
  const connected: string[] = [];
  return {
    seen,
    connected,
    connect: (target: string) => {
      connected.push(target);
      return { address: "127.0.0.1", port };
    },
  };
}

const resolve = (names: Record<string, string[]>) => (host: string) => Effect.succeed(names[host] ?? [PUBLIC]);
const refused = (url: string, options: Parameters<typeof readGuestWebPage>[1] = {}) =>
  Effect.runPromise(
    Effect.flip(readGuestWebPage(url, options)).pipe(Effect.map((failure: GuestWebError) => failure.reason)),
  );

describe("the web lookup of a guest answer", () => {
  it("reads the words of a public page with no cookie, sign-in or proxy", async () => {
    const site = await web((_request, response) => {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.setHeader("set-cookie", "a=b");
      response.end("<title>News</title><script>steal()</script><p>Tom &amp; Ana&#39;s caf&#233;</p>");
    });
    const page = await Effect.runPromise(
      readGuestWebPage("http://news.example/a?b=1#c", { resolve: resolve({}), connect: site.connect }),
    );
    expect(page).toEqual({ url: "http://news.example/a?b=1", text: "News\nTom & Ana's café" });
    expect(site.connected).toEqual([PUBLIC]);
    const [request] = site.seen;
    expect(request?.method).toBe("GET");
    expect(request?.headers.host).toBe("news.example");
    expect(request?.headers.cookie).toBeUndefined();
    expect(request?.headers.authorization).toBeUndefined();
    expect(request?.headers["user-agent"]).not.toMatch(/pokebots|openbot/iu);
  });

  it.each([
    "file:///etc/passwd",
    "ftp://example.com/a",
    "javascript:alert(1)",
    "data:text/html,hi",
    "gopher://example.com",
    "http://user:pass@example.com/",
    "http://example.com:8080/",
    "http://example.com:22/",
    "https://example.com:80/",
    "not a url",
    "/etc/passwd",
  ])("never opens %s", async (url) => {
    expect(await refused(url)).toBe("address");
  });

  it.each([
    "http://127.0.0.1/",
    "http://localhost/",
    "http://0.0.0.0/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://017700000001/",
    "http://[::1]/",
    "http://[::]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:a00:1]/",
    "http://10.0.0.1/",
    "http://172.16.5.4/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://168.63.129.16/",
    "http://192.0.0.192/",
    "http://100.100.100.200/",
    "http://100.117.111.6/",
    "http://198.18.0.1/",
    "http://203.0.113.5/",
    "http://224.0.0.1/",
    "http://255.255.255.255/",
    "http://[fd7a:115c:a1e0::1]/",
    "http://[fe80::1]/",
    "http://[fec0::1]/",
    "http://[64:ff9b::7f00:1]/",
    "http://[2002:7f00:1::]/",
    "http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/",
    "http://[2001:db8::1]/",
  ])("blocks %s", async (url) => {
    const site = await web((_request, response) => response.end("secret"));
    const options = { resolve: resolve({ localhost: ["127.0.0.1"] }), connect: site.connect };
    expect(await refused(url, options)).toBe("blocked");
    expect(site.seen).toHaveLength(0);
  });

  it("blocks a name that has one private address among public ones", async () => {
    const names = { "inside.example": [PUBLIC, "192.168.0.10"], "meta.example": ["169.254.169.254"] };
    expect(await refused("http://inside.example/", { resolve: resolve(names) })).toBe("blocked");
    expect(await refused("http://meta.example/", { resolve: resolve(names) })).toBe("blocked");
    expect(await refused("http://none.example/", { resolve: resolve({ "none.example": [] }) })).toBe("blocked");
  });

  it("connects to the address that it checked, so a second DNS answer changes nothing", async () => {
    const site = await web((_request, response) => {
      response.setHeader("content-type", "text/plain");
      response.end("public");
    });
    const answers = [[PUBLIC], ["127.0.0.1"]];
    let asked = 0;
    const page = await Effect.runPromise(
      readGuestWebPage("http://rebind.example/", {
        resolve: () => Effect.succeed(answers[asked++] ?? ["127.0.0.1"]),
        connect: site.connect,
      }),
    );
    expect(page.text).toBe("public");
    expect(asked).toBe(1);
    expect(site.connected).toEqual([PUBLIC]);
  });

  it.each([
    ["http://127.0.0.1/admin", "blocked"],
    ["http://inside.example/", "blocked"],
    ["//169.254.169.254/latest", "blocked"],
    ["file:///etc/passwd", "address"],
    ["http://news.example:6379/", "address"],
  ])("checks a redirect to %s", async (location, reason) => {
    const site = await web((_request, response) => {
      response.writeHead(302, { location });
      response.end();
    });
    const options = { resolve: resolve({ "inside.example": ["10.1.2.3"] }), connect: site.connect };
    expect(await refused("http://news.example/", options)).toBe(reason);
    expect(site.seen).toHaveLength(1);
  });

  it("resolves the name again on a redirect to itself", async () => {
    const site = await web((_request, response) => {
      response.writeHead(302, { location: "/next" });
      response.end();
    });
    let asked = 0;
    const flips = () => Effect.succeed(asked++ === 0 ? [PUBLIC] : ["127.0.0.1"]);
    expect(await refused("http://rebind.example/", { resolve: flips, connect: site.connect })).toBe("blocked");
    expect(site.seen).toHaveLength(1);
  });

  it("follows at most three redirects", async () => {
    const site = await web((_request, response) => {
      response.writeHead(302, { location: "/again" });
      response.end();
    });
    expect(await refused("http://loop.example/", { resolve: resolve({}), connect: site.connect })).toBe("redirects");
    expect(site.seen).toHaveLength(4);
  });

  it("stops a page that is too long, too slow or not text", async () => {
    const long = await web((_request, response) => {
      response.setHeader("content-type", "text/plain");
      const more = () => {
        while (!response.destroyed && response.write("word ".repeat(10_000)));
        if (!response.destroyed) response.once("drain", more);
      };
      more();
    });
    const page = await Effect.runPromise(
      readGuestWebPage("http://long.example/", { resolve: resolve({}), connect: long.connect }),
    );
    expect(page.text.length).toBeLessThanOrEqual(8_000);
    const slow = await web(() => {});
    expect(await refused("http://slow.example/", { resolve: resolve({}), connect: slow.connect, timeoutMs: 100 })).toBe(
      "failed",
    );
    const binary = await web((_request, response) => {
      response.setHeader("content-type", "application/octet-stream");
      response.end("x");
    });
    expect(await refused("http://file.example/", { resolve: resolve({}), connect: binary.connect })).toBe("type");
    const zipped = await web((_request, response) => {
      response.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
      response.end("x");
    });
    expect(await refused("http://zip.example/", { resolve: resolve({}), connect: zipped.connect })).toBe("type");
  });

  it("knows public addresses", () => {
    expect(isGuestWebAddress(PUBLIC)).toBe(true);
    expect(isGuestWebAddress("2606:4700:4700::1111")).toBe(true);
    expect(isGuestWebAddress("example.com")).toBe(false);
  });

  it("reads a page with broken tags in a short time", () => {
    const started = performance.now();
    pageText("<script ".repeat(60_000));
    pageText("<!--".repeat(120_000));
    pageText("<p".repeat(200_000));
    pageText("<script></script".repeat(30_000));
    pageText("< ".repeat(200_000));
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
