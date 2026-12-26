import type { Metadata } from "next";
import { InviteForm } from "@/components/auth/invite-form";
import { StandalonePage } from "@/components/standalone-page";

export const metadata: Metadata = { title: "Convite", robots: "noindex" };

/** Aberta pelo link do e-mail. O segredo vem depois do #, e só o navegador o vê. */
export default function InvitePage() {
  return (
    <StandalonePage>
      <InviteForm />
    </StandalonePage>
  );
}
