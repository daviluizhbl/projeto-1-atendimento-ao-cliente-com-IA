import type { Metadata } from "next";
import { ResetRequestForm } from "@/components/auth/reset-request-form";
import { StandalonePage } from "@/components/standalone-page";

export const metadata: Metadata = { title: "Esqueci a senha" };

export default function ForgotPasswordPage() {
  return (
    <StandalonePage>
      <h1 className="mb-2 text-2xl font-bold">Esqueci a senha</h1>
      <ResetRequestForm />
    </StandalonePage>
  );
}
