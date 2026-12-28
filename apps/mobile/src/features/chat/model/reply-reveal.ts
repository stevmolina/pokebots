import type { Token, Tokens } from "marked";
import type { ChatMessage } from "./chat-messages";

export function isStreamingReply(message: ChatMessage): boolean {
  return message.kind === "message" && message.author === "agent" && message.streaming;
}

export function replyWordDelay(word: string): number {
  if (/[.!?…]["'”’)]*\s*$/u.test(word)) return 180;
  if (/[,;:]["'”’)]*\s*$/u.test(word)) return 100;
  return Math.min(80, 40 + word.trim().length * 3);
}

/** Haptic playback time before the remaining words of a complete reply become one knock. */
export const REPLY_FLUSH_AFTER_MS = 1000;
/** A remaining tail shorter than this plays to its end. */
const REPLY_FLUSH_TAIL_MS = 500;

/** The remaining words of a complete reply become one knock unless only a short tail remains. */
export function replyFlushes(words: readonly string[], from: number): boolean {
  let remaining = REPLY_FLUSH_TAIL_MS;
  for (const word of words.slice(from)) {
    remaining -= replyWordDelay(word);
    if (remaining < 0) return true;
  }
  return false;
}

export function replyWordFeedback(word: string, index: number): "selection" | "soft" | "light" {
  if (/[.!?…]["'”’)]*\s*$/u.test(word)) return "light";
  return index % 4 === 0 || word.trim().length > 8 ? "soft" : "selection";
}

function isList(token: Token): token is Tokens.List {
  return token.type === "list";
}
function isTable(token: Token): token is Tokens.Table {
  return token.type === "table";
}
/** Tokens that count as one word. */
function isWholeWord(token: Token): boolean {
  return (
    token.type === "agentMention" ||
    token.type === "skillMention" ||
    token.type === "tabMention" ||
    token.type === "code" ||
    token.type === "inlineMath" ||
    token.type === "blockMath"
  );
}
function hasChildren(token: Token): token is Token & { tokens: Token[] } {
  return "tokens" in token && Array.isArray(token.tokens);
}

/** Reads the words in order. */
function collectWords(entries: Token[], words: string[]): void {
  for (const token of entries) {
    if (isList(token)) {
      for (const item of token.items) collectWords(item.tokens, words);
    } else if (isTable(token)) {
      for (const cell of token.header) collectWords(cell.tokens, words);
      for (const row of token.rows) {
        for (const cell of row) collectWords(cell.tokens, words);
      }
    } else if (isWholeWord(token)) {
      words.push(token.type === "code" ? token.text : token.raw);
    } else if (hasChildren(token)) {
      collectWords(token.tokens, words);
    } else if (token.type !== "space" && token.type !== "def" && token.type !== "br" && token.type !== "hr") {
      const text = "text" in token && typeof token.text === "string" ? token.text : token.raw;
      for (const part of text.matchAll(/\S+\s*/gu)) words.push(part[0]);
    }
  }
}

const blockWords = new WeakMap<Token, readonly string[]>();

/**
 * The reveal words of a block at the top level of a reply. A streamed chunk parses only the last
 * blocks again, and the blocks before them keep their tokens, so their words are read once.
 */
function wordsOfBlock(token: Token): readonly string[] {
  let words = blockWords.get(token);
  if (!words) {
    const collected: string[] = [];
    collectWords([token], collected);
    words = collected;
    blockWords.set(token, words);
  }
  return words;
}

/** The words of a parsed reply, which the reply haptics play in order. */
export function createReplyReveal(tokens: Token[]) {
  const words: string[] = [];
  for (const token of tokens) for (const word of wordsOfBlock(token)) words.push(word);
  return { words };
}

const finishedReveals = new WeakMap<Token[], ReturnType<typeof createReplyReveal>>();

/**
 * The reveal of a parse that does not change. The parse of a finished reply is shared across mounts,
 * so its reveal is too: a row that scrolls into view again does not collect its words again.
 */
export function finishedReplyReveal(tokens: Token[]): ReturnType<typeof createReplyReveal> {
  let reveal = finishedReveals.get(tokens);
  if (!reveal) {
    reveal = createReplyReveal(tokens);
    finishedReveals.set(tokens, reveal);
  }
  return reveal;
}
