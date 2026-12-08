// Takes a screenshot of the web client (`/app`) signed in to the local dev host.
//
// `bun run dev:web-shot [--path=/app] [--width=1440] [--height=900] [--out=<png>] [--api=<url>]
//   [--wait-for=<css selector or text>] [--click=<text>]...`
//
// The first run signs in as the dev host user and saves the browser session to
// `.openbot-build/web-shot/session-<api host>.json`. Later runs load it, so the account service's
// sign-in rate limit is not used up. A saved session that no longer opens the workspace is
// replaced by a new sign-in. `--width=390` gives the phone layout. Prints the path of the PNG.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { translateFor } from "@pokebots/i18n";
import { createOpenBotLogger } from "@pokebots/logging";
import { type BrowserContext, chromium, type Page } from "playwright-core";
import { argument } from "./channel-e2e-support";
import { isSameWorktree, readDevStackRecords } from "./dev-automation/stack-registry";
import { signInToWebClient } from "./web-client-sign-in";

const logger = createOpenBotLogger("dev-web-shot");
const ROOT = resolve(import.meta.dirname, "..");
const OUT_DIRECTORY = resolve(ROOT, ".openbot-build", "web-shot");
const READY_MS = 60_000;
const english = translateFor("en");
const READY_MARKS = ["openbot:remote-workspace-ready", "openbot:remote-panels-ready"];
const SETTLE_MS = 15_000;

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

function apiUrl(): string {
  const given = argument("api");
  if (given) return given.replace(/\/$/, "");
  const records = readDevStackRecords();
  const record = records.find((entry) => isSameWorktree(entry, ROOT) && entry.ports.some((p) => p.name === "api"));
  const port = record?.ports.find((p) => p.name === "api")?.port;
  assert.ok(port, "No dev stack of this worktree serves the API. Run `bun run dev:api`, or pass --api=<url>.");
  return `http://localhost:${port}`;
}

function numberOption(name: string, fallback: number): number {
  const value = Number(argument(name) ?? fallback);
  assert.ok(Number.isInteger(value) && value > 0, `--${name} takes a whole number above 0.`);
  return value;
}

function readSession(path: string): StorageState | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as StorageState;
  } catch {
    return null;
  }
}

/**
 * Waits for the page to settle on one of two states, by what it shows and not by time.
 * "signed-out" is the sign-in form. "ready" is the workspace of a host. "no-host" is a signed-in
 * client whose account has no host online, which the workspace never leaves.
 */
async function pageState(page: Page): Promise<"signed-out" | "ready" | "no-host"> {
  const email = page.getByRole("textbox", { name: english("account.login.email"), exact: true });
  const marks = (names: string[]) =>
    page.waitForFunction((list) => list.every((name) => performance.getEntriesByName(name).length > 0), names, {
      timeout: READY_MS,
    });
  const outcome = await Promise.race([
    email.waitFor({ timeout: READY_MS }).then(() => "signed-out" as const),
    marks(READY_MARKS).then(() => "ready" as const),
  ]).catch(() => "no-host" as const);
  return outcome;
}

async function main(): Promise<void> {
  const api = apiUrl();
  const path = argument("path") ?? "/app";
  assert.ok(path.startsWith("/"), "--path starts with /.");
  const width = numberOption("width", 1440);
  const height = numberOption("height", 900);
  const waitFor = argument("wait-for");
  const clicks = process.argv.filter((arg) => arg.startsWith("--click=")).map((arg) => arg.slice("--click=".length));
  const out = resolve(
    argument("out") ?? resolve(OUT_DIRECTORY, `${new Date().toISOString().replace(/[:.]/g, "-")}-${width}.png`),
  );
  const sessionPath = resolve(OUT_DIRECTORY, `session-${new URL(api).host.replace(/[^\w.-]/g, "_")}.json`);
  mkdirSync(OUT_DIRECTORY, { recursive: true });
  mkdirSync(resolve(out, ".."), { recursive: true });

  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const open = async (storageState: StorageState | undefined) => {
      const context = await browser.newContext({
        viewport: { width, height },
        ...(storageState ? { storageState } : {}),
      });
      const page = await context.newPage();
      await page.goto(`${api}${path}`);
      return { context, page };
    };

    const session = readSession(sessionPath);
    let { context, page } = await open(session ?? undefined);
    let reused = session !== null;
    let state = reused ? await pageState(page) : "signed-out";
    if (reused && state === "signed-out") {
      logger.info("The saved session is no longer signed in. Signing in again.");
      await context.close();
      rmSync(sessionPath, { force: true });
      reused = false;
      ({ context, page } = await open(undefined));
      state = "signed-out";
    }
    if (!reused) {
      await signInToWebClient(page, api, OUT_DIRECTORY);
      // The form stays until the code is accepted.
      await page
        .getByRole("textbox", { name: english("account.login.email"), exact: true })
        .waitFor({ state: "hidden", timeout: READY_MS });
      state = await pageState(page);
      assert.ok(state !== "signed-out", "The web client is still on the sign-in page after sign-in.");
      // The state holds the sign-in cookie: mode 0600, and the folder is git-ignored.
      writeFileSync(sessionPath, JSON.stringify(await context.storageState()), { mode: 0o600 });
      logger.info(`Signed in as the dev host user. Session saved to ${sessionPath}.`);
    } else {
      logger.info(`Reused the saved session ${sessionPath}. No sign-in.`);
    }
    assert.ok(
      state === "ready",
      "The web client is signed in, but its workspace did not open: no host is online for the dev host user. Run `bun run dev:test-client` (or `bun run dev`) in this worktree.",
    );

    for (const text of clicks) await page.getByText(text, { exact: false }).first().click();
    if (waitFor) {
      const target = waitFor.match(/^[.#[]|^\w+[.#[:]/)
        ? page.locator(waitFor)
        : page.getByText(waitFor, { exact: false });
      await target.first().waitFor({ timeout: READY_MS });
    }
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
    // The chat view fades in after the workspace marks. Take frames until two in a row are equal.
    const deadline = Date.now() + SETTLE_MS;
    let previous = await page.screenshot();
    for (;;) {
      await page.waitForTimeout(300);
      const next = await page.screenshot();
      const same = next.equals(previous);
      previous = next;
      if (same || Date.now() > deadline) break;
    }
    writeFileSync(out, previous);
    await context.close();
    process.stdout.write(`${out}\n`);
  } finally {
    await browser.close();
  }
}

await main();
