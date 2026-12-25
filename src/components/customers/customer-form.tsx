"use client";

import { useRequest } from "@/components/api/use-request";
import { changesIn } from "@/components/form/edits";
import { TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/notices";
import { formatPhone } from "@/lib/format";

interface CustomerFormProps {
  customer: { id: string; name: string | null; phone: string | null };
}

export function CustomerForm({ customer: { id, name, phone } }: CustomerFormProps) {
  const announce = useAnnounce();
  const request = useRequest();

  return (
    <Form
      request={request}
      onSubmit={(data, form) =>
        request.send({
          method: "PATCH",
          url: `/api/customers/${id}`,
          body: changesIn(form, { name: textOf(data, "name"), phone: textOf(data, "phone") }),
          onDone: () => announce("Cliente salvo."),
        })
      }
    >
      <TextField
        label="Nome"
        name="name"
        maxLength={120}
        autoComplete="off"
        defaultValue={name ?? ""}
      />
      <TextField
        label="Telefone"
        name="phone"
        type="tel"
        autoComplete="off"
        placeholder="(11) 98888-7777"
        defaultValue={phone ? formatPhone(phone) : ""}
      />
      <SubmitRow request={request} label="Salvar dados" />
    </Form>
  );
}
