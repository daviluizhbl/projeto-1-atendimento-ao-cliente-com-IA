"use client";

import { useEffect, useState } from "react";
import { callApi } from "@/components/api/call-api";
import { onOtherTab, ownScreen } from "@/components/api/session";
import { forgetReplies } from "@/components/inbox/kept-reply";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

/** Mudou de negócio ou de conta: o próprio pedido avisa. Saiu: a agenda não pode ficar na tela. */
async function checkSession(): Promise<void> {
  const { failure } = await callApi({ url: "/api/auth/me" });
  if (failure?.code !== "unauthenticated") return;
  forgetReplies();
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- navegação completa: nada pode ficar na memória da aba
  window.location.assign("/login");
}

interface SessionGuardProps {
  memberId: string;
  businessName: string;
}

/**
 * Percebe que a sessão mudou em outra aba, antes que esta mostre os dados de um negócio com o
 * nome do outro. Quem impede de gravar no lugar errado é o servidor, a cada pedido.
 */
export function SessionGuard({ memberId, businessName }: SessionGuardProps) {
  const [isLeftBehind, setIsLeftBehind] = useState(false);

  useEffect(() => ownScreen({ memberId, onChanged: () => setIsLeftBehind(true) }), [memberId]);

  useEffect(() => onOtherTab(() => void checkSession()), []);

  if (!isLeftBehind) return null;
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- navegação completa: nada do negócio anterior pode continuar na memória da aba
  const reload = () => window.location.assign("/painel");
  return (
    <Dialog title="Esta aba ficou para trás" onClose={reload}>
      <p className="mb-5 text-pretty">
        Em outra aba, você trocou de negócio ou entrou com outra conta. Esta ainda mostra{" "}
        {businessName}, e nada do que fizer aqui será gravado.
      </p>
      <Button onClick={reload}>Recarregar</Button>
    </Dialog>
  );
}
