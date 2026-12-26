"use client";

import type { Failure } from "@/components/api/call-api";
import { VISIT_OVER } from "@/components/api/session";
import { useRequest } from "@/components/api/use-request";

interface LeaveOptions {
  /** Recarrega: as páginas que a aba guarda têm o nome e as escolhas de quem estava antes. */
  startsOver: boolean;
}

/** "Não é você?": encerra a visita. */
export function useLeave(slug: string, { startsOver }: LeaveOptions) {
  const { send, problem } = useRequest({ refreshes: !startsOver });
  const leave = () =>
    send({
      method: "DELETE",
      url: `/api/public/${slug}/visit`,
      onDone: () => startsOver && window.location.reload(),
    });
  return { leave, problem };
}

/** A visita dura uma hora. Se venceu no caminho, a página se atualiza e volta a pedir o celular. */
export const isVisitOver = ({ code }: Failure): boolean => code === VISIT_OVER;
