// Checks the chats that the web client keeps in memory: an open chat shows at once while the host is
// slow, and a chat never comes back after its message, agent, server, access or session ended. Drives the
// real web client (`web-chat-cache-fixture.tsx`) in a headless Chrome, on two hosts of the preview.
//
// Run: `CHROME_PATH=<chrome> bun scripts/web-client-chat-cache-e2e.ts [--out=<name>] [--only=<text>]`.
// It starts no app. `--reuse-build` runs again without the build.
// Writes .openbot-build/<out>/report.json and one screenshot, and exits non-zero on a failure.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { translateFor } from "@pokebots/i18n";
import { createPokebotsLogger } from "@pokebots/logging";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { type BrowserContext, chromium, type Page } from "playwright-core";
import { build, type Plugin } from "vite";
import { lazyLanguageCatalogs } from "../packages/i18n/src/vite-plugin";
import { argument } from "./channel-e2e-support";
import { tailwindPropertyFallbackRemoval } from "./tailwind-property-fallback";

const NAME = argument("out") ?? "web-client-chat-cache-e2e";
assert.match(NAME, /^[\w-]+$/u, "--out takes a folder name.");
const OUT = resolve(import.meta.dirname, "../.openbot-build", NAME);
const SITE = join(OUT, "site");
const logger = createPokebotsLogger("web-client-chat-cache-e2e");
const english = translateFor("en");
/** A key and a text that an older web client left in this browser. */
const OLD_KEY = "pokebots:conv-page:v1:account-1:alpha:alpha-1";
const OLD_INDEX_KEY = "pokebots:conv-page:v1:index";
/** A key that is not one of them, which must stay. */
const OTHER_KEY = "pokebots:conv-pager";
const OLD_TEXT = "Old saved text";
const OLD_VALUE = JSON.stringify({
  agentId: "alpha-1",
  threadId: "thread-alpha-1",
  activeTurnId: null,
  revision: 1,
  messages: [
    {
      id: "old",
      turnId: "old",
      author: "assistant",
      text: OLD_TEXT,
      createdAt: "2026-12-01T10:00:00.000Z",
      status: "completed",
    },
  ],
  references: {},
  pageInfo: { hasOlder: false, olderCursor: null },
});
const WAIT_MS = 20_000;

declare global {
  interface Window {
    /** From `web-chat-cache-fixture.tsx`. */
    chatCache: {
      /** The latest pages that a host read answered since the last call. */
      takeReads: () => string[];
      hold: () => void;
      /** Answers the held reads with the page that the host had at the request. Returns their number. */
      release: () => Promise<number>;
      held: () => number;
      /** Starts a reply, or adds to it. */
      stream: (agentId: string, delta: string) => void;
      finishStream: (agentId: string) => void;
      /** The host refuses to read the chat with this HTTP status. */
      refuse: (agentId: string, status: number) => void;
      revokeOpen: () => void;
      revokeClosed: (hostId: string) => void;
      listHost: (hostId: string, listed: boolean) => void;
      listAgent: (agentId: string, listed: boolean) => void;
      agentStatusChanged: () => void;
    };
    /** The reads, writes and deletes of the old chat keys, after the test put them there. */
    oldKeyCalls: string[];
  }
}

const checks: { name: string; passed: boolean; detail?: unknown; error?: string }[] = [];

/** The test uses English and draws no diagram or formula. Without the rest, the bundler needs less memory. */
function englishOnly(): Plugin {
  const empty = "\0empty";
  return {
    name: "chat-cache-english-only",
    enforce: "pre",
    resolveId: (source, importer) =>
      source === "mermaid" ||
      source === "katex" ||
      (importer?.endsWith("/i18n/src/lazy-catalogs.ts") && source.startsWith("./messages/") && !/\/en\b/u.test(source))
        ? empty
        : null,
    load: (id) => (id === empty ? "export default {};" : null),
  };
}

/** The bundler keeps about 1 GB, so it runs in a process of its own, which ends before the browser starts. */
if (process.argv.includes("--build")) {
  const result = await build({
    configFile: false,
    logLevel: "error",
    publicDir: false,
    plugins: [
      lazyLanguageCatalogs(),
      englishOnly(),
      solid({ performanceTracks: false }),
      tailwindcss({ optimize: false }),
      tailwindPropertyFallbackRemoval(),
    ],
    resolve: { dedupe: ["solid-js", "@solidjs/web", "@solidjs/signals"] },
    build: {
      write: false,
      reportCompressedSize: false,
      minify: false,
      target: "esnext",
      cssCodeSplit: false,
      rollupOptions: { input: resolve(import.meta.dirname, "web-chat-cache-fixture.tsx") },
    },
  });
  mkdirSync(join(SITE, "assets"), { recursive: true });
  for (const item of (Array.isArray(result) ? result : [result]).flatMap((part) =>
    "output" in part ? part.output : [],
  ))
    writeFileSync(join(SITE, item.fileName), item.type === "chunk" ? item.code : item.source);
  process.exit(0);
}
if (!process.argv.includes("--reuse-build")) {
  rmSync(SITE, { recursive: true, force: true });
  const child = Bun.spawn([process.execPath, "--smol", import.meta.path, `--out=${NAME}`, "--build"], {
    stdout: "inherit",
    stderr: "inherit",
  });
  assert.equal(await child.exited, 0, "The fixture did not build.");
}
const assets = readdirSync(join(SITE, "assets"));
const entry = assets.find((name) => /^web-chat-cache-fixture.*\.js$/u.test(name));
const css = assets.find((name) => name.endsWith(".css"));
assert.ok(entry && css, "The fixture needs an entry point and a stylesheet.");
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? chromium.executablePath() });

interface Client {
  page: Page;
  /** What the account service answers. */
  session: { signedIn: boolean };
}

async function openClient(context: BrowserContext, query: string): Promise<Client> {
  const session = { signedIn: true };
  await context.route("http://localhost/**", async (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "app")
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/assets/${css}"></head><body><script type="module" src="/assets/${entry}"></script></body></html>`,
      });
    if (path === "api/browser/session")
      return session.signedIn
        ? route.fulfill({ json: { user: { id: "account-1", email: "you@example.com", name: "You" } } })
        : route.fulfill({ status: 401, json: { error: { code: "unauthorized", message: "Signed out." } } });
    if (path === "api/browser/logout") {
      session.signedIn = false;
      return route.fulfill({ json: {} });
    }
    const file = join(SITE, path);
    if (!path.startsWith("assets/") || !existsSync(file))
      return route.fulfill({ status: 404, json: { error: { code: "not_found", message: "Not found." } } });
    return route.fulfill({ path: file });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT_MS);
  await page.addInitScript(
    ([key, value, indexKey, otherKey]) => {
      // A second page of the same browser must not get the old keys again.
      if (localStorage.getItem(otherKey) === null) {
        localStorage.setItem(key, value);
        localStorage.setItem(indexKey, JSON.stringify([key]));
        localStorage.setItem(otherKey, "kept");
      }
      window.oldKeyCalls = [];
      const note = (name: string, key: string) => {
        if (key.startsWith("pokebots:conv-page:")) window.oldKeyCalls.push(`${name} ${key}`);
      };
      const { getItem, setItem, removeItem } = Storage.prototype;
      Storage.prototype.getItem = function (key) {
        note("getItem", key);
        return getItem.call(this, key);
      };
      Storage.prototype.setItem = function (key, text) {
        note("setItem", key);
        setItem.call(this, key, text);
      };
      Storage.prototype.removeItem = function (key) {
        note("removeItem", key);
        removeItem.call(this, key);
      };
    },
    [OLD_KEY, OLD_VALUE, OLD_INDEX_KEY, OTHER_KEY] as const,
  );
  await page.goto(`http://localhost/app?${query}`);
  return { page, session };
}

const line = (page: Page, agentId: string, index: number) =>
  page.locator(".conversation-scroll").getByText(`Secret body ${agentId} line ${index}.`).last();
const shown = (page: Page, agentId: string, index = 5) => line(page, agentId, index).waitFor();
const frames = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const chatText = async (page: Page) =>
  (
    await page
      .locator(".conversation-scroll")
      .allInnerTexts()
      .catch(() => [])
  ).join("\n");

/** Presses the row of the agent and waits until its latest page is asked for. */
async function openChat(page: Page, agentId: string): Promise<void> {
  const [host, index] = agentId.split("-");
  await page.evaluate(() => window.chatCache.takeReads());
  await page
    .getByRole("navigation", { name: english("sidebar.nav.label") })
    .getByRole("button", { name: new RegExp(`^${host === "alpha" ? "Alpha" : "Beta"}${index}[,.]`, "u") })
    .first()
    .click();
  await page.waitForFunction((id) => window.chatCache.takeReads().includes(id), agentId);
  await frames(page);
}

const hold = (page: Page) => page.evaluate(() => window.chatCache.hold());
const release = (page: Page) => page.evaluate(() => window.chatCache.release());

/** Opens a chat while its answer is held, and tells whether its text shows. */
async function showsHeld(page: Page, agentId: string, index = 5): Promise<boolean> {
  await hold(page);
  await openChat(page, agentId);
  assert.ok((await page.evaluate(() => window.chatCache.held())) > 0, "The answer is not held.");
  return line(page, agentId, index).isVisible();
}

/** The chat text of the agent is nowhere on the page, also not in a sidebar row. */
async function noSecret(page: Page, agentId: string): Promise<void> {
  const places = await page.evaluate((text) => {
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if (node.nodeValue?.includes(text)) {
        const parents: string[] = [];
        for (let item = node.parentElement; item && parents.length < 8; item = item.parentElement)
          parents.push(`${item.localName}.${item.classList[0] ?? ""}`);
        found.push(`${node.nodeValue} in ${parents.join(" < ")}`);
      }
    return found;
  }, `Secret body ${agentId} `);
  assert.deepEqual(places, []);
}

/** Every text that the browser keeps for this site. */
function savedText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const parts: string[] = [];
    for (const storage of [localStorage, sessionStorage])
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index) ?? "";
        parts.push(key, storage.getItem(key) ?? "");
      }
    parts.push(JSON.stringify(history.state));
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const database = await new Promise<IDBDatabase>((done, fail) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      for (const store of database.objectStoreNames)
        parts.push(
          JSON.stringify(
            await new Promise<unknown>((done, fail) => {
              const request = database.transaction(store).objectStore(store).getAll();
              request.onsuccess = () => done(request.result);
              request.onerror = () => fail(request.error);
            }),
          ),
        );
      database.close();
    }
    if (typeof caches !== "undefined")
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const request of await cache.keys())
          parts.push(request.url, (await (await cache.match(request))?.text()) ?? "");
      }
    return parts.join("\n");
  });
}

const only = argument("only");
async function check(name: string, query: string, action: (client: Client) => Promise<unknown>): Promise<void> {
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pageErrors: string[] = [];
  const client = await openClient(context, query);
  client.page.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    await shown(client.page, "alpha-0", 129);
    const detail = await action(client);
    assert.deepEqual(pageErrors, []);
    checks.push({ name, passed: true, ...(detail === undefined ? {} : { detail }) });
    logger.info(`PASS ${name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await client.page.screenshot({ path: join(OUT, `failure-${checks.length}.png`) }).catch(() => undefined);
    checks.push({ name, passed: false, error: message, ...(pageErrors.length > 0 ? { detail: { pageErrors } } : {}) });
    logger.info(`FAIL ${name}: ${message}`);
  } finally {
    await context.close();
  }
}

mkdirSync(OUT, { recursive: true });

await check("a loaded chat shows while the host answer is held", "", async ({ page }) => {
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  await openChat(page, "alpha-2");
  await shown(page, "alpha-2");
  // A changed agent list, such as for a new preview, does not drop the kept chats.
  await page.evaluate(() => window.chatCache.agentStatusChanged());
  await hold(page);
  // The time from the press to the first frame with the text. The host has not answered.
  const row = page.getByRole("button", { name: /^Alpha1[,.]/u }).first();
  const elapsedMs = await row.evaluate(
    (button) =>
      new Promise<number>((done, fail) => {
        const started = performance.now();
        const look = () => {
          const text = document.querySelector(".conversation-scroll")?.textContent ?? "";
          if (text.includes("Secret body alpha-1 line 5.")) done(Math.round(performance.now() - started));
          else if (performance.now() - started > 5_000) fail(new Error("The kept chat does not show."));
          else requestAnimationFrame(look);
        };
        if (button instanceof HTMLElement) button.click();
        requestAnimationFrame(look);
      }),
  );
  const held = await page.evaluate(() => window.chatCache.held());
  assert.ok(held > 0);
  await page.screenshot({ path: join(OUT, "held-answer.png") });
  await release(page);
  await shown(page, "alpha-1");
  return { samples: 1, elapsedMs, heldReads: held };
});

await check("an answer that comes after a chat switch stays out of the open chat", "", async ({ page }) => {
  await hold(page);
  await openChat(page, "alpha-1");
  await openChat(page, "alpha-2");
  await release(page);
  await shown(page, "alpha-2");
  // The sidebar row of the chat names its last request, so only the open chat counts here.
  assert.ok(!(await chatText(page)).includes("Secret body alpha-1 "));
});

await check("an answer that comes after a server switch is dropped", "", async ({ page }) => {
  await hold(page);
  await openChat(page, "alpha-1");
  await openChat(page, "beta-0");
  await release(page);
  await shown(page, "beta-0", 129);
  await noSecret(page, "alpha-1");
  // The dropped answer is not in the cache of its server either.
  assert.equal(await showsHeld(page, "alpha-1"), false);
});

await check("a server that opens again shows its chat while the answer is held", "", async ({ page }) => {
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  await openChat(page, "beta-0");
  await shown(page, "beta-0", 129);
  assert.ok(await showsHeld(page, "alpha-1"), "The kept chat does not show.");
  assert.ok(await showsHeld(page, "alpha-0", 129), "Another kept chat of the server does not show.");
});

await check("a revoked session removes the chats, and a late answer does not bring them back", "", async ({ page }) => {
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  await openChat(page, "alpha-2");
  await shown(page, "alpha-2");
  assert.ok(await showsHeld(page, "alpha-1"), "The kept chat does not show before the end of access.");
  const goneAtNotice = await page.evaluate(async () => {
    // The directory still lists the server, so the client connects again by itself. Its reads stay held.
    window.chatCache.listHost("alpha", false);
    window.chatCache.revokeOpen();
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return !(document.body.textContent ?? "").includes("Secret body alpha-");
  });
  assert.ok(goneAtNotice, "The chat shows after the notice.");
  await release(page);
  await noSecret(page, "alpha-1");
  await noSecret(page, "alpha-2");
  assert.ok(!(await savedText(page)).includes("Secret body"));
});

await check("a revoked session of a server that is not open removes its chats", "", async ({ page }) => {
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  await openChat(page, "beta-0");
  await shown(page, "beta-0", 129);
  await hold(page);
  await page.evaluate(() => window.chatCache.revokeClosed("alpha"));
  await openChat(page, "alpha-1");
  await noSecret(page, "alpha-1");
  await openChat(page, "alpha-0");
  await noSecret(page, "alpha-0");
});

await check("a server that leaves the list loses its chats", "", async ({ page }) => {
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  await openChat(page, "beta-0");
  await shown(page, "beta-0", 129);
  const button = page.getByRole("button", { name: /^Alpha1[,.]/u }).first();
  await page.evaluate(() => {
    window.chatCache.listHost("alpha", false);
    window.dispatchEvent(new Event("focus"));
  });
  await button.waitFor({ state: "detached" });
  await page.evaluate(() => {
    window.chatCache.listHost("alpha", true);
    window.dispatchEvent(new Event("focus"));
  });
  await page.evaluate(() => window.chatCache.agentStatusChanged());
  await button.waitFor();
  await hold(page);
  await openChat(page, "alpha-1");
  await noSecret(page, "alpha-1");
});

await check("an agent that leaves the list loses its chat", "", async ({ page }) => {
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  await hold(page);
  await openChat(page, "alpha-1");
  await openChat(page, "alpha-2");
  await page.evaluate(() => window.chatCache.listAgent("alpha-1", false));
  await release(page);
  await page.evaluate(() => window.chatCache.listAgent("alpha-1", true));
  assert.equal(await showsHeld(page, "alpha-1"), false);
});

await check("a chat that the host refuses to read goes", "", async ({ page }) => {
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  await openChat(page, "alpha-2");
  await shown(page, "alpha-2");
  await page.evaluate(() => window.chatCache.refuse("alpha-1", 404));
  assert.ok(await showsHeld(page, "alpha-1"), "The kept chat does not show before the answer.");
  await release(page);
  await line(page, "alpha-1", 5).waitFor({ state: "detached" });
  await openChat(page, "alpha-2");
  assert.equal(await showsHeld(page, "alpha-1"), false);
});

for (const kind of ["sign-out", "expiry"] as const)
  await check(`${kind}: the chats go, and a late answer does not bring them back`, "", async ({ page, session }) => {
    await openChat(page, "alpha-1");
    await shown(page, "alpha-1");
    assert.ok(await showsHeld(page, "alpha-0", 129), "The kept chat does not show before the session ends.");
    if (kind === "sign-out") {
      await page.locator(".sidebar-footer button, .sidebar-account button").first().click();
      await page.getByRole("menuitem", { name: english("account.menu.signOut"), exact: true }).click();
    } else {
      session.signedIn = false;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    }
    await page.getByRole("textbox", { name: english("account.login.email"), exact: true }).waitFor();
    await release(page);
    assert.ok(!(await page.locator("body").innerText()).includes("Secret body"));
    // The same tab signs in again, so its memory is the same.
    session.signedIn = true;
    await hold(page);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    await page.waitForFunction(() => window.chatCache.takeReads().some((id) => id.startsWith("alpha-")));
    await frames(page);
    await noSecret(page, "alpha-0");
    await noSecret(page, "alpha-1");
  });

await check("a deleted message leaves the kept chat and the reply that quotes it", "", async ({ page }) => {
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  const quotes = page.locator(".conversation-scroll").getByText("Secret body alpha-1 line 3.");
  assert.equal(await quotes.count(), 2, "The message and its quote do not show.");
  await openChat(page, "alpha-2");
  // The host makes this answer before the delete, and it arrives after it.
  assert.ok(await showsHeld(page, "alpha-1"));
  await quotes.first().click({ button: "right" });
  await page.getByRole("menuitem", { name: english("app.rail.more"), exact: true }).click();
  await page.getByRole("menuitem", { name: english("common.delete"), exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: english("common.delete"), exact: true })
    .click();
  await page.getByRole("alertdialog").waitFor({ state: "detached" });
  await quotes.first().waitFor({ state: "detached" });
  await release(page);
  assert.equal(await quotes.count(), 0, "A late answer brought the message back.");
  await openChat(page, "alpha-2");
  assert.ok(await showsHeld(page, "alpha-1"));
  assert.equal(await quotes.count(), 0, "The kept chat still has the message or its quote.");
  await page.getByText(english("chat.reply.originalUnavailable")).waitFor();
});

await check("a part around an older message does not replace the newest page", "", async ({ page }) => {
  await page
    .locator(".conversation-scroll")
    .getByRole("button", { name: english("chat.reply.showOriginal") })
    .last()
    .click();
  await line(page, "alpha-0", 1).waitFor();
  assert.equal(await line(page, "alpha-0", 129).count(), 0, "The chat did not go to the older part.");
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  assert.ok(await showsHeld(page, "alpha-0", 129), "The newest message does not show.");
  assert.ok(!(await chatText(page)).includes("line 1."), "The older part shows.");
  await release(page);
  await shown(page, "alpha-0", 129);
});

await check("a reply that streams keeps its text once after a chat switch", "", async ({ page }) => {
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  // The first part comes before the read of the open chat ends, and the second part after it.
  await page.evaluate(() => {
    window.chatCache.stream("alpha-1", "Live one. ");
    window.chatCache.stream("alpha-1", "Live two. ");
  });
  // The Natural style shows the text at the end of the reply, so the copy is compared after the switch.
  await frames(page);
  await openChat(page, "alpha-2");
  await shown(page, "alpha-2");
  assert.ok(await showsHeld(page, "alpha-1"));
  await page.evaluate(() => window.chatCache.stream("alpha-1", "Live three."));
  await page.evaluate(() => window.chatCache.finishStream("alpha-1"));
  await release(page);
  await page.locator(".conversation-scroll").getByText("Live one. Live two. Live three.").waitFor();
  assert.equal((await chatText(page)).split("Live one.").length - 1, 1);
  // The store writes streamed text into the page that it shows. The kept page has it once too.
  await openChat(page, "alpha-2");
  assert.ok(await showsHeld(page, "alpha-1"));
  await page.locator(".conversation-scroll").getByText("Live one. Live two. Live three.").waitFor();
  assert.equal((await chatText(page)).split("Live three.").length - 1, 1);
});

await check("the browser saves no chat text, and the old keys are not used", "", async ({ page }) => {
  await hold(page);
  await openChat(page, "alpha-1");
  assert.ok(!(await page.locator("body").innerText()).includes(OLD_TEXT), "The old saved chat shows.");
  await release(page);
  for (const agentId of ["alpha-1", "alpha-2", "alpha-3"]) {
    await openChat(page, agentId);
    await shown(page, agentId);
  }
  await page.evaluate(() => {
    window.chatCache.stream("alpha-3", "Secret body streamed.");
    window.chatCache.finishStream("alpha-3");
  });
  await openChat(page, "beta-0");
  await shown(page, "beta-0", 129);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForTimeout(500);
  // The read of all storage below also reads the old key.
  const oldCalls = await page.evaluate(() => [...window.oldKeyCalls]);
  const saved = await savedText(page);
  assert.ok(saved.includes("Alpha server") || saved.includes("Alpha1"), "The saved workspace frame is missing.");
  assert.ok(!saved.includes("Secret body"), "The browser saved chat text.");
  // The start deletes the old pages and does nothing else with them.
  assert.deepEqual(oldCalls.toSorted(), [`removeItem ${OLD_KEY}`, `removeItem ${OLD_INDEX_KEY}`].toSorted());
  const left = await page.evaluate(
    (keys) => keys.map((key) => localStorage.getItem(key)),
    [OLD_KEY, OLD_INDEX_KEY, OTHER_KEY],
  );
  assert.deepEqual(left, [null, null, "kept"], "The start deletes the old pages and keeps the other keys.");
  return { savedCharacters: saved.length };
});

await check("the cache keeps 30 chats, and drops the one seen longest ago", "chats=33", async ({ page }) => {
  // The first chat is open already. These are the chats 2 to 30.
  for (let index = 1; index < 30; index += 1) {
    await openChat(page, `alpha-${index}`);
    await shown(page, `alpha-${index}`);
  }
  await openChat(page, "alpha-1");
  await shown(page, "alpha-1");
  // Two more chats push out the chats 1 and 3. Chat 2 was seen again.
  for (const index of [30, 31]) {
    await openChat(page, `alpha-${index}`);
    await shown(page, `alpha-${index}`);
  }
  const kept: Record<string, boolean> = {};
  await hold(page);
  for (const [agentId, index] of [
    ["alpha-0", 129],
    ["alpha-2", 5],
    ["alpha-1", 5],
    ["alpha-3", 5],
    ["alpha-30", 5],
  ] as const)
    kept[agentId] = await showsHeld(page, agentId, index);
  assert.deepEqual(kept, { "alpha-0": false, "alpha-2": false, "alpha-1": true, "alpha-3": true, "alpha-30": true });
  return kept;
});

// 2,500,000 characters are about 5 MB, so 3 pages fit in 16 MB and a fourth does not.
await check(
  "the cache keeps 16 MB, and drops the chat seen longest ago",
  "chats=6&padding=2500000",
  async ({ page }) => {
    for (let index = 1; index < 5; index += 1) {
      await openChat(page, `alpha-${index}`);
      await shown(page, `alpha-${index}`);
    }
    const kept: Record<string, boolean> = {};
    await hold(page);
    for (const agentId of ["alpha-1", "alpha-3", "alpha-2"]) kept[agentId] = await showsHeld(page, agentId);
    assert.deepEqual(kept, { "alpha-1": false, "alpha-3": true, "alpha-2": true });
    return kept;
  },
);

await browser.close();
const passed = checks.every((item) => item.passed);
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, checks }, null, 2)}\n`);
logger.info(`${passed ? "PASS" : "FAIL"} ${checks.filter((item) => item.passed).length}/${checks.length} ${OUT}`);
process.exit(passed ? 0 : 1);
