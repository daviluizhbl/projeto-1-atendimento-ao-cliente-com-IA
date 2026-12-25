"use client";

import Link from "next/link";
import { useState } from "react";
import { useRequest } from "@/components/api/use-request";
import { TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { Button } from "@/components/ui/button";
import { useOnLeave } from "@/components/use-on-leave";

/** A resposta é a mesma com ou sem conta: a tela não conta quem é cliente do sistema. */
export function ResetRequestForm() {
  const request = useRequest({ refreshes: false });
  const [sentTo, setSentTo] = useState<string | null>(null);
  useOnLeave(() => setSentTo(null));

  if (sentTo !== null) {
    return (
      <div role="status" className="grid gap-5">
        <p>
          Se houver uma conta com <strong className="wrap-anywhere">{sentTo}</strong>, o link chega
          em alguns minutos e vale por 1 hora. Confira também o spam.
        </p>
        <div>
          <Button variant="outline" onClick={() => setSentTo(null)}>
            Usar outro e-mail
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <p className="mb-6">Diga o e-mail da sua conta. Mandamos um link para você escolher outra.</p>
      <Form
        request={request}
        onSubmit={(form) => {
          const email = textOf(form, "email");
          request.send({
            method: "POST",
            url: "/api/auth/password-reset",
            body: { email },
            onDone: () => setSentTo(email),
          });
        }}
      >
        <TextField
          label="E-mail"
          name="email"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
        />
        <SubmitRow request={request} label="Enviar link" pendingLabel="Enviando…">
          <Button asChild variant="ghost">
            <Link href="/login">Voltar</Link>
          </Button>
        </SubmitRow>
      </Form>
    </>
  );
}
