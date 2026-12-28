import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { CHAT_HISTORY_ROUTES } from "@pokebots/contracts/team-protocol/chat-history-v1";
import { CONTEXT_RESET_ROUTES } from "@pokebots/contracts/team-protocol/context-reset-v1";
import { CONVERSATION_PAGE_DELTA_CAPABILITY } from "@pokebots/contracts/team-protocol/conversation-page-delta-v1";
import {
  CONVERSATION_PAGE_REUSE_CAPABILITY,
  isLatestAgentPage,
  isPageTag,
} from "@pokebots/contracts/team-protocol/conversation-page-reuse-v1";
import { MESSAGE_DELETE_ROUTES } from "@pokebots/contracts/team-protocol/message-delete-v1";
import { decodeTeamProtocolV2Json, type TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";

interface HeldPage {
  tag: string;
  text: string;
  expiry: ReturnType<typeof setTimeout>;
}

type JsonObject = { [key: string]: TeamProtocolV2Json };

/** The answer fields of the two page extensions. */
interface PageAnswer {
  pageTag?: unknown;
  samePage?: unknown;
  basePage?: unknown;
}

/** The host remembers more pages than this, so a held page is one that it can compare with. */
const MAX_HELD_PAGES = 12;
const MAX_HELD_CHARACTERS = 2_000_000;
const HELD_PAGE_MS = 5 * 60_000;

// The latest wire pages in memory per live connection, one for each path. Serialize before the adapter
// gives mutable data to callers. A request keeps its own reference, so concurrent replies cannot
// substitute another page.
export class ConversationPageReuse {
  readonly #held = new Map<string, HeldPage>();
  /** The newest request of each path. Only its answer replaces the held page. */
  readonly #newest = new Map<string, symbol>();

  clear(): void {
    for (const page of this.#held.values()) clearTimeout(page.expiry);
    this.#held.clear();
    this.#newest.clear();
  }

  begin(method: string, path: string, capabilities: readonly string[] | undefined) {
    if (
      method === "DELETE" ||
      path === MESSAGE_DELETE_ROUTES.agent ||
      path === CHAT_HISTORY_ROUTES.agentDelete ||
      path === CONTEXT_RESET_ROUTES.clear
    )
      this.clear();
    if (!isLatestAgentPage(method, path) || !capabilities?.includes(CONVERSATION_PAGE_REUSE_CAPABILITY)) return null;
    const held = this.#held.get(path);
    const request = Symbol(path);
    this.#newest.set(path, request);
    const isNewest = () => this.#newest.get(path) === request;
    return {
      /** The fields that this read adds to its request. */
      fields: {
        pageTag: held?.tag ?? "",
        ...(held && capabilities.includes(CONVERSATION_PAGE_DELTA_CAPABILITY) ? { pageDelta: true } : {}),
      },
      restore: (status: number, body: TeamProtocolV2Json, answer: PageAnswer): TeamProtocolV2Json => {
        const { pageTag, samePage, basePage } = answer;
        if (status !== 200) {
          if (isNewest()) this.#forget(path);
          return body;
        }
        if (samePage !== undefined || basePage !== undefined) {
          try {
            if (samePage !== undefined) {
              if (!held || samePage !== held.tag || pageTag !== undefined || basePage !== undefined)
                throw new Error("Invalid conversation page reference.");
              const page = restoreSamePage(held.text, body);
              if (isNewest()) this.#keep(path, held.tag, held.text);
              return page;
            }
            if (!held || basePage !== held.tag || !isPageTag(pageTag))
              throw new Error("Invalid conversation page reference.");
            const page = applyPageChanges(held.text, body);
            if (isNewest()) this.#keep(path, pageTag, pageText(page));
            return page;
          } catch (error) {
            // The next read then asks for the full page.
            if (isNewest()) this.#forget(path);
            throw error;
          }
        }
        if (!isNewest()) return body;
        if (isPageTag(pageTag) && isJsonObject(body) && Array.isArray(body.messages))
          this.#keep(path, pageTag, pageText(body));
        else this.#forget(path);
        return body;
      },
    };
  }

  #keep(path: string, tag: string, text: string): void {
    this.#forget(path);
    const expiry = setTimeout(() => this.#forget(path), HELD_PAGE_MS);
    this.#held.set(path, { tag, text, expiry });
    let characters = 0;
    for (const page of this.#held.values()) characters += page.text.length;
    for (const [oldest, page] of this.#held) {
      if (this.#held.size <= MAX_HELD_PAGES && characters <= MAX_HELD_CHARACTERS) break;
      characters -= page.text.length;
      this.#forget(oldest);
    }
  }

  #forget(path: string): void {
    clearTimeout(this.#held.get(path)?.expiry);
    this.#held.delete(path);
  }
}
export type PageRead = ReturnType<ConversationPageReuse["begin"]>;

/** The read state changes alone, so it is not part of a page or its tag. */
function pageText(body: JsonObject): string {
  const { readState: _readState, ...page } = body;
  return JSON.stringify(page);
}

function restoreSamePage(held: string, body: TeamProtocolV2Json): JsonObject {
  if (!isJsonObject(body) || Object.keys(body).some((key) => key !== "readState"))
    throw new Error("Invalid conversation page reference.");
  return { ...heldPage(held), ...body };
}

/** `conversation-page-delta-v1` describes the entries. */
function applyPageChanges(held: string, body: TeamProtocolV2Json): JsonObject {
  if (!isJsonObject(body) || !Array.isArray(body.messages)) throw new Error("Invalid conversation page changes.");
  const base = heldPage(held);
  const baseMessages = Array.isArray(base.messages) ? base.messages : [];
  const messages = body.messages.flatMap((entry) => {
    if (!Array.isArray(entry)) return [entry];
    const [start, count] = entry;
    if (
      typeof start !== "number" ||
      typeof count !== "number" ||
      !Number.isInteger(start) ||
      !Number.isInteger(count) ||
      start < 0 ||
      count < 1 ||
      start + count > baseMessages.length
    )
      throw new Error("Invalid conversation page changes.");
    return baseMessages.slice(start, start + count);
  });
  const { keptReferences, ...page } = body;
  if (keptReferences === undefined) return { ...page, messages };
  const baseReferences = isJsonObject(base.references) ? base.references : {};
  if (!Array.isArray(keptReferences) || !isJsonObject(page.references))
    throw new Error("Invalid conversation page changes.");
  const references = { ...page.references };
  for (const id of keptReferences) {
    const reference = typeof id === "string" && Object.hasOwn(baseReferences, id) ? baseReferences[id] : undefined;
    if (typeof id !== "string" || reference === undefined) throw new Error("Invalid conversation page changes.");
    references[id] = reference;
  }
  return { ...page, messages, references };
}

function heldPage(text: string): JsonObject {
  const page = decodeTeamProtocolV2Json(JSON.parse(text));
  if (!isJsonObject(page)) throw new Error("Invalid conversation page.");
  return page;
}

function isJsonObject(value: TeamProtocolV2Json | undefined): value is JsonObject {
  return isDynamicRecord(value);
}
