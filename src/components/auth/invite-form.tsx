"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import * as z from "zod/mini";
import type { Failure } from "@/components/api/call-api";
import { tellOtherTabs } from "@/components/api/session";
import { useRequest } from "@/components/api/use-request";
import { TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { NewPasswordField } from "./new-password-field";
import { useLinkToken } from "./use-link-token";

const invite = z.object({
  businessName: z.string(),
  email: z.string(),
  /** Quem já tem conta não escolhe nome nem senha. */
  hasAccount: z.boolean(),
});
type Invite = z.infer<typeof invite>;

const preview = z.object({ invite });
const accepted = z.object({ signedIn: z.boolean() });

/** Do link do e-mail até dentro do painel. */
export function InviteForm() {
  const token = useLinkToken();
  if (token === null) return <Loading />;
  return token ? (
    <OpenInvite key={token} token={token} />
  ) : (
    <Closed>Este link está incompleto. Abra o e-mail de novo e toque no link inteiro.</Closed>
  );
}

function OpenInvite({ token }: { token: string }) {
  const { send, problem } = useRequest({ refreshes: false });
  const [found, setFound] = useState<Invite | null>(null);

  useEffect(() => {
    send({
      method: "POST",
      url: "/api/auth/invite",
      body: { token },
      schema: preview,
      onDone: ({ invite: open }) => setFound(open),
    });
  }, [send, token]);

  if (found) return <Accept token={token} invite={found} />;
  if (!problem) return <Loading />;
  if (isOver(problem.failure)) return <Over />;
  return (
    <Closed>
      {problem.failure.message}
      <span className="mt-5 block">
        <Button onClick={() => window.location.reload()}>Tentar de novo</Button>
      </span>
    </Closed>
  );
}

const isOver = ({ code }: Failure) => code === "invalid_invite";

interface AcceptProps {
  token: string;
  invite: Invite;
}

function Accept({ token, invite: { businessName, email, hasAccount } }: AcceptProps) {
  const request = useRequest({ refreshes: false });
  const [outcome, setOutcome] = useState<"joined" | "over" | null>(null);

  const accept = (form: FormData) =>
    request.send({
      method: "POST",
      url: "/api/auth/invite/accept",
      body: hasAccount
        ? { token }
        : { token, name: textOf(form, "name"), password: form.get("password") },
      schema: accepted,
      onDone: ({ signedIn }) => {
        if (!signedIn) return setOutcome("joined");
        tellOtherTabs();
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- navegação completa: nada que a aba guardou de outra sessão é reaproveitado
        window.location.assign("/painel");
      },
      onFailure: (failure) => {
        if (!isOver(failure)) return false;
        setOutcome("over");
        return true;
      },
    });

  if (outcome === "over") return <Over />;
  if (outcome === "joined") {
    return (
      <div role="status">
        <h1 className="text-2xl font-bold">Convite aceito</h1>
        <p className="mt-2 mb-6">
          Agora você faz parte da equipe de {businessName}. Entre com a senha que você já usa.
        </p>
        <Button asChild>
          <Link href="/login">Entrar</Link>
        </Button>
      </div>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-bold text-balance wrap-anywhere">
        {businessName} convidou você
      </h1>
      <p className="mt-2 mb-6">
        {hasAccount
          ? "Você já tem uma conta com este e-mail. Aceite e continue usando a mesma senha."
          : "Diga seu nome e escolha uma senha para entrar no painel."}
      </p>
      <Form request={request} onSubmit={accept}>
        {/* Também é o usuário que o gerenciador de senhas guarda. */}
        <TextField label="E-mail" type="email" autoComplete="username" value={email} readOnly />
        {!hasAccount && (
          <>
            <TextField label="Seu nome" name="name" maxLength={80} autoComplete="name" />
            <NewPasswordField label="Senha" />
          </>
        )}
        <SubmitRow request={request} label="Aceitar convite" pendingLabel="Entrando…" />
      </Form>
    </>
  );
}

/** Inclui quem aceitou e não recebeu a resposta: a conta já existe, e é só entrar. */
const Over = () => (
  <div role="alert">
    <h1 className="text-2xl font-bold">Este convite não vale mais</h1>
    <p className="mt-2 mb-6">
      Ele venceu, foi cancelado ou já foi usado. Se foi você quem aceitou, entre com o seu e-mail e
      a sua senha. Se não, peça outro a quem convidou você.
    </p>
    <Button asChild>
      <Link href="/login">Entrar</Link>
    </Button>
  </div>
);

const Closed = ({ children }: { children: React.ReactNode }) => (
  <div role="alert">
    <h1 className="text-2xl font-bold">Não dá para abrir este convite</h1>
    <p className="mt-2">{children}</p>
  </div>
);

const Loading = () => (
  <div className="grid gap-5">
    <p className="sr-only">Abrindo o convite…</p>
    <Skeleton className="h-8 w-64 max-w-full" />
    <Skeleton className="h-48" />
  </div>
);
