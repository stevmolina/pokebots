// In this worktree's English dev app, open a chat with a pending HTTP MCP card.
// bun scripts/mcp-chat-sign-in-e2e.ts --allow-mutations --name=wisprflow
// The click can open the provider's browser page. Do not approve it during the check.
import assert from "node:assert/strict";
import { translateFor } from "@pokebots/i18n";
import { argument, connectChannelE2e, writeReport } from "./channel-e2e-support";

const name = argument("name");
assert.ok(name, "Pass --name=<MCP server name> for the card in the open chat.");
const english = translateFor("en");
const session = await connectChannelE2e("mcp-chat-sign-in-e2e");
const report = { opened: false, cancelled: false };
try {
  const card = session.page
    .getByRole("button", { name: english("chat.mcpSignIn.signInNamed", { name }), exact: true })
    .last();
  const dialog = session.page.getByRole("dialog", { name: english("mcp.connect.title", { name }), exact: true });
  await card.click();
  await dialog.waitFor({ state: "visible", timeout: 10_000 });
  report.opened = true;
  await dialog.getByRole("button", { name: english("common.cancel"), exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await card.waitFor({ state: "visible" });
  report.cancelled = true;
} finally {
  writeReport("mcp-chat-sign-in-e2e", report);
  await session.close();
}
