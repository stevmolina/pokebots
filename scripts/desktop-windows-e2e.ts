// Run against the isolated macOS profile created by bun run dev.
// The native menu and close buttons are pressed through Accessibility on the verified dev PID.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { en } from "@pokebots/i18n";
import { createPokebotsLogger } from "@pokebots/logging";
import type { Page } from "playwright-core";
import { assertMutationAllowed, connectToDevApp, findBrowserProcessId } from "./dev-automation/cdp-client";
import { readDevInstanceRecords } from "./dev-automation/instance-registry";

const out = resolve(".openbot-build/desktop-windows-e2e");
const actions = resolve(out, "window-actions.swift");
const nativeApp = resolve(out, "window-actions");
const swift = `
import ApplicationServices

func read(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return value
}

func children(_ element: AXUIElement) -> [AXUIElement] {
    return read(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
}

func title(_ element: AXUIElement) -> String {
    return read(element, kAXTitleAttribute) as? String ?? ""
}

func press(_ element: AXUIElement) {
    let result = AXUIElementPerformAction(element, kAXPressAction as CFString)
    precondition(result == .success, "AXPress failed: \\(result.rawValue)")
}

precondition(AXIsProcessTrusted(), "The test runner needs macOS Accessibility access.")
let app = AXUIElementCreateApplication(Int32(CommandLine.arguments[1])!)
let action = CommandLine.arguments[2]
if action == "new" {
    let menu = read(app, kAXMenuBarAttribute) as! AXUIElement
    let file = children(menu).first { title($0) == "File" }!
    let item = children(file).flatMap(children).first { title($0) == CommandLine.arguments[3] }!
    press(item)
} else if action == "focused" {
    if let value = read(app, kAXFocusedWindowAttribute) {
        print(title(value as! AXUIElement))
    }
} else {
    let windows = read(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    if action == "titles" {
        print(windows.map(title).joined(separator: "\\n"))
    } else {
        let matches = windows.filter { title($0) == CommandLine.arguments[3] }
        precondition(matches.count == 1, "Expected exactly one named window.")
        press(read(matches[0], kAXCloseButtonAttribute) as! AXUIElement)
    }
}
`;

assert.equal(process.platform, "darwin", "The native menu test needs macOS.");
const records = readDevInstanceRecords().filter(
  (record) =>
    record.service === "app" && resolve(record.projectRoot) === process.cwd() && record.instanceId.startsWith("wt-"),
);
assert.equal(records.length, 1, "Start one isolated dev app for this worktree with bun run dev.");
const instance = records[0];
assert.ok(instance);
assertMutationAllowed({
  command: "desktop-windows-e2e",
  allowMutations: process.argv.includes("--allow-mutations"),
  instanceNamed: true,
  target: instance.instanceId,
});
mkdirSync(out, { recursive: true });
writeFileSync(actions, swift);
execFileSync("xcrun", ["swiftc", actions, "-o", nativeApp], { timeout: 30_000 });

const session = await connectToDevApp(instance.remoteDebuggingPort, createPokebotsLogger("desktop-windows-e2e"), {
  expectedRendererPort: instance.rendererPort,
  ownerPid: instance.pid,
});
const report: { passed: boolean; steps: string[]; error?: string } = { passed: false, steps: [] };
const context = session.page.context();
const primary = context.pages().find((page) => {
  const url = URL.parse(page.url());
  return url?.port === String(instance.rendererPort) && url.pathname === "/" && !url.searchParams.has("window");
});
assert.ok(primary);
const cdp = await session.browser.newBrowserCDPSession();
const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
await cdp.detach();
const pid = findBrowserProcessId(processInfo);
assert.ok(pid, "Could not read the verified dev Electron PID.");
const native = (action: string, label = "") =>
  execFileSync(nativeApp, [String(pid), action, label], { encoding: "utf8", timeout: 20_000 }).trim();

const steps = report.steps;
const name = `Windows ${Date.now()}`;
const channelName = "Window Test Channel";
let joinedId: string | undefined;
let extra: Page | undefined;
let extraTitle = "";
let popout: Page | undefined;
let primaryClosed = false;

function agentButton(page: Page, agentName: string) {
  return page.getByRole("button", { name: new RegExp(`^${agentName}[,.]`) }).first();
}

async function select(page: Page, serverId: string) {
  const servers = await page.evaluate(() => window.pokebots.servers.list());
  const index = servers.slice(0, 9).findIndex((server) => server.id === serverId);
  assert.ok(index >= 0, "The server must have a keyboard shortcut.");
  await page.keyboard.press(`Meta+${index + 1}`);
  await page.waitForFunction(
    async (id) => (await window.pokebots.servers.list()).find((server) => server.active)?.id === id,
    serverId,
    { timeout: 20_000, polling: 100 },
  );
}

function active(page: Page) {
  return page.evaluate(async () => (await window.pokebots.servers.list()).find((server) => server.active)?.id);
}

function saveChannel(page: Page, id: string, channelId: string, channelName: string) {
  return page.evaluate(
    ({ serverId, channel, label }) =>
      window.pokebots.agent.channelCommand(
        {
          type: "save",
          operationId: crypto.randomUUID(),
          channelId: channel,
          draft: { name: label, title: "", instructions: "", members: [], leadAgentId: null },
        },
        serverId,
      ),
    { serverId: id, channel: channelId, label: channelName },
  );
}

function channelButton(page: Page, label: string) {
  return page.getByRole("button", { name: new RegExp(label, "u") }).first();
}

async function openWindow() {
  const focused = native("focused");
  const before = new Set(native("titles").split("\n"));
  const appeared = context.waitForEvent("page", { timeout: 20_000 });
  native("new", en["menu.newWindow"]);
  const page = await appeared;
  await page.waitForURL((url) => url.searchParams.get("window") === "additional");
  await page.waitForLoadState("domcontentloaded");
  assert.equal(native("focused"), focused, "The native New Window command shifted focus.");
  const titles = native("titles")
    .split("\n")
    .filter((title) => !before.has(title));
  assert.equal(titles.length, 1);
  const [title] = titles;
  assert.ok(title && /^Pokebots · Window \d+$/u.test(title));
  return { page, title };
}

async function closeWindow(page: Page, title: string) {
  const closed = page.waitForEvent("close", { timeout: 15_000 });
  native("close", title);
  await closed;
}

try {
  assert.equal(context.pages().filter((page) => page.url().includes("window=additional")).length, 0);
  const seeded = await primary.evaluate(() => window.pokebots.agent.listAgents());
  assert.ok(seeded[0], "Expected an agent in the seeded local profile.");
  const [localAgent, otherAgent] = seeded;
  assert.ok(localAgent && otherAgent, "Expected two agents in the seeded local profile.");
  await agentButton(primary, localAgent.name).click();
  await primary.screenshot({ path: resolve(out, "before.png") });

  ({ page: extra, title: extraTitle } = await openWindow());
  const firstTitle = extraTitle;
  const initialServer = await active(primary);
  assert.equal(await active(extra), initialServer);
  assert.ok(
    (await extra.evaluate(() => window.pokebots.agent.listAgents())).some((agent) => agent.id === localAgent.id),
  );
  steps.push("Native File menu opened a unique full window without changing native window focus.");
  await agentButton(extra, otherAgent.name).click();
  await extra.getByRole("heading", { name: otherAgent.name, exact: true }).waitFor();
  await primary.getByRole("heading", { name: localAgent.name, exact: true }).waitFor();
  await extra.screenshot({ path: resolve(out, "after-local-extra.png") });
  steps.push("Each window kept a different local chat open.");

  const joined = await primary.evaluate((label) => window.pokebots.localServers.create(label), name);
  assert.equal(joined.kind, "remote");
  joinedId = joined.id;
  await select(extra, joined.id);
  assert.equal(await active(primary), initialServer);
  await agentButton(primary, localAgent.name).waitFor();
  await primary.screenshot({ path: resolve(out, "after-primary.png") });

  const channelId = crypto.randomUUID();
  await saveChannel(extra, joined.id, channelId, channelName);
  await channelButton(extra, channelName).waitFor({ timeout: 25_000 });
  await select(primary, joined.id);
  await channelButton(primary, channelName).waitFor({ timeout: 25_000 });
  const changedName = `${channelName} Renamed`;
  await saveChannel(extra, joined.id, channelId, changedName);
  await channelButton(primary, changedName).waitFor({ timeout: 25_000 });
  await channelButton(extra, changedName).waitFor({ timeout: 25_000 });
  await extra.screenshot({ path: resolve(out, "after-joined.png") });
  steps.push("Windows held independent server selections and both rendered the joined server's live channel rename.");

  const appeared = context.waitForEvent("page", { timeout: 15_000 });
  await primary.evaluate((target) => window.pokebots.openChatWindow(target), {
    serverId: "local",
    agentId: localAgent.id,
  });
  popout = await appeared;
  await popout.waitForURL((url) => url.searchParams.get("window") === "chat");
  await closeWindow(extra, extraTitle);
  extra = undefined;
  assert.equal(await active(primary), joined.id);
  assert.ok(!popout.isClosed());
  steps.push("Closing the extra window left the original and its chat popout alive.");

  ({ page: extra, title: extraTitle } = await openWindow());
  assert.notEqual(extraTitle, firstTitle);
  // A chat popout may have focus, so find the original by its native title, independent of focus.
  const originalTitle = "Pokebots";
  native("close", originalTitle);
  primaryClosed = true;
  const closeDeadline = Date.now() + 5_000;
  while (native("titles").split("\n").includes(originalTitle)) {
    assert.ok(Date.now() < closeDeadline, "The original window is still visible in Accessibility.");
    await wait(100);
  }
  await channelButton(extra, changedName).waitFor();
  assert.equal(await active(extra), joined.id);
  assert.ok(!popout.isClosed());
  await extra.screenshot({ path: resolve(out, "after-original-closed.png") });
  steps.push("Closing the original window left the extra window and the chat popout usable.");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  try {
    if (joinedId && !primary.isClosed()) {
      await primary.evaluate(async (id) => {
        await window.pokebots.servers.select("local");
        await window.pokebots.localServers.delete(id);
      }, joinedId);
    }
    if (extra && !extra.isClosed()) await closeWindow(extra, extraTitle);
    if (popout && !popout.isClosed()) await popout.close();
    if (!primaryClosed && !primary.isClosed()) await primary.evaluate(() => window.pokebots.servers.select("local"));
  } finally {
    writeFileSync(resolve(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    await session.close();
  }
}
