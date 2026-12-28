import { messages as common } from "./common";
import { messages as format } from "./format";
import { messages as language } from "./language";
import { messages as pulls } from "./pulls";
import { messages as rooms } from "./rooms";

export const shared = {
  ...common,
  ...pulls,
  ...rooms,
  ...format,
  ...language,
} as const;
