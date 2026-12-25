"use client";

import { useRequest } from "@/components/api/use-request";
import { FailureNotice } from "@/components/form/form";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";

interface CustomerNoticesProps {
  id: string;
  /** Falso para quem pediu PARAR. */
  wantsNotices: boolean;
  canBeReached: boolean;
}

/** O mesmo que a pessoa faz escrevendo PARAR ou RECEBER, para quem pede no balcão. */
export function CustomerNotices({ id, wantsNotices, canBeReached }: CustomerNoticesProps) {
  const announce = useAnnounce();
  const { send, isPending, problem } = useRequest();

  if (!canBeReached) {
    return (
      <p className="text-pretty text-muted-foreground">
        Sem telefone no cadastro, nenhum aviso sai.
      </p>
    );
  }
  return (
    <div className="grid justify-items-start gap-3">
      <p className="text-pretty">
        {wantsNotices
          ? "Recebe lembretes e ofertas da lista de espera."
          : "Pediu para PARAR: não recebe lembretes nem ofertas. Só volte a ligar se a pessoa pedir."}
      </p>
      <PendingButton
        variant="outline"
        size="sm"
        pending={isPending}
        pendingLabel="Salvando…"
        onClick={() =>
          send({
            method: "PUT",
            url: `/api/customers/${id}/notices`,
            body: { wantsNotices: !wantsNotices },
            onDone: () =>
              announce(
                wantsNotices
                  ? "Pronto: esta pessoa não recebe mais avisos."
                  : "Pronto: esta pessoa voltou a receber avisos.",
              ),
          })
        }
      >
        {wantsNotices ? "Parar de avisar" : "Voltar a avisar"}
      </PendingButton>
      <FailureNotice problem={problem} />
    </div>
  );
}
