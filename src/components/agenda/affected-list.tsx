"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import type { AgendaItem } from "@/components/api/schemas";
import { formatDayAndTime } from "@/lib/format";
import { AppointmentDialog } from "./appointment-dialog";
import type { AgendaSetup } from "./setup";

interface AffectedListProps {
  appointments: AgendaItem[];
  setup: AgendaSetup;
  /** O que mudou: "Estes horários ficaram dentro do bloqueio". */
  reason: string;
}

/**
 * Quem ficou marcado onde não seria mais atendido. O sistema não desmarca ninguém: mostra quem
 * são, e a equipe decide um por um, sem sair da tela.
 */
export function AffectedList({ appointments, setup, reason }: AffectedListProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [settledIds, setSettledIds] = useState<string[]>([]);
  const { timezone } = setup;
  return (
    <div>
      <p className="rounded-md bg-highlight px-3 py-2.5 text-pretty text-highlight-foreground">
        <strong>{reason}</strong> Eles continuam valendo: remarque ou cancele cada um.
      </p>
      <ul role="list" aria-label="Horários atingidos" className="mt-3 divide-y border-y">
        {appointments.map(({ id, customerName, startsAt, serviceName, professionalName }) => (
          <li key={id} className="relative py-2.5 hover:bg-muted">
            <button
              type="button"
              onClick={() => setOpenId(id)}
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
      {openId && (
        <AppointmentDialog
          key={openId}
          id={openId}
          setup={setup}
          onClose={() => setOpenId(null)}
          onSettled={() => setSettledIds((ids) => [...ids, openId])}
        />
      )}
    </div>
  );
}
