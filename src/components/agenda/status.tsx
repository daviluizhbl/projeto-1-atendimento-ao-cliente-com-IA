import { cn } from "cn";
import type { AppointmentStatus } from "@/generated/prisma/enums";

export const STATUS_LABELS: Record<AppointmentStatus, string> = {
  pending_confirmation: "A confirmar",
  confirmed: "Confirmado",
  completed: "Concluído",
  no_show: "Faltou",
  cancelled: "Cancelado",
  rescheduled: "Remarcado",
};

/** Ainda vai acontecer, ou está acontecendo: dá para confirmar, remarcar e cancelar. */
export const isUpcoming = (status: AppointmentStatus): boolean =>
  status === "pending_confirmation" || status === "confirmed";

/** Não aconteceu: aparece riscado. */
export const fellThrough = (status: AppointmentStatus): boolean =>
  status === "cancelled" || status === "no_show" || status === "rescheduled";

/** A situação por extenso, com marca-texto quando espera por alguém da equipe. */
export function StatusLabel({ status }: { status: AppointmentStatus }) {
  return (
    <span
      className={cn(
        status === "pending_confirmation" &&
          "-mx-1.5 rounded-sm bg-highlight px-1.5 py-0.5 font-semibold text-highlight-foreground",
      )}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
