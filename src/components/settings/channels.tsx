"use client";

import { cn } from "cn";
import { useRequest } from "@/components/api/use-request";
import { FailureNotice } from "@/components/form/form";
import { useAnnounce } from "@/components/panel/notices";
import { PendingButton } from "@/components/pending-button";
import type { MessagingProviderKind } from "@/generated/prisma/enums";
import { formatPhone } from "@/lib/format";

interface Channel {
  id: string;
  provider: MessagingProviderKind;
  displayPhone: string | null;
  active: boolean;
}

export function Channels({ channels }: { channels: Channel[] }) {
  if (channels.length === 0) {
    return (
      <p className="border-y py-4 text-pretty text-muted-foreground">
        Nenhum número ligado a este negócio. Quem registra o número é o suporte da plataforma.
      </p>
    );
  }
  return (
    <ul role="list" className="divide-y border-y">
      {channels.map((channel) => (
        <ChannelRow key={channel.id} {...channel} />
      ))}
    </ul>
  );
}

function ChannelRow({ id, provider, displayPhone, active }: Channel) {
  const announce = useAnnounce();
  const { send, isPending, problem } = useRequest();
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {displayPhone ? formatPhone(displayPhone) : "Número sem telefone cadastrado"}
          </p>
          <p className={cn("text-sm", !active && "text-muted-foreground")}>
            {active ? "Ligado" : "Desligado"}
            {provider === "fake" && " · demonstração: nada sai de verdade"}
          </p>
        </div>
        <PendingButton
          variant="outline"
          size="sm"
          pending={isPending}
          pendingLabel="Salvando…"
          onClick={() =>
            send({
              method: "PUT",
              url: `/api/business/channels/${id}`,
              body: { active: !active },
              onDone: () => announce(active ? "Número desligado." : "Número ligado."),
            })
          }
        >
          {active ? "Desligar" : "Ligar"}
        </PendingButton>
      </div>
      <FailureNotice problem={problem} className="mt-2" />
    </li>
  );
}
