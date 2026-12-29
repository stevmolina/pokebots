import { type SetStateAction, useCallback } from "react";
import { create } from "zustand";
import { outboxChatKey } from "./outbox";

/** The chat that owns a draft: an agent chat or a channel, by its id. */
type DraftChat = Parameters<typeof outboxChatKey>[0];

interface Draft {
  serverId: string;
  text: string;
}

/**
 * The unsent composer text of each chat, keyed by `outboxChatKey`, so that a look at another chat
 * does not lose it.
 *
 * It stays in memory only: it is not part of the phone's workspace copy, and a closed app starts
 * with empty composers. Sign-out and server removal delete the drafts they own.
 */
const useComposerDrafts = create<{ owner: string | null; drafts: Readonly<Record<string, Draft>> }>(() => ({
  owner: null,
  drafts: {},
}));
const parked = new Map<string, Readonly<Record<string, Draft>>>();

/** Drafts remain in memory. An account switch parks them, a sign-out drops them. */
export function selectDraftAccount(next: string | null, clearAll = false): void {
  if (clearAll) parked.clear();
  const { owner, drafts } = useComposerDrafts.getState();
  if (!clearAll && owner && next) parked.set(owner, drafts);
  useComposerDrafts.setState({ owner: next, drafts: next ? (parked.get(next) ?? {}) : {} });
  if (next) parked.delete(next);
}

function writeDraft({ serverId }: DraftChat, key: string, value: SetStateAction<string>): void {
  useComposerDrafts.setState(({ drafts }) => {
    const current = drafts[key]?.text ?? "";
    const text = typeof value === "function" ? value(current) : value;
    if (text === current) return {};
    const { [key]: _previous, ...rest } = drafts;
    return { drafts: text ? { ...rest, [key]: { serverId, text } } : rest };
  });
}

/** The draft of one chat, with a setter that takes a value or an update, as `useState` does. */
export function useComposerDraft(chat: DraftChat): [string, (value: SetStateAction<string>) => void] {
  const key = outboxChatKey(chat);
  const account = useComposerDrafts((state) => state.owner);
  const { kind, serverId, id } = chat;
  const draft = useComposerDrafts((state) => state.drafts[key]?.text ?? "");
  const setDraft = useCallback(
    (value: SetStateAction<string>) => {
      if (account === useComposerDrafts.getState().owner) writeDraft({ kind, serverId, id }, key, value);
    },
    [account, key, kind, serverId, id],
  );
  return [draft, setDraft];
}

/** The draft of one chat as it is now, for code that runs after an `await`. */
export function getComposerDraft(chat: DraftChat): string {
  return useComposerDrafts.getState().drafts[outboxChatKey(chat)]?.text ?? "";
}

/** Deletes the drafts of these servers' chats. */
export function deleteServerDrafts(serverIds: ReadonlySet<string>): void {
  useComposerDrafts.setState(({ drafts }) => {
    const kept = Object.entries(drafts).filter(([, draft]) => !serverIds.has(draft.serverId));
    return kept.length === Object.keys(drafts).length ? {} : { drafts: Object.fromEntries(kept) };
  });
}

/** True while a chat has unsent composer text. It is in memory only, so a restart loses it. */
export function hasComposerDrafts(): boolean {
  return Object.keys(useComposerDrafts.getState().drafts).length > 0;
}
