"use client";

import { CalendarOff, CalendarPlus } from "lucide-react";
import { createContext, useContext, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { AppointmentDialog } from "./appointment-dialog";
import { BlockDialog, NewBlockDialog, type TimeBlock } from "./block-dialog";
import { BookingDialog, type BookingPrefill } from "./booking-dialog";
import type { AgendaSetup } from "./setup";

type Open =
  | { kind: "booking"; prefill: BookingPrefill }
  | { kind: "appointment"; id: string }
  | { kind: "new-block"; date: string; professionalId?: string }
  | { kind: "block"; block: TimeBlock };

interface Actions {
  setup: AgendaSetup;
  open: (dialog: Open) => void;
}

const ActionsContext = createContext<Actions | null>(null);

/** Abre os diálogos da agenda de qualquer lugar dentro de `AgendaActions`. */
export function useAgendaActions(): Actions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error("useAgendaActions fora de AgendaActions.");
  return actions;
}

interface AgendaActionsProps {
  setup: AgendaSetup;
  /** Um agendamento para já mostrar aberto, quando se chega por um link até ele. */
  appointmentId?: string;
  children: React.ReactNode;
}

export function AgendaActions({ setup, appointmentId, children }: AgendaActionsProps) {
  const [current, setCurrent] = useState<Open | null>(
    appointmentId ? { kind: "appointment", id: appointmentId } : null,
  );
  const actions = useMemo(() => ({ setup, open: setCurrent }), [setup]);
  const close = () => setCurrent(null);

  return (
    <ActionsContext value={actions}>
      {children}
      {current?.kind === "booking" && (
        <BookingDialog setup={setup} prefill={current.prefill} onClose={close} />
      )}
      {current?.kind === "appointment" && (
        <AppointmentDialog key={current.id} id={current.id} setup={setup} onClose={close} />
      )}
      {current?.kind === "new-block" && (
        <NewBlockDialog
          setup={setup}
          date={current.date}
          professionalId={current.professionalId}
          onClose={close}
        />
      )}
      {current?.kind === "block" && (
        <BlockDialog setup={setup} block={current.block} onClose={close} />
      )}
    </ActionsContext>
  );
}

interface AgendaButtonsProps {
  /** O dia que está na tela. */
  date: string;
  professionalId?: string;
}

/** Marcar e bloquear, para quem pode mexer em alguma agenda. */
export function AgendaButtons({ date, professionalId }: AgendaButtonsProps) {
  const { setup, open } = useAgendaActions();
  if (setup.writes.kind === "none") return null;
  return (
    <>
      <Button variant="outline" onClick={() => open({ kind: "new-block", date, professionalId })}>
        <CalendarOff size={20} />
        Bloquear
      </Button>
      <Button onClick={() => open({ kind: "booking", prefill: { date, professionalId } })}>
        <CalendarPlus size={20} />
        Marcar horário
      </Button>
    </>
  );
}
