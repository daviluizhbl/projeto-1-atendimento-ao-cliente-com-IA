import { formatDuration } from "@/lib/format";
import type { PublicProfile } from "./setup";

type Notice = Pick<PublicProfile, "cancelMinNoticeMinutes" | "rescheduleMinNoticeMinutes">;

const deadline = (minutes: number): string =>
  minutes === 0 ? "até a hora marcada" : `até ${formatDuration(minutes)} antes`;

/** Até quando o cliente muda ou cancela sozinho, por extenso. */
export const changeRules = ({
  cancelMinNoticeMinutes: cancel,
  rescheduleMinNoticeMinutes: move,
}: Notice): string =>
  cancel === move
    ? `Dá para mudar ou cancelar por aqui ${deadline(cancel)}.`
    : `Dá para mudar por aqui ${deadline(move)}, e cancelar ${deadline(cancel)}.`;
