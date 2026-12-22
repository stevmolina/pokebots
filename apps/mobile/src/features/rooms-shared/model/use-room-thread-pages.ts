import type { ChannelPage } from "@pokebots/contracts/ipc";
import { useEffect, useRef } from "react";

/** The main chat reads older pages until it has this many messages: a page can hold thread replies only. */
const MAIN_CHAT_MIN = 20;
/** A chat reads at most this many older pages by itself, then the reader asks for more. */
const AUTO_PAGES = 20;

/**
 * Reads older pages of a shared room by itself, when the loaded page holds too few messages for the
 * chat on the screen: a thread without its first message, or a main chat whose page is mostly replies
 * of threads.
 */
export function useRoomThreadPages(
  room: ChannelPage | undefined,
  shown: ChannelPage | undefined,
  threadRootId: string | null,
  online: boolean,
  load: () => void,
) {
  const pages = useRef<{ cursor: number | null; count: number }>({ cursor: null, count: 0 });
  const cursor = room?.olderCursor ?? null;
  const missing =
    room !== undefined &&
    shown !== undefined &&
    (threadRootId === null
      ? shown !== room && shown.messages.length < MAIN_CHAT_MIN
      : !shown.messages.some((entry) => entry.id === threadRootId));
  useEffect(() => {
    if (!online || !missing || cursor === null || pages.current.cursor === cursor) return;
    if (pages.current.count >= AUTO_PAGES) return;
    pages.current = { cursor, count: pages.current.count + 1 };
    load();
  }, [online, missing, cursor, load]);
}
