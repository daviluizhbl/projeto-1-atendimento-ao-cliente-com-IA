import { civilOf, isoOf, mondayOf, weekdayOf, type Day, type Minute } from "../src/calendar.ts";

// O caminho de volta: dado um dia e uma hora, os jeitos de dizê-los. É o que os testes de
// propriedade usam para escrever mensagens de que já sabem a resposta.

const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const SHORT_WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MONTHS = [
  ...["janeiro", "fevereiro", "março", "abril", "maio", "junho"],
  ...["julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
];
const NUMBERS = [
  ...["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez"],
  ...["onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito"],
  ...["dezenove", "vinte", "vinte e um", "vinte e dois", "vinte e três", "vinte e quatro"],
  ...["vinte e cinco", "vinte e seis", "vinte e sete", "vinte e oito", "vinte e nove", "trinta"],
  "trinta e um",
];
const HOURS = NUMBERS.map((name) => name.replace(/um$/, "uma").replace(/dois$/, "duas"));

const pad = (value: number): string => String(value).padStart(2, "0");

/** Os jeitos de dizer `day` sem dúvida nenhuma, dito em `today`. */
export function waysToSayDay(day: Day, today: Day): string[] {
  const { year, month, dayOfMonth } = civilOf(day);
  const [ahead, weekday] = [day - today, weekdayOf(day)];
  const [name, monthName] = [WEEKDAYS[weekday] ?? "", MONTHS[month - 1] ?? ""];
  const feira = weekday === 0 || weekday === 6 ? name : `${name}-feira`;
  const ordinal = dayOfMonth === 1 ? "1º" : String(dayOfMonth);
  const ways = [
    `${pad(dayOfMonth)}/${pad(month)}`,
    `dia ${dayOfMonth}/${month}`,
    `${pad(dayOfMonth)}/${pad(month)}/${year}`,
    `${pad(dayOfMonth)}/${pad(month)}/${year % 100}`,
    `${ordinal} de ${monthName}`,
    `dia ${ordinal} de ${monthName}`,
    `${NUMBERS[dayOfMonth]} de ${monthName}`,
    `${name}, ${ordinal} de ${monthName}`,
    `${feira} (${pad(dayOfMonth)}/${pad(month)})`,
    `${name} dia ${dayOfMonth} de ${monthName}`,
    isoOf(day),
  ];
  if (ahead === 0) ways.push("hoje", "hj", "hoje mesmo", `hoje, ${name}`, `hoje dia ${dayOfMonth}`);
  if (ahead === 1) ways.push("amanhã", "amanha", `amanhã, ${feira}`, `amanhã dia ${dayOfMonth}`);
  if (ahead === 2) ways.push("depois de amanhã", "daqui a dois dias");
  if (ahead >= 1 && ahead <= 6) {
    ways.push(
      name,
      feira,
      `na ${name}`,
      `essa ${name}`,
      `${name} agora`,
      `${name} dia ${dayOfMonth}`,
    );
    ways.push(`${SHORT_WEEKDAYS[weekday]} (${pad(dayOfMonth)}/${pad(month)})`);
  }
  if (ahead >= 0 && ahead < 28) ways.push(`dia ${dayOfMonth}`, `dia ${NUMBERS[dayOfMonth]}`);
  if (mondayOf(day) === mondayOf(today) + 7) {
    ways.push(`${name} da semana que vem`, `semana que vem na ${name}`);
    ways.push(`na próxima semana, ${feira}`, `${name} da próxima semana`);
  }
  if (ahead > 2 && ahead < 100 && ahead !== 8 && ahead !== 15) ways.push(`daqui a ${ahead} dias`);
  return ways;
}

/** Os jeitos de dizer `minute`. Ele é de cinco em cinco minutos, das 7h às 20h55. */
export function waysToSayTime(minute: Minute): string[] {
  const [hour, rest] = [Math.floor(minute / 60), minute % 60];
  const isMorning = hour < 12;
  const half = hour > 12 ? hour - 12 : hour;
  const period = isMorning ? "manhã" : hour < 18 ? "tarde" : "noite";
  const [article, halfArticle] = [hour === 1 ? "à" : "às", half === 1 ? "à" : "às"];
  const ways = [
    `${article} ${hour}:${pad(rest)}`,
    `${pad(hour)}:${pad(rest)}`,
    `${article} ${hour}h${pad(rest)}`,
    `${hour}h${pad(rest)}min`,
  ];
  // Sem "da manhã", 7 e 8 podem ser da noite: aí se escreve com dois dígitos.
  if (hour < 9) ways.splice(0, 4, `às ${pad(hour)}:${pad(rest)}`, `${pad(hour)}h${pad(rest)}`);
  if (hour === 12) {
    if (rest === 0) return [...ways, "ao meio-dia", "meio dia", "às 12"];
    return rest === 30 ? [...ways, "meio-dia e meia", "ao meio dia e meia"] : ways;
  }
  if (rest === 0) {
    ways.push(`${halfArticle} ${half} da ${period}`, `${HOURS[half]} da ${period}`);
    ways.push(`${half}h da ${period}`, `${half} horas da ${period}`);
    if (hour >= 9)
      ways.push(`às ${hour}`, `${hour}h`, `${hour}hs`, `as ${hour} hrs`, `${hour} horas`);
  }
  if (rest === 30) {
    ways.push(`${halfArticle} ${half} e meia da ${period}`, `${HOURS[half]} e meia da ${period}`);
  }
  if (rest > 0 && rest !== 30) ways.push(`${halfArticle} ${half} e ${rest} da ${period}`);
  if (rest >= 40) {
    const after = half === 12 ? 1 : half + 1;
    if (hour !== 11) {
      ways.push(`${60 - rest} pr${after === 1 ? "a" : "as"} ${HOURS[after]} da ${period}`);
    }
  }
  return ways;
}
