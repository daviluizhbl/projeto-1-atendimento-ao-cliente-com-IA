"use client";

import { cn } from "cn";
import { createContext, useContext, useEffect, useRef } from "react";
import type { Failure } from "@/components/api/call-api";
import type { Problem, Request } from "@/components/api/use-request";
import { PendingButton } from "@/components/pending-button";

const ProblemContext = createContext<Problem | null>(null);

/** O que o servidor disse do campo com este nome. */
export function useFieldProblem(name: string | undefined) {
  const problem = useContext(ProblemContext);
  return {
    error: name === undefined ? undefined : problem?.failure.fields[name],
    attempt: problem?.attempt ?? 0,
  };
}

/** O erro de uma lista inteira, que não é de um campo só. */
export function FieldProblem({ name }: { name: string }) {
  const { error, attempt } = useFieldProblem(name);
  if (!error) return null;
  return (
    <p key={attempt} role="alert" className="text-destructive">
      {error}
    </p>
  );
}

interface FormProps extends Omit<React.ComponentProps<"form">, "onSubmit"> {
  request: Pick<Request, "problem">;
  /** O segundo é o próprio formulário, para quem precisa limpá-lo depois. */
  onSubmit: (data: FormData, form: HTMLFormElement) => void;
}

/** Cada campo mostra o erro com o seu nome, e o primeiro errado recebe o foco. */
export function Form({ request: { problem }, onSubmit, className, ...props }: FormProps) {
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (problem) ref.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [problem]);

  return (
    <ProblemContext value={problem}>
      <form
        ref={ref}
        noValidate
        // Se o envio vier antes do JavaScript, os dados não vão parar no endereço da página.
        method="post"
        className={cn("grid gap-5", className)}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(new FormData(event.currentTarget), event.currentTarget);
        }}
        {...props}
      />
    </ProblemContext>
  );
}

/** O recado do servidor, lido em voz alta por quem não vê a tela. */
export function FailureNotice({
  problem,
  className,
}: {
  problem: Problem | null;
  className?: string;
}) {
  if (!problem) return null;
  return (
    <p
      key={problem.attempt}
      role="alert"
      className={cn(
        "rounded-md bg-destructive/8 px-3 py-2.5 text-pretty text-destructive",
        className,
      )}
    >
      {problem.failure.message}
      <LoginLink failure={problem.failure} />
    </p>
  );
}

export const LoginLink = ({ failure }: { failure: Failure }) =>
  failure.code === "unauthenticated" ? <NewTabLogin /> : null;

/** Em outra aba: quem estava no meio de um texto não o perde. */
export const NewTabLogin = () => (
  <>
    {" "}
    <a href="/login" target="_blank" className="font-semibold underline underline-offset-2">
      Entrar em outra aba
    </a>
  </>
);

interface SubmitRowProps {
  request: Pick<Request, "problem" | "progressOf">;
  label: string;
  pendingLabel?: string;
  /** Outras saídas, ao lado do botão principal. */
  children?: React.ReactNode;
}

export function SubmitRow({
  request: { problem, progressOf },
  label,
  pendingLabel = "Salvando…",
  children,
}: SubmitRowProps) {
  return (
    <div className="grid gap-4">
      <FailureNotice problem={problem} />
      <div className="flex flex-wrap items-center gap-3">
        <PendingButton type="submit" {...progressOf()} pendingLabel={pendingLabel}>
          {label}
        </PendingButton>
        {children}
      </div>
    </div>
  );
}
