"use client";

import { cn } from "cn";
import { Check, CircleQuestionMark, UserX, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgendaItem } from "@/components/api/schemas";
import { formatDate, formatMinute, formatTime } from "@/lib/format";
import type { Range } from "@/lib/ranges";
import { localDate, minuteOfDay } from "@/lib/time";
import { useAgendaActions } from "./agenda-actions";
import type { TimeBlock } from "./block-dialog";
import {
  minutesOn,
  placeSideBySide,
  tallEnoughToTouch,
  visibleHours,
  type Placed,
} from "./board-layout";
import { canChange } from "./setup";
import { STATUS_LABELS } from "./status";

/**
 * Altura de uma hora, em rem. Com 6, um atendimento de 15 minutos cabe em uma linha e fica a 24 px
 * do seguinte, o mínimo da WCAG para o dedo não pegar o vizinho.
 */
const HOUR_REM = 6;
/** Tocar em um vazio propõe o quarto de hora mais próximo acima do toque. */
const SNAP_MINUTES = 15;

export interface BoardProfessional {
  id: string;
  name: string;
  active: boolean;
  days: {
    date: string;
    working: { startsAt: Date; endsAt: Date }[];
    availableMinutes: number;
    bookedMinutes: number;
  }[];
}

interface AgendaBoardProps {
  professionals: BoardProfessional[];
  appointments: AgendaItem[];
  blocks: TimeBlock[];
  /** Colunas por profissional, em um dia; ou por dia, de um profissional. */
  by: "professional" | "day";
  now: Date;
}

interface Column {
  key: string;
  date: string;
  professionalId: string;
  title: string;
  /** Para onde o título leva: a semana deste profissional, ou o dia. */
  href: string;
  detail: string;
  isToday: boolean;
  working: Range[];
  blocks: (TimeBlock & Range)[];
  appointments: Placed<AgendaItem & Range>[];
}

/** O quadro da agenda. O que foi cancelado não ocupa lugar: fica em uma lista à parte. */
export function AgendaBoard({ professionals, appointments, blocks, by, now }: AgendaBoardProps) {
  const { setup } = useAgendaActions();
  const { timezone } = setup;
  const today = localDate(now, timezone);

  const columns = useMemo(
    () =>
      professionals.flatMap(({ id, name, days }) =>
        days.map(({ date, working, availableMinutes, bookedMinutes }): Column => {
          const inDay = <Item extends { startsAt: Date; endsAt: Date }>(item: Item) => ({
            ...item,
            ...minutesOn(date, item, timezone),
          });
          const isVisible = ({ start, end }: Range) => start < end;
          return {
            key: `${id}:${date}`,
            date,
            professionalId: id,
            title: by === "professional" ? name : formatDate(date, "short").replace("-feira", ""),
            href:
              by === "professional"
                ? `/painel/agenda?data=${date}&visao=semana&profissional=${id}`
                : `/painel/agenda?data=${date}&profissional=${id}`,
            detail: describeDay(availableMinutes, bookedMinutes, working.length > 0),
            isToday: date === today,
            working: working.map(inDay).map(({ start, end }) => ({ start, end })),
            blocks: blocks
              .filter(({ professionalId }) => professionalId === null || professionalId === id)
              .map(inDay)
              .filter(isVisible),
            appointments: placeSideBySide(
              appointments
                .filter(
                  ({ professionalId, status }) => professionalId === id && status !== "cancelled",
                )
                .map(inDay)
                .filter(isVisible)
                .map(tallEnoughToTouch),
            ),
          };
        }),
      ),
    [professionals, appointments, blocks, by, timezone, today],
  );
  const hours = visibleHours(
    columns.flatMap((column) => [...column.working, ...column.appointments]),
  );
  const nowMinute = minuteOfDay(now, timezone);
  const scrollRef = useInitialScroll(columns, hours, nowMinute);

  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label="Quadro da agenda"
      tabIndex={0}
      className="max-h-[calc(100dvh-9rem)] min-h-96 overflow-auto overscroll-x-contain rounded-lg border lg:max-h-[calc(100dvh-6rem)]"
    >
      <div
        className="grid min-w-full"
        style={{ gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(8.5rem, 1fr))` }}
      >
        <div className="sticky top-0 left-0 z-20 border-b bg-background" />
        {columns.map((column) => (
          <ColumnHeading
            key={column.key}
            column={column}
            isMarked={by === "day" && column.isToday}
          />
        ))}
        <HourAxis hours={hours} />
        {columns.map((column) => (
          <ColumnBody key={column.key} column={column} hours={hours} nowMinute={nowMinute} />
        ))}
      </div>
    </div>
  );
}

function describeDay(available: number, booked: number, isOpen: boolean): string {
  if (!isOpen) return "Não atende";
  if (available === 0) return "Bloqueado";
  return `${Math.round((booked / available) * 100)}% ocupado`;
}

/** Abre no que interessa: hoje e um pouco antes de agora. */
function useInitialScroll(columns: Column[], hours: Range, nowMinute: number) {
  const ref = useRef<HTMLDivElement>(null);
  const todayIndex = columns.findIndex(({ isToday }) => isToday);
  const target = useRef({ todayIndex, minute: nowMinute - 60 - hours.start * 60 });
  useEffect(() => {
    const board = ref.current;
    const { todayIndex, minute } = target.current;
    if (!board || todayIndex === -1) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const headings = board.querySelectorAll("[data-coluna]");
    const leftOf = (index: number) => headings[index]?.getBoundingClientRect().left ?? 0;
    board.scrollTo({
      top: Math.max(0, (minute / 60) * HOUR_REM * rem),
      left: leftOf(todayIndex) - leftOf(0),
    });
    // Só ao abrir: a atualização automática não pode tirar a pessoa de onde ela está.
  }, []);
  return ref;
}

interface ColumnHeadingProps {
  column: Column;
  /** Destaca o dia de hoje entre os da semana. */
  isMarked: boolean;
}

function ColumnHeading({ column: { key, title, href, detail }, isMarked }: ColumnHeadingProps) {
  return (
    <div
      data-coluna
      className="sticky top-0 z-10 min-w-0 border-b border-l bg-background px-2 py-1.5"
    >
      <h2 id={key} className="truncate font-semibold">
        <Link
          href={href as "/painel/agenda"}
          className={cn("underline-offset-4 hover:underline", isMarked && "underline decoration-2")}
        >
          {title}
        </Link>
      </h2>
      <p className="truncate text-sm text-muted-foreground">{detail}</p>
    </div>
  );
}

const topOf = (minute: number, { start }: Range): string =>
  `${((minute - start * 60) / 60) * HOUR_REM}rem`;
const heightOf = ({ start, end }: Range): string => `${((end - start) / 60) * HOUR_REM}rem`;
const boardHeight = ({ start, end }: Range): string => `${(end - start) * HOUR_REM}rem`;

function HourAxis({ hours }: { hours: Range }) {
  return (
    <div
      aria-hidden
      className="sticky left-0 z-10 bg-background text-sm text-muted-foreground tabular-nums"
      style={{ height: boardHeight(hours) }}
    >
      {Array.from({ length: hours.end - hours.start }, (_, index) => (
        <span
          key={index}
          className={cn("absolute right-2", index > 0 ? "-translate-y-1/2" : "pt-0.5")}
          style={{ top: `${index * HOUR_REM}rem` }}
        >
          {formatMinute((hours.start + index) * 60)}
        </span>
      ))}
    </div>
  );
}

interface ColumnBodyProps {
  column: Column;
  hours: Range;
  nowMinute: number;
}

function ColumnBody({ column, hours, nowMinute }: ColumnBodyProps) {
  const { setup, open } = useAgendaActions();
  const { key, date, professionalId, isToday, working, blocks, appointments } = column;
  return (
    <div className="relative border-l bg-muted" style={{ height: boardHeight(hours) }}>
      {working.map((range) => (
        <div
          key={range.start}
          className="absolute inset-x-0 bg-background"
          style={{ top: topOf(range.start, hours), height: heightOf(range) }}
        />
      ))}
      <div
        aria-hidden
        className="absolute inset-0 bg-[linear-gradient(var(--border)_1px,transparent_1px)]"
        style={{ backgroundSize: `100% ${HOUR_REM}rem` }}
      />
      {canChange(setup, professionalId) &&
        setup.professionals.some(({ id }) => id === professionalId) && (
          <EmptySlots
            hours={hours}
            onPick={(minute) =>
              open({
                kind: "booking",
                prefill: { date, professionalId, time: formatMinute(minute) },
              })
            }
          />
        )}
      {blocks.map((block) => (
        <button
          key={block.id}
          type="button"
          onClick={() => open({ kind: "block", block })}
          className="absolute inset-x-0 cursor-pointer overflow-hidden border-y border-input/50 bg-muted bg-[repeating-linear-gradient(135deg,transparent_0_0.375rem,var(--border)_0.375rem_0.75rem)] px-2 py-0.5 text-left text-sm -outline-offset-2"
          style={{
            top: topOf(Math.max(block.start, hours.start * 60), hours),
            height: heightOf({
              start: Math.max(block.start, hours.start * 60),
              end: Math.max(Math.min(block.end, hours.end * 60), hours.start * 60),
            }),
          }}
        >
          <span className="sticky top-0 rounded-sm bg-muted px-1 font-semibold wrap-anywhere">
            <span className="sr-only">Bloqueado: </span>
            {block.reason ?? "Bloqueado"}
          </span>
        </button>
      ))}
      <ol role="list" aria-labelledby={key}>
        {appointments.map((appointment) => (
          <AppointmentBox key={appointment.id} appointment={appointment} hours={hours} />
        ))}
      </ol>
      {isToday && nowMinute >= hours.start * 60 && nowMinute < hours.end * 60 && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 h-0.5 bg-foreground before:absolute before:-top-0.75 before:-left-1 before:size-2 before:rounded-full before:bg-foreground"
          style={{ top: topOf(nowMinute, hours) }}
        />
      )}
    </div>
  );
}

/** Só para quem usa mouse ou toque: pelo teclado, o caminho é o botão "Marcar horário". */
function EmptySlots({ hours, onPick }: { hours: Range; onPick: (minute: number) => void }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const minuteAt = (event: React.MouseEvent<HTMLDivElement>): number => {
    const { top, height } = event.currentTarget.getBoundingClientRect();
    const minutes = ((event.clientY - top) / height) * (hours.end - hours.start) * 60;
    return hours.start * 60 + Math.floor(minutes / SNAP_MINUTES) * SNAP_MINUTES;
  };
  return (
    <div
      aria-hidden
      data-testid="vazio"
      className="absolute inset-0 cursor-pointer"
      onClick={(event) => onPick(minuteAt(event))}
      onPointerMove={(event) => event.pointerType === "mouse" && setHovered(minuteAt(event))}
      onPointerLeave={() => setHovered(null)}
    >
      {hovered !== null && (
        <span
          className="pointer-events-none absolute inset-x-1 rounded-sm border border-dashed border-input bg-background px-1.5 text-sm leading-4.5 font-semibold tabular-nums"
          style={{
            top: topOf(hovered, hours),
            height: heightOf({ start: 0, end: SNAP_MINUTES }),
          }}
        >
          Marcar às {formatMinute(hovered)}
        </span>
      )}
    </div>
  );
}

interface AppointmentBoxProps {
  appointment: Placed<AgendaItem & Range>;
  hours: Range;
}

const LOOKS: Partial<Record<AgendaItem["status"], string>> = {
  pending_confirmation:
    "border-foreground/25 bg-highlight text-highlight-foreground hover:border-foreground",
  confirmed: "border-foreground/25 bg-booked hover:border-foreground",
  completed: "border-input bg-background hover:border-foreground",
  no_show: "border-input bg-background text-muted-foreground hover:border-foreground",
};

/** Cor sozinha não diz nada a quem não a distingue. O confirmado é o que não tem marca. */
const MARKS: Partial<Record<AgendaItem["status"], LucideIcon>> = {
  pending_confirmation: CircleQuestionMark,
  completed: Check,
  no_show: UserX,
};

function AppointmentBox({ appointment, hours }: AppointmentBoxProps) {
  const { setup, open } = useAgendaActions();
  const { id, status, startsAt, endsAt, customerName, serviceName, start, end, lane, lanes } =
    appointment;
  const { timezone } = setup;
  const name = customerName ?? "Cliente sem nome";
  const isShort = end - start < 30;
  const Mark = MARKS[status];
  return (
    <li
      className="absolute px-0.5 pb-0.5"
      style={{
        top: topOf(start, hours),
        height: heightOf({ start, end }),
        left: `${(lane / lanes) * 100}%`,
        width: `${100 / lanes}%`,
      }}
    >
      <button
        type="button"
        onClick={() => open({ kind: "appointment", id })}
        // Começa pelo que está escrito no bloco: é por ali que o chama quem comanda por voz.
        aria-label={`${formatTime(startsAt, timezone)} ${name}, ${serviceName}, até ${formatTime(endsAt, timezone)}, ${STATUS_LABELS[status]}`}
        className={cn(
          "flex size-full cursor-pointer gap-x-1.5 overflow-hidden rounded-md border px-1.5 text-left text-[0.8125rem] leading-4 -outline-offset-2 transition-colors",
          isShort ? "items-center" : "flex-col py-0.5",
          LOOKS[status],
        )}
      >
        <span className="flex max-w-full min-w-0 items-center gap-1">
          {Mark && <Mark size={14} className="shrink-0" />}
          <span className="tabular-nums">{formatTime(startsAt, timezone)}</span>{" "}
          <span className={cn("truncate font-semibold", status === "no_show" && "line-through")}>
            {name}
          </span>
        </span>{" "}
        <span className="max-w-full min-w-0 truncate">{serviceName}</span>
      </button>
    </li>
  );
}

const LEGEND = [
  { label: "Confirmado", look: "border border-foreground/25 bg-booked" },
  {
    label: "A confirmar",
    look: "border border-foreground/25 bg-highlight",
    icon: MARKS.pending_confirmation,
  },
  { label: "Concluído", look: "border border-input bg-background", icon: MARKS.completed },
  { label: "Faltou", look: "border border-input bg-background", icon: MARKS.no_show },
  {
    label: "Bloqueado",
    look: "border border-input/50 bg-[repeating-linear-gradient(135deg,transparent_0_0.25rem,var(--border)_0.25rem_0.5rem)]",
  },
  { label: "Fora do expediente", look: "border bg-muted" },
];

export function BoardLegend() {
  return (
    <ul
      role="list"
      aria-label="Legenda"
      className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-muted-foreground"
    >
      {LEGEND.map(({ label, look, icon: Icon }) => (
        <li key={label} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn("flex size-4.5 items-center justify-center rounded-sm", look)}
          >
            {Icon && <Icon size={12} className="text-foreground" />}
          </span>
          {label}
        </li>
      ))}
    </ul>
  );
}
