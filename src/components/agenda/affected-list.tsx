"use client";

import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AgendaItem } from "@/components/api/schemas";
import { useAnnounce } from "@/components/notices";
import { useDialog } from "@/components/use-dialog";
import { useIsHere } from "@/components/use-is-here";
import { formatDayAndTime } from "@/lib/format";
import { AppointmentDialog } from "./appointment-dialog";
import type { AgendaSetup } from "./setup";

interface AffectedListProps {
  appointments: AgendaItem[];
  setup: AgendaSetup;
  /** O que mudou: "Estes horários ficaram dentro do bloqueio". */
  reason: string;
}

/** Quem já saiu da tela não vê a lista: um aviso conta que alguém ficou de fora. */
export function useTellIfGone(): (reason: string) => void {
  const announce = useAnnounce();
  const isHere = useIsHere();
  return useCallback(
    (reason) => {
      if (isHere()) return;
      announce(`${reason} Eles continuam valendo: veja na agenda.`, { stays: true });
    },
    [announce, isHere],
  );
}

/** Quem ficou de fora com o que se salvou por último nesta tela. Ninguém: a lista sai. */
export function useAffected(setup: AgendaSetup | null) {
  const [last, setLast] = useState({ reason: "", appointments: [] as AgendaItem[], count: 0 });
  const tellIfGone = useTellIfGone();
  const show = (reason: string, appointments: AgendaItem[]) => {
    setLast(({ count }) => ({ reason, appointments, count: count + 1 }));
    if (appointments.length > 0) tellIfGone(reason);
  };
  const { count, ...rest } = last;
  const list = setup && rest.appointments.length > 0 && (
    <AffectedList key={count} {...rest} setup={setup} />
  );
  return { list, show };
}

/**
 * Quem ficou marcado onde não seria mais atendido. O sistema não desmarca ninguém: mostra quem
 * são, e a equipe decide um por um, sem sair da tela.
 */
export function AffectedList({ appointments, setup, reason }: AffectedListProps) {
  const { current, open, close } = useDialog<{ id: string }>();
  const [settledIds, setSettledIds] = useState<string[]>([]);
  const { timezone } = setup;
  const explanation = useRef<HTMLParagraphElement>(null);
  const isIntroduced = useRef(false);

  // Aparece longe do botão que salvou, às vezes fora da tela. Uma vez só: o Next guarda a página
  // de onde se sai, e quem volta a ela já leu.
  useEffect(() => {
    if (isIntroduced.current) return;
    isIntroduced.current = true;
    explanation.current?.scrollIntoView({ block: "nearest" });
    explanation.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div data-only-here>
      <p
        ref={explanation}
        tabIndex={-1}
        className="scroll-my-24 rounded-md bg-highlight px-3 py-2.5 text-pretty text-highlight-foreground"
      >
        <strong>{reason}</strong> Eles continuam valendo: remarque ou cancele cada um.
      </p>
      <ul role="list" aria-label="Horários atingidos" className="mt-3 divide-y border-y">
        {appointments.map(({ id, customerName, startsAt, serviceName, professionalName }) => (
          <li key={id} className="relative py-2.5 hover:bg-muted">
            <button
              type="button"
              onClick={() => open({ id })}
              className="flex w-full cursor-pointer items-baseline justify-between gap-3 text-left -outline-offset-2 after:absolute after:inset-0"
            >
              <span className="min-w-0 font-semibold wrap-anywhere underline underline-offset-4">
                {customerName ?? "Cliente sem nome"}
              </span>
              {settledIds.includes(id) && (
                <span className="flex shrink-0 items-center gap-1 text-sm">
                  <Check size={16} aria-hidden />
                  Resolvido
                </span>
              )}
            </button>
            <p className="text-sm wrap-anywhere text-muted-foreground">
              {formatDayAndTime(startsAt, timezone)} · {serviceName} · {professionalName}
            </p>
          </li>
        ))}
      </ul>
      {current && (
        <AppointmentDialog
          key={current.id}
          id={current.id}
          setup={setup}
          onClose={close}
          onSettled={() => setSettledIds((ids) => [...ids, current.id])}
        />
      )}
    </div>
  );
}
