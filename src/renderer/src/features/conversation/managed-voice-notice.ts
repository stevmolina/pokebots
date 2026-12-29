import {
  type ManagedVoiceChoice as Choice,
  decodeManagedVoiceChoice,
  encodeManagedVoiceChoice,
} from "@pokebots/contracts/managed-voice";
import { createSignal, onCleanup } from "solid-js";

const [memory, setMemory] = createSignal<Record<string, Choice | null>>({});

function storageKey(account: string): string {
  return `pokebots:managed-voice-notice:v1:${account}`;
}

export function managedVoiceChoice(account: string): Choice | undefined {
  const remembered = memory()[account];
  if (remembered !== undefined) return remembered ?? undefined;
  try {
    return decodeManagedVoiceChoice(localStorage.getItem(storageKey(account))) ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveManagedVoiceChoice(account: string, choice: Choice | null): void {
  setMemory((current) => ({ ...current, [account]: choice }));
  try {
    if (choice) localStorage.setItem(storageKey(account), encodeManagedVoiceChoice(choice));
    else localStorage.removeItem(storageKey(account));
  } catch {
    // The preference still applies in this window while storage is blocked.
  }
}

export function createManagedVoiceNotice() {
  const [open, setOpen] = createSignal(false);
  let pending: { account: string; resolve: (value: Choice | null) => void } | undefined;

  function choose(choice: Choice | null) {
    const request = pending;
    if (!request) return;
    pending = undefined;
    if (choice) saveManagedVoiceChoice(request.account, choice);
    setOpen(false);
    request.resolve(choice);
  }

  onCleanup(() => choose(null));
  return {
    open,
    choose,
    ask(account: string): Promise<Choice | null> {
      const current = managedVoiceChoice(account);
      if (current) return Promise.resolve(current);
      if (pending) return Promise.resolve(null);
      return new Promise((resolve) => {
        pending = { account, resolve };
        setOpen(true);
      });
    },
  };
}
