// The order of the agents an `@` mention suggests, on desktop, the web client and the phone app.

export interface MentionableAgent {
  name: string;
  title: string;
  description: string;
}

/** An agent that a search can also find by the last message of its chat. */
export interface SearchableAgent extends MentionableAgent {
  preview?: string | undefined;
}

/**
 * Lower case, without diacritics, so `e` finds `é`. `&` reads as `and` and every other mark becomes a
 * space, so `tools workflows` and `tools and workflows` both find `Tools & Workflows Mapper`.
 */
function foldAgentText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/&/gu, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase();
}

/** Whether every word of the query occurs in the field, in any order. */
function hasEveryWord(field: string, words: readonly string[]): boolean {
  return words.every((word) => field.includes(word));
}

/**
 * How well an agent answers the query, lower first; null when it does not. A hit in the name
 * outranks one in the title, and the title outranks the description, so the agent the user names
 * is at the top. The same steps as the skill rank in the composer picker. The words of the query
 * may come in any order and with any spacing or punctuation, as long as each one occurs.
 */
export function agentMentionRank(agent: MentionableAgent, query: string): number | null {
  const folded = foldAgentText(query);
  if (!folded) return 0;
  const words = folded.split(" ");
  const name = foldAgentText(agent.name);
  if (name === folded) return 0;
  if (name.startsWith(folded)) return 1;
  if (name.split(" ").some((word) => word.startsWith(folded))) return 2;
  if (name.includes(folded)) return 3;
  if (hasEveryWord(name, words)) return 4;
  const title = foldAgentText(agent.title);
  if (hasEveryWord(title, words)) return 5;
  const description = foldAgentText(agent.description);
  if (hasEveryWord(description, words)) return 6;
  // A query can run across fields, such as `alice eng` for Alice the engineer.
  return hasEveryWord(`${name} ${title} ${description}`, words) ? 7 : null;
}

/** The rank of an agent that only the last message of its chat answers. It goes after every other hit. */
const PREVIEW_RANK = 8;

/**
 * How well an agent answers a search query, lower first; null when it does not. As an `@` mention,
 * and a match only in the last message of the chat goes last.
 */
export function agentSearchRank(agent: SearchableAgent, query: string): number | null {
  const rank = agentMentionRank(agent, query);
  if (rank !== null) return rank;
  const folded = foldAgentText(query);
  return hasEveryWord(foldAgentText(agent.preview ?? ""), folded.split(" ")) ? PREVIEW_RANK : null;
}

/** The agents that match, best first. Agents of one rank keep their input order. */
export function rankAgentMentions<T extends MentionableAgent>(agents: readonly T[], query: string): T[] {
  const ranked = agents.flatMap((agent) => {
    const rank = agentMentionRank(agent, query);
    return rank === null ? [] : [{ agent, rank }];
  });
  // Array sort is stable.
  ranked.sort((left, right) => left.rank - right.rank);
  return ranked.map(({ agent }) => agent);
}

/** The agents that a search matches, best first. Agents of one rank keep their input order. */
export function rankAgentSearch<T extends SearchableAgent>(agents: readonly T[], query: string): T[] {
  const ranked = agents.flatMap((agent) => {
    const rank = agentSearchRank(agent, query);
    return rank === null ? [] : [{ agent, rank }];
  });
  // Array sort is stable.
  ranked.sort((left, right) => left.rank - right.rank);
  return ranked.map(({ agent }) => agent);
}
