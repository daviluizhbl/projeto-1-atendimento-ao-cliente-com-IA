"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import * as z from "zod/mini";
import { AffectedList } from "@/components/agenda/affected-list";
import type { AgendaSetup } from "@/components/agenda/setup";
import { affected, type AgendaItem } from "@/components/api/schemas";
import { useRequest } from "@/components/api/use-request";
import { DurationField } from "@/components/form/duration-field";
import { CheckField, FieldGroup, TextAreaField, TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { durationOf, textOf, wholeOf } from "@/components/form/read";
import { useAnnounce } from "@/components/notices";
import { editablePrice, parsePrice } from "@/lib/parse";

interface ServiceDetails {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCents: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minAdvanceMinutes: number;
  maxAdvanceDays: number;
  active: boolean;
  professionalIds: string[];
}

interface ServiceFormProps {
  /** Nulo: um serviço novo. */
  service: ServiceDetails | null;
  professionals: { id: string; name: string; active: boolean }[];
  /** Nulo em um cadastro novo, que não deixa ninguém de fora. */
  setup: AgendaSetup | null;
}

const saved = z.object({ affected: z.optional(affected) });

export function ServiceForm({ service, professionals, setup }: ServiceFormProps) {
  const router = useRouter();
  const announce = useAnnounce();
  const request = useRequest();
  const [left, setLeft] = useState<{ reason: string; appointments: AgendaItem[] } | null>(null);
  // O Next guarda a página ao sair dela: sem isto, "Novo serviço" abriria com o anterior.
  const [round, setRound] = useState(0);

  const save = (form: FormData) =>
    request.send({
      method: service ? "PUT" : "POST",
      url: service ? `/api/services/${service.id}` : "/api/services",
      body: {
        name: textOf(form, "name"),
        description: textOf(form, "description"),
        durationMinutes: durationOf(form, "durationMinutes"),
        priceCents: parsePrice(textOf(form, "priceCents")),
        bufferBeforeMinutes: wholeOf(form, "bufferBeforeMinutes"),
        bufferAfterMinutes: wholeOf(form, "bufferAfterMinutes"),
        minAdvanceMinutes: durationOf(form, "minAdvanceMinutes"),
        maxAdvanceDays: wholeOf(form, "maxAdvanceDays"),
        active: !service || form.has("active"),
        professionalIds: form.getAll("professionalIds"),
      },
      schema: saved,
      onDone: ({ affected: appointments = [] }) => {
        announce(service ? "Serviço salvo." : "Serviço criado.");
        if (!service) {
          setRound((last) => last + 1);
          return router.push("/painel/servicos");
        }
        const reason = form.has("active")
          ? "Há horários marcados com quem não faz mais este serviço."
          : "Há horários marcados deste serviço, que saiu de uso.";
        setLeft(appointments.length > 0 ? { reason, appointments } : null);
      },
    });

  return (
    <div className="grid max-w-2xl gap-6">
      {left && setup && <AffectedList {...left} setup={setup} />}
      <Form key={round} request={request} onSubmit={save}>
        <TextField
          label="Nome"
          name="name"
          maxLength={80}
          autoComplete="off"
          defaultValue={service?.name}
        />
        <TextAreaField
          label="Descrição"
          name="description"
          hint="Opcional. Aparece na página pública."
          maxLength={500}
          defaultValue={service?.description ?? ""}
        />
        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <DurationField
            label="Duração"
            name="durationMinutes"
            defaultValue={service?.durationMinutes ?? 30}
          />
          <TextField
            label="Preço em reais"
            name="priceCents"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0,00"
            defaultValue={service ? editablePrice(service.priceCents) : ""}
            className="sm:max-w-40"
          />
        </div>
        <FieldGroup
          label="Quem faz"
          name="professionalIds"
          hint={
            professionals.length === 0
              ? "Ainda não há profissionais. Cadastre o primeiro e escolha os serviços dele."
              : undefined
          }
        >
          <div className="grid gap-x-6 sm:grid-cols-2">
            {professionals.map(({ id, name, active }) => (
              <CheckField
                key={id}
                name="professionalIds"
                value={id}
                label={active ? name : `${name} (fora de uso)`}
                defaultChecked={service ? service.professionalIds.includes(id) : true}
              />
            ))}
          </div>
        </FieldGroup>
        <FieldGroup
          label="Folga em volta"
          hint="Tempo da agenda que fica ocupado antes e depois, para preparar ou limpar."
        >
          <div className="mt-1 grid grid-cols-2 gap-x-6 sm:max-w-sm">
            <TextField
              label="Antes, em minutos"
              name="bufferBeforeMinutes"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={service?.bufferBeforeMinutes ?? 0}
            />
            <TextField
              label="Depois, em minutos"
              name="bufferAfterMinutes"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={service?.bufferAfterMinutes ?? 0}
            />
          </div>
        </FieldGroup>
        <FieldGroup
          label="Quando o cliente pode marcar"
          hint="Vale para o WhatsApp e para a página pública. A equipe marca quando quiser."
        >
          <div className="mt-1 grid gap-x-6 gap-y-5 sm:grid-cols-2">
            <DurationField
              label="Antecedência mínima"
              name="minAdvanceMinutes"
              defaultValue={service?.minAdvanceMinutes ?? 60}
            />
            <TextField
              label="Até quantos dias à frente"
              name="maxAdvanceDays"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={service?.maxAdvanceDays ?? 60}
              className="sm:max-w-56"
            />
          </div>
        </FieldGroup>
        {service && (
          <CheckField
            name="active"
            label="Em uso"
            hint="Desmarcado, ninguém marca mais este serviço. O que já está marcado continua."
            defaultChecked={service.active}
          />
        )}
        <SubmitRow request={request} label={service ? "Salvar serviço" : "Criar serviço"} />
      </Form>
    </div>
  );
}
