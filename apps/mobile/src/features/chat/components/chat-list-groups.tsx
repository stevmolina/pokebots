import {
  CHAT_LIST_SECTIONS,
  type ChatListRow,
  chatListSections,
  chatListText,
  newestChatActivityFirst,
  SETTLED_PAGE_SIZE,
} from "@pokebots/team-client/chat-state";
import { Typography } from "heroui-native";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { Pressable } from "react-native";
import { useCSSVariable } from "uniwind";
import { create } from "zustand";
import { useChatVisits, visitClock } from "@/features/workspace/model/chat-visits";
import type { AgentChat } from "@/features/workspace/model/chats";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { typeScale } from "@/shared/lib/type-scale";
import { useMinuteClock } from "@/shared/lib/use-minute-clock";

type Section = (typeof CHAT_LIST_SECTIONS)[number];

/** The sections that the member closed. In memory: the choice stays until the app quits, on every chat list. */
const useClosedSections = create<{ closed: ReadonlySet<Section> }>(() => ({ closed: new Set() }));

function toggleSection(section: Section): void {
  const closed = new Set(useClosedSections.getState().closed);
  if (!closed.delete(section)) closed.add(section);
  useClosedSections.setState({ closed });
}

export type ChatListItem<T extends AgentChat> =
  | { kind: "header"; key: string; section: Section; count: number; expanded: boolean; onToggle: () => void }
  | { kind: "chat"; key: string; chat: T };

/** The chat with the state and the group of its row: a chat that the member read shows no unread mark. */
function rowChat<T extends AgentChat>({ chat, state }: ChatListRow<T>, section: Section): T {
  const place =
    section === "settled" ? "settled" : section === "done" ? "doneUnread" : state === "needsYou" ? state : "working";
  return state === chat.state && place === chat.place ? chat : { ...chat, state, place };
}

/**
 * The pages of the long parts of a chat list: Settled and the search results show `pages` pages
 * of `SETTLED_PAGE_SIZE` rows. `more` adds a page while the list has rows that do not show: give it to the
 * end-reached callback of a list. `onScroll` calls it when a scroll view comes near the end of its content,
 * once for each content height.
 */
export interface ChatListPages {
  pages: number;
  more: () => void;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Set by the list: true while a paged part has rows that do not show. */
  hasMore: { current: boolean };
}

/** The space before the end of the content that counts as the end of a scroll view, in points. */
const END_DISTANCE = 240;

export function useChatListPages(): ChatListPages {
  const [pages, setPages] = useState(1);
  const hasMore = useRef(false);
  const endHeight = useRef(-1);
  const more = useCallback(() => {
    if (hasMore.current) setPages((current) => current + 1);
  }, []);
  const onScroll = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
      if (contentOffset.y + layoutMeasurement.height < contentSize.height - END_DISTANCE) return;
      if (contentSize.height === endHeight.current) return;
      endHeight.current = contentSize.height;
      more();
    },
    [more],
  );
  return useMemo(() => ({ pages, more, onScroll, hasMore }), [pages, more, onScroll]);
}

/**
 * The chat list of a bot: the sections Working, Done and Settled of the shared rule, all open until the
 * member closes one. Working and Done show whole. Settled shows the pages of `pages`.
 * A search matches all chats, also the chats that do not show yet, and shows its results in pages too.
 * Give the chats without the visits (`useAgentChats(agents, false)`): this list gives the visits to the rule.
 */
export function useChatListItems<T extends AgentChat>(
  chats: readonly T[],
  search: string,
  searchText: (chat: T) => string,
  pages: ChatListPages,
  chronological = false,
): ChatListItem<T>[] {
  const visits = useChatVisits((state) => state.visits);
  const closed = useClosedSections((state) => state.closed);
  const now = visitClock(visits, useMinuteClock());
  const sections = useMemo(() => chatListSections(chats, Math.max(now, Date.now()), visits), [chats, visits, now]);
  const query = search.trim().toLocaleLowerCase();
  const limit = pages.pages * SETTLED_PAGE_SIZE;
  const items: ChatListItem<T>[] = [];
  let hasMore = false;
  if (query || chronological) {
    const found = CHAT_LIST_SECTIONS.flatMap((section) => sections[section].map((row) => rowChat(row, section)))
      .filter((chat) => !query || searchText(chat).toLocaleLowerCase().includes(query))
      .sort(newestChatActivityFirst);
    for (const chat of found.slice(0, limit)) items.push({ kind: "chat", key: chat.key, chat });
    hasMore = found.length > limit;
  } else {
    for (const section of CHAT_LIST_SECTIONS) {
      const rows = sections[section];
      if (rows.length === 0) continue;
      const expanded = !closed.has(section);
      items.push({
        kind: "header",
        key: `header:${section}`,
        section,
        count: rows.length,
        expanded,
        onToggle: () => toggleSection(section),
      });
      if (!expanded) continue;
      const shown = section === "settled" ? rows.slice(0, limit) : rows;
      if (shown.length < rows.length) hasMore = true;
      for (const row of shown) items.push({ kind: "chat", key: row.chat.key, chat: rowChat(row, section) });
    }
  }
  const { hasMore: more } = pages;
  useEffect(() => {
    more.current = hasMore;
  }, [more, hasMore]);
  return items;
}

/** The label of a section and its toggle: a tap closes or opens the section. */
export function ChatListHeader({
  section,
  count,
  expanded,
  onToggle,
}: Pick<Extract<ChatListItem<AgentChat>, { kind: "header" }>, "section" | "count" | "expanded" | "onToggle">) {
  const { t, format } = useText();
  const muted = String(useCSSVariable("--pokebots-text-grouped-secondary"));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      className="min-h-11 flex-row items-center gap-2 px-4 pt-3 pb-1"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      onPress={() => {
        void haptics.selection();
        onToggle();
      }}
    >
      <Typography.Paragraph className="font-semibold text-muted" style={typeScale.caption}>
        {t(chatListText[section])}
      </Typography.Paragraph>
      <Typography.Paragraph className="text-muted" style={typeScale.caption}>
        {format.number(count)}
      </Typography.Paragraph>
      {expanded ? null : <ChevronRight size={14} color={muted} style={MIRROR_IN_RTL} />}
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
