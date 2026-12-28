import { rule, type Canon, type Found } from "./canon.ts";
import type { DayAtom } from "./days.ts";

// "Bom fim de semana!" e "obrigada, até amanhã!" falam de um dia sem pedir nada para ele.

const WISH = rule(
  "(?:um |uma )?(?<wish>bom|boa|otim[oa]|feliz|excelente|lind[oa]|maravilhos[oa]|abencoad[oa])",
);
/** "É bom sexta" fala da sexta. Um voto começa a frase. */
const BEFORE_WISH = new Set(["", ",", ".", "!", "?", ";", ":", "\n", "tenha", "tenham", "desejo"]);
/** "Ótima sexta" é um voto. "Ótimo sexta" aceita a sexta: a palavra não combina com o dia. */
const IS_HIS = /^(?:bom|\p{L}*o)$/u;
const IS_HERS = /^(?:segunda|terca|quarta|quinta|sexta|semana|pascoa)$/;

const THANKS = new Set([
  ...[
    "obrigado",
    "obrigada",
    "obg",
    "obgd",
    "brigado",
    "brigada",
    "valeu",
    "vlw",
    "grato",
    "grata",
  ],
  ...["agradeco", "tchau", "abraco", "abracos", "abs", "beijo", "beijos", "bjs", "bj", "falou"],
  ...["combinado", "fechado", "marcado", "confirmado", "ok", "okay", "blz", "beleza", "certo"],
  ...["perfeito", "otimo", "show", "joia", "top", "massa"],
]);

/** Depois da saudação, a frase acaba, ou se dirige a alguém. */
const ENDING = new Set([
  ...["", ",", ".", "!", ";", "\n", ")", "entao", "viu", "para", "a", "pessoal", "gente", "e"],
  ...["querida", "querido", "amigo", "amiga", "moca", "moco", "tambem", "obrigada", "obrigado"],
]);

const isEmoji = (word: string): boolean => /^\p{Extended_Pictographic}/u.test(word);
const endsAt = (canon: Canon, index: number): boolean =>
  ENDING.has(canon.word(index)) || isEmoji(canon.word(index));

type ReadDay = (index: number) => Found<DayAtom> | null;

function readWish(canon: Canon, index: number, readDay: ReadDay): number | null {
  const found = canon.read(WISH, index);
  if (!found) return null;
  const previous = canon.word(index - 1);
  const isAfterThanks = previous === "e" && THANKS.has(canon.word(index - 2));
  if (!BEFORE_WISH.has(previous) && !THANKS.has(previous) && !isAfterThanks) return null;
  const [wish, first] = [found.value["wish"] ?? "", canon.word(found.next)];
  // "Bom dia 10 e 11 tem?".
  if (first === "dia" || (IS_HIS.test(wish) && IS_HERS.test(first))) return null;
  const day = readDay(found.next);
  return day && endsAt(canon, day.next) ? day.next : null;
}

/** De quantas palavras atrás vem o "obrigada". */
const NEAR = 12;

/** "Até sexta" também é prazo. É despedida depois de um "obrigada", ou sozinho, com "!". */
function readFarewell(canon: Canon, index: number, readDay: ReadDay): number | null {
  if (canon.word(index) !== "ate") return null;
  const day = readDay(index);
  if (!day || !endsAt(canon, day.next)) return null;
  const before = canon.words.slice(Math.max(0, index - NEAR), index).map(({ text }) => text);
  const [previous = "", after] = [before.at(-1), canon.word(day.next)];
  const startsClause = /^(?:\P{L}*|e|entao)$/u.test(previous) || THANKS.has(previous);
  const isAlone = before.length === 0 && (after === "!" || isEmoji(after));
  return isAlone || (startsClause && before.some((word) => THANKS.has(word))) ? day.next : null;
}

/** Onde a saudação termina, ou nulo se não é uma. */
export const readGreeting = (canon: Canon, index: number, readDay: ReadDay): number | null =>
  readWish(canon, index, readDay) ?? readFarewell(canon, index, readDay);
