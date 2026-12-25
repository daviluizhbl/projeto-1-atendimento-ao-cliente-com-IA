"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import * as z from "zod/mini";
import { AffectedList } from "@/components/agenda/affected-list";
import type { AgendaSetup } from "@/components/agenda/setup";
import { affected, type AgendaItem } from "@/components/api/schemas";
import { useRequest } from "@/components/api/use-request";
import { changesIn, checksIn } from "@/components/form/edits";
import { CheckField, FieldGroup, TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/notices";

interface ProfessionalFormProps {
  /** Nulo: um profissional novo. */
  professional: { id: string; name: string; active: boolean; serviceIds: string[] } | null;
  services: { id: string; name: string; active: boolean }[];
  /** Nulo em um cadastro novo, que não deixa ninguém de fora. */
  setup: AgendaSetup | null;
}

const saved = z.object({
  professional: z.object({ id: z.string() }),
  affected: z.optional(affected),
});

export function ProfessionalForm({ professional, services, setup }: ProfessionalFormProps) {
  const router = useRouter();
  const announce = useAnnounce();
  const request = useRequest();
  const [left, setLeft] = useState<{ reason: string; appointments: AgendaItem[] } | null>(null);

  const save = (data: FormData, form: HTMLFormElement) => {
    const typed = {
      name: textOf(data, "name"),
      active: !professional || data.has("active"),
    };
    request.send({
      ...(professional
        ? {
            method: "PATCH",
            url: `/api/professionals/${professional.id}`,
            body: { ...changesIn(form, typed), services: checksIn(form, "serviceIds") },
          }
        : {
            method: "POST",
            url: "/api/professionals",
            body: { ...typed, serviceIds: data.getAll("serviceIds") },
          }),
      schema: saved,
      onDone: ({ professional: { id }, affected: appointments = [] }) => {
        if (!professional) {
          announce("Profissional criado. Confira os dias e as horas em que atende.");
          return router.push(`/painel/profissionais/${id}`);
        }
        announce("Profissional salvo.");
        const reason = typed.active
          ? "Há horários marcados de serviços que esta pessoa não faz mais."
          : "Há horários marcados com esta pessoa, que saiu de uso.";
        setLeft(appointments.length > 0 ? { reason, appointments } : null);
      },
    });
  };

  return (
    <div className="grid max-w-2xl gap-6">
      {left && setup && <AffectedList {...left} setup={setup} />}
      <Form request={request} onSubmit={save}>
        <TextField
          label="Nome"
          name="name"
          hint="Como o cliente vê."
          maxLength={80}
          autoComplete="off"
          defaultValue={professional?.name}
        />
        <FieldGroup
          label="O que faz"
          name="serviceIds"
          hint={
            services.length === 0
              ? "Ainda não há serviços. Cadastre o primeiro e escolha quem o faz."
              : undefined
          }
        >
          {services.map(({ id, name, active }) => (
            <CheckField
              key={id}
              name="serviceIds"
              value={id}
              label={active ? name : `${name} (fora de uso)`}
              defaultChecked={professional ? professional.serviceIds.includes(id) : true}
            />
          ))}
        </FieldGroup>
        {professional && (
          <CheckField
            name="active"
            label="Em uso"
            hint="Desmarcado, ninguém marca mais com esta pessoa. O que já está marcado continua."
            defaultChecked={professional.active}
          />
        )}
        <SubmitRow request={request} label={professional ? "Salvar dados" : "Criar profissional"} />
      </Form>
    </div>
  );
}
