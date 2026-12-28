import { formatMinute } from "@/lib/format";
import type { Asked, Column, Visit } from "../demo/demo.ts";
import { escaped } from "./dom.ts";

// A folha do dia: uma coluna por profissional, e cada horário na altura da hora dele.

const HOUR = 60;
const [DEFAULT_FIRST, DEFAULT_LAST] = [9 * HOUR, 20 * HOUR];
/** Daqui para cima cabem duas linhas de texto. */
const TWO_LINES = 45;

const place = (from: number, until: number): string =>
  `style="--from:${from};--long:${until - from}"`;

/** O horário que a pergunta aberta mudaria, se ele for desta coluna. */
const isAskedHere = (asked: Asked | null, professional: string): asked is Asked =>
  asked?.professional === professional && (asked.kind === "book" || asked.kind === "reschedule");

function drawVisit(visit: Visit, asked: Asked | null): string {
  const { startMinute, endMinute, service, isVisitor, isUnconfirmed } = visit;
  const isLeaving = isVisitor && asked?.kind === "cancel";
  const kind = [
    "visit",
    isVisitor && "yours",
    isUnconfirmed && "unconfirmed",
    isLeaving && "leaving",
    endMinute - startMinute < 30 && "short",
  ];
  const name = isVisitor ? "Você" : visit.customer;
  const detail = isUnconfirmed ? "a confirmar" : service;
  return `<li class="${kind.filter(Boolean).join(" ")}" ${place(startMinute, endMinute)}>
    <b>${formatMinute(startMinute)} ${escaped(name)}</b>
    <span${endMinute - startMinute < TWO_LINES ? ' class="sr"' : ""}>${escaped(detail)}</span>
  </li>`;
}

function drawColumn(column: Column, asked: Asked | null, first: number, last: number): string {
  const { professional, shift, break: pause, visits } = column;
  const off = (from: number, until: number, label = "") =>
    until > from ? `<div class="off" ${place(from, until)}>${label}</div>` : "";
  const closed = shift
    ? off(first, shift.startMinute) +
      off(shift.endMinute, last) +
      (pause ? off(pause.startMinute, pause.endMinute, "almoço") : "")
    : off(first, last, "não atende");
  const ghost = isAskedHere(asked, professional)
    ? `<li class="visit ghost" ${place(asked.startMinute, asked.endMinute)}>
        <b>${formatMinute(asked.startMinute)} Você</b><span>falta o sim</span>
      </li>`
    : "";
  return `<div class="column">
    <h3>${escaped(professional.split(" ")[0] ?? "")}</h3>
    <div class="track">${closed}<ul>${visits.map((visit) => drawVisit(visit, asked)).join("")}${ghost}</ul></div>
  </div>`;
}

/** A primeira e a última hora da folha, cheias. No dia em que ninguém atende, as de sempre. */
export function hoursOf(columns: readonly Column[]): { first: number; last: number } {
  const shifts = columns.flatMap(({ shift }) => shift ?? []);
  if (shifts.length === 0) return { first: DEFAULT_FIRST, last: DEFAULT_LAST };
  return {
    first: Math.floor(Math.min(...shifts.map(({ startMinute }) => startMinute)) / HOUR) * HOUR,
    last: Math.ceil(Math.max(...shifts.map(({ endMinute }) => endMinute)) / HOUR) * HOUR,
  };
}

export function drawDay(columns: readonly Column[], asked: Asked | null): string {
  const { first, last } = hoursOf(columns);
  const hours = Array.from({ length: (last - first) / HOUR }, (_, index) => first + index * HOUR);
  const labels = hours.map(
    (minute) => `<span ${place(minute, minute + HOUR)}>${minute / HOUR}h</span>`,
  );
  return `<div class="hours" aria-hidden="true">${labels.join("")}</div>
    ${columns.map((column) => drawColumn(column, asked, first, last)).join("")}`;
}
