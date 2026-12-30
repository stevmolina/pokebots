import { type SetStateAction, useCallback, useMemo } from "react";
import { create } from "zustand";
import { clearDraftMachines } from "./draft-run-on";
import { clearDraftModels } from "./draft-thread-runtime";
import { clearPendingDictations, deleteServerDictations, usePendingDictations } from "./managed-dictation-recovery";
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
  if (clearAll || owner !== next) {
    clearPendingDictations();
    clearDraftMachines();
    clearDraftModels();
  }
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
  deleteServerDictations(serverIds);
  clearDraftMachines(serverIds);
  clearDraftModels(serverIds);
  useComposerDrafts.setState(({ drafts }) => {
    const kept = Object.entries(drafts).filter(([, draft]) => !serverIds.has(draft.serverId));
    return kept.length === Object.keys(drafts).length ? {} : { drafts: Object.fromEntries(kept) };
  });
}

/** True while a chat has unsent composer text. It is in memory only, so a restart loses it. */
export function hasComposerDrafts(): boolean {
  return (
    usePendingDictations.getState().entries.size > 0 || Object.keys(useComposerDrafts.getState().drafts).length > 0
  );
}

/** A session's unsent text. The key is not an agent chat key, so it cannot replace that draft. */
function taskDraftKey(serverId: string, agentId: string, taskId: string): string {
  return `task\u0000${serverId}\u0000${agentId}\u0000${taskId}`;
}

/**
 * The draft follows the session when the host assigns its id.
 * Sign-out clears these with the other drafts, so the next account cannot read them.
 */
export function useTaskComposerDraft(
  serverId: string,
  agentId: string,
  taskId: string,
): [string, (value: SetStateAction<string>) => void, (hostId: string) => void] {
  const key = taskDraftKey(serverId, agentId, taskId);
  const account = useComposerDrafts((state) => state.owner);
  const draft = useComposerDrafts((state) => (key ? (state.drafts[key]?.text ?? "") : ""));
  const setDraft = useCallback(
    (value: SetStateAction<string>) => {
      if (!key || account !== useComposerDrafts.getState().owner) return;
      writeDraft({ kind: "agent", serverId, id: agentId }, key, value);
    },
    [account, key, serverId, agentId],
  );
  const moveDraft = useCallback(
    (hostId: string) => {
      const destination = taskDraftKey(serverId, agentId, hostId);
      useComposerDrafts.setState((state) => {
        const { [key]: pending, ...others } = state.drafts;
        if (account !== state.owner || !pending || others[destination]) return state;
        return { drafts: { ...others, [destination]: pending } };
      });
    },
    [account, key, serverId, agentId],
  );
  return [draft, setDraft, moveDraft];
}

/** Unsent text of this agent's new sessions, for the session list. */
export function useTaskComposerDrafts(serverId: string, agentId: string): { taskId: string; text: string }[] {
  const drafts = useComposerDrafts((state) => state.drafts);
  return useMemo(() => {
    const prefix = `task\u0000${serverId}\u0000${agentId}\u0000`;
    return Object.entries(drafts).flatMap(([key, draft]) => {
      if (!key.startsWith(prefix) || draft.serverId !== serverId || !draft.text) return [];
      return [{ taskId: key.slice(prefix.length), text: draft.text }];
    });
  }, [drafts, serverId, agentId]);
}
