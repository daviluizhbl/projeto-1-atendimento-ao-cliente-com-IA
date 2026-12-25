"use client";

import Link from "next/link";
import { useState } from "react";
import { useRequest } from "@/components/api/use-request";
import { Form, SubmitRow } from "@/components/form/form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { NewPasswordField } from "./new-password-field";
import { useLinkToken } from "./use-link-token";

export function ResetPasswordForm() {
  const token = useLinkToken();
  const request = useRequest({ refreshes: false });
  const [isDone, setIsDone] = useState(false);

  if (token === null) return <Skeleton className="h-36" />;
  if (isDone) {
    return (
      <div role="status" className="grid gap-5">
        <p>Senha trocada. Onde a sua conta estava aberta, ela foi desconectada.</p>
        <div>
          <Button asChild>
            <Link href="/login">Entrar</Link>
          </Button>
        </div>
      </div>
    );
  }
  if (!token || request.problem?.failure.code === "invalid_reset") {
    return (
      <div role="alert" className="grid gap-5">
        <p>
          {token
            ? "Este link venceu ou já foi usado."
            : "Este link está incompleto. Abra o e-mail de novo e toque no link inteiro."}
        </p>
        <div>
          <Button asChild>
            <Link href="/esqueci-a-senha">Pedir outro link</Link>
          </Button>
        </div>
      </div>
    );
  }
  return (
    <Form
      request={request}
      onSubmit={(form) =>
        request.send({
          method: "POST",
          url: "/api/auth/password-reset/confirm",
          body: { token, password: form.get("password") },
          onDone: () => setIsDone(true),
        })
      }
    >
      <NewPasswordField label="Senha nova" />
      <SubmitRow request={request} label="Trocar senha" pendingLabel="Trocando…" />
    </Form>
  );
}
