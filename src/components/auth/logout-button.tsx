"use client";

import { useActionState } from "react";
import { tellOtherTabs } from "@/components/api/session";
import { forgetReplies } from "@/components/inbox/kept-reply";
import { PendingButton } from "@/components/pending-button";

const TIMEOUT_MS = 20_000;

async function signOut(): Promise<{ failed: boolean }> {
  try {
    const response = await fetch("/api/auth/logout", {
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return { failed: true };
  } catch {
    return { failed: true };
  }

  forgetReplies();
  tellOtherTabs();
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- navegação completa: a agenda não pode continuar na memória da aba
  window.location.assign("/login");
  // Nunca termina, de propósito: o botão segue em "Saindo…" até a página sair da tela.
  return new Promise(() => {});
}

/** Fica dentro de um flex com quebra: o aviso de falha ocupa a linha de baixo inteira. */
export function LogoutButton() {
  const [{ failed }, submit, isPending] = useActionState(signOut, { failed: false });

  return (
    <>
      <form action={submit}>
        <PendingButton
          type="submit"
          pending={isPending}
          pendingLabel="Saindo…"
          variant="outline"
          size="sm"
          className="min-w-22"
        >
          Sair
        </PendingButton>
      </form>
      {failed && !isPending && (
        <p role="alert" className="basis-full pb-3">
          Não foi possível sair: você continua conectado. Tente de novo.
        </p>
      )}
    </>
  );
}
