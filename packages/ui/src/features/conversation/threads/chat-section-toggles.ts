import { createSignal } from "solid-js";
import type { ChatListSection } from "./session-chats";

/**
 * The sections of the chat list that the user closed with their label. All sections are open at the start.
 * The choice is kept in memory for the app session: a tab change or a closed pane does not reset it.
 */
const [closedSections, setClosedSections] = createSignal<ReadonlySet<ChatListSection>>(new Set());

/** The section shows its chats. */
export function chatSectionOpen(section: ChatListSection): boolean {
  return !closedSections().has(section);
}

/** Closes an open section, or opens a closed section. */
export function toggleChatSection(section: ChatListSection): void {
  setClosedSections((closed) => {
    const next = new Set(closed);
    if (!next.delete(section)) next.add(section);
    return next;
  });
}
