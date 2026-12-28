import { DATASET } from "../../../evals/dataset";
import { listOf, textOf } from "../../../evals/example";
import { CORPUS, NOW } from "../test/corpus.ts";
import type { Now } from "./readers.ts";

/** Uma mensagem e as respostas certas. Nulo é "não disse", ou "disse mais de um". */
export interface Labeled {
  text: string;
  now: Now;
  date: readonly (string | null)[];
  time: readonly (string | null)[];
}

/**
 * As mensagens da avaliação da IA do AgendaIA. Foram rotuladas para outro fim, antes deste
 * projeto existir: servem de prova que o Quando não estudou.
 */
export const HELD_OUT: Labeled[] = DATASET.map((example) => {
  const { date = null, time = null } = example.expected.entities ?? {};
  return {
    text: textOf(example),
    // 1º de março de 2027, segunda-feira, 9h em São Paulo.
    now: { date: "2027-03-01", time: "09:00" },
    date: listOf(date),
    time: listOf(time),
  };
});

const EXACT =
  /^(?:(?<day>\d{2})\/(?<month>\d{2})(?:\/(?<year>\d{4}))?)? ?(?:~?(?<time>\d{2}:\d{2}))?$/;

/** As frases do corpus que são um dia só, uma hora só, ou nada: o que as outras também leem. */
export const OWN: Labeled[] = CORPUS.filter(({ asked, open }) => !asked && !open).flatMap(
  ({ cases, now = NOW }) =>
    cases.flatMap(([text, expected]) => {
      const [wanted = ""] = expected.split(" ; ");
      const isPlain = !/[!@?*|[]|-|earliest|latest|mesm/.test(
        expected.replace(/\?\w+\([^)]*\)/, ""),
      );
      const groups = EXACT.exec(wanted)?.groups;
      if (!isPlain || !groups) return [];
      const { day, month, year = now.date.slice(0, 4), time } = groups;
      return [{ text, now, date: [day ? `${year}-${month}-${day}` : null], time: [time ?? null] }];
    }),
);
