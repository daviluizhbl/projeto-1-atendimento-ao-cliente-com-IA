"use client";

import { useRouter } from "next/navigation";
import type { Failure } from "@/components/api/call-api";
import { useRequest } from "@/components/api/use-request";

/** Recomeça do zero: as páginas que a aba guarda têm o nome e as escolhas de quem estava antes. */
export const startOver = (): void => window.location.reload();

/** "Não é você?": encerra a visita. `onDone` tira da tela o que era de quem estava antes. */
export function useLeave(slug: string, onDone: () => void) {
  const { send, problem } = useRequest();
  const leave = () => send({ method: "DELETE", url: `/api/public/${slug}/visit`, onDone });
  return { leave, problem };
}

/** A visita dura uma hora. Se venceu no caminho, a página volta a pedir o celular. */
export function useVisitCheck() {
  const router = useRouter();
  return ({ code }: Failure): boolean => {
    const isOver = code === "phone_verification_required";
    if (isOver) router.refresh();
    return isOver;
  };
}
