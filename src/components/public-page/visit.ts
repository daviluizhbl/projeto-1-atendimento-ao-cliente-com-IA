"use client";

import { useRouter } from "next/navigation";
import type { Failure } from "@/components/api/call-api";
import { useRequest } from "@/components/api/use-request";

/** "Não é você?": encerra a visita, e quem pegar o aparelho depois começa do zero. */
export function useLeave(slug: string, onDone?: () => void) {
  const { send, problem } = useRequest();
  const leave = () =>
    send({ method: "DELETE", url: `/api/public/${slug}/visit`, onDone: () => onDone?.() });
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
