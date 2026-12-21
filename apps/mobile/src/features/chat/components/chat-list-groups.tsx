import {
  CHAT_LIST_SECTIONS,
  type ChatListRow,
  chatListSections,
  chatListText,
  SETTLED_PAGE_SIZE,
} from "@pokebots/team-client/chat-state";
import { Typography } from "heroui-native";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import { useCallback, useMemo, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { Pressable } from "react-native";
import { useCSSVariable } from "uniwind";
import { create } from "zustand";
import { useChatVisits } from "@/features/workspace/model/chat-visits";
import type { AgentChat } from "@/features/workspace/model/chats";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { typeScale } from "@/shared/lib/type-scale";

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

/** The chat with the state of its row: a Done chat that the member has open shows no unread mark. */
function rowChat<T extends AgentChat>(row: ChatListRow<T>): T {
  return row.state === row.chat.state ? row.chat : { ...row.chat, state: row.state };
}

/**
 * The chat list of a bot: the sections Working, Done, Recent and Settled of the shared rule, all open
 * until the member closes one. A long section shows whole. Settled shows `settledPages` pages of
 * `SETTLED_PAGE_SIZE`. A search matches all chats, also the settled chats that do not show yet.
 */
export function useChatListItems<T extends AgentChat>(
  chats: readonly T[],
  search: string,
  searchText: (chat: T) => string,
  settledPages: number,
): ChatListItem<T>[] {
  const visits = useChatVisits((state) => state.visits);
  const closed = useClosedSections((state) => state.closed);
  const sections = useMemo(() => chatListSections(chats, Date.now(), visits), [chats, visits]);
  const query = search.trim().toLocaleLowerCase();
  const items: ChatListItem<T>[] = [];
  if (query) {
    for (const section of CHAT_LIST_SECTIONS) {
      for (const row of sections[section]) {
        if (searchText(row.chat).toLocaleLowerCase().includes(query))
          items.push({ kind: "chat", key: row.chat.key, chat: rowChat(row) });
      }
    }
    return items;
  }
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
    const shown = section === "settled" ? rows.slice(0, settledPages * SETTLED_PAGE_SIZE) : rows;
    for (const row of shown) items.push({ kind: "chat", key: row.chat.key, chat: rowChat(row) });
  }
  return items;
}

/** The space before the end of the content that counts as the end of a scroll view, in points. */
const END_DISTANCE = 240;

/**
 * The pages of the Settled section. `more` adds one: give it to the end-reached callback of a list.
 * `onScroll` adds one when a scroll view comes near the end of its content, once for each content height.
 */
export function useSettledPages(): {
  pages: number;
  more: () => void;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
} {
  const [pages, setPages] = useState(1);
  const endHeight = useRef(-1);
  const more = useCallback(() => setPages((current) => current + 1), []);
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
  return { pages, more, onScroll };
}

/** The label of a section and its toggle: a tap closes or opens the section. */
export function ChatListHeader({
  section,
  count,
  expanded,
  onToggle,
}: Pick<Extract<ChatListItem<AgentChat>, { kind: "header" }>, "section" | "count" | "expanded" | "onToggle">) {
  const { t, format } = useText();
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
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
