// When a client asks for a small preview of a chat, and when it shows one (`conversation-preview-v1`).

import {
  CONVERSATION_PREVIEW_CAPABILITY,
  CONVERSATION_PREVIEW_MAX_BYTES,
} from "@pokebots/contracts/team-protocol/conversation-preview-v1";
import { canInflateResponses } from "./compact-rpc";

/**
 * A preview shows no sooner than this after its request. On a fast link the full page arrives first,
 * so the chat has no second step. One round trip of a slow link takes longer than this.
 */
const PREVIEW_SETTLE_MS = 150;

/**
 * The bytes that a client asks for. 4 KiB compressed is more than a screen of text, and takes half the
 * time of 8 KiB on a slow link. A client that cannot inflate gets the same text only with the maximum.
 */
export function previewBytes(inflates = canInflateResponses()): number {
  return inflates ? CONVERSATION_PREVIEW_MAX_BYTES / 2 : CONVERSATION_PREVIEW_MAX_BYTES;
}

export function hostGivesPreviews(capabilities: readonly string[] | undefined): boolean {
  return capabilities?.includes(CONVERSATION_PREVIEW_CAPABILITY) ?? false;
}

/** The answer of `read`, not before a fast link had the time to bring the full page. Never rejects. */
export async function settledPreview<T>(read: () => Promise<T | null>): Promise<T | null> {
  const startedAt = performance.now();
  try {
    const page = await read();
    const wait = PREVIEW_SETTLE_MS - (performance.now() - startedAt);
    if (page && wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    return page;
  } catch {
    // The full read tells the person what went wrong.
    return null;
  }
}
