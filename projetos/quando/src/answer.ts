import { isoOf, parseIso } from "./calendar.ts";
import { hasDay, hasTime } from "./match.ts";
import { readWhen } from "./read.ts";
import type { Doubt, Option, Reading, ReadOptions } from "./reading.ts";
import { plain } from "./words.ts";

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A leitura depois da resposta: o trecho em dúvida passa a valer pela escolha `index`. */
export function settle(reading: Reading, doubt: Doubt, index: number): Reading {
  const [assumed, meant] = [doubt.options[0], doubt.options[index]];
  if (!assumed || !meant) return reading;
  const settled = ({ day, hours }: Option): Option => ({
    day: assumed.day && isSame(day, assumed.day) ? meant.day : day,
    hours: assumed.hours && isSame(hours, assumed.hours) ? meant.hours : hours,
  });
  return {
    ...reading,
    [doubt.role]: reading[doubt.role].map(settled),
    doubts: reading.doubts.filter((other) => !isSame(other, doubt)),
  };
}

const FIRST = /\bprimeir[ao]\b/;
/** "A segunda", quando nenhuma das escolhas cai em uma segunda-feira. */
const LAST = /\b(?:ultim[ao]|outr[ao])\b|^(?:[ao] |n[ao] )?segund[ao](?: opcao)?\W*$/;
/** "Essa sexta", "sexta agora": a mais perto. */
const NEAREST = /\b(?:[nd]?(?:ess|est)[ae]|agora)\b/;

/**
 * Qual das escolhas a pessoa quis, na resposta à pergunta: "a do dia 12", "da noite", "a primeira".
 * Nulo se não deu para saber: pergunte de novo.
 */
export function answerTo(
  doubt: Doubt,
  reply: string,
  { now }: Pick<ReadOptions, "now">,
): number | null {
  const { choices } = doubt;
  // Na pergunta, as escolhas vão na ordem do calendário e do relógio.
  const [first = "", last = ""] = [choices.toSorted()[0], choices.toSorted().at(-1)];
  const isDay = first.includes("-");
  const said = plain(reply);
  const isNearest = isDay && NEAREST.test(said);
  const fits = choicesIn(doubt, reply, now);
  if (fits.length > 0) {
    // "Sexta", quando as duas são sextas: dito no dia seguinte à primeira, seria a outra.
    const later =
      isDay && !isNearest
        ? choicesIn(doubt, reply, { ...now, date: isoOf(parseIso(first) + 1) })
        : fits;
    const isSure = fits.length === 1 && later.every((index) => fits.includes(index));
    return isSure ? (fits[0] ?? null) : null;
  }
  if (FIRST.test(said)) return choices.indexOf(first);
  if (LAST.test(said)) return choices.indexOf(last);
  return isNearest ? choices.indexOf(first) : null;
}

/** As escolhas que servem para o que foi dito. */
function choicesIn({ choices, options }: Doubt, reply: string, now: ReadOptions["now"]): number[] {
  const isDay = options[0]?.day !== null;
  // Quem atende só de manhã também recebe "da noite" como resposta.
  const open = { from: "00:00", to: "23:59" };
  const { wanted, doubts } = readWhen(reply, { now, asked: isDay ? "day" : "time", open });
  // Quem responde "7" a "7h da manhã ou da noite?" não respondeu.
  const said = isDay ? wanted : [...wanted, ...doubts.flatMap((doubt) => doubt.options)];
  const isSaid = (choice: string) =>
    said.some(({ day, hours }) =>
      isDay ? day !== null && hasDay(day, choice) : hours !== null && hasTime(hours, choice),
    );
  return choices.flatMap((choice, index) => (isSaid(choice) ? [index] : []));
}
