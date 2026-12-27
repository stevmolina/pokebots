import type { CodingCriteria, CodingIntent } from "./types";

/** What a text says about the criteria, whatever its intent. A missing field means that it says nothing. */
export interface CodingHints extends Partial<CodingCriteria> {
  /** The text asks for a review, an explanation or a plan, and for no change of code. */
  readOnly: boolean;
  /** The text asks for a change of code, not only for a merge of what exists. */
  builds: boolean;
}

export function readCodingHints(_text: string): CodingHints {
  return { readOnly: false, builds: false };
}

/** What one message of a person asks for. Pure. In doubt `none`: a pull request of the chat enrolls the work anyway. */
export function readCodingIntent(_text: string): CodingIntent {
  return { kind: "none" };
}
