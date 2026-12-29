import {
  type ChatTagReference,
  chatTagReferences,
  serializeChatTagReference,
} from "@pokebots/contracts/chat-tag-references";
import { quoteTagName } from "@pokebots/contracts/screen-context";

export function mentionDraft(source: string) {
  let cursor = 0;
  let text = "";
  const mentions = [];
  for (const reference of chatTagReferences(source)) {
    text += source.slice(cursor, reference.start);
    const start = text.length;
    // A quote keeps its marker through an edit, as a mention does. The phone cannot jump to its source.
    // A skill or an app reads as its name after @, as the desktop chip does; its marker goes to the host.
    // A browser tab or a thread of the agent reads as its name, as the desktop chip does.
    text += mentionText(reference);
    mentions.push({ start, end: text.length, reference, wire: source.slice(reference.start, reference.end) });
    cursor = reference.end;
  }
  return { text: text + source.slice(cursor), mentions };
}

function mentionText(reference: ChatTagReference): string {
  if (reference.kind === "quote") return `“${quoteTagName(reference)}”`;
  return reference.kind === "tab" || reference.kind === "thread" ? reference.name : `@${reference.name}`;
}

// Preserve identities outside the edit. Editing a mention itself turns it into plain text.
export function editMentionDraft(source: string, next: string): string {
  const previous = mentionDraft(source);
  let start = 0;
  while (start < previous.text.length && start < next.length && previous.text[start] === next[start]) start++;
  let end = previous.text.length;
  let nextEnd = next.length;
  while (end > start && nextEnd > start && previous.text[end - 1] === next[nextEnd - 1]) {
    end--;
    nextEnd--;
  }
  let result = next;
  for (const mention of [...previous.mentions].reverse()) {
    if (mention.end <= start || mention.start >= end) {
      const shift = mention.start >= end ? nextEnd - end : 0;
      result = result.slice(0, mention.start + shift) + mention.wire + result.slice(mention.end + shift);
    }
  }
  return result;
}

export function mentionQuery(source: string, cursor: number) {
  if (cursor < 0) return null;
  const draft = mentionDraft(source);
  const match = /(?:^|\s)@([^@\n]*)$/u.exec(draft.text.slice(0, cursor));
  const query = match?.[1];
  if (query === undefined) return null;
  const start = cursor - query.length - 1;
  if (draft.mentions.some((mention) => start >= mention.start && start < mention.end)) return null;
  return { start, end: cursor, query: query.toLocaleLowerCase() };
}

/**
 * Writes an agent mention, or a skill, app, browser tab or thread reference as the desktop chip sends
 * it, over the typed `@query`.
 */
export function insertMention(
  source: string,
  range: { start: number; end: number },
  agent: { id: string; name: string },
  kind: "agent" | "skill" | "mcp" | "tab" | "thread" = "agent",
) {
  const wireOffset = (position: number) => {
    let offset = position;
    for (const mention of mentionDraft(source).mentions) {
      if (mention.end <= position) offset += mention.wire.length - (mention.end - mention.start);
    }
    return offset;
  };
  const before = source.slice(0, wireOffset(range.start));
  const after = source.slice(wireOffset(range.end));
  return `${before}${serializeChatTagReference(kind, agent.name, agent.id)} ${after}`;
}

/** Writes `@name` as plain text over the typed `@query`, for a name that has no agent on this server. */
export function insertPlainMention(source: string, range: { start: number; end: number }, name: string) {
  const wireOffset = (position: number) => {
    let offset = position;
    for (const mention of mentionDraft(source).mentions) {
      if (mention.end <= position) offset += mention.wire.length - (mention.end - mention.start);
    }
    return offset;
  };
  return `${source.slice(0, wireOffset(range.start))}@${name} ${source.slice(wireOffset(range.end))}`;
}

interface MentionMatcher {
  expression: RegExp;
  /** The place in the agent list of each lower-case name. */
  indexByName: ReadonlyMap<string, number>;
  /** Every name in the list, including one shared by two agents. */
  names: readonly string[];
}

interface MentionSource {
  name: string;
  id?: string;
  identity?: string;
}

/** One matcher for each agent list: the text of every message token reads the same list. */
const mentionMatchers = new WeakMap<readonly MentionSource[], MentionMatcher | null>();

function mentionIdentity(agent: MentionSource, index: number): string {
  if (typeof agent.identity === "string" && agent.identity.length > 0) return agent.identity;
  if (typeof agent.id === "string" && agent.id.length > 0) return agent.id;
  return `#${index}`;
}

function mentionMatcher(agents: readonly MentionSource[]): MentionMatcher | null {
  const cached = mentionMatchers.get(agents);
  if (cached !== undefined) return cached;
  const byName = new Map<string, { name: string; index: number; identity: string }[]>();
  const knownNames: string[] = [];
  agents.forEach((agent, index) => {
    if (!agent.name) return;
    knownNames.push(agent.name);
    const key = agent.name.toLocaleLowerCase();
    const row = { name: agent.name, index, identity: mentionIdentity(agent, index) };
    const group = byName.get(key);
    if (group) group.push(row);
    else byName.set(key, [row]);
  });
  // A name is drawn only when every row with it is the same agent. Two agents
  // with one name match neither, so the last one in the list does not win.
  // Rows that share `identity` are one agent seen under an older id.
  const chosen: { name: string; index: number }[] = [];
  for (const group of byName.values()) {
    const first = group[0];
    if (!first || !group.every((row) => row.identity === first.identity)) continue;
    const earliest = group.reduce((best, row) => (row.index < best.index ? row : best), first);
    chosen.push({ name: earliest.name, index: earliest.index });
  }
  let matcher: MentionMatcher | null = null;
  if (chosen.length) {
    const ordered = [...chosen].sort((left, right) => right.name.length - left.name.length || left.index - right.index);
    const indexByName = new Map(ordered.map((agent) => [agent.name.toLocaleLowerCase(), agent.index]));
    const pattern = ordered.map((agent) => agent.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    matcher = {
      expression: new RegExp(`@(${pattern})(?=$|[\\s.,!?;:()\\[\\]{}])`, "giu"),
      indexByName,
      names: knownNames,
    };
  }
  mentionMatchers.set(agents, matcher);
  return matcher;
}

const MENTION_BOUNDARY = /[\s.,!?;:()[\]{}]/u;

/** A shorter name must not take the start of a longer one, even when that longer name is shared. */
function longerNameFollows(body: string, nameAt: number, matched: string, names: readonly string[]): boolean {
  const rest = body.slice(nameAt);
  const matchedKey = matched.toLocaleLowerCase();
  for (const name of names) {
    if (name.length <= matched.length) continue;
    const key = name.toLocaleLowerCase();
    if (!key.startsWith(matchedKey) || rest.length < name.length) continue;
    if (rest.slice(0, name.length).toLocaleLowerCase() !== key) continue;
    const next = rest.charAt(name.length);
    if (next.length === 0 || MENTION_BOUNDARY.test(next)) return true;
  }
  return false;
}

/** Display-only matching for prose from providers and older messages. Never changes stored text.
 *  A name shared by two agents matches neither. Rows with one `identity` are a single agent.
 *  `@Sam Lee` stays plain when `Sam Lee` is shared, even if a shorter `Sam` is one agent.
 */
export function plainMentionParts<T extends MentionSource & { id: string }>(body: string, agents: readonly T[]) {
  const matcher = mentionMatcher(agents);
  const parts: Array<{ text: string; agent: T | undefined }> = [];
  if (!matcher) return [{ text: body, agent: undefined }];
  let cursor = 0;
  // `matchAll` reads a copy of the expression, so the shared expression keeps no state.
  for (const match of body.matchAll(matcher.expression)) {
    if (match.index > 0 && /[\p{L}\p{N}_@]/u.test(body.charAt(match.index - 1))) continue;
    const written = match[1] ?? "";
    if (longerNameFollows(body, match.index + 1, written, matcher.names)) continue;
    if (match.index > cursor) parts.push({ text: body.slice(cursor, match.index), agent: undefined });
    const index = matcher.indexByName.get((match[1] ?? "").toLocaleLowerCase());
    parts.push({ text: match[0], agent: index === undefined ? undefined : agents[index] });
    cursor = match.index + match[0].length;
  }
  if (cursor < body.length) parts.push({ text: body.slice(cursor), agent: undefined });
  return parts;
}
