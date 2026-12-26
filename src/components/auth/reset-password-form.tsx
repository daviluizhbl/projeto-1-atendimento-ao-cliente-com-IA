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
  if (token === null) return <Skeleton className="h-36" />;
  return token ? (
    <NewPassword key={token} token={token} />
  ) : (
    <NoWay>Este link está incompleto. Abra o e-mail de novo e toque no link inteiro.</NoWay>
  );
}

function NewPassword({ token }: { token: string }) {
  const request = useRequest({ refreshes: false });
  const [outcome, setOutcome] = useState<"changed" | "over" | null>(null);

  if (outcome === "changed") {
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
  if (outcome === "over") {
    return (
      <NoWay>
        Este link venceu ou já foi usado. Se você já trocou a senha por ele, entre com a nova.
      </NoWay>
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
          onDone: () => setOutcome("changed"),
          onFailure: ({ code }) => {
            if (code !== "invalid_reset") return false;
            setOutcome("over");
            return true;
          },
        })
      }
    >
      <NewPasswordField label="Senha nova" />
      <SubmitRow request={request} label="Trocar senha" pendingLabel="Trocando…" />
    </Form>
  );
}

const NoWay = ({ children }: { children: React.ReactNode }) => (
  <div role="alert" className="grid gap-5">
    <p>{children}</p>
    <div className="flex flex-wrap gap-3">
      <Button asChild>
        <Link href="/esqueci-a-senha">Pedir outro link</Link>
      </Button>
      <Button asChild variant="ghost">
        <Link href="/login">Entrar</Link>
      </Button>
    </div>
  </div>
);
