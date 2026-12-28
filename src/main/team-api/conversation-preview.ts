// The bounded answer of `conversation-preview-v1`: the newest messages of a chat that fit a number of
// bytes on the wire. `packages/contracts/src/team-protocol/conversation-preview-v1.ts` has the contract.

import { deflateRawSync } from "node:zlib";
import type { ConversationMessage, ConversationPage } from "@pokebots/contracts/ipc";
import { COMPACT_RPC_MIN_COMPRESSED_BYTES } from "@pokebots/contracts/team-protocol/compact-rpc-v1";
import {
  CONVERSATION_PREVIEW_MAX_BYTES,
  CONVERSATION_PREVIEW_MIN_BYTES,
} from "@pokebots/contracts/team-protocol/conversation-preview-v1";
import { HttpError } from "./http-error";

/** Set by the WebRTC host peer when it compresses the answer, so the budget counts the sent bytes. */
export const COMPRESSED_REPLY_HEADER = "X-Pokebots-Compressed-Reply";

/** More messages than this do not fit a screen, so the host reads no more. */
const PREVIEW_MESSAGES = 24;
/** Room for the RPC envelope: the request id, the status and the timing header. */
const ENVELOPE_BYTES = 384;
/** A side field above this size stays out of a preview. The text of the message has the same facts. */
const SIDE_FIELD_BYTES = 512;
/** A quoted original shows one or two lines. */
const QUOTED_TEXT_LENGTH = 280;
/** Text above this many times the budget does not fit after compression, so it is not compressed. */
const COMPRESSION_BOUND = 16;

const SIDE_FIELDS = [
  "subagents",
  "plan",
  "memoryChanges",
  "instructionsChange",
  "skillSuggestion",
  "uiBlock",
  "questionPrompt",
  "imageGeneration",
  "videoGeneration",
] as const satisfies readonly (keyof ConversationMessage)[];

/** The byte budget of a preview request, or null for a request of a full page. */
export function previewBudget(url: URL): number | null {
  const raw = url.searchParams.get("previewBytes");
  if (raw === null) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < CONVERSATION_PREVIEW_MIN_BYTES || value > CONVERSATION_PREVIEW_MAX_BYTES) {
    throw new HttpError(
      400,
      `The preview size must be between ${CONVERSATION_PREVIEW_MIN_BYTES} and ${CONVERSATION_PREVIEW_MAX_BYTES} bytes.`,
    );
  }
  return value;
}

/** `read` gives the newest `limit` messages, also from inside a turn. */
export async function conversationPreview(
  read: (limit: number) => Promise<ConversationPage>,
  budget: number,
  compressed: boolean,
): Promise<ConversationPage> {
  const fits = (page: ConversationPage) => replyFits(page, budget - ENVELOPE_BYTES, compressed);
  let page = await read(PREVIEW_MESSAGES);
  for (;;) {
    const whole = lighterPage(page, page.messages.length);
    if (page.messages.length === 0 || fits(whole)) return whole;
    if (page.messages.length === 1) return cutPage(page, fits);
    // The largest count that fits. A page with fewer messages is smaller, so halving finds it.
    let low = 1;
    let high = page.messages.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fits(lighterPage(page, middle))) low = middle;
      else high = middle - 1;
    }
    // Read again with this count: the older cursor and the quoted originals then belong to it. A
    // message that arrives between the reads can make the page too large, and the loop cuts again.
    page = await read(low);
  }
}

/** The newest `count` messages of `page`, without the large side fields. */
function lighterPage(page: ConversationPage, count: number): ConversationPage {
  const trimmed: string[] = [];
  const messages = page.messages.slice(-count).map((source) => {
    // The Team API sends no trace, so it does not count.
    const { trace: _trace, ...message } = source;
    const lighter = withoutLargeFields(message, SIDE_FIELD_BYTES);
    if (lighter !== message) trimmed.push(message.id);
    return lighter;
  });
  const shown = new Set(messages.map((message) => message.id));
  const known = new Map(page.messages.map((message) => [message.id, message]));
  const references: Record<string, ConversationMessage> = {};
  for (const { replyToMessageId: id } of messages) {
    if (!id || shown.has(id)) continue;
    const original = page.references[id] ?? known.get(id);
    if (!original) continue;
    const quoted = withoutLargeFields(original, SIDE_FIELD_BYTES);
    const text = quotedText(quoted.text);
    references[id] = text === quoted.text ? quoted : { ...quoted, text };
    if (references[id] !== original) trimmed.push(id);
  }
  return { ...page, messages, references, preview: { partial: null, trimmed: [...new Set(trimmed)] } };
}

function withoutLargeFields(message: ConversationMessage, limit: number): ConversationMessage {
  const large = SIDE_FIELDS.filter(
    (field) => message[field] !== undefined && Buffer.byteLength(JSON.stringify(message[field])) > limit,
  );
  if (large.length === 0) return message;
  const lighter = { ...message };
  for (const field of large) delete lighter[field];
  return lighter;
}

function quotedText(text: string): string {
  return text.length <= QUOTED_TEXT_LENGTH ? text : text.slice(0, characterStart(text, QUOTED_TEXT_LENGTH));
}

/** The one message of `page` with the end of its text, and without fields that take the room of the text. */
function cutPage(page: ConversationPage, fits: (page: ConversationPage) => boolean): ConversationPage {
  const lighter = lighterPage(page, 1);
  const message = lighter.messages[0];
  if (!message) return lighter;
  // Without its files and quoted original, one message has only fields of a bounded size.
  const bare: ConversationPage = {
    ...lighter,
    messages: [{ ...withoutLargeFields(message, 0), attachments: undefined, exchange: undefined }],
    references: {},
    preview: {
      partial: null,
      trimmed: [message.id, ...(message.replyToMessageId ? [message.replyToMessageId] : [])],
    },
  };
  const cut = (base: ConversationPage, keep: number): ConversationPage => ({
    ...base,
    messages: base.messages.map((item) => ({ ...item, text: textEnd(message.text, keep) })),
    preview: {
      partial: { messageId: message.id, textLength: message.text.length },
      trimmed: base.preview?.trimmed ?? [],
    },
  });
  for (const base of [lighter, bare]) {
    if (base === bare && fits(bare)) return bare;
    // The side fields must leave room for text.
    let keep = fits(cut(base, MIN_KEPT_TEXT)) ? MIN_KEPT_TEXT : 0;
    if (!keep) continue;
    let tooLong = message.text.length;
    while (tooLong - keep > Math.max(64, keep / 16)) {
      const middle = Math.floor((keep + tooLong) / 2);
      if (fits(cut(base, middle))) keep = middle;
      else tooLong = middle;
    }
    return cut(base, keep);
  }
  return cut(bare, 0);
}

const MIN_KEPT_TEXT = 256;

/** About the last `keep` code units of `text`, from the start of a line, a word or a character. */
function textEnd(text: string, keep: number): string {
  if (keep >= text.length) return text;
  if (keep <= 0) return "";
  const earliest = text.length - keep;
  const head = text.slice(earliest, earliest + Math.floor(keep / 4));
  const line = head.indexOf("\n");
  const space = head.search(/\s/u);
  const start = line >= 0 ? earliest + line + 1 : space >= 0 ? earliest + space + 1 : characterStart(text, earliest);
  const fence = openFence(text.slice(0, start));
  return `${fence ? `${fence}\n` : ""}${text.slice(start)}`;
}

const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The start of the first shown character (with its marks) at or after `index`. */
function characterStart(text: string, index: number): number {
  const from = Math.max(0, index - 64);
  const segment = characters.segment(text.slice(from, index + 64)).containing(index - from);
  if (!segment || from + segment.index === index) return index;
  return from + segment.index + segment.segment.length;
}

/** The opening line of a code block that `text` leaves open, so the rest of the block still shows as code. */
function openFence(text: string): string | null {
  let open: { mark: string; line: string } | null = null;
  for (const match of text.matchAll(/^ {0,3}(`{3,}|~{3,})([^\n]*)$/gmu)) {
    const mark = match[1] ?? "";
    const rest = (match[2] ?? "").trim();
    if (!open) open = { mark, line: `${mark}${rest.slice(0, 40)}` };
    else if (!rest && mark.startsWith(open.mark)) open = null;
  }
  return open?.line ?? null;
}

function replyFits(page: ConversationPage, budget: number, compressed: boolean): boolean {
  const text = JSON.stringify(page);
  const bytes = Buffer.byteLength(text);
  if (!compressed || text.length < COMPACT_RPC_MIN_COMPRESSED_BYTES) return bytes <= budget;
  if (bytes > budget * COMPRESSION_BOUND) return false;
  // The answer goes as base64url of DEFLATE at the level of the host peer.
  return Math.ceil((deflateRawSync(text, { level: 3 }).byteLength * 4) / 3) <= budget;
}
