"use client";

import { cn } from "cn";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { addDaysToDate } from "@/lib/time";
import type { Named } from "./setup";

export type AgendaView = "dia" | "semana";

export interface AgendaPlace {
  date: string;
  view: AgendaView;
  professionalId?: string;
}

const linkTo = ({ date, view, professionalId }: AgendaPlace) =>
  `/painel/agenda?${new URLSearchParams({
    data: date,
    ...(view === "semana" && { visao: view }),
    ...(professionalId && { profissional: professionalId }),
  })}` as Route;

const FIRST_DATE = "2000-01-01";

interface AgendaToolbarProps {
  place: AgendaPlace;
  today: string;
  /** De quem se pode ver a agenda. Um só: não há o que escolher. */
  professionals: Named[];
}

/** De quando e de quem é a agenda na tela. Fica no endereço: dá para guardar e mandar o link. */
export function AgendaToolbar({ place, today, professionals }: AgendaToolbarProps) {
  const router = useRouter();
  const [isMoving, startMoving] = useTransition();
  const { date, view, professionalId } = place;
  const step = view === "semana" ? 7 : 1;
  const go = (changes: Partial<AgendaPlace>) =>
    startMoving(() => router.push(linkTo({ ...place, ...changes })));
  const span = view === "semana" ? "Semana" : "Dia";
  /** Quem sai do campo não deixa nele uma data que a agenda não mostra. */
  const settleDate = (field: HTMLInputElement) => {
    if (field.value >= FIRST_DATE) return;
    // 05/05/28: para o navegador é o ano 28, e quem digitou quis dizer 2028.
    const meant = field.value.replace(/^00(?=[1-9]\d-)/, "20");
    const isDate = meant >= FIRST_DATE;
    field.value = isDate ? meant : date;
    if (isDate) go({ date: meant });
  };

  const dateRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const field = dateRef.current;
    // Pelo teclado, cada tecla já forma uma data: mexer no campo cortaria a digitação no meio.
    if (field && field !== document.activeElement) field.value = date;
  }, [date]);

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 transition-opacity",
        isMoving && "opacity-60",
      )}
    >
      <div className="flex items-center gap-1">
        <Button asChild variant="outline" size="icon">
          <Link href={linkTo({ ...place, date: addDaysToDate(date, -step) })}>
            <ChevronLeft size={20} />
            <span className="sr-only">{span} anterior</span>
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href={linkTo({ ...place, date: today })}>Hoje</Link>
        </Button>
        <Button asChild variant="outline" size="icon">
          <Link href={linkTo({ ...place, date: addDaysToDate(date, step) })}>
            <ChevronRight size={20} />
            <span className="sr-only">{span} seguinte</span>
          </Link>
        </Button>
      </div>
      <Input
        type="date"
        aria-label="Ir para o dia"
        className="h-11 w-40"
        ref={dateRef}
        defaultValue={date}
        onChange={({ target }) => {
          // Enquanto se digita o ano, o navegador entrega datas como 0002-01-01.
          if (target.value >= FIRST_DATE) go({ date: target.value });
        }}
        onKeyDown={({ key, currentTarget: field }) => {
          // Depois do ano, o Tab ainda para no calendário do próprio campo.
          const isDoneTyping = key === "Tab" || key === "Enter";
          if (isDoneTyping && field.value !== "") settleDate(field);
        }}
        onBlur={({ target }) => settleDate(target)}
      />
      <div role="group" aria-label="Mostrar" className="flex rounded-md border border-input p-0.5">
        {(["dia", "semana"] as const).map((each) => (
          <Link
            key={each}
            href={linkTo({ ...place, view: each })}
            aria-current={each === view || undefined}
            className={cn(
              "flex h-9.5 items-center rounded-sm px-3.5 text-sm font-semibold transition-colors",
              each === view ? "bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {each === "dia" ? "Dia" : "Semana"}
          </Link>
        ))}
      </div>
      {professionals.length > 1 && (
        <Select
          aria-label="Profissional"
          className="h-11 min-w-44 max-sm:flex-1"
          value={professionalId ?? ""}
          onChange={({ target }) => go({ professionalId: target.value || undefined })}
        >
          {view === "dia" && <option value="">Todos os profissionais</option>}
          {professionals.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}
