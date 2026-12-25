"use client";

import { useState } from "react";
import * as z from "zod/mini";
import { AffectedList } from "@/components/agenda/affected-list";
import type { AgendaSetup } from "@/components/agenda/setup";
import { affected, type AgendaItem } from "@/components/api/schemas";
import { useRequest } from "@/components/api/use-request";
import { changesIn } from "@/components/form/edits";
import { SelectField, TextAreaField, TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/notices";
import { formatPhone } from "@/lib/format";

interface ProfileFormProps {
  profile: {
    name: string;
    phone: string | null;
    address: string | null;
    paymentMethods: string | null;
    timezone: string;
  };
  setup: AgendaSetup;
}

/** Um por horário oficial do Brasil. */
const TIMEZONES: Record<string, string> = {
  "America/Sao_Paulo": "Horário de Brasília (UTC−3)",
  "America/Manaus": "Manaus, Cuiabá e Campo Grande (UTC−4)",
  "America/Rio_Branco": "Rio Branco (UTC−5)",
  "America/Noronha": "Fernando de Noronha (UTC−2)",
};

const saved = z.object({ affected });

export function ProfileForm({ profile, setup }: ProfileFormProps) {
  const { name, phone, address, paymentMethods, timezone } = profile;
  const announce = useAnnounce();
  const request = useRequest();
  const [left, setLeft] = useState<AgendaItem[]>([]);
  const zones = { ...TIMEZONES, [timezone]: TIMEZONES[timezone] ?? timezone };

  const save = (data: FormData, form: HTMLFormElement) =>
    request.send({
      method: "PATCH",
      url: "/api/business/profile",
      body: changesIn(form, {
        name: textOf(data, "name"),
        phone: textOf(data, "phone"),
        address: textOf(data, "address"),
        paymentMethods: textOf(data, "paymentMethods"),
        timezone: textOf(data, "timezone"),
      }),
      schema: saved,
      onDone: ({ affected: appointments }) => {
        announce("Dados do negócio salvos.");
        setLeft(appointments);
      },
    });

  return (
    <div className="grid gap-6">
      {left.length > 0 && (
        <AffectedList
          appointments={left}
          setup={setup}
          reason="Com o fuso novo, há horários marcados fora do expediente."
        />
      )}
      <Form request={request} onSubmit={save}>
        <TextField label="Nome" name="name" maxLength={80} defaultValue={name} />
        <TextField
          label="Telefone para contato"
          name="phone"
          type="tel"
          hint="Aparece na página pública, para quem preferir ligar."
          placeholder="(11) 3333-4444"
          defaultValue={phone ? formatPhone(phone) : ""}
        />
        <TextAreaField
          label="Endereço"
          name="address"
          hint="O robô responde com isto quando perguntam onde fica."
          maxLength={300}
          defaultValue={address ?? ""}
        />
        <TextAreaField
          label="Formas de pagamento"
          name="paymentMethods"
          hint="O robô responde com isto quando perguntam como pagar."
          placeholder="Pix, cartão e dinheiro"
          maxLength={300}
          defaultValue={paymentMethods ?? ""}
        />
        <SelectField
          label="Fuso horário"
          name="timezone"
          hint="Os horários marcados continuam no mesmo instante, e aparecem na hora do fuso novo."
          defaultValue={timezone}
        >
          {Object.entries(zones).map(([zone, label]) => (
            <option key={zone} value={zone}>
              {label}
            </option>
          ))}
        </SelectField>
        <SubmitRow request={request} label="Salvar dados" />
      </Form>
    </div>
  );
}
