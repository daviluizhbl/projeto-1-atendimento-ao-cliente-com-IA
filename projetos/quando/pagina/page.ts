import { civilOf, clockOf, isoOf, monthBounds, parseClock, parseIso } from "../src/calendar.ts";
import { shiftMonth, weekdayOf, type Day } from "../src/calendar.ts";
import {
  accepts,
  describe,
  localNow,
  nationalHolidays,
  readWhen,
  settle,
  slotsThatFit,
  type Doubt,
  type Option,
  type Reading,
  type Slot,
} from "../src/index.ts";

const EXAMPLES = [
  "vcs tem horário às 7?",
  "terça ou quinta, lá pelas 10h",
  "tem vaga hj a tarde? se n tiver pode ser amnhã cedo",
  "qualquer dia da semana que vem, menos quarta",
  "queria mudar meu horário de quinta pra sexta, no mesmo horário",
  "daqui a 15 dias, às 9 e meia",
  "dia 31 de fevereiro às 15h",
  "trabalho até as 18h, só consigo depois disso",
  "tenho um casamento sábado, preciso cortar antes",
  "Não consigo ir quinta de manhã, pode ser sexta que vem depois das 15h?",
];

const MONTHS = [
  ...["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho"],
  ...["Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"],
];
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

const find = <Kind extends HTMLElement>(id: string): Kind => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Falta #${id} na página.`);
  return found as Kind;
};
const message = find<HTMLTextAreaElement>("message");
const [date, time] = [find<HTMLInputElement>("date"), find<HTMLInputElement>("time")];
const [opens, closes] = [find<HTMLInputElement>("opens"), find<HTMLInputElement>("closes")];
const asked = find<HTMLSelectElement>("asked");

/** O texto de fora entra sempre escapado. */
const safe = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

// ─── A agenda de exemplo ────────────────────────────────────────────────────

/** O mesmo dia e a mesma hora dão sempre o mesmo resultado. */
function isFree(day: Day, minute: number): boolean {
  let mixed = Math.imul(day * 1_440 + minute, 2_654_435_761);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 2_246_822_507);
  return ((mixed ^ (mixed >>> 13)) >>> 0) % 100 < 45;
}

function freeSlots(today: Day, now: number, from: number, to: number): Slot[] {
  const slots: Slot[] = [];
  for (let day = today; day < today + 60; day += 1) {
    if (weekdayOf(day) === 0) continue;
    for (let minute = from; minute < to; minute += 30) {
      if (day === today && minute < now) continue;
      if (isFree(day, minute)) slots.push({ date: isoOf(day), time: clockOf(minute) });
    }
  }
  return slots;
}

// ─── A folhinha ─────────────────────────────────────────────────────────────

type MarkKind = "wanted" | "unwanted" | "partly" | "current";

/** Um traço de caneta nunca sai igual ao outro. */
const LOOPS = [
  "M50 4C22 2 3 20 4 51C5 82 26 97 54 96C82 95 98 76 96 47C94 18 70 3 38 7",
  "M42 5C16 9 2 30 5 56C8 84 32 98 58 95C84 92 97 70 95 44C93 20 72 2 46 6",
  "M56 5C28 0 5 16 4 48C3 80 24 98 52 95C80 92 99 72 95 42C92 16 66 4 44 8",
];
const CROSS = "M18 20C38 42 60 62 84 82M82 18C62 40 40 60 16 84";
/** Só parte do dia não serve. */
const SLASH = "M80 18C62 40 40 60 18 84";
const BOX = "M6 8L95 5L93 94L8 95L7 3";

function strokeOf(kind: MarkKind, day: Day): string {
  if (kind === "wanted") return LOOPS[day % LOOPS.length] ?? "";
  if (kind === "current") return BOX;
  return kind === "unwanted" ? CROSS : SLASH;
}

const inDay = ({ day }: Option, iso: string): boolean =>
  day !== null &&
  iso >= day.from &&
  (day.to === null || iso <= day.to) &&
  (day.weekdays === null || day.weekdays.includes(weekdayOf(parseIso(iso))));

/** O que riscar em um dia. Recusar só a manhã é um risco; o dia inteiro, um xis. */
function marksOn(reading: Reading, iso: string): MarkKind[] {
  const marks: MarkKind[] = [];
  const refusals = reading.unwanted.filter((option) => inDay(option, iso));
  if (refusals.some(({ hours }) => hours === null)) marks.push("unwanted");
  else if (reading.wanted.some((option) => inDay(option, iso))) marks.push("wanted");
  else if (refusals.length > 0) marks.push("partly");
  if (reading.current.some((option) => option.day?.from === option.day?.to && inDay(option, iso)))
    marks.push("current");
  return marks;
}

const SPOKEN: Record<MarkKind, string> = {
  wanted: "pedido",
  unwanted: "recusado",
  partly: "recusado em parte",
  current: "horário que já tem",
};

/** Os dias seguidos da mesma semana ficam dentro de uma volta só. */
function runLength(iso: string, reading: Reading, last: Day): number {
  const day = parseIso(iso);
  let length = 1;
  while (
    weekdayOf(day + length) !== 0 &&
    day + length <= last &&
    marksOn(reading, isoOf(day + length)).includes("wanted")
  ) {
    length += 1;
  }
  return length;
}

function monthTable(year: number, month: number, today: Day, reading: Reading): string {
  const [first, last] = monthBounds(year, month);
  const holidays = new Map(nationalHolidays(year).map(({ date: on, name }) => [on, name]));
  const rows: string[] = [];
  let cells = "<td></td>".repeat(weekdayOf(first));
  let looped = -1;
  for (let day = first; day <= last; day += 1) {
    const iso = isoOf(day);
    const marks = day < today ? [] : marksOn(reading, iso);
    const isRed = weekdayOf(day) === 0 || holidays.has(iso);
    const strokes = marks.map((kind) => {
      if (kind !== "wanted") return stroke(kind, day, 1);
      if (day <= looped) return "";
      const length = runLength(iso, reading, last);
      looped = day + length - 1;
      return stroke(kind, day, length);
    });
    const names = [
      ...(isRed ? ["red"] : []),
      ...(day < today ? ["gone"] : []),
      ...(day === today ? ["today"] : []),
    ];
    const spoken = marks.map((kind) => SPOKEN[kind]).join(", ");
    cells += `<td${names.length ? ` class="${names.join(" ")}"` : ""}>${civilOf(day).dayOfMonth}${spoken ? `<span class="sr"> ${spoken}</span>` : ""}${strokes.join("")}</td>`;
    if (weekdayOf(day) === 6 || day === last) {
      rows.push(`<tr>${cells}</tr>`);
      cells = "";
    }
  }
  const head = WEEKDAYS.map(
    (name, index) => `<th scope="col"${index === 0 ? ' class="red"' : ""}>${name}</th>`,
  );
  const listed = [...holidays]
    .filter(([on]) => on.slice(0, 7) === isoOf(first).slice(0, 7))
    .map(([on, name]) => `<li>${Number(on.slice(8))} ${name}</li>`);
  return `<div class="month"><strong>${MONTHS[month - 1]} <span>${year}</span></strong>
    <table><thead><tr>${head.join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>
    <ul>${listed.join("")}</ul></div>`;
}

const stroke = (kind: MarkKind, day: Day, length: number): string =>
  `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style="width:calc(${length * 100}% - 2px)"><path d="${strokeOf(kind, day)}"/></svg>`;

/** O mês de hoje e o seguinte; se o que se pediu está mais longe, o mês dele e o seguinte. */
function monthsToShow(today: Day, reading: Reading): [year: number, month: number][] {
  const days = [...reading.wanted, ...reading.current]
    .flatMap(({ day }) => (day ? [parseIso(day.from)] : []))
    .filter((day) => day >= today);
  const { year, month } = civilOf(today);
  const next = shiftMonth(year, month, 1);
  const [, lastShown] = monthBounds(...next);
  const farthest = Math.max(today, ...days);
  if (farthest <= lastShown) return [[year, month], next];
  const far = civilOf(farthest);
  return [
    [year, month],
    [far.year, far.month],
  ];
}

// ─── A leitura ──────────────────────────────────────────────────────────────

/** As respostas já dadas, pelo texto em dúvida. Mudou a mensagem, começam de novo. */
let answers: { key: string; index: number }[] = [];
const keyOf = ({ kind, text }: Doubt): string => `${kind} ${text}`;

function settled(reading: Reading): Reading {
  return answers.reduce((current, { key, index }) => {
    const doubt = current.doubts.find((other) => keyOf(other) === key);
    return doubt ? settle(current, doubt, index) : current;
  }, reading);
}

function understood(reading: Reading, today: string): string {
  const { wanted, unwanted, current, prefers, keeps } = reading;
  const listed = (options: readonly Option[]) =>
    options.map((option) => safe(describe(option, { today }))).join("<br>");
  const lines: [name: string, text: string][] = [];
  if (wanted.length > 0) lines.push(["Quer", listed(wanted)]);
  if (unwanted.length > 0) lines.push(["Não serve", listed(unwanted)]);
  if (current.length > 0) lines.push(["Já tem", listed(current)]);
  if (prefers) lines.push(["Prefere", prefers === "earliest" ? "o mais cedo" : "o último"]);
  if (keeps.day && !current.some(({ day }) => day)) lines.push(["Mantém", "o mesmo dia"]);
  if (keeps.hours && !current.some(({ hours }) => hours)) lines.push(["Mantém", "a mesma hora"]);
  if (lines.length === 0) return `<p class="none">Nenhum dia nem hora por enquanto.</p>`;
  return `<dl>${lines.map(([name, text]) => `<dt>${name}</dt><dd>${text}</dd>`).join("")}</dl>`;
}

function question(doubt: Doubt, today: string): string {
  const buttons = doubt.options
    .map((option, index) => ({ option, index }))
    .toSorted((a, b) => (doubt.choices[a.index] ?? "").localeCompare(doubt.choices[b.index] ?? ""))
    .map(
      ({ option, index }) =>
        `<button type="button" data-index="${index}">${safe(describe(option, { today }))}</button>`,
    );
  const isAnswerable = doubt.options.length > 1;
  return `<div class="ask"><p>${safe(doubt.question)}</p>${isAnswerable ? `<div>${buttons.join("")}</div>` : ""}</div>`;
}

function highlighted(text: string, { mentions }: Reading): string {
  let [html, at] = ["", 0];
  for (const { start, end, role } of mentions) {
    html += `${safe(text.slice(at, start))}<mark data-role="${role}">${safe(text.slice(start, end))}</mark>`;
    at = end;
  }
  // A linha vazia do fim só ocupa altura se houver algo nela.
  return `${html}${safe(text.slice(at))}\u200b`;
}

const MOST_DAYS = 3;
const MOST_TIMES = 6;

function offered(reading: Reading, slots: readonly Slot[], today: string): string {
  const days = new Map<string, Slot[]>();
  for (const slot of slotsThatFit(reading, slots)) {
    days.set(slot.date, [...(days.get(slot.date) ?? []), slot]);
  }
  return [...days]
    .slice(0, MOST_DAYS)
    .map(([on, free], index) => {
      const name = describe({ day: { from: on, to: on, weekdays: null }, hours: null }, { today });
      const times = free
        .slice(0, MOST_TIMES)
        .map(({ time: at }, i) => `<span${index + i === 0 ? ' class="first"' : ""}>${at}</span>`);
      const more = free.length - times.length;
      return `<li><h3>${name}</h3><div>${times.join("")}${more > 0 ? `<i>e mais ${more}</i>` : ""}</div></li>`;
    })
    .join("");
}

function render(): void {
  message.style.height = "auto";
  message.style.height = `${message.scrollHeight}px`;
  const isReady = [date, time, opens, closes].every((input) => input.value !== "");
  if (!isReady || opens.value >= closes.value) return;
  const [now, today] = [{ date: date.value, time: time.value }, parseIso(date.value)];
  const closing = parseClock(closes.value);
  const raw = readWhen(message.value, {
    now,
    asked: asked.value === "" ? undefined : (asked.value as "day" | "time"),
    open: { from: opens.value, to: clockOf(closing - 1) },
  });
  const reading = settled(raw);

  find("back").innerHTML = highlighted(message.value, raw);
  const [doubt] = reading.doubts;
  find("read").innerHTML = understood(reading, now.date) + (doubt ? question(doubt, now.date) : "");
  for (const button of find("read").querySelectorAll("button")) {
    button.addEventListener("click", () => {
      if (doubt) answers.push({ key: keyOf(doubt), index: Number(button.dataset["index"]) });
      render();
      message.focus({ preventScroll: true });
    });
  }

  find("months").innerHTML = monthsToShow(today, reading)
    .map(([year, month]) => monthTable(year, month, today, reading))
    .join("");

  const slots = freeSlots(today, parseClock(now.time), parseClock(opens.value), closing);
  const count = slots.filter((slot) => accepts(reading, slot)).length;
  find("free-count").textContent =
    count === 0
      ? `Nenhum dos ${slots.length} livres nos próximos 60 dias serve.`
      : `${count} de ${slots.length} livres nos próximos 60 dias.`;
  find("free").innerHTML = offered(reading, slots, now.date);
  find("json").textContent = JSON.stringify(reading, null, 2);
}

function start(): void {
  const now = localNow("America/Sao_Paulo");
  date.value ||= now.date;
  time.value ||= now.time;
  find("chips").innerHTML = EXAMPLES.map(
    (text) => `<button type="button">${safe(text)}</button>`,
  ).join("");
  find("chips").addEventListener("click", ({ target }) => {
    if (!(target instanceof HTMLButtonElement)) return;
    message.value = target.textContent ?? "";
    answers = [];
    render();
  });
  message.addEventListener("input", () => {
    answers = [];
  });
  for (const field of [message, date, time, opens, closes, asked]) {
    field.addEventListener("input", render);
  }
  new ResizeObserver(() => {
    message.style.height = "auto";
    message.style.height = `${message.scrollHeight}px`;
  }).observe(document.body);
  render();
}

start();
