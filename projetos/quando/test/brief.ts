import type { DaySpan, HourSpan, Option, Reading, Weekday } from "../src/index.ts";

// Uma leitura em uma linha, para o esperado caber ao lado da frase. Dia é "05/03", faixa é
// "08/03-14/03", sem fim é "08/03-", e os dias da semana vêm entre colchetes. "Qualquer dia de
// hoje em diante" é "*". Hora é "15:00", "14:00-16:00" ou "~15:00". "!" é o que não serve, "@" é
// o horário que a pessoa já tem, e "?" é uma dúvida, com o que pode ser.

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"];

const shortDate = (date: string, year: string): string => {
  const [inYear, month, day] = date.split("-");
  return `${day}/${month}${inYear === year ? "" : `/${inYear}`}`;
};

function weekdaysName(weekdays: readonly Weekday[]): string {
  const [first, last] = [WEEKDAYS[weekdays[0] ?? 0], WEEKDAYS[weekdays.at(-1) ?? 0]];
  const isRun =
    weekdays.length > 2 && weekdays.every((day, i) => day === ((weekdays[0] ?? 0) + i) % 7);
  return `[${isRun ? `${first}-${last}` : weekdays.map((day) => WEEKDAYS[day]).join(",")}]`;
}

function dayName({ from, to, weekdays }: DaySpan, today: string): string {
  const year = today.slice(0, 4);
  const only = weekdays ? weekdaysName(weekdays) : "";
  if (from === to) return shortDate(from, year) + only;
  if (to === null) return from === today ? only || "*" : `${shortDate(from, year)}-${only}`;
  return `${shortDate(from, year)}-${shortDate(to, year)}${only}`;
}

const hoursName = ({ from, to, approximate }: HourSpan): string =>
  `${approximate ? "~" : ""}${from}${to === from ? "" : `-${to}`}`;

const optionName = ({ day, hours }: Option, today: string): string =>
  [day && dayName(day, today), hours && hoursName(hours)].filter(Boolean).join(" ");

export function brief(reading: Reading, today: string): string {
  const { wanted, unwanted, current, doubts, prefers, keeps } = reading;
  const named = (options: readonly Option[], mark = "") =>
    options.map((option) => mark + optionName(option, today)).join(" | ");
  const doubt = ({ kind, choices }: Reading["doubts"][number]) =>
    `?${kind}(${choices.map((choice) => (choice.includes("-") ? shortDate(choice, today.slice(0, 4)) : choice)).join(" ")})`;
  return [
    named(wanted),
    named(unwanted, "!"),
    named(current, "@"),
    prefers ?? "",
    keeps.day ? "mesmo dia" : "",
    keeps.hours ? "mesma hora" : "",
    ...doubts.map(doubt),
  ]
    .filter(Boolean)
    .join(" ; ");
}
