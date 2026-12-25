"use client";

import { useDeferredValue, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as z from "zod/mini";
import { useApiData } from "@/components/api/use-api-data";
import { TextField } from "@/components/form/fields";
import { Button } from "@/components/ui/button";
import { formatPhone } from "@/lib/format";

const MIN_SEARCH = 3;
const SHOWN = 4;

const found = z.object({
  customers: z.array(
    z.object({
      id: z.string(),
      name: z.nullable(z.string()),
      phone: z.nullable(z.string()),
    }),
  ),
});

/** Alguém já cadastrado, ou o que se sabe de quem está chegando. */
export interface CustomerDraft {
  chosen: { id: string; label: string } | null;
  name: string;
  phone: string;
}

export const NO_CUSTOMER: CustomerDraft = { chosen: null, name: "", phone: "" };

/** O pedaço do pedido que diz quem é o cliente. */
export const customerFieldsOf = ({ chosen, name, phone }: CustomerDraft) =>
  chosen
    ? { customerId: chosen.id }
    : {
        ...(name.trim() && { customerName: name.trim() }),
        ...(phone.trim() && { customerPhone: phone.trim() }),
      };

interface CustomerFieldProps {
  value: CustomerDraft;
  onChange: (value: CustomerDraft) => void;
  /** Se a pessoa pode procurar no cadastro. */
  canSearch: boolean;
}

/** Enquanto se digita, aparecem os clientes parecidos: escolher um evita cadastro repetido. */
export function CustomerField({ value, onChange, canSearch }: CustomerFieldProps) {
  const swapRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [lastTyped, setLastTyped] = useState<"name" | "phone">("name");
  const typed = value[lastTyped].trim();
  const search = useDeferredValue(typed);
  const url =
    canSearch && !value.chosen && search.length >= MIN_SEARCH
      ? `/api/customers?${new URLSearchParams({ search })}`
      : null;
  // Procurar é ajuda: se falhar, dá para seguir digitando.
  const { data } = useApiData(url, found);

  // O botão tocado some da tela. O foco passa para o que entrou no lugar dele.
  const choose = (chosen: CustomerDraft["chosen"]) => {
    flushSync(() => onChange({ ...value, chosen }));
    (swapRef.current ?? nameRef.current)?.focus();
  };

  if (value.chosen) {
    return (
      <div className="grid gap-1.5">
        <p className="font-semibold">Cliente</p>
        <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-1">
          <p className="min-w-0 wrap-anywhere">{value.chosen.label}</p>
          <Button
            ref={swapRef}
            variant="ghost"
            size="sm"
            className="-mr-2"
            onClick={() => choose(null)}
          >
            Trocar
          </Button>
        </div>
      </div>
    );
  }

  const type = (field: "name" | "phone") => (event: React.ChangeEvent<HTMLInputElement>) => {
    setLastTyped(field);
    onChange({ ...value, [field]: event.target.value });
  };
  return (
    <div className="grid gap-3">
      <div className="grid gap-x-3 gap-y-5 sm:grid-cols-2">
        <TextField
          ref={nameRef}
          label="Nome do cliente"
          name="customerName"
          value={value.name}
          onChange={type("name")}
          autoComplete="off"
        />
        <TextField
          label="Telefone"
          name="customerPhone"
          type="tel"
          placeholder="(11) 98888-7777"
          value={value.phone}
          onChange={type("phone")}
          autoComplete="off"
        />
      </div>
      {data && data.customers.length > 0 && (
        <div>
          <p className="text-sm text-muted-foreground">Já cadastrados:</p>
          <ul role="list" className="mt-1 divide-y rounded-md border">
            {data.customers.slice(0, SHOWN).map(({ id, name, phone }) => {
              const label = [name, phone && formatPhone(phone)].filter(Boolean).join(" · ");
              return (
                <li key={id}>
                  <button
                    type="button"
                    className="min-h-11 w-full cursor-pointer px-3 py-2 text-left wrap-anywhere -outline-offset-2 hover:bg-muted"
                    onClick={() => choose({ id, label })}
                  >
                    {label}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
