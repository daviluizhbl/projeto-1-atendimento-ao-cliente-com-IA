import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { ResetRequestForm } from "@/components/auth/reset-request-form";
import { StandalonePage } from "@/components/standalone-page";
import { describeServices } from "@/server/modules/health/services";

export const metadata: Metadata = { title: "Esqueci a senha" };

export default function ForgotPasswordPage() {
  return (
    <StandalonePage>
      <h1 className="mb-2 text-2xl font-bold">Esqueci a senha</h1>
      <Suspense>
        <NoEmailNote />
      </Suspense>
      <ResetRequestForm />
    </StandalonePage>
  );
}

/** Sem e-mail de verdade, o link não chega: melhor saber antes de esperar por ele. */
async function NoEmailNote() {
  // O que está ligado é do ambiente em que o sistema roda, e não do que fez o build.
  await io();
  const { email } = describeServices();
  if (email === "real") return null;
  return (
    <p className="mb-5 rounded-md bg-muted px-3 py-2.5 text-sm text-pretty">
      {email === "fake"
        ? "O e-mail desta instalação é de demonstração: o pedido fica registrado, mas nada chega."
        : "O envio de e-mail não está configurado nesta instalação: ainda não dá para trocar a senha por aqui."}
    </p>
  );
}
