// Signs in to the web client at `/app` as the dev host user, with the code that the development
// account service shows on the page. Shared by `perf:remote` and `dev:web-shot`.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { translateFor } from "@pokebots/i18n";
import type { Page } from "playwright-core";
import { WAIT_MS } from "./channel-e2e-support";

export const DEV_HOST_EMAIL = "openbot-dev-host@example.com";

const english = translateFor("en");
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Signs in to the web client with the code that the development account service shows. */
export async function signInToWebClient(page: Page, api: string, failureDirectory: string): Promise<void> {
  await page.goto(`${api}/app`);
  await page.getByRole("textbox", { name: english("account.login.email"), exact: true }).fill(DEV_HOST_EMAIL);
  const send = page.getByRole("button", { name: english("account.login.sendCode"), exact: true });
  const prefix = english("account.login.developmentCode", { code: "" });
  const notice = page.getByText(new RegExp(`^${literal(prefix)}`));
  // A test client that signs in as the host user (`OPENBOT_DEV_CLIENT_TRANSPORT=webrtc`) can start
  // the account service's wait between codes. Send again until the code shows.
  const deadline = Date.now() + WAIT_MS;
  await send.click();
  while (!(await notice.isVisible()) && Date.now() < deadline) {
    await notice.waitFor({ timeout: 5_000 }).catch(() => undefined);
    if (!(await notice.isVisible()) && (await send.isEnabled({ timeout: 1_000 }).catch(() => false)))
      await send.click();
  }
  await notice.waitFor({ timeout: 1_000 }).catch(async (error: unknown) => {
    mkdirSync(failureDirectory, { recursive: true });
    await page.screenshot({ path: resolve(failureDirectory, "web-failure.png") }).catch(() => undefined);
    throw new Error("The account service showed no development code.", { cause: error });
  });
  const code = (await notice.innerText()).slice(prefix.length).replaceAll("-", "").trim();
  assert.ok(code.length > 0, "The account service showed no development code.");
  // The code field takes the focus when it shows.
  await page.keyboard.type(code);
}
