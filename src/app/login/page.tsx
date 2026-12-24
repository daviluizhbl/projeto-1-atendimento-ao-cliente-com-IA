import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/login-form";
import { StandalonePage } from "@/components/standalone-page";

export const metadata: Metadata = { title: "Entrar" };

export default function LoginPage() {
  return (
    <StandalonePage>
      <h1 className="mb-6 text-2xl font-bold">Entrar</h1>
      <LoginForm />
    </StandalonePage>
  );
}
