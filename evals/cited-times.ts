import { plain } from "@/lib/plain-text";
import { weekdayOf } from "@/lib/time";
import { findDates } from "@/lib/when";

// Os dias e as horas que um texto cita. Texto "simples" é o que passou por `plain`.

const HOUR = "(?:\\d{1,2}|uma|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)";
export const SAYS_TIME = new RegExp(
  [
    "\\b\\d{1,2}:\\d{2}\\b|\\b\\d{1,2} ?h",
    `\\b(?:as|pelas|umas|das|ate) ${HOUR}\\b`,
    `\\b${HOUR}(?: e meia)? d[ae] (?:manha|tarde|noite)\\b`,
    "\\bmeio dia\\b|\\bmeia noite\\b",
  ].join("|"),
);
export const SAYS_DAY = new RegExp(
  [
    "\\b(?:hoje|hj|amanha|ontem|agora|semana|mes|feira|feriado)\\b",
    "\\b(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)\\b",
    "\\bdia \\d|\\b\\d{1,2}\\/\\d|\\b\\d{1,2} de [a-z]+",
  ].join("|"),
);

export const isAboutTime = (clause: string): boolean =>
  [SAYS_DAY, SAYS_TIME, /\b(?:agenda|horario|vaga)\b/].some((cue) => cue.test(clause));

const WEEKDAY = "(segunda|terca|quarta|quinta|sexta|sabado|domingo)";
/** "Hoje" fica de fora: "como posso ajudar hoje?" não marca dia nenhum. */
const DAY_WORDS = new RegExp(
  `\\b(?:depois de amanha|amanha|${WEEKDAY}s?)\\b(?! (?:via|vez|opcao|parcela|sessao)\\b)`,
  "g",
);
export const dayWordsIn = (text: string): string[] =>
  [...plain(text).matchAll(DAY_WORDS)].map(([word]) => word);

/** Os dias da semana de que se fala, também por "amanhã", "05/03" e "aos sábados". */
export const weekdaysIn = (text: string, today: string): number[] =>
  [...findDates(text.replace(new RegExp(`\\b${WEEKDAY}s\\b`, "g"), "$1"), today)].map(weekdayOf);

const pad = (part: number | string): string => String(part).padStart(2, "0");
export const clockOf = (minutes: number): string =>
  `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
export const shortDate = (date: string): string => date.split("-").slice(1).reverse().join("/");

/** "15h", "15h30", "15:30" e "às 15", como HH:MM. */
export const clocksIn = (text: string): string[] =>
  [
    ...plain(text).matchAll(
      /\b(\d{1,2})(?::(\d{2})| ?h(?:oras?|rs|s)? ?(\d{2})?\b)|\bas (\d{1,2})\b/g,
    ),
  ]
    .map(([, hour, minutes, after, bare]) => [Number(hour ?? bare), Number(minutes ?? after ?? 0)])
    .filter(([hour = 24, minutes = 60]) => hour < 24 && minutes < 60)
    .map(([hour = 0, minutes = 0]) => `${pad(hour)}:${pad(minutes)}`);

/** Quem escreveu "às 4" pode ouvir "às 16h". */
export const bothHalves = (clock: string): string[] => {
  const [hour = 0, minutes = 0] = clock.split(":").map(Number);
  return hour < 12 ? [clock, `${pad(hour + 12)}:${pad(minutes)}`] : [clock];
};

export const datesIn = (text: string): string[] =>
  [...text.matchAll(/\b(\d{1,2})\/(\d{1,2})\b/g)].map(([, day = "", month = ""]) =>
    [pad(day), pad(month)].join("/"),
  );
