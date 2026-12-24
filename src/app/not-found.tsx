import type { Metadata } from "next";
import Link from "next/link";
import { StandalonePage } from "@/components/standalone-page";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Página não encontrada" };

export default function NotFound() {
  return (
    <StandalonePage>
      <h1 className="text-2xl font-bold">Página não encontrada</h1>
      <p className="mt-2 mb-6">O endereço pode estar errado ou a página não existe mais.</p>
      <Button asChild>
        <Link href="/painel">Ir para o painel</Link>
      </Button>
    </StandalonePage>
  );
}
