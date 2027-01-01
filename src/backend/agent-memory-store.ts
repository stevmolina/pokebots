import { randomUUID } from "node:crypto";
import { AGENT_MEMORY_CONTEXT_BUDGET_BYTES, essentialMemoryBytes } from "@pokebots/contracts/agent-memory-context";
import {
  type AgentMemory,
  type AgentMemorySelection,
  type AgentMemorySelectionChange,
  type AgentMemorySelectionState,
  DEFAULT_AGENT_MEMORY_LIMIT,
  type MemoryEntry,
} from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { Schema } from "effect";
import { initializeAgentMemorySelection } from "./agent-memory-selection";
import { databaseRows, requiredNumberColumn, requiredStringColumn } from "./database/database-rows";
import { type SearchConcept, searchConcepts, searchTerms, topicKeys } from "./memory-search-terms";
import { MemoryStore, type MemoryTables, memorySitesForHost, type SaveMemoryInput } from "./memory-store";
import type { PokebotsDatabase } from "./pokebots-database";

/**
 * Scripts where a searched word is often part of a longer unicode61 word: no spaces between words,
 * or, in Korean, particles attached to the word.
 */
const UNSPACED_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

export class AgentMemorySelectionError extends Schema.TaggedError<AgentMemorySelectionError>()(
  "AgentMemorySelectionError",
  {
    code: Schema.Literals(["budget", "conflict", "user-controlled", "query", "missing"]),
    message: Schema.String,
  },
) {}

export interface SaveAutomaticMemoryInput {
  agentId: string;
  memoryId?: string;
  text: string;
  sourceTurnId: string;
  expectedUpdatedAt?: string | null;
  expectedSelectionRevision?: number;
  /** A normalized site. Absent, an update keeps the site that the memory has. */
  site?: string;
}

export interface RetrievedAgentMemory extends AgentMemory {
  inclusion: AgentMemorySelection["inclusion"];
  userControlled: boolean;
  revision: number;
}

export interface AgentMemorySearchResult {
  memories: RetrievedAgentMemory[];
  hasMore: boolean;
}

export interface AgentMemoryListPage extends AgentMemorySearchResult {
  nextCursor: string | null;
}

/** How much a related word counts, against 1 for a word of the query. */
const RELATED_WORD_WEIGHT = 0.6;
/** How much more a concept counts in the first words of a memory, which say what it is about. */
const TITLE_WEIGHT = 2;
const TITLE_CHARS = 60;
/** How much a word such as "app" or "people" counts, against 1 for a topic. */
const GENERAL_WORD_WEIGHT = 0.5;

export interface RankedAgentMemory {
  memoryId: string;
  score: number;
  /** The concepts that this memory matches, each with how many memories of the agent match it that way. */
  matches: { concept: SearchConcept; direct: boolean; inTitle: boolean; memories: number }[];
}

/** FTS5 words and prefixes, each in quotes. */
function matchExpression(words: readonly string[], prefixes: readonly string[] = []): string {
  return [...words.map((word) => `"${word}"`), ...prefixes.map((prefix) => `"${prefix}"*`)].join(" OR ");
}

/** How many site memories a page shows. Each one has at most 500 characters. */
const SITE_MEMORY_LIMIT = 5;

function agentMemoryTables(limit: () => number): MemoryTables {
  return {
    table: "projection_agent_memories",
    ownerColumn: "agent_id",
    ownerKey: "agentId",
    aggregateType: "agent-memory",
    limit,
    limitMessage: (current) => sourceText("error.backend.agentMemoryLimit", { limit: current }),
    siteColumn: true,
  };
}

/** Owns saved agent memories, their selection, and local recall. Channel memories remain separate. */
export class AgentMemoryStore extends MemoryStore {
  constructor(database: PokebotsDatabase, limit: () => number = () => DEFAULT_AGENT_MEMORY_LIMIT) {
    super(database, agentMemoryTables(limit));
  }

  override list(agentId: string): AgentMemory[] {
    return super.list(agentId).map((memory) => ({ ...memory, agentId }));
  }

  override get(agentId: string, memoryId: string): AgentMemory | null {
    const memory = super.get(agentId, memoryId);
    return memory && { ...memory, agentId };
  }

  override createManual(agentId: string, text: string): AgentMemory {
    return { ...super.createManual(agentId, text), agentId };
  }

  override duplicate(sourceAgentId: string, targetAgentId: string): AgentMemory[] {
    return this.withMemoryTransaction(() => {
      const source = this.listSelections(sourceAgentId);
      const originals = this.list(sourceAgentId);
      const copied = super.duplicate(sourceAgentId, targetAgentId);
      for (const [index, memory] of copied.entries()) {
        const selection = source.find((entry) => entry.memoryId === originals[index]?.id);
        if (selection)
          this.database.connection
            .prepare("UPDATE agent_memory_selections SET inclusion = ?, user_controlled = ? WHERE memory_id = ?")
            .run(selection.inclusion, Number(selection.userControlled), memory.id);
      }
      this.#assertBudget(targetAgentId);
      return copied.map((memory) => ({ ...memory, agentId: targetAgentId }));
    });
  }

  override updateManual(agentId: string, memoryId: string, text: string): AgentMemory {
    return { ...super.updateManual(agentId, memoryId, text), agentId };
  }

  saveAutomatic(input: SaveAutomaticMemoryInput): AgentMemory | null {
    if (
      input.memoryId &&
      input.expectedSelectionRevision !== undefined &&
      this.getSelection(input.agentId, input.memoryId)?.revision !== input.expectedSelectionRevision
    )
      return null;
    const memory = this.saveAutomaticEntry(input.agentId, input);
    return memory && { ...memory, agentId: input.agentId };
  }

  /**
   * The newest memories tied to one of `sites`, for the browser to show on a page of that site.
   * `agent_memories_site` serves the lookup. An essential memory is already in the agent's
   * instructions with its site, so the browser does not show it again.
   */
  listForSites(agentId: string, sites: readonly string[], limit: number): AgentMemory[] {
    if (sites.length === 0) return [];
    const ids = databaseRows(
      this.database.connection
        .prepare(
          `SELECT m.memory_id FROM projection_agent_memories m
       LEFT JOIN agent_memory_selections s ON s.memory_id = m.memory_id
       WHERE m.agent_id = ? AND m.site IN (${sites.map(() => "?").join(", ")})
         AND COALESCE(s.inclusion, 'searchable') <> 'essential'
       ORDER BY m.updated_at DESC, m.memory_id LIMIT ?`,
        )
        .all(agentId, ...sites, limit),
    ).map((row) => requiredStringColumn(row, "memory_id"));
    return ids.flatMap((id) => this.get(agentId, id) ?? []);
  }

  /** The newest memories about the site of a page host or of a parent domain. */
  forHost(agentId: string, hostname: string, limit = SITE_MEMORY_LIMIT): AgentMemory[] {
    return this.listForSites(agentId, memorySitesForHost(hostname), limit);
  }

  /** Dispatch reuses an existing transaction and otherwise owns commit and rollback. */
  withMemoryTransaction<T>(operation: () => T): T {
    // The wrapper writes no event, so dispatch keeps no receipt of it, and no memory text stays after
    // forget/clear removes the memory's own receipts.
    const output: { value?: { result: T } } = {};
    this.database.dispatch(`agent-memory:batch:${randomUUID()}`, [], () => {
      output.value = { result: operation() };
      return null;
    });
    if (!output.value) throw new Error("Memory transaction did not run.");
    return output.value.result;
  }

  listSelections(agentId: string): AgentMemorySelection[] {
    return databaseRows(
      this.database.connection
        .prepare(
          `SELECT s.memory_id, s.inclusion, s.user_controlled, s.revision FROM agent_memory_selections s
       JOIN projection_agent_memories m ON m.memory_id = s.memory_id WHERE m.agent_id = ? ORDER BY s.memory_id`,
        )
        .all(agentId),
    ).map((row) => {
      const inclusion = requiredStringColumn(row, "inclusion");
      if (inclusion !== "essential" && inclusion !== "searchable") throw new Error("Invalid memory inclusion.");
      return {
        memoryId: requiredStringColumn(row, "memory_id"),
        inclusion,
        userControlled: requiredNumberColumn(row, "user_controlled") === 1,
        revision: requiredNumberColumn(row, "revision"),
      };
    });
  }

  getSelection(agentId: string, memoryId: string): AgentMemorySelection | null {
    return this.listSelections(agentId).find((selection) => selection.memoryId === memoryId) ?? null;
  }

  selectionState(agentId: string): AgentMemorySelectionState {
    const selections = this.listSelections(agentId);
    const essentialIds = new Set(
      selections.filter((selection) => selection.inclusion === "essential").map((selection) => selection.memoryId),
    );
    return {
      selections,
      usedBytes: essentialMemoryBytes(this.list(agentId).filter((memory) => essentialIds.has(memory.id))),
      budgetBytes: AGENT_MEMORY_CONTEXT_BUDGET_BYTES,
    };
  }

  setInclusions(
    agentId: string,
    changes: readonly AgentMemorySelectionChange[],
    actor: "user" | "agent",
  ): AgentMemorySelectionState {
    return this.withMemoryTransaction(() => {
      const ids = new Set<string>();
      if (changes.length > 25)
        throw new AgentMemorySelectionError({
          code: "conflict",
          message: sourceText("error.backend.memorySelectionConflict"),
        });
      const updates: AgentMemorySelection[] = [];
      for (const change of changes) {
        const current = this.getSelection(agentId, change.memoryId);
        if (!current || current.revision !== change.expectedRevision || ids.has(change.memoryId)) {
          throw new AgentMemorySelectionError({
            code: "conflict",
            message: sourceText("error.backend.memorySelectionConflict"),
          });
        }
        ids.add(change.memoryId);
        if (actor === "agent" && (current.userControlled || change.inclusion === "automatic")) {
          throw new AgentMemorySelectionError({
            code: "user-controlled",
            message: sourceText("error.backend.memorySelectionUserControlled"),
          });
        }
        updates.push({
          memoryId: change.memoryId,
          inclusion: change.inclusion === "automatic" ? current.inclusion : change.inclusion,
          userControlled: actor === "user" && change.inclusion !== "automatic",
          revision: current.revision + 1,
        });
      }
      const updated = new Map(updates.map((entry) => [entry.memoryId, entry]));
      const essentialIds = new Set(
        this.listSelections(agentId)
          .map((entry) => updated.get(entry.memoryId) ?? entry)
          .filter((entry) => entry.inclusion === "essential")
          .map((entry) => entry.memoryId),
      );
      if (
        essentialMemoryBytes(this.list(agentId).filter((memory) => essentialIds.has(memory.id))) >
        AGENT_MEMORY_CONTEXT_BUDGET_BYTES
      ) {
        throw new AgentMemorySelectionError({
          code: "budget",
          message: sourceText("error.backend.memoryEssentialBudget"),
        });
      }
      for (const selection of updates) {
        this.database.connection
          .prepare(
            "UPDATE agent_memory_selections SET inclusion = ?, user_controlled = ?, revision = ? WHERE memory_id = ?",
          )
          .run(selection.inclusion, Number(selection.userControlled), selection.revision, selection.memoryId);
      }
      return this.selectionState(agentId);
    });
  }

  initializeSelection(agentId: string): void {
    this.withMemoryTransaction(() => {
      initializeAgentMemorySelection(this.database.connection, agentId);
      this.#assertBudget(agentId);
    });
  }

  search(agentId: string, query: string, limit = 5): AgentMemorySearchResult {
    if (query.length > 256 || searchTerms(query).length === 0 || !Number.isInteger(limit) || limit < 1 || limit > 10) {
      throw new AgentMemorySelectionError({ code: "query", message: sourceText("error.backend.memorySearchQuery") });
    }
    const concepts = searchConcepts(query);
    // A query of filler words only is searched as it is.
    const ranked = this.rank(agentId, concepts.length > 0 ? concepts : searchConcepts(query, true));
    const ids = ranked.memories.slice(0, limit + 1).map((match) => match.memoryId);
    const result: AgentMemorySearchResult = { memories: [], hasMore: ids.length > limit };
    for (const id of ids.slice(0, limit)) {
      const memory = this.#retrieved(agentId, id);
      if (
        Buffer.byteLength(JSON.stringify({ memories: [...result.memories, memory], hasMore: false }), "utf8") >
        AGENT_MEMORY_CONTEXT_BUDGET_BYTES
      ) {
        result.hasMore = true;
        break;
      }
      result.memories.push(memory);
    }
    return result;
  }

  /**
   * The memories of an agent that match at least one concept, best first. A rare concept counts more
   * than a common one, a word of the query counts more than a related word, and equal scores keep the
   * order of the full-text rank. `total` is how many memories the agent has.
   */
  rank(agentId: string, concepts: readonly SearchConcept[]): { total: number; memories: RankedAgentMemory[] } {
    const total = requiredNumberColumn(
      databaseRows(
        this.database.connection
          .prepare("SELECT COUNT(*) AS total FROM projection_agent_memories WHERE agent_id = ?")
          .all(agentId),
      )[0] ?? {},
      "total",
    );
    if (total === 0 || concepts.length === 0) return { total, memories: [] };
    const indexed = this.database.connection.prepare(
      `SELECT m.memory_id FROM agent_memory_search JOIN projection_agent_memories m ON m.rowid = agent_memory_search.rowid
     WHERE agent_memory_search MATCH ? AND m.agent_id = ?
     ORDER BY bm25(agent_memory_search), m.updated_at DESC, m.memory_id`,
    );
    const matching = (words: readonly string[], prefixes: readonly string[] = []) =>
      words.length + prefixes.length === 0
        ? []
        : databaseRows(indexed.all(matchExpression(words, prefixes), agentId)).map((row) =>
            requiredStringColumn(row, "memory_id"),
          );
    // A word inside a run of unspaced text is not an index word, so match it as a substring of this
    // agent's few memories. Terms hold only letters, numbers and marks: LIKE needs no escape.
    const substrings = (terms: readonly string[]) => {
      const unspaced = terms.filter((term) => UNSPACED_SCRIPT.test(term));
      if (unspaced.length === 0) return [];
      return databaseRows(
        this.database.connection
          .prepare(
            `SELECT memory_id FROM projection_agent_memories
     WHERE agent_id = ? AND (${unspaced.map(() => "text LIKE ?").join(" OR ")})
     ORDER BY updated_at DESC, memory_id`,
          )
          .all(agentId, ...unspaced.map((term) => `%${term}%`)),
      ).map((row) => requiredStringColumn(row, "memory_id"));
    };
    const found = new Map<string, RankedAgentMemory>();
    // The order of this map breaks ties, so fill it in the order of the full-text rank first.
    const enter = (memoryId: string) => {
      const match = found.get(memoryId) ?? { memoryId, score: 0, matches: [] };
      found.set(memoryId, match);
      return match;
    };
    const titles = new Map(
      databaseRows(
        this.database.connection
          .prepare(
            `SELECT memory_id, substr(text, 1, ${TITLE_CHARS}) AS title FROM projection_agent_memories WHERE agent_id = ?`,
          )
          .all(agentId),
      ).map((row) => [requiredStringColumn(row, "memory_id"), topicKeys(requiredStringColumn(row, "title"))]),
    );
    const words = concepts.flatMap((concept) => [...concept.direct, ...concept.related]);
    for (const id of matching(
      words,
      concepts.flatMap((concept) => concept.stems),
    ))
      enter(id);
    for (const concept of concepts) {
      const direct = new Set([...matching(concept.direct), ...substrings(concept.typed)]);
      const all = new Set([...direct, ...matching(concept.related, concept.stems)]);
      // A word of the query can be rare when its group is common: "android" says more than "phone". Take
      // the middle of both, so that one memory with the exact word does not hide the rest of the group.
      const rarity = (memories: number) =>
        Math.log(1 + total / Math.max(1, memories)) * (concept.general ? GENERAL_WORD_WEIGHT : 1);
      const directScore = (rarity(direct.size) + rarity(all.size)) / 2;
      const relatedScore = rarity(all.size) * RELATED_WORD_WEIGHT;
      for (const id of all) {
        const match = enter(id);
        const inTitle = titles.get(id)?.has(concept.key) === true;
        match.score += (direct.has(id) ? directScore : relatedScore) * (inTitle ? TITLE_WEIGHT : 1);
        match.matches.push({
          concept,
          direct: direct.has(id),
          inTitle,
          memories: direct.has(id) ? direct.size : all.size,
        });
      }
    }
    return {
      total,
      memories: [...found.values()].filter((match) => match.score > 0).sort((a, b) => b.score - a.score),
    };
  }

  listPage(agentId: string, after: string | null = null): AgentMemoryListPage {
    const ids = databaseRows(
      this.database.connection
        .prepare(
          `SELECT memory_id FROM projection_agent_memories WHERE agent_id = ? AND (? IS NULL OR memory_id > ?)
       ORDER BY memory_id LIMIT 26`,
        )
        .all(agentId, after, after),
    ).map((row) => requiredStringColumn(row, "memory_id"));
    const result: AgentMemoryListPage = { memories: [], hasMore: ids.length > 25, nextCursor: null };
    for (const id of ids.slice(0, 25)) {
      const memory = this.#retrieved(agentId, id);
      if (
        Buffer.byteLength(
          JSON.stringify({ memories: [...result.memories, memory], hasMore: true, nextCursor: id }),
          "utf8",
        ) > AGENT_MEMORY_CONTEXT_BUDGET_BYTES
      ) {
        result.hasMore = true;
        break;
      }
      result.memories.push(memory);
    }
    result.nextCursor = result.hasMore ? (result.memories.at(-1)?.id ?? null) : null;
    return result;
  }

  protected override save(agentId: string, input: SaveMemoryInput): MemoryEntry {
    return this.withMemoryTransaction(() => {
      const duplicate = input.memoryId
        ? this.list(agentId).find((memory) => memory.id !== input.memoryId && memory.text === input.text.trim())
        : undefined;
      const mergeSelection =
        input.memoryId && duplicate ? this.#mergedSelection(agentId, input.memoryId, duplicate.id) : null;
      if (!duplicate && input.memoryId && this.getSelection(agentId, input.memoryId)?.inclusion === "essential") {
        const selections = new Set(
          this.listSelections(agentId)
            .filter((entry) => entry.inclusion === "essential")
            .map((entry) => entry.memoryId),
        );
        const proposed = this.list(agentId)
          .filter((memory) => selections.has(memory.id))
          .map((memory) =>
            memory.id === input.memoryId ? { ...memory, text: input.text.trim(), origin: input.origin } : memory,
          );
        if (essentialMemoryBytes(proposed) > AGENT_MEMORY_CONTEXT_BUDGET_BYTES) {
          throw new AgentMemorySelectionError({
            code: "budget",
            message: sourceText("error.backend.memoryEssentialBudget"),
          });
        }
      }
      const memory = super.save(agentId, input);
      if (mergeSelection) {
        this.database.connection
          .prepare(
            `UPDATE agent_memory_selections SET inclusion = ?, user_controlled = ?, revision = revision + 1
           WHERE memory_id = ?`,
          )
          .run(mergeSelection.inclusion, Number(mergeSelection.userControlled), memory.id);
        this.#assertBudget(agentId);
      }
      return memory;
    });
  }

  #mergedSelection(agentId: string, sourceId: string, targetId: string): AgentMemorySelection {
    const source = this.getSelection(agentId, sourceId);
    const target = this.getSelection(agentId, targetId);
    if (!source || !target)
      throw new AgentMemorySelectionError({ code: "missing", message: sourceText("error.backend.memoryGone") });
    if (source.userControlled && target.userControlled && source.inclusion !== target.inclusion) {
      throw new AgentMemorySelectionError({
        code: "conflict",
        message: sourceText("error.backend.memorySelectionConflict"),
      });
    }
    if (target.userControlled) return target;
    if (source.userControlled) return { ...source, memoryId: targetId };
    return { ...target, inclusion: source.inclusion === "essential" ? "essential" : target.inclusion };
  }

  #assertBudget(agentId: string): void {
    if (this.selectionState(agentId).usedBytes > AGENT_MEMORY_CONTEXT_BUDGET_BYTES) {
      throw new AgentMemorySelectionError({
        code: "budget",
        message: sourceText("error.backend.memoryEssentialBudget"),
      });
    }
  }

  #retrieved(agentId: string, memoryId: string): RetrievedAgentMemory {
    const memory = this.get(agentId, memoryId);
    const selection = this.getSelection(agentId, memoryId);
    if (!memory || !selection)
      throw new AgentMemorySelectionError({ code: "missing", message: sourceText("error.backend.memoryGone") });
    return {
      ...memory,
      inclusion: selection.inclusion,
      userControlled: selection.userControlled,
      revision: selection.revision,
    };
  }
}
