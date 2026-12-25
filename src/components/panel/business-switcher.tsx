"use client";

import { Building2 } from "lucide-react";
import { useState } from "react";
import { tellOtherTabs } from "@/components/api/session";
import { useRequest } from "@/components/api/use-request";
import { FailureNotice } from "@/components/form/form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

interface BusinessSwitcherProps {
  /** Os outros negócios em que a pessoa pode entrar. */
  others: { tenantId: string; name: string }[];
}

/** Para quem trabalha em mais de um negócio: a sessão passa a valer no escolhido. */
export function BusinessSwitcher({ others }: BusinessSwitcherProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { send, isPending, problem } = useRequest({ refreshes: false });

  const enter = (tenantId: string) =>
    send({
      method: "POST",
      url: "/api/auth/switch",
      body: { tenantId },
      onDone: () => {
        tellOtherTabs();
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- navegação completa: nada do negócio anterior pode continuar na memória da aba
        window.location.assign("/painel");
      },
    });

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setIsOpen(true)}>
        <Building2 size={18} />
        <span className="max-sm:sr-only">Trocar negócio</span>
      </Button>
      {isOpen && (
        <Dialog title="Trocar de negócio" onClose={() => setIsOpen(false)}>
          <ul role="list" className="grid gap-2">
            {others.map(({ tenantId, name }) => (
              <li key={tenantId}>
                <Button
                  variant="outline"
                  className="h-auto min-h-12 w-full justify-start py-2 text-left whitespace-normal"
                  aria-disabled={isPending}
                  onClick={() => enter(tenantId)}
                >
                  {name}
                </Button>
              </li>
            ))}
          </ul>
          <FailureNotice problem={problem} className="mt-4" />
        </Dialog>
      )}
    </>
  );
}
