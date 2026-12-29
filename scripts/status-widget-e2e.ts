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
import { mkdirSync, writeFileSync } from "node:fs";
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
  const fixture = {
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
  } as const;
  return { ...fixture, ...overrides };
}

function flat(props: StatusWidgetProps): string {
  return JSON.stringify(props);
}

const shown = buildStatusWidget(input());
assert.deepEqual(
  shown.rows.map((row) => row.section),
  ["approval", "approval", "running", "unread", "unread"],
);
assert.equal(shown.rows.filter((row) => row.title.startsWith("Ada")).length, 2);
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
assert.equal(flat(shown).includes("second command"), false);
assert.equal(shown.rows[0]?.url.includes("server-alpha"), true);
assert.equal(shown.rows[0]?.url.includes("agent-ada"), true);
assert.equal(shown.rows[0]?.url.includes("thread-approval"), true);
assert.equal(shown.rows[0]?.server, "Alpha");
assert.equal(shown.rows.find((row) => row.section === "running")?.server, "Beta");
assert.equal(flat(shown).includes("Reading"), false);
assert.deepEqual(
  shown.rows.filter((row) => row.section === "unread").map((row) => row.count),
  ["5", "2"],
);
assert.equal(shown.focus, "approval");
assert.equal(shown.focusCount, "2");
assert.equal(shown.focusLabel, "Approval");
assert.equal(shown.approvalLine, "2 Approval");
assert.equal(shown.runningLine, "1 Working");
assert.equal(shown.unreadLine, "7 unread");
assert.equal(shown.inline, "2 Approval · 1 Working · 7 unread");
assert.equal(shown.rows[1]?.url.includes("thread-again"), true);
assert.notEqual(shown.rows[0]?.key, shown.rows[1]?.key);
assert.equal(shown.homeUrl, statusWidgetListUrl(prefix));
assert.equal(shown.approvalUrl, shown.homeUrl);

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
assert.equal(listed.approvalLine, "2 Approval");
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

const channelOnly = buildStatusWidget(
  input({
    unreadAgentIds: [],
    activityByServer: {},
    approvalRequests: {},
    channels: [{ serverId: "server-beta", id: "ops", name: "Ops", unreadCount: 6 }],
  }),
);
assert.equal(channelOnly.unreadLine, "6 unread");
assert.equal(statusWidgetRoute(channelOnly.unreadUrl, true), "/channel/ops?serverId=server-beta");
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
assert.equal(statusWidgetRoute(chat, true), "/chat/agent-ada?serverId=server-alpha");
const opened: Array<{ threadId: string | null; chatOpened: boolean | undefined }> = [];
const stop = setLiveActivityNavigator((target, chatOpened) => {
  opened.push({ threadId: target?.threadId ?? null, chatOpened });
});
assert.equal(opened[0]?.threadId, "thread-ada");
assert.equal(opened[0]?.chatOpened, true);
assert.equal(statusWidgetRoute(statusWidgetListUrl("openbot://widget"), false), null);
assert.equal(opened[1]?.threadId, null);
stop();
resetLiveActivityActions();

const { statusWidgetTarget } = require("../apps/mobile/plugins/status-widget-target.js");
assert.equal(statusWidgetTarget.bundleIdentifier, STATUS_WIDGET_BUNDLE);
assert.equal(statusWidgetTarget.groupIdentifier, STATUS_WIDGET_GROUP);
assert.equal(statusWidgetTarget.widgets[0].name, STATUS_WIDGET_NAME);
assert.deepEqual(statusWidgetTarget.widgets[0].ios.supportedFamilies, [...STATUS_WIDGET_FAMILIES]);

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
