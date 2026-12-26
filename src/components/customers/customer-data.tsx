"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import * as z from "zod/mini";
import { useRequest } from "@/components/api/use-request";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FailureNotice } from "@/components/form/form";
import { useAnnounce } from "@/components/notices";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { useIsHere } from "@/components/use-is-here";

/** O que a pessoa pode pedir por lei: uma cópia do que se guarda sobre ela, e que se apague. */
export function CustomerData({ id }: { id: string }) {
  return (
    <div className="flex flex-wrap items-start gap-2">
      <ExportButton id={id} />
      <EraseButton id={id} />
    </div>
  );
}

const exported = z.object({ data: z.looseObject({ geradoEm: z.string() }) });

function ExportButton({ id }: { id: string }) {
  const announce = useAnnounce();
  const { send, progressOf, problem } = useRequest({ refreshes: false });
  return (
    <div className="grid gap-2">
      <PendingButton
        variant="outline"
        size="sm"
        className="justify-self-start"
        {...progressOf()}
        pendingLabel="Preparando…"
        onClick={() =>
          send({
            method: "POST",
            url: `/api/customers/${id}/export`,
            schema: exported,
            onDone: ({ data }) => {
              // Sem o nome da pessoa: o arquivo passa por outros aparelhos.
              const day = data.geradoEm.slice(0, 10);
              saveFile(`dados-do-cliente-${day}.json`, JSON.stringify(data, null, 2));
              announce("Cópia baixada. Entregue só à própria pessoa.");
            },
          })
        }
      >
        Baixar uma cópia
      </PendingButton>
      <FailureNotice problem={problem} />
    </div>
  );
}

const MINUTE_MS = 60_000;

/** O arquivo nasce no navegador: não existe um endereço de onde outra pessoa possa baixá-lo. */
function saveFile(name: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // O iPhone só lê o arquivo depois que a pessoa aceita baixar.
  setTimeout(() => URL.revokeObjectURL(url), MINUTE_MS);
}

function EraseButton({ id }: { id: string }) {
  const router = useRouter();
  const isHere = useIsHere();
  const announce = useAnnounce();
  const request = useRequest();
  const [isAsking, setIsAsking] = useState(false);
  const erase = () =>
    request.send({
      method: "DELETE",
      url: `/api/customers/${id}`,
      onDone: () => {
        announce("Dados apagados.");
        if (isHere()) router.push("/painel/clientes");
      },
    });
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="text-destructive"
        onClick={() => setIsAsking(true)}
      >
        Apagar os dados
      </Button>
      {isAsking && (
        <ConfirmDialog
          title="Apagar os dados deste cliente?"
          detail="O nome, o telefone e as conversas somem e não voltam. Os horários continuam na agenda, sem dizer de quem eram. Se a pessoa voltar, começa um cadastro novo."
          confirmLabel="Apagar os dados"
          pendingLabel="Apagando…"
          request={request}
          onConfirm={erase}
          onClose={() => setIsAsking(false)}
        />
      )}
    </>
  );
}
