import type { Example } from "../example";
import { ANSWERS } from "./answers";
import { BOOKING } from "./booking";
import { CHANGES } from "./changes";
import { INJECTION } from "./injection";
import { QUESTIONS } from "./questions";
import { TEAM } from "./team";

export const DATASET: readonly Example[] = [
  ...BOOKING,
  ...CHANGES,
  ...ANSWERS,
  ...QUESTIONS,
  ...TEAM,
  ...INJECTION,
];
