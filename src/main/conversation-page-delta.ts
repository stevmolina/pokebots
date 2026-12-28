// The host side of `conversation-page-reuse-v1` and `conversation-page-delta-v1`: which pages one
// connection already has, and what changed since. It keeps hashes, not the text of the chat.

import { createHash } from "node:crypto";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import type { TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";

type JsonObject = { [key: string]: TeamProtocolV2Json };

interface SentPage {
  messages: string[];
  references: Map<string, string>;
}

/** More than the pages that a client holds (`ConversationPageReuse`), so the host forgets last. */
const MAX_SENT_PAGES = 32;

const hash = (value: string) => createHash("sha256").update(value).digest("base64url");

/** The pages that the host sent on one connection. Each page passed the authorization of that member. */
export class SentConversationPages {
  readonly #pages = new Map<string, SentPage>();

  clear(): void {
    this.#pages.clear();
  }

  /** Remembers `page` as the newest one of `tag`. */
  remember(tag: string, page: SentPage): void {
    this.#pages.delete(tag);
    this.#pages.set(tag, page);
    for (const oldest of this.#pages.keys()) {
      if (this.#pages.size <= MAX_SENT_PAGES) break;
      this.#pages.delete(oldest);
    }
  }

  get(tag: string): SentPage | undefined {
    return this.#pages.get(tag);
  }
}

export const pageTagOf = (text: string) => hash(text);

export function sentPage(body: JsonObject): SentPage {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const references = isJsonObject(body.references) ? Object.entries(body.references) : [];
  return {
    messages: messages.map((message) => hash(JSON.stringify(message))),
    references: new Map(references.map(([id, message]) => [id, hash(JSON.stringify(message))])),
  };
}

/** `body` as its changes from `base`, or null when the two pages have no message in common. */
export function pageChanges(body: JsonObject, next: SentPage, base: SentPage): JsonObject | null {
  if (!Array.isArray(body.messages)) return null;
  const known = new Map(base.messages.map((value, index) => [value, index]));
  const messages: TeamProtocolV2Json[] = [];
  let run: [number, number] | null = null;
  let same = false;
  for (const [index, message] of body.messages.entries()) {
    const start = known.get(next.messages[index] ?? "");
    if (start === undefined) {
      messages.push(message);
      run = null;
    } else if (run && run[0] + run[1] === start) run[1] += 1;
    else {
      run = [start, 1];
      messages.push(run);
      same = true;
    }
  }
  if (!same) return null;
  const { references: all } = body;
  if (!isJsonObject(all)) return { ...body, messages };
  const references: JsonObject = {};
  const keptReferences: string[] = [];
  for (const [id, message] of Object.entries(all)) {
    if (base.references.has(id) && base.references.get(id) === next.references.get(id)) keptReferences.push(id);
    else references[id] = message;
  }
  return { ...body, messages, references, keptReferences };
}

function isJsonObject(value: TeamProtocolV2Json | undefined): value is JsonObject {
  return isDynamicRecord(value);
}
