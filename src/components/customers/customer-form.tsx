"use client";

import { useRequest } from "@/components/api/use-request";
import { TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/panel/notices";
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
      onSubmit={(form) =>
        request.send({
          method: "PUT",
          url: `/api/customers/${id}`,
          body: { name: textOf(form, "name"), phone: textOf(form, "phone") },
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
