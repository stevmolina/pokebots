import { type PullRequestRef, threadPullRequests } from "../agent-tasks/thread-pull-requests";
import {
  BASE_PATTERNS,
  BUILDS,
  CANCEL,
  CLAUSE,
  CODE,
  CONFIRMS,
  DEFAULT_BRANCH,
  DEPLOY_WORD,
  DEPLOYS,
  DETERMINER,
  DRAFT,
  EXPLICIT,
  FILE_NAME,
  FINISHES,
  GOES_ON,
  HANDLES_LINK,
  HOLDS,
  LANDS_LINK,
  MERGE_CONDITION,
  MERGE_OBJECT,
  MERGE_WORD,
  MERGES,
  NAMED_REPOSITORY,
  NEGATED,
  NO_ASKING,
  NO_CODE,
  NOT_BRANCH,
  NOT_REPOSITORY,
  ONLY_LINK,
  PERSON_CHECKS,
  PERSON_MERGES,
  PHRASE_END,
  POINTS_BACK,
  PROSE,
  PULL_REQUEST_MARK,
  QUESTION,
  QUOTED,
  READS,
  REPOSITORY,
  REPOSITORY_NAME,
  REQUEST_QUESTION,
  REVIEW_ONLY_PULL_REQUEST,
  SAME_THING,
  SCREEN_PART,
  SETTLED_OBJECT,
  SOFTWARE_VERB,
  STOPS,
  SYNC,
  TAKES_OVER,
  WEAK_CODE,
  WEB_PAGE,
} from "./coding-words";
import type { CodingCriteria, CodingIntent } from "./types";

/** What a text says about the criteria, whatever its intent. A missing field means that it says nothing. */
export interface CodingHints extends Partial<CodingCriteria> {
  /** The text asks for a review, an explanation or a plan, and for no change of code. */
  readOnly: boolean;
  /** The text asks for a change of code, not only for a merge of what exists. */
  builds: boolean;
}

/** A request that is longer than this holds pasted material after its first part. */
const READ_LIMIT = 20_000;

/**
 * Removes what the person quoted or pasted, and accents, so one pattern reads both spellings. `links` gets
 * the pull requests; the number of each mark in the text is its position there.
 */
function readable(text: string, links: PullRequestRef[] = []): string {
  return (
    text
      .slice(0, READ_LIMIT)
      // Long runs of blanks make the word patterns slow.
      .replace(/[^\S\n]+/gu, " ")
      .replace(/(?: ?\n){2,}/gu, "\n")
      .replace(/```[\s\S]*?(?:```|$)/gu, `\n${QUOTED}\n`)
      .replace(/^\s*>.*$/gmu, " ")
      .replace(/https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+[^\s)>\]"'`]*/giu, (url) => {
        const [link] = threadPullRequests([url]) ?? [];
        return link ? ` ${PULL_REQUEST_MARK}${links.push(link) - 1} ` : ` ${REPOSITORY} `;
      })
      .replace(/https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+[^\s)>\]"'`]*/giu, ` ${REPOSITORY} `)
      .replace(/https?:\/\/[^\s)>\]"'`]+/giu, ` ${WEB_PAGE} `)
      .replace(
        /`([^`\n]*)`|"([^"\n]*)"|“([^”\n]*)”|«([^»\n]*)»|(?<=^|\s)'([^'\n]+)'(?=$|[\s,.;:!?])/gmu,
        (_all, ...parts) => {
          const quoted = (parts.slice(0, 5).find((part) => part !== undefined) ?? "").trim();
          // One word can be a file, a repository or a branch. A sentence is somebody else's text.
          return /^[\w@][\w@./-]*$/u.test(quoted) ? quoted : QUOTED;
        },
      )
      // A long token is pasted data. It would also make the word patterns slow.
      .replace(/\S{300,}/gu, QUOTED)
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[’‘]/gu, "'")
      .replace(/[*_]{2,}|[¿¡]/gu, "")
      .replace(/[ \t]+/gu, " ")
  );
}

interface Clauses {
  builds: string[];
  merges: string[];
  /** The positions of the links that a merge, ship or finish instruction is about. */
  lands: Set<number>;
  deploys: boolean;
  reads: boolean;
}

/** The instructions of the text. A question about a change is not an instruction to make it. */
function readClauses(text: string): Clauses {
  const codeSignal = hasCodeSignal(text);
  const found: Clauses = { builds: [], merges: [], lands: new Set(), deploys: false, reads: false };
  /** The links that "merge it" is about now. A link that only shows an example or a cause is none. */
  let subject: number[] = [];
  /** The last instruction was a merge, so a list of links after it belongs to it. */
  let landing = false;
  for (const raw of text.split(/(?<=[.!?;])\s+|\n+/u)) {
    let sentence = raw.replace(/^\s*(?:[-*•]|\d+[.)])?\s*(?:\[[ x]?\]\s*)?/iu, "").trim();
    if (!sentence) continue;
    const asks =
      /\?["')\s]*$/u.test(sentence) && !/[,.] ?(?:ok(?:ay)?|please|right|vale|si|por favor)\s*\?\s*$/iu.test(sentence);
    const question =
      (QUESTION.test(sentence) && (asks || !/^(?:when|where|cuando|donde)\b/iu.test(sentence))) ||
      (asks && !REQUEST_QUESTION.test(sentence));
    if (question) {
      found.reads = true;
      // "Tell me what broke, then fix it": the second part is an instruction again.
      const next = sentence.search(/[,.]?\s(?:and )?(?:then|after that|y luego|luego|y despues|despues)\s/iu);
      if (next < 0 || asks) continue;
      sentence = sentence.slice(next).replace(/^[,.\s]+/u, "");
    }
    for (const part of sentence.split(/[,:;()?!]|\.(?=\s|$)|\s+-+\s+|\s(?=(?:and|then|but|so|y|luego|pero|e)\s)/iu)) {
      const clause = CLAUSE.exec(part.trim())?.[1]?.trim() ?? "";
      if (!clause) continue;
      const only = ONLY_LINK.exec(clause);
      if (only) {
        if (landing) found.lands.add(Number(only[1]));
        else subject.push(Number(only[1]));
        continue;
      }
      const merge = MERGES.exec(clause);
      const build = merge ? null : BUILDS.exec(clause);
      if (merge && (codeSignal || MERGE_OBJECT.test(merge[1] ?? ""))) found.merges.push(clause);
      else if (READS.test(clause)) found.reads = true;
      else if (build && !FILES_ISSUE.test(clause) && (followsPlan(clause) || !isProse(build[1] ?? "")))
        found.builds.push(clause);
      if (DEPLOYS.test(clause)) found.deploys = true;

      if (merge) {
        const object = merge[1] ?? "";
        const named = LANDS_LINK.exec(object)?.[1];
        const links = named ? [...named.matchAll(/\d+/gu)].map(Number) : MERGE_OBJECT.test(object) ? subject : [];
        for (const link of links) found.lands.add(link);
        landing = links.length > 0 || found.builds.length === 0;
        continue;
      }
      landing = false;
      const handled = HANDLES_LINK.exec(clause);
      if (handled) {
        subject = [Number(handled[1])];
        if (FINISHES.test(clause)) found.lands.add(Number(handled[1]));
      } else if (!SAME_THING.test(clause)) subject = [];
    }
  }
  return found;
}

/** "create an issue about the bug" writes a request for code. It is not code. */
const FILES_ISSUE =
  /^(?:create|open|file|write|add|make|crea|abre)\s+(?:(?:an?|the|new|un|una|github|linear)\s+)*issues?\b/iu;

/** "an email about the bug" and "un correo sobre el error", but not "the email template". */
function isProse(object: string): boolean {
  let phrase = ` ${object}`.replace(PHRASE_END, "").trim();
  while (DETERMINER.test(`${phrase} `)) phrase = `${phrase} `.replace(DETERMINER, "").trim();
  const parts = phrase.split(/\s+/u);
  const last = parts.at(-1) ?? "";
  if (PROSE.test(last)) return true;
  // Spanish puts the noun first: "correo electronico".
  return parts.length === 2 && PROSE.test(parts[0] ?? "") && /(?:o|a|os|as|al|ales|or|es)$/iu.test(last);
}

function readBase(text: string): string | null | undefined {
  if (DEFAULT_BRANCH.test(text)) return null;
  for (const pattern of BASE_PATTERNS) {
    const name = pattern.exec(text)?.[1]?.replace(/[./-]+$/u, "");
    if (name && !NOT_BRANCH.test(name) && !/^\d+$/u.test(name)) return name;
  }
  return undefined;
}

interface Reading {
  text: string;
  clauses: Clauses;
  hints: CodingHints;
  links: PullRequestRef[];
}

function read(raw: string): Reading {
  const links: PullRequestRef[] = [];
  const text = readable(raw, links)
    .replace(/\b(?:do not|don'?t|never) forget to\b|\bno (?:te )?olvides (?:de )?/giu, "")
    .replace(SYNC, "rebase");
  const negatedVerbs: string[] = [];
  /** "do not merge into main, merge into develop" and "never merge directly, open a PR and merge it". */
  let refusesOnlyTheWay = true;
  const positive = text.replace(NEGATED, (_all, verbs: string, rest: string) => {
    if (MERGE_WORD.test(verbs) && MERGE_CONDITION.test(rest)) return " merge ";
    negatedVerbs.push(verbs);
    if (MERGE_WORD.test(verbs) && !/^(?: (?:it|this))?(?: (?:in)?to| directly| straight| without)\b/iu.test(rest))
      refusesOnlyTheWay = false;
    return " ";
  });
  const clauses = readClauses(positive);
  const hints: CodingHints = {
    readOnly: false,
    builds: clauses.builds.length > 0 && !NO_CODE.test(text),
  };
  hints.readOnly = !hints.builds && clauses.merges.length === 0 && (clauses.reads || NO_CODE.test(text));

  const merges = clauses.merges.length > 0;
  const base = readBase(positive);
  const noMerge = negatedVerbs.some((verbs) => MERGE_WORD.test(verbs));
  const approvals = text.replace(NO_ASKING, " ");
  const personLands = PERSON_MERGES.test(approvals) || (!merges && PERSON_CHECKS.test(approvals));
  if (personLands || (noMerge && !(merges && refusesOnlyTheWay))) hints.finish = "pull-request";
  else if (merges) hints.finish = "merged";
  else if (REVIEW_ONLY_PULL_REQUEST.test(positive)) hints.finish = "pull-request";
  if (hints.finish === "pull-request" && DRAFT.test(positive)) hints.draft = true;
  if (base !== undefined) hints.base = base;
  if (clauses.deploys) hints.deployment = true;
  else if (negatedVerbs.some((verbs) => DEPLOY_WORD.test(verbs))) hints.deployment = false;
  return { text, clauses, hints, links };
}

function hasCodeSignal(text: string): boolean {
  if (CODE.test(text) || FILE_NAME.test(text)) return true;
  if (namesRepository(text)) return true;
  return new Set([...text.matchAll(WEAK_CODE)].map(([word]) => word.toLowerCase().replace(/s$/u, ""))).size >= 2;
}

function followsPlan(clause: string): boolean {
  const software = SOFTWARE_VERB.exec(clause);
  return software !== null && SETTLED_OBJECT.test(software[1] ?? "");
}

/** Whether one of the instructions changes software, when the words of the whole text do not say it. */
function changesSoftware(builds: readonly string[], text: string): boolean {
  return builds.some((clause) => {
    if (SCREEN_PART.test(clause) || followsPlan(clause)) return true;
    // "The cancel button does nothing, fix it".
    if (POINTS_BACK.test(clause) && SCREEN_PART.test(text)) return true;
    return SOFTWARE_VERB.test(clause) && text.search(WEAK_CODE) >= 0;
  });
}

function namesRepository(text: string): boolean {
  const name = NAMED_REPOSITORY.exec(text)?.[1];
  return name !== undefined && !NOT_REPOSITORY.test(name) && !/^\d+\/\d+$/u.test(name);
}

const NAMES_TARGET = /\b(?:branch|rama|base|target|prs?|pull requests?)\b/iu;

/** The repositories that the text names: `owner/repo`, or only `repo` for "in the app repo". In small letters. */
export function namedRepositories(raw: string): string[] {
  const text = raw.slice(0, READ_LIMIT);
  const names = [
    ...[...text.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)/giu)].map((match) => match[1]),
    ...[...text.matchAll(new RegExp(NAMED_REPOSITORY, "giu"))].map((match) => match[1]),
    ...[...text.matchAll(REPOSITORY_NAME)].map((match) => match[1] ?? match[2]),
  ];
  return [...new Set(names.flatMap((name) => (name ? [name.toLowerCase().replace(/\.git$|\.+$/u, "")] : [])))];
}

/** "go ahead", "continue", "yes": work that the person held with words goes on. */
export function asksToContinue(raw: string): boolean {
  const text = readable(raw).trim();
  return GOES_ON.test(text) && !text.includes("?") && !HOLDS.test(text);
}

/** "Yes, replace it", but not "yes, but keep it". */
export function confirms(raw: string): boolean {
  return readable(raw)
    .split("\n")
    .some((line) => CONFIRMS.test(line.trim()) && !/\b(?:no|not|don'?t|but|pero|keep|only|wait)\b|\?/iu.test(line));
}

export function readCodingHints(text: string): CodingHints {
  return read(text).hints;
}

/** What one message of a person asks for. Pure. In doubt `none`: a pull request of the chat enrolls the work anyway. */
export function readCodingIntent(raw: string): CodingIntent {
  const { text, clauses, hints, links } = read(raw);
  const plain = text.trim();
  if (plain.length <= 80 && CANCEL.test(plain)) return { kind: "cancel" };
  if (HOLDS.test(text)) return { kind: "pause" };
  const { finish, base, deployment, draft } = hints;
  if (
    !NO_CODE.test(text) &&
    (hints.builds || clauses.merges.length > 0) &&
    (hasCodeSignal(text) || changesSoftware(clauses.builds, text))
  ) {
    return {
      kind: "implement",
      criteria: {
        finish: finish ?? "merged",
        base: base ?? null,
        deployment: deployment ?? false,
        ...(draft ? { draft } : {}),
      },
      pullRequests: [...clauses.lands].flatMap((index) => links[index] ?? []),
      explicit: EXPLICIT.test(text) || clauses.merges.length > 0 || base !== undefined || namesRepository(text),
    };
  }
  if (STOPS.test(text) || (TAKES_OVER.test(text) && finish === undefined)) return { kind: "pause" };
  if (hints.readOnly && finish === undefined && deployment === undefined) return { kind: "none" };
  const change: Partial<CodingCriteria> = {};
  if (finish !== undefined) change.finish = finish;
  if (draft) change.draft = true;
  if (base !== undefined && (finish !== undefined || NAMES_TARGET.test(text))) change.base = base;
  if (deployment !== undefined) change.deployment = deployment;
  return Object.keys(change).length > 0 ? { kind: "amend", change } : { kind: "none" };
}
