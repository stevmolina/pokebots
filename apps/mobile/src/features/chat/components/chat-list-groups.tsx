import { SETTLED_PAGE_SIZE } from "@pokebots/team-client/chat-state";
import { Typography } from "heroui-native";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import type { AgentChat } from "@/features/workspace/model/chats";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { typeScale } from "@/shared/lib/type-scale";

const ACTIVITY_GROUPS = ["needsYou", "working", "doneUnread"] as const;
const MORE_GROUPS = ["recent", "snoozed", "settled"] as const;
type Group = (typeof ACTIVITY_GROUPS)[number] | (typeof MORE_GROUPS)[number];
type PagedGroup = Group | "search";
type HeaderGroup = Group | "moreChats";

const LABELS = {
  needsYou: "common.chatActivity.needsYou",
  working: "common.chatActivity.working",
  doneUnread: "common.chatActivity.done",
  moreChats: "common.chatActivity.moreChats",
  recent: "common.chatActivity.recent",
  snoozed: "common.chatActivity.snoozed",
  settled: "common.chatActivity.settled",
} as const;

export type ChatListItem<T extends AgentChat> =
  | { kind: "header"; key: string; group: HeaderGroup; count: number; expanded?: boolean; onToggle?: () => void }
  | { kind: "chat"; key: string; chat: T }
  | { kind: "page"; key: string; count: number; previous?: boolean; onPress: () => void };

function groupOf(chat: AgentChat): Group {
  if (chat.state === "settled") return "settled";
  if (chat.snoozedUntil !== undefined && chat.phase !== "working" && chat.phase !== "waiting") return "snoozed";
  return chat.state === "quiet" ? "recent" : chat.state;
}

export function useChatListItems<T extends AgentChat>(
  chats: readonly T[],
  search: string,
  searchText: (chat: T) => string,
  mode: "sheet" | "list",
): ChatListItem<T>[] {
  const [moreOpen, setMoreOpen] = useState(false);
  const [expanded, setExpanded] = useState<Partial<Record<PagedGroup, number>>>({});
  const query = search.trim().toLocaleLowerCase();
  const ordered = useMemo(
    () => chats.slice().sort((left, right) => right.changedAt - left.changedAt || left.key.localeCompare(right.key)),
    [chats],
  );
  const items: ChatListItem<T>[] = [];
  const addRows = (rows: readonly T[]) => {
    for (const chat of rows) items.push({ kind: "chat", key: chat.key, chat });
  };
  const page = (group: PagedGroup, rows: readonly T[], pages: number) => {
    // A native sheet owns its ScrollView. Keep one bounded page of each group mounted.
    const size = mode === "sheet" ? 10 : SETTLED_PAGE_SIZE;
    const currentPage = Math.min(pages, Math.max(1, Math.ceil(rows.length / size)));
    const visible = currentPage * size;
    const start = mode === "sheet" ? visible - size : 0;
    if (start > 0) {
      items.push({
        kind: "page",
        key: `previous:${group}`,
        count: size,
        previous: true,
        onPress: () => setExpanded((current) => ({ ...current, [group]: currentPage - 1 })),
      });
    }
    addRows(rows.slice(start, visible));
    if (rows.length > visible) {
      items.push({
        kind: "page",
        key: `page:${group}`,
        count: Math.min(rows.length - visible, size),
        onPress: () => setExpanded((current) => ({ ...current, [group]: currentPage + 1 })),
      });
    }
  };
  if (query) {
    page(
      "search",
      ordered.filter((chat) => searchText(chat).toLocaleLowerCase().includes(query)),
      expanded.search ?? 1,
    );
    return items;
  }
  const groups: Record<Group, T[]> = {
    needsYou: [],
    working: [],
    doneUnread: [],
    recent: [],
    snoozed: [],
    settled: [],
  };
  for (const chat of ordered) groups[groupOf(chat)].push(chat);
  for (const group of ACTIVITY_GROUPS) {
    const rows = groups[group];
    if (rows.length === 0) continue;
    items.push({ kind: "header", key: `header:${group}`, group, count: rows.length });
    if (mode === "sheet") page(group, rows, expanded[group] ?? 1);
    else addRows(rows);
  }
  const moreCount = groups.recent.length + groups.snoozed.length + groups.settled.length;
  if (moreCount === 0) return items;
  items.push({
    kind: "header",
    key: "header:moreChats",
    group: "moreChats",
    count: moreCount,
    expanded: moreOpen,
    onToggle: () => setMoreOpen((open) => !open),
  });
  if (!moreOpen) return items;
  for (const group of MORE_GROUPS) {
    const rows = groups[group];
    if (rows.length === 0) continue;
    const pages = expanded[group] ?? 0;
    items.push({
      kind: "header",
      key: `header:${group}`,
      group,
      count: rows.length,
      expanded: pages > 0,
      onToggle: () => setExpanded((current) => ({ ...current, [group]: current[group] ? 0 : 1 })),
    });
    if (pages > 0) page(group, rows, pages);
  }
  return items;
}

export function ChatListHeader({
  group,
  count,
  expanded,
  onToggle,
}: Pick<Extract<ChatListItem<AgentChat>, { kind: "header" }>, "group" | "count" | "expanded" | "onToggle">) {
  const { t, format } = useText();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const label = t(LABELS[group]);
  const amount = format.number(count);
  if (!onToggle) {
    return (
      <View accessibilityRole="header" className="flex-row items-center gap-2 px-4 pt-3 pb-1">
        <Typography.Paragraph className="font-semibold text-muted" style={typeScale.caption}>
          {label}
        </Typography.Paragraph>
        <Typography.Paragraph className="text-muted" style={typeScale.caption}>
          {amount}
        </Typography.Paragraph>
      </View>
    );
  }
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      className={
        group === "moreChats"
          ? "mt-2 min-h-12 flex-row items-center gap-2 border-t border-grouped-border px-4 py-2"
          : "min-h-12 flex-row items-center gap-2 ps-7 pe-4 py-2"
      }
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      onPress={() => {
        void haptics.selection();
        onToggle();
      }}
    >
      <Typography.Paragraph className="min-w-0 flex-1 font-medium" style={typeScale.body}>
        {label}
      </Typography.Paragraph>
      <Typography.Paragraph className="text-muted" style={typeScale.caption}>
        {amount}
      </Typography.Paragraph>
      <Chevron size={16} color={muted} style={expanded ? undefined : MIRROR_IN_RTL} />
    </Pressable>
  );
}

export function ChatListNextPage({
  count,
  previous,
  onPress,
}: {
  count: number;
  previous?: boolean;
  onPress: () => void;
}) {
  const { t } = useText();
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-12 justify-center self-start px-4"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      onPress={onPress}
    >
      <Typography.Paragraph className="font-medium text-accent-text" style={typeScale.preview}>
        {previous ? t("mobile.browser.previousPage") : t("mobile.agent.list.settled.more", { count })}
      </Typography.Paragraph>
    </Pressable>
  );
}

export function ChatListSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useText();
  const label = t("common.chatActivity.search");
  return (
    <SheetFormField
      label={label}
      hideLabel
      appearance="soft"
      placeholder={label}
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="search"
      value={value}
      onChangeText={onChange}
    />
  );
}
