// Run with bun scripts/chat-table-thread-e2e.ts [--storybook=http://localhost:6006].
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { chromium } from "playwright-core";

const dev = process.argv.find((arg) => arg.startsWith("--storybook="))?.slice(12);
const root = resolve("storybook-static");
const server = dev
  ? undefined
  : Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = resolve(root, `.${new URL(request.url).pathname}`);
        return path.startsWith(root + sep) ? new Response(Bun.file(path)) : new Response(null, { status: 404 });
      },
    });
const output = resolve(".openbot-build/chat-table-thread");
await mkdir(output, { recursive: true });
const browser = await chromium.launch(process.env.CHAT_CHROME ? { executablePath: process.env.CHAT_CHROME } : {});
const report = [];
const context = await browser.newContext({ viewport: { width: 925, height: 1050 } });
try {
  for (const mode of ["visible", "covered", "return"]) {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const click = async (name: string) => page.getByText(name, { exact: true }).click();
    await page.goto(
      `${dev ?? server?.url.origin}/iframe.html?id=conversation-conversation--table-while-in-thread&viewMode=story`,
      { waitUntil: "domcontentloaded", timeout: 120000 },
    );
    await page.getByText("Toggle thread", { exact: true }).waitFor({ timeout: 120000 });
    const chat = page.locator(".conversation-scroll").first();
    const settle = async () =>
      page.evaluate(async () => {
        await document.fonts.ready;
        for (let i = 0; i < 5; i++) await new Promise<void>((done) => requestAnimationFrame(() => done()));
      });
    await chat.locator('[data-chat-search-message="review"]').waitFor();
    await settle();
    const toggle = async (hidden: boolean) => {
      await click("Toggle thread");
      await settle();
      assert.equal(
        await chat.evaluate((el) => {
          const list = el.querySelector(".virtual-chat-list");
          if (!list) throw Error("Missing main list");
          return getComputedStyle(list).contentVisibility === "hidden";
        }),
        hidden,
      );
    };
    if (mode !== "visible") await toggle(true);
    await click("Stream");
    await chat.locator("table").last().waitFor({ state: "attached" });
    await settle();
    const id = mode === "return" ? "review" : "review-final";
    await click(id === "review" ? "Finish" : "Replace");
    await chat.locator(`[data-chat-search-message="${id}"] table`).waitFor({ state: "attached" });
    const summaryText = chat.locator(`[data-chat-search-message="${id}"] p`).filter({ hasText: "End of review." });
    if (mode === "return") {
      await toggle(false);
      await summaryText.waitFor();
    }
    await click("Append");
    await chat.locator('[data-chat-search-message="next-reply"]').waitFor({ state: "attached" });
    if (mode === "covered") {
      await page.setViewportSize({ width: 560, height: 1050 });
      await toggle(false);
    }
    await chat.getByText("Save ratings", { exact: true }).waitFor();
    const widths = mode === "covered" ? [560, 925] : [925, 560, 925];
    if (mode === "return") widths.unshift(925);
    let initialHeight = 0;
    for (const [index, width] of widths.entries()) {
      const grown = mode === "return" && index > 0;
      if (grown && index === 1) {
        await click("Grow");
        await chat.getByText("Scheduling", { exact: true }).waitFor();
      }
      await page.setViewportSize({ width, height: 1050 });
      await summaryText.waitFor();
      await settle();
      const result = await chat.evaluate((el, key) => {
        const find = (selector: string) => {
          const node = el.querySelector(selector);
          if (!node) throw Error(selector);
          return node;
        };
        const box = (node: Element) => {
          if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
            throw Error(`Hidden content: ${node.className}`);
          const { top, bottom, height } = node.getBoundingClientRect();
          return { top, bottom, height };
        };
        const textBox = (node: Element, text: string) => {
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            if (walker.currentNode.textContent?.includes(text)) {
              const range = document.createRange();
              range.selectNodeContents(walker.currentNode);
              const { top, bottom, height } = range.getBoundingClientRect();
              return { top, bottom, height };
            }
          }
          throw Error(`Missing text: ${text}`);
        };
        const message = (id: string) => find(`[data-chat-search-message="${id}"]`);
        const answer = message(key);
        const summary = Array.from(answer.querySelectorAll("p")).find((p) => p.textContent.includes("End of review."));
        if (!summary) throw Error("Missing summary after table");
        const row = answer.closest(".virtual-chat-row");
        if (!row) throw Error("Missing virtual row");
        return {
          row: box(row),
          rows: answer.querySelectorAll("tbody tr").length,
          userText: textBox(message("next-request"), "Show me the leads."),
          replyText: textBox(message("next-reply"), "Here are three leads to rate."),
          table: box(find(`[data-chat-search-message="${key}"] table`)),
          answer: box(answer),
          summary: box(summary),
          user: box(message("next-request")),
          reply: box(message("next-reply")),
          card: box(find(".conversation-live .ui-block-card")),
        };
      }, id);

      report.push({ mode, width, id, ...result });
      await page.screenshot({ path: resolve(output, `${mode}-${report.length}.png`) });
      const { table, summary, answer, row, user, reply, card, userText, replyText } = result;
      assert.equal(result.rows, grown ? 8 : 5);
      if (index === 0) initialHeight = table.height;
      if (grown && width === 925) assert(table.height > initialHeight);
      process.stdout.write(
        `${mode} ${width}px ${id} rows=${result.rows} tableEnd=${table.bottom} summaryEnd=${summary.bottom} userStart=${userText.top} replyEnd=${replyText.bottom} cardStart=${card.top}\n`,
      );
      assert(
        summary.bottom <= userText.top + 1 && userText.bottom <= replyText.top + 1 && replyText.bottom <= card.top + 1,
        "Rendered chat text overlaps adjacent content",
      );
      assert([table, summary, user, reply, card, userText, replyText].every((box) => box.height > 0));
      assert(table.bottom <= summary.top + 1 && summary.bottom <= answer.bottom + 1 && answer.bottom <= row.bottom + 1);
      assert(answer.bottom <= user.top + 1 && user.bottom <= reply.top + 1 && reply.bottom <= card.top + 1);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
  server?.stop();
  await writeFile(resolve(output, "report.json"), JSON.stringify(report, null, 2));
}
