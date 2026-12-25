import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "@/components/auth/login-form";
import { StandalonePage } from "@/components/standalone-page";

export const metadata: Metadata = { title: "Entrar" };

export default function LoginPage() {
  return (
    <StandalonePage>
      <h1 className="mb-6 text-2xl font-bold">Entrar</h1>
      <LoginForm />
      <p className="mt-6">
        <Link
          href="/esqueci-a-senha"
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          Esqueci a senha
        </Link>
      </p>
    </StandalonePage>
  );
}
