"use client";

import { useAgendaActions } from "./agenda-actions";

/** O nome do cliente em uma linha: tocar em qualquer ponto dela abre o agendamento. */
export function OpenAppointment({ id, children }: { id: string; children: React.ReactNode }) {
  const { open } = useAgendaActions();
  return (
    <button
      type="button"
      onClick={() => open({ kind: "appointment", id })}
      className="cursor-pointer text-left wrap-anywhere -outline-offset-2 after:absolute after:inset-0"
    >
      {children}
    </button>
  );
}
