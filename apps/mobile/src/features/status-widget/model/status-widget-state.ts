import { statusWidgetChatUrl, statusWidgetListUrl } from "./status-widget-link";

/** Maximum rows per section on the largest widget. */
const ROW_LIMIT = 3;
const TITLE_LIMIT = 40;

export interface StatusWidgetText {
  appName: string;
  emptyDetail: string;
  unread: (count: number) => string;
  working: string;
  approval: string;
}

export interface StatusWidgetAgent {
  id: string;
  serverId: string;
  name: string;
  /** False when this agent is silent on this phone. Absent means the host still notifies. */
  notifications?: boolean;
  approvalsOnly?: boolean;
}

export interface StatusWidgetServer {
  id: string;
  name: string;
}

interface StatusWidgetActivity {
  phase: "working" | "responding" | "waiting";

  threadId?: string | undefined;
}

interface StatusWidgetApproval {
  agentId: string;
  threadId?: string | null;
}

export interface StatusWidgetInput {
  /** Joined servers the phone still has, including this computer. A removed server is absent. */
  servers: readonly StatusWidgetServer[];
  agents: readonly StatusWidgetAgent[];
  /** Servers the notification settings hide: "Nothing", a mute, or a level synced from the host. */
  hiddenServerIds: ReadonlySet<string>;
  /**
   * Whether the Home Screen may show names. Off when notification previews are off,
   * notifications are off, or the preference has not loaded yet.
   */
  preview: boolean;
  channels?: readonly { serverId: string; id: string; name: string; unreadCount: number }[];
  unreadAgentIds: readonly string[];
  unreadCounts: Readonly<Record<string, number>>;
  activityByServer: Readonly<Record<string, Readonly<Record<string, StatusWidgetActivity>>>>;
  approvalRequests: Readonly<Record<string, readonly StatusWidgetApproval[]>>;
  /** Hides secrets and email addresses before any text is stored for the widget. */
  redact: (text: string) => string;
  text: StatusWidgetText;
  /** `openbot://widget` or the scheme of this build. */
  urlPrefix: string;
}

export interface StatusWidgetRow {
  key: string;
  section: "unread" | "running" | "approval";
  title: string;
  count: string;
  url: string;
  server: string;
}

export interface StatusWidgetProps {
  appName: string;
  emptyDetail: string;
  inline: string;
  homeUrl: string;
  focus: "empty" | "unread" | "running" | "approval";
  focusCount: string;
  focusLabel: string;
  focusUrl: string;
  unreadLine: string;
  unreadUrl: string;
  runningLine: string;
  runningUrl: string;
  approvalLine: string;
  approvalUrl: string;
  rows: StatusWidgetRow[];
}

/** The app writes the snapshot. A build without the widget extension does not. */
export interface StatusWidgetBridge {
  update(props: StatusWidgetProps): void;
  clear(props: StatusWidgetProps): void;
}

interface BuiltItem {
  channelId?: string;
  key: string;
  section: StatusWidgetRow["section"];
  serverId: string;
  serverName: string;
  agentId: string;
  title: string;
  count: number;
  threadId: string | null;
}

/** The widget after sign-out, an expired session, or a removal that leaves nothing to show. */
export function emptyStatusWidget(text: StatusWidgetText, urlPrefix: string): StatusWidgetProps {
  const listUrl = statusWidgetListUrl(urlPrefix);
  return {
    appName: text.appName,
    emptyDetail: text.emptyDetail,
    inline: text.appName,
    homeUrl: listUrl,
    focus: "empty",
    focusCount: "",
    focusLabel: "",
    focusUrl: listUrl,
    unreadLine: "",
    unreadUrl: listUrl,
    runningLine: "",
    runningUrl: listUrl,
    approvalLine: "",
    approvalUrl: listUrl,
    rows: [],
  };
}

/**
 * The glance for every joined server that notifications may show. Message text stays out of the
 * widget. With previews off, only counts and a link to the list remain.
 */
export function buildStatusWidget(input: StatusWidgetInput): StatusWidgetProps {
  const listUrl = statusWidgetListUrl(input.urlPrefix);
  const visible = new Set(
    input.servers.filter((server) => !input.hiddenServerIds.has(server.id)).map((server) => server.id),
  );
  const serverNames = new Map(
    input.servers.map((server) => [server.id, limit(input.redact(server.name), TITLE_LIMIT)]),
  );
  const agents = input.agents.filter((agent) => visible.has(agent.serverId) && agent.notifications !== false);
  const byAgent = new Map(agents.map((agent) => [`${agent.serverId}\n${agent.id}`, agent]));

  const approvals = approvalItems(input, byAgent, serverNames);
  const approvalCount = approvals.reduce((sum, item) => sum + item.count, 0);
  const approvalKeys = new Set(approvals.map((item) => item.key));
  const running = runningItems(input, byAgent, serverNames).filter((item) => !approvalKeys.has(item.key));
  const unread = unreadItems(input, byAgent, serverNames);
  const items = [...approvals, ...running, ...unread];
  if (items.length === 0) return emptyStatusWidget(input.text, input.urlPrefix);

  const severalServers = new Set(items.map((item) => item.serverId)).size > 1;
  const unreadCount = unread.reduce((sum, item) => sum + item.count, 0);
  const shown = [...approvals.slice(0, ROW_LIMIT), ...running.slice(0, ROW_LIMIT), ...unread.slice(0, ROW_LIMIT)];
  const rows = input.preview ? shown.map((item) => row(item, severalServers, input.urlPrefix)) : [];
  const unreadUrl = sectionUrl(input, unread, listUrl);
  const runningUrl = sectionUrl(input, running, listUrl);
  const approvalUrl = sectionUrl(input, approvals, listUrl);
  const unreadLine = unreadCount > 0 ? input.text.unread(unreadCount) : "";
  const runningLine = running.length > 0 ? `${running.length} ${input.text.working}` : "";
  const approvalLine = approvals.length > 0 ? `${approvalCount} ${input.text.approval}` : "";
  const focus = approvals.length > 0 ? "approval" : running.length > 0 ? "running" : "unread";
  const focusCount = String(focus === "approval" ? approvalCount : focus === "running" ? running.length : unreadCount);
  // The circular size shows the number. The unread phrase already contains that number, so it stays on the lines.
  const focusLabel = focus === "approval" ? input.text.approval : focus === "running" ? input.text.working : "";
  const focusUrl = focus === "approval" ? approvalUrl : focus === "running" ? runningUrl : unreadUrl;
  const inline = [approvalLine, runningLine, unreadLine].filter(Boolean).join(" · ");
  return {
    appName: input.text.appName,
    emptyDetail: input.text.emptyDetail,
    inline,
    homeUrl: input.preview ? focusUrl : listUrl,
    focus,
    focusCount,
    focusLabel,
    focusUrl: input.preview ? focusUrl : listUrl,
    unreadLine,
    unreadUrl,
    runningLine,
    runningUrl,
    approvalLine,
    approvalUrl,
    rows,
  };
}

function approvalItems(
  input: StatusWidgetInput,
  byAgent: ReadonlyMap<string, StatusWidgetAgent>,
  serverNames: ReadonlyMap<string, string>,
): BuiltItem[] {
  const items: BuiltItem[] = [];
  const seen = new Map<string, BuiltItem>();
  for (const [serverId, requests] of Object.entries(input.approvalRequests)) {
    const serverName = serverNames.get(serverId);
    if (!serverName) continue;
    for (const approval of requests) {
      const agent = byAgent.get(`${serverId}\n${approval.agentId}`);
      if (!agent) continue;
      const key = `${serverId}\n${agent.id}`;
      const destination = JSON.stringify([key, approval.threadId ?? null]);
      const previous = seen.get(destination);
      if (previous) {
        previous.count += 1;
        continue;
      }
      const item: BuiltItem = {
        key,
        section: "approval",
        serverId,
        serverName,
        agentId: agent.id,
        title: limit(input.redact(agent.name), TITLE_LIMIT),
        count: 1,
        threadId: approval.threadId ?? null,
      };
      seen.set(destination, item);
      items.push(item);
    }
  }
  return items.sort(byTitle);
}

function runningItems(
  input: StatusWidgetInput,
  byAgent: ReadonlyMap<string, StatusWidgetAgent>,
  serverNames: ReadonlyMap<string, string>,
): BuiltItem[] {
  const items: BuiltItem[] = [];
  for (const [serverId, activities] of Object.entries(input.activityByServer)) {
    const serverName = serverNames.get(serverId);
    if (!serverName) continue;
    for (const [agentId, activity] of Object.entries(activities)) {
      if (activity.phase === "waiting") continue;
      const agent = byAgent.get(`${serverId}\n${agentId}`);
      if (!agent || agent.approvalsOnly) continue;
      items.push({
        key: `${serverId}\n${agent.id}`,
        section: "running",
        serverId,
        serverName,
        agentId: agent.id,
        title: limit(input.redact(agent.name), TITLE_LIMIT),
        count: 1,
        threadId: activity.threadId ?? null,
      });
    }
  }
  return items.sort(byTitle);
}

function unreadItems(
  input: StatusWidgetInput,
  byAgent: ReadonlyMap<string, StatusWidgetAgent>,
  serverNames: ReadonlyMap<string, string>,
): BuiltItem[] {
  const unread = new Set(input.unreadAgentIds);
  const items: BuiltItem[] = [];
  for (const agent of byAgent.values()) {
    if (agent.approvalsOnly || !unread.has(agent.id)) continue;
    const serverName = serverNames.get(agent.serverId);
    if (!serverName) continue;
    const count = Math.max(1, input.unreadCounts[agent.id] ?? 1);
    items.push({
      key: `${agent.serverId}\n${agent.id}`,
      section: "unread",
      serverId: agent.serverId,
      serverName,
      agentId: agent.id,
      title: limit(input.redact(agent.name), TITLE_LIMIT),
      count,
      threadId: null,
    });
  }
  for (const channel of input.channels ?? []) {
    const serverName = serverNames.get(channel.serverId);
    if (!serverName || input.hiddenServerIds.has(channel.serverId) || channel.unreadCount <= 0) continue;
    items.push({
      key: `channel:${channel.serverId}:${channel.id}`,
      section: "unread",
      serverId: channel.serverId,
      serverName,
      channelId: channel.id,
      agentId: "",
      title: limit(input.redact(channel.name), TITLE_LIMIT),
      count: channel.unreadCount,
      threadId: null,
    });
  }
  return items.sort((left, right) => right.count - left.count || left.title.localeCompare(right.title));
}

function itemUrl(prefix: string, item: BuiltItem): string {
  if (item.channelId) return `${prefix}?${new URLSearchParams({ server: item.serverId, channel: item.channelId })}`;
  return statusWidgetChatUrl(prefix, item.serverId, item.agentId, item.threadId);
}

function row(item: BuiltItem, severalServers: boolean, prefix: string): StatusWidgetRow {
  return {
    key: JSON.stringify([item.section, item.key, item.threadId]),
    section: item.section,
    title: item.title,
    count: item.section === "unread" || item.count > 1 ? String(item.count) : "",
    url: itemUrl(prefix, item),
    server: severalServers ? item.serverName : "",
  };
}

function sectionUrl(input: StatusWidgetInput, items: readonly BuiltItem[], listUrl: string): string {
  if (!input.preview || items.length !== 1) return listUrl;
  const [item] = items;
  if (!item) return listUrl;
  return itemUrl(input.urlPrefix, item);
}

function byTitle(left: BuiltItem, right: BuiltItem): number {
  return left.title.localeCompare(right.title);
}

function limit(value: string, length: number): string {
  const characters = Array.from(value.replace(/\s+/gu, " ").trim());
  if (characters.length <= length) return characters.join("");
  return `${characters.slice(0, length - 1).join("")}…`;
}
