"use client";

import { Copy, Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOnLeave } from "@/components/use-on-leave";
import { formatMinute } from "@/lib/format";
import { parseInterval } from "@/lib/parse";
import { FieldProblem } from "./form";

const DAY_MINUTES = 24 * 60;

/** Da segunda ao domingo, como se lê uma semana de trabalho. */
const WEEK = [
  { weekday: 1, name: "Segunda-feira" },
  { weekday: 2, name: "Terça-feira" },
  { weekday: 3, name: "Quarta-feira" },
  { weekday: 4, name: "Quinta-feira" },
  { weekday: 5, name: "Sexta-feira" },
  { weekday: 6, name: "Sábado" },
  { weekday: 0, name: "Domingo" },
];

export interface WeekInterval {
  weekday: number;
  startMinute: number;
  endMinute: number;
  label?: string | null;
}

/** Turno e funcionamento não têm nome, e a API não o aceita. */
export const withoutLabel = ({ weekday, startMinute, endMinute }: WeekInterval) => ({
  weekday,
  startMinute,
  endMinute,
});

/** Um intervalo em edição, como a pessoa o digita. */
interface WeekRow {
  key: string;
  weekday: number;
  start: string;
  end: string;
  label: string;
}

let created = 0;
const newKey = (): string => `novo-${(created += 1)}`;

const toRow = (
  { weekday, startMinute, endMinute, label }: WeekInterval,
  index: number,
): WeekRow => ({
  key: `salvo-${index}`,
  weekday,
  start: formatMinute(startMinute),
  end: formatMinute(endMinute % DAY_MINUTES),
  label: label ?? "",
});

/** Uma lista de intervalos da semana, em edição. Até alguém mexer, ela é a que está salva. */
export function useWeekRows(saved: WeekInterval[]) {
  const [edited, setEdited] = useState<WeekRow[] | null>(null);
  const rows = edited ?? saved.map(toRow);
  const setRows = (change: (rows: WeekRow[]) => WeekRow[]) =>
    setEdited((last) => change(last ?? saved.map(toRow)));
  const forget = () => setEdited(null);
  useOnLeave(forget);
  /** Nulo se faltar preencher algum. */
  const read = () => {
    const intervals = rows.map(({ weekday, start, end, label }) => {
      const interval = parseInterval(start, end);
      return interval && { weekday, ...interval, label: label.trim() || null };
    });
    return intervals.every((interval) => interval !== null) ? intervals : null;
  };
  return { rows, setRows, read, forget, isEdited: edited !== null };
}

interface WeekList {
  /** O nome do campo na API, para o erro que vier dele. */
  name: string;
  /** "turno", "pausa": o que cada intervalo é. */
  noun: string;
  rows: WeekRow[];
  setRows: (change: (rows: WeekRow[]) => WeekRow[]) => void;
  isEdited: boolean;
  /** Com que horas nasce um intervalo novo. */
  starting: { start: string; end: string };
  /** Se cada intervalo leva um nome, como "Almoço". */
  isNamed?: boolean;
}

interface WeekEditorProps {
  lists: WeekList[];
  /** O que dizer do dia sem nada: "Fechado", "Não atende". */
  emptyDay: string;
}

export function WeekEditor({ lists, emptyDay }: WeekEditorProps) {
  const filled = WEEK.find(({ weekday }) => lists.some(({ rows }) => hasDay(rows, weekday)));
  const repeat = (weekday: number) =>
    lists.forEach(({ setRows }) => setRows((rows) => repeatDay(rows, weekday)));

  return (
    <div data-only-here={lists.some(({ isEdited }) => isEdited) || undefined}>
      <div className="divide-y border-y">
        {WEEK.map((day) => (
          <Day key={day.weekday} {...{ day, lists, emptyDay }} />
        ))}
      </div>
      {filled && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 -ml-3 px-3"
          onClick={() => repeat(filled.weekday)}
        >
          <Copy size={18} />
          Repetir {filled.name.toLowerCase()} nos outros dias
        </Button>
      )}
      {lists.map(({ name }) => (
        <FieldProblem key={name} name={name} />
      ))}
    </div>
  );
}

const hasDay = (rows: WeekRow[], weekday: number): boolean =>
  rows.some((row) => row.weekday === weekday);

const repeatDay = (rows: WeekRow[], from: number): WeekRow[] => {
  const model = rows.filter(({ weekday }) => weekday === from);
  return WEEK.flatMap(({ weekday }) =>
    model.map((row) => (weekday === from ? row : { ...row, weekday, key: newKey() })),
  );
};

interface DayProps extends WeekEditorProps {
  day: (typeof WEEK)[number];
}

function Day({ day: { weekday, name }, lists, emptyDay }: DayProps) {
  const id = useId();
  const isEmpty = !lists.some(({ rows }) => hasDay(rows, weekday));
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="grid gap-x-6 gap-y-1.5 py-3 sm:grid-cols-[8.5rem_minmax(0,1fr)]"
    >
      <p id={id} className="font-semibold sm:pt-2.5">
        {name}
      </p>
      <div className="grid gap-2">
        {isEmpty && <p className="text-muted-foreground sm:pt-2.5">{emptyDay}</p>}
        {lists.map((list) =>
          list.rows
            .filter((row) => row.weekday === weekday)
            .map((row) => (
              <IntervalRow
                key={row.key}
                {...{ list, row }}
                dayName={name}
                showNoun={lists.length > 1}
              />
            )),
        )}
        <div className="-ml-3 flex flex-wrap gap-x-1">
          {lists
            // Pausa só existe dentro de um turno.
            .filter((_, index) => index === 0 || !isEmpty)
            .map(({ name: listName, noun, setRows, starting }) => (
              <Button
                key={listName}
                variant="ghost"
                size="sm"
                className="px-3"
                aria-label={`Acrescentar ${noun}: ${name.toLowerCase()}`}
                onClick={() =>
                  setRows((rows) => [...rows, { ...starting, key: newKey(), weekday, label: "" }])
                }
              >
                <Plus size={18} />
                {noun.charAt(0).toUpperCase() + noun.slice(1)}
              </Button>
            ))}
        </div>
      </div>
    </div>
  );
}

/** No celular o toque no campo já abre o relógio, e o ícone roubaria o lugar da hora. */
const TIME_INPUT =
  "max-sm:flex-1 max-sm:px-2.5 sm:w-32 max-sm:[&::-webkit-calendar-picker-indicator]:hidden";

interface IntervalRowProps {
  list: WeekList;
  row: WeekRow;
  dayName: string;
  showNoun: boolean;
}

function IntervalRow({
  list: { noun, setRows, isNamed },
  row,
  dayName,
  showNoun,
}: IntervalRowProps) {
  const change = (changes: Partial<WeekRow>) =>
    setRows((rows) => rows.map((each) => (each.key === row.key ? { ...each, ...changes } : each)));
  const named = `${dayName}, ${noun}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {showNoun && (
        <span className="w-11 text-sm text-muted-foreground first-letter:uppercase">{noun}</span>
      )}
      <Input
        type="time"
        aria-label={`${named}, começa às`}
        value={row.start}
        onChange={(event) => change({ start: event.target.value })}
        className={TIME_INPUT}
      />
      <span className="text-muted-foreground">às</span>
      <Input
        type="time"
        aria-label={`${named}, termina às`}
        value={row.end}
        onChange={(event) => change({ end: event.target.value })}
        className={TIME_INPUT}
      />
      {isNamed && (
        <Input
          aria-label={`${named}, nome`}
          placeholder="Nome, como Almoço"
          maxLength={60}
          value={row.label}
          onChange={(event) => change({ label: event.target.value })}
          className="max-sm:order-last max-sm:basis-full sm:w-44"
        />
      )}
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Tirar: ${named}, ${row.start} às ${row.end}`}
        onClick={() => setRows((rows) => rows.filter(({ key }) => key !== row.key))}
      >
        <X size={18} />
      </Button>
    </div>
  );
}
