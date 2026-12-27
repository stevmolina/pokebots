// What a message says about a part of the screen that the user picked. It is a quote tag with a
// screen id, so no wire protocol changes: a host that predates it gives the provider the text as a
// block quote, and a newer host also names it as a part of the screen.

import {
  chatTagReferences,
  isScreenQuoteId,
  referenceName,
  screenQuoteId,
  serializeChatTagReference,
} from "./chat-tag-references";
import { QUICK_CHAT_LIMITS } from "./ipc-quick-chat";

export { isScreenQuoteId, screenQuoteId };

export interface ScreenPickContext {
  appName: string;
  windowTitle: string | null;
  pageTitle: string | null;
  pageUrl: string | null;
  selectedText: string | null;
}

export interface ScreenQuote extends ScreenPickContext {
  /** The name of the picture of this part among the attachments of the message. */
  pictureName: string | null;
}

/**
 * The most characters that the screen tags of one message take together. Percent-encoding makes one
 * CJK character nine, so the bound is on the written size. It leaves most of
 * `INPUT_LIMITS.messageText` for the words of the user.
 */
export const SCREEN_CONTEXT_LIMIT = 36_000;

/* The words stay in English: the model reads them, and `parseScreenQuote` reads them back. */
const LABELS = {
  appName: "App: ",
  windowTitle: "Window: ",
  pageTitle: "Page: ",
  pageUrl: "Address: ",
  pictureName: "Picture: ",
} as const;
const SELECTED_LABEL = "Highlighted text:";
/* Each line of the highlighted text has it, so no such line can read as another field. */
const SELECTED_INDENT = "  ";
const UNKNOWN_APP = "Unknown";

/* What a size limit takes first. The highlighted text is the longest, and the app name says most. */
const CUT_ORDER = ["selectedText", "pageUrl", "windowTitle", "pageTitle", "appName"] as const;

/* Controls, line and paragraph separators, direction marks and overrides, the tag characters that hide text
 * from a person but not from a model, and halves of a surrogate pair, which `encodeURIComponent` refuses. */
const UNSAFE_CHARACTERS =
  /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]|[\u{e0000}-\u{e007f}]/gu;

/*
 * A page can write the marker of a tag. A client that expands a message for an older host would then
 * send it as a real tag, such as a mention of an agent.
 */
function withoutTagMarkers(value: string): string {
  return value.replace(/@\[/gu, "@ [");
}

function oneLine(value: string | null, limit: number): string {
  if (!value) return "";
  const clean = withoutTagMarkers(value.replace(UNSAFE_CHARACTERS, " ").replace(/\s+/gu, " ").trim());
  return cut(clean, limit);
}

function textLines(value: string | null, limit: number): string {
  if (!value) return "";
  const lines = value
    .replace(/\r\n?|[\u2028\u2029]/gu, "\n")
    .split("\n")
    .map((line) => line.replace(UNSAFE_CHARACTERS, " ").trimEnd());
  return cut(withoutTagMarkers(lines.join("\n")).replace(/^\n+/u, "").trimEnd(), limit);
}

/** At most `limit` code points, so a surrogate pair stays whole. A cut text ends in an ellipsis. */
function cut(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const characters = Array.from(value);
  if (characters.length <= limit) return value;
  if (limit <= 0) return "";
  return `${characters
    .slice(0, limit - 1)
    .join("")
    .trimEnd()}…`;
}

type Fields = Record<keyof ScreenPickContext | "pictureName", string>;

function quoteBody(fields: Fields): string {
  const lines = [`${LABELS.appName}${fields.appName || UNKNOWN_APP}`];
  for (const key of ["windowTitle", "pageTitle", "pageUrl", "pictureName"] as const)
    if (fields[key]) lines.push(`${LABELS[key]}${fields[key]}`);
  // Last, because it is the only field with more than one line.
  if (fields.selectedText)
    lines.push(SELECTED_LABEL, ...fields.selectedText.split("\n").map((line) => `${SELECTED_INDENT}${line}`));
  return lines.join("\n");
}

function screenTag(fields: Fields, id: string, limit: number): string {
  const write = () => serializeChatTagReference("quote", quoteBody(fields), id);
  let tag = write();
  for (const key of CUT_ORDER) {
    if (tag.length <= limit) break;
    const full = fields[key];
    // The longest start of this field that fits, or none of it.
    let low = 0;
    let high = Array.from(full).length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      fields[key] = cut(full, middle);
      if (write().length <= limit) low = middle;
      else high = middle - 1;
    }
    fields[key] = cut(full, low);
    tag = write();
  }
  return tag;
}

/**
 * The tags to put directly before the text of the user, one for each picked part, with a space after
 * the last. Empty for no parts. `attachmentNames[n]` is the picture of `contexts[n]`.
 */
export function serializeScreenContext(
  contexts: readonly ScreenPickContext[],
  attachmentNames: readonly (string | null | undefined)[] = [],
): string {
  const limit = Math.floor(SCREEN_CONTEXT_LIMIT / Math.max(1, contexts.length));
  return contexts
    .map((context, index) => {
      const fields: Fields = {
        appName: oneLine(context.appName, QUICK_CHAT_LIMITS.appName),
        windowTitle: oneLine(context.windowTitle, QUICK_CHAT_LIMITS.windowTitle),
        pageTitle: oneLine(context.pageTitle, QUICK_CHAT_LIMITS.pageTitle),
        pageUrl: oneLine(context.pageUrl, QUICK_CHAT_LIMITS.pageUrl),
        pictureName: oneLine(attachmentNames[index] ?? null, SCREEN_PICK_NAME_LIMIT),
        selectedText: textLines(context.selectedText, QUICK_CHAT_LIMITS.selectedText),
      };
      return `${screenTag(fields, screenQuoteId(index + 1), limit)} `;
    })
    .join("");
}

/** The fields of the text of a screen quote, or null for a text that this did not write. */
export function parseScreenQuote(name: string): ScreenQuote | null {
  const lines = name.split("\n");
  let index = 0;
  const field = (label: string): string | null => {
    const line = lines[index];
    if (!line?.startsWith(label)) return null;
    index += 1;
    return line.slice(label.length);
  };
  const appName = field(LABELS.appName);
  if (appName === null) return null;
  const windowTitle = field(LABELS.windowTitle);
  const pageTitle = field(LABELS.pageTitle);
  const pageUrl = field(LABELS.pageUrl);
  const pictureName = field(LABELS.pictureName);
  let selectedText: string | null = null;
  if (lines[index] === SELECTED_LABEL) {
    const rest = lines.slice(index + 1);
    if (!rest.every((line) => line.startsWith(SELECTED_INDENT))) return null;
    selectedText = rest.map((line) => line.slice(SELECTED_INDENT.length)).join("\n");
    index = lines.length;
  }
  if (index !== lines.length) return null;
  return { appName, windowTitle, pageTitle, pageUrl, pictureName, selectedText };
}

/** A screen quote in one line, such as `Safari · Example Domain`. Another text stays as it is. */
export function screenQuoteLabel(name: string): string {
  const quote = parseScreenQuote(name);
  if (!quote) return referenceName(name);
  const title = quote.pageTitle ?? quote.windowTitle ?? quote.pageUrl;
  return referenceName(title && title !== quote.appName ? `${quote.appName} · ${title}` : quote.appName);
}

/** The most characters of the highlighted text that a tooltip shows. */
const TOOLTIP_TEXT_LIMIT = 200;

/** What the chip of a screen quote shows: its label, and a tooltip with the address and the text. */
export function screenChip(name: string): { label: string; title: string } {
  const label = screenQuoteLabel(name);
  const quote = parseScreenQuote(name);
  const text = quote?.selectedText ? `“${cut(quote.selectedText, TOOLTIP_TEXT_LIMIT)}”` : null;
  return { label, title: quote ? [label, quote.pageUrl, text].filter(Boolean).join("\n") : name };
}

/** A quote tag as words: a screen quote is its label, another quote is its text. */
export function quoteTagName(reference: { id: string; name: string }): string {
  return isScreenQuoteId(reference.id) ? screenQuoteLabel(reference.name) : reference.name;
}

/** A quote tag in a one-line preview. Marks set a quoted passage apart; a screen label needs none. */
export function quotePreviewText(reference: { id: string; name: string }): string {
  return isScreenQuoteId(reference.id) ? screenQuoteLabel(reference.name) : `“${reference.name}”`;
}

/**
 * The text with each screen tag as its label and each other marker as written. For a preview that
 * cuts the text, where a long screen tag would otherwise leave a part of its marker.
 */
export function labelScreenQuotes(value: string): string {
  let text = "";
  let cursor = 0;
  for (const reference of chatTagReferences(value)) {
    if (reference.kind !== "quote" || !isScreenQuoteId(reference.id)) continue;
    text += `${value.slice(cursor, reference.start)}${screenQuoteLabel(reference.name)}`;
    cursor = reference.end;
  }
  return text + value.slice(cursor);
}

/** The words of the user: the text without the screen tags that Quick Chat put before them. */
export function withoutScreenQuotes(value: string): string {
  let text = "";
  let cursor = 0;
  for (const reference of chatTagReferences(value)) {
    if (reference.kind !== "quote" || !isScreenQuoteId(reference.id)) continue;
    text += value.slice(cursor, reference.start);
    cursor = reference.end;
  }
  return (text + value.slice(cursor)).trim();
}

const SCREEN_PICK_NAME_LIMIT = 80;

/*
 * A host keeps only letters, numbers and `._ -` in the name of a file, so with any other character the
 * text would name a file that the agent does not find. The underscore is for the number below.
 */
const UNSAFE_FILE_CHARACTERS = /[^\p{L}\p{N}. -]+/gu;
const RESERVED_FILE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/iu;

/**
 * The file name of the picture of a pick, at most 80 characters. Each index of a message gives a
 * different name, also for two picks of one page.
 */
export function screenPickFileName(context: ScreenPickContext, index: number): string {
  const part = (value: string | null) =>
    (value ?? "").normalize("NFC").replace(UNSAFE_FILE_CHARACTERS, " ").replace(/\s+/gu, " ").trim();
  const title = part(context.pageTitle) || part(context.windowTitle);
  const app = part(context.appName);
  const joined = [app, title === app ? "" : title].filter(Boolean).join(" - ");
  const suffix = `${index > 0 ? `_${index + 1}` : ""}.png`;
  let stem = "";
  for (const character of joined.replace(/^[\s.-]+/u, "")) {
    if (stem.length + character.length + suffix.length > SCREEN_PICK_NAME_LIMIT) break;
    stem += character;
  }
  stem = stem.replace(/[\s.]+$/u, "") || "screen";
  return `${RESERVED_FILE_NAME.test(stem) ? "_" : ""}${stem.slice(0, SCREEN_PICK_NAME_LIMIT - suffix.length - 1)}${suffix}`;
}
