// Checks that a reply quote renders the original's Markdown in a running Storybook, which renders
// the real shared message body and the real conversation composer.
// Pass the URL that `bun run storybook` reports:
// `bun scripts/reply-quote-markdown-e2e.ts --storybook=http://localhost:6006`.
// Writes .openbot-build/reply-quote-markdown-e2e/report.json and screenshots.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Locator, type Page } from "playwright-core";

const OUT = resolve(import.meta.dirname, "../.openbot-build/reply-quote-markdown-e2e");
const storybook = process.argv.find((arg) => arg.startsWith("--storybook="))?.slice("--storybook=".length);
const browserExecutable = process.argv
  .find((arg) => arg.startsWith("--browser-executable="))
  ?.slice("--browser-executable=".length);
assert.ok(storybook, "Pass --storybook=<url> with the URL that `bun run storybook` reports.");

interface QuoteResult {
  text: string;
  heading: string;
  links: string[];
  listItems: string[];
}

interface Report {
  sent?: QuoteResult;
  composer?: QuoteResult;
  conversationSent?: QuoteResult;
  openFence?: { text: string; replyText: string; replyReachable: boolean };
  error?: string;
  selections?: string[];
  reconnecting?: { quotes: string[]; sendActions: number };
  passed: boolean;
}

const report: Report = { passed: false };

async function openStory(page: Page, id: string): Promise<void> {
  await page.goto(`${storybook}/iframe.html?id=${id}&viewMode=story`);
}

/** The quote is inert, so its roles are read with `includeHidden`. */
async function readQuote(quote: Locator): Promise<QuoteResult> {
  await quote.waitFor({ timeout: 60_000 });
  return {
    text: (await quote.textContent()) ?? "",
    heading: (await quote.getByRole("heading", { level: 2, includeHidden: true }).textContent()) ?? "",
    links: await quote.getByRole("link", { includeHidden: true }).allTextContents(),
    listItems: await quote.getByRole("listitem", { includeHidden: true }).allTextContents(),
  };
}

function assertMarkdownQuote(quote: QuoteResult, where: string): void {
  assert.equal(quote.heading, "Launch plan", `${where}: the heading must render as a heading.`);
  assert.ok(
    quote.links.some((link) => link.includes("the release guide")),
    `${where}: the link must render as a link.`,
  );
  assert.equal(quote.listItems.length, 2, `${where}: the list must render as list items.`);
  assert.ok(quote.text.includes("bun run check"), `${where}: the code must show.`);
  for (const mark of ["##", "`", "**"]) {
    assert.ok(!quote.text.includes(mark), `${where}: the Markdown mark ${mark} must not show.`);
  }
  assert.ok(quote.text.includes("<b>the notes</b>"), `${where}: raw HTML must show as text.`);
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(
  browserExecutable ? { executablePath: resolve(browserExecutable), args: ["--no-sandbox"] } : { channel: "chrome" },
);
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  page.setDefaultNavigationTimeout(90_000);

  await openStory(page, "conversation-messagebody--reply-markdown-original");
  report.sent = await readQuote(page.locator(".message-reply-context .message-reply-quote"));
  assertMarkdownQuote(report.sent, "Sent message");
  await page.locator(".message-reply-context").screenshot({ path: resolve(OUT, "sent-quote.png") });

  // A quote cut inside an open code fence must leave the reply under it readable and reachable.
  await openStory(page, "conversation-messagebody--reply-markdown-open-fence");
  const openFenceQuote = page.locator(".message-reply-context .message-reply-quote");
  await openFenceQuote.waitFor({ timeout: 60_000 });
  const reply = page.getByText("Approved. Renew it today", { exact: false });
  await reply.waitFor();
  const replyReachable = await reply.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = element.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit !== null && element.contains(hit);
  });
  report.openFence = {
    text: (await openFenceQuote.textContent()) ?? "",
    replyText: (await reply.textContent()) ?? "",
    replyReachable,
  };
  assert.ok(report.openFence.text.includes("bun run check"), "An open fence must still show its code.");
  assert.ok(!report.openFence.text.includes("```"), "An open fence must not show its fence mark.");
  assert.ok(replyReachable, "The reply under a quote with an open fence must be visible and reachable.");
  await page.locator('[data-slot="bubble"]').screenshot({ path: resolve(OUT, "open-fence.png") });

  await page.setViewportSize({ width: 1100, height: 820 });
  await openStory(page, "conversation-conversation--markdown-reply-quote");
  report.composer = await readQuote(page.locator(".composer-reply-preview .message-reply-quote"));
  assertMarkdownQuote(report.composer, "Composer preview");
  report.conversationSent = await readQuote(page.locator(".message-reply-context .message-reply-quote"));
  assertMarkdownQuote(report.conversationSent, "Sent message in the chat");
  assert.deepEqual(
    report.composer,
    report.conversationSent,
    "The composer preview and the sent message must render the quote the same way.",
  );
  await page.screenshot({ path: resolve(OUT, "conversation.png") });

  await openStory(page, "conversation-conversation--data-table-in-chat");
  const add = page.getByRole("button", { name: "Add to chat", exact: true });
  const chips = page.locator('[contenteditable="true"] [data-quote-message-id]');
  const selections: string[] = [];
  report.selections = selections;
  const checkQuote = async (messageId: string, expected: RegExp) => {
    await add.click();
    const chip = chips.nth(selections.length);
    await chip.waitFor();
    assert.equal(await chip.getAttribute("data-quote-message-id"), messageId);
    const text = (await chip.getAttribute("data-quote-text")) ?? "";
    assert.match(text, expected);
    selections.push(text);
  };

  const intro = page.getByText("compact comparison based").first();
  await intro.dblclick({ position: { x: 10, y: 10 } });
  await checkQuote("data-table-agent", /^Here/u);
  const cell = page.getByRole("cell", { name: "Liverpool win", exact: true }).first();
  await cell.dblclick({ position: { x: 18, y: 14 } });
  await checkQuote("data-table-agent", /^Liverpool$/u);
  await intro.click({ clickCount: 3, position: { x: 10, y: 10 } });
  await checkQuote("data-table-agent", /compact comparison based on the current market:$/u);
  const last = page.getByText("Long values should remain readable").first();
  await last.click({ clickCount: 3, position: { x: 10, y: 10 } });
  await checkQuote("data-table-agent", /^Long values .*response\.$/u);

  await last.click();
  await last.evaluate((end) => {
    const table = end.closest("[data-selection-message-id]")?.querySelector("table");
    if (!table) throw new Error("Missing table");
    window.getSelection()?.setBaseAndExtent(table, 0, end, end.childNodes.length);
  });
  await page.keyboard.press("Shift");
  await checkQuote("data-table-agent", /^Fixture.*Brighton win\s+Long values .*response\.$/isu);
  await page.screenshot({ path: resolve(OUT, "table-quotes.png") });

  const connectedMore = page.getByRole("button", { name: "Show more actions", exact: true });
  await last.dblclick({ position: { x: 10, y: 10 } });
  await connectedMore.waitFor();

  // Extending a selection into the next message must dismiss the action.
  await last.dblclick({ position: { x: 10, y: 10 } });
  await add.waitFor();
  await page.getByText("Add the form and the expected goals").evaluate((next) => {
    window.getSelection()?.extend(next, next.childNodes.length);
  });
  await page.keyboard.press("Shift");
  await add.waitFor({ state: "hidden" });

  // While the server reconnects, the button and the shortcut still quote. The actions that send do not show.
  await openStory(page, "conversation-conversation--data-table-while-reconnecting");
  await cell.dblclick({ position: { x: 18, y: 14 } });
  await add.waitFor();
  const sendActions = await connectedMore.count();
  await page.screenshot({ path: resolve(OUT, "reconnecting-selection.png") });
  await add.click();
  await chips.nth(0).waitFor();
  await intro.dblclick({ position: { x: 10, y: 10 } });
  await add.waitFor();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+Period" : "Control+Shift+Period");
  await chips.nth(1).waitFor();
  const quotes = await chips.evaluateAll((items) => items.map((item) => item.getAttribute("data-quote-text") ?? ""));
  report.reconnecting = { quotes, sendActions };
  assert.deepEqual(quotes, ["Liverpool", "Here’s"], "A selection must quote while the server reconnects.");
  assert.equal(sendActions, 0, "The actions that send must not show while the server reconnects.");
  await page.screenshot({ path: resolve(OUT, "reconnecting-quotes.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await openStory(page, "conversation-conversation--comparison-table-in-chat");
  await page.getByText("Unlimited projects", { exact: true }).dblclick({ position: { x: 22, y: 14 } });
  await add.waitFor();
  await page.screenshot({ path: resolve(OUT, "comparison-phone.png") });
  await add.click();
  const comparison = chips.first();
  await comparison.waitFor();
  assert.equal(await comparison.getAttribute("data-quote-message-id"), "comparison-table-agent");
  assert.equal(await comparison.getAttribute("data-quote-text"), "Unlimited");

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  await browser.close();
}
