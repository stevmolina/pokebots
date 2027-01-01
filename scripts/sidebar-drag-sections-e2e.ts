// Verifies dragging and dropping bots between sidebar sections in the worktree's real Electron app.
// Run: `bun scripts/sidebar-drag-sections-e2e.ts --allow-mutations`
// Writes .openbot-build/sidebar-drag-sections-e2e/report.json and PNG screenshots.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { SIDEBAR_UNASSIGNED_SECTION_ID, type SidebarLayoutSnapshot } from "@pokebots/contracts/ipc";
import type { Page } from "playwright-core";
import { connectChannelE2e, waitFor, writeReport } from "./channel-e2e-support";

const OUT = resolve(import.meta.dirname, "../.openbot-build/sidebar-drag-sections-e2e");
mkdirSync(OUT, { recursive: true });

interface StepResult {
  name: string;
  passed: boolean;
  detail?: unknown;
}

const report: {
  passed: boolean;
  steps: StepResult[];
  screenshots: string[];
  unverified: string[];
} = {
  passed: false,
  steps: [],
  screenshots: [],
  unverified: [
    "Native OS cursor icon and Chromium drag image suppression are driven by synthetic HTML5 DragEvent/DataTransfer rather than a physical mouse press.",
  ],
};

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  process.stdout.write(`- ${name}\n`);
  const detail = await run();
  report.steps.push({ name, passed: true, detail });
  return detail;
}

async function waitFrames(page: Page, count = 3): Promise<void> {
  await page.evaluate(
    (frames) =>
      new Promise<void>((done) => {
        let left = frames;
        const tick = () => {
          left -= 1;
          if (left <= 0) done();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    count,
  );
}

async function getLayout(page: Page): Promise<SidebarLayoutSnapshot> {
  return page.evaluate(() => window.pokebots.agent.getSidebarLayout());
}

async function sidebarClip(page: Page): Promise<{ x: number; y: number; width: number; height: number } | undefined> {
  const box = await page.locator(".sidebar-chat").first().boundingBox();
  if (!box) return undefined;
  return {
    x: Math.max(0, Math.floor(box.x)),
    y: Math.max(0, Math.floor(box.y)),
    width: Math.ceil(box.width) + 24,
    height: Math.ceil(box.height),
  };
}

async function saveScreenshot(page: Page, filename: string): Promise<string> {
  const path = resolve(OUT, filename);
  const clip = await sidebarClip(page);
  await page.screenshot({ path, ...(clip ? { clip } : {}) });
  report.screenshots.push(path);
  return path;
}

declare global {
  interface Window {
    __sidebarDragDataTransfer?: DataTransfer | undefined;
  }
}

async function dragStart(page: Page, chatId: string): Promise<void> {
  await page.evaluate((id) => {
    const row = document.querySelector<HTMLElement>(`.sidebar-dock [data-chat-id="${id}"]`);
    if (!row) throw new Error(`Missing draggable row for chat ${id}`);
    const rect = row.getBoundingClientRect();
    const dt = new DataTransfer();
    const event = new DragEvent("dragstart", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      dataTransfer: dt,
    });
    window.__sidebarDragDataTransfer = dt;
    row.dispatchEvent(event);
  }, chatId);
  await waitFrames(page, 3);
}

async function dragOverSection(
  page: Page,
  sectionId: string,
  target: "header" | "body" = "header",
): Promise<{ highlighted: boolean; cardName: string | null; hasAvatar: boolean }> {
  const result = await page.evaluate(
    ({ id, area }) => {
      const section = document.querySelector<HTMLElement>(`[data-section-id="${id}"]`);
      if (!section) throw new Error(`Missing section ${id}`);
      const el = area === "header" ? (section.querySelector<HTMLElement>(":scope > header") ?? section) : section;
      el.scrollIntoView({ block: "nearest" });
      const rect = el.getBoundingClientRect();
      const dt = window.__sidebarDragDataTransfer ?? new DataTransfer();
      el.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + Math.min(rect.height / 2, 24),
          dataTransfer: dt,
        }),
      );
      return { rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height } };
    },
    { id: sectionId, area: target },
  );
  await waitFrames(page, 3);
  return page.evaluate(
    ({ id, pos }) => {
      const section = document.querySelector<HTMLElement>(`[data-section-id="${id}"]`);
      const card = document.querySelector<HTMLElement>(".sidebar-agent-drag-card");
      // Fire one more dragover to verify stability while hovered.
      if (section) {
        const dt = window.__sidebarDragDataTransfer ?? new DataTransfer();
        section.dispatchEvent(
          new DragEvent("dragover", {
            bubbles: true,
            cancelable: true,
            clientX: pos.left + pos.width / 2,
            clientY: pos.top + Math.min(pos.height / 2, 24),
            dataTransfer: dt,
          }),
        );
      }
      return {
        highlighted: section?.classList.contains("sidebar-section-agent-drop-target") ?? false,
        cardName: card?.querySelector(".sidebar-pinned-name")?.textContent?.trim() ?? null,
        hasAvatar: Boolean(card?.querySelector(".agent-row-avatar.sidebar-pinned-avatar")),
      };
    },
    { id: sectionId, pos: result.rect },
  );
}

async function dropOnSection(
  page: Page,
  sectionId: string,
  chatId: string,
  target: "header" | "body" = "header",
): Promise<void> {
  await page.evaluate(
    ({ id, sourceId, area }) => {
      const section = document.querySelector<HTMLElement>(`[data-section-id="${id}"]`);
      if (!section) throw new Error(`Missing section ${id}`);
      const el = area === "header" ? (section.querySelector<HTMLElement>(":scope > header") ?? section) : section;
      el.scrollIntoView({ block: "nearest" });
      const rect = el.getBoundingClientRect();
      const dt = window.__sidebarDragDataTransfer ?? new DataTransfer();
      el.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + Math.min(rect.height / 2, 24),
          dataTransfer: dt,
        }),
      );
      const row = document.querySelector<HTMLElement>(`.sidebar-dock [data-chat-id="${sourceId}"]`);
      row?.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer: dt }));
      window.__sidebarDragDataTransfer = undefined;
    },
    { id: sectionId, sourceId: chatId, area: target },
  );
  await waitFrames(page, 3);
}

const session = await connectChannelE2e("sidebar-drag-sections-e2e");
const { page } = session;

const createdSectionIds: string[] = [];
let originalAssignments: Record<string, string> = {};
let allChatIds: string[] = [];
let originalAllMachines: string | null = null;
let originalTopOrder: string | null = null;

try {
  await page.locator(".sidebar-chat-list").waitFor({ state: "visible", timeout: 60_000 });
  originalAllMachines = await page.evaluate(() => window.localStorage.getItem("openbot:sidebar-all-machines"));
  originalTopOrder = await page.evaluate(() => window.localStorage.getItem("openbot:sidebar-top-order"));
  if (originalAllMachines === "true") {
    await page.evaluate(() => window.localStorage.setItem("openbot:sidebar-all-machines", "false"));
    await page.reload();
    await page.locator(".sidebar-chat-list").waitFor({ state: "visible", timeout: 60_000 });
  }
  const initialLayout = await getLayout(page);
  originalAssignments = { ...initialLayout.agentAssignments };
  const setupData = await page.evaluate(async () => {
    const agents = await window.pokebots.agent.listAgents();
    const channels = await window.pokebots.agent.listChannels();
    return {
      agents: agents.map((a) => ({ id: a.id, name: a.name })),
      channels: channels.map((c) => ({ id: c.id, name: c.name })),
    };
  });
  assert.ok(setupData.agents.length >= 2, `Expected at least 2 seeded agents, found ${setupData.agents.length}`);
  allChatIds = [...setupData.agents.map((a) => a.id), ...setupData.channels.map((c) => c.id)];

  const dragChat = setupData.agents[0];
  assert.ok(dragChat);

  let alphaId = "";
  let betaId = "";

  await step("create Alpha and Beta folders in default recent order", async () => {
    const alpha = await page.evaluate(() =>
      window.pokebots.agent.mutateSidebarLayout({ type: "create", name: "Drag Alpha" }),
    );
    const createdAlpha = alpha.sections.find(
      (s) => s.name === "Drag Alpha" && !initialLayout.sections.some((prev) => prev.id === s.id),
    );
    assert.ok(createdAlpha, "Failed to find created Drag Alpha folder");
    alphaId = createdAlpha.id;
    createdSectionIds.push(alphaId);

    const beta = await page.evaluate(() =>
      window.pokebots.agent.mutateSidebarLayout({ type: "create", name: "Drag Beta" }),
    );
    const createdBeta = beta.sections.find(
      (s) => s.name === "Drag Beta" && !alpha.sections.some((prev) => prev.id === s.id),
    );
    assert.ok(createdBeta, "Failed to find created Drag Beta folder");
    betaId = createdBeta.id;
    createdSectionIds.push(betaId);

    await page.evaluate(
      ({ chatId, sectionId }) =>
        window.pokebots.agent.mutateSidebarLayout({ type: "assign", agentId: chatId, sectionId }),
      { chatId: dragChat.id, sectionId: alphaId },
    );

    const chatOrder = await page.evaluate(() => window.localStorage.getItem("openbot.sidebarChatOrder"));
    assert.ok(chatOrder === null || chatOrder === "recent", `Expected default recent order, got ${chatOrder}`);

    await page
      .locator(`[data-section-id="${alphaId}"] [data-chat-id="${dragChat.id}"][draggable="true"]`)
      .waitFor({ state: "visible", timeout: 15_000 });
    await saveScreenshot(page, "before.png");
    return { alphaId, betaId, chatOrder: chatOrder ?? "recent (default)", dragChat };
  });

  await step("check row spacing inside .sidebar-chat-rows has no double margin", async () => {
    const marginTop = await page.evaluate(() => {
      const items = document.querySelectorAll<HTMLElement>(
        ".sidebar-chat-rows > .sidebar-agent-item + .sidebar-agent-item",
      );
      const second = items[0];
      return second ? getComputedStyle(second).marginTop : "none";
    });
    assert.ok(marginTop === "0px" || marginTop === "none", `Expected 0px margin-top, got ${marginTop}`);
    return { marginTop };
  });

  await step("drag bot from Alpha to Beta with live highlight and drag card", async () => {
    await dragStart(page, dragChat.id);
    const hover = await dragOverSection(page, betaId, "header");
    assert.equal(hover.highlighted, true, "Beta section did not highlight as drop target");
    assert.equal(hover.cardName, dragChat.name, `Drag card showed "${hover.cardName}" instead of "${dragChat.name}"`);
    assert.equal(hover.hasAvatar, true, "Drag card is missing .agent-row-avatar.sidebar-pinned-avatar");
    await saveScreenshot(page, "mid-drag.png");
    await dropOnSection(page, betaId, dragChat.id, "header");

    await waitFor(
      page,
      "bot assigned to Beta",
      async () => (await getLayout(page)).agentAssignments[dragChat.id] ?? null,
      (assigned) => assigned === betaId,
      15_000,
    );
    await page
      .locator(`[data-section-id="${betaId}"] [data-chat-id="${dragChat.id}"]`)
      .waitFor({ state: "visible", timeout: 15_000 });
    await waitFor(
      page,
      "drop highlight cleared on Beta",
      () =>
        page.evaluate(
          (id) =>
            document
              .querySelector(`[data-section-id="${id}"]`)
              ?.classList.contains("sidebar-section-agent-drop-target") ?? false,
          betaId,
        ),
      (highlighted) => !highlighted,
      5_000,
    );
    await waitFor(
      page,
      "Beta drop outline transition finished",
      () =>
        page.evaluate((id) => {
          const el = document.querySelector<HTMLElement>(`[data-section-id="${id}"]`);
          return el ? getComputedStyle(el).boxShadow : "none";
        }, betaId),
      (shadow) => shadow === "none",
      5_000,
    );
    await saveScreenshot(page, "after.png");
    return hover;
  });

  await step("reload keeps bot inside Beta", async () => {
    await page.reload();
    await page.locator(".sidebar-chat-list").waitFor({ state: "visible", timeout: 60_000 });
    await page
      .locator(`[data-section-id="${betaId}"] [data-chat-id="${dragChat.id}"]`)
      .waitFor({ state: "visible", timeout: 15_000 });
    const persisted = (await getLayout(page)).agentAssignments[dragChat.id];
    assert.equal(persisted, betaId, "Bot assignment did not persist across reload");
    return { persisted };
  });

  await step("No folder moves over the folders of one machine, stays there, and sends no edit", async () => {
    const shownOrder = () =>
      page
        .locator(".sidebar-dock > [data-section-id]")
        .evaluateAll((sections) => sections.map((section) => section.getAttribute("data-section-id") ?? ""));
    const isOverFolders = (order: string[]) =>
      order.includes(alphaId) && order.indexOf(SIDEBAR_UNASSIGNED_SECTION_ID) === order.indexOf(alphaId) - 1;
    const revision = (await getLayout(page)).revision;
    const source = page.locator(`[data-section-id="${SIDEBAR_UNASSIGNED_SECTION_ID}"] > header button`);
    await source.scrollIntoViewIfNeeded();
    const target = page.locator(`[data-section-id="${alphaId}"] > header`);
    const dt = await page.evaluateHandle(() => new DataTransfer());
    const send = async (on: typeof source, type: string, y: number) => {
      const box = await on.boundingBox();
      assert.ok(box);
      await on.dispatchEvent(type, { clientX: box.x + 60, clientY: box.y + box.height * y, dataTransfer: dt });
      await waitFrames(page, 3);
    };
    await send(source, "dragstart", 0.5);
    await send(target, "dragover", 0.1);
    await saveScreenshot(page, "no-folder-mid-drag.png");
    await send(target, "drop", 0.1);
    await source.dispatchEvent("dragend", { dataTransfer: dt });
    const order = await waitFor(page, "No folder over Drag Alpha", shownOrder, isOverFolders, 10_000);
    await page.reload();
    await page.locator(`[data-section-id="${alphaId}"]`).waitFor({ state: "visible", timeout: 60_000 });
    await waitFor(page, "No folder over Drag Alpha after a reload", shownOrder, isOverFolders, 10_000);
    await saveScreenshot(page, "no-folder-moved.png");
    assert.equal((await getLayout(page)).revision, revision, "The move changed the layout of the server");
    return { order };
  });

  await step("dropping bot on its own section (Beta) is a no-op", async () => {
    const before = await getLayout(page);
    await dragStart(page, dragChat.id);
    const hover = await dragOverSection(page, betaId, "body");
    assert.equal(hover.highlighted, false, "Own section should not highlight as a drop target");
    await dropOnSection(page, betaId, dragChat.id, "body");
    await waitFrames(page, 4);
    const after = await getLayout(page);
    assert.equal(after.revision, before.revision, "Same-section drop mutated layout revision");
    return { revision: after.revision, highlighted: hover.highlighted };
  });

  await step("dropping bot onto collapsed Alpha header moves it into Alpha", async () => {
    // Wait for the 250ms post-drag click-suppression window from the previous drop to expire.
    await page.waitForTimeout(300);
    const alphaHeader = page.locator(`[data-section-id="${alphaId}"] > header button`).first();
    await alphaHeader.click();
    await waitFor(
      page,
      "Alpha collapsed",
      async () => (await alphaHeader.getAttribute("aria-expanded")) ?? "",
      (expanded) => expanded === "false",
      5_000,
    );

    await dragStart(page, dragChat.id);
    const hover = await dragOverSection(page, alphaId, "header");
    assert.equal(hover.highlighted, true, "Collapsed Alpha header did not highlight");
    await dropOnSection(page, alphaId, dragChat.id, "header");

    await waitFor(
      page,
      "bot assigned to Alpha",
      async () => (await getLayout(page)).agentAssignments[dragChat.id] ?? null,
      (assigned) => assigned === alphaId,
      15_000,
    );
    await alphaHeader.click();
    await page
      .locator(`[data-section-id="${alphaId}"] [data-chat-id="${dragChat.id}"]`)
      .waitFor({ state: "visible", timeout: 15_000 });
    return hover;
  });

  await step("No folder appears during drag when all bots are in folders and accepts drops", async () => {
    for (const chatId of allChatIds) {
      await page.evaluate(
        ({ id, sectionId }) => window.pokebots.agent.mutateSidebarLayout({ type: "assign", agentId: id, sectionId }),
        { id: chatId, sectionId: alphaId },
      );
    }
    await waitFor(
      page,
      "No folder hidden when all chats are assigned",
      () => page.locator(`[data-section-id="${SIDEBAR_UNASSIGNED_SECTION_ID}"]`).count(),
      (count) => count === 0,
      10_000,
    );

    await dragStart(page, dragChat.id);
    await page
      .locator(`[data-section-id="${SIDEBAR_UNASSIGNED_SECTION_ID}"]`)
      .waitFor({ state: "visible", timeout: 10_000 });
    const hover = await dragOverSection(page, SIDEBAR_UNASSIGNED_SECTION_ID, "header");
    assert.equal(hover.highlighted, true, "No folder did not highlight during drag");
    await saveScreenshot(page, "no-folder-during-drag.png");
    await dropOnSection(page, SIDEBAR_UNASSIGNED_SECTION_ID, dragChat.id, "header");

    await waitFor(
      page,
      "bot moved back to No folder",
      async () => (await getLayout(page)).agentAssignments[dragChat.id] ?? null,
      (assigned) => assigned === null,
      15_000,
    );
    await page
      .locator(`[data-section-id="${SIDEBAR_UNASSIGNED_SECTION_ID}"] [data-chat-id="${dragChat.id}"]`)
      .waitFor({ state: "visible", timeout: 15_000 });
    return hover;
  });

  await step("All machines view supports dragging bots between folders and reordering folders", async () => {
    const activeServerId = await page.evaluate(
      async () => (await window.pokebots.servers.list()).find((server) => server.active)?.id ?? "local",
    );
    const scopedAlpha = `machine:${activeServerId}:${alphaId}`;
    const scopedBeta = `machine:${activeServerId}:${betaId}`;
    await page.evaluate(
      ({ chatId, sectionId }) =>
        window.pokebots.agent.mutateSidebarLayout({ type: "assign", agentId: chatId, sectionId }),
      { chatId: dragChat.id, sectionId: alphaId },
    );
    await page.evaluate(() => window.localStorage.setItem("openbot:sidebar-all-machines", "true"));
    await page.reload();
    await page.locator(".sidebar-chat-list").waitFor({ state: "visible", timeout: 60_000 });

    await page
      .locator(`[data-section-id="${scopedAlpha}"] [data-chat-id="${dragChat.id}"][draggable="true"]`)
      .waitFor({ state: "visible", timeout: 15_000 });
    await page
      .locator(`[data-section-id="${scopedBeta}"] > header button[draggable="true"]`)
      .waitFor({ state: "visible", timeout: 15_000 });
    await saveScreenshot(page, "all-machines-before.png");

    // Drag bot from Alpha to Beta inside All machines.
    await dragStart(page, dragChat.id);
    const hover = await dragOverSection(page, scopedBeta, "header");
    assert.equal(hover.highlighted, true, "Beta section did not highlight in All machines");
    await saveScreenshot(page, "all-machines-mid-drag.png");
    await dropOnSection(page, scopedBeta, dragChat.id, "header");

    await waitFor(
      page,
      "bot moved to Beta in All machines",
      async () => (await getLayout(page)).agentAssignments[dragChat.id] ?? null,
      (assigned) => assigned === betaId,
      15_000,
    );
    await page
      .locator(`[data-section-id="${scopedBeta}"] [data-chat-id="${dragChat.id}"]`)
      .waitFor({ state: "visible", timeout: 15_000 });

    // Drag Beta folder above Alpha folder inside All machines.
    const orderBefore = (await getLayout(page)).order;
    assert.ok(orderBefore.indexOf(alphaId) < orderBefore.indexOf(betaId), "Expected Alpha before Beta initially");
    await page.evaluate(
      ({ sourceId, targetId }) => {
        const source = document.querySelector<HTMLElement>(`[data-section-id="${sourceId}"] > header button`);
        const target = document.querySelector<HTMLElement>(`[data-section-id="${targetId}"] > header`);
        if (!source || !target) throw new Error("Missing folder header in All machines");
        const sRect = source.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        const dt = new DataTransfer();
        window.__sidebarDragDataTransfer = dt;
        source.dispatchEvent(
          new DragEvent("dragstart", {
            bubbles: true,
            cancelable: true,
            clientX: sRect.left + sRect.width / 2,
            clientY: sRect.top + sRect.height / 2,
            dataTransfer: dt,
          }),
        );
        target.dispatchEvent(
          new DragEvent("dragover", {
            bubbles: true,
            cancelable: true,
            clientX: tRect.left + tRect.width / 2,
            clientY: tRect.top + 2,
            dataTransfer: dt,
          }),
        );
      },
      { sourceId: scopedBeta, targetId: scopedAlpha },
    );
    await waitFrames(page, 3);
    await page.evaluate(
      ({ sourceId, targetId }) => {
        const source = document.querySelector<HTMLElement>(`[data-section-id="${sourceId}"] > header button`);
        const target = document.querySelector<HTMLElement>(`[data-section-id="${targetId}"] > header`);
        if (!source || !target) throw new Error("Missing folder header in All machines");
        const tRect = target.getBoundingClientRect();
        const dt = window.__sidebarDragDataTransfer ?? new DataTransfer();
        target.dispatchEvent(
          new DragEvent("drop", {
            bubbles: true,
            cancelable: true,
            clientX: tRect.left + tRect.width / 2,
            clientY: tRect.top + 2,
            dataTransfer: dt,
          }),
        );
        source.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer: dt }));
        window.__sidebarDragDataTransfer = undefined;
      },
      { sourceId: scopedBeta, targetId: scopedAlpha },
    );
    await waitFor(
      page,
      "Beta moved before Alpha in All machines",
      async () => {
        const order = (await getLayout(page)).order;
        return order.indexOf(betaId) >= 0 && order.indexOf(betaId) < order.indexOf(alphaId);
      },
      (moved) => moved,
      15_000,
    );
    await saveScreenshot(page, "all-machines-after.png");
    return { activeServerId, botAssigned: betaId, betaBeforeAlpha: true };
  });

  report.passed = true;
} finally {
  // Restore original assignments, All machines preference, and remove temporary folders.
  try {
    await page.evaluate((value) => {
      if (value === null) window.localStorage.removeItem("openbot:sidebar-all-machines");
      else window.localStorage.setItem("openbot:sidebar-all-machines", value);
    }, originalAllMachines);
    await page.evaluate((value) => {
      if (value === null) window.localStorage.removeItem("openbot:sidebar-top-order");
      else window.localStorage.setItem("openbot:sidebar-top-order", value);
    }, originalTopOrder);
    for (const chatId of allChatIds) {
      const target = originalAssignments[chatId] ?? null;
      await page.evaluate(
        ({ id, sectionId }) => window.pokebots.agent.mutateSidebarLayout({ type: "assign", agentId: id, sectionId }),
        { id: chatId, sectionId: target },
      );
    }
    for (const sectionId of createdSectionIds.reverse()) {
      await page.evaluate(
        (id) => window.pokebots.agent.mutateSidebarLayout({ type: "delete", sectionId: id }),
        sectionId,
      );
    }
  } catch (cleanupError) {
    process.stderr.write(`Cleanup warning: ${String(cleanupError)}\n`);
  }
  await session.close();
  const reportPath = writeReport("sidebar-drag-sections-e2e", report);
  process.stdout.write(`Report: ${reportPath}\n`);
}
