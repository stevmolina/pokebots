// Checks the iPhone Home Screen and Lock Screen widget snapshot.
//
// The widget shows unread chats, agents at work, and approvals for every joined computer, and each
// row opens that chat. A muted computer, a computer set to Nothing, a silent agent, and a removed
// computer stay out. Previews off keep the counts and drop names, commands, and chat links. Previews
// on still remove secrets and email addresses. The widget link opens the same chat as a Live Activity.
//
// It runs the snapshot and the link parser. It sends nothing and starts no widget.
// Run it with `bun scripts/status-widget-e2e.ts`.
// Writes .openbot-build/status-widget-e2e/report.json.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { redactText } from "@pokebots/logging";
import {
  resetLiveActivityActions,
  setLiveActivityNavigator,
} from "../apps/mobile/src/features/live-activity/model/live-activity-link";
import {
  isStatusWidgetLink,
  readStatusWidgetLink,
  statusWidgetChatUrl,
  statusWidgetListUrl,
  statusWidgetRoute,
} from "../apps/mobile/src/features/status-widget/model/status-widget-link";
import {
  buildStatusWidget,
  emptyStatusWidget,
  type StatusWidgetInput,
  type StatusWidgetProps,
  type StatusWidgetText,
} from "../apps/mobile/src/features/status-widget/model/status-widget-state";
import {
  STATUS_WIDGET_BUNDLE,
  STATUS_WIDGET_FAMILIES,
  STATUS_WIDGET_GROUP,
  STATUS_WIDGET_NAME,
} from "../apps/mobile/src/features/status-widget/model/status-widget-target";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build/status-widget-e2e");
mkdirSync(OUT, { recursive: true });

const text: StatusWidgetText = {
  appName: "Pokebots",
  emptyDetail: "Open Pokebots to see the current state.",
  unread: (count) => `${count} unread`,
  working: "Working",
  approval: "Approval",
};
const prefix = "openbot://widget";
const secret = "api_key=supersecretvalue";
const email = "ada@example.com";

function input(overrides: Partial<StatusWidgetInput> = {}): StatusWidgetInput {
  return {
    servers: [
      { id: "server-alpha", name: "Alpha" },
      { id: "server-beta", name: "Beta" },
    ],
    agents: [
      { id: "agent-ada", serverId: "server-alpha", name: `Ada ${email}` },
      { id: "agent-bo", serverId: "server-alpha", name: "Bo" },
      { id: "agent-cy", serverId: "server-beta", name: "Cy" },
      { id: "agent-quiet", serverId: "server-beta", name: "Quiet", notifications: false },
    ],
    hiddenServerIds: new Set<string>(),
    preview: true,
    unreadAgentIds: ["agent-bo", "agent-cy", "agent-quiet"],
    unreadCounts: { "agent-bo": 2, "agent-cy": 5, "agent-quiet": 9 },
    activityByServer: {
      "server-alpha": {
        "agent-ada": { phase: "working", detail: secret, threadId: "thread-ada" },
        "agent-bo": { phase: "waiting", detail: "should-stay-out" },
      },
      "server-beta": {
        "agent-cy": { phase: "responding", detail: "Reading the file", activity: "Reading" },
        "agent-quiet": { phase: "working", detail: "quiet-work" },
      },
      "server-gone": { "agent-ghost": { phase: "working", detail: "ghost-work" } },
    },
    approvalRequests: {
      "server-alpha": [
        { agentId: "agent-ada", threadId: "thread-approval", command: secret, reason: null },
        { agentId: "agent-ada", threadId: "thread-again", command: "second command", reason: null },
      ],
      "server-gone": [{ agentId: "agent-ghost", command: "ghost-command", reason: null }],
    },
    redact: redactText,
    text,
    urlPrefix: prefix,
    ...overrides,
  };
}

function flat(props: StatusWidgetProps): string {
  return JSON.stringify(props);
}

const shown = buildStatusWidget(input());
assert.deepEqual(
  shown.rows.map((row) => row.section),
  ["approval", "running", "unread", "unread"],
);
assert.equal(shown.rows.filter((row) => row.title.startsWith("Ada")).length, 1);
assert.equal(
  shown.rows.some((row) => row.section === "running" && row.title.startsWith("Ada")),
  false,
);
assert.equal(
  shown.rows.some((row) => row.title === "Quiet"),
  false,
);
assert.equal(flat(shown).includes("ghost-work"), false);
assert.equal(flat(shown).includes("server-gone"), false);
assert.equal(flat(shown).includes("should-stay-out"), false);
assert.equal(flat(shown).includes("quiet-work"), false);
assert.equal(flat(shown).includes(secret), false);
assert.equal(flat(shown).includes(email), false);
assert.equal(shown.rows[0]?.title.includes("[redacted-email]"), true);
assert.equal(shown.rows[0]?.detail.includes("[redacted]"), true);
assert.equal(shown.rows[0]?.url.includes("server-alpha"), true);
assert.equal(shown.rows[0]?.url.includes("agent-ada"), true);
assert.equal(shown.rows[0]?.url.includes("thread-approval"), true);
assert.equal(shown.rows[0]?.server, "Alpha");
assert.equal(shown.rows.find((row) => row.section === "running")?.server, "Beta");
assert.equal(shown.rows.find((row) => row.section === "running")?.detail, "Reading");
assert.deepEqual(
  shown.rows.filter((row) => row.section === "unread").map((row) => row.count),
  ["5", "2"],
);
assert.equal(
  shown.rows.every((row) => row.section !== "unread" || row.detail === ""),
  true,
);
assert.equal(shown.focus, "approval");
assert.equal(shown.focusCount, "1");
assert.equal(shown.focusLabel, "Approval");
assert.equal(shown.approvalLine, "1 Approval");
assert.equal(shown.runningLine, "1 Working");
assert.equal(shown.unreadLine, "7 unread");
assert.equal(shown.inline, "1 Approval · 1 Working · 7 unread");
assert.equal(shown.homeUrl, shown.rows[0]?.url);
assert.equal(shown.approvalUrl, shown.rows[0]?.url);

const hidden = buildStatusWidget(input({ hiddenServerIds: new Set(["server-beta"]) }));
assert.equal(
  hidden.rows.some((row) => row.server === "Beta" || row.title === "Cy"),
  false,
);
assert.equal(
  hidden.rows.every((row) => row.server === ""),
  true,
);
assert.equal(hidden.runningLine, "");
assert.equal(hidden.unreadLine, "2 unread");

const listed = buildStatusWidget(input({ preview: false }));
assert.deepEqual(listed.rows, []);
assert.equal(listed.approvalLine, "1 Approval");
assert.equal(listed.runningLine, "1 Working");
assert.equal(listed.unreadLine, "7 unread");
assert.equal(listed.homeUrl, statusWidgetListUrl(prefix));
assert.equal(listed.focusUrl, listed.homeUrl);
assert.equal(listed.approvalUrl, listed.homeUrl);
assert.equal(listed.runningUrl, listed.homeUrl);
assert.equal(listed.unreadUrl, listed.homeUrl);
assert.equal(flat(listed).includes(secret), false);
assert.equal(flat(listed).includes(email), false);
assert.equal(flat(listed).includes("agent-ada"), false);
assert.equal(flat(listed).includes("server-alpha"), false);
assert.equal(flat(listed).includes("Ada"), false);

const removed = buildStatusWidget(
  input({
    servers: [{ id: "server-alpha", name: "Alpha" }],
    agents: [
      { id: "agent-ada", serverId: "server-alpha", name: "Ada" },
      { id: "agent-cy", serverId: "server-beta", name: "Cy" },
    ],
  }),
);
assert.equal(flat(removed).includes("Cy"), false);
assert.equal(flat(removed).includes("server-beta"), false);
assert.equal(
  removed.rows.some((row) => row.title === "Ada"),
  true,
);

const unreadOnly = buildStatusWidget(
  input({
    approvalRequests: {},
    activityByServer: {},
    unreadAgentIds: ["agent-bo"],
    unreadCounts: { "agent-bo": 4 },
    servers: [{ id: "server-alpha", name: "Alpha" }],
  }),
);
assert.equal(unreadOnly.focus, "unread");
assert.equal(unreadOnly.focusCount, "4");
assert.equal(unreadOnly.focusLabel, "");
assert.equal(unreadOnly.unreadUrl.includes("agent-bo"), true);

const vacant = buildStatusWidget(input({ agents: [], unreadAgentIds: [], activityByServer: {}, approvalRequests: {} }));
const cleared = emptyStatusWidget(text, prefix);
assert.deepEqual(vacant, cleared);
assert.equal(flat(vacant).includes("server-alpha"), false);
assert.equal(flat(vacant).includes("agent-ada"), false);
assert.equal(vacant.rows.length, 0);
assert.equal(vacant.focus, "empty");

assert.equal(isStatusWidgetLink("openbot://widget?list=1"), true);
assert.equal(isStatusWidgetLink("pokebots://widget?server=server-alpha&agent=agent-ada"), true);
assert.equal(isStatusWidgetLink("openbot://live-activity?server=server-alpha&agent=agent-ada"), false);
assert.equal(isStatusWidgetLink("not a url"), false);
assert.equal(readStatusWidgetLink(statusWidgetListUrl(prefix)), null);
const chat = statusWidgetChatUrl("pokebots://widget", "server-alpha", "agent-ada", "thread-ada");
assert.deepEqual(readStatusWidgetLink(chat), {
  agentId: "agent-ada",
  serverId: "server-alpha",
  threadId: "thread-ada",
});
resetLiveActivityActions();
assert.equal(statusWidgetRoute(chat, true), "/chat/agent-ada");
const opened: Array<{ threadId: string | null; chatOpened?: boolean }> = [];
const stop = setLiveActivityNavigator((target, chatOpened) => {
  opened.push({ threadId: target?.threadId ?? null, chatOpened });
});
assert.equal(opened[0]?.threadId, "thread-ada");
assert.equal(opened[0]?.chatOpened, true);
assert.equal(statusWidgetRoute(statusWidgetListUrl("openbot://widget"), false), null);
assert.equal(opened[1]?.threadId, null);
stop();
resetLiveActivityActions();

const plugin = readFileSync(resolve(ROOT, "apps/mobile/plugins/status-widget-target.js"), "utf8");
assert.equal(plugin.includes(STATUS_WIDGET_BUNDLE), true);
assert.equal(plugin.includes(STATUS_WIDGET_GROUP), true);
assert.equal(plugin.includes(STATUS_WIDGET_NAME), true);
for (const family of STATUS_WIDGET_FAMILIES) assert.equal(plugin.includes(family), true);
const config = readFileSync(resolve(ROOT, "apps/mobile/app.config.js"), "utf8");
assert.equal(config.includes(STATUS_WIDGET_BUNDLE), false);

const layout = readFileSync(
  resolve(ROOT, "apps/mobile/src/features/status-widget/status-widget-widgets.ios.tsx"),
  "utf8",
);
const directive = layout.indexOf('"widget"');
assert.equal(directive > 0, true);
assert.equal(layout.slice(0, directive).includes("const secondary"), false);
assert.equal(layout.includes("privacySensitive()"), true);
assert.equal(layout.includes("containerBackground("), true);
assert.equal(layout.includes("AccessoryWidgetBackground"), true);
const lockStart = layout.indexOf('family === "accessoryInline"');
const listsAt = layout.indexOf("const lists");
assert.equal(lockStart > directive && listsAt > lockStart, true);
assert.equal(layout.slice(lockStart, listsAt).includes("item.detail"), false);

const intent = readFileSync(resolve(ROOT, "apps/mobile/src/app/+native-intent.tsx"), "utf8");
assert.equal(intent.includes("isStatusWidgetLink"), true);
assert.equal(intent.includes("statusWidgetRoute"), true);
const workspace = readFileSync(
  resolve(ROOT, "apps/mobile/src/features/workspace/context/mobile-workspace-context.tsx"),
  "utf8",
);
assert.equal(workspace.includes("useStatusWidget("), true);
const session = readFileSync(resolve(ROOT, "apps/mobile/src/features/auth/context/mobile-session-context.tsx"), "utf8");
assert.equal(session.includes("clearStatusWidget()"), true);
const publisher = readFileSync(resolve(ROOT, "apps/mobile/src/features/status-widget/use-status-widget.ts"), "utf8");
assert.equal(publisher.includes("showsInLiveActivity"), true);
assert.equal(publisher.includes("preference.enabled && preference.preview"), true);

writeFileSync(
  resolve(OUT, "report.json"),
  JSON.stringify(
    {
      ok: true,
      rows: shown.rows.length,
      focus: shown.focus,
      previewOffRows: listed.rows.length,
      families: STATUS_WIDGET_FAMILIES.length,
    },
    null,
    2,
  ),
);
