import type { Metadata } from "next";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { StandalonePage } from "@/components/standalone-page";

export const metadata: Metadata = { title: "Escolher senha nova", robots: "noindex" };

/** Aberta pelo link do e-mail. O segredo vem depois do #, e só o navegador o vê. */
export default function ResetPasswordPage() {
  return (
    <StandalonePage>
      <h1 className="mb-4 text-2xl font-bold">Escolher senha nova</h1>
      <ResetPasswordForm />
    </StandalonePage>
  );
}
