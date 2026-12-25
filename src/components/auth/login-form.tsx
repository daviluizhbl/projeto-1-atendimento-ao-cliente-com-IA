"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import { tellOtherTabs } from "@/components/api/session";
import { PendingButton } from "@/components/pending-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestLogin, type LoginFailure } from "./login-request";

interface FormState {
  /** Muda a cada resposta e recria os avisos: o leitor de tela lê de novo um erro repetido. */
  attempt: number;
  email: string;
  failure: LoginFailure;
}

async function signIn({ attempt }: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email"));
  const failure = await requestLogin({ email, password: String(form.get("password")) });
  if (failure) return { attempt: attempt + 1, email, failure };

  tellOtherTabs();
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- navegação completa: nada que a aba guardou de outra sessão é reaproveitado
  window.location.assign("/painel");
  // Nunca termina, de propósito: o botão segue em "Entrando…" até a página dar lugar ao painel.
  return new Promise(() => {});
}

export function LoginForm() {
  const [{ attempt, email, failure }, submit, isPending] = useActionState(signIn, {
    attempt: 0,
    email: "",
    failure: {},
  });
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (failure.email) {
      emailRef.current?.focus();
    } else if (failure.password) {
      passwordRef.current?.focus();
      // Selecionada, a senha errada some na primeira tecla.
      passwordRef.current?.select();
    }
  }, [failure]);

  useEffect(() => {
    // Voltar pelo histórico pode devolver esta tela congelada em "Entrando…", com a senha.
    const reloadIfRestored = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", reloadIfRestored);
    return () => window.removeEventListener("pageshow", reloadIfRestored);
  }, []);

  return (
    <form
      noValidate
      className="grid gap-5"
      // Os dois são necessários. `action` guarda o envio feito antes de o JavaScript carregar,
      // que sem ele mandaria a senha na URL; depois dele o React limpa os campos, daí o
      // `defaultValue` do e-mail. `onSubmit` cuida dos demais envios e não limpa nada.
      action={submit}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        startTransition(() => submit(form));
      }}
    >
      <Field
        ref={emailRef}
        name="email"
        label="E-mail"
        error={failure.email}
        attempt={attempt}
        defaultValue={email}
        type="email"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="next"
        // O teclado do celular mostra "Seguinte", mas no iPhone ele é um Enter comum, que
        // enviaria o formulário ainda sem senha.
        onKeyDown={(event) => {
          if (event.key !== "Enter" || passwordRef.current?.value) return;
          event.preventDefault();
          passwordRef.current?.focus();
        }}
      />
      <Field
        ref={passwordRef}
        name="password"
        label="Senha"
        error={failure.password}
        attempt={attempt}
        type="password"
        autoComplete="current-password"
        enterKeyHint="go"
      />
      {failure.form && (
        <p
          key={attempt}
          role="alert"
          className="rounded-md bg-destructive/8 px-3 py-2.5 text-destructive"
        >
          {failure.form}
        </p>
      )}
      <PendingButton type="submit" pending={isPending} pendingLabel="Entrando…">
        Entrar
      </PendingButton>
    </form>
  );
}

interface FieldProps extends React.ComponentProps<typeof Input> {
  name: string;
  label: string;
  error: string | undefined;
  attempt: number;
}

function Field({ name, label, error, attempt, ...input }: FieldProps) {
  const errorId = `${name}-erro`;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        aria-invalid={Boolean(error)}
        aria-describedby={error && errorId}
        {...input}
      />
      {error && (
        <p key={attempt} id={errorId} role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
