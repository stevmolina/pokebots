import type { CodingWork } from "./types";

/** The block for each turn of the owner of open work. Returns agent-facing English. */
export function codingBrief(_work: CodingWork, _shipSkill: string): string {
  return "";
}

/** The shorter block for a worker below open work. */
export function workerBrief(_work: CodingWork): string {
  return "";
}

/** The first readable `<folder>/ship/SKILL.md`, or a short built-in text. Give the repository's folder first. */
export function loadShipSkill(_folders: readonly string[]): string {
  return "";
}
